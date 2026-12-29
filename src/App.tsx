import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  CheckCircle2,
  ClipboardList,
  Clock,
  Cpu,
  Globe,
  HelpCircle,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  LogOut,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Sparkles,
  Sun,
  Users,
  Wand2,
  Workflow,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AiSettings,
  BusinessKnowledge,
  ChannelIntegration,
  Conversation,
  Customer,
  Language,
  NavSectionId,
  NotificationItem,
  Order,
  Product,
  ThemeMode,
  UiMode,
} from './shared/types';
import { ADMIN_BYPASS_PLAN_ID } from './shared/aiRouter';
import { buildBusinessProfilePatch } from './shared/storeProfile';
import { getTranslations } from './shared/i18n';
import { createStarterWorkspace, type WorkspaceState } from './data/workspaceTemplates';
import {
  auth,
  checkCurrentUserAdminStatusInFirestore,
  createBusinessInFirestore,
  ensureUserProfileInFirestore,
  getFirebaseAuthHeaders,
  getFirebaseRuntimeDiagnostics,
  loadBusinessConversationsAndIntegrationsFromFirestore,
  loadBusinessOrdersFromFirestore,
  loadBusinessProductsFromFirestore,
  loadBusinessSubscriptionFromFirestore,
  loadBusinessWorkspaceExtrasFromFirestore,
  loadUserBusinessesFromFirestore,
  logoutFirebaseUser,
  onAuthStateChanged,
  onIdTokenChanged,
  resendFirebaseVerificationEmail,
  saveBusinessKnowledgeAndAiSettingsToFirestore,
  saveProductToFirestore,
  signInWithFirebaseCustomToken,
  signInWithGooglePopup,
  syncMessengerStateToFirestore,
  testFirestoreConnection,
  updateBusinessInFirestore,
} from './services/firebaseClient';
import { OrderPilotLogo } from './components/Logo';
import { AuthScreen } from './components/AuthScreen';
import { OnboardingWizard } from './components/OnboardingWizard';
import { OverviewPage } from './components/OverviewPage';
import { InboxPage } from './components/InboxPage';
import { AiEmployeePage } from './components/AiEmployeePage';
import { OrdersPage } from './components/OrdersPage';
import { OrderDraftsPage } from './components/OrderDraftsPage';
import {
  loadNotificationPrefs,
  NOTIF_PREFS_EVENT,
  type NotificationPrefs,
} from './shared/notificationPrefs';
import { ProductsPage } from './components/ProductsPage';
import { CustomersPage } from './components/CustomersPage';
import { AutomationsPage } from './components/AutomationsPage';
import { AnalyticsPage } from './components/AnalyticsPage';
import { IntegrationsPage } from './components/IntegrationsPage';
import { AdminAiControlPage } from './components/AdminAiControlPage';
import { SuperAdminPage } from './components/SuperAdminPage';
import { SubscriptionsPage } from './components/SubscriptionsPage';
import { SetupAssistantPage } from './components/SetupAssistantPage';
import { AcademyPage } from './components/AcademyPage';
import { NotificationsPage, SettingsPage } from './components/NotificationsAndSettings';
import { GuidedTourOverlay } from './components/GuidedTourOverlay';
import { HelpCenterModal } from './components/HelpCenterModal';
import { SupportPage } from './components/SupportPage';
import { Button } from './components/ui/Primitives';
import { localizeApiError } from './shared/errors';
import { ActivationStatusScreen } from './components/ActivationStatusScreen';
import {
  isSupabaseConfigured,
  getSupabase,
  fetchProfile,
  fetchOrCreateUserStore,
  fetchStoreActivationStatus,
  logoutUser,
  signInWithGoogleViaSupabase,
  loadProductsFromSupabase,
  loadOrdersFromSupabase,
  loadConversationsFromSupabase,
  upsertOrderInSupabase,
  upsertProductInSupabase,
  updateStoreInSupabase,
  type UserProfile,
  type StoreRecord,
  type ActivationRequestRecord,
} from './services/supabaseClient';
import {
  cacheProductsLocally,
  getCachedProducts,
  getUnsyncedOrderDrafts,
  markDraftOrderSynced,
} from './services/localDb';
import { createStockAlertEventKey, reportLowStockAfterChange } from './services/stockAlerts';


const STORAGE_LANG_KEY = 'orderpilot_lang';
const STORAGE_THEME_KEY = 'orderpilot_theme';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  render() {
    if (this.state.hasError) {
      const savedLang = (() => {
        try {
          return window.localStorage.getItem('orderpilot_lang');
        } catch {
          return null;
        }
      })();
      const lang: Language = savedLang === 'fr' || savedLang === 'en' ? savedLang : 'ar';
      return (
        <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#E5484D] font-bold text-base">
              <AlertTriangle className="w-5 h-5" />
              <span>
                {lang === 'ar'
                  ? 'حدث خطأ غير متوقع'
                  : lang === 'fr'
                  ? 'Une erreur inattendue est survenue'
                  : 'Something went wrong'}
              </span>
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] break-words">
              {localizeApiError(this.state.message, lang)}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                onClick={() => window.location.reload()}
              >
                إعادة التحميل / Reload
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  window.location.href = '/';
                }}
              >
                العودة للرئيسية / Home
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function EmailVerificationGate({
  language,
  email,
  onVerified,
  onLogout,
}: {
  language: Language;
  email: string;
  onVerified: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copy = {
    ar: {
      title: 'أكد بريدك الإلكتروني للمتابعة',
      body: 'أرسلنا رابط تأكيد إلى بريدك الإلكتروني. بعد الضغط على الرابط، ارجع هنا واضغط "تحققت من البريد" لبدء إعداد متجرك.',
      resend: 'إعادة إرسال رابط التأكيد',
      verified: 'تحققت من البريد',
      logout: 'تسجيل الخروج',
      resent: 'تمت إعادة إرسال رابط التأكيد.',
      notYet: 'لم يتم تأكيد البريد بعد. افتح الرابط المرسل ثم حاول مرة أخرى.',
      failed: 'تعذر الاتصال. حاول مرة أخرى.',
    },
    fr: {
      title: 'Confirmez votre adresse e-mail pour continuer',
      body: 'Nous avons envoyé un lien de confirmation à votre adresse e-mail. Après avoir cliqué sur le lien, revenez ici et cliquez sur « J’ai vérifié mon e-mail » pour commencer la configuration de votre boutique.',
      resend: 'Renvoyer le lien de confirmation',
      verified: 'J’ai vérifié mon e-mail',
      logout: 'Se déconnecter',
      resent: 'Le lien de confirmation a été renvoyé.',
      notYet: 'Votre e-mail n’est pas encore confirmé. Ouvrez le lien reçu puis réessayez.',
      failed: 'Connexion impossible. Veuillez réessayer.',
    },
    en: {
      title: 'Verify your email to continue',
      body: 'We sent a verification link to your email address. After you click the link, come back here and click “I verified my email” to start setting up your store.',
      resend: 'Resend verification link',
      verified: 'I verified my email',
      logout: 'Sign out',
      resent: 'Verification link resent.',
      notYet: 'Your email is not verified yet. Open the link in your inbox, then try again.',
      failed: 'Could not connect. Please try again.',
    },
  }[language];

  const checkVerified = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const current = auth.currentUser;
      if (!current) {
        setError(copy.failed);
        return;
      }
      await current.reload();
      if (auth.currentUser?.emailVerified) {
        await onVerified();
      } else {
        setError(copy.notYet);
      }
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resendFirebaseVerificationEmail();
      setNotice(copy.resent);
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-2xl p-6 space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[#EEF3FF] dark:bg-[#214FD8]/15 flex items-center justify-center text-[#214FD8]">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-[#121A2D] dark:text-[#F8FAFC]">{copy.title}</h1>
        <p className="text-sm text-[#667085] dark:text-[#A8B3C7] leading-relaxed">{copy.body}</p>
        <div className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC] break-all">{email}</div>
        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Button variant="primary" loading={busy} onClick={() => void checkVerified()}>
            {copy.verified}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void resend()}>
            {copy.resend}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void onLogout()}>
            {copy.logout}
          </Button>
        </div>
      </div>
    </div>
  );
}

function createEmptyInitialWorkspace(lang: Language): WorkspaceState {
  const starter = createStarterWorkspace({ language: lang });
  return {
    ...starter,
    business: {
      ...starter.business,
      uiMode: 'simple',
      offersDelivery: starter.business.deliveryAreas.length > 0,
    },
  };
}

