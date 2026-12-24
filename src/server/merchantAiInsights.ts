import type {
  AdminAiUsageSummary,
  AiFeedbackCategory,
  AiFeedbackRecord,
  AiFeedbackStatus,
  AiProviderId,
  AiUsageRecord,
  AiUsageRequestType,
  AiUsageSummary,
} from '../shared/types';
import { getServerDoc, listServerCollection, setServerDoc } from './firestoreRest';

const AI_USAGE_EVENTS_COLLECTION = 'aiUsageEvents';
const AI_FEEDBACK_COLLECTION = 'aiFeedbackRecords';
const CORRECTIONS_CACHE_TTL_MS = 60_000;
const correctionsPromptCache = new Map<string, { expiresAt: number; prompt: string }>();

const FEEDBACK_CATEGORIES: AiFeedbackCategory[] = [
  'wrong_answer',
  'wrong_price',
  'wrong_stock',
  'wrong_policy',
  'wrong_delivery',
  'tone',
  'other',
];

const REQUEST_TYPES: AiUsageRequestType[] = [
  'auto_reply',
  'suggested_reply',
  'test_panel',
  'order_extraction',
  'activation_test',
];

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function asFeedbackCategory(value: unknown): AiFeedbackCategory {
  return FEEDBACK_CATEGORIES.includes(value as AiFeedbackCategory)
    ? (value as AiFeedbackCategory)
    : 'other';
}

function asRequestType(value: unknown): AiUsageRequestType {
  return REQUEST_TYPES.includes(value as AiUsageRequestType)
    ? (value as AiUsageRequestType)
    : 'auto_reply';
}

export async function recordAiUsageEvent(input: {
  businessId: string;
  providerId: AiProviderId | 'platform_ai' | string;
  model: string;
  requestType?: AiUsageRequestType | string;
  success: boolean;
  rateLimited?: boolean;
  totalTokens?: number;
  latencyMs?: number;
  errorCode?: string;
  source?: string;
}): Promise<AiUsageRecord | null> {
  const businessId = cleanText(input.businessId, 128);
  if (!businessId) return null;

  const now = new Date().toISOString();
  const record: AiUsageRecord = {
    id: `use_${Date.now().toString(36)}_${randomSuffix()}`,
    businessId,
    providerId: (cleanText(input.providerId, 40) || 'platform_ai') as AiUsageRecord['providerId'],
    model: cleanText(input.model, 160) || 'unknown',
    requestType: asRequestType(input.requestType ?? 'auto_reply'),
    success: Boolean(input.success),
    rateLimited: Boolean(input.rateLimited),
    ...(typeof input.totalTokens === 'number' && Number.isFinite(input.totalTokens) && input.totalTokens >= 0
      ? { totalTokens: Math.round(input.totalTokens) }
      : {}),
    ...(typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
      ? { latencyMs: Math.round(input.latencyMs) }
      : {}),
    ...(input.errorCode ? { errorCode: cleanText(input.errorCode, 80) } : {}),
    ...(input.source ? { source: cleanText(input.source, 40) } : {}),
    createdAt: now,
  };

  try {
    await setServerDoc(AI_USAGE_EVENTS_COLLECTION, record.id, record);
  } catch {
    // Usage telemetry must never break the merchant AI request.
  }
  return record;
}

async function listAllUsageEvents(): Promise<AiUsageRecord[]> {
  const rows = await listServerCollection<AiUsageRecord>(AI_USAGE_EVENTS_COLLECTION, 500);
  return rows
    .map((r) => r.data)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function summarizeUsage(events: AiUsageRecord[]): AiUsageSummary {
  let successfulRequests = 0;
  let failedRequests = 0;
  let rateLimitedRequests = 0;
  let totalTokens = 0;
  let latencySum = 0;
  let latencyCount = 0;
  const providerMap = new Map<string, { providerId: string; requests: number; errors: number; tokens: number }>();
  const typeMap = new Map<string, number>();

  for (const e of events) {
    if (e.success) successfulRequests += 1;
    else failedRequests += 1;
    if (e.rateLimited) rateLimitedRequests += 1;
    if (typeof e.totalTokens === 'number') totalTokens += e.totalTokens;
    if (typeof e.latencyMs === 'number') {
      latencySum += e.latencyMs;
      latencyCount += 1;
    }
    const p = providerMap.get(e.providerId) || {
      providerId: e.providerId,
      requests: 0,
      errors: 0,
      tokens: 0,
    };
    p.requests += 1;
    if (!e.success) p.errors += 1;
    if (typeof e.totalTokens === 'number') p.tokens += e.totalTokens;
    providerMap.set(e.providerId, p);
    typeMap.set(e.requestType, (typeMap.get(e.requestType) || 0) + 1);
  }

  return {
    totalRequests: events.length,
    successfulRequests,
    failedRequests,
    rateLimitedRequests,
    totalTokens,
    averageLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
    byProvider: Array.from(providerMap.values()).sort((a, b) => b.requests - a.requests),
    byRequestType: Array.from(typeMap.entries())
      .map(([requestType, requests]) => ({ requestType, requests }))
      .sort((a, b) => b.requests - a.requests),
    recent: events.slice(0, 100),
  };
}

export async function listBusinessAiUsage(
  businessId: string,
  limit = 100
): Promise<AiUsageSummary> {
  const cleanId = cleanText(businessId, 128);
  const events = (await listAllUsageEvents()).filter((e) => e.businessId === cleanId);
  const summary = summarizeUsage(events);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 100));
  return { ...summary, recent: events.slice(0, safeLimit) };
}

