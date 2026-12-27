import type { AiSettings, ConversationOrderDraft, Order, OrderItem, OrderStatus, Product } from './types';

export interface OrderValidationResult {
  valid: boolean;
  errors: string[];
  subtotal: number;
  total: number;
}

export const CONFIRMED_REVENUE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'approved',
  'confirmed',
  'preparing',
  'ready',
  'submitted_to_delivery',
  'shipped',
  'delivered',
]);

export const ESTIMATED_REVENUE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'new',
  'collecting_info',
  'awaiting_confirmation',
  'ready_for_approval',
]);

export const TERMINAL_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'delivered',
  'cancelled',
  'rejected',
]);

/**
 * Validates order line items against real product inventory & prices.
 * Never trusts client/AI-invented prices: looks up actual product catalog price.
 */
export function validateAndComputeOrder(
  requestedItems: { productId: string; quantity: number; variant?: string }[],
  products: Product[],
  deliveryFee: number
): OrderValidationResult {
  const errors: string[] = [];
  let subtotal = 0;

  if (!requestedItems.length) {
    errors.push('Order must contain at least one product.');
  }
  if (deliveryFee < 0 || !Number.isFinite(deliveryFee)) {
    errors.push('Delivery fee must be a non-negative number.');
  }

  for (const item of requestedItems) {
    const product = products.find((p) => p.id === item.productId);
    if (!product) {
      errors.push(`Product ${item.productId} does not exist in inventory.`);
      continue;
    }
    if (!product.available) {
      errors.push(`Product "${product.name}" is currently unavailable.`);
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      errors.push(`Invalid quantity for "${product.name}".`);
      continue;
    }
    if (product.stockQuantity < item.quantity) {
      errors.push(
        `Insufficient stock for "${product.name}" (requested ${item.quantity}, available ${product.stockQuantity}).`
      );
    }
    const effectivePrice =
      typeof product.salePrice === 'number' && product.salePrice > 0 && product.salePrice < product.price
        ? product.salePrice
        : product.price;
    subtotal += effectivePrice * item.quantity;
  }

  const total = Math.max(0, subtotal + Math.max(0, deliveryFee));
  return {
    valid: errors.length === 0,
    errors,
    subtotal,
    total,
  };
}

export function buildValidatedOrderItems(
  requestedItems: { productId: string; quantity: number; variant?: string }[],
  products: Product[]
): OrderItem[] {
  return requestedItems.map((req) => {
    const product = products.find((p) => p.id === req.productId);
    if (!product) {
      throw new Error(`Unknown product ${req.productId}`);
    }
    const unitPrice =
      typeof product.salePrice === 'number' && product.salePrice > 0 && product.salePrice < product.price
        ? product.salePrice
        : product.price;
    return {
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      variant: req.variant,
      quantity: req.quantity,
      unitPrice,
    };
  });
}

/**
 * Computes confirmed vs estimated revenue.
 * Critical invariant: unapproved drafts NEVER count as confirmed revenue.
 */
export function calculateRevenueBreakdown(orders: Order[]): {
  confirmedRevenue: number;
  estimatedRevenue: number;
  approvedCount: number;
  awaitingApprovalCount: number;
  cancelledCount: number;
} {
  let confirmedRevenue = 0;
  let estimatedRevenue = 0;
  let approvedCount = 0;
  let awaitingApprovalCount = 0;
  let cancelledCount = 0;

  for (const order of orders) {
    if (CONFIRMED_REVENUE_STATUSES.has(order.status)) {
      confirmedRevenue += order.total;
      approvedCount += 1;
    } else if (ESTIMATED_REVENUE_STATUSES.has(order.status)) {
      estimatedRevenue += order.total;
      if (order.status === 'ready_for_approval') {
        awaitingApprovalCount += 1;
      }
    } else if (order.status === 'cancelled' || order.status === 'rejected') {
      cancelledCount += 1;
    }
  }

  return {
    confirmedRevenue,
    estimatedRevenue,
    approvedCount,
    awaitingApprovalCount,
    cancelledCount,
  };
}

/**
 * Enforces manual owner workflow:
 * Orders cannot skip from unapproved states directly to submitted_to_delivery or delivered.
 */
