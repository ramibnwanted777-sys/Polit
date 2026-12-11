/**
 * OrderPilot AI — Client-Side IndexedDB Storage & Synchronization Engine
 * Handles offline caching, offline order drafts, and safe synchronization with Supabase.
 */

import type { Order, Product, Conversation } from '../shared/types';

const DB_NAME = 'orderpilot_cache_v2';
const DB_VERSION = 1;

export interface OfflineDraftOrder {
  id: string;
  storeId: string;
  order: Partial<Order>;
  createdAt: string;
  synced: boolean;
  syncAttempts: number;
  lastError?: string;
}

let dbInstance: IDBDatabase | null = null;
let dbInitPromise: Promise<IDBDatabase> | null = null;

export function openLocalDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB not supported in this environment.'));
  }

  if (dbInstance) return Promise.resolve(dbInstance);
  if (dbInitPromise) return dbInitPromise;

  dbInitPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains('cached_products')) {
        const store = db.createObjectStore('cached_products', { keyPath: 'id' });
        store.createIndex('storeId', 'businessId', { unique: false });
      }

      if (!db.objectStoreNames.contains('cached_orders')) {
        const store = db.createObjectStore('cached_orders', { keyPath: 'id' });
        store.createIndex('storeId', 'storeId', { unique: false });
      }

      if (!db.objectStoreNames.contains('cached_conversations')) {
        const store = db.createObjectStore('cached_conversations', { keyPath: 'id' });
        store.createIndex('storeId', 'storeId', { unique: false });
      }

      if (!db.objectStoreNames.contains('offline_drafts')) {
        const store = db.createObjectStore('offline_drafts', { keyPath: 'id' });
        store.createIndex('synced', 'synced', { unique: false });
        store.createIndex('storeId', 'storeId', { unique: false });
      }

      if (!db.objectStoreNames.contains('local_preferences')) {
        db.createObjectStore('local_preferences', { keyPath: 'key' });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = (event.target as IDBOpenDBRequest).result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      reject((event.target as IDBOpenDBRequest).error);
    };
  });

  return dbInitPromise;
}

/**
 * Cache products locally in IndexedDB
 */
export async function cacheProductsLocally(products: Product[]): Promise<void> {
  try {
    const db = await openLocalDb();
    const tx = db.transaction('cached_products', 'readwrite');
    const store = tx.objectStore('cached_products');
    for (const p of products) {
      store.put(p);
    }
  } catch (err) {
    console.warn('[LocalDB] Cache products failed:', err);
  }
}

/**
 * Read cached products from IndexedDB
 */
export async function getCachedProducts(storeId: string): Promise<Product[]> {
  try {
    const db = await openLocalDb();
    return new Promise((resolve) => {
      const tx = db.transaction('cached_products', 'readonly');
      const store = tx.objectStore('cached_products');
      const index = store.index('storeId');
      const request = index.getAll(storeId);
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

/**
 * Save an offline order draft in IndexedDB
 */
export async function saveOfflineOrderDraft(
  storeId: string,
  draft: Partial<Order>
): Promise<string> {
  const db = await openLocalDb();
  const draftId = draft.id || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const record: OfflineDraftOrder = {
    id: draftId,
    storeId,
    order: { ...draft, id: draftId },
    createdAt: new Date().toISOString(),
    synced: false,
    syncAttempts: 0,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction('offline_drafts', 'readwrite');
    const store = tx.objectStore('offline_drafts');
    const req = store.put(record);
    req.onsuccess = () => resolve(draftId);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Get all unsynced offline order drafts
 */
export async function getUnsyncedOrderDrafts(storeId: string): Promise<OfflineDraftOrder[]> {
  try {
    const db = await openLocalDb();
    return new Promise((resolve) => {
      const tx = db.transaction('offline_drafts', 'readonly');
      const store = tx.objectStore('offline_drafts');
      const req = store.getAll();
      req.onsuccess = () => {
        const all: OfflineDraftOrder[] = req.result || [];
        resolve(all.filter((d) => d.storeId === storeId && !d.synced));
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

/**
 * Mark offline draft as synced
 */
export async function markDraftOrderSynced(draftId: string): Promise<void> {
  try {
    const db = await openLocalDb();
    const tx = db.transaction('offline_drafts', 'readwrite');
    const store = tx.objectStore('offline_drafts');
    store.delete(draftId);
  } catch (err) {
    console.warn('[LocalDB] Mark draft synced failed:', err);
  }
}

/**
 * Store non-sensitive UI preference
 */
export async function setLocalPreference<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openLocalDb();
    const tx = db.transaction('local_preferences', 'readwrite');
    tx.objectStore('local_preferences').put({ key, value, updatedAt: Date.now() });
  } catch {
    // Non-fatal
  }
}

/**
 * Retrieve non-sensitive UI preference
 */
export async function getLocalPreference<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openLocalDb();
    return new Promise((resolve) => {
      const tx = db.transaction('local_preferences', 'readonly');
      const req = tx.objectStore('local_preferences').get(key);
      req.onsuccess = () => {
        if (req.result && req.result.value !== undefined) {
          resolve(req.result.value as T);
        } else {
          resolve(fallback);
        }
      };
      req.onerror = () => resolve(fallback);
    });
  } catch {
    return fallback;
  }
}
