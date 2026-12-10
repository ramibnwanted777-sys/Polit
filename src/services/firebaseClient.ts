import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  collection,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function logoutFirebaseUser(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged };

export async function ensureUserProfileInFirestore(user: User, preferredLanguage: 'ar' | 'fr' | 'en') {
  const userPath = `users/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    const displayName = user.displayName || user.email?.split('@')[0] || 'Store Owner';
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        preferredLanguage,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        preferredLanguage,
        updatedAt: serverTimestamp(),
      });
    }
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        email: user.email || 'user@orderpilot.local',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: user.email || 'user@orderpilot.local',
        updatedAt: serverTimestamp(),
      });
    }

    // Fire-and-forget sync to server registry
    void fetch('/api/sync/user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: user.uid,
        email: user.email || '',
        displayName,
        preferredLanguage,
      }),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function loadUserBusinessesFromFirestore(uid: string) {
  const path = 'businesses';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(10));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createBusinessInFirestore(business: {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  description: string;
  language: 'ar' | 'fr' | 'en';
  currency: string;
  onboardingCompleted: boolean;
  onboardingStep: number;
}) {
  const path = `businesses/${business.id}`;
  try {
    await setDoc(doc(db, 'businesses', business.id), {
      id: business.id,
      ownerId: business.ownerId,
      name: business.name,
      category: business.category,
      description: business.description,
      language: business.language,
      currency: business.currency,
      onboardingCompleted: business.onboardingCompleted,
      onboardingStep: business.onboardingStep,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Fire-and-forget sync to server registry
    void fetch('/api/sync/business', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: business.id,
        ownerId: business.ownerId,
        name: business.name,
        category: business.category,
        description: business.description,
        language: business.language,
        currency: business.currency,
      }),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBusinessInFirestore(
  businessId: string,
  patch: {
    name?: string;
    category?: string;
    description?: string;
    language?: 'ar' | 'fr' | 'en';
    currency?: string;
    onboardingCompleted?: boolean;
    onboardingStep?: number;
  }
) {
  const path = `businesses/${businessId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadBusinessProductsFromFirestore(businessId: string) {
  const path = `businesses/${businessId}/products`;
  try {
    const q = query(
      collection(db, 'businesses', businessId, 'products'),
      where('businessId', '==', businessId),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProductToFirestore(businessId: string, product: {
  id: string;
  name: string;
  description: string;
  sku: string;
  category: string;
  price: number;
  salePrice?: number;
  stockQuantity: number;
  available: boolean;
  sizes: string[];
  colors: string[];
}, isNew: boolean) {
  const path = `businesses/${businessId}/products/${product.id}`;
  try {
    const payload = {
      businessId,
      name: product.name,
      description: product.description,
      sku: product.sku,
      category: product.category,
      price: product.price,
      ...(typeof product.salePrice === 'number' ? { salePrice: product.salePrice } : {}),
      stockQuantity: product.stockQuantity,
      available: product.available,
      sizes: product.sizes,
      colors: product.colors,
      updatedAt: serverTimestamp(),
      ...(isNew ? { createdAt: serverTimestamp() } : {}),
    };
    if (isNew) {
      await setDoc(doc(db, 'businesses', businessId, 'products', product.id), payload);
    } else {
      await updateDoc(doc(db, 'businesses', businessId, 'products', product.id), payload);
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteProductFromFirestore(businessId: string, productId: string) {
  const path = `businesses/${businessId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
