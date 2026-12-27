import type { Language, NavSectionId } from '../shared/types';
import { createStoreNotification } from './superAdminSystem';

/**
 * Store notification helpers. Every helper uses a deterministic dedupeKey so
 * retries/repeated webhook delivery never create duplicate notifications.
 */
export async function notifyStore(input: {
  businessId: string;
  category:
    | 'message'
    | 'customer'
    | 'order_draft'
    | 'order_approval'
    | 'low_stock'
    | 'ai_quota'
    | 'integration'
    | 'subscription'
    | 'trial_expiring'
    | 'security';
  title: string;
  body: string;
  dedupeKey: string;
  targetSection?: NavSectionId;
  targetId?: string;
}) {
  return createStoreNotification({
    businessId: input.businessId,
    category: input.category,
    title: input.title,
    body: input.body,
    dedupeKey: input.dedupeKey,
    targetSection: input.targetSection,
    targetId: input.targetId,
  });
}

export async function notifyStoreDraftReady(input: {
  businessId: string;
  conversationId: string;
  orderId: string;
  customerName: string;
  phone?: string;
  summary: string;
  signature: string;
  language: Language;
}) {
  const title =
    input.language === 'ar'
      ? 'مسودة طلب جديدة جاهزة للمراجعة'
      : input.language === 'fr'
      ? 'Nouveau brouillon de commande prêt à vérifier'
      : 'New order draft ready for review';
  const body = `${input.customerName}${input.phone ? ` · ${input.phone}` : ''} — ${input.summary}`;
  return notifyStore({
    businessId: input.businessId,
    category: 'order_draft',
    title,
    body,
    dedupeKey: `order_draft:${input.conversationId}:${input.signature}`,
    targetSection: 'order_drafts',
    targetId: input.orderId,
  });
}

export async function notifyStoreHumanNeeded(input: {
  businessId: string;
  conversationId: string;
  customerName: string;
  reason?: string;
  messageId?: string;
}) {
  return notifyStore({
    businessId: input.businessId,
    category: 'customer',
    title: 'عميل يحتاج تدخلاً بشرياً',
    body:
      `${input.customerName} — المحادثة تحتاج رداً منك.` +
      (input.reason ? ` (${input.reason})` : ''),
    dedupeKey: `human:${input.conversationId}:${input.messageId || input.reason || 'needed'}`,
    targetSection: 'inbox',
    targetId: input.conversationId,
  });
}

export async function notifyStoreReplyFailed(input: {
  businessId: string;
  conversationId: string;
  customerName: string;
  code?: string;
  detail?: string;
  messageId?: string;
}) {
  return notifyStore({
    businessId: input.businessId,
    category: 'message',
    title: 'فشل إرسال رد تلقائي',
    body:
      `${input.customerName} — لم يتم إرسال الرد.` +
      (input.detail ? ` ${input.detail}` : '') +
      (input.code ? ` [${input.code}]` : ''),
    dedupeKey: `reply_failed:${input.conversationId}:${input.messageId || ''}:${input.code || 'error'}`,
    targetSection: 'inbox',
    targetId: input.conversationId,
  });
}

export async function notifyStoreAiQuota(input: {
  businessId: string;
  reason?: string;
  dayKey?: string;
}) {
  return notifyStore({
    businessId: input.businessId,
    category: 'ai_quota',
    title: 'نفدت حصة الذكاء الاصطناعي',
    body:
      'تم بلوغ حد استخدام الذكاء الاصطناعي لهذا المتجر.' +
      (input.reason ? ` ${input.reason}` : ''),
    dedupeKey: `ai_quota:${input.businessId}:${input.dayKey || new Date().toISOString().slice(0, 10)}`,
    targetSection: 'ai_employee',
  });
}

export async function notifyStoreLowStock(input: {
  businessId: string;
  productId: string;
  productName: string;
  stockQuantity: number;
}) {
  const out = input.stockQuantity <= 0;
  return notifyStore({
    businessId: input.businessId,
    category: 'low_stock',
    title: out ? 'نفد مخزون منتج' : 'مخزون منخفض',
    body: out
      ? `${input.productName} نفد من المخزون.`
      : `${input.productName} بقي منه ${input.stockQuantity} فقط.`,
    dedupeKey: `low_stock:${input.productId}:${out ? 'out' : 'low'}`,
    targetSection: 'products',
    targetId: input.productId,
  });
}