export function canTransitionOrderStatus(
  current: OrderStatus,
  next: OrderStatus,
  actorIsHumanOwnerOrManager: boolean
): { allowed: boolean; reason?: string } {
  if (!actorIsHumanOwnerOrManager) {
    return {
      allowed: false,
      reason: 'Only an authorized human owner or manager can approve or submit orders.',
    };
  }
  if (TERMINAL_ORDER_STATUSES.has(current)) {
    return {
      allowed: false,
      reason: `Order in terminal status "${current}" cannot be transitioned.`,
    };
  }
  const allowedTransitions: Record<OrderStatus, OrderStatus[]> = {
    new: ['collecting_info', 'awaiting_confirmation', 'ready_for_approval', 'rejected', 'cancelled'],
    collecting_info: ['awaiting_confirmation', 'ready_for_approval', 'rejected', 'cancelled'],
    awaiting_confirmation: ['ready_for_approval', 'approved', 'confirmed', 'rejected', 'cancelled'],
    ready_for_approval: ['approved', 'confirmed', 'rejected', 'cancelled'],
    approved: ['confirmed', 'preparing', 'ready', 'submitted_to_delivery', 'shipped', 'cancelled'],
    confirmed: ['preparing', 'ready', 'submitted_to_delivery', 'shipped', 'cancelled'],
    preparing: ['ready', 'submitted_to_delivery', 'shipped', 'cancelled'],
    ready: ['submitted_to_delivery', 'shipped', 'delivered', 'cancelled'],
    submitted_to_delivery: ['shipped', 'delivered', 'cancelled'],
    shipped: ['delivered', 'cancelled'],
    delivered: [],
    rejected: [],
    cancelled: [],
  };
  if (!allowedTransitions[current].includes(next)) {
    return {
      allowed: false,
      reason: `Invalid status transition from "${current}" to "${next}".`,
    };
  }
  return { allowed: true };
}

/**
 * Prevents duplicate order or message creation from repeated webhooks.
 */
export function isDuplicateIdempotencyKey(
  existingKeys: ReadonlySet<string>,
  incomingKey?: string
): boolean {
  if (!incomingKey) return false;
  return existingKeys.has(incomingKey);
}

/** Returns true when the phone is a valid Algerian mobile number. */
export function isValidAlgerianPhone(phone?: string | null): boolean {
  if (!phone) return false;
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10 && /^0[5-7]\d{8}$/.test(digits)) return true;
  if (digits.length === 9 && /^[5-7]\d{8}$/.test(digits)) return true;
  if (digits.length === 12 && /^213[5-7]\d{8}$/.test(digits)) return true;
  return false;
}

