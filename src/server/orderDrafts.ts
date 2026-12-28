import type { Order, OrderItem, OrderStatus, Product } from '../shared/types';
import {
  getServerDocWithUpdateTime,
  setServerDocWithPrecondition,
} from './firestoreRest';
import { notifyStoreLowStock } from './storeNotifications';

const DRAFT_STATUSES = new Set<OrderStatus>([
  'new',
  'collecting_info',
  'awaiting_confirmation',
  'ready_for_approval',
]);

export interface ConfirmOrderDraftResult {
  ok: boolean;
  status: number;
  alreadyConfirmed?: boolean;
  stockReduced?: boolean;
  order?: Order;
  products?: Product[];
  error?: string;
}

/**
 * Confirms a draft order exactly once.
 * The order document is guarded by its Firestore updateTime; only the invocation
 * that wins the conditional write reduces product stock. Retries and double
 * clicks after confirmation are idempotent and never reduce stock again.
 */
export async function confirmOrderDraftOnce(params: {
  businessId: string;
  orderId: string;
}): Promise<ConfirmOrderDraftResult> {
  const ordersCollection = `businesses/${params.businessId}/orders`;
  const productsCollection = `businesses/${params.businessId}/products`;
  const orderRef = await getServerDocWithUpdateTime<Order>(ordersCollection, params.orderId);
  if (!orderRef?.data) {
    return { ok: false, status: 404, error: 'Order draft was not found.' };
  }
  const order = orderRef.data;
  if (!DRAFT_STATUSES.has(order.status)) {
    const alreadyConfirmed = order.status === 'confirmed' || order.status === 'approved';
    return {
      ok: true,
      status: 200,
      alreadyConfirmed,
      stockReduced: false,
      order,
      products: [],
    };
  }

  const now = new Date().toISOString();
  const confirmedOrder: Order = {
    ...order,
    status: 'confirmed',
    updatedAt: now,
  };
  const won = await setServerDocWithPrecondition(
    ordersCollection,
    params.orderId,
    confirmedOrder,
    orderRef.updateTime
  );
  if (!won) {
    // Another invocation already confirmed or changed this draft. Re-read and
    // report the final state without touching stock again.
    const latest = await getServerDocWithUpdateTime<Order>(ordersCollection, params.orderId);
    const latestOrder = latest?.data;
    return {
      ok: Boolean(latestOrder),
      status: latestOrder ? 200 : 404,
      alreadyConfirmed:
        latestOrder?.status === 'confirmed' || latestOrder?.status === 'approved',
      stockReduced: false,
      order: latestOrder || undefined,
      products: [],
      error: latestOrder ? undefined : 'Order draft was not found.',
    };
  }

  const updatedProducts: Product[] = [];
  for (const item of order.items || []) {
    if (!item.productId || !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
    const productRef = await getServerDocWithUpdateTime<Product>(
      productsCollection,
      item.productId
    );
    if (!productRef?.data) continue;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = attempt === 0
        ? productRef
        : await getServerDocWithUpdateTime<Product>(productsCollection, item.productId);
      if (!current?.data) break;
      const currentStock = Number(current.data.stockQuantity) || 0;
      const nextStock = Math.max(0, currentStock - item.quantity);
      const updated: Product = {
        ...current.data,
        stockQuantity: nextStock,
        available: nextStock > 0,
        updatedAt: now,
      };
      const written = await setServerDocWithPrecondition(
        productsCollection,
        item.productId,
        updated,
        current.updateTime
      );
      if (written) {
        updatedProducts.push(updated);
        if (nextStock <= 5) {
          await notifyStoreLowStock({
            businessId: params.businessId,
            productId: item.productId,
            productName: item.productName || current.data.name || item.productId,
            stockQuantity: nextStock,
            eventKey: `confirm:${now}:${nextStock}:${item.quantity}`,
          }).catch(() => {});
        }
        break;
      }
    }
  }

  return {
    ok: true,
    status: 200,
    alreadyConfirmed: false,
    stockReduced: updatedProducts.length > 0,
    order: confirmedOrder,
    products: updatedProducts,
  };
}

export async function rejectOrderDraft(params: {
  businessId: string;
  orderId: string;
}): Promise<{ ok: boolean; status: number; order?: Order; error?: string }> {
  const ordersCollection = `businesses/${params.businessId}/orders`;
  const orderRef = await getServerDocWithUpdateTime<Order>(ordersCollection, params.orderId);
  if (!orderRef?.data) {
    return { ok: false, status: 404, error: 'Order draft was not found.' };
  }
  if (!DRAFT_STATUSES.has(orderRef.data.status)) {
    return { ok: true, status: 200, order: orderRef.data };
  }
  const rejected: Order = {
    ...orderRef.data,
    status: 'rejected',
    updatedAt: new Date().toISOString(),
  };
  const written = await setServerDocWithPrecondition(
    ordersCollection,
    params.orderId,
    rejected,
    orderRef.updateTime
  );
  if (!written) {
    const latest = await getServerDocWithUpdateTime<Order>(ordersCollection, params.orderId);
    return { ok: Boolean(latest?.data), status: latest?.data ? 200 : 404, order: latest?.data };
  }
  return { ok: true, status: 200, order: rejected };
}

export function orderDraftMissingFields(order: Pick<Order, 'customerName' | 'phone' | 'wilaya' | 'address' | 'items'>): string[] {
  const missing: string[] = [];
  if (!order.items || order.items.length === 0) missing.push('product');
  if (!order.items?.some((i: OrderItem) => Number(i.quantity) > 0)) missing.push('quantity');
  if (!order.customerName || !order.customerName.trim() || order.customerName.trim() === 'Customer') {
    missing.push('name');
  }
  if (!order.phone || order.phone.trim().length < 6) missing.push('phone');
  if (!order.wilaya || !order.wilaya.trim()) missing.push('wilaya');
  if (!order.address || !order.address.trim()) missing.push('address');
  return missing;
}