export async function getAdminAiUsageSummary(): Promise<AdminAiUsageSummary> {
  const events = await listAllUsageEvents();
  const base = summarizeUsage(events);
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const last24h = events.filter((e) => new Date(e.createdAt).getTime() >= since);
  const businessMap = new Map<string, { businessId: string; requests: number; errors: number; tokens: number }>();

  for (const e of events) {
    const b = businessMap.get(e.businessId) || {
      businessId: e.businessId,
      requests: 0,
      errors: 0,
      tokens: 0,
    };
    b.requests += 1;
    if (!e.success) b.errors += 1;
    if (typeof e.totalTokens === 'number') b.tokens += e.totalTokens;
    businessMap.set(e.businessId, b);
  }

  return {
    ...base,
    recent: events.slice(0, 50),
    requests24h: last24h.length,
    errors24h: last24h.filter((e) => !e.success).length,
    tokens24h: last24h.reduce((sum, e) => sum + (e.totalTokens || 0), 0),
    byBusiness: Array.from(businessMap.values()).sort((a, b) => b.requests - a.requests),
  };
}

// ── Merchant AI Correction Feedback ──────────────────────────────────────────

function sanitizeFeedbackRecord(record: AiFeedbackRecord): AiFeedbackRecord {
  return {
    ...record,
    customerMessage: cleanText(record.customerMessage, 2000),
    aiReply: cleanText(record.aiReply, 4000),
    correctedReply: cleanText(record.correctedReply, 4000),
    category: asFeedbackCategory(record.category),
  };
}

export async function createAiFeedback(input: {
  businessId: string;
  customerMessage: string;
  aiReply: string;
  correctedReply: string;
  category?: AiFeedbackCategory | string;
  conversationId?: string;
  conversationMessageId?: string;
  providerId?: string;
  model?: string;
  source?: string;
  applyToKnowledge?: boolean;
  createdBy?: string;
}): Promise<{ ok: boolean; feedback?: AiFeedbackRecord; error?: string }> {
  const businessId = cleanText(input.businessId, 128);
  const customerMessage = cleanText(input.customerMessage, 2000);
  const correctedReply = cleanText(input.correctedReply, 4000);
  if (!businessId) return { ok: false, error: 'businessId is required.' };
  if (!customerMessage) return { ok: false, error: 'customerMessage is required.' };
  if (!correctedReply) return { ok: false, error: 'correctedReply is required.' };

  const now = new Date().toISOString();
  const apply = Boolean(input.applyToKnowledge);
  const record: AiFeedbackRecord = sanitizeFeedbackRecord({
    id: `fb_${Date.now().toString(36)}_${randomSuffix()}`,
    businessId,
    customerMessage,
    aiReply: cleanText(input.aiReply, 4000),
    correctedReply,
    category: asFeedbackCategory(input.category),
    status: apply ? 'resolved' : 'open',
    appliedToKnowledge: apply,
    source: cleanText(input.source, 40) || 'merchant_panel',
    createdAt: now,
    updatedAt: now,
    ...(cleanText(input.conversationId, 160)
      ? { conversationId: cleanText(input.conversationId, 160) }
      : {}),
    ...(cleanText(input.conversationMessageId, 160)
      ? { conversationMessageId: cleanText(input.conversationMessageId, 160) }
      : {}),
    ...(cleanText(input.providerId, 40) ? { providerId: cleanText(input.providerId, 40) } : {}),
    ...(cleanText(input.model, 160) ? { model: cleanText(input.model, 160) } : {}),
    ...(cleanText(input.createdBy, 128) ? { createdBy: cleanText(input.createdBy, 128) } : {}),
    ...(apply
      ? { resolvedAt: now, ...(cleanText(input.createdBy, 128) ? { resolvedBy: cleanText(input.createdBy, 128) } : {}) }
      : {}),
  });

  await setServerDoc(AI_FEEDBACK_COLLECTION, record.id, record);
  return { ok: true, feedback: record };
}

