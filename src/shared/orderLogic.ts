import type { Order, OrderItem, OrderStatus, Product } from './types';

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