function buildCloudStarterWorkspace(
  businessDoc: Record<string, unknown>,
  user: User,
  language: Language,
  products: Product[],
  cloudMessenger?: {
    integrations: Partial<Record<'instagram' | 'whatsapp' | 'messenger', Partial<ChannelIntegration>>>;
    customers: Customer[];
    conversations: Conversation[];
  } | null,
  extras?: {
    orders: Order[];
    knowledge: Partial<BusinessKnowledge> | null;
    aiSettings: Partial<AiSettings> | null;
  }
): WorkspaceState {
  const base = createStarterWorkspace({
    businessId: String(businessDoc.id),
    ownerId: user.uid,
    ownerEmail: user.email || '',
    businessName: String(businessDoc.name || `${user.displayName || 'Store'} Shop`),
    category: String(businessDoc.category || 'Clothing & Accessories'),
    language: (businessDoc.language as Language) || language,
  });
  const businessId = String(businessDoc.id);
  const name = String(businessDoc.name || `${user.displayName || 'Store'} Shop`);
  const savedKnowledge = extras?.knowledge || null;
  const deliveryAreas = Array.isArray(businessDoc.deliveryAreas)
    ? (businessDoc.deliveryAreas as Array<Record<string, unknown>>)
        .slice(0, 100)
        .map((area, index) => ({
          id: String(area.id || `area_${index + 1}`),
          name: String(area.name || ''),
          fee: Math.max(0, Number(area.fee) || 0),
          estimatedDays: String(area.estimatedDays || ''),
        }))
        .filter((area) => area.name.length > 0)
    : base.business.deliveryAreas;
  return {
    ...base,
    business: {
      id: businessId,
      ownerId: user.uid,
      name,
      category: String(businessDoc.category || 'Clothing & Accessories'),
      description: String(businessDoc.description || ''),
      language: (businessDoc.language as Language) || language,
      currency: (businessDoc.currency as WorkspaceState['business']['currency']) || 'DZD',
      onboardingCompleted: Boolean(businessDoc.onboardingCompleted),
      onboardingStep: Number(businessDoc.onboardingStep || 1),
      workingHours: String(businessDoc.workingHours || ''),
      deliveryAreas,
      offersDelivery: businessDoc.offersDelivery !== false,
      logoUrl: typeof businessDoc.logoUrl === 'string' ? businessDoc.logoUrl : undefined,
      ownerName:
        typeof businessDoc.ownerName === 'string'
          ? businessDoc.ownerName
          : user.displayName || user.email || '',
      email: typeof businessDoc.email === 'string' ? businessDoc.email : user.email || '',
      phone: typeof businessDoc.phone === 'string' ? businessDoc.phone : '',
      country: typeof businessDoc.country === 'string' ? businessDoc.country : '',
      wilaya: typeof businessDoc.wilaya === 'string' ? businessDoc.wilaya : '',
      city: typeof businessDoc.city === 'string' ? businessDoc.city : '',
      address: typeof businessDoc.address === 'string' ? businessDoc.address : '',
      returnPolicy: typeof businessDoc.returnPolicy === 'string' ? businessDoc.returnPolicy : '',
      exchangePolicy: typeof businessDoc.exchangePolicy === 'string' ? businessDoc.exchangePolicy : '',
      uiMode: (businessDoc.uiMode as UiMode) || 'simple',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    products,
    customers: cloudMessenger?.customers || [],
    conversations: cloudMessenger?.conversations || [],
    orders: extras?.orders || [],
    notifications: [],
    aiUsageRecords: [],
    integrations: base.integrations.map((i) => {
      const saved = cloudMessenger?.integrations?.[i.channel];
      return {
        ...i,
        businessId,
        status: saved?.status || 'disconnected',
        accountName: saved?.accountName || '',
        webhookVerified: saved?.status === 'connected',
        updatedAt: saved?.updatedAt || i.updatedAt,
      };
    }),
    aiProviders: base.aiProviders.map((p) => ({
      ...p,
      businessId,
      hasApiKey: false,
      status: 'not_configured',
    })),
    knowledge: {
      ...base.knowledge,
      ...(savedKnowledge || {}),
      businessId,
      businessName: savedKnowledge?.businessName || name,
      description: savedKnowledge?.description ?? String(businessDoc.description || ''),
      faqs: Array.isArray(savedKnowledge?.faqs) ? savedKnowledge.faqs : [],
      supportedLanguages: Array.isArray(savedKnowledge?.supportedLanguages)
        ? savedKnowledge.supportedLanguages
        : base.knowledge.supportedLanguages,
    },
    aiSettings: {
      ...base.aiSettings,
      ...(extras?.aiSettings || {}),
      businessId,
    },
    teamMembers: [
      {
        id: user.uid,
        businessId,
        userId: user.uid,
        displayName: user.displayName || user.email || 'Store Owner',
        email: user.email || '',
        role: 'owner',
        status: 'active',
        createdAt: new Date().toISOString(),
      },
    ],
    auditLogs: [],
    academyProgress: {
      businessId,
      userId: user.uid,
      completedTours: [],
      completedLessons: [],
    },
    subscription: {
      businessId,
      plan: 'free',
      status: 'pending_payment',
      billingEmail: user.email || '',
      invoices: [],
    },
  };
}

export function AppContent() {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem(STORAGE_LANG_KEY);
    return saved === 'fr' || saved === 'en' || saved === 'ar' ? saved : 'ar';
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [mode, setMode] = useState<'auth' | 'cloud'>('auth');

  const [workspace, setWorkspace] = useState<WorkspaceState>(() => createEmptyInitialWorkspace(language));
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<any | null>(null);
  const [supabaseProfile, setSupabaseProfile] = useState<UserProfile | null>(null);
  const [supabaseStore, setSupabaseStore] = useState<StoreRecord | null>(null);
  const [activationRequest, setActivationRequest] = useState<ActivationRequestRecord | null>(null);
  const [activeSessionToken, setActiveSessionToken] = useState<string | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [businessSuspended, setBusinessSuspended] = useState(false);
  const [subExpired, setSubExpired] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseAuthSettled, setFirebaseAuthSettled] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const restoreServerSessionAttemptedRef = React.useRef(false);


  const [activeSection, setActiveSection] = useState<NavSectionId>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [focusConversationId, setFocusConversationId] = useState<string | undefined>();
  const [focusOrderId, setFocusOrderId] = useState<string | undefined>();
  const [productFocus, setProductFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [quotaFocusNonce, setQuotaFocusNonce] = useState<number | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const seenNotificationIdsRef = useRef<Set<string> | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [activeTour, setActiveTour] = useState<NavSectionId | null>(null);
  const [helpCenterOpen, setHelpCenterOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [toast, setToast] = useState<{
    msg: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);

  const t = getTranslations(language);

  useEffect(() => {
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
    localStorage.setItem(STORAGE_LANG_KEY, language);
  }, [language]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  }, [theme]);

  // Clean legacy local demo key if present
  useEffect(() => {
    try {
      localStorage.removeItem('orderpilot_demo_v1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const showToast = useCallback(
    (msg: string, tone: 'success' | 'error' | 'info' = 'info') => {
      setToast({ msg, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const hydrationInFlightRef = React.useRef<Map<string, Promise<void>>>(new Map());
  const lastMessengerFirestoreSyncRef = React.useRef<string>('');
  const syncedDraftOrdersRef = React.useRef<Record<string, string>>({});

  const hydrateCloudWorkspace = useCallback(
    async (user: User) => {
      const existingPromise = hydrationInFlightRef.current.get(user.uid);
      if (existingPromise) {
        return existingPromise;
      }

      const task = (async () => {
        await ensureUserProfileInFirestore(user, language);
        // Save the login session on the server (HttpOnly cookie) and load saved preferences.
        void (async () => {
          try {
            const token = await user.getIdToken();
            await fetch('/api/auth/session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              credentials: 'same-origin',
              body: JSON.stringify({ displayName: user.displayName || user.email || '' }),
            });
            const prefRes = await fetch('/api/user/preferences', {
              headers: { Authorization: `Bearer ${token}` },
              credentials: 'same-origin',
            });
            if (prefRes.ok) {
              const prefData = (await prefRes.json().catch(() => ({}))) as {
                preferences?: { language?: string; theme?: string } | null;
              };
              const prefs = prefData.preferences;
              if (prefs?.language === 'ar' || prefs?.language === 'fr' || prefs?.language === 'en') {
                setLanguage(prefs.language);
              }
              if (prefs?.theme === 'dark' || prefs?.theme === 'light') {
                setTheme(prefs.theme);
              }
            }
          } catch {
            // Server session and saved preferences are best effort.
          }
        })();
        const businesses = await loadUserBusinessesFromFirestore(user.uid);
        if (businesses && businesses.length > 0) {
          const b = businesses[0] as Record<string, unknown>;
          const bizId = String(b.id);
          const [rawProducts, cloudMessenger, extras] = await Promise.all([
            loadBusinessProductsFromFirestore(bizId),
            loadBusinessConversationsAndIntegrationsFromFirestore(bizId).catch(() => null),
            loadBusinessWorkspaceExtrasFromFirestore(bizId).catch(() => ({
              orders: [],
              knowledge: null,
              aiSettings: null,
            })),
          ]);
          const products: Product[] = (rawProducts || []).map((p: Record<string, unknown>) => {
            const imgs = Array.isArray(p.images)
              ? (p.images as string[]).filter((u) => typeof u === 'string' && u.length > 0).slice(0, 4)
              : [];
            const primaryImg =
              typeof p.imageUrl === 'string' && p.imageUrl.length > 0
                ? p.imageUrl
                : imgs[0];
            return {
              id: String(p.id),
              businessId: String(p.businessId || bizId),
              name: String(p.name || ''),
              description: String(p.description || ''),
              sku: String(p.sku || ''),
              category: String(p.category || ''),
              price: Number(p.price || 0),
              salePrice: typeof p.salePrice === 'number' ? p.salePrice : undefined,
              stockQuantity: Number(p.stockQuantity || 0),
              available: Boolean(p.available),
              sizes: Array.isArray(p.sizes) ? (p.sizes as string[]) : [],
              colors: Array.isArray(p.colors) ? (p.colors as string[]) : [],
              imageUrl: primaryImg,
              images: imgs.length > 0 ? imgs : primaryImg ? [primaryImg] : [],
              ...(typeof p.length === 'number' ? { length: p.length } : {}),
              ...(typeof p.width === 'number' ? { width: p.width } : {}),
              ...(typeof p.height === 'number' ? { height: p.height } : {}),
              ...(typeof p.depth === 'number' ? { depth: p.depth } : {}),
              ...(typeof p.weight === 'number' ? { weight: p.weight } : {}),
              ...(typeof p.dimensionUnit === 'string'
                ? { dimensionUnit: p.dimensionUnit as Product['dimensionUnit'] }
                : {}),
              ...(typeof p.weightUnit === 'string'
                ? { weightUnit: p.weightUnit as Product['weightUnit'] }
                : {}),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
          });
          const ws = buildCloudStarterWorkspace(b, user, language, products, cloudMessenger, extras);
          setWorkspace(ws);
          setShowOnboarding(!ws.business.onboardingCompleted);
          setMode('cloud');
        } else {
          const newId = `biz_${user.uid.slice(0, 12)}_${Date.now().toString(36)}`;
          const starterName = `${user.displayName || 'My'} Store`;
          await createBusinessInFirestore({
            id: newId,
            ownerId: user.uid,
            ownerEmail: user.email || '',
            name: starterName,
            category: 'Clothing & Accessories',
            description: '',
            language,
            currency: 'DZD',
            onboardingCompleted: false,
            onboardingStep: 1,
          });
          const ws = buildCloudStarterWorkspace(
            {
              id: newId,
              name: starterName,
              category: 'Clothing & Accessories',
              description: '',
              language,
              currency: 'DZD',
              onboardingCompleted: false,
              onboardingStep: 1,
            },
            user,
            language,
            []
          );
          setWorkspace(ws);
          setShowOnboarding(true);
          setMode('cloud');
        }
      })().finally(() => {
        hydrationInFlightRef.current.delete(user.uid);
      });

      hydrationInFlightRef.current.set(user.uid, task);
      return task;
    },
    [language]
  );

  const formatAuthError = useCallback(
    (err: unknown): string => {
      const raw = err instanceof Error ? err.message : String(err || 'Sign-in failed');
      if (
        raw.includes('FIREBASE_PROJECT_MISMATCH') ||
        raw.includes('FIREBASE_CONFIG_MISSING') ||
        raw.includes('auth/unauthorized-domain')
      ) {
        return language === 'ar'
          ? 'خدمة تسجيل الدخول غير متاحة حالياً. يرجى المحاولة لاحقاً أو التواصل مع الدعم.'
          : language === 'fr'
          ? 'Le service de connexion est temporairement indisponible. Veuillez réessayer plus tard ou contacter le support.'
          : 'Sign-in service is temporarily unavailable. Please try again shortly or contact support.';
      }
      if (raw.includes('auth/popup-blocked')) {
        return language === 'ar'
          ? 'تم حظر نافذة تسجيل الدخول المنبثقة من المتصفح. يرجى السماح بالنوافذ المنبثقة لهذا الموقع والمحاولة مجدداً.'
          : 'The sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
      }
      if (raw.includes('auth/popup-closed-by-user')) {
        return language === 'ar'
          ? 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.'
          : 'Sign-in popup was closed before completing authentication.';
      }
      if (
        raw.includes('auth/user-token-expired') ||
        raw.includes('auth/id-token-revoked') ||
        raw.includes('auth/user-disabled')
      ) {
        return language === 'ar'
          ? 'انتهت صلاحية الجلسة أو تم إلغاؤها. يرجى تسجيل الدخول مجدداً.'
          : 'Your authentication session expired or was revoked. Please sign in again.';
      }
      return language === 'ar'
        ? 'تعذر إتمام تسجيل الدخول. يرجى المحاولة مرة أخرى.'
        : 'Unable to complete sign-in. Please try again.';
    },
    [language]
  );

  const hydrateSupabaseWorkspace = useCallback(
    async (session: { access_token: string; user: { id: string; email?: string; user_metadata?: Record<string, unknown> } }) => {
      const uid = session.user.id;
      const email = (session.user.email || '').toLowerCase();
      setSupabaseUser(session.user);
      setActiveSessionToken(session.access_token);

      let profile = await fetchProfile(uid);
      if (!profile) {
        profile = {
          id: uid,
          email,
          fullName: String(session.user.user_metadata?.full_name || email.split('@')[0] || 'Merchant'),
          role: 'STORE_OWNER',
          status: 'ACTIVE',
          preferredLanguage: language,
        };
      }
      setSupabaseProfile(profile);

      // Save the login session on the server (HttpOnly cookie).
      void fetch('/api/auth/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({ displayName: profile.fullName || '' }),
      }).catch(() => {});

      // Verify backend session for role enforcement (never trust client-only role flags)
      let serverAdminOk = false;
      let serverSuperAdmin = false;
      try {
        const sessionRes = await fetch('/api/admin/ai/session', {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (sessionRes.ok) {
          const sessionData = (await sessionRes.json().catch(() => ({}))) as {
            isAdmin?: boolean;
            isSuperAdmin?: boolean;
          };
          serverAdminOk = Boolean(sessionData.isAdmin);
          serverSuperAdmin = Boolean(sessionData.isSuperAdmin);
        }
      } catch {
        // Non-admin or network failure
      }

      // Never trust client-side Supabase profile role flags for admin access.
      // Only the cryptographically verified server session may grant admin rights.
      const isSuper = serverSuperAdmin;
      setIsPlatformAdmin(serverAdminOk);
      setIsSuperAdmin(isSuper);

      const store = await fetchOrCreateUserStore({
        userId: uid,
        userEmail: email,
        userName: profile.fullName || undefined,
        language,
      });
      setSupabaseStore(store);

      const storeId = store?.id || `biz_${uid.slice(0, 12)}`;
      const activation = isSuper
        ? ({
            id: 'super_admin_bypass',
            storeId,
            ownerId: uid,
            status: 'APPROVED',
            submittedAt: new Date().toISOString(),
          } as ActivationRequestRecord)
        : store
        ? await fetchStoreActivationStatus(store.id)
        : null;
      setActivationRequest(activation);

      // Load permanent business data from Supabase with IndexedDB offline cache fallback
      let products: Product[] = [];
      let orders: Order[] = [];
      let conversations: Conversation[] = [];

      if (store) {
        try {
          const [loadedProducts, loadedOrders, loadedConversations] = await Promise.all([
            loadProductsFromSupabase(store.id),
            loadOrdersFromSupabase(store.id),
            loadConversationsFromSupabase(store.id),
          ]);
          products = loadedProducts;
          orders = loadedOrders;
          conversations = loadedConversations;
          if (products.length > 0) {
            void cacheProductsLocally(products);
          }
          // Flush any pending offline order drafts saved in IndexedDB
          const drafts = await getUnsyncedOrderDrafts(store.id);
          for (const d of drafts) {
            const syncRes = await upsertOrderInSupabase(store.id, d.order);
            if (syncRes.ok) {
              await markDraftOrderSynced(d.id);
            }
          }
        } catch {
          products = await getCachedProducts(store.id);
        }
      }

      const base = createStarterWorkspace({
        businessId: storeId,
        ownerId: uid,
        ownerEmail: email,
        businessName: store?.name || `${profile.fullName || 'My'} Store`,
        category: store?.category || 'Clothing & Accessories',
        language: store?.language || language,
      });
      const ws: WorkspaceState = {
        ...base,
        business: {
          id: storeId,
          ownerId: uid,
          name: store?.name || `${profile.fullName || 'My'} Store`,
          category: store?.category || 'Clothing & Accessories',
          description: store?.description || '',
          language: store?.language || language,
          currency: store?.currency || 'DZD',
          onboardingCompleted: store?.onboardingCompleted ?? false,
          onboardingStep: store?.onboardingStep ?? 1,
          workingHours: base.business.workingHours,
          deliveryAreas: base.business.deliveryAreas,
          offersDelivery: store?.offersDelivery ?? true,
          uiMode: (store?.uiMode as UiMode) || 'simple',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        products,
        orders,
        conversations,
        customers: [],
        notifications: [],
        aiUsageRecords: [],
        integrations: base.integrations.map((i) => ({
          ...i,
          businessId: storeId,
          status: 'disconnected',
          accountName: '',
          webhookVerified: false,
        })),
        aiProviders: base.aiProviders.map((p) => ({
          ...p,
          businessId: storeId,
          hasApiKey: false,
          status: 'not_configured',
        })),
        knowledge: {
          ...base.knowledge,
          businessId: storeId,
          businessName: store?.name || `${profile.fullName || 'My'} Store`,
          description: store?.description || '',
          faqs: [],
        },
        aiSettings: {
          ...base.aiSettings,
          businessId: storeId,
        },
        teamMembers: [
          {
            id: uid,
            businessId: storeId,
            userId: uid,
            displayName: profile.fullName || email,
            email,
            role: 'owner',
            status: 'active',
            createdAt: new Date().toISOString(),
          },
        ],
        auditLogs: [],
        academyProgress: {
          businessId: storeId,
          userId: uid,
          completedTours: [],
          completedLessons: [],
        },
        subscription: {
          businessId: storeId,
          plan: 'free',
          status: 'pending_payment',
          billingEmail: email,
          invoices: [],
        },
      };

      setWorkspace(ws);
      setShowOnboarding(!isSuper && !ws.business.onboardingCompleted);
      if (isSuper) {
        setActiveSection('super_admin');
      }
      setMode('cloud');

      // Sync user & business registry on server for Meta OAuth & AI quota enforcement
      try {
        await Promise.all([
          fetch('/api/sync/user', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              uid,
              email,
              displayName: profile.fullName || email,
              preferredLanguage: language,
            }),
          }),
          fetch('/api/sync/business', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              id: storeId,
              ownerId: uid,
              ownerEmail: email,
              name: ws.business.name,
              category: ws.business.category,
              description: ws.business.description,
              language: ws.business.language,
              currency: ws.business.currency,
            }),
          }),
        ]);
      } catch {
        // Non-blocking sync
      }
    },
    [language]
  );

  useEffect(() => {
    let mounted = true;
    const cleanups: (() => void)[] = [];

    const supabase = isSupabaseConfigured() ? getSupabase() : null;
    if (supabase) {
      void supabase.auth.getSession().then(async ({ data }) => {
        if (!mounted) return;
        if (data.session) {
          try {
            await hydrateSupabaseWorkspace(data.session);
          } catch (err) {
            setAuthError(formatAuthError(err));
          }
        }
        setAuthReady(true);
      });

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (!mounted) return;
        if (event === 'SIGNED_OUT' && !auth.currentUser) {
          setSupabaseUser(null);
          setSupabaseProfile(null);
          setSupabaseStore(null);
          setActivationRequest(null);
          setActiveSessionToken(null);
          setIsPlatformAdmin(false);
          setIsSuperAdmin(false);
          setMode((prev) => (prev === 'cloud' ? 'auth' : prev));
        } else if (session && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED')) {
          try {
            await hydrateSupabaseWorkspace(session);
          } catch (err) {
            setAuthError(formatAuthError(err));
          }
        }
      });
      cleanups.push(() => subscription.unsubscribe());
    }

    const fbDiag = getFirebaseRuntimeDiagnostics();
    if (fbDiag.isConfigured) {
      void testFirestoreConnection();

      const unsubAuth = onAuthStateChanged(auth, async (user) => {
        if (!mounted) return;
        setFirebaseAuthSettled(true);
        setFirebaseUser(user);
        setAuthReady(true);
        if (user) {
          try {
            // Verify token validity on restore to catch expired/revoked sessions cleanly
            await user.getIdTokenResult();
            if (
              !user.emailVerified &&
              user.providerData.some((provider) => provider.providerId === 'password')
            ) {
              setIsPlatformAdmin(false);
              setIsSuperAdmin(false);
              setMode('auth');
              return;
            }
            await hydrateCloudWorkspace(user);
            const [fsAdmin, sessionRes] = await Promise.all([
              checkCurrentUserAdminStatusInFirestore(),
              user.getIdToken().then((token) =>
                fetch('/api/admin/ai/session', {
                  headers: { Authorization: `Bearer ${token}` },
                }).catch(() => null)
              ),
            ]);
            const sessionData = sessionRes ? await sessionRes.json().catch(() => ({})) : {};
            const serverAdminOk = Boolean(sessionRes?.ok && sessionData.isAdmin);
            setIsPlatformAdmin(fsAdmin.isAdmin || serverAdminOk);
            setIsSuperAdmin(fsAdmin.isSuperAdmin || Boolean(sessionData.isSuperAdmin));
          } catch (err) {
            const msg = formatAuthError(err);
            setIsPlatformAdmin(false);
            setIsSuperAdmin(false);
            setAuthError(msg);
            if (
              msg.includes('expired') ||
              msg.includes('انتهت') ||
              String(err).includes('auth/user-token-expired') ||
              String(err).includes('auth/id-token-revoked')
            ) {
              await logoutFirebaseUser().catch(() => {});
              setFirebaseUser(null);
              setMode('auth');
            }
          }
        } else if (!supabaseUser) {
          setIsPlatformAdmin(false);
          setIsSuperAdmin(false);
          setMode((prev) => (prev === 'cloud' ? 'auth' : prev));
        }
      });

      const unsubToken = onIdTokenChanged(auth, async (user) => {
        if (!mounted) return;
        if (!user) return;
        try {
          const token = await user.getIdToken();
          setActiveSessionToken(token);
        } catch (err) {
          setAuthError(formatAuthError(err));
          await logoutFirebaseUser().catch(() => {});
          setFirebaseUser(null);
          setMode('auth');
        }
      });

      cleanups.push(unsubAuth, unsubToken);
    } else if (!supabase) {
      setFirebaseAuthSettled(true);
      setAuthReady(true);
    }

    return () => {
      mounted = false;
      for (const fn of cleanups) fn();
    };
  }, [hydrateCloudWorkspace, hydrateSupabaseWorkspace, formatAuthError]);

  const getIdToken = useCallback(async () => {
    const supabase = isSupabaseConfigured() ? getSupabase() : null;
    if (supabase && supabaseUser) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        return data.session.access_token;
      }
      return activeSessionToken;
    }
    if (firebaseUser) {
      try {
        return await firebaseUser.getIdToken();
      } catch (err) {
        setAuthError(formatAuthError(err));
        await logoutFirebaseUser().catch(() => {});
        setFirebaseUser(null);
        setMode('auth');
        return null;
      }
    }
    return null;
  }, [supabaseUser, activeSessionToken, firebaseUser, formatAuthError]);

  const hasCloudUser = Boolean(supabaseUser || firebaseUser);

  // Restore a saved server-side login session so the account stays signed in.
  useEffect(() => {
    if (!authReady || !firebaseAuthSettled || supabaseUser || firebaseUser) return;
    if (restoreServerSessionAttemptedRef.current) return;
    if (!getFirebaseRuntimeDiagnostics().isConfigured) return;
    restoreServerSessionAttemptedRef.current = true;
    void (async () => {
      try {
        const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          authenticated?: boolean;
          firebaseCustomToken?: string | null;
        };
        if (data.authenticated && data.firebaseCustomToken) {
          await signInWithFirebaseCustomToken(data.firebaseCustomToken);
        }
      } catch {
        // Non-blocking session restore
      }
    })();
  }, [authReady, firebaseAuthSettled, supabaseUser, firebaseUser]);

  // Keep language and theme saved on the server for this account.
  useEffect(() => {
    if (!hasCloudUser) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = await getIdToken();
          if (!token) return;
          await fetch('/api/user/preferences', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            credentials: 'same-origin',
            body: JSON.stringify({ language, theme }),
          });
        } catch {
          // Non-blocking preference sync
        }
      })();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [language, theme, hasCloudUser, getIdToken]);

  const syncStoreContextNow = useCallback(async (workspaceOverride?: WorkspaceState): Promise<boolean> => {
    if (mode !== 'cloud' || !hasCloudUser || !workspace?.business?.id) return false;
    const ws = workspaceOverride || workspace;
    try {
      const token = await getIdToken();
      if (!token) return false;
      const activeUid = supabaseUser?.id || firebaseUser?.uid || ws.business.ownerId;
      const activeEmail = supabaseUser?.email || firebaseUser?.email || '';
      const bizRes = await fetch('/api/sync/business', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: ws.business.id,
          ownerId: activeUid,
          ownerEmail: activeEmail,
          name: ws.business.name,
          category: ws.business.category,
          description: ws.business.description,
          language: ws.business.language,
          currency: ws.business.currency,
        }),
      });
      if (!bizRes.ok) return false;
      const ctxRes = await fetch('/api/sync/store-context', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          businessId: ws.business.id,
          businessName: ws.business.name,
          language: ws.business.language,
          products: ws.products,
          knowledge: ws.knowledge,
          aiSettings: ws.aiSettings,
          deliveryAreas: ws.business.deliveryAreas,
        }),
      });
      if (!ctxRes.ok) return false;
      // Persist the merchant-editable profile and AI knowledge base to Firestore
      // so a refresh or new device restores the same data.
      if (supabaseUser && supabaseStore) {
        const saved = await updateStoreInSupabase(supabaseStore.id, {
          name: ws.business.name,
          category: ws.business.category,
          description: ws.business.description,
          language: ws.business.language,
          currency: ws.business.currency,
          onboardingCompleted: ws.business.onboardingCompleted,
          onboardingStep: ws.business.onboardingStep,
          offersDelivery: ws.business.offersDelivery !== false,
        });
        if (!saved.ok) return false;
      }
      if (firebaseUser) {
        await Promise.all([
          updateBusinessInFirestore(
            ws.business.id,
            buildBusinessProfilePatch(ws.business)
          ),
          saveBusinessKnowledgeAndAiSettingsToFirestore(
            ws.business.id,
            ws.knowledge,
            ws.aiSettings
          ),
        ]);
      }
      return true;
    } catch {
      return false;
    }
  }, [
    mode,
    hasCloudUser,
    getIdToken,
    supabaseUser,
    firebaseUser,
    workspace?.business,
    workspace?.products,
    workspace?.knowledge,
    workspace?.aiSettings,
  ]);

  const refreshMessengerLiveState = useCallback(async () => {
    if (mode !== 'cloud' || !hasCloudUser || !workspace?.business?.id) return;
    try {
      const token = await getIdToken();
      if (!token) return;
      const bizId = encodeURIComponent(workspace.business.id);
      const [statusRes, convRes, supabaseOrders, firestoreOrders] = await Promise.all([
        fetch(`/api/integrations/channels/${bizId}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/integrations/messenger/conversations?businessId=${bizId}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        loadOrdersFromSupabase(workspace.business.id).catch(() => []),
        loadBusinessOrdersFromFirestore(workspace.business.id).catch(() => []),
      ]);
      const ordersById = new Map<string, Order>();
      for (const o of [...supabaseOrders, ...firestoreOrders]) {
        const existing = ordersById.get(o.id);
        if (!existing || new Date(o.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
          ordersById.set(o.id, o);
        }
      }
      const loadedOrders = Array.from(ordersById.values());

      const statusData = statusRes.ok
        ? ((await statusRes.json().catch(() => null)) as {
            ok?: boolean;
            channels?: Array<{
              status: 'connected' | 'disconnected' | 'error';
              channel: ChannelIntegration['channel'];
              accountName: string;
              pageOrPhoneId: string;
              webhookVerified: boolean;
              tokenStatus?: 'valid' | 'expired' | 'permission_error' | 'error';
              aiAutoReplyEnabled: boolean;
              lastCheckedAt?: string;
              lastError?: string;
              connectedAt?: string;
            }>;
          } | null)
        : null;

      const convData = convRes.ok
        ? ((await convRes.json().catch(() => null)) as {
            ok?: boolean;
            customers?: WorkspaceState['customers'];
            conversations?: WorkspaceState['conversations'];
          } | null)
        : null;

      const serverChannels = statusData?.ok && Array.isArray(statusData.channels) ? statusData.channels : [];
      const updatedIntegrations: ChannelIntegration[] = serverChannels.map((s) => ({
        businessId: workspace.business.id,
        channel: s.channel,
        status: s.status,
        accountName: s.accountName || '',
        pageOrPhoneId: s.pageOrPhoneId,
        webhookVerified: Boolean(s.webhookVerified),
        tokenStatus: s.tokenStatus,
        aiAutoReplyEnabled: s.aiAutoReplyEnabled,
        lastCheckedAt: s.lastCheckedAt,
        lastError: s.lastError,
        connectedAt: s.connectedAt,
        updatedAt: new Date().toISOString(),
      }));
      const syncedCustomers = convData?.ok && Array.isArray(convData.customers) ? convData.customers : [];
      const syncedConversations =
        convData?.ok && Array.isArray(convData.conversations) ? convData.conversations : [];

      // Persist server-maintained AI order drafts into the store's Supabase orders
      // list automatically, so the merchant sees them without pressing any button.
      const draftOrders: Order[] = [];
      if (isSupabaseConfigured() && syncedConversations.length > 0) {
        const draftConvs = syncedConversations.filter((c) => Boolean(c.orderDraft));
        const synced = await Promise.all(
          draftConvs.map(async (conv, index) => {
            const draft = conv.orderDraft!;
            const id = `ord_conv_${conv.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
            const existing = loadedOrders.find((o) => o.id === id);
            const draftStatuses = ['new', 'collecting_info', 'awaiting_confirmation', 'ready_for_approval'];
            // Never overwrite a merchant decision (approved/rejected/delivered...).
            if (existing && !draftStatuses.includes(existing.status)) return existing;
            const draftSig = `${draft.updatedAt}:${draft.productId}:${draft.quantity}:${draft.total}:${draft.readyForApproval}:${draft.missingFields.join(',')}:${draft.phone || ''}:${draft.wilaya || ''}`;
            if (existing && syncedDraftOrdersRef.current[id] === draftSig) return existing;
            syncedDraftOrdersRef.current[id] = draftSig;
            const nowIso = new Date().toISOString();
            const missingNote =
              draft.missingFields.length > 0
                ? `Missing info to confirm: ${draft.missingFields.join(', ')}`
                : 'Extracted from conversation — ready for owner review & approval.';
            const order: Order = {
              id,
              businessId: workspace.business.id,
              orderCode: existing?.orderCode || `OP-${1044 + loadedOrders.length + index}`,
              customerId: conv.customerId,
              customerName: draft.customerName || conv.customerName || '',
              phone: draft.phone || conv.customerPhone || '',
              address: draft.address || '',
              wilaya: draft.wilaya || '',
              channel: conv.channel,
              items: [
                {
                  productId: draft.productId,
                  productName: draft.productName,
                  sku: draft.sku,
                  ...(draft.variant ? { variant: draft.variant } : {}),
                  quantity: draft.quantity,
                  unitPrice: draft.unitPrice,
                },
              ],
              subtotal: draft.subtotal,
              deliveryFee: draft.deliveryFee,
              total: draft.total,
              status: draft.readyForApproval ? 'ready_for_approval' : 'new',
              conversationId: conv.id,
              aiExtracted: true,
              aiConfidenceNote: missingNote,
              createdAt: existing?.createdAt || nowIso,
              updatedAt: nowIso,
            };
            const res = await upsertOrderInSupabase(workspace.business.id, order).catch(() => ({
              ok: false as const,
            }));
            return res && 'ok' in res && res.ok && res.order
              ? { ...order, ...res.order, id }
              : order;
          })
        );
        for (const o of synced) if (o) draftOrders.push(o);
      }
      const mergedOrders = [
        ...draftOrders,
        ...loadedOrders.filter((o) => !draftOrders.some((d) => d.id === o.id)),
      ];

      setWorkspace((prev) => {
        if (prev.business.id !== workspace.business.id) return prev;
        const byChannel = new Map(updatedIntegrations.map((i) => [i.channel, i]));
        const nextIntegrations = prev.integrations.map((intg) => {
          const s = byChannel.get(intg.channel);
          return s
            ? {
                ...intg,
                status: s.status,
                accountName: s.accountName,
                pageOrPhoneId: s.pageOrPhoneId,
                webhookVerified: s.webhookVerified,
                tokenStatus: s.tokenStatus,
                aiAutoReplyEnabled: s.aiAutoReplyEnabled,
                lastCheckedAt: s.lastCheckedAt,
                lastError: s.lastError,
                connectedAt: s.connectedAt,
              }
            : intg;
        });

        let nextConversations = prev.conversations;
        if (convData?.ok && Array.isArray(convData.conversations)) {
          const liveMsgIds = new Set(convData.conversations.map((c) => c.id));
          const preservedOtherAndHistory = prev.conversations.filter((c) => !liveMsgIds.has(c.id));
          nextConversations = [...convData.conversations, ...preservedOtherAndHistory].sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
        }

        let nextCustomers = prev.customers;
        if (convData?.ok && Array.isArray(convData.customers)) {
          const liveCustIds = new Set(convData.customers.map((c) => c.id));
          const preservedCusts = prev.customers.filter((c) => !liveCustIds.has(c.id));
          nextCustomers = [...convData.customers, ...preservedCusts];
        }

        // Merge server-created AI order drafts (Messenger) into the Orders list
        // while keeping any local-only order that is not saved on the server yet.
        const serverOrderIds = new Set(mergedOrders.map((o) => o.id));
        const nextOrders = [
          ...mergedOrders,
          ...prev.orders.filter((o) => !serverOrderIds.has(o.id)),
        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        return {
          ...prev,
          integrations: nextIntegrations,
          conversations: nextConversations,
          customers: nextCustomers,
          orders: nextOrders,
        };
      });

      const syncSig = JSON.stringify({
        b: workspace.business.id,
        i: updatedIntegrations.map((i) => `${i.channel}:${i.status}:${i.accountName}:${i.pageOrPhoneId}:${i.webhookVerified}:${i.lastError || ''}`),
        c: syncedCustomers.length,
        m: syncedConversations.map((c) => `${c.id}:${c.messages.length}:${c.updatedAt}:${c.aiPaused}:${c.unreadCount}:${c.status}`),
      });
      const hasContentToSync =
        updatedIntegrations.some((i) => i.status !== 'disconnected') ||
        syncedCustomers.length > 0 ||
        syncedConversations.length > 0 ||
        (lastMessengerFirestoreSyncRef.current !== '' && lastMessengerFirestoreSyncRef.current !== syncSig);

      if (hasContentToSync && syncSig !== lastMessengerFirestoreSyncRef.current) {
        lastMessengerFirestoreSyncRef.current = syncSig;
        void syncMessengerStateToFirestore(workspace.business.id, {
          integrations: updatedIntegrations,
          customers: syncedCustomers,
          conversations: syncedConversations,
        }).catch(() => {});
      }
    } catch {
      // Ignore transient background poll errors
    }
  }, [mode, hasCloudUser, getIdToken, workspace?.business?.id]);

  // Keep store catalog, knowledge & AI settings synced for webhook-triggered AI replies.
  // Expose the result so Settings can show a clear saved / failed state.
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  useEffect(() => {
    if (mode !== 'cloud' || !hasCloudUser || !workspace?.business?.id) return;
    setAutoSaveStatus('saving');
    const timer = window.setTimeout(async () => {
      const ok = await syncStoreContextNow();
      setAutoSaveStatus(ok ? 'saved' : 'error');
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    mode,
    hasCloudUser,
    workspace?.business,
    workspace?.products,
    workspace?.knowledge,
    workspace?.aiSettings,
    syncStoreContextNow,
  ]);

  // Load and poll live Facebook Messenger state & incoming conversations
  useEffect(() => {
    if (mode !== 'cloud' || !hasCloudUser || !workspace?.business?.id) return;
    void refreshMessengerLiveState();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshMessengerLiveState();
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [mode, hasCloudUser, workspace?.business?.id, refreshMessengerLiveState]);

  // Check subscription status and server notifications when signed in
  useEffect(() => {
    if (
      mode !== 'cloud' ||
      !hasCloudUser ||
      !workspace?.business?.id ||
      workspace.business.id === 'pending_store'
    ) {
      return;
    }
    void (async () => {
      let nextSuspended = false;
      let nextExpired = false;
      const incomingNotifs: WorkspaceState['notifications'] = [];

      if (firebaseUser && !supabaseUser) {
        try {
          const subState = await loadBusinessSubscriptionFromFirestore(workspace.business.id, {
            ownerId: firebaseUser.uid,
            businessName: workspace.business.name,
            ownerEmail: firebaseUser.email || '',
          });
          nextSuspended = subState.isSuspended;
          nextExpired = subState.isExpired;
        } catch {
          // Fall back to backend endpoint below
        }
      }

      try {
        const token = await getIdToken();
        if (token) {
          const res = await fetch(
            `/api/subscriptions/${encodeURIComponent(workspace.business.id)}`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          if (res.ok) {
            const data = await res.json();
            nextSuspended = nextSuspended || Boolean(data.isSuspended);
            if (data?.subscription?.planId === ADMIN_BYPASS_PLAN_ID) {
              // Admin-owned stores never pay: never show the expired banner.
              nextExpired = false;
            } else {
              nextExpired = nextExpired || Boolean(data.isExpired);
            }
            if (Array.isArray(data.notifications)) {
              for (const n of data.notifications) {
                if (n && n.id && n.title) {
                  incomingNotifs.push({
                    id: String(n.id),
                    businessId: workspace.business.id,
                    title: String(n.title),
                    body: String(n.body || ''),
                    category: (n.category as WorkspaceState['notifications'][number]['category']) || 'subscription',
                    read: Boolean(n.read),
                    createdAt: String(n.createdAt || new Date().toISOString()),
                    targetSection: n.targetSection as WorkspaceState['notifications'][number]['targetSection'],
                    targetId: typeof n.targetId === 'string' ? n.targetId : undefined,
                    dedupeKey: typeof n.dedupeKey === 'string' ? n.dedupeKey : undefined,
                  });
                }
              }
            }
          }
        }
      } catch {
        // ignore network errors
      }

      setBusinessSuspended(nextSuspended);
      setSubExpired(nextExpired);
      if (incomingNotifs.length > 0) {
        setWorkspace((prev) => {
          if (prev.business.id !== workspace.business.id) return prev;
          const serverById = new Map(incomingNotifs.map((n) => [n.id, n]));
          // Keep local read state in sync with the server so read notifications
          // stay read after refresh or on another device.
          let readChanged = false;
          const merged = prev.notifications.map((n) => {
            const server = serverById.get(n.id);
            if (server && server.read && !n.read) {
              readChanged = true;
              return { ...n, read: true };
            }
            return n;
          });
          const existingIds = new Set(merged.map((n) => n.id));
          const fresh = incomingNotifs.filter((n) => !existingIds.has(n.id));
          if (fresh.length === 0 && !readChanged) return prev;
          return {
            ...prev,
            notifications: [...fresh, ...merged],
          };
        });
      }
    })();
  }, [
    mode,
    hasCloudUser,
    firebaseUser,
    supabaseUser,
    getIdToken,
    language,
    workspace?.business?.id,
    workspace?.business?.name,
    activeSection,
  ]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const user = await signInWithGooglePopup();
      await hydrateCloudWorkspace(user);
      showToast(
        language === 'ar' ? 'تم تسجيل الدخول بنجاح.' : 'Signed in successfully.',
        'success'
      );
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSupabaseGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await signInWithGoogleViaSupabase();
      if (res.error) {
        setAuthError(res.error);
      }
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    restoreServerSessionAttemptedRef.current = true;
    void fetch('/api/auth/session', { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
    if (supabaseUser) {
      await logoutUser();
    }
    if (firebaseUser || auth.currentUser) {
      await logoutFirebaseUser();
    }
    setSupabaseUser(null);
    setSupabaseProfile(null);
    setSupabaseStore(null);
    setActivationRequest(null);
    setActiveSessionToken(null);
    setIsPlatformAdmin(false);
    setIsSuperAdmin(false);
    setMode('auth');
    setShowOnboarding(false);
    setActiveSection('overview');
  };

  const updateWorkspace = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      setWorkspace((prev) => updater(prev));
    },
    []
  );

  const openNotification = useCallback((n: NotificationItem) => {
    const id = n.targetId || undefined;
    const fallbackSection: NavSectionId =
      n.category === 'order_draft'
        ? 'order_drafts'
        : n.category === 'customer' || n.category === 'message'
        ? 'inbox'
        : n.category === 'low_stock'
        ? 'products'
        : n.category === 'ai_quota'
        ? 'ai_employee'
        : n.category === 'integration'
        ? 'integrations'
        : 'notifications';
    const target = n.targetSection || fallbackSection;
    if (target === 'inbox' && id) setFocusConversationId(id);
    if ((target === 'order_drafts' || target === 'orders') && id) setFocusOrderId(id);
    if (target === 'products' && id) {
      setProductFocus({ id, nonce: Date.now() });
    }
    if (target === 'ai_employee' && (n.category === 'ai_quota' || id === 'ai_quota')) {
      setQuotaFocusNonce(Date.now());
    }
    setActiveSection(target);
    setShowOnboarding(false);
    setWorkspace((prev) => ({
      ...prev,
      notifications: prev.notifications.map((item) =>
        item.id === n.id ? { ...item, read: true } : item
      ),
    }));
    if (n.id.startsWith('notif_')) {
      void (async () => {
        try {
          const headers = await getFirebaseAuthHeaders();
          if (!headers.Authorization) return;
          await fetch('/api/notifications/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ businessId: workspace.business.id, id: n.id }),
          });
        } catch {
          // Read state will resync on the next poll.
        }
      })();
    }
  }, [workspace.business.id]);

  useEffect(() => {
    if (!productFocus) return;
    const timer = window.setTimeout(() => setProductFocus(null), 10000);
    return () => window.clearTimeout(timer);
  }, [productFocus]);

  useEffect(() => {
    if (quotaFocusNonce === null) return;
    const timer = window.setTimeout(() => setQuotaFocusNonce(null), 10000);
    return () => window.clearTimeout(timer);
  }, [quotaFocusNonce]);

  useEffect(() => {
    const onPrefs = (event: Event) => {
      const detail = (event as CustomEvent<NotificationPrefs>).detail;
      setNotifPrefs(detail || loadNotificationPrefs());
    };
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<NotificationItem>).detail;
      if (detail) openNotification(detail);
    };
    window.addEventListener(NOTIF_PREFS_EVENT, onPrefs);
    window.addEventListener('orderpilot:open-notification', onOpen);
    return () => {
      window.removeEventListener(NOTIF_PREFS_EVENT, onPrefs);
      window.removeEventListener('orderpilot:open-notification', onOpen);
    };
  }, [openNotification]);

  // Sound + browser push for newly arrived unread notifications (deduplicated by id).
  useEffect(() => {
    const unread = workspace.notifications.filter((n) => !n.read);
    if (seenNotificationIdsRef.current === null) {
      seenNotificationIdsRef.current = new Set(unread.map((n) => n.id));
      return;
    }
    const fresh = unread.filter((n) => !seenNotificationIdsRef.current!.has(n.id));
    if (fresh.length === 0) return;
    for (const n of fresh) seenNotificationIdsRef.current!.add(n.id);
    if (notifPrefs.sound && typeof window !== 'undefined') {
      try {
        const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          const ctx = new AudioCtor();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, ctx.currentTime);
          osc.frequency.setValueAtTime(1175, ctx.currentTime + 0.12);
          gain.gain.setValueAtTime(0.15, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.36);
          window.setTimeout(() => void ctx.close().catch(() => {}), 600);
        }
      } catch {
        // Audio is optional and can be blocked by browser autoplay rules.
      }
    }
    if (
      notifPrefs.browserPush &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      for (const n of fresh.slice(0, 3)) {
        try {
          const push = new Notification(n.title, { body: n.body, tag: n.id });
          push.onclick = () => {
            window.focus();
            window.dispatchEvent(new CustomEvent('orderpilot:open-notification', { detail: n }));
            push.close();
          };
        } catch {
          // Browser push may be unavailable (for example iOS Safari).
        }
      }
    }
  }, [workspace.notifications, notifPrefs]);

  // Poll server notifications while the page is visible so new drafts/failures appear live.
  useEffect(() => {
    if (mode !== 'cloud' || !hasCloudUser || !workspace?.business?.id || workspace.business.id === 'pending_store') return;
    const poll = async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetch(`/api/subscriptions/${encodeURIComponent(workspace.business.id)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!Array.isArray(data.notifications)) return;
        const incoming: NotificationItem[] = data.notifications
          .filter((n: { id?: string; title?: string }) => n && n.id && n.title)
          .map((n: Record<string, unknown>) => ({
            id: String(n.id),
            businessId: workspace.business.id,
            title: String(n.title),
            body: String(n.body || ''),
            category: (n.category as NotificationItem['category']) || 'subscription',
            read: Boolean(n.read),
            createdAt: String(n.createdAt || new Date().toISOString()),
            targetSection: n.targetSection as NotificationItem['targetSection'],
            targetId: typeof n.targetId === 'string' ? n.targetId : undefined,
            dedupeKey: typeof n.dedupeKey === 'string' ? n.dedupeKey : undefined,
          }));
        setWorkspace((prev) => {
          if (prev.business.id !== workspace.business.id) return prev;
          const byId = new Map(prev.notifications.map((n) => [n.id, n]));
          let changed = false;
          for (const n of incoming) {
            const existing = byId.get(n.id);
            if (!existing) {
              byId.set(n.id, n);
              changed = true;
            } else if (existing.read !== n.read) {
              byId.set(n.id, { ...existing, read: n.read });
              changed = true;
            }
          }
          if (!changed) return prev;
          return {
            ...prev,
            notifications: Array.from(byId.values()).sort(
              (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
            ),
          };
        });
      } catch {
        // Retry on next interval.
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void poll();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [mode, hasCloudUser, workspace?.business?.id, getIdToken]);

  const uiMode: UiMode = workspace.business.uiMode || 'simple';

  const simpleModeSections: NavSectionId[] = [
    'overview',
    'setup_assistant',
    'inbox',
    'orders',
    'order_drafts',
    'products',
    'ai_employee',
    'integrations',
    'subscriptions',
    'support',
    'settings',
  ];

  const allNavItems: {
    id: NavSectionId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = useMemo(() => {
    const unreadNotifs = workspace.notifications.filter((n) => !n.read).length;
    const unreadInbox = workspace.conversations.reduce((s, c) => s + c.unreadCount, 0);
    const pendingOrders = workspace.orders.filter(
      (o) => o.status === 'ready_for_approval' || o.status === 'new'
    ).length;
    const pendingDrafts = workspace.orders.filter(
      (o) =>
        o.status === 'ready_for_approval' ||
        o.status === 'new' ||
        o.status === 'collecting_info' ||
        o.status === 'awaiting_confirmation'
    ).length;

    const items: {
      id: NavSectionId;
      label: string;
      icon: React.ReactNode;
      badge?: number;
    }[] = [
      { id: 'overview', label: t.nav.overview, icon: <LayoutDashboard className="w-[18px] h-[18px]" /> },
      { id: 'setup_assistant', label: t.nav.setup_assistant, icon: <Wand2 className="w-[18px] h-[18px]" /> },
      { id: 'inbox', label: t.nav.inbox, icon: <Inbox className="w-[18px] h-[18px]" />, badge: unreadInbox },
      { id: 'orders', label: t.nav.orders, icon: <ShoppingBag className="w-[18px] h-[18px]" />, badge: pendingOrders },
      { id: 'order_drafts', label: t.nav.order_drafts, icon: <ClipboardList className="w-[18px] h-[18px]" />, badge: pendingDrafts },
      { id: 'products', label: t.nav.products, icon: <Package className="w-[18px] h-[18px]" /> },
      { id: 'ai_employee', label: t.nav.ai_employee, icon: <Bot className="w-[18px] h-[18px]" /> },
      { id: 'customers', label: t.nav.customers, icon: <Users className="w-[18px] h-[18px]" /> },
      { id: 'automations', label: t.nav.automations, icon: <Workflow className="w-[18px] h-[18px]" /> },
      { id: 'analytics', label: t.nav.analytics, icon: <BarChart3 className="w-[18px] h-[18px]" /> },
      { id: 'integrations', label: t.nav.integrations, icon: <Link2 className="w-[18px] h-[18px]" /> },
      { id: 'subscriptions', label: t.nav.subscriptions, icon: <Sparkles className="w-[18px] h-[18px]" /> },
      { id: 'academy', label: t.nav.academy, icon: <BookOpen className="w-[18px] h-[18px]" /> },
      { id: 'support', label: t.nav.support, icon: <LifeBuoy className="w-[18px] h-[18px]" /> },
      { id: 'notifications', label: t.nav.notifications, icon: <Bell className="w-[18px] h-[18px]" />, badge: unreadNotifs },
      { id: 'settings', label: t.nav.settings, icon: <Settings className="w-[18px] h-[18px]" /> },
    ];
    if (isPlatformAdmin) {
      items.push({
        id: 'super_admin',
        label: t.nav.super_admin,
        icon: <ShieldCheck className="w-[18px] h-[18px] text-[#214FD8]" />,
      });
      items.push({
        id: 'admin_ai_control',
        label: t.nav.admin_ai_control,
        icon: <Cpu className="w-[18px] h-[18px] text-[#214FD8]" />,
      });
    }
    return items;
  }, [t.nav, workspace.conversations, workspace.notifications, workspace.orders, isPlatformAdmin, mode]);

  const navItems = useMemo(() => {
    if (uiMode === 'simple') {
      return allNavItems.filter(
        (item) =>
          simpleModeSections.includes(item.id) ||
          (item.id === 'super_admin' && isPlatformAdmin) ||
          (item.id === 'admin_ai_control' && isPlatformAdmin)
      );
    }
    return allNavItems;
  }, [allNavItems, uiMode, isPlatformAdmin, mode]);

  const handleToggleUiMode = () => {
    const next: UiMode = uiMode === 'simple' ? 'advanced' : 'simple';
    updateWorkspace((prev) => ({
      ...prev,
      business: { ...prev.business, uiMode: next },
    }));
    showToast(
      next === 'simple'
        ? language === 'ar'
          ? 'تم التبديل إلى الوضع البسيط للمبتدئين.'
          : 'Switched to Simple Beginner Mode.'
        : language === 'ar'
        ? 'تم إظهار جميع الأدوات المتقدمة.'
        : 'Switched to Advanced Mode (all sections visible).',
      'info'
    );
  };

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    const items: { label: string; sub: string; section: NavSectionId }[] = [];
    for (const o of workspace.orders) {
      if (o.orderCode.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q)) {
        items.push({ label: `${o.orderCode} — ${o.customerName}`, sub: t.nav.orders, section: 'orders' });
      }
    }
    for (const p of workspace.products) {
      if (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) {
        items.push({ label: `${p.name} (${p.sku})`, sub: t.nav.products, section: 'products' });
      }
    }
    for (const c of workspace.conversations) {
      if (c.customerName.toLowerCase().includes(q) || c.lastMessage.toLowerCase().includes(q)) {
        items.push({ label: c.customerName, sub: t.nav.inbox, section: 'inbox' });
      }
    }
    for (const cust of workspace.customers) {
      if (cust.fullName.toLowerCase().includes(q) || cust.phone.includes(q)) {
        items.push({ label: `${cust.fullName} · ${cust.phone}`, sub: t.nav.customers, section: 'customers' });
      }
    }
    return items.slice(0, 8);
  }, [globalSearch, workspace, t.nav]);

  if (!authReady && mode === 'auth') {
    return (
      <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] flex items-center justify-center">
        <div className="text-sm font-medium text-[#667085] dark:text-[#A8B3C7]">
          {t.common.loading}
        </div>
      </div>
    );
  }

  if (
    mode === 'auth' &&
    firebaseUser &&
    !firebaseUser.emailVerified &&
    firebaseUser.providerData.some((provider) => provider.providerId === 'password')
  ) {
    return (
      <EmailVerificationGate
        language={language}
        email={firebaseUser.email || ''}
        onLogout={handleLogout}
        onVerified={async () => {
          const current = auth.currentUser;
          if (current) {
            setAuthError(null);
            await hydrateCloudWorkspace(current);
          }
        }}
      />
    );
  }

  if (mode === 'auth') {
    return (
      <AuthScreen
        language={language}
        theme={theme}
        onChangeLanguage={setLanguage}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        onGoogleSignIn={handleGoogleSignIn}
        onSupabaseGoogleSignIn={handleSupabaseGoogleSignIn}
        onAuthSuccess={async () => {
          if (auth.currentUser) {
            if (
              !auth.currentUser.emailVerified &&
              auth.currentUser.providerData.some((provider) => provider.providerId === 'password')
            ) {
              return;
            }
            await hydrateCloudWorkspace(auth.currentUser);
            return;
          }
          const supabase = getSupabase();
          if (supabase) {
            const { data } = await supabase.auth.getSession();
            if (data.session) {
              await hydrateSupabaseWorkspace(data.session);
            }
          }
        }}
        authError={authError}
        authLoading={authLoading}
      />
    );
  }

  // Enforce Manual Account Activation Gate for Supabase store owners/staff (Super Admin bypasses)
  if (
    mode === 'cloud' &&
    supabaseUser &&
    supabaseProfile &&
    supabaseProfile.role !== 'SUPER_ADMIN' &&
    !isSuperAdmin &&
    activationRequest?.status !== 'APPROVED'
  ) {
    return (
      <ActivationStatusScreen
        user={supabaseProfile}
        store={supabaseStore}
        activationRequest={activationRequest}
        language={language}
        theme={theme}
        onRefresh={async () => {
          if (supabaseStore) {
            const latest = await fetchStoreActivationStatus(supabaseStore.id);
            setActivationRequest(latest);
          }
        }}
        onLogout={handleLogout}
        onProceedToDashboard={() => {
          if (supabaseStore) {
            setActivationRequest((prev) =>
              prev ? { ...prev, status: 'APPROVED' } : prev
            );
          }
        }}
      />
    );
  }

  const unreadNotifications = workspace.notifications.filter((n) => !n.read).length;

  const renderSidebarLinks = (collapsed: boolean) => (
    <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1" aria-label="Primary Navigation">
      {navItems.map((item) => {
        const active = activeSection === item.id && !showOnboarding;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setActiveSection(item.id);
              setShowOnboarding(false);
              setMobileDrawerOpen(false);
            }}
            className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
              active
                ? 'bg-[#214FD8] text-white'
                : 'text-[#A8B3C7] hover:bg-white/5 hover:text-white'
            }`}
            title={collapsed ? item.label : undefined}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="shrink-0">{item.icon}</span>
              {!collapsed && <span className="truncate">{item.label}</span>}
            </div>
            {!collapsed && item.badge !== undefined && item.badge > 0 && (
              <span
                className={`font-mono-num text-[11px] font-bold px-1.5 py-0.5 rounded-md ${
                  active ? 'bg-white/20 text-white' : 'bg-[#214FD8]/20 text-[#214FD8]'
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="op-app-shell min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] text-[#121A2D] dark:text-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-[#121A2D] text-white border-e border-[#1E293B] transition-all duration-200 ${
          sidebarCollapsed ? 'w-[76px]' : 'w-[250px]'
        }`}
      >
        <div className="h-[68px] px-4 flex items-center justify-between border-b border-white/10">
          {sidebarCollapsed ? (
            <OrderPilotLogo variant="icon" tone="dark" />
          ) : (
            <OrderPilotLogo variant="sidebar" tone="dark" />
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label="Toggle Sidebar"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#A8B3C7] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {renderSidebarLinks(sidebarCollapsed)}

        <div className="p-3 border-t border-white/10 space-y-1.5">
          <button
            type="button"
            onClick={handleToggleUiMode}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 hover:text-white cursor-pointer"
            title={uiMode === 'simple' ? 'Switch to Advanced Mode' : 'Switch to Simple Mode'}
          >
            <Sliders className="w-4 h-4 shrink-0 text-[#214FD8]" />
            {!sidebarCollapsed && (
              <span className="truncate">
                {uiMode === 'simple'
                  ? language === 'ar'
                    ? 'الوضع المتقدم'
                    : 'Advanced Mode'
                  : language === 'ar'
                  ? 'الوضع البسيط'
                  : 'Simple Mode'}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowOnboarding(true);
              setMobileDrawerOpen(false);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <Sparkles className="w-4 h-4 shrink-0 text-[#214FD8]" />
            {!sidebarCollapsed && <span className="truncate">{t.topbar.onboarding}</span>}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>{t.topbar.logout}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 min-h-[100dvh] bg-[#121A2D]/60"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[260px] max-w-[85vw] bg-[#121A2D] text-white flex flex-col h-full">
            <div className="h-[68px] px-4 flex items-center justify-between border-b border-white/10">
              <OrderPilotLogo variant="sidebar" tone="dark" />
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close Menu"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#A8B3C7] hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarLinks(false)}
            <div className="p-3 border-t border-white/10 space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  handleToggleUiMode();
                  setMobileDrawerOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 cursor-pointer"
              >
                <Sliders className="w-4 h-4 text-[#214FD8]" />
                <span>
                  {uiMode === 'simple'
                    ? language === 'ar'
                      ? 'التبديل للوضع المتقدم'
                      : 'Switch to Advanced Mode'
                    : language === 'ar'
                    ? 'التبديل للوضع البسيط'
                    : 'Switch to Simple Mode'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setHelpCenterOpen(true);
                  setMobileDrawerOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 cursor-pointer"
              >
                <LifeBuoy className="w-4 h-4 text-[#16A36A]" />
                <span>{language === 'ar' ? 'مركز المساعدة' : 'Help Center'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowOnboarding(true);
                  setMobileDrawerOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#214FD8]" />
                <span>{t.topbar.onboarding}</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#A8B3C7] hover:bg-white/5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t.topbar.logout}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (68px) */}
        <header className="h-[64px] sm:h-[68px] bg-white dark:bg-[#111C2E] border-b border-[#E5E7EB] dark:border-[#263247] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open Navigation Menu"
              className="lg:hidden w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#121A2D] dark:text-[#F8FAFC] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="lg:hidden truncate text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC] sm:hidden">
              {navItems.find((n) => n.id === activeSection)?.label || 'OrderPilot AI'}
            </div>

            <div className="relative flex-1 max-w-md hidden sm:block">
              <Search className="w-4 h-4 text-[#98A2B3] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setGlobalSearch('');
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder={t.topbar.searchPlaceholder}
                aria-label={t.common.search}
                aria-expanded={searchResults.length > 0}
                className="w-full h-10 ps-10 pe-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
              />
              {globalSearch.trim() !== '' && searchResults.length === 0 && (
                <div className="absolute top-full mt-1.5 start-0 end-0 bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-xl shadow-lg px-3.5 py-3 text-xs text-[#667085] dark:text-[#A8B3C7] z-50">
                  {language === 'ar'
                    ? 'لا توجد نتائج مطابقة. جرّب اسماً آخر.'
                    : language === 'fr'
                    ? 'Aucun résultat. Essayez un autre mot.'
                    : 'No matching results. Try another word.'}
                </div>
              )}
              {searchResults.length > 0 && (
                <div className="absolute top-full mt-1.5 start-0 end-0 bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] rounded-xl shadow-xl overflow-y-auto max-h-[min(60vh,420px)] z-50">
                  {searchResults.map((res, idx) => (
                    <button
                      key={`${res.section}_${idx}`}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setActiveSection(res.section);
                        setShowOnboarding(false);
                        setGlobalSearch('');
                      }}
                      className="w-full px-3.5 py-2.5 text-start hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] flex items-center justify-between gap-2 text-xs border-b last:border-b-0 border-[#E5E7EB] dark:border-[#263247] cursor-pointer"
                    >
                      <span className="font-medium text-[#121A2D] dark:text-[#F8FAFC] truncate">
                        {res.label}
                      </span>
                      <span className="text-[#667085] dark:text-[#A8B3C7] shrink-0">
                        {res.sub}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen((v) => !v)}
              aria-label={t.common.search}
              className={`sm:hidden w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                mobileSearchOpen
                  ? 'border-[#214FD8] bg-[#EEF3FF] text-[#214FD8] dark:bg-[#214FD8]/15'
                  : 'border-[#E5E7EB] dark:border-[#263247] text-[#121A2D] dark:text-[#F8FAFC]'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            <div className="hidden md:flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                icon={<HelpCircle className="w-4 h-4" />}
                onClick={() => setActiveTour(activeSection)}
              >
                {t.topbar.helpTour}
              </Button>
            </div>

            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => {
                  setActiveSection('super_admin');
                  setShowOnboarding(false);
                }}
                className="h-9 sm:h-10 px-3 rounded-xl bg-gradient-to-r from-[#121A2D] to-[#214FD8] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs hover:opacity-95 cursor-pointer shrink-0"
                title="Open Super Admin Control Panel"
              >
                <ShieldCheck className="w-4 h-4 text-white" />
                <span className="hidden sm:inline">Super Admin</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setHelpCenterOpen(true)}
              aria-label={language === 'ar' ? 'مركز المساعدة' : 'Help Center'}
              title={language === 'ar' ? 'مركز المساعدة' : 'Help Center'}
              className="hidden sm:flex w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] items-center justify-center text-[#214FD8] hover:bg-[#EEF3FF] dark:hover:bg-[#18243A] cursor-pointer"
            >
              <LifeBuoy className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSection('notifications');
                setShowOnboarding(false);
              }}
              aria-label={t.topbar.notifications}
              className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute -top-1 -end-1 w-4 h-4 rounded-full bg-[#214FD8] text-white text-[10px] font-bold flex items-center justify-center font-mono-num">
                  {unreadNotifications}
                </span>
              )}
            </button>

            <div className="flex items-center gap-0.5 bg-[#F1F5F9] dark:bg-[#0B1220] p-0.5 sm:p-1 rounded-xl border border-[#E5E7EB] dark:border-[#263247]">
              <Globe className="w-3.5 h-3.5 text-[#667085] mx-1 hidden sm:block" />
              {(['ar', 'fr', 'en'] as Language[]).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => setLanguage(lng)}
                  className={`px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                    language === lng
                      ? 'bg-white dark:bg-[#111C2E] text-[#121A2D] dark:text-white shadow-xs'
                      : 'text-[#667085] dark:text-[#A8B3C7]'
                  }`}
                >
                  {lng.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={t.topbar.theme}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Expandable Mobile Global Search Bar */}
        {mobileSearchOpen && (
          <div className="sm:hidden bg-white dark:bg-[#111C2E] border-b border-[#E5E7EB] dark:border-[#263247] px-3 py-2.5 space-y-2 z-20">
            <div className="relative">
              <Search className="w-4 h-4 text-[#98A2B3] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="search"
                autoFocus
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setGlobalSearch('');
                    setMobileSearchOpen(false);
                  }
                }}
                placeholder={t.topbar.searchPlaceholder}
                aria-label={t.common.search}
                className="w-full h-10 ps-9 pe-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
              />
            </div>
            {globalSearch.trim() !== '' && searchResults.length === 0 && (
              <div className="px-1 text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'لا توجد نتائج مطابقة. جرّب اسماً آخر.'
                  : language === 'fr'
                  ? 'Aucun résultat. Essayez un autre mot.'
                  : 'No matching results. Try another word.'}
              </div>
            )}
            {searchResults.length > 0 && (
              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] overflow-y-auto max-h-[50vh] divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {searchResults.map((res, idx) => (
                  <button
                    key={`mob_${res.section}_${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveSection(res.section);
                      setShowOnboarding(false);
                      setGlobalSearch('');
                      setMobileSearchOpen(false);
                    }}
                    className="w-full px-3 py-2 text-start hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="font-medium text-[#121A2D] dark:text-[#F8FAFC] truncate">
                      {res.label}
                    </span>
                    <span className="text-[#667085] dark:text-[#A8B3C7] shrink-0">
                      {res.sub}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 p-3.5 sm:p-6 pb-24 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {/* Account Suspension Notice Banner */}
          {businessSuspended && (
            <div className="bg-[#E5484D] text-white p-4 rounded-2xl mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm border border-[#CE363B]">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-6 h-6 shrink-0 text-white" />
                <div>
                  <div className="text-sm font-bold">
                    {language === 'ar'
                      ? 'تنبيه إداري: تم إيقاف هذا المتجر مؤقتاً من قبل إدارة المنصة'
                      : 'Administrative Notice: Store Temporarily Suspended by Platform Admin'}
                  </div>
                  <div className="text-xs text-white/90 mt-0.5">
                    {language === 'ar'
                      ? 'جميع بياناتك، منتجاتك، محادثاتك وطلباتك محفوظة بالكامل ولم يتم حذف أي بيانات. العمليات التلقائية متوقفة مؤقتاً حتى مراجعة الإدارة.'
                      : 'All store data, products, and orders are preserved. Automatic operations are paused until reactivation.'}
                  </div>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setActiveSection('support');
                  setShowOnboarding(false);
                }}
              >
                {language === 'ar' ? 'تواصل مع الدعم' : 'Contact Support'}
              </Button>
            </div>
          )}

          {/* Subscription Expired Notice Banner */}
          {!businessSuspended && subExpired && (
            <div className="bg-[#F5A623] text-[#121A2D] p-4 rounded-2xl mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm border border-[#D97706]">
              <div className="flex items-center gap-3">
                <Clock className="w-6 h-6 shrink-0 text-[#78350F]" />
                <div>
                  <div className="text-sm font-bold text-[#78350F]">
                    {language === 'ar'
                      ? 'انتهت صلاحية باقة الاشتراك الحالية'
                      : 'Subscription Expired'}
                  </div>
                  <div className="text-xs text-[#92400E] mt-0.5">
                    {language === 'ar'
                      ? 'الموظف الذكي متوقف عن الرد التلقائي. الردود اليدوية وإدارة الطلبات والبيانات متاحة بالكامل. قم بتجديد اشتراكك لاستئناف الذكاء الاصطناعي.'
                      : 'Automatic AI replies are paused. Manual messaging and data management remain accessible. Renew to resume AI features.'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setActiveSection('support');
                    setShowOnboarding(false);
                  }}
                >
                  {language === 'ar' ? 'تواصل مع الدعم' : 'Contact Support'}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setActiveSection('subscriptions');
                    setShowOnboarding(false);
                  }}
                >
                  {language === 'ar' ? 'تجديد الاشتراك الآن' : 'Renew Subscription'}
                </Button>
              </div>
            </div>
          )}

          {showOnboarding ? (
            <OnboardingWizard
              workspace={workspace}
              language={language}
              onUpdateWorkspace={updateWorkspace}
              onChangeLanguage={setLanguage}
              onExitLater={() => setShowOnboarding(false)}
              onOpenIntegrations={() => {
                setShowOnboarding(false);
                setActiveSection('integrations');
              }}
              onComplete={async (finalWorkspace) => {
                const finalBusiness = {
                  ...finalWorkspace.business,
                  onboardingCompleted: true,
                  onboardingStep: 6,
                };
                try {
                  if (mode === 'cloud') {
                    if (supabaseUser && supabaseStore) {
                      await updateStoreInSupabase(supabaseStore.id, {
                        name: finalBusiness.name,
                        category: finalBusiness.category,
                        description: finalBusiness.description,
                        language: finalBusiness.language,
                        currency: finalBusiness.currency,
                        onboardingCompleted: true,
                        onboardingStep: 6,
                      });
                      const previousIds = new Set(workspace.products.map((p) => p.id));
                      for (const product of finalWorkspace.products) {
                        if (!previousIds.has(product.id)) {
                          const res = await upsertProductInSupabase(supabaseStore.id, product);
                          if (res.ok) {
                            await reportLowStockAfterChange({
                              businessId: finalBusiness.id,
                              productId: product.id,
                              stockQuantity: product.stockQuantity,
                              eventKey: createStockAlertEventKey({
                                productId: product.id,
                                stockQuantity: product.stockQuantity,
                              }),
                            });
                          }
                        }
                      }
                    } else if (firebaseUser) {
                      const previousIds = new Set(workspace.products.map((p) => p.id));
                      await Promise.all([
                        updateBusinessInFirestore(
                          finalBusiness.id,
                          buildBusinessProfilePatch(finalBusiness)
                        ),
                        saveBusinessKnowledgeAndAiSettingsToFirestore(
                          finalBusiness.id,
                          finalWorkspace.knowledge,
                          finalWorkspace.aiSettings
                        ),
                        ...finalWorkspace.products.map((product) =>
                          saveProductToFirestore(
                            finalBusiness.id,
                            product,
                            !previousIds.has(product.id)
                          )
                        ),
                      ]);
                      for (const product of finalWorkspace.products) {
                        if (!previousIds.has(product.id)) {
                          await reportLowStockAfterChange({
                            businessId: finalBusiness.id,
                            productId: product.id,
                            stockQuantity: product.stockQuantity,
                            eventKey: createStockAlertEventKey({
                              productId: product.id,
                              stockQuantity: product.stockQuantity,
                            }),
                          });
                        }
                      }
                    }
                  }
                  const token = await getIdToken();
                  if (token && mode === 'cloud') {
                    const activeUid = supabaseUser?.id || firebaseUser?.uid || finalBusiness.ownerId;
                    const activeEmail = supabaseUser?.email || firebaseUser?.email || '';
                    const [bizRes, ctxRes] = await Promise.all([
                      fetch('/api/sync/business', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({
                          id: finalBusiness.id,
                          ownerId: activeUid,
                          ownerEmail: activeEmail,
                          name: finalBusiness.name,
                          category: finalBusiness.category,
                          description: finalBusiness.description,
                          language: finalBusiness.language,
                          currency: finalBusiness.currency,
                        }),
                      }),
                      fetch('/api/sync/store-context', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({
                          businessId: finalBusiness.id,
                          businessName: finalBusiness.name,
                          language: finalBusiness.language,
                          products: finalWorkspace.products,
                          knowledge: finalWorkspace.knowledge,
                          aiSettings: finalWorkspace.aiSettings,
                          deliveryAreas: finalBusiness.deliveryAreas,
                        }),
                      }),
                    ]);
                    if (!bizRes.ok || !ctxRes.ok) {
                      throw new Error('Store sync failed');
                    }
                  }
                } catch {
                  updateWorkspace((prev) => ({
                    ...prev,
                    business: {
                      ...prev.business,
                      onboardingCompleted: false,
                      onboardingStep: 1,
                    },
                  }));
                  showToast(
                    language === 'ar'
                      ? 'تعذر حفظ إعداد المتجر. تحقق من الاتصال وحاول مرة أخرى.'
                      : 'Could not save your store setup. Check your connection and try again.',
                    'error'
                  );
                  return;
                }
                setShowOnboarding(false);
                showToast(
                  language === 'ar'
                    ? 'تم تفعيل متجرك بنجاح!'
                    : 'Your store setup is complete!',
                  'success'
                );
              }}
            />
          ) : (
            <>
              {activeSection === 'overview' && (
                <OverviewPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onNavigate={setActiveSection}
                  onOpenOnboarding={() => setShowOnboarding(true)}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'setup_assistant' && (
                <SetupAssistantPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onNavigate={setActiveSection}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'inbox' && (
                <InboxPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  initialConversationId={focusConversationId}
                  getIdToken={getIdToken}
                  onRefreshInbox={refreshMessengerLiveState}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'ai_employee' && (
                <AiEmployeePage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onNavigate={setActiveSection}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                  focusQuotaNonce={quotaFocusNonce || undefined}
                />
              )}
              {activeSection === 'orders' && (
                <OrdersPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'order_drafts' && (
                <OrderDraftsPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  getIdToken={getIdToken}
                  focusOrderId={focusOrderId}
                  onUpdateWorkspace={updateWorkspace}
                  onOpenConversation={(conversationId) => {
                    setFocusConversationId(conversationId);
                    setActiveSection('inbox');
                    setShowOnboarding(false);
                  }}
                  onNavigateOrders={() => setActiveSection('orders')}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'products' && (
                <ProductsPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  isSuspended={businessSuspended}
                  isExpired={subExpired}
                  focusProductId={productFocus?.id}
                  focusNonce={productFocus?.nonce}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'customers' && (
                <CustomersPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'automations' && (
                <AutomationsPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'analytics' && (
                <AnalyticsPage
                  workspace={workspace}
                  language={language}
                  onStartTour={setActiveTour}
                />
              )}
              {activeSection === 'integrations' && (
                <IntegrationsPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  isPlatformAdmin={isPlatformAdmin}
                  getIdToken={getIdToken}
                  onSyncStoreContext={async () => {
                    await syncStoreContextNow();
                  }}
                  onRefreshMessengerStatus={refreshMessengerLiveState}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'super_admin' && isPlatformAdmin && (
                <SuperAdminPage
                  language={language}
                  getIdToken={getIdToken}
                  onExitSuperAdmin={() => setActiveSection('overview')}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'admin_ai_control' && isPlatformAdmin && (
                <AdminAiControlPage
                  language={language}
                  getIdToken={getIdToken}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'academy' && (
                <AcademyPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'subscriptions' && (
                <SubscriptionsPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  onNavigate={setActiveSection}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'support' && (
                <SupportPage
                  workspace={workspace}
                  language={language}
                  isCloudAuth={mode === 'cloud'}
                  onToast={showToast}
                />
              )}
              {activeSection === 'notifications' && (
                <NotificationsPage
                  workspace={workspace}
                  language={language}
                  onUpdateWorkspace={updateWorkspace}
                  onOpenNotification={openNotification}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                />
              )}
              {activeSection === 'settings' && (
                <SettingsPage
                  workspace={workspace}
                  language={language}
                  theme={theme}
                  onChangeLanguage={setLanguage}
                  onToggleTheme={() =>
                    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
                  }
                  onUpdateWorkspace={updateWorkspace}
                  onSaveBusinessProfile={syncStoreContextNow}
                  autoSaveStatus={autoSaveStatus}
                  onNavigate={setActiveSection}
                  onStartTour={setActiveTour}
                  onToast={showToast}
                  isPlatformAdmin={isPlatformAdmin}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Persistent Interactive Help Center */}
      <HelpCenterModal
        open={helpCenterOpen}
        onClose={() => setHelpCenterOpen(false)}
        workspace={workspace}
        language={language}
        activeSection={activeSection}
        onUpdateWorkspace={updateWorkspace}
        onNavigate={(sec) => {
          setActiveSection(sec);
          setShowOnboarding(false);
        }}
        onStartTour={setActiveTour}
        onToast={showToast}
      />

      {/* Guided Tour Overlay */}
      <GuidedTourOverlay
        activeSection={activeTour}
        language={language}
        onClose={() => setActiveTour(null)}
        onCompleteTour={(section) => {
          updateWorkspace((prev) => {
            if (prev.academyProgress.completedTours.includes(section)) return prev;
            return {
              ...prev,
              academyProgress: {
                ...prev.academyProgress,
                completedTours: [...prev.academyProgress.completedTours, section],
              },
            };
          });
          showToast(
            language === 'ar'
              ? 'تم إكمال الجولة التفاعلية وتسجيل التقدم في الأكاديمية.'
              : 'Guided tour completed and recorded in Academy.',
            'success'
          );
        }}
      />

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 min-h-16 bg-white/95 dark:bg-[#111C2E]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-[#263247] px-1.5 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] flex items-center justify-around gap-1"
      >
        {(
          ['overview', 'inbox', 'orders', 'products'] as NavSectionId[]
        ).map((secId) => {
          const item = navItems.find((n) => n.id === secId);
          if (!item) return null;
          const active = activeSection === secId && !showOnboarding;
          const shortLabels: Record<string, Record<Language, string>> = {
            overview: { ar: 'الرئيسية', fr: 'Accueil', en: 'Home' },
            inbox: { ar: 'الصندوق', fr: 'Boîte', en: 'Inbox' },
            orders: { ar: 'الطلبات', fr: 'Commandes', en: 'Orders' },
            products: { ar: 'المنتجات', fr: 'Produits', en: 'Products' },
          };
          const mobileLabel = shortLabels[secId]?.[language] || item.label;
          return (
            <button
              key={`mob_nav_${secId}`}
              type="button"
              onClick={() => {
                setActiveSection(secId);
                setShowOnboarding(false);
                setMobileSearchOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`relative flex-1 min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl text-[10px] font-semibold transition-colors cursor-pointer ${
                active
                  ? 'text-[#214FD8] bg-[#EEF3FF]/70 dark:bg-[#214FD8]/15'
                  : 'text-[#667085] dark:text-[#A8B3C7] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]/60'
              }`}
            >
              <span className="relative">
                {item.icon}
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -top-1.5 -end-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#214FD8] text-white text-[9px] font-bold flex items-center justify-center font-mono-num">
                    {item.badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-[68px]">{mobileLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className="relative flex-1 min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl text-[10px] font-semibold text-[#667085] dark:text-[#A8B3C7] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]/60 cursor-pointer"
        >
          <span className="relative">
            <Menu className="w-[18px] h-[18px]" />
            {unreadNotifications > 0 && (
              <span className="absolute -top-1 -end-1 w-2 h-2 rounded-full bg-[#214FD8]" />
            )}
          </span>
          <span>{language === 'ar' ? 'المزيد' : language === 'fr' ? 'Plus' : 'More'}</span>
        </button>
      </nav>

      {/* Toast Banner */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-5 end-4 sm:end-5 z-50 max-w-[calc(100vw-2rem)] px-4 py-3 rounded-xl shadow-lg border text-xs font-semibold flex items-center gap-2 ${
            toast.tone === 'error'
              ? 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#E5484D] text-[#E5484D]'
              : toast.tone === 'success'
              ? 'bg-[#ECFDF3] dark:bg-[#0D2618] border-[#16A36A] text-[#16A36A]'
              : 'bg-white dark:bg-[#111C2E] border-[#E5E7EB] dark:border-[#263247] text-[#121A2D] dark:text-[#F8FAFC]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
