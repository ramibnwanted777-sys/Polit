import { getFirebaseAuthHeaders } from './firebaseClient';

/**
 * Creates one stable key for one stock-change event. Keep the returned value
 * when retrying the same notification request so the server cannot duplicate.
 */
export function createStockAlertEventKey(params: {
  productId: string;
  previousStock?: number;
  stockQuantity: number;
}): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${params.productId}:${params.previousStock ?? 'new'}->${params.stockQuantity}:${randomPart}`;
}

/**
 * Reports a saved stock change to the server so a low-stock notification is
 * created for every low-stock result. Call this only AFTER the product write
 * succeeded. In local demo mode there is no cloud auth, so it is a no-op.
 */
export async function reportLowStockAfterChange(params: {
  businessId: string;
  productId: string;
  previousStock?: number;
  stockQuantity: number;
  eventKey: string;
}): Promise<void> {
  if (!params.businessId || !params.productId) return;
  if (Number(params.stockQuantity) > 5) return;
  try {
    const headers = await getFirebaseAuthHeaders();
    if (!headers.Authorization) return;
    await fetch(`/api/products/${encodeURIComponent(params.productId)}/stock-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      credentials: 'include',
      body: JSON.stringify({
        businessId: params.businessId,
        expectedStock: params.stockQuantity,
        previousStock: params.previousStock,
        eventKey: params.eventKey,
      }),
    });
  } catch {
    // A notification failure must never undo or block the saved stock change.
  }
}