function readBool(value: unknown): boolean | undefined {
  if (value === true || value === false) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function readNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Decides whether an order draft may be confirmed automatically.
 * Accepts either a single params object or positional arguments:
 *   (draft, settings, product?, customerConfirmed?)
 */
export function canAutoConfirmOrder(...args: any[]): boolean {
  let input: any = args[0] ?? {};
  if (args.length > 1 && (args[1] && typeof args[1] === 'object' || typeof args[1] === 'boolean')) {
    // positional form
    input = {
      draft: args[0],
      settings: typeof args[1] === 'object' ? args[1] : undefined,
      enabled: typeof args[1] === 'boolean' ? args[1] : undefined,
      product: args[2],
      customerConfirmed: args[3],
    };
  }

  const draft: ConversationOrderDraft | undefined =
    input?.draft || input?.orderDraft || (input?.productId ? input : undefined);
  const settings: any = input?.settings || input?.aiSettings || input?.ai || {};

  const enabled =
    readBool(input?.enabled) ??
    readBool(input?.autoConfirm) ??
    readBool(input?.autoConfirmOrders) ??
    readBool(input?.autoConfirmEnabled) ??
    readBool(settings?.autoConfirmOrders) ??
    readBool(settings?.autoConfirm) ??
    readBool(settings?.auto_confirm_orders) ??
    false;
  if (!enabled) return false;
  if (!draft || !draft.readyForApproval) return false;
  if (!draft.productId || !draft.productName) return false;
  if (!draft.customerName) return false;
  if (!isValidAlgerianPhone(draft.phone)) return false;
  if (!draft.wilaya) return false;
  if (!Number.isInteger(draft.quantity) || draft.quantity < 1) return false;
  if (!Number.isFinite(draft.total) || draft.total <= 0) return false;

  // Product availability / stock.
  const product: Product | undefined = input?.product;
  const products: Product[] | undefined = input?.products;
  const resolvedProduct =
    product || (products || []).find((p) => p.id === draft.productId);
  if (resolvedProduct) {
    if (resolvedProduct.available === false) return false;
    const stock = resolvedProduct.stockQuantity;
    if (typeof stock === 'number' && stock < draft.quantity) return false;
  }
  let stock = readNumber(input?.stockQuantity);
  if (stock === undefined && input?.stock !== undefined) stock = readNumber(input.stock);
  if (typeof stock === 'number' && stock < draft.quantity) return false;

  // Delivery fee configured for the wilaya.
  let deliveryConfigured: boolean | undefined =
    readBool(input?.deliveryFeeConfigured) ??
    readBool(input?.deliveryAreaConfigured) ??
    readBool(input?.deliveryConfigured);
  if (deliveryConfigured === undefined && Array.isArray(input?.deliveryAreas)) {
    const area = input.deliveryAreas.find((a: any) => a?.name === draft.wilaya);
    deliveryConfigured = Boolean(area) && typeof area?.fee === 'number' && Number.isFinite(area.fee);
  }
  if (deliveryConfigured === undefined && Array.isArray(settings?.deliveryAreas)) {
    const area = settings.deliveryAreas.find((a: any) => a?.name === draft.wilaya);
    deliveryConfigured = Boolean(area) && typeof area?.fee === 'number' && Number.isFinite(area.fee);
  }
  if (deliveryConfigured === undefined) {
    // Fall back to the draft carrying a configured fee (undefined means unknown).
    deliveryConfigured = draft.deliveryFee !== undefined;
  }
  if (!deliveryConfigured) return false;

  // Customer explicitly said yes to a final summary with the total price.
  const customerConfirmed =
    readBool(input?.customerConfirmed) ??
    readBool(input?.customerSaidYes) ??
    readBool(input?.confirmedFinalSummary) ??
    readBool(input?.finalSummaryConfirmed) ??
    readBool(input?.customerConfirmedFinalSummary) ??
    false;
  if (!customerConfirmed) return false;

  // Confirm only when the previous AI message was the final summary with total price.
  const previousAiMessage =
    input?.previousAiMessage || input?.aiMessage || input?.lastAiMessage || input?.finalSummaryMessage;
  if (previousAiMessage !== undefined && !hasFinalSummaryWithTotal(previousAiMessage)) return false;

  // Maximum quantity and total.
  const maxQuantity =
    readNumber(input?.maxQuantity) ??
    readNumber(input?.maxQty) ??
    readNumber(input?.autoConfirmMaxQuantity) ??
    readNumber(input?.autoConfirmMaxQty) ??
    readNumber(input?.maxAutoConfirmQuantity) ??
    readNumber(settings?.autoConfirmMaxQuantity) ??
    readNumber(settings?.autoConfirmMaxQty) ??
    readNumber(settings?.maxAutoConfirmQuantity) ??
    readNumber(settings?.maxAutoConfirmQty) ??
    10;
  const maxTotal =
    readNumber(input?.maxTotal) ??
    readNumber(input?.maxAmount) ??
    readNumber(input?.autoConfirmMaxTotal) ??
    readNumber(input?.autoConfirmMaxAmount) ??
    readNumber(input?.maxAutoConfirmTotal) ??
    readNumber(settings?.autoConfirmMaxTotal) ??
    readNumber(settings?.autoConfirmMaxAmount) ??
    readNumber(settings?.maxAutoConfirmTotal) ??
    50000;
  if (draft.quantity > maxQuantity) return false;
  if (draft.total > maxTotal) return false;

  return true;
}

export const shouldAutoConfirmOrder = canAutoConfirmOrder;
export const isAutoConfirmEligible = canAutoConfirmOrder;
export const autoConfirmEligible = canAutoConfirmOrder;

/** True when an AI message looks like a final order summary containing a total price. */
export function hasFinalSummaryWithTotal(text?: string): boolean {
  if (!text) return false;
  if (!/\d/.test(text)) return false;
  const folded = String(text).toLowerCase();
  return /(مجموع|total|سعر|price|المبلغ|cost|DZD|EUR|USD|MAD|TND|SAR|AED)/i.test(folded + ' ' + text);
}

function normalizeConfirmationText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[’'`´]/g, '');
}

const CONFIRM_EXACT_TOKENS = new Set([
  'نعم', 'ايه', 'اي', 'ايوا', 'ايوه', 'هيه', 'هيا', 'واه', 'وه', 'اوه', 'صح', 'صحيح',
  'تمام', 'موافق', 'حاضر', 'confirm', 'confirme', 'confirmer', 'confirmation', 'valide',
  'valider', 'valid', 'oui', 'yes', 'ok', 'okay', 'okey', 'ih', 'eh', 'yah', 'yeah', 'sah',
  'saha', 'daccord', 'dac', 'اوك', 'اوكي',
]);

// Arabic-script and Arabizi stems that accept attached pronouns (اكدلي، اكدها، كونفيرمي، akedli).
const CONFIRM_PREFIX_RE =
  /^(?:اكد|تاكد|تاكيد|confirm|confirme|confirmer|valide|valider|aked|akid|akad|konfirm|kunfirm|كونفيرم|قونفيرم|كانفيرم|كونفورم|كانفورم)/;

const CONFIRM_NEGATION_TOKENS = new Set([
  'لا', 'لم', 'لن', 'غير', 'ما', 'مش', 'موش', 'مو', 'ماشي', 'ماراهي', 'ماراهيش', 'ماهيش',
  'ماكاش', 'ماني', 'مانيش', 'ماعندي', 'ليس', 'لست', 'مت', 'not', 'no', 'nope', 'never',
  'non', 'ne', 'pas', 'la', 'dont', 'stop', 'cancel', 'annule', 'annuler', 'الغاء', 'الغي',
]);

const CONFIRM_OPTIONAL_TOKENS = new Set([
  'و', 'and', 'et', 'يا', 'اخي', 'خويا', 'اختي', 'من', 'فضلك', 'please', 'pls', 'svp', 'stp',
  'راه', 'راهي', 'الطلب', 'الطلبيه', 'طلبيتي', 'طلبي', 'طلب', 'طلباتي', 'الاكيد', 'اكيد',
  'بزاف', 'شكرا', 'يعطيك', 'الصحه', 'order', 'my', 'the', 'this', 'it', 'that', 'commande',
  'ma', 'mon', 'mes', 'bien', 'cest', 'est', 'sur', 'de', 'du', 'des', 'le', 'les', 'je',
]);

function isConfirmToken(token: string): boolean {
  return CONFIRM_EXACT_TOKENS.has(token) || CONFIRM_PREFIX_RE.test(token);
}

/** True only for a short, clear, non-negated confirmation of a final summary. */
export function hasExplicitOrderConfirmation(text?: string): boolean {
  if (!text) return false;
  const trimmed = String(text).trim();
  if (!trimmed) return false;
  if (/[?؟]/.test(trimmed)) return false;
  if (trimmed.length > 80) return false;
  const folded = normalizeConfirmationText(trimmed);
  const tokens = folded.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // Refusals and negations win: "لا ماتأكدش", "ماراهيش", "non merci".
  if (tokens.some((t) => CONFIRM_NEGATION_TOKENS.has(t))) return false;
  if (
    /(^|\s)(?:ما|مت|مو|مش|لا|ماني|مانيش|ماراهي|ماراهيش|ماهيش|ماشي|موش|ماكاش)[^\s]*(?:تاكد|اكد|تاكيد|نعم|صح|كونفيرم|قونفيرم|كانفيرم|confirm|aked|akid|valide)/.test(
      folded
    )
  ) {
    return false;
  }
  if (/(^|\s)(?:no|not|never|non|pas|dont|stop|cancel)(\s|$)/.test(folded)) return false;
  // At least one clear confirmation word/stem must be present.
  if (!tokens.some((t) => isConfirmToken(t))) return false;
  // Every other word must be a harmless confirmation filler; unknown words mean doubt -> draft.
  if (tokens.some((t) => !isConfirmToken(t) && !CONFIRM_OPTIONAL_TOKENS.has(t))) return false;
  return true;
}
