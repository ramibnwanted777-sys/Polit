import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
  onAuthStateChanged as firebaseOnAuthStateChanged,
  type Auth,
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
  Timestamp,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  getFirebaseRuntimeDiagnostics,
  isFirebaseClientConfigured,
  resolvedFirebaseConfig,
} from './firebaseConfig';
import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  AiSettings,
  AutomationRule,
  BusinessKnowledge,
  BusinessSubscriptionRecord,
  ChannelIntegration,
  ChannelType,
  Conversation,
  Currency,
  Customer,
  DeliveryArea,
  EditableLayerDesign,
  FaqEntry,
  GeminiChatMessage,
  GeminiChatModelId,
  GeminiChatSession,
  Language,
  Message,
  NotificationItem,
  Order,
  OrderChannel,
  OrderItem,
  OrderStatus,
  PaymentRequest,
  PaymentRequestStatus,
  SubscriptionPlan,
  SubscriptionStatus,
  TeamMember,
  UiMode,
  UserAccountSummary,
} from '../shared/types';

export const firebaseConfigured = isFirebaseClientConfigured();
export { getFirebaseRuntimeDiagnostics };

const app: FirebaseApp | null = firebaseConfigured
  ? initializeApp({
      apiKey: resolvedFirebaseConfig.apiKey,
      authDomain: resolvedFirebaseConfig.authDomain,
      projectId: resolvedFirebaseConfig.projectId,
      storageBucket: resolvedFirebaseConfig.storageBucket,
      messagingSenderId: resolvedFirebaseConfig.messagingSenderId,
      appId: resolvedFirebaseConfig.appId,
      ...(resolvedFirebaseConfig.measurementId
        ? { measurementId: resolvedFirebaseConfig.measurementId }
        : {}),
    })
  : null;

export const db: Firestore = app
  ? resolvedFirebaseConfig.firestoreDatabaseId &&
    resolvedFirebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId)
    : getFirestore(app)
  : (null as unknown as Firestore);

export const auth: Auth = app ? getAuth(app) : (null as unknown as Auth);

const SUPER_ADMIN_DEFAULT_EMAILS = new Set([
  'ramimc679@gmail.com',
  'ramibusnes@gmail.com',
  'ramibnwanted777@gmail.com',
]);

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

function toIsoString(val: unknown, fallback?: string): string {
  if (!val) return fallback || new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    return new Date(Number((val as { seconds: number }).seconds) * 1000).toISOString();
  }
  return fallback || new Date().toISOString();
}

function sanitizeId(raw: string, prefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return cleaned || `${prefix}_${Date.now().toString(36)}`;
}

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

