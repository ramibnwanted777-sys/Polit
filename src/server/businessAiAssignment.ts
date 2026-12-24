import { isModelAllowedFree, type ProviderErrorClass } from '../shared/aiRouter';
import type { AiProviderId } from '../shared/types';
import { getBusinessProviderKey, saveBusinessProviderKey } from './cryptoVault';
import { deleteServerDoc, getServerDoc, listServerCollection, setServerDoc } from './firestoreRest';
import { invokeProviderChat } from './providers';

const ASSIGNMENTS_COLLECTION = 'businessAiAssignments';

export type BusinessAiProviderId =
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'nvidia'
  | 'custom';

export const BUSINESS_AI_DEFAULT_MODELS: Record<BusinessAiProviderId, string> = {
  openrouter: 'openrouter/free',
  groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  nvidia: 'meta/llama-3.3-70b-instruct',
  custom: '',
};

export interface BusinessAiAssignment {
  businessId: string;
  providerId: BusinessAiProviderId;
  model: string;
  endpointUrl?: string;
  enabled: boolean;
  updatedAt: string;
}

export interface BusinessAiAssignmentView extends BusinessAiAssignment {
  hasApiKey: boolean;
  maskedKey?: string;
}

interface StoredBusinessAiAssignment extends BusinessAiAssignment {
  maskedKey?: string;
}

export function isBusinessAiProviderId(value: unknown): value is BusinessAiProviderId {
  return (
    value === 'openrouter' ||
    value === 'groq' ||
    value === 'deepseek' ||
    value === 'nvidia' ||
    value === 'custom'
  );
}

export async function getBusinessAiAssignment(
  businessId: string
): Promise<BusinessAiAssignment | undefined> {
  const doc = await getServerDoc<StoredBusinessAiAssignment>(
    ASSIGNMENTS_COLLECTION,
    businessId
  ).catch(() => null);
  if (!doc || doc.businessId !== businessId) return undefined;
  return {
    businessId: doc.businessId,
    providerId: doc.providerId,
    model: doc.model,
    ...(doc.endpointUrl ? { endpointUrl: doc.endpointUrl } : {}),
    enabled: doc.enabled !== false,
    updatedAt: doc.updatedAt,
  };
}

export async function listBusinessAiAssignments(): Promise<BusinessAiAssignmentView[]> {
  const rows = await listServerCollection<StoredBusinessAiAssignment>(ASSIGNMENTS_COLLECTION);
  const views: BusinessAiAssignmentView[] = [];
  for (const row of rows) {
    const data = row.data;
    if (!data || !data.businessId) continue;
    const key = isBusinessAiProviderId(data.providerId)
      ? await getBusinessProviderKey(data.businessId, data.providerId).catch(() => null)
      : null;
    views.push({
      businessId: data.businessId,
      providerId: data.providerId,
      model: data.model,
      ...(data.endpointUrl ? { endpointUrl: data.endpointUrl } : {}),
      enabled: data.enabled !== false,
      updatedAt: data.updatedAt,
      hasApiKey: Boolean(key),
      maskedKey: data.maskedKey,
    });
  }
  return views.sort((a, b) => a.businessId.localeCompare(b.businessId));
}

