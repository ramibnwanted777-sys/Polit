import type { Product } from '../shared/types';
import { getServerDoc } from './firestoreRest';
import { notifyStoreLowStock } from './storeNotifications';

const LOW_STOCK_THRESHOLD = 5;

export interface StockAlertResult {
  ok: boolean;
  status: number;
  skipped?: 'not_found' | 'stock_mismatch' | 'above_threshold';
  notification?: Awaited<ReturnType<typeof notifyStoreLowStock>>;
  product?: Pick<Product, 'id' | 'name' | 'stockQuantity' | 'available'>;
  error?: string;
}

/**
 * Single server-side entry point for low-stock alerts after a product stock
 * change. It reads the stored product fresh so the alert always matches the
 * stock that was really saved. The client supplies one eventKey per stock
 * change; retries of the same write keep the same key and cannot duplicate.
 */
export async function notifyLowStockForStoredProduct(params: {
  businessId: string;
  productId: string;
  expectedStock?: number;
  eventKey: string;
}): Promise<StockAlertResult> {
  const businessId = params.businessId.trim();
  const productId = params.productId.trim();
  const eventKey = params.eventKey.trim();
  if (!businessId || !productId || !eventKey) {
    return { ok: false, status: 400, error: 'businessId, productId, and eventKey are required.' };
  }
  if (eventKey.length > 160) {
    return { ok: false, status: 400, error: 'eventKey is too long.' };
  }

  const product = await getServerDoc<Product>(
    `businesses/${businessId}/products`,
    productId
  );
  if (!product) {
    return { ok: false, status: 404, skipped: 'not_found', error: 'Product was not found.' };
  }

  const stockQuantity = Number(product.stockQuantity) || 0;
  if (
    typeof params.expectedStock === 'number' &&
    Number.isFinite(params.expectedStock) &&
    stockQuantity !== params.expectedStock
  ) {
    return {
      ok: true,
      status: 200,
      skipped: 'stock_mismatch',
      product: {
        id: product.id,
        name: product.name,
        stockQuantity,
        available: product.available,
      },
    };
  }

  if (stockQuantity > LOW_STOCK_THRESHOLD) {
    return {
      ok: true,
      status: 200,
      skipped: 'above_threshold',
      product: {
        id: product.id,
        name: product.name,
        stockQuantity,
        available: product.available,
      },
    };
  }

  const notification = await notifyStoreLowStock({
    businessId,
    productId,
    productName: product.name || productId,
    stockQuantity,
    eventKey,
  });
  return {
    ok: true,
    status: 200,
    notification,
    product: {
      id: product.id,
      name: product.name,
      stockQuantity,
      available: product.available,
    },
  };
}