export async function listBusinessAiFeedback(
  businessId: string,
  limit = 100
): Promise<AiFeedbackRecord[]> {
  const cleanId = cleanText(businessId, 128);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 100));
  const rows = await listServerCollection<AiFeedbackRecord>(AI_FEEDBACK_COLLECTION, 500);
  return rows
    .map((r) => r.data)
    .filter((r) => r.businessId === cleanId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, safeLimit);
}

export async function updateAiFeedback(input: {
  businessId: string;
  id: string;
  correctedReply?: string;
  category?: AiFeedbackCategory | string;
  status?: AiFeedbackStatus;
  applyToKnowledge?: boolean;
  resolvedBy?: string;
}): Promise<{ ok: boolean; feedback?: AiFeedbackRecord; error?: string }> {
  const businessId = cleanText(input.businessId, 128);
  const id = cleanText(input.id, 160);
  if (!businessId || !id) return { ok: false, error: 'businessId and feedback id are required.' };

  const existing = await getServerDoc<AiFeedbackRecord>(AI_FEEDBACK_COLLECTION, id);
  if (!existing || existing.businessId !== businessId) {
    return { ok: false, error: 'Feedback record not found for this store.' };
  }

  const now = new Date().toISOString();
  const next: AiFeedbackRecord = { ...existing };

  if (input.correctedReply !== undefined) {
    const corrected = cleanText(input.correctedReply, 4000);
    if (!corrected) return { ok: false, error: 'correctedReply cannot be empty.' };
    next.correctedReply = corrected;
  }
  if (input.category !== undefined) {
    next.category = asFeedbackCategory(input.category);
  }
  if (input.status !== undefined) {
    if (!['open', 'resolved', 'dismissed'].includes(input.status)) {
      return { ok: false, error: 'Invalid feedback status.' };
    }
    next.status = input.status;
    if (input.status !== 'resolved') {
      next.appliedToKnowledge = false;
      delete next.resolvedAt;
      delete next.resolvedBy;
    }
  }
  if (input.applyToKnowledge === true) {
    next.appliedToKnowledge = true;
    next.status = 'resolved';
    next.resolvedAt = now;
    if (cleanText(input.resolvedBy, 128)) next.resolvedBy = cleanText(input.resolvedBy, 128);
  } else if (input.applyToKnowledge === false) {
    next.appliedToKnowledge = false;
  }

  next.updatedAt = now;
  await setServerDoc(AI_FEEDBACK_COLLECTION, next.id, next);
  correctionsPromptCache.delete(businessId);
  return { ok: true, feedback: next };
}

/**
 * Returns a prompt block containing only corrections that belong to this business.
 * This is the merchant-specific correction layer on top of catalog and knowledge.
 */
export async function getMerchantCorrectionsPrompt(
  businessId: string,
  limit = 8
): Promise<string> {
  const cleanId = cleanText(businessId, 128);
  if (!cleanId || cleanId === 'platform' || cleanId === 'admin_stats') return '';
  const cached = correctionsPromptCache.get(cleanId);
  if (cached && Date.now() < cached.expiresAt) return cached.prompt;
  let records: AiFeedbackRecord[] = [];
  try {
    records = (await listBusinessAiFeedback(cleanId, Math.max(1, Math.min(20, limit)))).filter(
      (r) => r.status === 'resolved' && r.appliedToKnowledge && r.correctedReply
    );
  } catch {
    return '';
  }
  if (records.length === 0) {
    correctionsPromptCache.set(cleanId, {
      expiresAt: Date.now() + CORRECTIONS_CACHE_TTL_MS,
      prompt: '',
    });
    return '';
  }

  const lines = records.map(
    (r, index) =>
      `${index + 1}. Customer question: ${r.customerMessage}\n   Merchant-approved answer: ${r.correctedReply}`
  );
  const prompt = [
    'MERCHANT-APPROVED CORRECTIONS (highest priority for this store; follow them exactly when the customer asks a matching or closely related question, and never contradict them):',
    ...lines,
  ].join('\n');
  correctionsPromptCache.set(cleanId, {
    expiresAt: Date.now() + CORRECTIONS_CACHE_TTL_MS,
    prompt,
  });
  return prompt;
}

export function resetMerchantAiInsightsForTest(): void {
  // In-memory Firestore test store is reset by resetInMemoryServerStoreForTest().
  correctionsPromptCache.clear();
}
