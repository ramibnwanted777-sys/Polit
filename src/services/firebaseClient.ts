import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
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
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  AiSettings,
  BusinessKnowledge,
  BusinessSubscriptionRecord,
  ChannelIntegration,
  ChannelType,
  Conversation,
  Currency,
  Customer,
  EditableLayerDesign,
  GeminiChatSession,
  Language,
  Message,
  Order,
  PaymentRequest,
  PaymentRequestStatus,
  PlatformSubscriptionSettings,
  SubscriptionHistoryEntry,
  SubscriptionPlan,
  SubscriptionStatus,
  UserAccountSummary,
} from '../shared/types';

import {
  buildAiSettingsDocPayload,
  buildBusinessProfilePatch,
  buildKnowledgeDocPayload,
  type BusinessProfilePatch,
} from '../shared/storeProfile';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  LEGACY_MISMATCHED_PROJECT_ID,
  FIREBASE_WEB_CONFIG_STORAGE_KEY,
  loadStoredFirebaseWebConfig,
  saveCustomFirebaseWebConfig,
  clearCustomFirebaseWebConfig,
  parseFirebaseConfigSnippet,
  resolveFirebaseConfig,
  evaluateFirebaseConfig,
  assertFirebaseDiagnosticsReady,
  type FirebaseWebConfigShape,
  type FirebaseConfigSource,
  type FirebaseRuntimeDiagnostics,
} from '../shared/firebaseConfig';

export {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  LEGACY_MISMATCHED_PROJECT_ID,
  FIREBASE_WEB_CONFIG_STORAGE_KEY,
  loadStoredFirebaseWebConfig,
  saveCustomFirebaseWebConfig,
  clearCustomFirebaseWebConfig,
  parseFirebaseConfigSnippet,
  resolveFirebaseConfig,
  evaluateFirebaseConfig,
  type FirebaseWebConfigShape,
  type FirebaseConfigSource,
  type FirebaseRuntimeDiagnostics,
};

const resolvedBundle = resolveFirebaseConfig({
  env:
    ((typeof import.meta !== 'undefined' && import.meta.env) as Record<string, string | undefined>) ||
    {},
  baseConfig: firebaseConfig as Partial<FirebaseWebConfigShape>,
});
const resolvedFirebaseConfig = resolvedBundle.config;
const firebaseDiagnosticsSnapshot = evaluateFirebaseConfig(resolvedBundle);

// Initialize Firebase strictly once to avoid duplicate app initialization across HMR/modules
const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);

export const db =
  resolvedFirebaseConfig.firestoreDatabaseId &&
  resolvedFirebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId)
    : getFirestore(app);

export const auth = getAuth(app);

if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
}

export function getFirebaseRuntimeConfig() {
  return {
    projectId: resolvedFirebaseConfig.projectId,
    authDomain: resolvedFirebaseConfig.authDomain,
    firestoreDatabaseId: resolvedFirebaseConfig.firestoreDatabaseId || '(default)',
  };
}

export function getFirebaseRuntimeDiagnostics(): FirebaseRuntimeDiagnostics {
  return {
    ...firebaseDiagnosticsSnapshot,
    hostname:
      typeof window !== 'undefined' ? window.location.hostname : firebaseDiagnosticsSnapshot.hostname,
  };
}

export function assertFirebaseProjectReady(): void {
  assertFirebaseDiagnosticsReady(getFirebaseRuntimeDiagnostics());
}