export async function saveBusinessAiAssignment(params: {
  businessId: string;
  providerId: BusinessAiProviderId;
  model?: string;
  endpointUrl?: string;
  apiKey?: string;
  enabled?: boolean;
}): Promise<{ ok: boolean; assignment?: BusinessAiAssignmentView; error?: string }> {
  const businessId = params.businessId.trim();
  if (!businessId) return { ok: false, error: 'businessId is required.' };
  if (!isBusinessAiProviderId(params.providerId)) {
    return {
      ok: false,
      error: 'Provider must be openrouter, groq, deepseek, nvidia, or custom.',
    };
  }
  const model = (params.model || '').trim() || BUSINESS_AI_DEFAULT_MODELS[params.providerId];
  if (!model) {
    return { ok: false, error: 'A model ID is required for this provider.' };
  }
  if (!isModelAllowedFree(params.providerId as AiProviderId, model)) {
    return { ok: false, error: `Model "${model}" is not allowed for ${params.providerId}.` };
  }
  const { normalizeProviderBaseUrl } = await import('./providers');
  const endpoint = normalizeProviderBaseUrl(params.providerId, params.endpointUrl);
  if (!endpoint.ok) {
    return { ok: false, error: endpoint.error };
  }

  let maskedKey: string | undefined;
  if (typeof params.apiKey === 'string' && params.apiKey.trim()) {
    const saved = await saveBusinessProviderKey(businessId, params.providerId, params.apiKey.trim());
    maskedKey = saved.masked;
  }

  const hasKey = Boolean(await getBusinessProviderKey(businessId, params.providerId).catch(() => null));
  if (!hasKey) {
    return { ok: false, error: 'An API key is required for this account AI provider.' };
  }

  const now = new Date().toISOString();
  const doc: StoredBusinessAiAssignment = {
    businessId,
    providerId: params.providerId,
    model,
    ...(endpoint.baseUrl ? { endpointUrl: endpoint.baseUrl } : {}),
    enabled: params.enabled !== false,
    updatedAt: now,
    ...(maskedKey ? { maskedKey } : {}),
  };
  await setServerDoc(ASSIGNMENTS_COLLECTION, businessId, doc);

  return {
    ok: true,
    assignment: {
      businessId,
      providerId: doc.providerId,
      model: doc.model,
      ...(doc.endpointUrl ? { endpointUrl: doc.endpointUrl } : {}),
      enabled: doc.enabled,
      updatedAt: doc.updatedAt,
      hasApiKey: true,
      maskedKey,
    },
  };
}

export async function deleteBusinessAiAssignment(businessId: string): Promise<boolean> {
  const existing = await getBusinessAiAssignment(businessId);
  if (!existing) return false;
  await deleteServerDoc(ASSIGNMENTS_COLLECTION, businessId);
  return true;
}

/**
 * Runs the dedicated AI provider/key that the platform admin assigned to this store.
 * Returns `configured: false` when the store has no active assignment so callers can
 * fall back to the shared platform AI route.
 */
export async function runAssignedBusinessAiChat(params: {
  businessId: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory?: { role: 'user' | 'model'; text: string }[];
  maxRetries?: number;
}): Promise<{
  configured: boolean;
  ok: boolean;
  text?: string;
  providerId?: BusinessAiProviderId;
  model?: string;
  totalTokens?: number;
  error?: string;
  errorClass?: ProviderErrorClass;
}> {
  const assignment = await getBusinessAiAssignment(params.businessId).catch(() => undefined);
  if (!assignment || !assignment.enabled) {
    return { configured: false, ok: false };
  }
  const apiKey = await getBusinessProviderKey(params.businessId, assignment.providerId).catch(
    () => null
  );
  if (!apiKey) {
    return { configured: false, ok: false };
  }
  if (!isModelAllowedFree(assignment.providerId as AiProviderId, assignment.model)) {
    return { configured: true, ok: false, error: 'Assigned AI model is not allowed.' };
  }

  const result = await invokeProviderChat({
    businessId: params.businessId,
    providerId: assignment.providerId as AiProviderId,
    model: assignment.model,
    systemInstruction: params.systemInstruction,
    userPrompt: params.userPrompt,
    conversationHistory: params.conversationHistory,
    ollamaEndpoint: assignment.endpointUrl,
    overrideApiKey: apiKey,
    maxRetries: params.maxRetries,
  });

  if (result.ok && result.text) {
    return {
      configured: true,
      ok: true,
      text: result.text,
      providerId: assignment.providerId,
      model: result.model || assignment.model,
      totalTokens: result.totalTokens,
    };
  }
  return {
    configured: true,
    ok: false,
    providerId: assignment.providerId,
    model: result.model || assignment.model,
    error: result.errorMessage || 'Assigned account AI provider failed.',
    errorClass: result.errorClass,
  };
}