const VALID_CURRENCIES: Currency[] = ['DZD', 'EUR', 'USD', 'MAD', 'TND'];
function normalizeCurrency(val: unknown): Currency {
  const str = String(val || 'DZD').toUpperCase();
  if ((VALID_CURRENCIES as string[]).includes(str)) return str as Currency;
  return 'DZD';
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (!firebaseConfigured || !db) return false;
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

function assertAuthReady(): Auth {
  if (!firebaseConfigured || !auth) {
    throw new Error(
      `auth/configuration-not-found: Missing Firebase Web App credentials (VITE_FIREBASE_API_KEY, VITE_FIREBASE_APP_ID) for project ${resolvedFirebaseConfig.projectId}.`
    );
  }
  return auth;
}

export async function signInWithGooglePopup(): Promise<User> {
  const readyAuth = assertAuthReady();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(readyAuth, provider);
  return result.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const readyAuth = assertAuthReady();
  const result = await signInWithEmailAndPassword(readyAuth, email.trim(), password);
  return result.user;
}

export async function registerWithEmail(
  email: string,
  password: string,
  fullName: string
): Promise<User> {
  const readyAuth = assertAuthReady();
  const result = await createUserWithEmailAndPassword(readyAuth, email.trim(), password);
  const cleanName = clampString(fullName.trim() || email.split('@')[0] || 'Store Owner', 120);
  if (cleanName) {
    await updateProfile(result.user, { displayName: cleanName }).catch(() => {});
  }
  await sendEmailVerification(result.user).catch(() => {});
  return result.user;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const readyAuth = assertAuthReady();
  await sendPasswordResetEmail(readyAuth, email.trim());
}

export async function resendVerificationEmail(): Promise<void> {
  const readyAuth = assertAuthReady();
  if (!readyAuth.currentUser) {
    throw new Error('auth/no-current-user');
  }
  await sendEmailVerification(readyAuth.currentUser);
}

export async function reloadFirebaseUser(): Promise<User | null> {
  if (!auth?.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export async function logoutFirebaseUser(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export function onAuthStateChanged(
  authInstance: Auth | null,
  callback: (user: User | null) => void
): () => void {
  if (!authInstance) {
    queueMicrotask(() => callback(null));
    return () => {};
  }
  return firebaseOnAuthStateChanged(authInstance, callback);
}

export async function getFirebaseAuthHeaders(
  explicitToken?: string | null
): Promise<Record<string, string>> {
  const token =
    explicitToken ||
    (auth?.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function ensureUserProfileInFirestore(user: User, preferredLanguage: 'ar' | 'fr' | 'en') {
  const userPath = `users/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    const displayName = clampString(
      user.displayName || user.email?.split('@')[0] || 'Store Owner',
      120
    );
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
    const email = clampString(user.email || 'user@orderpilot.local', 254);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        email,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email,
        updatedAt: serverTimestamp(),
      });
    }

    // Fire-and-forget sync to server registry with verified ID token
    void user
      .getIdToken()
      .then((idToken) =>
        fetch('/api/sync/user', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            uid: user.uid,
            email: user.email || '',
            displayName,
            preferredLanguage,
          }),
        })
      )
      .catch(() => {});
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
  ownerEmail?: string;
}) {
  const path = `businesses/${business.id}`;
  try {
    await setDoc(doc(db, 'businesses', business.id), {
      id: business.id,
      ownerId: business.ownerId,
      name: clampString(business.name, 140),
      category: clampString(business.category, 80),
      description: clampString(business.description, 2000),
      language: business.language,
      currency: normalizeCurrency(business.currency),
      onboardingCompleted: business.onboardingCompleted,
      onboardingStep: Math.min(13, Math.max(1, Number(business.onboardingStep) || 1)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Also initialize 14-day Free Starter trialing subscription in Firestore
    const start = new Date();
    const expires = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);
    const subRef = doc(db, 'businessSubscriptions', business.id);
    const existingSub = await getDoc(subRef);
    if (!existingSub.exists()) {
      await setDoc(subRef, {
        id: business.id,
        businessId: business.id,
        businessName: clampString(business.name, 140),
        ownerId: business.ownerId,
        ownerEmail: clampString(business.ownerEmail || auth.currentUser?.email || '', 254),
        planId: 'free',
        planName: 'Free Starter',
        status: 'trialing',
        billingCycle: 'monthly',
        startDate: Timestamp.fromDate(start),
        expiresAt: Timestamp.fromDate(expires),
        pricePaid: 0,
        currency: normalizeCurrency(business.currency),
        autoRenew: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Fire-and-forget sync to server registry with verified ID token
    void (auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(''))
      .then((idToken) =>
        fetch('/api/sync/business', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            id: business.id,
            ownerId: business.ownerId,
            ownerEmail: business.ownerEmail || auth.currentUser?.email || '',
            name: business.name,
            category: business.category,
            description: business.description,
            language: business.language,
            currency: business.currency,
          }),
        })
      )
      .catch(() => {});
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
    workingHours?: string;
    deliveryAreas?: DeliveryArea[];
    offersDelivery?: boolean;
    uiMode?: UiMode;
    aiActivatedAt?: string;
    autoPilotConfiguredAt?: string;
    customAiOverrideEnabled?: boolean;
  }
) {
  if (!db) return;
  const path = `businesses/${businessId}`;
  try {
    const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.name !== undefined) cleanPatch.name = clampString(patch.name, 140) || 'My Store';
    if (patch.category !== undefined) cleanPatch.category = clampString(patch.category, 80);
    if (patch.description !== undefined) cleanPatch.description = clampString(patch.description, 2000);
    if (patch.language !== undefined) cleanPatch.language = patch.language;
    if (patch.currency !== undefined) cleanPatch.currency = normalizeCurrency(patch.currency);
    if (patch.onboardingCompleted !== undefined) cleanPatch.onboardingCompleted = Boolean(patch.onboardingCompleted);
    if (patch.onboardingStep !== undefined) {
      cleanPatch.onboardingStep = Math.min(13, Math.max(1, Number(patch.onboardingStep) || 1));
    }
    if (patch.workingHours !== undefined) cleanPatch.workingHours = clampString(patch.workingHours, 400);
    if (patch.deliveryAreas !== undefined) {
      cleanPatch.deliveryAreas = patch.deliveryAreas.slice(0, 60).map((a) => ({
        id: sanitizeId(a.id, 'area'),
        name: clampString(a.name, 100),
        fee: Math.max(0, Number(a.fee) || 0),
        estimatedDays: clampString(a.estimatedDays || '', 40),
      }));
    }
    if (patch.offersDelivery !== undefined) cleanPatch.offersDelivery = Boolean(patch.offersDelivery);
    if (patch.uiMode !== undefined) cleanPatch.uiMode = patch.uiMode;
    if (patch.aiActivatedAt !== undefined) cleanPatch.aiActivatedAt = clampString(patch.aiActivatedAt, 64);
    if (patch.autoPilotConfiguredAt !== undefined) {
      cleanPatch.autoPilotConfiguredAt = clampString(patch.autoPilotConfiguredAt, 64);
    }
    if (patch.customAiOverrideEnabled !== undefined) {
      cleanPatch.customAiOverrideEnabled = Boolean(patch.customAiOverrideEnabled);
    }
    await updateDoc(doc(db, 'businesses', businessId), cleanPatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadBusinessProductsFromFirestore(businessId: string) {
  if (!db) return [];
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

export async function saveProductToFirestore(
  businessId: string,
  product: {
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
    imageUrl?: string;
  },
  isNew: boolean
) {
  if (!db) return;
  const path = `businesses/${businessId}/products/${product.id}`;
  try {
    const payload: Record<string, unknown> = {
      businessId,
      name: clampString(product.name, 160),
      description: clampString(product.description, 2000),
      sku: clampString(product.sku, 64),
      category: clampString(product.category, 80),
      price: Math.max(0, Number(product.price) || 0),
      ...(typeof product.salePrice === 'number' ? { salePrice: Math.max(0, product.salePrice) } : {}),
      stockQuantity: Math.max(0, Number(product.stockQuantity) || 0),
      available: product.available,
      sizes: product.sizes.slice(0, 20),
      colors: product.colors.slice(0, 20),
      ...(product.imageUrl && product.imageUrl.length <= 240000
        ? { imageUrl: product.imageUrl }
        : {}),
      updatedAt: serverTimestamp(),
      ...(isNew ? { createdAt: serverTimestamp() } : {}),
    };
    const ref = doc(db, 'businesses', businessId, 'products', product.id);
    if (isNew) {
      await setDoc(ref, payload);
    } else {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
      } else {
        await updateDoc(ref, payload);
      }
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteProductFromFirestore(businessId: string, productId: string) {
  if (!db) return;
  const path = `businesses/${businessId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Default Subscription Plans & Mapper ─────────────────────────────────────
export function getDefaultSubscriptionPlans(): SubscriptionPlan[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'free',
      name: 'Free Starter',
      tier: 'free',
      description: 'تجربة مجانية للمتاجر الناشئة لتجربة الموظف الذكي',
      priceMonthly: 0,
      priceYearly: 0,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 100,
        dailyUsageLimit: 15,
        maxActiveConversations: 25,
        allowedFeatures: ['auto_reply', 'suggested_reply'],
        advancedAiAccess: false,
      },
      productLimit: 20,
      teamMemberLimit: 1,
      channelLimit: 1,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'starter',
      name: 'Starter Plan',
      tier: 'starter',
      description: 'مناسب للمتاجر الفردية والنمو الأولي عبر إنستغرام أو واتساب',
      priceMonthly: 3900,
      priceYearly: 39000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 1000,
        dailyUsageLimit: 50,
        maxActiveConversations: 100,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction'],
        advancedAiAccess: false,
      },
      productLimit: 100,
      teamMemberLimit: 3,
      channelLimit: 2,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'pro',
      name: 'Pro Pilot',
      tier: 'pro',
      description: 'الخطة الأكثر شعبية للمتاجر النشطة مع ردود فورية واستخراج طلبات تلقائي',
      priceMonthly: 7900,
      priceYearly: 79000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 5000,
        dailyUsageLimit: 200,
        maxActiveConversations: 500,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction', 'advanced_ai'],
        advancedAiAccess: true,
      },
      productLimit: -1,
      teamMemberLimit: 10,
      channelLimit: 3,
      enabled: true,
      isPopular: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'business',
      name: 'Enterprise Business',
      tier: 'business',
      description: 'للمتاجر الكبرى والماركات مع محادثات غير محدودة وتصعيد بشري فائق',
      priceMonthly: 14900,
      priceYearly: 149000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: -1,
        dailyUsageLimit: 1000,
        maxActiveConversations: -1,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction', 'advanced_ai'],
        advancedAiAccess: true,
      },
      productLimit: -1,
      teamMemberLimit: -1,
      channelLimit: 3,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function docToSubscriptionPlan(id: string, d: Record<string, unknown>): SubscriptionPlan {
  return {
    id: String(d.id || id),
    name: String(d.name || id),
    tier: String(d.tier || 'starter'),
    description: String(d.description || ''),
    priceMonthly: Number(d.priceMonthly ?? 0),
    priceYearly: Number(d.priceYearly ?? 0),
    currency: normalizeCurrency(d.currency),
    durationDays: Number(d.durationDays ?? 30),
    aiLimits: {
      messagesPerMonth: Number(d.messagesPerMonth ?? 100),
      dailyUsageLimit: Number(d.dailyUsageLimit ?? 15),
      maxActiveConversations: Number(d.maxActiveConversations ?? 25),
      allowedFeatures: Array.isArray(d.allowedFeatures)
        ? (d.allowedFeatures as string[])
        : ['auto_reply', 'suggested_reply'],
      advancedAiAccess: Boolean(d.advancedAiAccess),
    },
    productLimit: Number(d.productLimit ?? 20),
    teamMemberLimit: Number(d.teamMemberLimit ?? 1),
    channelLimit: Math.max(1, Number(d.channelLimit ?? 1)),
    enabled: d.enabled !== false,
    isPopular: Boolean(d.isPopular),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

function subscriptionPlanToFirestorePayload(plan: SubscriptionPlan, isCreate: boolean) {
  const validTiers = ['free', 'starter', 'pro', 'business', 'custom'];
  const tier = validTiers.includes(plan.tier) ? plan.tier : 'custom';
  const common = {
    name: clampString(plan.name, 120),
    tier,
    description: clampString(plan.description || '', 600),
    priceMonthly: Math.max(0, Number(plan.priceMonthly) || 0),
    priceYearly: Math.max(0, Number(plan.priceYearly) || 0),
    currency: normalizeCurrency(plan.currency),
    durationDays: Math.min(3650, Math.max(1, Number(plan.durationDays) || 30)),
    messagesPerMonth: Math.max(-1, Number(plan.aiLimits?.messagesPerMonth ?? 1000)),
    dailyUsageLimit: Math.max(-1, Number(plan.aiLimits?.dailyUsageLimit ?? 50)),
    maxActiveConversations: Math.max(-1, Number(plan.aiLimits?.maxActiveConversations ?? 100)),
    allowedFeatures: (plan.aiLimits?.allowedFeatures || ['auto_reply', 'suggested_reply']).slice(0, 10),
    advancedAiAccess: Boolean(plan.aiLimits?.advancedAiAccess),
    productLimit: Math.max(-1, Number(plan.productLimit ?? 100)),
    teamMemberLimit: Math.max(-1, Number(plan.teamMemberLimit ?? 3)),
    channelLimit: Math.max(1, Number(plan.channelLimit ?? 1)),
    enabled: plan.enabled !== false,
    isPopular: Boolean(plan.isPopular),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) {
    return {
      id: sanitizeId(plan.id, 'plan'),
      ...common,
      createdAt: serverTimestamp(),
    };
  }
  return common;
}

export async function loadSubscriptionPlansFromFirestore(onlyEnabled = false): Promise<SubscriptionPlan[]> {
  const path = 'subscriptionPlans';
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    if (snap.empty) {
      return getDefaultSubscriptionPlans().filter((p) => (onlyEnabled ? p.enabled : true));
    }
    const list = snap.docs
      .map((d) => docToSubscriptionPlan(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.priceMonthly - b.priceMonthly);
    return onlyEnabled ? list.filter((p) => p.enabled) : list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function seedDefaultPlansInFirestore(): Promise<SubscriptionPlan[]> {
  const defaults = getDefaultSubscriptionPlans();
  const path = 'subscriptionPlans';
  try {
    const existing = await getDocs(query(collection(db, path), limit(50)));
    if (!existing.empty) {
      return existing.docs
        .map((d) => docToSubscriptionPlan(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.priceMonthly - b.priceMonthly);
    }
    for (const plan of defaults) {
      await setDoc(doc(db, path, plan.id), subscriptionPlanToFirestorePayload(plan, true));
    }
    return defaults;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertSubscriptionPlanInFirestore(
  plan: SubscriptionPlan
): Promise<SubscriptionPlan> {
  const planId = sanitizeId(plan.id, 'plan');
  const path = `subscriptionPlans/${planId}`;
  try {
    const ref = doc(db, 'subscriptionPlans', planId);
    const snap = await getDoc(ref);
    const isCreate = !snap.exists();
    if (isCreate) {
      await setDoc(ref, subscriptionPlanToFirestorePayload({ ...plan, id: planId }, true));
    } else {
      await updateDoc(ref, subscriptionPlanToFirestorePayload({ ...plan, id: planId }, false));
    }
    await recordPlatformAuditLogInFirestore({
      action: isCreate ? 'CREATE_PLAN' : 'UPDATE_PLAN',
      targetType: 'plan',
      targetId: planId,
      targetName: plan.name,
      details: `${isCreate ? 'Created' : 'Updated'} plan ${plan.name} (${planId}) — ${plan.priceMonthly} ${plan.currency}`,
    });
    return { ...plan, id: planId, updatedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSubscriptionPlanInFirestore(planId: string): Promise<{ ok: boolean; error?: string }> {
  const path = `subscriptionPlans/${planId}`;
  try {
    const subsSnap = await getDocs(query(collection(db, 'businessSubscriptions'), limit(100)));
    const activeUsage = subsSnap.docs.filter((d) => {
      const data = d.data();
      return data.planId === planId && (data.status === 'active' || data.status === 'trialing');
    });
    if (activeUsage.length > 0) {
      return {
        ok: false,
        error: `Cannot delete plan "${planId}". It is assigned to ${activeUsage.length} active business subscription(s).`,
      };
    }
    await deleteDoc(doc(db, 'subscriptionPlans', planId));
    await recordPlatformAuditLogInFirestore({
      action: 'DELETE_PLAN',
      targetType: 'plan',
      targetId: planId,
      details: `Deleted subscription plan ${planId}`,
    });
    return { ok: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Business Subscriptions ──────────────────────────────────────────────────
function docToBusinessSubscription(id: string, d: Record<string, unknown>): BusinessSubscriptionRecord {
  return {
    id: String(d.id || id),
    businessId: String(d.businessId || id),
    businessName: String(d.businessName || `Store #${id.slice(0, 8)}`),
    ownerId: String(d.ownerId || ''),
    ownerEmail: String(d.ownerEmail || ''),
    planId: String(d.planId || 'free'),
    planName: String(d.planName || 'Free Starter'),
    status: (d.status as SubscriptionStatus) || 'trialing',
    billingCycle: d.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    startDate: toIsoString(d.startDate),
    expiresAt: toIsoString(d.expiresAt),
    pricePaid: Number(d.pricePaid ?? 0),
    currency: normalizeCurrency(d.currency),
    autoRenew: Boolean(d.autoRenew),
    ...(d.suspendedReason ? { suspendedReason: String(d.suspendedReason) } : {}),
    ...(d.notes ? { notes: String(d.notes) } : {}),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

export async function loadBusinessSubscriptionFromFirestore(
  businessId: string,
  opts?: { ownerId?: string; businessName?: string; ownerEmail?: string }
): Promise<{
  subscription: BusinessSubscriptionRecord | null;
  daysRemaining: number;
  isExpired: boolean;
  isSuspended: boolean;
}> {
  const path = `businessSubscriptions/${businessId}`;
  try {
    const bizRef = doc(db, 'businesses', businessId);
    const subRef = doc(db, 'businessSubscriptions', businessId);
    const [bizSnap, subSnap] = await Promise.all([getDoc(bizRef), getDoc(subRef)]);

    const bizSuspended = bizSnap.exists() ? Boolean(bizSnap.data()?.isSuspended) : false;

    if (!subSnap.exists()) {
      const currentUid = auth.currentUser?.uid;
      if (
        bizSnap.exists() &&
        currentUid &&
        bizSnap.data()?.ownerId === currentUid
      ) {
        const start = new Date();
        const expires = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);
        const createdPayload = {
          id: businessId,
          businessId,
          businessName: clampString(opts?.businessName || bizSnap.data()?.name || 'My Store', 140),
          ownerId: currentUid,
          ownerEmail: clampString(opts?.ownerEmail || auth.currentUser?.email || '', 254),
          planId: 'free',
          planName: 'Free Starter',
          status: 'trialing' as const,
          billingCycle: 'monthly' as const,
          startDate: Timestamp.fromDate(start),
          expiresAt: Timestamp.fromDate(expires),
          pricePaid: 0,
          currency: normalizeCurrency(bizSnap.data()?.currency || 'DZD'),
          autoRenew: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(subRef, createdPayload);
        const record: BusinessSubscriptionRecord = {
          ...createdPayload,
          startDate: start.toISOString(),
          expiresAt: expires.toISOString(),
          createdAt: start.toISOString(),
          updatedAt: start.toISOString(),
        };
        return {
          subscription: record,
          daysRemaining: 14,
          isExpired: false,
          isSuspended: bizSuspended,
        };
      }
      return {
        subscription: null,
        daysRemaining: 14,
        isExpired: false,
        isSuspended: bizSuspended,
      };
    }

    const sub = docToBusinessSubscription(subSnap.id, subSnap.data() as Record<string, unknown>);
    const nowMs = Date.now();
    const expiryMs = new Date(sub.expiresAt).getTime();
    const daysRemaining = Math.max(0, Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24)));
    const isExpired = sub.status === 'expired' || nowMs > expiryMs;
    const isSuspended = bizSuspended || sub.status === 'suspended';

    return { subscription: sub, daysRemaining, isExpired, isSuspended };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function assignBusinessSubscriptionInFirestore(params: {
  businessId: string;
  businessName?: string;
  ownerId?: string;
  ownerEmail?: string;
  plan: SubscriptionPlan;
  billingCycle: 'monthly' | 'yearly';
  durationDays?: number;
  notes?: string;
}): Promise<BusinessSubscriptionRecord> {
  const businessId = sanitizeId(params.businessId, 'biz');
  const path = `businessSubscriptions/${businessId}`;
  try {
    const subRef = doc(db, 'businessSubscriptions', businessId);
    const bizRef = doc(db, 'businesses', businessId);
    const [subSnap, bizSnap] = await Promise.all([getDoc(subRef), getDoc(bizRef)]);

    const duration =
      params.durationDays ||
      (params.billingCycle === 'yearly' ? 365 : params.plan.durationDays || 30);
    const start = new Date();
    const expires = new Date(start.getTime() + duration * 24 * 60 * 60 * 1000);
    const pricePaid =
      params.billingCycle === 'yearly' ? params.plan.priceYearly : params.plan.priceMonthly;
    const resolvedOwnerId = sanitizeId(
      params.ownerId ||
        (subSnap.exists() ? String(subSnap.data()?.ownerId || '') : '') ||
        (bizSnap.exists() ? String(bizSnap.data()?.ownerId || '') : '') ||
        auth.currentUser?.uid ||
        'unknown',
      'user'
    );
    const resolvedBizName = clampString(
      params.businessName ||
        (subSnap.exists() ? String(subSnap.data()?.businessName || '') : '') ||
        (bizSnap.exists() ? String(bizSnap.data()?.name || '') : '') ||
        `Store #${businessId.slice(0, 8)}`,
      140
    );
    const resolvedOwnerEmail = clampString(
      params.ownerEmail ||
        (subSnap.exists() ? String(subSnap.data()?.ownerEmail || '') : '') ||
        '',
      254
    );

    const commonFields = {
      businessName: resolvedBizName,
      ownerEmail: resolvedOwnerEmail,
      planId: clampString(params.plan.id, 128),
      planName: clampString(params.plan.name, 120),
      status: 'active' as const,
      billingCycle: params.billingCycle,
      startDate: Timestamp.fromDate(start),
      expiresAt: Timestamp.fromDate(expires),
      pricePaid: Math.max(0, Number(pricePaid) || 0),
      currency: normalizeCurrency(params.plan.currency),
      autoRenew: false,
      notes: clampString(
        params.notes || `Activated by ${auth.currentUser?.email || 'admin'}`,
        600
      ),
      updatedAt: serverTimestamp(),
    };

    if (!subSnap.exists()) {
      await setDoc(subRef, {
        id: businessId,
        businessId,
        ownerId: resolvedOwnerId,
        ...commonFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(subRef, commonFields);
    }

    await recordPlatformAuditLogInFirestore({
      action: 'ACTIVATE_SUBSCRIPTION',
      targetType: 'subscription',
      targetId: businessId,
      targetName: resolvedBizName,
      details: `Activated ${params.plan.name} (${params.billingCycle}) until ${expires.toLocaleDateString()}`,
    });

    return {
      id: businessId,
      businessId,
      businessName: resolvedBizName,
      ownerId: resolvedOwnerId,
      ownerEmail: resolvedOwnerEmail,
      planId: params.plan.id,
      planName: params.plan.name,
      status: 'active',
      billingCycle: params.billingCycle,
      startDate: start.toISOString(),
      expiresAt: expires.toISOString(),
      pricePaid,
      currency: normalizeCurrency(params.plan.currency),
      autoRenew: false,
      notes: commonFields.notes,
      createdAt: start.toISOString(),
      updatedAt: start.toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function extendBusinessSubscriptionInFirestore(params: {
  businessId: string;
  extendDays: number;
  status?: 'trialing' | 'active' | 'expired' | 'suspended' | 'cancelled';
  reason?: string;
}): Promise<void> {
  const path = `businessSubscriptions/${params.businessId}`;
  try {
    const subRef = doc(db, 'businessSubscriptions', params.businessId);
    const snap = await getDoc(subRef);
    if (!snap.exists()) throw new Error('Subscription not found.');

    const currentExpiryIso = toIsoString(snap.data()?.expiresAt);
    const currentExpiryMs = new Date(currentExpiryIso).getTime();
    const baseMs = currentExpiryMs > Date.now() ? currentExpiryMs : Date.now();
    const nextExpiry = new Date(baseMs + params.extendDays * 24 * 60 * 60 * 1000);

    const patch: Record<string, unknown> = {
      expiresAt: Timestamp.fromDate(nextExpiry),
      status: params.status || 'active',
      updatedAt: serverTimestamp(),
    };
    if (params.reason) {
      patch.suspendedReason = clampString(params.reason, 400);
    }
    await updateDoc(subRef, patch);

    await recordPlatformAuditLogInFirestore({
      action: 'EXTEND_SUBSCRIPTION',
      targetType: 'subscription',
      targetId: params.businessId,
      targetName: String(snap.data()?.businessName || params.businessId),
      details: `Extended subscription by ${params.extendDays} days until ${nextExpiry.toLocaleDateString()}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ── Payment Requests ────────────────────────────────────────────────────────
function docToPaymentRequest(id: string, d: Record<string, unknown>): PaymentRequest {
  return {
    id: String(d.id || id),
    businessId: String(d.businessId || ''),
    businessName: String(d.businessName || ''),
    ownerId: String(d.ownerId || ''),
    ownerEmail: String(d.ownerEmail || ''),
    planId: String(d.planId || ''),
    planName: String(d.planName || ''),
    billingCycle: d.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    amount: Number(d.amount ?? 0),
    currency: normalizeCurrency(d.currency),
    status: (d.status as PaymentRequestStatus) || 'PENDING',
    ...(d.proofData ? { proofData: String(d.proofData) } : {}),
    ...(d.proofFileName ? { proofFileName: String(d.proofFileName) } : {}),
    ...(d.referenceNumber ? { referenceNumber: String(d.referenceNumber) } : {}),
    ...(d.customerNotes ? { customerNotes: String(d.customerNotes) } : {}),
    ...(d.adminNotes ? { adminNotes: String(d.adminNotes) } : {}),
    ...(d.reviewedBy ? { reviewedBy: String(d.reviewedBy) } : {}),
    ...(d.reviewedAt ? { reviewedAt: toIsoString(d.reviewedAt) } : {}),
    ...(d.activatedSubscriptionId
      ? { activatedSubscriptionId: String(d.activatedSubscriptionId) }
      : {}),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

export async function createPaymentRequestInFirestore(params: {
  businessId: string;
  businessName: string;
  ownerId: string;
  ownerEmail: string;
  plan: SubscriptionPlan;
  billingCycle: 'monthly' | 'yearly';
  proofData?: string;
  proofFileName?: string;
  referenceNumber?: string;
  customerNotes?: string;
}): Promise<PaymentRequest> {
  const reqId = `payreq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `paymentRequests/${reqId}`;
  try {
    const amount =
      params.billingCycle === 'yearly' ? params.plan.priceYearly : params.plan.priceMonthly;
    const ownerEmail = clampString(
      params.ownerEmail || auth.currentUser?.email || 'owner@orderpilot.local',
      254
    );
    const payload: Record<string, unknown> = {
      id: reqId,
      businessId: sanitizeId(params.businessId, 'biz'),
      businessName: clampString(params.businessName || 'My Store', 140),
      ownerId: sanitizeId(params.ownerId, 'user'),
      ownerEmail: ownerEmail.length >= 3 ? ownerEmail : 'owner@orderpilot.local',
      planId: clampString(params.plan.id, 128),
      planName: clampString(params.plan.name, 120),
      billingCycle: params.billingCycle,
      amount: Math.max(0, Number(amount) || 0),
      currency: normalizeCurrency(params.plan.currency),
      status: 'PENDING',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (params.proofData && params.proofData.length <= 150000) {
      payload.proofData = params.proofData;
    }
    if (params.proofFileName) {
      payload.proofFileName = clampString(params.proofFileName, 200);
    }
    if (params.referenceNumber) {
      payload.referenceNumber = clampString(params.referenceNumber, 120);
    }
    if (params.customerNotes) {
      payload.customerNotes = clampString(params.customerNotes, 1000);
    }

    await setDoc(doc(db, 'paymentRequests', reqId), payload);
    const nowIso = new Date().toISOString();
    return {
      id: reqId,
      businessId: String(payload.businessId),
      businessName: String(payload.businessName),
      ownerId: String(payload.ownerId),
      ownerEmail: String(payload.ownerEmail),
      planId: String(payload.planId),
      planName: String(payload.planName),
      billingCycle: params.billingCycle,
      amount: Number(payload.amount),
      currency: normalizeCurrency(payload.currency),
      status: 'PENDING',
      proofData: payload.proofData as string | undefined,
      proofFileName: payload.proofFileName as string | undefined,
      referenceNumber: payload.referenceNumber as string | undefined,
      customerNotes: payload.customerNotes as string | undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadBusinessPaymentRequestsFromFirestore(
  ownerId: string,
  businessId: string
): Promise<PaymentRequest[]> {
  const path = 'paymentRequests';
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => docToPaymentRequest(d.id, d.data() as Record<string, unknown>))
      .filter((r) => r.businessId === businessId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function reviewPaymentRequestInFirestore(params: {
  request: PaymentRequest;
  status: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  adminNotes?: string;
  durationDays?: number;
  plans: SubscriptionPlan[];
}): Promise<void> {
  const path = `paymentRequests/${params.request.id}`;
  try {
    const adminEmail = clampString(auth.currentUser?.email || 'admin@orderpilot.local', 254);
    let activatedSubscriptionId: string | undefined;

    if (params.status === 'APPROVED') {
      const plan =
        params.plans.find((p) => p.id === params.request.planId) ||
        getDefaultSubscriptionPlans().find((p) => p.id === params.request.planId) ||
        getDefaultSubscriptionPlans()[1];

      const sub = await assignBusinessSubscriptionInFirestore({
        businessId: params.request.businessId,
        businessName: params.request.businessName,
        ownerId: params.request.ownerId,
        ownerEmail: params.request.ownerEmail,
        plan,
        billingCycle: params.request.billingCycle,
        durationDays: params.durationDays,
        notes: `Approved request ${params.request.id}. ${params.adminNotes || ''}`,
      });
      activatedSubscriptionId = sub.id;
    }

    const patch: Record<string, unknown> = {
      status: params.status,
      adminNotes: clampString(params.adminNotes || '', 1000),
      reviewedBy: adminEmail,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (activatedSubscriptionId) {
      patch.activatedSubscriptionId = clampString(activatedSubscriptionId, 128);
    }

    await updateDoc(doc(db, 'paymentRequests', params.request.id), patch);

    await recordPlatformAuditLogInFirestore({
      action: `PAYMENT_${params.status}`,
      targetType: 'payment_request',
      targetId: params.request.id,
      targetName: params.request.businessName,
      details: `${params.status} payment request (${params.request.amount} ${params.request.currency}, plan: ${params.request.planName}). ${params.adminNotes || ''}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ── Admin Audit Logs ────────────────────────────────────────────────────────
type FirestoreAuditTargetType =
  | 'user'
  | 'business'
  | 'subscription'
  | 'plan'
  | 'payment_request'
  | 'ai_provider'
  | 'admin_role';

export async function recordPlatformAuditLogInFirestore(params: {
  action: string;
  targetType: FirestoreAuditTargetType;
  targetId: string;
  targetName?: string;
  details: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `platformAuditLogs/${logId}`;
  try {
    const payload: Record<string, unknown> = {
      id: logId,
      adminUid: sanitizeId(user.uid, 'admin'),
      adminEmail: clampString(user.email || 'admin@orderpilot.local', 254),
      action: clampString(params.action, 120),
      targetType: params.targetType,
      targetId: clampString(params.targetId, 128),
      details: clampString(params.details || params.action, 1000),
      createdAt: serverTimestamp(),
    };
    if (params.targetName) {
      payload.targetName = clampString(params.targetName, 160);
    }
    await setDoc(doc(db, 'platformAuditLogs', logId), payload);
  } catch {
    // Non-blocking if caller lacks admin rule permission
  }
}

// ── Super Admin Dashboard Aggregator & Admin Mutations ──────────────────────
export async function checkCurrentUserAdminStatusInFirestore(): Promise<{
  isAdmin: boolean;
  isSuperAdmin: boolean;
  role: string;
}> {
  const user = auth.currentUser;
  if (!user) return { isAdmin: false, isSuperAdmin: false, role: 'user' };
  const email = (user.email || '').toLowerCase();
  if (SUPER_ADMIN_DEFAULT_EMAILS.has(email)) {
    return { isAdmin: true, isSuperAdmin: true, role: 'super_admin' };
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    if (snap.exists() && snap.data()?.status === 'active') {
      const role = String(snap.data()?.role || 'platform_admin');
      return {
        isAdmin: true,
        isSuperAdmin: role === 'super_admin',
        role,
      };
    }
  } catch {
    // Ignore permission errors for non-admin users
  }
  return { isAdmin: false, isSuperAdmin: false, role: 'user' };
}

export async function loadSuperAdminDashboardFromFirestore(
  platformAiAvailable = true
): Promise<{
  stats: AdminDashboardStats;
  users: UserAccountSummary[];
  businesses: {
    id: string;
    name: string;
    ownerId: string;
    category: string;
    isSuspended: boolean;
    suspendedReason?: string;
    subscription?: BusinessSubscriptionRecord;
  }[];
  plans: SubscriptionPlan[];
  subscriptions: BusinessSubscriptionRecord[];
  paymentRequests: PaymentRequest[];
  auditLogs: AdminAuditLog[];
}> {
  try {
    const fallbackSnap = { docs: [] as QueryDocumentSnapshot[], empty: true };
    const [usersSnap, bizSnap, subsSnap, plansSnap, paySnap, logsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(100))).catch(() => fallbackSnap),
      getDocs(query(collection(db, 'businesses'), limit(100))).catch(() => fallbackSnap),
      getDocs(query(collection(db, 'businessSubscriptions'), limit(100))).catch(() => fallbackSnap),
      getDocs(query(collection(db, 'subscriptionPlans'), limit(50))).catch(() => fallbackSnap),
      getDocs(query(collection(db, 'paymentRequests'), limit(100))).catch(() => fallbackSnap),
      getDocs(query(collection(db, 'platformAuditLogs'), limit(100))).catch(() => fallbackSnap),
    ]);

    // Fetch isolated user emails from users/{uid}/private/info
    const emailMap = new Map<string, string>();
    await Promise.all(
      usersSnap.docs.map(async (uDoc) => {
        try {
          const privSnap = await getDoc(doc(db, 'users', uDoc.id, 'private', 'info'));
          if (privSnap.exists() && privSnap.data()?.email) {
            emailMap.set(uDoc.id, String(privSnap.data().email));
          }
        } catch {
          // Ignore individual missing private info
        }
      })
    );

    const subscriptions: BusinessSubscriptionRecord[] = subsSnap.docs.map((d) =>
      docToBusinessSubscription(d.id, d.data() as Record<string, unknown>)
    );
    const subByBizId = new Map(subscriptions.map((s) => [s.businessId, s]));

    const businesses = bizSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        name: String(data.name || d.id),
        ownerId: String(data.ownerId || ''),
        category: String(data.category || 'General'),
        isSuspended: Boolean(data.isSuspended),
        suspendedReason: data.suspendedReason ? String(data.suspendedReason) : undefined,
        subscription: subByBizId.get(d.id),
      };
    });

    // Include businesses without a subscription doc yet as synthetic records in directory
    for (const b of businesses) {
      if (!subByBizId.has(b.id)) {
        const nowIso = new Date().toISOString();
        const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        const synthetic: BusinessSubscriptionRecord = {
          id: b.id,
          businessId: b.id,
          businessName: b.name,
          ownerId: b.ownerId,
          ownerEmail: emailMap.get(b.ownerId) || '',
          planId: 'free',
          planName: 'Free Starter',
          status: b.isSuspended ? 'suspended' : 'trialing',
          billingCycle: 'monthly',
          startDate: nowIso,
          expiresAt: trialEnd,
          pricePaid: 0,
          currency: 'DZD',
          autoRenew: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        subscriptions.push(synthetic);
        subByBizId.set(b.id, synthetic);
        b.subscription = synthetic;
      }
    }

    const users: UserAccountSummary[] = usersSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const uid = String(data.uid || d.id);
      const email = emailMap.get(uid) || '';
      const owned = businesses.filter((b) => b.ownerId === uid);
      const primarySub = owned[0] ? subByBizId.get(owned[0].id) : undefined;
      return {
        uid,
        email,
        displayName: String(data.displayName || email.split('@')[0] || uid),
        preferredLanguage: (data.preferredLanguage as Language) || 'ar',
        status: (data.status as 'active' | 'suspended' | 'deactivated') || 'active',
        role: SUPER_ADMIN_DEFAULT_EMAILS.has(email.toLowerCase()) ? 'super_admin' : 'user',
        businessCount: owned.length,
        businesses: owned.map((b) => ({
          id: b.id,
          name: b.name,
          category: b.category,
          plan: subByBizId.get(b.id)?.planName || 'Free Starter',
          subscriptionStatus: subByBizId.get(b.id)?.status || 'trialing',
          suspended: b.isSuspended,
        })),
        activeSubscription: primarySub,
        createdAt: toIsoString(data.createdAt),
        lastActiveAt: toIsoString(data.updatedAt),
        notes: data.suspendedReason ? String(data.suspendedReason) : undefined,
      };
    });

    const plans: SubscriptionPlan[] = plansSnap.empty
      ? getDefaultSubscriptionPlans()
      : plansSnap.docs
          .map((d) => docToSubscriptionPlan(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => a.priceMonthly - b.priceMonthly);

    const paymentRequests: PaymentRequest[] = paySnap.docs
      .map((d) => docToPaymentRequest(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const auditLogs: AdminAuditLog[] = logsSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          adminEmail: String(data.adminEmail || ''),
          adminUid: String(data.adminUid || ''),
          action: String(data.action || ''),
          targetType: (data.targetType === 'admin_role' ? 'admin' : data.targetType) as AdminAuditLog['targetType'],
          targetId: String(data.targetId || ''),
          targetName: data.targetName ? String(data.targetName) : undefined,
          details: String(data.details || ''),
          timestamp: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const nowMs = Date.now();
    let activeSubscriptions = 0;
    let expiredSubscriptions = 0;
    let trialingSubscriptions = 0;
    for (const s of subscriptions) {
      const expMs = new Date(s.expiresAt).getTime();
      if (s.status === 'active' && expMs > nowMs) activeSubscriptions += 1;
      else if (s.status === 'trialing') trialingSubscriptions += 1;
      else if (s.status === 'expired' || expMs <= nowMs) expiredSubscriptions += 1;
    }

    let totalRevenue = 0;
    let pendingPaymentRequests = 0;
    for (const r of paymentRequests) {
      if (r.status === 'APPROVED') totalRevenue += r.amount;
      else if (r.status === 'PENDING') pendingPaymentRequests += 1;
    }

    const activeBusinesses = businesses.filter((b) => !b.isSuspended).length;
    const suspendedBusinesses = businesses.filter((b) => b.isSuspended).length;

    const stats: AdminDashboardStats = {
      totalUsers: users.length,
      totalBusinesses: businesses.length,
      activeBusinesses,
      suspendedBusinesses,
      activeSubscriptions,
      expiredSubscriptions,
      trialingSubscriptions,
      pendingPaymentRequests,
      totalRevenue,
      currency: 'DZD',
      platformAiAvailable,
      totalAiRequests24h: 0,
      totalAiTokens24h: 0,
    };

    return {
      stats,
      users,
      businesses,
      plans,
      subscriptions,
      paymentRequests,
      auditLogs,
    };
  } catch (error) {
    console.warn('Super admin dashboard fallback activated:', error);
    const defaults = getDefaultSubscriptionPlans();
    return {
      stats: {
        totalUsers: 0,
        totalBusinesses: 0,
        activeBusinesses: 0,
        suspendedBusinesses: 0,
        activeSubscriptions: 0,
        expiredSubscriptions: 0,
        trialingSubscriptions: 0,
        pendingPaymentRequests: 0,
        totalRevenue: 0,
        currency: 'DZD',
        platformAiAvailable,
        totalAiRequests24h: 0,
        totalAiTokens24h: 0,
      },
      users: [],
      businesses: [],
      plans: defaults,
      subscriptions: [],
      paymentRequests: [],
      auditLogs: [],
    };
  }
}

export async function updateUserStatusInFirestore(params: {
  uid: string;
  status: 'active' | 'suspended' | 'deactivated';
  reason?: string;
}): Promise<void> {
  const path = `users/${params.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.uid), {
      status: params.status,
      suspendedReason: clampString(params.reason || '', 400),
      updatedAt: serverTimestamp(),
    });

    const bizSnap = await getDocs(query(collection(db, 'businesses'), where('ownerId', '==', params.uid), limit(20)));
    for (const bDoc of bizSnap.docs) {
      await updateDoc(doc(db, 'businesses', bDoc.id), {
        isSuspended: params.status !== 'active',
        suspendedReason: clampString(params.reason || `Owner ${params.status}`, 400),
        updatedAt: serverTimestamp(),
      });
      const subRef = doc(db, 'businessSubscriptions', bDoc.id);
      const subSnap = await getDoc(subRef);
      if (subSnap.exists()) {
        await updateDoc(subRef, {
          status: params.status !== 'active' ? 'suspended' : 'active',
          suspendedReason: clampString(params.reason || '', 400),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await recordPlatformAuditLogInFirestore({
      action: `USER_${params.status.toUpperCase()}`,
      targetType: 'user',
      targetId: params.uid,
      details: `Updated user ${params.uid} status to ${params.status}. Reason: ${params.reason || 'None'}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateBusinessSuspensionInFirestore(params: {
  businessId: string;
  suspended: boolean;
  reason?: string;
}): Promise<void> {
  const path = `businesses/${params.businessId}`;
  try {
    await updateDoc(doc(db, 'businesses', params.businessId), {
      isSuspended: params.suspended,
      suspendedReason: clampString(
        params.suspended ? params.reason || 'Suspended by administrator' : '',
        400
      ),
      updatedAt: serverTimestamp(),
    });

    const subRef = doc(db, 'businessSubscriptions', params.businessId);
    const subSnap = await getDoc(subRef);
    if (subSnap.exists()) {
      const expiryIso = toIsoString(subSnap.data()?.expiresAt);
      const nextStatus = params.suspended
        ? 'suspended'
        : new Date(expiryIso).getTime() > Date.now()
        ? 'active'
        : 'expired';
      await updateDoc(subRef, {
        status: nextStatus,
        suspendedReason: clampString(params.suspended ? params.reason || '' : '', 400),
        updatedAt: serverTimestamp(),
      });
    }

    await recordPlatformAuditLogInFirestore({
      action: params.suspended ? 'SUSPEND_BUSINESS' : 'REACTIVATE_BUSINESS',
      targetType: 'business',
      targetId: params.businessId,
      details: `${params.suspended ? 'Suspended' : 'Reactivated'} business ${params.businessId}. Reason: ${params.reason || 'None'}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ── Admin Roles ─────────────────────────────────────────────────────────────
export async function loadAdminRolesFromFirestore(): Promise<AdminUserRecord[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    const list: AdminUserRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || ''),
        displayName: String(data.email || '').split('@')[0] || d.id,
        role: (data.role as AdminUserRecord['role']) || 'platform_admin',
        status: data.status === 'revoked' ? 'deactivated' : 'active',
        grantedBy: data.grantedBy ? String(data.grantedBy) : undefined,
        grantedAt: toIsoString(data.createdAt),
      };
    });

    // Always surface the primary Super Admin if not yet stored as a doc
    for (const defaultEmail of SUPER_ADMIN_DEFAULT_EMAILS) {
      if (!list.some((a) => a.email.toLowerCase() === defaultEmail)) {
        list.unshift({
          uid: `primary_${sanitizeId(defaultEmail)}`,
          email: defaultEmail,
          displayName: defaultEmail.split('@')[0],
          role: 'super_admin',
          status: 'active',
          grantedBy: 'system_bootstrap',
          grantedAt: new Date().toISOString(),
        });
      }
    }
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function grantAdminRoleInFirestore(params: {
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
}): Promise<AdminUserRecord> {
  const cleanEmail = clampString(params.email.trim().toLowerCase(), 254);
  if (!cleanEmail.includes('@')) {
    throw new Error('Invalid email address.');
  }

  // Try to locate user UID from /users/{uid}/private/info
  let targetUid = '';
  const usersSnap = await getDocs(query(collection(db, 'users'), limit(100)));
  for (const uDoc of usersSnap.docs) {
    try {
      const privSnap = await getDoc(doc(db, 'users', uDoc.id, 'private', 'info'));
      if (privSnap.exists() && String(privSnap.data()?.email || '').toLowerCase() === cleanEmail) {
        targetUid = uDoc.id;
        break;
      }
    } catch {
      // ignore
    }
  }

  const docId = targetUid || `invited_${sanitizeId(cleanEmail)}`;
  const path = `admins/${docId}`;
  try {
    const ref = doc(db, 'admins', docId);
    const snap = await getDoc(ref);
    const grantedBy = clampString(auth.currentUser?.email || 'super_admin', 254);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: docId,
        email: cleanEmail,
        role: params.role,
        status: 'active',
        grantedBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        role: params.role,
        status: 'active',
        grantedBy,
        updatedAt: serverTimestamp(),
      });
    }

    await recordPlatformAuditLogInFirestore({
      action: 'GRANT_ADMIN_ROLE',
      targetType: 'admin_role',
      targetId: docId,
      targetName: cleanEmail,
      details: `Granted ${params.role} to ${cleanEmail}`,
    });

    return {
      uid: docId,
      email: cleanEmail,
      displayName: cleanEmail.split('@')[0],
      role: params.role,
      status: 'active',
      grantedBy,
      grantedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeAdminRoleInFirestore(adminUid: string, email: string): Promise<void> {
  if (SUPER_ADMIN_DEFAULT_EMAILS.has(email.toLowerCase())) {
    throw new Error('Cannot revoke primary Super Administrator.');
  }
  const path = `admins/${adminUid}`;
  try {
    await deleteDoc(doc(db, 'admins', adminUid));
    await recordPlatformAuditLogInFirestore({
      action: 'REVOKE_ADMIN_ROLE',
      targetType: 'admin_role',
      targetId: adminUid,
      targetName: email,
      details: `Revoked admin privileges from ${email}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Messenger Integration, Customers & Conversations Firestore Sync ─────────
function extractFacebookPsidFromCustomer(
  customerId: string,
  businessId: string,
  notes?: string
): string | undefined {
  if (notes) {
    const match = notes.match(/Facebook PSID:\s*([a-zA-Z0-9_\-]+)/);
    if (match?.[1]) return match[1];
  }
  const prefix = `cust_msg_${businessId}_`;
  if (customerId.startsWith(prefix)) {
    return customerId.slice(prefix.length) || undefined;
  }
  return undefined;
}

export async function loadBusinessConversationsAndIntegrationsFromFirestore(
  businessId: string
): Promise<{
  integrations: Partial<Record<ChannelType, Partial<ChannelIntegration>>>;
  customers: Customer[];
  conversations: Conversation[];
}> {
  if (!auth.currentUser || !businessId) {
    return { integrations: {}, customers: [], conversations: [] };
  }

  try {
    const [intgSnap, custSnap, convSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'businesses', businessId, 'integrations'),
          where('businessId', '==', businessId),
          limit(10)
        )
      ),
      getDocs(
        query(
          collection(db, 'businesses', businessId, 'customers'),
          where('businessId', '==', businessId),
          limit(100)
        )
      ),
      getDocs(
        query(
          collection(db, 'businesses', businessId, 'conversations'),
          where('businessId', '==', businessId),
          limit(50)
        )
      ),
    ]);

    const integrations: Partial<Record<ChannelType, Partial<ChannelIntegration>>> = {};
    for (const d of intgSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const ch = String(data.channel || d.id) as ChannelType;
      if (ch === 'messenger' || ch === 'instagram' || ch === 'whatsapp') {
        integrations[ch] = {
          businessId,
          channel: ch,
          status: (data.status as ChannelIntegration['status']) || 'disconnected',
          accountName: clampString(data.accountName || '', 140),
          updatedAt: toIsoString(data.updatedAt),
        };
      }
    }

    const psidByCustomerId = new Map<string, string>();
    const customers: Customer[] = custSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const custId = String(d.id);
      const notes = String(data.notes || '');
      const psid = extractFacebookPsidFromCustomer(custId, businessId, notes);
      if (psid) psidByCustomerId.set(custId, psid);
      const updatedIso = toIsoString(data.updatedAt);
      return {
        id: custId,
        businessId,
        fullName: String(data.fullName || 'Facebook Customer'),
        phone: String(data.phone || ''),
        channel: (data.channel as Customer['channel']) || 'messenger',
        tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
        notes,
        totalOrders: Number(data.totalOrders ?? 0),
        confirmedSpending: Number(data.confirmedSpending ?? 0),
        lastInteraction: updatedIso,
        createdAt: toIsoString(data.createdAt),
        updatedAt: updatedIso,
      };
    });

    const conversations: Conversation[] = await Promise.all(
      convSnap.docs.map(async (d) => {
        const data = d.data() as Record<string, unknown>;
        const convId = String(d.id);
        let messages: Message[] = [];
        try {
          const msgSnap = await getDocs(
            query(
              collection(db, 'businesses', businessId, 'conversations', convId, 'messages'),
              where('businessId', '==', businessId),
              limit(100)
            )
          );
          messages = msgSnap.docs
            .map((m) => {
              const md = m.data() as Record<string, unknown>;
              return {
                id: String(m.id),
                businessId,
                conversationId: convId,
                senderType: (md.senderType as Message['senderType']) || 'customer',
                text: String(md.text || ''),
                deliveryStatus: (md.deliveryStatus as Message['deliveryStatus']) || 'sent',
                ...(md.idempotencyKey ? { idempotencyKey: String(md.idempotencyKey) } : {}),
                createdAt: toIsoString(md.createdAt),
              };
            })
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        } catch {
          messages = [];
        }

        const custId = String(data.customerId || '');
        const externalParticipantId =
          psidByCustomerId.get(custId) ||
          (convId.startsWith(`conv_msg_${businessId}_`)
            ? convId.slice(`conv_msg_${businessId}_`.length)
            : undefined);

        return {
          id: convId,
          businessId,
          customerId: custId,
          customerName: String(data.customerName || 'Facebook Customer'),
          externalParticipantId,
          channel: (data.channel as Conversation['channel']) || 'messenger',
          status: (data.status as Conversation['status']) || 'open',
          priority: (data.priority as Conversation['priority']) || 'normal',
          aiPaused: Boolean(data.aiPaused),
          unreadCount: Number(data.unreadCount ?? 0),
          lastMessage: String(data.lastMessage || ''),
          tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
          messages,
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
    );

    conversations.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );

    return { integrations, customers, conversations };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `businesses/${businessId}/conversations`);
  }
}

const syncedMessageIdCache = new Set<string>();

export async function syncMessengerStateToFirestore(
  businessId: string,
  payload: {
    integration?: ChannelIntegration;
    customers: Customer[];
    conversations: Conversation[];
  }
): Promise<void> {
  if (!auth.currentUser || !businessId) return;

  // 1. Sync Messenger channel integration status (owner-only per Firestore rules)
  if (payload.integration && payload.integration.channel === 'messenger') {
    const intgRef = doc(db, 'businesses', businessId, 'integrations', 'messenger');
    const allowedStatuses: ChannelIntegration['status'][] = [
      'disconnected',
      'connected',
      'demo',
      'error',
    ];
    const safeStatus = allowedStatuses.includes(payload.integration.status)
      ? payload.integration.status
      : 'disconnected';
    const safeAccountName = clampString(payload.integration.accountName || '', 140);
    try {
      const snap = await getDoc(intgRef);
      if (!snap.exists()) {
        await setDoc(intgRef, {
          businessId,
          channel: 'messenger',
          status: safeStatus,
          accountName: safeAccountName,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(intgRef, {
          status: safeStatus,
          accountName: safeAccountName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-blocking if user is not business owner or transient network error
    }
  }

  // 2. Sync Messenger customers
  for (const cust of payload.customers.filter((c) => c.channel === 'messenger').slice(0, 50)) {
    const custId = sanitizeId(cust.id, 'cust');
    const custRef = doc(db, 'businesses', businessId, 'customers', custId);
    const fullName = clampString(cust.fullName || 'Facebook Customer', 140) || 'Facebook Customer';
    const phone = clampString(cust.phone || '', 40);
    const tags = (cust.tags || [])
      .map((t) => clampString(t, 60))
      .filter(Boolean)
      .slice(0, 15);
    const notes = clampString(cust.notes || '', 2000);
    const totalOrders = Math.max(0, Number(cust.totalOrders) || 0);
    const confirmedSpending = Math.max(0, Number(cust.confirmedSpending) || 0);

    try {
      const snap = await getDoc(custRef);
      if (!snap.exists()) {
        await setDoc(custRef, {
          businessId,
          fullName,
          phone,
          channel: 'messenger',
          tags,
          notes,
          totalOrders,
          confirmedSpending,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(custRef, {
          fullName,
          phone,
          tags,
          notes,
          totalOrders,
          confirmedSpending,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Continue syncing remaining records
    }
  }

  // 3. Sync Messenger conversations and new immutable messages
  for (const conv of payload.conversations.filter((c) => c.channel === 'messenger').slice(0, 40)) {
    const convId = sanitizeId(conv.id, 'conv');
    const custId = sanitizeId(conv.customerId || `cust_${convId}`, 'cust');
    const convRef = doc(db, 'businesses', businessId, 'conversations', convId);
    const customerName =
      clampString(conv.customerName || 'Facebook Customer', 140) || 'Facebook Customer';
    const safeStatus = (['open', 'pending_human', 'resolved'] as const).includes(conv.status)
      ? conv.status
      : 'open';
    const safePriority = (['low', 'normal', 'high', 'urgent'] as const).includes(conv.priority)
      ? conv.priority
      : 'normal';
    const tags = (conv.tags || [])
      .map((t) => clampString(t, 60))
      .filter(Boolean)
      .slice(0, 15);
    const lastMessage = clampString(conv.lastMessage || '', 1000);
    const unreadCount = Math.max(0, Number(conv.unreadCount) || 0);

    try {
      const snap = await getDoc(convRef);
      if (!snap.exists()) {
        await setDoc(convRef, {
          businessId,
          customerId: custId,
          customerName,
          channel: 'messenger',
          status: safeStatus,
          priority: safePriority,
          aiPaused: Boolean(conv.aiPaused),
          unreadCount,
          lastMessage,
          tags,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(convRef, {
          status: safeStatus,
          priority: safePriority,
          aiPaused: Boolean(conv.aiPaused),
          unreadCount,
          lastMessage,
          tags,
          updatedAt: serverTimestamp(),
        });
      }

      // Sync recent messages (messages rule permits create-only)
      for (const msg of (conv.messages || []).slice(-30)) {
        const msgId = sanitizeId(msg.id, 'msg');
        const cacheKey = `${businessId}:${convId}:${msgId}`;
        if (syncedMessageIdCache.has(cacheKey)) continue;

        const msgRef = doc(
          db,
          'businesses',
          businessId,
          'conversations',
          convId,
          'messages',
          msgId
        );
        const msgSnap = await getDoc(msgRef);
        if (msgSnap.exists()) {
          syncedMessageIdCache.add(cacheKey);
          continue;
        }

        const safeSender = (['customer', 'ai', 'human', 'internal_note'] as const).includes(
          msg.senderType
        )
          ? msg.senderType
          : 'customer';
        const safeDelivery = (
          ['pending', 'sent', 'delivered', 'failed', 'simulated'] as const
        ).includes(msg.deliveryStatus)
          ? msg.deliveryStatus
          : 'sent';
        const text = clampString(msg.text || '(message)', 4000) || '(message)';
        const msgPayload: Record<string, unknown> = {
          businessId,
          conversationId: convId,
          senderType: safeSender,
          text,
          deliveryStatus: safeDelivery,
          createdAt: serverTimestamp(),
        };
        if (msg.idempotencyKey) {
          msgPayload.idempotencyKey = clampString(msg.idempotencyKey, 128);
        }
        await setDoc(msgRef, msgPayload);
        syncedMessageIdCache.add(cacheKey);
      }
    } catch {
      // Continue syncing remaining conversations
    }
  }
}

// ── Gemini Chatbot Sessions & Editable SVG Designs Firestore Persistence ────
export async function loadGeminiChatsFromFirestore(userId: string): Promise<GeminiChatSession[]> {
  if (!auth.currentUser || auth.currentUser.uid !== userId) return [];
  const path = `users/${userId}/geminiChats`;
  try {
    const q = query(
      collection(db, 'users', userId, 'geminiChats'),
      where('userId', '==', userId),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        let messages: GeminiChatMessage[] = [];
        try {
          const parsed = JSON.parse(String(data.messagesJson || '[]'));
          if (Array.isArray(parsed)) messages = parsed as GeminiChatMessage[];
        } catch {
          messages = [];
        }
        const rawModel = String(data.model || 'gemini-4-hydrogen');
        const model: GeminiChatModelId =
          rawModel === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
        return {
          id: String(data.id || d.id),
          userId,
          title: String(data.title || 'محادثة Gemini'),
          model,
          roleId: String(data.roleId || 'store_strategist'),
          systemInstruction: String(data.systemInstruction || ''),
          messages,
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveGeminiChatToFirestore(session: GeminiChatSession): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== session.userId) return;
  const chatId = sanitizeId(session.id, 'chat');
  const path = `users/${session.userId}/geminiChats/${chatId}`;
  try {
    const ref = doc(db, 'users', session.userId, 'geminiChats', chatId);
    const snap = await getDoc(ref);
    const serializedMessages = JSON.stringify((session.messages || []).slice(-60)).slice(0, 80000);
    const payload = {
      title: clampString(session.title || 'محادثة Gemini', 140) || 'محادثة Gemini',
      model: session.model === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen',
      roleId: clampString(session.roleId || 'store_strategist', 64),
      systemInstruction: clampString(session.systemInstruction || '', 4000),
      messagesJson: serializedMessages,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        id: chatId,
        userId: session.userId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteGeminiChatFromFirestore(userId: string, chatId: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== userId) return;
  const cleanId = sanitizeId(chatId, 'chat');
  const path = `users/${userId}/geminiChats/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'geminiChats', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadEditableDesignsFromFirestore(
  userId: string
): Promise<EditableLayerDesign[]> {
  if (!auth.currentUser || auth.currentUser.uid !== userId) return [];
  const path = `users/${userId}/editableDesigns`;
  try {
    const q = query(
      collection(db, 'users', userId, 'editableDesigns'),
      where('userId', '==', userId),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          userId,
          title: String(data.title || 'SVG Design'),
          svgContent: String(data.svgContent || ''),
          aspectRatio: String(data.aspectRatio || '16:9'),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveEditableDesignToFirestore(design: EditableLayerDesign): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== design.userId) return;
  const designId = sanitizeId(design.id, 'design');
  const path = `users/${design.userId}/editableDesigns/${designId}`;
  try {
    const ref = doc(db, 'users', design.userId, 'editableDesigns', designId);
    const snap = await getDoc(ref);
    const payload = {
      title: clampString(design.title || 'SVG Design', 140) || 'SVG Design',
      svgContent: clampString(design.svgContent, 120000),
      aspectRatio: clampString(design.aspectRatio || '16:9', 20),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        id: designId,
        userId: design.userId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEditableDesignFromFirestore(
  userId: string,
  designId: string
): Promise<void> {
  if (!db || !auth?.currentUser || auth.currentUser.uid !== userId) return;
  const cleanId = sanitizeId(designId, 'design');
  const path = `users/${userId}/editableDesigns/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'editableDesigns', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Full Store Operational Persistence (Orders, Customers, Automations, AI Settings, Knowledge, Team, Notifications) ──

export async function saveOrderToFirestore(businessId: string, order: Order): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const orderId = sanitizeId(order.id, 'ord');
  const path = `businesses/${businessId}/orders/${orderId}`;
  try {
    const ref = doc(db, 'businesses', businessId, 'orders', orderId);
    const snap = await getDoc(ref);
    const items: OrderItem[] = (order.items || []).slice(0, 50).map((it) => ({
      productId: clampString(it.productId, 128),
      productName: clampString(it.productName, 160),
      sku: clampString(it.sku, 64),
      ...(it.variant ? { variant: clampString(it.variant, 100) } : {}),
      quantity: Math.max(1, Number(it.quantity) || 1),
      unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    }));

    if (!snap.exists()) {
      await setDoc(ref, {
        businessId,
        orderCode: clampString(order.orderCode || `OP-${Date.now().toString().slice(-4)}`, 40),
        ...(order.customerId ? { customerId: sanitizeId(order.customerId, 'cust') } : {}),
        customerName: clampString(order.customerName || 'Customer', 140),
        phone: clampString(order.phone || '', 40),
        address: clampString(order.address || '', 300),
        wilaya: clampString(order.wilaya || '', 80),
        channel: (['instagram', 'whatsapp', 'messenger', 'manual'].includes(order.channel)
          ? order.channel
          : 'manual') as OrderChannel,
        items,
        subtotal: Math.max(0, Number(order.subtotal) || 0),
        deliveryFee: Math.max(0, Number(order.deliveryFee) || 0),
        total: Math.max(0, Number(order.total) || 0),
        status: (['new', 'collecting_info', 'ready_for_approval'].includes(order.status)
          ? order.status
          : 'ready_for_approval') as OrderStatus,
        ...(order.conversationId ? { conversationId: clampString(order.conversationId, 128) } : {}),
        aiExtracted: Boolean(order.aiExtracted),
        ...(order.aiConfidenceNote ? { aiConfidenceNote: clampString(order.aiConfidenceNote, 600) } : {}),
        ...(order.deliveryTrackingRef
          ? { deliveryTrackingRef: clampString(order.deliveryTrackingRef, 120) }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        customerName: clampString(order.customerName || 'Customer', 140),
        phone: clampString(order.phone || '', 40),
        address: clampString(order.address || '', 300),
        wilaya: clampString(order.wilaya || '', 80),
        items,
        subtotal: Math.max(0, Number(order.subtotal) || 0),
        deliveryFee: Math.max(0, Number(order.deliveryFee) || 0),
        total: Math.max(0, Number(order.total) || 0),
        status: order.status,
        ...(order.aiConfidenceNote ? { aiConfidenceNote: clampString(order.aiConfidenceNote, 600) } : {}),
        ...(order.deliveryTrackingRef
          ? { deliveryTrackingRef: clampString(order.deliveryTrackingRef, 120) }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCustomerToFirestore(
  businessId: string,
  customer: Customer
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const custId = sanitizeId(customer.id, 'cust');
  const path = `businesses/${businessId}/customers/${custId}`;
  try {
    const ref = doc(db, 'businesses', businessId, 'customers', custId);
    const snap = await getDoc(ref);
    const common = {
      fullName: clampString(customer.fullName || 'Customer', 140),
      phone: clampString(customer.phone || '', 40),
      tags: (customer.tags || []).map((t) => clampString(t, 40)).filter(Boolean).slice(0, 15),
      notes: clampString(customer.notes || '', 2000),
      totalOrders: Math.max(0, Number(customer.totalOrders) || 0),
      confirmedSpending: Math.max(0, Number(customer.confirmedSpending) || 0),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        businessId,
        channel: (['instagram', 'whatsapp', 'messenger', 'manual'].includes(customer.channel)
          ? customer.channel
          : 'manual') as OrderChannel,
        ...common,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, common);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCustomerFromFirestore(
  businessId: string,
  customerId: string
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const custId = sanitizeId(customerId, 'cust');
  const path = `businesses/${businessId}/customers/${custId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'customers', custId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAutomationToFirestore(
  businessId: string,
  rule: AutomationRule
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const ruleId = sanitizeId(rule.id, 'auto');
  const path = `businesses/${businessId}/automations/${ruleId}`;
  try {
    const ref = doc(db, 'businesses', businessId, 'automations', ruleId);
    const snap = await getDoc(ref);
    const payload = {
      name: clampString(rule.name, 120) || 'Automation Rule',
      trigger: clampString(rule.trigger, 60),
      conditionChannel: rule.conditionChannel || 'all',
      conditionDetail: clampString(rule.conditionDetail || 'Always', 300),
      action: clampString(rule.action, 120),
      enabled: Boolean(rule.enabled),
      requiresHumanApproval: Boolean(rule.requiresHumanApproval),
      executionsCount: Math.max(0, Number(rule.executionsCount) || 0),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        businessId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAutomationFromFirestore(
  businessId: string,
  automationId: string
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const ruleId = sanitizeId(automationId, 'auto');
  const path = `businesses/${businessId}/automations/${ruleId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'automations', ruleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAiSettingsToFirestore(
  businessId: string,
  settings: AiSettings
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const path = `businesses/${businessId}/aiSettings/default`;
  try {
    const ref = doc(db, 'businesses', businessId, 'aiSettings', 'default');
    const snap = await getDoc(ref);
    const validTones = ['professional', 'friendly', 'sales_expert', 'short_direct', 'formal', 'sales_oriented'];
    const payload = {
      enabled: Boolean(settings.enabled),
      autoReply: Boolean(settings.autoReply),
      suggestedReplies: Boolean(settings.suggestedReplies),
      defaultLanguage: settings.defaultLanguage || 'ar',
      autoDetectCustomerLanguage: settings.autoDetectCustomerLanguage ?? true,
      tone: validTones.includes(settings.tone) ? settings.tone : 'friendly',
      maxResponseLength: Math.min(4000, Math.max(50, Number(settings.maxResponseLength) || 400)),
      welcomeMessage: clampString(settings.welcomeMessage || '', 1000),
      businessInstructions: clampString(settings.businessInstructions || '', 4000),
      restrictedSubjects: clampString(settings.restrictedSubjects || '', 2000),
      escalationRules: clampString(settings.escalationRules || '', 2000),
      dailyMessageLimit: Math.min(100000, Math.max(1, Number(settings.dailyMessageLimit) || 500)),
      maxTurns: Math.min(100, Math.max(1, Number(settings.maxTurns) || 12)),
      requireHumanApproval: Boolean(settings.requireHumanApproval),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { businessId, ...payload });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveKnowledgeToFirestore(
  businessId: string,
  knowledge: BusinessKnowledge
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const path = `businesses/${businessId}/knowledge/default`;
  try {
    const ref = doc(db, 'businesses', businessId, 'knowledge', 'default');
    const snap = await getDoc(ref);
    const faqs: FaqEntry[] = (knowledge.faqs || []).slice(0, 50).map((f) => ({
      id: sanitizeId(f.id, 'faq'),
      question: clampString(f.question, 300),
      answer: clampString(f.answer, 1000),
    }));
    const payload = {
      businessName: clampString(knowledge.businessName || 'My Store', 140),
      description: clampString(knowledge.description || '', 3000),
      contactPhone: clampString(knowledge.contactPhone || '', 40),
      contactEmail: clampString(knowledge.contactEmail || '', 254),
      workingHours: clampString(knowledge.workingHours || '', 400),
      deliveryPolicy: clampString(knowledge.deliveryPolicy || '', 1500),
      returnsPolicy: clampString(knowledge.returnsPolicy || '', 1500),
      refundPolicy: clampString(knowledge.refundPolicy || '', 1500),
      customInstructions: clampString(knowledge.customInstructions || '', 2000),
      supportedLanguages: (knowledge.supportedLanguages || ['ar']).slice(0, 5),
      faqs,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { businessId, ...payload });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveTeamMemberToFirestore(
  businessId: string,
  member: TeamMember
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const memberId = sanitizeId(member.userId || member.id, 'member');
  const path = `businesses/${businessId}/members/${memberId}`;
  try {
    const ref = doc(db, 'businesses', businessId, 'members', memberId);
    const snap = await getDoc(ref);
    const payload = {
      displayName: clampString(member.displayName, 120) || 'Team Member',
      email: clampString(member.email || '', 254),
      role: member.role,
      status: member.status,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        businessId,
        userId: memberId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTeamMemberFromFirestore(
  businessId: string,
  memberId: string
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const cleanId = sanitizeId(memberId, 'member');
  const path = `businesses/${businessId}/members/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'members', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function markNotificationReadInFirestore(
  businessId: string,
  notificationId: string,
  read = true
): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const cleanId = sanitizeId(notificationId, 'notif');
  const path = `businesses/${businessId}/notifications/${cleanId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId, 'notifications', cleanId), { read });
  } catch {
    // Non-blocking
  }
}

export async function loadBusinessOperationalStateFromFirestore(businessId: string): Promise<{
  orders: Order[];
  customers: Customer[];
  automations: AutomationRule[];
  aiSettings: AiSettings | null;
  knowledge: BusinessKnowledge | null;
  notifications: NotificationItem[];
  teamMembers: TeamMember[];
}> {
  if (!db || !auth?.currentUser || !businessId) {
    return {
      orders: [],
      customers: [],
      automations: [],
      aiSettings: null,
      knowledge: null,
      notifications: [],
      teamMembers: [],
    };
  }

  const [ordersSnap, customersSnap, automationsSnap, aiSettingsSnap, knowledgeSnap, notifsSnap, membersSnap] =
    await Promise.all([
      getDocs(query(collection(db, 'businesses', businessId, 'orders'), where('businessId', '==', businessId), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'businesses', businessId, 'customers'), where('businessId', '==', businessId), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'businesses', businessId, 'automations'), where('businessId', '==', businessId), limit(50))).catch(() => null),
      getDoc(doc(db, 'businesses', businessId, 'aiSettings', 'default')).catch(() => null),
      getDoc(doc(db, 'businesses', businessId, 'knowledge', 'default')).catch(() => null),
      getDocs(query(collection(db, 'businesses', businessId, 'notifications'), where('businessId', '==', businessId), limit(50))).catch(() => null),
      getDocs(query(collection(db, 'businesses', businessId, 'members'), where('businessId', '==', businessId), limit(30))).catch(() => null),
    ]);

  const orders: Order[] = (ordersSnap?.docs || [])
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(d.id),
        businessId,
        orderCode: String(data.orderCode || d.id),
        ...(data.customerId ? { customerId: String(data.customerId) } : {}),
        customerName: String(data.customerName || ''),
        phone: String(data.phone || ''),
        address: String(data.address || ''),
        wilaya: String(data.wilaya || ''),
        channel: (data.channel as OrderChannel) || 'manual',
        items: Array.isArray(data.items) ? (data.items as OrderItem[]) : [],
        subtotal: Number(data.subtotal ?? 0),
        deliveryFee: Number(data.deliveryFee ?? 0),
        total: Number(data.total ?? 0),
        status: (data.status as OrderStatus) || 'ready_for_approval',
        ...(data.conversationId ? { conversationId: String(data.conversationId) } : {}),
        aiExtracted: Boolean(data.aiExtracted),
        ...(data.aiConfidenceNote ? { aiConfidenceNote: String(data.aiConfidenceNote) } : {}),
        ...(data.deliveryTrackingRef ? { deliveryTrackingRef: String(data.deliveryTrackingRef) } : {}),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const customers: Customer[] = (customersSnap?.docs || []).map((d) => {
    const data = d.data() as Record<string, unknown>;
    const updatedAt = toIsoString(data.updatedAt);
    return {
      id: String(d.id),
      businessId,
      fullName: String(data.fullName || 'Customer'),
      phone: String(data.phone || ''),
      channel: (data.channel as OrderChannel) || 'manual',
      tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
      notes: String(data.notes || ''),
      totalOrders: Number(data.totalOrders ?? 0),
      confirmedSpending: Number(data.confirmedSpending ?? 0),
      lastInteraction: updatedAt,
      createdAt: toIsoString(data.createdAt),
      updatedAt,
    };
  });

  const automations: AutomationRule[] = (automationsSnap?.docs || []).map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: String(d.id),
      businessId,
      name: String(data.name || ''),
      trigger: (data.trigger as AutomationRule['trigger']) || 'new_message',
      conditionChannel: (data.conditionChannel as ChannelType | 'all') || 'all',
      conditionDetail: String(data.conditionDetail || data.condition || 'Always'),
      action: (data.action as AutomationRule['action']) || 'create_order_draft',
      enabled: Boolean(data.enabled),
      requiresHumanApproval: data.requiresHumanApproval !== false,
      executionsCount: Number(data.executionsCount ?? 0),
      createdAt: toIsoString(data.createdAt),
      updatedAt: toIsoString(data.updatedAt),
    };
  });

  let aiSettings: AiSettings | null = null;
  if (aiSettingsSnap && aiSettingsSnap.exists()) {
    const d = aiSettingsSnap.data() as Record<string, unknown>;
    aiSettings = {
      businessId,
      enabled: d.enabled !== false,
      autoReply: d.autoReply !== false,
      suggestedReplies: d.suggestedReplies !== false,
      defaultLanguage: (d.defaultLanguage as Language) || 'ar',
      autoDetectCustomerLanguage: d.autoDetectCustomerLanguage !== false,
      tone: (d.tone as AiSettings['tone']) || 'friendly',
      maxResponseLength: Number(d.maxResponseLength ?? 400),
      welcomeMessage: String(d.welcomeMessage || ''),
      businessInstructions: String(d.businessInstructions || ''),
      restrictedSubjects: String(d.restrictedSubjects || ''),
      escalationRules: String(d.escalationRules || ''),
      dailyMessageLimit: Number(d.dailyMessageLimit ?? 500),
      maxTurns: Number(d.maxTurns ?? 12),
      requireHumanApproval: d.requireHumanApproval !== false,
      updatedAt: toIsoString(d.updatedAt),
    };
  }

  let knowledge: BusinessKnowledge | null = null;
  if (knowledgeSnap && knowledgeSnap.exists()) {
    const d = knowledgeSnap.data() as Record<string, unknown>;
    knowledge = {
      businessId,
      businessName: String(d.businessName || ''),
      description: String(d.description || ''),
      contactPhone: String(d.contactPhone || ''),
      contactEmail: String(d.contactEmail || ''),
      workingHours: String(d.workingHours || ''),
      deliveryPolicy: String(d.deliveryPolicy || ''),
      returnsPolicy: String(d.returnsPolicy || ''),
      refundPolicy: String(d.refundPolicy || ''),
      customInstructions: String(d.customInstructions || ''),
      supportedLanguages: Array.isArray(d.supportedLanguages)
        ? (d.supportedLanguages as Language[])
        : ['ar'],
      faqs: Array.isArray(d.faqs) ? (d.faqs as FaqEntry[]) : [],
      updatedAt: toIsoString(d.updatedAt),
    };
  }

  const notifications: NotificationItem[] = (notifsSnap?.docs || []).map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: String(d.id),
      businessId,
      category: (data.category as NotificationItem['category']) || 'message',
      title: String(data.title || ''),
      body: String(data.body || ''),
      read: Boolean(data.read),
      createdAt: toIsoString(data.createdAt),
    };
  });

  const teamMembers: TeamMember[] = (membersSnap?.docs || []).map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: String(d.id),
      businessId,
      userId: String(data.userId || d.id),
      displayName: String(data.displayName || 'Member'),
      email: String(data.email || ''),
      role: (data.role as TeamMember['role']) || 'support_agent',
      status: (data.status as TeamMember['status']) || 'active',
      createdAt: toIsoString(data.createdAt),
    };
  });

  return {
    orders,
    customers,
    automations,
    aiSettings,
    knowledge,
    notifications,
    teamMembers,
  };
}