const SUPER_ADMIN_DEFAULT_EMAILS = new Set([
  'ramimc679@gmail.com',
  'ramibusnes@gmail.com',
  'islambosnaa1@gmail.com',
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
  if (!getFirebaseRuntimeDiagnostics().isConfigured) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    // Report failure for every error. Only an accepted Firestore request proves access.
    console.error('Firebase client Firestore check failed:', error instanceof Error ? error.message : String(error));
    return false;
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  assertFirebaseProjectReady();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function loginWithFirebaseEmail(params: {
  email: string;
  password: string;
}): Promise<User> {
  assertFirebaseProjectReady();
  const cred = await signInWithEmailAndPassword(auth, params.email.trim(), params.password);
  return cred.user;
}

export async function registerWithFirebaseEmail(params: {
  email: string;
  password: string;
  fullName?: string;
}): Promise<{ user: User; verificationEmailSent: boolean }> {
  assertFirebaseProjectReady();
  const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
  const displayName = (params.fullName || '').trim();
  if (displayName) {
    await updateProfile(cred.user, { displayName }).catch(() => {});
  }
  let verificationEmailSent = false;
  try {
    await sendEmailVerification(cred.user);
    verificationEmailSent = true;
  } catch {
    verificationEmailSent = false;
  }
  return { user: cred.user, verificationEmailSent };
}

export async function resendFirebaseVerificationEmail(): Promise<void> {
  assertFirebaseProjectReady();
  if (!auth.currentUser) {
    throw new Error('Please sign in first to resend the verification email.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function requestFirebasePasswordReset(email: string): Promise<void> {
  assertFirebaseProjectReady();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function updateFirebaseAccountPassword(newPassword: string): Promise<void> {
  assertFirebaseProjectReady();
  if (!auth.currentUser) {
    throw new Error('No authenticated Firebase user session found.');
  }
  await updatePassword(auth.currentUser, newPassword);
}

export async function logoutFirebaseUser(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged, onIdTokenChanged };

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

    // Initialize Free Starter trial subscription via platform settings (7-day default + anti-abuse check)
    await loadBusinessSubscriptionFromFirestore(business.id, {
      ownerId: business.ownerId,
      businessName: business.name,
      ownerEmail: business.ownerEmail || auth.currentUser?.email || '',
    });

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
  patch: Partial<BusinessProfilePatch>
) {
  const path = `businesses/${businessId}`;
  const allowedKeys: Array<keyof BusinessProfilePatch> = [
    'name',
    'category',
    'description',
    'language',
    'currency',
    'onboardingCompleted',
    'onboardingStep',
    'workingHours',
    'offersDelivery',
    'deliveryAreas',
    'uiMode',
    'logoUrl',
    'ownerName',
    'email',
    'phone',
    'country',
    'wilaya',
    'city',
    'address',
    'returnPolicy',
    'exchangePolicy',
  ];
  const safePatch: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (patch[key] !== undefined) safePatch[key] = patch[key];
  }
  try {
    await updateDoc(doc(db, 'businesses', businessId), {
      ...safePatch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Persist the full merchant-editable profile using the same whitelist as Firestore rules. */
export async function saveBusinessProfileToFirestore(businessId: string, business: Parameters<typeof buildBusinessProfilePatch>[0]) {
  await updateBusinessInFirestore(businessId, buildBusinessProfilePatch(business));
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

function sanitizeFirestoreProductImage(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 155000) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URL
  }
  return undefined;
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
  imageUrl?: string;
  images?: string[];
}, isNew: boolean) {
  const path = `businesses/${businessId}/products/${product.id}`;
  try {
    const rawImages = Array.isArray(product.images) ? product.images : [];
    const safeImages = rawImages
      .map((u) => sanitizeFirestoreProductImage(u))
      .filter((u): u is string => Boolean(u))
      .slice(0, 4);
    const safePrimary =
      sanitizeFirestoreProductImage(product.imageUrl) || safeImages[0];
    if (safePrimary && !safeImages.includes(safePrimary)) {
      safeImages.unshift(safePrimary);
    }
    const finalImages = safeImages.slice(0, 4);

    const payload = {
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
      ...(safePrimary ? { imageUrl: safePrimary } : {}),
      ...(finalImages.length > 0 ? { images: finalImages } : { images: [] }),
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

export async function saveOrderToFirestore(businessId: string, order: Order): Promise<void> {
  if (!auth.currentUser) return;
  const orderId = sanitizeId(order.id, 'ord');
  const path = `businesses/${businessId}/orders/${orderId}`;
  const ref = doc(db, 'businesses', businessId, 'orders', orderId);
  const rawPhone = clampString(order.phone || '', 40).trim();
  const safePhone = rawPhone.length >= 4 ? rawPhone : '0000';
  const allowedChannels = new Set(['instagram', 'whatsapp', 'messenger', 'manual']);
  const safeChannel = allowedChannels.has(order.channel) ? order.channel : 'manual';
  try {
    const snap = await getDoc(ref);
    const common = {
      id: orderId,
      businessId,
      orderCode: clampString(order.orderCode || orderId, 40) || 'OP-0000',
      customerName: clampString(order.customerName || 'Customer', 140) || 'Customer',
      phone: safePhone,
      address: clampString(order.address || '', 300),
      wilaya: clampString(order.wilaya || '', 80),
      channel: safeChannel,
      items: (order.items || []).slice(0, 50),
      subtotal: Math.max(0, Number(order.subtotal) || 0),
      deliveryFee: Math.max(0, Number(order.deliveryFee) || 0),
      total: Math.max(0, Number(order.total) || 0),
      status: order.status,
      ...(order.conversationId
        ? { conversationId: clampString(order.conversationId, 128) }
        : {}),
      aiExtracted: Boolean(order.aiExtracted),
      ...(order.deliveryTrackingRef
        ? { deliveryTrackingRef: clampString(order.deliveryTrackingRef, 120) }
        : {}),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { ...common, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, common);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface BusinessWorkspaceExtras {
  orders: Order[];
  knowledge: Partial<BusinessKnowledge> | null;
  aiSettings: Partial<AiSettings> | null;
}

export async function loadBusinessOrdersFromFirestore(businessId: string): Promise<Order[]> {
  if (!auth.currentUser || !businessId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', businessId, 'orders'),
        where('businessId', '==', businessId),
        limit(200)
      )
    );
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        const items = Array.isArray(data.items)
          ? (data.items as Array<Record<string, unknown>>).map((item) => ({
              productId: String(item.productId || ''),
              productName: String(item.productName || ''),
              sku: String(item.sku || ''),
              ...(item.variant ? { variant: String(item.variant) } : {}),
              quantity: Math.max(1, Number(item.quantity) || 1),
              unitPrice: Math.max(0, Number(item.unitPrice) || 0),
            }))
          : [];
        const status = String(data.status || 'new') as Order['status'];
        const channel = String(data.channel || 'manual') as Order['channel'];
        return {
          id: String(d.id),
          businessId,
          orderCode: String(data.orderCode || d.id),
          ...(data.customerId ? { customerId: String(data.customerId) } : {}),
          customerName: String(data.customerName || 'Customer'),
          phone: String(data.phone || ''),
          address: String(data.address || ''),
          wilaya: String(data.wilaya || ''),
          channel,
          items,
          subtotal: Math.max(0, Number(data.subtotal) || 0),
          deliveryFee: Math.max(0, Number(data.deliveryFee) || 0),
          total: Math.max(0, Number(data.total) || 0),
          status,
          ...(data.conversationId ? { conversationId: String(data.conversationId) } : {}),
          aiExtracted: Boolean(data.aiExtracted),
          ...(data.deliveryTrackingRef ? { deliveryTrackingRef: String(data.deliveryTrackingRef) } : {}),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        } as Order;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    // Orders are non-fatal if rules or network block a single collection read.
    return [];
  }
}

export async function loadBusinessWorkspaceExtrasFromFirestore(
  businessId: string
): Promise<BusinessWorkspaceExtras> {
  if (!auth.currentUser || !businessId) {
    return { orders: [], knowledge: null, aiSettings: null };
  }
  const [orders, knowledgeResult, settingsResult] = await Promise.all([
    loadBusinessOrdersFromFirestore(businessId),
    getDoc(doc(db, 'businesses', businessId, 'knowledge', 'main')).catch(() => null),
    getDoc(doc(db, 'businesses', businessId, 'aiSettings', 'main')).catch(() => null),
  ]);

  let knowledge: Partial<BusinessKnowledge> | null = null;
  if (knowledgeResult?.exists()) {
    const data = knowledgeResult.data() as Record<string, unknown>;
    const faqs = Array.isArray(data.faqs)
      ? (data.faqs as Array<Record<string, unknown>>)
          .map((faq, index) => ({
            id: String(faq.id || `faq_${index + 1}`),
            question: String(faq.question || ''),
            answer: String(faq.answer || ''),
          }))
          .filter((faq) => faq.question.length > 0 && faq.answer.length > 0)
      : [];
    knowledge = {
      businessName: String(data.businessName || ''),
      description: String(data.description || ''),
      contactPhone: String(data.contactPhone || ''),
      contactEmail: String(data.contactEmail || ''),
      workingHours: String(data.workingHours || ''),
      deliveryPolicy: String(data.deliveryPolicy || ''),
      returnsPolicy: String(data.returnsPolicy || ''),
      refundPolicy: String(data.refundPolicy || ''),
      customInstructions: String(data.customInstructions || ''),
      supportedLanguages: Array.isArray(data.supportedLanguages)
        ? (data.supportedLanguages as BusinessKnowledge['supportedLanguages'])
        : ['ar', 'fr', 'en'],
      faqs,
    };
  }

  let aiSettings: Partial<AiSettings> | null = null;
  if (settingsResult?.exists()) {
    const data = settingsResult.data() as Record<string, unknown>;
    aiSettings = {
      enabled: Boolean(data.enabled),
      autoReply: Boolean(data.autoReply),
      suggestedReplies: data.suggestedReplies !== false,
      defaultLanguage: (data.defaultLanguage as AiSettings['defaultLanguage']) || 'ar',
      autoDetectCustomerLanguage: data.autoDetectCustomerLanguage !== false,
      tone: (data.tone as AiSettings['tone']) || 'friendly',
      maxResponseLength: Number(data.maxResponseLength) || 450,
      welcomeMessage: String(data.welcomeMessage || ''),
      businessInstructions: String(data.businessInstructions || ''),
      restrictedSubjects: String(data.restrictedSubjects || ''),
      escalationRules: String(data.escalationRules || ''),
      dailyMessageLimit: Number(data.dailyMessageLimit) || 100,
      maxTurns: Number(data.maxTurns) || 15,
      requireHumanApproval: data.requireHumanApproval !== false,
      recommendProducts: data.recommendProducts !== false,
      maxRecommendations: Number(data.maxRecommendations) || 3,
      showProductPrices: data.showProductPrices !== false,
      showProductImages: data.showProductImages !== false,
      hideOutOfStockRecommendations: data.hideOutOfStockRecommendations !== false,
      prioritizePromos: Boolean(data.prioritizePromos),
    };
  }

  return { orders, knowledge, aiSettings };
}

export async function saveBusinessKnowledgeAndAiSettingsToFirestore(
  businessId: string,
  knowledge: BusinessKnowledge,
  aiSettings: AiSettings
): Promise<void> {
  if (!auth.currentUser || !businessId) return;
  const knowledgePayload = buildKnowledgeDocPayload({ ...knowledge, businessId });
  const settingsPayload = buildAiSettingsDocPayload({ ...aiSettings, businessId });
  try {
    await Promise.all([
      setDoc(
        doc(db, 'businesses', businessId, 'knowledge', 'main'),
        { ...knowledgePayload, updatedAt: serverTimestamp() },
        { merge: true }
      ),
      setDoc(
        doc(db, 'businesses', businessId, 'aiSettings', 'main'),
        { ...settingsPayload, updatedAt: serverTimestamp() },
        { merge: true }
      ),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `businesses/${businessId}/knowledge`);
  }
}

export async function saveAiProviderStateToFirestore(
  businessId: string,
  provider: {
    providerId: string;
    enabled: boolean;
    priorityRole: 'primary' | 'backup' | 'disabled';
    selectedModel: string;
    hasApiKey: boolean;
    maskedKey?: string;
    status: string;
  }
): Promise<void> {
  if (!auth.currentUser || !businessId) return;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'aiProviders', provider.providerId),
      {
        businessId,
        providerId: provider.providerId,
        enabled: provider.enabled,
        priorityRole: provider.priorityRole,
        selectedModel: provider.selectedModel,
        hasApiKey: provider.hasApiKey,
        ...(provider.maskedKey ? { maskedKey: provider.maskedKey.slice(0, 32) } : {}),
        status: provider.status,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `businesses/${businessId}/aiProviders/${provider.providerId}`
    );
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

async function sha256HexBrowser(value: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below if WebCrypto unavailable
  }
  return encodeURIComponent(value).replace(/%/g, '_');
}

export async function loadPlatformSubscriptionSettingsFromFirestore(): Promise<PlatformSubscriptionSettings> {
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'subscriptionSettings'));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      return {
        trialDurationDays: Math.min(60, Math.max(1, Number(data.trialDurationDays) || 7)),
        allowFreeTrial: data.allowFreeTrial !== false,
        updatedAt: toIsoString(data.updatedAt),
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
      };
    }
  } catch {
    // Fall back to default 7-day trial settings
  }
  return {
    trialDurationDays: 7,
    allowFreeTrial: true,
    updatedAt: new Date(0).toISOString(),
  };
}

export async function loadBusinessSubscriptionFromFirestore(
  businessId: string,
  opts?: { ownerId?: string; businessName?: string; ownerEmail?: string }
): Promise<{
  subscription: BusinessSubscriptionRecord | null;
  daysRemaining: number;
  hoursRemaining: number;
  trialExpiringSoon: boolean;
  isExpired: boolean;
  isSuspended: boolean;
}> {
  const path = `businessSubscriptions/${businessId}`;
  try {
    const bizRef = doc(db, 'businesses', businessId);
    const subRef = doc(db, 'businessSubscriptions', businessId);
    const [bizSnap, subSnap, trialSettings] = await Promise.all([
      getDoc(bizRef),
      getDoc(subRef),
      loadPlatformSubscriptionSettingsFromFirestore(),
    ]);

    const bizSuspended = bizSnap.exists() ? Boolean(bizSnap.data()?.isSuspended) : false;

    if (!subSnap.exists()) {
      const currentUid = auth.currentUser?.uid;
      if (bizSnap.exists() && currentUid && bizSnap.data()?.ownerId === currentUid) {
        const cleanEmail = (opts?.ownerEmail || auth.currentUser?.email || '').trim().toLowerCase();
        const uidKey = `uid_${sanitizeId(currentUid, 'user')}`;
        let trialEligible = trialSettings.allowFreeTrial;

        try {
          const uidClaimSnap = await getDoc(doc(db, 'trialClaims', uidKey));
          if (uidClaimSnap.exists() && uidClaimSnap.data()?.businessId !== businessId) {
            trialEligible = false;
          }
          if (trialEligible && cleanEmail.includes('@')) {
            const emailHash = await sha256HexBrowser(cleanEmail);
            const emailClaimSnap = await getDoc(doc(db, 'trialClaims', `email_${emailHash}`));
            if (emailClaimSnap.exists() && emailClaimSnap.data()?.businessId !== businessId) {
              trialEligible = false;
            }
          }
        } catch {
          // Proceed carefully if rules restrict reading trialClaims
        }

        const start = new Date();
        const trialDays = trialEligible ? trialSettings.trialDurationDays : 0;
        const expires = new Date(start.getTime() + trialDays * 24 * 60 * 60 * 1000);
        const createdPayload = {
          id: businessId,
          businessId,
          businessName: clampString(opts?.businessName || bizSnap.data()?.name || 'My Store', 140),
          ownerId: currentUid,
          ownerEmail: clampString(cleanEmail, 254),
          planId: 'free',
          planName: 'Free Starter',
          status: trialEligible ? ('trialing' as const) : ('pending_payment' as const),
          billingCycle: 'monthly' as const,
          startDate: Timestamp.fromDate(start),
          expiresAt: Timestamp.fromDate(expires),
          pricePaid: 0,
          currency: normalizeCurrency(bizSnap.data()?.currency || 'DZD'),
          autoRenew: false,
          trialUsed: true,
          trialDurationDays: trialDays,
          notes: trialEligible
            ? `Free trial active for ${trialDays} days.`
            : 'Free trial already claimed on another store. Please select a paid plan.',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(subRef, createdPayload);
        if (trialEligible) {
          void setDoc(doc(db, 'trialClaims', uidKey), {
            claimKey: uidKey,
            businessId,
            uid: currentUid,
            claimedAt: serverTimestamp(),
          }).catch(() => {});
          if (cleanEmail.includes('@')) {
            void sha256HexBrowser(cleanEmail).then((emailHash) =>
              setDoc(doc(db, 'trialClaims', `email_${emailHash}`), {
                claimKey: `email_${emailHash}`,
                businessId,
                uid: currentUid,
                claimedAt: serverTimestamp(),
              }).catch(() => {})
            );
          }
        }
        const record: BusinessSubscriptionRecord = {
          ...createdPayload,
          startDate: start.toISOString(),
          expiresAt: expires.toISOString(),
          createdAt: start.toISOString(),
          updatedAt: start.toISOString(),
        };
        const hoursRemaining = trialDays * 24;
        return {
          subscription: record,
          daysRemaining: trialDays,
          hoursRemaining,
          trialExpiringSoon: trialEligible && hoursRemaining <= 48 && hoursRemaining > 0,
          isExpired: !trialEligible,
          isSuspended: bizSuspended,
        };
      }
      return {
        subscription: null,
        daysRemaining: trialSettings.trialDurationDays,
        hoursRemaining: trialSettings.trialDurationDays * 24,
        trialExpiringSoon: false,
        isExpired: false,
        isSuspended: bizSuspended,
      };
    }

    const sub = docToBusinessSubscription(subSnap.id, subSnap.data() as Record<string, unknown>);
    const nowMs = Date.now();
    const expiryMs = new Date(sub.expiresAt).getTime();
    const diffMs = expiryMs - nowMs;
    const hoursRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60)));
    const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
    const isExpired =
      sub.status === 'expired' ||
      sub.status === 'cancelled' ||
      sub.status === 'pending_payment' ||
      (diffMs <= 0 && sub.status !== 'active') ||
      (sub.status === 'active' && diffMs <= 0);
    const trialExpiringSoon = sub.status === 'trialing' && diffMs > 0 && hoursRemaining <= 48;
    const isSuspended = bizSuspended || sub.status === 'suspended';

    return {
      subscription: sub,
      daysRemaining,
      hoursRemaining,
      trialExpiringSoon,
      isExpired,
      isSuspended,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function cancelBusinessSubscriptionInFirestore(
  businessId: string,
  reason?: string
): Promise<void> {
  const path = `businessSubscriptions/${businessId}`;
  try {
    await updateDoc(doc(db, 'businessSubscriptions', businessId), {
      status: 'cancelled',
      autoRenew: false,
      cancelledAt: new Date().toISOString(),
      cancelReason: clampString(reason || 'Cancelled by store owner.', 400),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadSubscriptionHistoryFromFirestore(
  businessId: string
): Promise<SubscriptionHistoryEntry[]> {
  try {
    const q = query(
      collection(db, 'subscriptionHistory'),
      where('businessId', '==', businessId),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          businessId: String(data.businessId || businessId),
          eventType: (data.eventType as SubscriptionHistoryEntry['eventType']) || 'activated',
          planId: String(data.planId || 'free'),
          planName: String(data.planName || 'Free Starter'),
          status: (data.status as SubscriptionStatus) || 'active',
          amount: typeof data.amount === 'number' ? data.amount : undefined,
          currency: data.currency ? normalizeCurrency(data.currency) : undefined,
          actorEmail: data.actorEmail ? String(data.actorEmail) : undefined,
          notes: data.notes ? String(data.notes) : undefined,
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return [];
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
    const safeDocs = async <T extends { docs: unknown[] }>(p: Promise<T>): Promise<T['docs']> => {
      try {
        return (await p).docs;
      } catch {
        return [] as unknown as T['docs'];
      }
    };
    const [userDocs, bizDocs, subsDocs, planDocs, payDocs, logDocs] = await Promise.all([
      safeDocs(getDocs(query(collection(db, 'users'), limit(100)))),
      safeDocs(getDocs(query(collection(db, 'businesses'), limit(100)))),
      safeDocs(getDocs(query(collection(db, 'businessSubscriptions'), limit(100)))),
      safeDocs(getDocs(query(collection(db, 'subscriptionPlans'), limit(50)))),
      safeDocs(getDocs(query(collection(db, 'paymentRequests'), limit(100)))),
      safeDocs(getDocs(query(collection(db, 'platformAuditLogs'), limit(100)))),
    ]);

    // Fetch isolated user emails from users/{uid}/private/info
    const emailMap = new Map<string, string>();
    await Promise.all(
      userDocs.map(async (uDoc) => {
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

    const subscriptions: BusinessSubscriptionRecord[] = subsDocs.map((d) =>
      docToBusinessSubscription(d.id, d.data() as Record<string, unknown>)
    );
    const subByBizId = new Map(subscriptions.map((s) => [s.businessId, s]));

    const businesses = bizDocs.map((d) => {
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

    // Do not invent subscription records for stores without one. The UI shows
    // "No subscription" and raw counts reflect only persisted data.
    const users: UserAccountSummary[] = userDocs.map((d) => {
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

    const plans: SubscriptionPlan[] = planDocs.length === 0
      ? getDefaultSubscriptionPlans()
      : planDocs
          .map((d) => docToSubscriptionPlan(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => a.priceMonthly - b.priceMonthly);

    const paymentRequests: PaymentRequest[] = payDocs
      .map((d) => docToPaymentRequest(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const auditLogs: AdminAuditLog[] = logDocs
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
      else if (
        r.status === 'PENDING' ||
        r.status === 'PAYMENT_SUBMITTED' ||
        r.status === 'UNDER_REVIEW'
      ) {
        pendingPaymentRequests += 1;
      }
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
    handleFirestoreError(error, OperationType.LIST, 'superAdminDashboard');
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
    integrations?: ChannelIntegration[];
    customers: Customer[];
    conversations: Conversation[];
  }
): Promise<void> {
  if (!auth.currentUser || !businessId) return;

  // 1. Sync channel integration status (owner-only per Firestore rules)
  const integrationsToSync =
    payload.integrations ?? (payload.integration ? [payload.integration] : []);
  for (const integration of integrationsToSync) {
    if (!['messenger', 'instagram', 'whatsapp'].includes(integration.channel)) continue;
    const intgRef = doc(db, 'businesses', businessId, 'integrations', integration.channel);
    const allowedStatuses: ChannelIntegration['status'][] = [
      'disconnected',
      'connected',
      'error',
    ];
    const safeStatus = allowedStatuses.includes(integration.status)
      ? integration.status
      : 'disconnected';
    const safeAccountName = clampString(integration.accountName || '', 140);
    try {
      const snap = await getDoc(intgRef);
      if (!snap.exists()) {
        await setDoc(intgRef, {
          businessId,
          channel: integration.channel,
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

  // 2. Sync customers from supported channels
  for (const cust of payload.customers.filter((c) => ['messenger', 'instagram', 'whatsapp'].includes(c.channel)).slice(0, 50)) {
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
          channel: cust.channel,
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

  // 3. Sync conversations and new immutable messages
  for (const conv of payload.conversations.filter((c) => ['messenger', 'instagram', 'whatsapp'].includes(c.channel)).slice(0, 40)) {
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
          channel: conv.channel,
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

export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (currentUser) {
    const token = await currentUser.getIdToken().catch(() => '');
    if (token) return { Authorization: `Bearer ${token}` };
  }
  if (isSupabaseConfigured()) {
    const supabase = getSupabase();
    if (supabase) {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const supToken = data?.session?.access_token;
      if (supToken) return { Authorization: `Bearer ${supToken}` };
    }
  }
  return {};
}

export async function loadEditableDesignsFromFirestore(
  userId?: string
): Promise<EditableLayerDesign[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  const uid = sanitizeId(userId || currentUser.uid, 'usr');
  const path = `users/${uid}/editableDesigns`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'editableDesigns'), limit(30))
    );
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || uid),
          title: String(data.title || 'Store SVG Design'),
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

export async function saveEditableDesignToFirestore(record: EditableLayerDesign): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const uid = sanitizeId(record.userId || currentUser.uid, 'usr');
  const designId = sanitizeId(record.id, 'design');
  const path = `users/${uid}/editableDesigns/${designId}`;
  const ref = doc(db, 'users', uid, 'editableDesigns', designId);
  try {
    const snap = await getDoc(ref);
    const title = clampString(record.title || 'Store SVG Design', 160) || 'Store SVG Design';
    const svgContent = clampString(record.svgContent || '', 300000);
    const aspectRatio = clampString(record.aspectRatio || '16:9', 24) || '16:9';
    if (!snap.exists()) {
      await setDoc(ref, {
        id: designId,
        userId: uid,
        title,
        svgContent,
        aspectRatio,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title,
        svgContent,
        aspectRatio,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEditableDesignFromFirestore(
  userIdOrId: string,
  id?: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const uid = sanitizeId(id ? userIdOrId : currentUser.uid, 'usr');
  const designId = sanitizeId(id || userIdOrId, 'design');
  const path = `users/${uid}/editableDesigns/${designId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'editableDesigns', designId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadGeminiChatsFromFirestore(
  userId?: string
): Promise<GeminiChatSession[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  const uid = sanitizeId(userId || currentUser.uid, 'usr');
  const path = `users/${uid}/geminiChats`;
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'geminiChats'), limit(30)));
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawMessages = Array.isArray(data.messages)
          ? (data.messages as Array<Record<string, unknown>>)
          : [];
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || uid),
          title: String(data.title || 'Conversation'),
          model: String(data.model || 'gemini-4-hydrogen'),
          roleId: String(data.roleId || 'ecommerce_assistant'),
          systemInstruction: String(data.systemInstruction || ''),
          messages: rawMessages.map((m) => ({
            id: String(m.id || ''),
            role: (m.role as 'user' | 'model' | 'system') || 'user',
            text: String(m.text || ''),
            ...(m.model ? { model: String(m.model) } : {}),
            createdAt: toIsoString(m.createdAt),
          })),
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
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const uid = sanitizeId(session.userId || currentUser.uid, 'usr');
  const chatId = sanitizeId(session.id, 'chat');
  const path = `users/${uid}/geminiChats/${chatId}`;
  const ref = doc(db, 'users', uid, 'geminiChats', chatId);
  try {
    const snap = await getDoc(ref);
    const title = clampString(session.title || 'Conversation', 160) || 'Conversation';
    const model = clampString(session.model || 'gemini-2.5-flash', 100) || 'gemini-2.5-flash';
    const roleId = clampString(session.roleId || 'ecommerce_assistant', 80) || 'ecommerce_assistant';
    const systemInstruction = clampString(session.systemInstruction || '', 4000);
    const messages = (session.messages || []).slice(-100).map((m) => ({
      id: clampString(m.id, 80),
      role: m.role === 'model' || m.role === 'system' ? m.role : 'user',
      text: clampString(m.text, 8000),
      ...(m.model ? { model: clampString(m.model, 100) } : {}),
      createdAt: clampString(m.createdAt || new Date().toISOString(), 64),
    }));

    if (!snap.exists()) {
      await setDoc(ref, {
        id: chatId,
        userId: uid,
        title,
        model,
        roleId,
        systemInstruction,
        messages,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title,
        model,
        roleId,
        systemInstruction,
        messages,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteGeminiChatFromFirestore(
  userIdOrId: string,
  id?: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const uid = sanitizeId(id ? userIdOrId : currentUser.uid, 'usr');
  const chatId = sanitizeId(id || userIdOrId, 'chat');
  const path = `users/${uid}/geminiChats/${chatId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'geminiChats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

