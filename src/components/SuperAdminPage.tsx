import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  CreditCard,
  Database,
  DollarSign,
  ExternalLink,
  Eye,
  EyeOff,
  Facebook,
  FileCheck,
  FileText,
  Filter,
  Globe,
  HelpCircle,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  TrendingUp,
  Unlock,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminSystemHealthReport,
  AdminUserRecord,
  AiLatencyMetric,
  BusinessSubscriptionRecord,
  Currency,
  Language,
  MetaPlatformConfigStatus,
  NavSectionId,
  PaymentInstructionsConfig,
  PaymentRequest,
  PlatformSubscriptionSettings,
  SubscriptionPlan,
  SubscriptionStatus,
  SuperAdminTab,
  SupportConversation,
  SupportMessage,
  SupportTicketStatus,
  UserAccountSummary,
} from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { AdminAiControlPage } from './AdminAiControlPage';
import {
  checkCurrentUserAdminStatusInFirestore,
  loadAdminRolesFromFirestore,
  loadSuperAdminDashboardFromFirestore,
} from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';
import { MetaDiagnosticsModal } from './MetaDiagnosticsModal';
import { FirebaseDiagnosticsCard } from './FirebaseDiagnosticsCard';


interface SuperAdminPageProps {
  language: Language;
  getIdToken: () => Promise<string | null>;
  onExitSuperAdmin: () => void;
  onStartTour?: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({
  language,
  getIdToken,
  onExitSuperAdmin,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [activeTab, setActiveTab] = useState<SuperAdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [adminProfile, setAdminProfile] = useState<{
    email: string;
    role: string;
    isSuperAdmin: boolean;
  } | null>(null);

  // Data states
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [users, setUsers] = useState<UserAccountSummary[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscriptions, setSubscriptions] = useState<BusinessSubscriptionRecord[]>([]);
  const [businesses, setBusinesses] = useState<
    Array<{
      id: string;
      ownerId: string;
      ownerEmail?: string;
      name: string;
      category: string;
      isSuspended: boolean;
      suspendedReason?: string;
      updatedAt?: string;
      subscription?: BusinessSubscriptionRecord;
    }>
  >([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [adminRoles, setAdminRoles] = useState<AdminUserRecord[]>([]);
  const [systemHealth, setSystemHealth] = useState<AdminSystemHealthReport | null>(null);
  const [refreshingHealth, setRefreshingHealth] = useState(false);

  // Search & Filter states
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [subFilter, setSubFilter] = useState<'all' | 'active' | 'expired' | 'suspended'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');

  // Store Activation Requests States
  const [activationRequests, setActivationRequests] = useState<any[]>([]);
  const [activationFilter, setActivationFilter] = useState<'ALL' | 'PENDING' | 'UNDER_REVIEW' | 'CONFIGURATION_REQUIRED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'>('ALL');
  const [reviewingActivation, setReviewingActivation] = useState<any | null>(null);
  const [reviewActivationStatus, setReviewActivationStatus] = useState<'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED'>('APPROVED');
  const [reviewAdminNotes, setReviewAdminNotes] = useState('');
  const [reviewPlanId, setReviewPlanId] = useState('starter');
  const [reviewDurationDays, setReviewDurationDays] = useState(30);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);


  // Modals
  const [proofModalRequest, setProofModalRequest] = useState<PaymentRequest | null>(null);
  const [approvalModalRequest, setApprovalModalRequest] = useState<PaymentRequest | null>(null);
  const [approvalDuration, setApprovalDuration] = useState<number>(30);
  const [approvalNotes, setApprovalNotes] = useState('');

  const [rejectionModalRequest, setRejectionModalRequest] = useState<PaymentRequest | null>(null);
  const [rejectionNotes, setRejectionNotes] = useState('');

  // Plan Edit / Create Modal
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Partial<SubscriptionPlan> | null>(null);

  // User Suspension Modal
  const [userActionModal, setUserActionModal] = useState<{
    user: UserAccountSummary;
    targetStatus: 'active' | 'suspended' | 'deactivated';
  } | null>(null);
  const [suspensionReason, setSuspensionReason] = useState('');

  // Manual Assign Subscription Modal
  const [assignSubModal, setAssignSubModal] = useState<{
    businessId: string;
    businessName: string;
  } | null>(null);
  const [assignPlanId, setAssignPlanId] = useState('pro');
  const [assignCycle, setAssignCycle] = useState<'monthly' | 'yearly'>('monthly');

  // Extend Subscription Modal
  const [extendSubModal, setExtendSubModal] = useState<BusinessSubscriptionRecord | null>(null);
  const [extendDays, setExtendDays] = useState(30);

  // Grant Admin Role Modal
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantEmail, setGrantEmail] = useState('');
  const [grantRole, setGrantRole] = useState<'platform_admin' | 'billing_admin' | 'support_admin' | 'super_admin'>('platform_admin');

  // Business Suspension Modal
  const [bizSuspendModal, setBizSuspendModal] = useState<{
    businessId: string;
    businessName: string;
  } | null>(null);
  const [bizSuspendReason, setBizSuspendReason] = useState('');

  // Action busy states
  const [actionBusy, setActionBusy] = useState(false);

  // Meta & Facebook API Settings (Super Admin only)
  const [metaConfig, setMetaConfig] = useState<MetaPlatformConfigStatus | null>(null);
  const [metaAppIdInput, setMetaAppIdInput] = useState('');
  const [metaConfigurationIdInput, setMetaConfigurationIdInput] = useState('');
  const [metaAppSecretInput, setMetaAppSecretInput] = useState('');
  const [metaVerifyTokenInput, setMetaVerifyTokenInput] = useState('');
  const [metaGraphVersionInput, setMetaGraphVersionInput] = useState('v21.0');
  const [showMetaAppSecret, setShowMetaAppSecret] = useState(false);
  const [showMetaVerifyToken, setShowMetaVerifyToken] = useState(false);
  const [metaSaving, setMetaSaving] = useState(false);
  const [metaTesting, setMetaTesting] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaSuccess, setMetaSuccess] = useState<string | null>(null);
  const [metaChecklist, setMetaChecklist] = useState<{
    liveMode: boolean;
    appDomains: boolean;
    appReview: boolean;
    advancedAccess: boolean;
    webhookFields: boolean;
  }>(() => {
    const defaults = {
      liveMode: false,
      appDomains: false,
      appReview: false,
      advancedAccess: false,
      webhookFields: false,
    };
    try {
      const raw = localStorage.getItem('op_meta_setup_checklist');
      return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    } catch {
      return defaults;
    }
  });

  const toggleMetaChecklist = (key: keyof typeof metaChecklist) => {
    setMetaChecklist((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('op_meta_setup_checklist', JSON.stringify(next));
      } catch {
        // Checklist persistence is optional.
      }
      return next;
    });
  };

  // Payment Instructions & Trial Policy
  const [paymentInstructions, setPaymentInstructions] = useState<PaymentInstructionsConfig>({
    beneficiaryName: '',
    ccpAccount: '',
    ccpKey: '',
    ripBaridiMob: '',
    bankDetails: '',
    contactPhone: '',
    contactEmail: '',
    instructionsAr: '',
    instructionsFr: '',
    instructionsEn: '',
    reviewTimeNotice: '24-48h',
    configured: false,
    updatedAt: '',
  });
  const [savingPaymentConfig, setSavingPaymentConfig] = useState(false);

  // Support Tickets Inbox
  const [supportConversations, setSupportConversations] = useState<SupportConversation[]>([]);
  const [selectedSupportConv, setSelectedSupportConv] = useState<SupportConversation | null>(null);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>([]);
  const [supportReplyText, setSupportReplyText] = useState('');
  const [supportFilter, setSupportFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL');
  const [supportLoadingThread, setSupportLoadingThread] = useState(false);
  const [supportSendingReply, setSupportSendingReply] = useState(false);

  // AI Latency & Connected Messenger Pages Diagnostics
  const [aiLatencyStats, setAiLatencyStats] = useState<{
    recent: AiLatencyMetric[];
    avgLatencyMs: number;
    p95LatencyMs: number;
    successRate: number;
    totalRecorded: number;
  } | null>(null);
  const [messengerStores, setMessengerStores] = useState<
    Array<{
      businessId: string;
      accountName: string;
      pageId: string;
      tokenStatus?: string;
      webhookVerified: boolean;
      aiAutoReplyEnabled: boolean;
      conversationCount: number;
      lastError?: string;
      updatedAt: string;
    }>
  >([]);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdToken();
      const headers = new Headers(init?.headers || {});
      headers.set('Content-Type', 'application/json');
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(url, { ...init, headers });
    },
    [getIdToken]
  );

  const loadMetaAdminConfig = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/meta/config');
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
      };
      if (res.ok && data.ok && data.config) {
        setMetaConfig(data.config);
        setMetaAppIdInput(data.config.appId || '');
        setMetaConfigurationIdInput(data.config.configurationId || '');
        setMetaGraphVersionInput(data.config.graphApiVersion || 'v21.0');
        setMetaError(null);
      } else if (data.error) {
        setMetaError(data.error);
      }
    } catch {
      // Non-blocking if backend unavailable during initial mount
    }
  }, [authFetch]);

  const loadSystemHealth = useCallback(async () => {
    setRefreshingHealth(true);
    try {
      const res = await authFetch('/api/admin/system-health');
      const data = (await res.json().catch(() => ({}))) as Partial<AdminSystemHealthReport> & {
        report?: AdminSystemHealthReport;
        error?: string;
      };
      const report = data.report || (data.firestoreServer ? (data as AdminSystemHealthReport) : null);
      if (res.ok && report) {
        setSystemHealth(report);
      } else if (data.error) {
        onToast(data.error, 'error');
      }
    } catch {
      onToast(
        language === 'ar'
          ? 'تعذر فحص حالة الخادم.'
          : 'Unable to reach /api/admin/system-health.',
        'error'
      );
    } finally {
      setRefreshingHealth(false);
    }
  }, [authFetch, language, onToast]);

  const refreshDashboard = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Verify admin privilege via Firestore + Server session
      const [fsAdmin, sessionRes, healthRes] = await Promise.all([
        checkCurrentUserAdminStatusInFirestore(),
        authFetch('/api/admin/ai/session').catch(() => null),
        fetch('/api/health').catch(() => null),
      ]);
      const sessionData = sessionRes ? await sessionRes.json().catch(() => ({})) : {};
      const serverAdminOk = Boolean(sessionRes?.ok && sessionData.ok);
      const isAdmin = fsAdmin.isAdmin || serverAdminOk;
      const isSuper = fsAdmin.isSuperAdmin || Boolean(sessionData.isSuperAdmin);

      if (!isAdmin) {
        setAccessDenied(true);
        setLoading(false);
        return;
      }

      setAccessDenied(false);
      setAdminProfile({
        email: sessionData.email || fsAdmin.role,
        role: sessionData.role || fsAdmin.role || 'platform_admin',
        isSuperAdmin: isSuper,
      });

      const healthData = healthRes?.ok ? await healthRes.json().catch(() => ({})) : {};
      const platformAiAvailable = Boolean(healthData.platformAiAvailable ?? true);

      // 2. Load live dashboard data. Server API data is authoritative and works even
      // when browser Firestore reads are blocked or incomplete.
      const emptyFirestoreDashboard = {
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
          currency: 'DZD' as Currency,
          platformAiAvailable,
          totalAiRequests24h: 0,
          totalAiTokens24h: 0,
        },
        users: [] as UserAccountSummary[],
        businesses: [] as Array<{
          id: string;
          ownerId: string;
          name: string;
          category: string;
          isSuspended: boolean;
          suspendedReason?: string;
          subscription?: BusinessSubscriptionRecord;
        }>,
        plans: [] as SubscriptionPlan[],
        subscriptions: [] as BusinessSubscriptionRecord[],
        paymentRequests: [] as PaymentRequest[],
        auditLogs: [] as AdminAuditLog[],
      };
      const [
        dashboard,
        serverStatsRes,
        serverAuditRes,
        serverSubsRes,
        serverPaymentsRes,
        serverUsersRes,
        serverPlansRes,
        serverBusinessesRes,
        paymentInstrRes,
        supportRes,
        latencyRes,
        systemHealthRes,
      ] = await Promise.all([
        loadSuperAdminDashboardFromFirestore(platformAiAvailable).catch(() => emptyFirestoreDashboard),
        authFetch('/api/admin/stats').catch(() => null),
        authFetch('/api/admin/audit-logs').catch(() => null),
        authFetch('/api/admin/subscriptions').catch(() => null),
        authFetch('/api/admin/payment-requests').catch(() => null),
        authFetch('/api/admin/users').catch(() => null),
        authFetch('/api/admin/plans').catch(() => null),
        authFetch('/api/admin/businesses').catch(() => null),
        authFetch('/api/payment-instructions').catch(() => null),
        authFetch('/api/admin/support/conversations').catch(() => null),
        authFetch('/api/admin/ai/latency').catch(() => null),
        authFetch('/api/admin/system-health').catch(() => null),
      ]);

      const serverStatsData = serverStatsRes?.ok
        ? await serverStatsRes.json().catch(() => ({}))
        : {};
      const aiStats = serverStatsData?.stats;

      const serverAuditData = serverAuditRes?.ok
        ? ((await serverAuditRes.json().catch(() => ({}))) as { logs?: AdminAuditLog[] })
        : {};
      const mergedAuditMap = new Map<string, AdminAuditLog>();
      for (const l of dashboard.auditLogs) mergedAuditMap.set(l.id, l);
      for (const l of serverAuditData.logs || []) mergedAuditMap.set(l.id, l);
      const mergedAuditLogs = Array.from(mergedAuditMap.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      const serverSubsData = serverSubsRes?.ok
        ? ((await serverSubsRes.json().catch(() => ({}))) as { subscriptions?: BusinessSubscriptionRecord[] })
        : {};
      const mergedSubsMap = new Map<string, BusinessSubscriptionRecord>();
      for (const s of dashboard.subscriptions) mergedSubsMap.set(s.businessId, s);
      for (const s of serverSubsData.subscriptions || []) mergedSubsMap.set(s.businessId, s);
      const mergedSubs = Array.from(mergedSubsMap.values());

      const serverPayData = serverPaymentsRes?.ok
        ? ((await serverPaymentsRes.json().catch(() => ({}))) as { requests?: PaymentRequest[] })
        : {};
      const mergedPayMap = new Map<string, PaymentRequest>();
      for (const r of dashboard.paymentRequests) mergedPayMap.set(r.id, r);
      for (const r of serverPayData.requests || []) mergedPayMap.set(r.id, r);
      const mergedPayments = Array.from(mergedPayMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      const pendingPaymentsCount = mergedPayments.filter(
        (r) => r.status === 'PENDING' || r.status === 'PAYMENT_SUBMITTED' || r.status === 'UNDER_REVIEW'
      ).length;

      const serverUsersData = serverUsersRes?.ok
        ? ((await serverUsersRes.json().catch(() => ({}))) as { users?: UserAccountSummary[] })
        : {};
      const mergedUsersMap = new Map<string, UserAccountSummary>();
      for (const u of dashboard.users) mergedUsersMap.set(u.uid, u);
      for (const u of serverUsersData.users || []) {
        mergedUsersMap.set(u.uid, { ...(mergedUsersMap.get(u.uid) || {}), ...u });
      }
      const mergedUsers = Array.from(mergedUsersMap.values());

      const serverPlansData = serverPlansRes?.ok
        ? ((await serverPlansRes.json().catch(() => ({}))) as { plans?: SubscriptionPlan[] })
        : {};
      const mergedPlansMap = new Map<string, SubscriptionPlan>();
      for (const p of dashboard.plans) mergedPlansMap.set(p.id, p);
      for (const p of serverPlansData.plans || []) mergedPlansMap.set(p.id, p);
      const mergedPlans = Array.from(mergedPlansMap.values()).sort(
        (a, b) => a.priceMonthly - b.priceMonthly
      );

      const serverBusinessesData = serverBusinessesRes?.ok
        ? ((await serverBusinessesRes.json().catch(() => ({}))) as {
            businesses?: Array<{
              id: string;
              ownerId: string;
              ownerEmail?: string;
              name: string;
              category: string;
              isSuspended: boolean;
              suspendedReason?: string;
              updatedAt?: string;
              subscription?: BusinessSubscriptionRecord;
            }>;
          })
        : {};
      const mergedBusinessesMap = new Map<
        string,
        {
          id: string;
          ownerId: string;
          ownerEmail?: string;
          name: string;
          category: string;
          isSuspended: boolean;
          suspendedReason?: string;
          updatedAt?: string;
          subscription?: BusinessSubscriptionRecord;
        }
      >();
      for (const b of dashboard.businesses) mergedBusinessesMap.set(b.id, b);
      for (const b of serverBusinessesData.businesses || []) {
        mergedBusinessesMap.set(b.id, { ...(mergedBusinessesMap.get(b.id) || {}), ...b });
      }
      for (const s of mergedSubs) {
        if (!mergedBusinessesMap.has(s.businessId)) {
          mergedBusinessesMap.set(s.businessId, {
            id: s.businessId,
            ownerId: s.ownerId,
            ownerEmail: s.ownerEmail,
            name: s.businessName,
            category: 'General',
            isSuspended: s.status === 'suspended',
            suspendedReason: s.suspendedReason,
            updatedAt: s.updatedAt,
            subscription: s,
          });
        } else {
          const existing = mergedBusinessesMap.get(s.businessId)!;
          if (!existing.subscription) existing.subscription = s;
        }
      }

      setStats({
        ...dashboard.stats,
        ...(serverStatsData?.stats || {}),
        pendingPaymentRequests: pendingPaymentsCount,
        platformAiAvailable: aiStats?.platformAiAvailable ?? platformAiAvailable,
        totalAiRequests24h: aiStats?.totalAiRequests24h ?? 0,
        totalAiTokens24h: aiStats?.totalAiTokens24h ?? 0,
      });
      setUsers(mergedUsers);
      setPlans(mergedPlans);
      setBusinesses(Array.from(mergedBusinessesMap.values()));
      setSubscriptions(mergedSubs);
      setPaymentRequests(mergedPayments);
      setAuditLogs(mergedAuditLogs);

      if (paymentInstrRes?.ok) {
        const piData = (await paymentInstrRes.json().catch(() => ({}))) as {
          instructions?: PaymentInstructionsConfig;
        };
        if (piData.instructions) setPaymentInstructions(piData.instructions);
      }
      if (supportRes?.ok) {
        const spData = (await supportRes.json().catch(() => ({}))) as {
          conversations?: SupportConversation[];
        };
        if (Array.isArray(spData.conversations)) {
          setSupportConversations(spData.conversations);
        }
      }
      if (latencyRes?.ok) {
        const latData = await latencyRes.json().catch(() => null);
        if (latData && typeof latData.avgLatencyMs === 'number') {
          setAiLatencyStats({
            recent: Array.isArray(latData.recent) ? latData.recent : [],
            avgLatencyMs: latData.avgLatencyMs,
            p95LatencyMs: latData.p95LatencyMs ?? 0,
            successRate: latData.successRate ?? 0,
            totalRecorded: latData.totalRecorded ?? 0,
          });
        }
      }
      if (systemHealthRes?.ok) {
        const shData = (await systemHealthRes.json().catch(() => ({}))) as Partial<AdminSystemHealthReport> & {
          report?: AdminSystemHealthReport;
        };
        const report =
          shData.report || (shData.firestoreServer ? (shData as AdminSystemHealthReport) : null);
        if (report) {
          setSystemHealth(report);
        }
      }

      if (isSuper) {
        const [rolesList, , messengerDiagRes] = await Promise.all([
          authFetch('/api/admin/roles')
            .then(async (r) =>
              r.ok
                ? (((await r.json().catch(() => ({}))) as { roles?: AdminUserRecord[] }).roles || [])
                : await loadAdminRolesFromFirestore().catch(() => [])
            )
            .catch(() => loadAdminRolesFromFirestore().catch(() => [])),
          loadMetaAdminConfig(),
          authFetch('/api/admin/meta/messenger-diagnostics', {
            method: 'POST',
            body: JSON.stringify({}),
          }).catch(() => null),
        ]);
        setAdminRoles(rolesList);
        if (messengerDiagRes?.ok) {
          const mdData = await messengerDiagRes.json().catch(() => ({}));
          if (Array.isArray(mdData.stores)) {
            setMessengerStores(mdData.stores);
          }
        }
      }

      authFetch('/api/admin/activation-requests')
        .then((r) => r.json())
        .then((d) => setActivationRequests(d.requests || []))
        .catch(() => {});
    } catch {
      onToast(
        language === 'ar'
          ? 'تعذر تحميل بيانات لوحة المشرف.'
          : 'Failed to load Super Admin dashboard records.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [authFetch, language, loadMetaAdminConfig, onToast]);

  useEffect(() => {
    void refreshDashboard();
  }, [refreshDashboard]);

  // Activation Request Review Handler
  const handleReviewActivation = async () => {
    if (!reviewingActivation) return;
    setReviewSubmitting(true);
    try {
      const res = await authFetch(`/api/admin/activation-requests/${reviewingActivation.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: reviewActivationStatus,
          adminNotes: reviewAdminNotes,
          assignPlanId: reviewActivationStatus === 'APPROVED' ? reviewPlanId : undefined,
          expirationDays: reviewDurationDays,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        onToast(
          language === 'ar'
            ? 'تم تحديث حالة تفعيل المتجر وتسجيل القرار بنجاح.'
            : 'Store activation reviewed and status updated successfully.',
          'success'
        );
        setReviewingActivation(null);
        void (async () => {
          const r = await authFetch('/api/admin/activation-requests');
          if (r.ok) {
            const d = await r.json();
            setActivationRequests(d.requests || []);
          }
        })();
      } else {
        onToast(data.error || 'Failed to review activation.', 'error');
      }
    } catch (err) {
      onToast(String(err), 'error');
    } finally {
      setReviewSubmitting(false);
    }
  };

  // Handlers
  const handleApprovePayment = async () => {
    if (!approvalModalRequest || actionBusy) return;
    if (
      approvalModalRequest.status === 'APPROVED' ||
      approvalModalRequest.status === 'REJECTED' ||
      approvalModalRequest.status === 'CANCELLED' ||
      approvalModalRequest.status === 'EXPIRED'
    ) {
      onToast(
        language === 'ar'
          ? 'تمت مراجعة طلب الدفع هذا مسبقاً ولا يمكن تفعيله مرتين.'
          : `Payment request is already "${approvalModalRequest.status}".`,
        'error'
      );
      return;
    }

    setActionBusy(true);
    try {
      const notes = approvalNotes.trim() || 'Verified by Super Administrator';
      const reviewRes = await authFetch(
        `/api/admin/payment-requests/${approvalModalRequest.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            status: 'APPROVED',
            adminNotes: notes,
            durationDays: approvalDuration,
          }),
        }
      ).catch(() => null);

      if (!reviewRes) {
        onToast(
          language === 'ar'
            ? 'تعذر الاتصال بالخادم. لم يتم اعتماد طلب الدفع.'
            : 'Server unreachable. Payment was not approved.',
          'error'
        );
        void refreshDashboard();
        return;
      }
      const reviewData = (await reviewRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        request?: PaymentRequest;
        subscription?: BusinessSubscriptionRecord;
      };
      if (!reviewRes.ok || reviewData.ok === false) {
        onToast(
          reviewData.error ||
            (language === 'ar' ? 'رفض الخادم اعتماد طلب الدفع.' : 'Server rejected payment approval.'),
          'error'
        );
        void refreshDashboard();
        return;
      }

      // Update local state immediately from the server response (no reload).
      const approvedRequest = reviewData.request || {
        ...approvalModalRequest,
        status: 'APPROVED' as PaymentRequest['status'],
        adminNotes: notes,
        reviewedBy: adminProfile?.email || 'admin',
        reviewedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setPaymentRequests((prev) =>
        prev.map((r) => (r.id === approvalModalRequest.id ? approvedRequest : r))
      );
      if (reviewData.subscription) {
        const activated = reviewData.subscription;
        setSubscriptions((prev) => {
          const idx = prev.findIndex((s) => s.businessId === approvalModalRequest.businessId);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = activated;
            return next;
          }
          return [activated, ...prev];
        });
        setBusinesses((prev) =>
          prev.map((b) =>
            b.id === approvalModalRequest.businessId
              ? { ...b, subscription: activated, isSuspended: false }
              : b
          )
        );
      }

      // Server is authoritative. Do not mirror to Firestore or report success on failure.
      onToast(
        language === 'ar'
          ? `تم تأكيد الدفع وتفعيل اشتراك ${approvalModalRequest.businessName} بنجاح!`
          : `Payment approved! Subscription for ${approvalModalRequest.businessName} is now active.`,
        'success'
      );
      setApprovalModalRequest(null);
      setApprovalNotes('');
    } catch {
      onToast(
        language === 'ar' ? 'تعذر تأكيد الدفع وتحديث الاشتراك.' : 'Error approving payment request.',
        'error'
      );
      void refreshDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectPayment = async () => {
    if (!rejectionModalRequest || actionBusy) return;
    if (!rejectionNotes.trim()) {
      onToast(language === 'ar' ? 'يرجى كتابة سبب الرفض.' : 'Please provide a rejection reason.', 'error');
      return;
    }
    setActionBusy(true);
    try {
      const reviewRes = await authFetch(
        `/api/admin/payment-requests/${rejectionModalRequest.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            status: 'REJECTED',
            adminNotes: rejectionNotes.trim(),
          }),
        }
      ).catch(() => null);

      if (!reviewRes) {
        onToast(
          language === 'ar'
            ? 'تعذر الاتصال بالخادم. لم يتم رفض طلب الدفع.'
            : 'Server unreachable. Payment request was not rejected.',
          'error'
        );
        void refreshDashboard();
        return;
      }
      const reviewData = (await reviewRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        request?: PaymentRequest;
      };
      if (!reviewRes.ok || reviewData.ok === false) {
        onToast(reviewData.error || 'Failed to reject payment request.', 'error');
        void refreshDashboard();
        return;
      }
      const rejectedRequest = reviewData.request || {
        ...rejectionModalRequest,
        status: 'REJECTED' as PaymentRequest['status'],
        adminNotes: rejectionNotes.trim(),
        reviewedBy: adminProfile?.email || 'admin',
        reviewedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setPaymentRequests((prev) =>
        prev.map((r) => (r.id === rejectionModalRequest.id ? rejectedRequest : r))
      );

      onToast(language === 'ar' ? 'تم رفض طلب الدفع مع تسجيل السبب.' : 'Payment request rejected.', 'info');
      setRejectionModalRequest(null);
      setRejectionNotes('');
    } catch {
      onToast('Error updating payment status.', 'error');
      void refreshDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleSavePaymentInstructions = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPaymentConfig(true);
    try {
      const res = await authFetch('/api/admin/payment-instructions', {
        method: 'POST',
        body: JSON.stringify(paymentInstructions),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        instructions?: PaymentInstructionsConfig;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.instructions) {
        onToast(data.error || 'Failed to save payment instructions.', 'error');
        return;
      }
      setPaymentInstructions(data.instructions);
      onToast(
        language === 'ar'
          ? 'تم حفظ تعليمات الدفع الرسمية للعملاء بنجاح.'
          : 'Official payment instructions saved.',
        'success'
      );
    } catch {
      onToast('Failed to save payment instructions.', 'error');
    } finally {
      setSavingPaymentConfig(false);
    }
  };

  const openSupportConversation = async (conv: SupportConversation) => {
    setSelectedSupportConv(conv);
    setSupportLoadingThread(true);
    try {
      const res = await authFetch(`/api/admin/support/conversations/${conv.id}`);
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        messages?: SupportMessage[];
      };
      if (res.ok && data.ok) {
        if (data.conversation) {
          setSelectedSupportConv(data.conversation);
          setSupportConversations((prev) =>
            prev.map((c) => (c.id === data.conversation!.id ? data.conversation! : c))
          );
        }
        setSupportMessages(Array.isArray(data.messages) ? data.messages : []);
      }
    } catch {
      onToast('Failed to load support thread.', 'error');
    } finally {
      setSupportLoadingThread(false);
    }
  };

  const handleSendSupportReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupportConv || !supportReplyText.trim() || supportSendingReply) return;
    setSupportSendingReply(true);
    try {
      const res = await authFetch(
        `/api/admin/support/conversations/${selectedSupportConv.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({
            text: supportReplyText.trim(),
            status: 'waiting_user',
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        message?: SupportMessage;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to send reply.', 'error');
        return;
      }
      if (data.message) setSupportMessages((prev) => [...prev, data.message!]);
      if (data.conversation) {
        setSelectedSupportConv(data.conversation);
        setSupportConversations((prev) =>
          prev.map((c) => (c.id === data.conversation!.id ? data.conversation! : c))
        );
      }
      setSupportReplyText('');
      onToast(language === 'ar' ? 'تم إرسال الرد للتاجر.' : 'Reply sent to merchant.', 'success');
    } catch {
      onToast('Failed to send support reply.', 'error');
    } finally {
      setSupportSendingReply(false);
    }
  };

  const handleUpdateSupportStatus = async (status: SupportTicketStatus) => {
    if (!selectedSupportConv) return;
    try {
      const res = await authFetch(
        `/api/admin/support/conversations/${selectedSupportConv.id}/status`,
        {
          method: 'POST',
          body: JSON.stringify({ status }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.conversation) {
        onToast(data.error || 'Failed to update ticket status.', 'error');
        return;
      }
      setSelectedSupportConv(data.conversation);
      setSupportConversations((prev) =>
        prev.map((c) => (c.id === data.conversation!.id ? data.conversation! : c))
      );
      onToast(
        language === 'ar' ? 'تم تحديث حالة التذكرة.' : `Ticket marked as ${status}.`,
        'info'
      );
    } catch {
      onToast('Failed to update support ticket status.', 'error');
    }
  };

  const assertServerOk = async (res: Response, allowNotFound = false) => {
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      if (allowNotFound && res.status === 404) return;
      throw new Error(errData.error || `Server error (${res.status})`);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan?.id || !editingPlan?.name) {
      onToast('Plan ID and Name are required.', 'error');
      return;
    }
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/plans', {
        method: 'POST',
        body: JSON.stringify(editingPlan),
      });
      await assertServerOk(res);
      onToast(language === 'ar' ? 'تم حفظ الخطة بنجاح.' : 'Subscription plan saved successfully.', 'success');
      setPlanModalOpen(false);
      setEditingPlan(null);
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error saving plan.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeletePlan = async (planId: string) => {
    setActionBusy(true);
    try {
      const serverRes = await authFetch(`/api/admin/plans/${planId}`, { method: 'DELETE' });
      await assertServerOk(serverRes);
      onToast(language === 'ar' ? 'تم حذف الخطة.' : 'Plan deleted.', 'success');
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error deleting plan.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateUserStatus = async () => {
    if (!userActionModal) return;
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/users/status', {
        method: 'POST',
        body: JSON.stringify({
          uid: userActionModal.user.uid,
          status: userActionModal.targetStatus,
          reason: suspensionReason.trim(),
        }),
      });
      await assertServerOk(res);

      onToast(
        language === 'ar'
          ? `تم تحديث حالة المستخدم إلى: ${userActionModal.targetStatus}`
          : `User status changed to ${userActionModal.targetStatus}`,
        'success'
      );
      setUserActionModal(null);
      setSuspensionReason('');
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error updating account status.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignSubscription = async () => {
    if (!assignSubModal) return;
    setActionBusy(true);
    try {
      const durationDays = assignCycle === 'yearly' ? 365 : 30;
      const res = await authFetch('/api/admin/subscriptions/assign', {
        method: 'POST',
        body: JSON.stringify({
          businessId: assignSubModal.businessId,
          businessName: assignSubModal.businessName,
          planId: assignPlanId,
          billingCycle: assignCycle,
          durationDays,
        }),
      });
      await assertServerOk(res);

      onToast(language === 'ar' ? 'تم تعيين الخطة وتفعيلها للمتجر بنجاح.' : 'Plan assigned and activated.', 'success');
      setAssignSubModal(null);
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error assigning subscription.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickActivateBusiness = async (biz: { id: string; name: string }) => {
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/subscriptions/assign', {
        method: 'POST',
        body: JSON.stringify({
          businessId: biz.id,
          businessName: biz.name,
          planId: 'pro',
          billingCycle: 'monthly',
          durationDays: 30,
          notes: 'Quick activation from Businesses directory.',
        }),
      });
      await assertServerOk(res);
      onToast(
        language === 'ar'
          ? `تم تفعيل متجر «${biz.name}» بخطة Pro لمدة 30 يوماً. الردود التلقائية تعمل الآن.`
          : `Store "${biz.name}" activated on Pro for 30 days. AI replies now work.`,
        'success'
      );
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error activating business.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExtendSubscription = async () => {
    if (!extendSubModal) return;
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/subscriptions/status', {
        method: 'POST',
        body: JSON.stringify({
          businessId: extendSubModal.businessId,
          status: 'active',
          extendDays,
        }),
      });
      await assertServerOk(res);

      onToast(
        language === 'ar'
          ? `تم تمديد الاشتراك بمقدار ${extendDays} يوماً.`
          : `Subscription extended by ${extendDays} days.`,
        'success'
      );
      setExtendSubModal(null);
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error extending subscription.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantEmail.trim()) return;
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/roles/grant', {
        method: 'POST',
        body: JSON.stringify({ email: grantEmail.trim(), role: grantRole }),
      });
      await assertServerOk(res);
      onToast(language === 'ar' ? `تم منح صلاحيات ${grantRole} للمستخدم.` : `Admin privileges granted to ${grantEmail}.`, 'success');
      setGrantModalOpen(false);
      setGrantEmail('');
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error granting admin role.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeAdmin = async (admin: AdminUserRecord) => {
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/roles/revoke', {
        method: 'POST',
        body: JSON.stringify({ email: admin.email }),
      });
      await assertServerOk(res);
      onToast(language === 'ar' ? 'تم إلغاء الصلاحية.' : 'Admin role revoked.', 'success');
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error revoking admin role.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSuspendBusinessConfirm = async () => {
    if (!bizSuspendModal) return;
    setActionBusy(true);
    try {
      const res = await authFetch('/api/admin/businesses/status', {
        method: 'POST',
        body: JSON.stringify({
          businessId: bizSuspendModal.businessId,
          suspended: true,
          reason: bizSuspendReason.trim() || 'Suspended by administrator',
        }),
      });
      await assertServerOk(res);
      onToast(language === 'ar' ? 'تم إيقاف المتجر مؤقتاً مع حفظ البيانات.' : 'Business suspended safely.', 'info');
      setBizSuspendModal(null);
      setBizSuspendReason('');
      void refreshDashboard();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Error suspending business.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCopyMetaUrl = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onToast(language === 'ar' ? 'تم نسخ الرابط.' : 'Copied to clipboard.', 'success');
    } catch {
      onToast(val, 'info');
    }
  };

  const handleGenerateVerifyToken = () => {
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    const token =
      'op_meta_wh_' +
      Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    setMetaVerifyTokenInput(token);
    setShowMetaVerifyToken(true);
  };

  const handleSaveMetaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaError(null);
    setMetaSuccess(null);
    setMetaSaving(true);
    try {
      const res = await authFetch('/api/admin/meta/config', {
        method: 'POST',
        body: JSON.stringify({
          appId: metaAppIdInput.trim(),
          configurationId: metaConfigurationIdInput.trim(),
          appSecret: metaAppSecretInput.trim() || undefined,
          webhookVerifyToken: metaVerifyTokenInput.trim() || undefined,
          graphApiVersion: metaGraphVersionInput.trim() || 'v21.0',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.config) {
        const msg = data.error || 'Failed to save Meta API settings.';
        setMetaError(msg);
        onToast(msg, 'error');
        return;
      }
      setMetaConfig(data.config);
      setMetaAppIdInput(data.config.appId || '');
      setMetaConfigurationIdInput(data.config.configurationId || '');
      setMetaGraphVersionInput(data.config.graphApiVersion || 'v21.0');
      setMetaAppSecretInput('');
      setMetaVerifyTokenInput('');
      const okMsg =
        language === 'ar'
          ? 'تم تشفير وحفظ إعدادات Meta & Facebook API بأمان على الخادم.'
          : 'Meta & Facebook API settings encrypted and saved securely on server.';
      setMetaSuccess(okMsg);
      onToast(okMsg, 'success');
      void refreshDashboard();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error saving Meta API configuration.';
      setMetaError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaSaving(false);
    }
  };

  const handleClearMetaSecret = async (field: 'appSecret' | 'webhookVerifyToken') => {
    setMetaError(null);
    setMetaSuccess(null);
    setMetaSaving(true);
    try {
      const res = await authFetch('/api/admin/meta/config', {
        method: 'POST',
        body: JSON.stringify({
          clearAppSecret: field === 'appSecret',
          clearWebhookVerifyToken: field === 'webhookVerifyToken',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.config) {
        setMetaError(data.error || 'Failed to clear secret from vault.');
        return;
      }
      setMetaConfig(data.config);
      if (field === 'appSecret') setMetaAppSecretInput('');
      else setMetaVerifyTokenInput('');
      onToast(
        language === 'ar'
          ? 'تم مسح القيمة المخزنة من الخزنة المشفرة.'
          : 'Stored vault secret cleared.',
        'info'
      );
    } finally {
      setMetaSaving(false);
    }
  };

  const handleTestMetaConnection = async () => {
    setMetaError(null);
    setMetaSuccess(null);
    setMetaTesting(true);
    try {
      // Save any typed credentials first so "Test Connection" tests the administrator's current inputs
      if (
        metaAppSecretInput.trim() ||
        metaVerifyTokenInput.trim() ||
        (metaConfig &&
          (metaAppIdInput.trim() !== metaConfig.appId ||
            metaConfigurationIdInput.trim() !== (metaConfig.configurationId || '') ||
            metaGraphVersionInput.trim() !== metaConfig.graphApiVersion))
      ) {
        const saveRes = await authFetch('/api/admin/meta/config', {
          method: 'POST',
          body: JSON.stringify({
            appId: metaAppIdInput.trim(),
            configurationId: metaConfigurationIdInput.trim(),
            appSecret: metaAppSecretInput.trim() || undefined,
            webhookVerifyToken: metaVerifyTokenInput.trim() || undefined,
            graphApiVersion: metaGraphVersionInput.trim() || 'v21.0',
          }),
        });
        const saveData = (await saveRes.json().catch(() => ({}))) as {
          ok?: boolean;
          config?: MetaPlatformConfigStatus;
          error?: string;
        };
        if (!saveRes.ok || !saveData.ok) {
          const errMsg = saveData.error || 'Invalid Meta settings cannot be tested.';
          setMetaError(errMsg);
          onToast(errMsg, 'error');
          return;
        }
        if (saveData.config) {
          setMetaConfig(saveData.config);
        }
        setMetaAppSecretInput('');
        setMetaVerifyTokenInput('');
      }

      const res = await authFetch('/api/admin/meta/test', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        appName?: string;
        config?: MetaPlatformConfigStatus;
        error?: string;
      };
      if (data.config) {
        setMetaConfig(data.config);
      }
      if (!res.ok || !data.ok) {
        const errMsg = data.error || 'Meta Graph API connection test failed.';
        setMetaError(errMsg);
        onToast(errMsg, 'error');
        return;
      }
      const successMsg =
        language === 'ar'
          ? `تم التحقق بنجاح من اتصال Meta Graph API (${data.appName || metaAppIdInput}).`
          : `Verified live Meta Graph API connection (${data.appName || metaAppIdInput}).`;
      setMetaSuccess(successMsg);
      onToast(successMsg, 'success');
      void refreshDashboard();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run Meta API connection test.';
      setMetaError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaTesting(false);
    }
  };

  if (accessDenied) {
    return (
      <div className="min-h-[500px] flex items-center justify-center p-6">
        <Card padding="lg" className="max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#E5484D]/10 text-[#E5484D] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'منطقة المشرف العام محمية' : 'Super Admin Area Protected'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {language === 'ar'
              ? 'يتطلب الوصول إلى هذا القسم امتيازات Super Admin أو Platform Admin مصرح بها عبر الخادم. حسابك الحالي غير مسجل في قائمة المشرفين.'
              : 'Server-enforced Super Admin privileges are required. Your signed-in email is not authorized.'}
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Button variant="outline" onClick={onExitSuperAdmin}>
              {language === 'ar' ? 'العودة للمتجر' : 'Back to Store'}
            </Button>
            <Button variant="primary" onClick={refreshDashboard} icon={<RefreshCw className="w-4 h-4" />}>
              {language === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const filteredUsers = users.filter((u) => {
    const matchesSearch =
      u.email.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.displayName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.uid.toLowerCase().includes(userSearch.toLowerCase());
    const matchesFilter =
      userFilter === 'all' ? true : u.status === userFilter;
    return matchesSearch && matchesFilter;
  });

  const filteredSubs = subscriptions.filter((s) => {
    if (subFilter === 'all') return true;
    return s.status === subFilter;
  });

  const isPendingPaymentStatus = (status: PaymentRequest['status']) =>
    status === 'PENDING' || status === 'PAYMENT_SUBMITTED' || status === 'UNDER_REVIEW';

  const pendingPaymentCount = paymentRequests.filter((r) => isPendingPaymentStatus(r.status)).length;

  const filteredRequests = paymentRequests.filter((r) => {
    if (paymentFilter === 'ALL') return true;
    if (paymentFilter === 'PENDING') return isPendingPaymentStatus(r.status);
    return r.status === paymentFilter;
  });

  const openSupportCount = supportConversations.filter(
    (c) => c.status !== 'resolved' && c.status !== 'closed'
  ).length;

  return (
    <div className="space-y-6">
      {/* Top Banner & Context Switcher */}
      <div className="bg-gradient-to-r from-[#121A2D] via-[#121A2D] to-[#1F2937] text-white rounded-2xl p-5 md:p-6 shadow-sm border border-[#263247]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#214FD8] text-white">
                SUPER ADMIN
              </span>
              <span className="text-xs text-white/70 font-mono-num">
                {adminProfile?.email}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-white/10 text-white/90">
                {adminProfile?.role}
              </span>
            </div>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight">
              {language === 'ar'
                ? 'لوحة الإدارة المركزية والاشتراكات — OrderPilot AI'
                : 'Super Admin Control Panel & Subscription Management'}
            </h1>
            <p className="text-xs text-white/70 max-w-2xl">
              {language === 'ar'
                ? 'تحكم كامل بالمستأجرين، خطط الاشتراك، مراجعة طلبات الدفع وتفعيلها، مزودي الذكاء الاصطناعي، وحدود الاستهلاك.'
                : 'Full-stack control over tenants, subscriptions, payment proofs, AI provider models, and usage limits.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="text-white border-white/20 hover:bg-white/10"
              icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
              onClick={refreshDashboard}
            >
              {language === 'ar' ? 'تحديث البيانات' : 'Refresh Data'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<ArrowRight className="w-4 h-4" />}
              onClick={onExitSuperAdmin}
            >
              {language === 'ar' ? 'عرض المتجر (Store View)' : 'Return to Store'}
            </Button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mt-5 pt-4 border-t border-white/10 flex flex-wrap gap-1.5">
          {([
            { id: 'overview' as SuperAdminTab, label: language === 'ar' ? 'نظرة عامة' : 'Overview', icon: TrendingUp },
            {
              id: 'activations' as SuperAdminTab,
              label: language === 'ar' ? 'طلبات التفعيل' : 'Store Activations',
              icon: ShieldCheck,
              count: activationRequests.filter((r) => r.status === 'PENDING' || r.status === 'UNDER_REVIEW').length,
            },
            { id: 'users' as SuperAdminTab, label: language === 'ar' ? 'المستخدمين' : 'Users', icon: Users, count: users.length },

            { id: 'businesses' as SuperAdminTab, label: language === 'ar' ? 'المتاجر' : 'Businesses', icon: Building2, count: stats?.totalBusinesses },
            { id: 'subscriptions' as SuperAdminTab, label: language === 'ar' ? 'الاشتراكات' : 'Subscriptions', icon: CreditCard, count: stats?.activeSubscriptions },
            { id: 'plans' as SuperAdminTab, label: language === 'ar' ? 'باقات الاشتراك' : 'Plans', icon: Layers, count: plans.length },
            { id: 'payment_requests' as SuperAdminTab, label: language === 'ar' ? 'طلبات الدفع' : 'Payment Requests', icon: FileCheck, count: pendingPaymentCount },
            ...(adminProfile?.isSuperAdmin
              ? [
                  {
                    id: 'payment_instructions' as SuperAdminTab,
                    label: language === 'ar' ? 'تعليمات الدفع' : 'Payment Setup',
                    icon: DollarSign,
                  },
                ]
              : []),
            {
              id: 'support_tickets' as SuperAdminTab,
              label: language === 'ar' ? 'تذاكر الدعم' : 'Support Inbox',
              icon: MessageSquare,
              count: openSupportCount,
            },
            { id: 'ai_providers' as SuperAdminTab, label: language === 'ar' ? 'مزودي الذكاء الاصطناعي' : 'AI Providers', icon: Cpu },
            ...(adminProfile?.isSuperAdmin
              ? [
                  {
                    id: 'meta_settings' as SuperAdminTab,
                    label:
                      language === 'ar'
                        ? 'إعدادات Meta و Facebook'
                        : 'Meta & Facebook API Settings',
                    icon: Facebook,
                  },
                ]
              : []),
            { id: 'usage_limits' as SuperAdminTab, label: language === 'ar' ? 'حدود الاستهلاك' : 'Usage & Limits', icon: Sliders },
            { id: 'system_health' as SuperAdminTab, label: language === 'ar' ? 'صحة النظام' : 'System Health', icon: Server },
            { id: 'audit_logs' as SuperAdminTab, label: language === 'ar' ? 'سجلات التدقيق' : 'Audit Logs', icon: FileText },
            { id: 'admin_settings' as SuperAdminTab, label: language === 'ar' ? 'فريق الإدارة' : 'Admin Team', icon: ShieldCheck },
          ] as Array<{ id: SuperAdminTab; label: string; icon: any; count?: number }>).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#214FD8] text-white shadow-xs'
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono-num ${
                    active ? 'bg-black/20 text-white' : 'bg-white/10 text-white/80'
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── TAB 1: OVERVIEW DASHBOARD ────────────────────────────────────────── */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Real Statistics KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card padding="md" className="space-y-1">
              <div className="flex items-center justify-between text-[#667085] dark:text-[#A8B3C7]">
                <span className="text-xs font-medium">{language === 'ar' ? 'إجمالي المستخدمين' : 'Total Users'}</span>
                <Users className="w-4 h-4 text-[#214FD8]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                {stats?.totalUsers ?? users.length}
              </div>
              <div className="text-[11px] text-[#16A36A] flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>{language === 'ar' ? 'حسابات حقيقية مسجلة' : 'Actual registered accounts'}</span>
              </div>
            </Card>

            <Card padding="md" className="space-y-1">
              <div className="flex items-center justify-between text-[#667085] dark:text-[#A8B3C7]">
                <span className="text-xs font-medium">{language === 'ar' ? 'المتاجر النشطة' : 'Active Stores'}</span>
                <Building2 className="w-4 h-4 text-[#214FD8]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                {stats?.activeBusinesses ?? 1}
              </div>
              <div className="text-[11px] text-[#667085]">
                {stats?.suspendedBusinesses ? `${stats.suspendedBusinesses} suspended` : '0 suspended'}
              </div>
            </Card>

            <Card padding="md" className="space-y-1">
              <div className="flex items-center justify-between text-[#667085] dark:text-[#A8B3C7]">
                <span className="text-xs font-medium">{language === 'ar' ? 'الاشتراكات النشطة' : 'Active Subscriptions'}</span>
                <CreditCard className="w-4 h-4 text-[#16A36A]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                {stats?.activeSubscriptions ?? 0}
              </div>
              <div className="text-[11px] text-[#F5A623]">
                {stats?.expiredSubscriptions ? `${stats.expiredSubscriptions} expired` : 'All active'}
              </div>
            </Card>

            <Card padding="md" className="space-y-1">
              <div className="flex items-center justify-between text-[#667085] dark:text-[#A8B3C7]">
                <span className="text-xs font-medium">{language === 'ar' ? 'إجمالي إيرادات الاشتراكات' : 'Verified Revenue'}</span>
                <DollarSign className="w-4 h-4 text-[#16A36A]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#16A36A]">
                {stats?.totalRevenue ? `${stats.totalRevenue.toLocaleString()} DZD` : '0 DZD'}
              </div>
              <div className="text-[11px] text-[#667085]">
                {stats?.pendingPaymentRequests
                  ? `${stats.pendingPaymentRequests} pending approval`
                  : 'All payments reviewed'}
              </div>
            </Card>
          </div>

          {/* Pending Payment Requests Alert Banner */}
          {(stats?.pendingPaymentRequests || 0) > 0 && (
            <div className="p-4 rounded-xl border border-[#F5A623] bg-[#FEF3C7] dark:bg-[#F5A623]/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Clock className="w-5 h-5 text-[#B45309] dark:text-[#FBBF24]" />
                <div>
                  <div className="text-sm font-bold text-[#92400E] dark:text-[#FBBF24]">
                    {language === 'ar'
                      ? `يوجد ${stats?.pendingPaymentRequests} طلب(ات) دفع بانتظار مراجعة الإدارة وتأكيد التفعيل`
                      : `${stats?.pendingPaymentRequests} payment request(s) awaiting review & manual activation`}
                  </div>
                  <div className="text-xs text-[#78350F] dark:text-[#FDE68A]">
                    {language === 'ar'
                      ? 'راجع إيصالات الدفع البنكي لتفعيل خطط المشتركين ووضع تواريخ الصلاحية.'
                      : 'Review uploaded proofs to activate subscriptions with verified start & expiry dates.'}
                  </div>
                </div>
              </div>
              <Button size="sm" variant="primary" onClick={() => setActiveTab('payment_requests')}>
                {language === 'ar' ? 'مراجعة الطلبات الآن' : 'Review Requests Now'}
              </Button>
            </div>
          )}

          {/* Quick Stats Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'حالة مجمع الذكاء الاصطناعي (Platform AI Pool)' : 'Platform AI Fleet Status'}
                </h3>
                <StatusLabel
                  label={stats?.platformAiAvailable ? 'Active & Ready' : 'Interrupted'}
                  tone={stats?.platformAiAvailable ? 'success' : 'danger'}
                />
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                {language === 'ar'
                  ? 'خدمة الذكاء الاصطناعي مدارة مركزياً للمتاجر مع التحويل التلقائي بين الموديلات المجانية لضمان استمرارية الخدمة دون تكليف أصحاب المتاجر بمفاتيح API.'
                  : 'Zero-config AI employee pool for all tenant stores with automatic failover across free provider candidates.'}
              </p>
              <div className="pt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={<Cpu className="w-4 h-4" />} onClick={() => setActiveTab('ai_providers')}>
                  {language === 'ar' ? 'إدارة مزودي الذكاء الاصطناعي' : 'Configure AI Providers'}
                </Button>
                <Button size="sm" variant="outline" icon={<Sliders className="w-4 h-4" />} onClick={() => setActiveTab('usage_limits')}>
                  {language === 'ar' ? 'تعديل حدود الاستهلاك' : 'Manage Quotas'}
                </Button>
              </div>
            </Card>

            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'باقات الاشتراك المتاحة للعملاء' : 'Active Subscription Plans'}
                </h3>
                <span className="text-xs font-mono-num text-[#667085]">{plans.length} plans</span>
              </div>
              <div className="space-y-2">
                {plans.map((p) => (
                  <div key={p.id} className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">{p.name}</span>
                      <span className="text-[#667085] ms-2 font-mono-num">{p.priceMonthly} {p.currency} / mo</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono-num text-[#667085]">
                        {p.aiLimits.messagesPerMonth === -1 ? '∞ msg' : `${p.aiLimits.messagesPerMonth} msg/mo`}
                      </span>
                      {p.enabled ? (
                        <span className="text-[10px] text-[#16A36A] font-bold">Enabled</span>
                      ) : (
                        <span className="text-[10px] text-[#E5484D] font-bold">Disabled</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="outline" onClick={() => setActiveTab('plans')} className="w-full">
                {language === 'ar' ? 'تعديل الأسعار والحدود' : 'Edit Plans & Limits'}
              </Button>
            </Card>
          </div>
        </div>
      )}

      {/* ── TAB: STORE ACTIVATION REQUESTS (MANUAL APPROVAL WORKFLOW) ──────── */}
      {activeTab === 'activations' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'طلبات تفعيل المتاجر والمراجعة الإدارية' : 'Store Activation & Verification Requests'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'مراجعة المتاجر الجديدة، التحقق من السجل التجاري وأرقام التواصل، والموافقة أو طلب استكمال البيانات أو التعليق.'
                  : 'Review incoming merchant stores, verify commercial credentials, and approve, request configuration, or reject.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247]">
              {(['ALL', 'PENDING', 'UNDER_REVIEW', 'CONFIGURATION_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setActivationFilter(st)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg cursor-pointer transition-colors ${
                    activationFilter === st
                      ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                      : 'text-[#667085] hover:text-[#121A2D] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[680px] text-xs text-start">
              <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                <tr>
                  <th className="p-3 text-start">{language === 'ar' ? 'المتجر' : 'Store'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'المالك / الحساب' : 'Owner'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'بيانات التواصل والتحقق' : 'Verification Details'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'تاريخ التقديم' : 'Submitted At'}</th>
                  <th className="p-3 text-end">{language === 'ar' ? 'قرار المشرف' : 'Review'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {activationRequests
                  .filter((r) => activationFilter === 'ALL' || r.status === activationFilter)
                  .map((req) => {
                    const st = req.status || 'PENDING';
                    const tone: 'success' | 'danger' | 'warning' | 'info' | 'neutral' =
                      st === 'APPROVED' ? 'success' : st === 'REJECTED' || st === 'SUSPENDED' ? 'danger' : st === 'UNDER_REVIEW' || st === 'CONFIGURATION_REQUIRED' ? 'warning' : 'info';
                    return (
                      <tr key={req.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162032]/50">
                        <td className="p-3">
                          <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                            {req.stores?.name || `Store #${req.store_id.slice(0, 8)}`}
                          </div>
                          <div className="text-[11px] text-[#667085]">
                            {req.stores?.category || 'General'}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                            {req.profiles?.full_name || req.profiles?.email || 'Owner'}
                          </div>
                          <div className="text-[11px] text-[#667085]">{req.profiles?.email}</div>
                        </td>
                        <td className="p-3">
                          <div className="space-y-0.5 text-[11px]">
                            {req.contact_phone && <div>📞 {req.contact_phone}</div>}
                            {req.commercial_register_number && (
                              <div className="font-mono">RC: {req.commercial_register_number}</div>
                            )}
                            {req.tax_number && <div className="font-mono">NIF: {req.tax_number}</div>}
                            {req.store_url && (
                              <a
                                href={req.store_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#214FD8] hover:underline truncate block max-w-[200px]"
                              >
                                {req.store_url}
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          <StatusLabel label={st} tone={tone} />
                        </td>
                        <td className="p-3 text-[11px] text-[#667085]">
                          {req.submitted_at ? new Date(req.submitted_at).toLocaleDateString() : '—'}
                        </td>
                        <td className="p-3 text-end">
                          <Button
                            size="sm"
                            variant="primary"
                            icon={<FileCheck className="w-3.5 h-3.5" />}
                            onClick={() => {
                              setReviewingActivation(req);
                              setReviewActivationStatus(req.status === 'APPROVED' ? 'APPROVED' : 'APPROVED');
                              setReviewAdminNotes(req.admin_notes || '');
                            }}
                          >
                            {language === 'ar' ? 'مراجعة' : 'Review'}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                {activationRequests.filter((r) => activationFilter === 'ALL' || r.status === activationFilter).length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-xs text-[#667085]">
                      {language === 'ar' ? 'لا توجد طلبات تفعيل تطابق الفلتر المحدد.' : 'No activation requests match this filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ── TAB 2: USERS MANAGEMENT ──────────────────────────────────────────── */}

      {activeTab === 'users' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'إدارة المستخدمين والحسابات' : 'User Account Directory'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'عرض جميع الحسابات المسجلة، المتاجر المرتبطة، وتفعيل أو إيقاف الحسابات مع حفظ بياناتها.'
                  : 'Manage registered users, associated tenant businesses, and account suspension.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <InputField
                placeholder={language === 'ar' ? 'بحث بالاسم أو البريد...' : 'Search by email or name...'}
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="w-full sm:w-56"
              />
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value as any)}
                className="h-10 w-full sm:w-auto rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[680px] text-xs text-start">
              <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                <tr>
                  <th className="p-3 text-start">{language === 'ar' ? 'المستخدم' : 'User'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'المتاجر التابعة' : 'Stores'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الخطة النشطة' : 'Active Plan'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'تاريخ التسجيل' : 'Registered'}</th>
                  <th className="p-3 text-end">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-[#667085]">
                      {language === 'ar' ? 'لا يوجد مستخدمون مطابقون للبحث.' : 'No users match criteria.'}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={u.uid} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="p-3">
                        <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">{u.displayName}</div>
                        <div className="text-[11px] text-[#667085] font-mono-num">{u.email}</div>
                      </td>
                      <td className="p-3">
                        {u.businesses.length === 0 ? (
                          <span className="text-[#667085]">No stores yet</span>
                        ) : (
                          <div className="space-y-1">
                            {u.businesses.map((b) => (
                              <div key={b.id} className="flex items-center gap-1.5">
                                <span className="font-medium text-[#121A2D] dark:text-[#F8FAFC]">{b.name}</span>
                                {b.suspended && <span className="text-[10px] text-[#E5484D] font-bold">(Suspended)</span>}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            u.status === 'active'
                              ? 'bg-[#16A36A]/10 text-[#16A36A]'
                              : 'bg-[#E5484D]/10 text-[#E5484D]'
                          }`}
                        >
                          {u.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className="font-medium text-[#214FD8]">
                          {u.activeSubscription?.planName || (language === 'ar' ? 'لا يوجد اشتراك' : 'No subscription')}
                        </span>
                      </td>
                      <td className="p-3 text-[#667085] font-mono-num">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="p-3 text-end">
                        <div className="flex items-center justify-end gap-1.5">
                          {u.status === 'active' ? (
                            <Button
                              size="sm"
                              variant="danger"
                              icon={<Ban className="w-3.5 h-3.5" />}
                              onClick={() => setUserActionModal({ user: u, targetStatus: 'suspended' })}
                            >
                              {language === 'ar' ? 'إيقاف الحساب' : 'Suspend'}
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="primary"
                              icon={<Check className="w-3.5 h-3.5" />}
                              onClick={() => setUserActionModal({ user: u, targetStatus: 'active' })}
                            >
                              {language === 'ar' ? 'إعادة التفعيل' : 'Reactivate'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ── TAB 3: BUSINESSES DIRECTORY ──────────────────────────────────────── */}
      {activeTab === 'businesses' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'دليل المتاجر والمستأجرين' : 'Tenant Businesses'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'التحكم بحالة المتاجر، تجميد أو إعادة تفعيل المتجر، وتعيين باقات الاشتراك يدوياً.'
                  : 'Manage tenant stores, suspend or reactivate with safe data retention, and assign plans.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {businesses.length === 0 ? (
              <div className="col-span-full p-6 text-center text-xs text-[#667085]">
                {language === 'ar' ? 'لا توجد متاجر مسجلة حتى الآن.' : 'No registered businesses yet.'}
              </div>
            ) : (
              businesses.map((biz) => {
                const sub = biz.subscription;
                const isSuspended = biz.isSuspended || sub?.status === 'suspended';
                const statusLabel = isSuspended ? 'SUSPENDED' : (sub?.status || 'NO_SUBSCRIPTION').toUpperCase();
                return (
                  <Card key={biz.id} padding="md" className="space-y-3 border">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-sm text-[#121A2D] dark:text-[#F8FAFC]">
                        {biz.name}
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                          isSuspended
                            ? 'bg-[#E5484D]/10 text-[#E5484D]'
                            : sub?.status === 'active'
                            ? 'bg-[#16A36A]/10 text-[#16A36A]'
                            : 'bg-[#F5A623]/10 text-[#F5A623]'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    <div className="text-xs space-y-1 text-[#667085] dark:text-[#A8B3C7]">
                      <div>
                        {language === 'ar' ? 'الخطة:' : 'Plan:'}{' '}
                        <strong className="text-[#214FD8]">
                          {sub?.planName || (language === 'ar' ? 'لا يوجد اشتراك' : 'No subscription')}
                        </strong>
                      </div>
                      {sub?.expiresAt && (
                        <div>
                          {language === 'ar' ? 'تنتهي الصلاحية:' : 'Expires:'}{' '}
                          <span className="font-mono-num">{new Date(sub.expiresAt).toLocaleDateString()}</span>
                        </div>
                      )}
                      {biz.ownerEmail && (
                        <div className="font-mono-num text-[11px]">{biz.ownerEmail}</div>
                      )}
                      {biz.suspendedReason && (
                        <div className="text-[#E5484D] text-[11px] font-medium">
                          Reason: {biz.suspendedReason}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-2">
                      {adminProfile?.isSuperAdmin ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {sub?.status !== 'active' && (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={actionBusy}
                              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                              onClick={() => void handleQuickActivateBusiness({ id: biz.id, name: biz.name })}
                            >
                              {language === 'ar' ? 'تفعيل المتجر الآن (Pro 30 يوم)' : 'Activate now (Pro 30 days)'}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setAssignSubModal({ businessId: biz.id, businessName: biz.name })}
                          >
                            {language === 'ar' ? 'تغيير الخطة' : 'Assign Plan'}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-[#667085]">Super Admin only</span>
                      )}
                      {isSuspended ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            try {
                              const res = await authFetch('/api/admin/businesses/status', {
                                method: 'POST',
                                body: JSON.stringify({ businessId: biz.id, suspended: false }),
                              });
                              await assertServerOk(res);
                              onToast(language === 'ar' ? 'تمت إعادة تفعيل المتجر.' : 'Business reactivated.', 'success');
                              void refreshDashboard();
                            } catch (err) {
                              onToast(err instanceof Error ? err.message : 'Error reactivating business.', 'error');
                            }
                          }}
                        >
                          {language === 'ar' ? 'إعادة التفعيل' : 'Reactivate'}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setBizSuspendReason('');
                            setBizSuspendModal({
                              businessId: biz.id,
                              businessName: biz.name,
                            });
                          }}
                        >
                          {language === 'ar' ? 'إيقاف المتجر' : 'Suspend'}
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })
            )}
          </div>
        </Card>
      )}

      {/* ── TAB 4: SUBSCRIPTIONS ─────────────────────────────────────────────── */}
      {activeTab === 'subscriptions' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'إدارة الاشتراكات والتراخيص' : 'Subscription Licenses'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'تمديد الصلاحيات، تجديد الباقات يدوياً، ومتابعة تواريخ الانتهاء.'
                  : 'Manual activations, validity extensions, and lifecycle management.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={subFilter}
                onChange={(e) => setSubFilter(e.target.value as any)}
                className="h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs"
              >
                <option value="all">All Subscriptions</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[680px] text-xs text-start">
              <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                <tr>
                  <th className="p-3 text-start">{language === 'ar' ? 'المتجر' : 'Store'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الباقة' : 'Plan'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الدورة' : 'Cycle'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'البدء' : 'Start'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الانتهاء' : 'Expires'}</th>
                  <th className="p-3 text-end">{language === 'ar' ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {filteredSubs.map((s) => (
                  <tr key={s.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                    <td className="p-3 font-bold text-[#121A2D] dark:text-[#F8FAFC]">{s.businessName}</td>
                    <td className="p-3 font-medium text-[#214FD8]">{s.planName}</td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        s.status === 'active' ? 'bg-[#16A36A]/10 text-[#16A36A]' : 'bg-[#E5484D]/10 text-[#E5484D]'
                      }`}>
                        {s.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="p-3 text-[#667085]">{s.billingCycle}</td>
                    <td className="p-3 font-mono-num text-[#667085]">{new Date(s.startDate).toLocaleDateString()}</td>
                    <td className="p-3 font-mono-num text-[#667085]">{new Date(s.expiresAt).toLocaleDateString()}</td>
                    <td className="p-3 text-end">
                      <div className="flex items-center justify-end gap-1.5">
                        {adminProfile?.isSuperAdmin ? (
                          <Button
                            size="sm"
                            variant="outline"
                            icon={<Calendar className="w-3.5 h-3.5" />}
                            onClick={() => setExtendSubModal(s)}
                          >
                            {language === 'ar' ? 'تمديد الصلاحية' : 'Extend'}
                          </Button>
                        ) : (
                          <span className="text-[10px] text-[#667085]">Super Admin only</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ── TAB 5: SUBSCRIPTION PLANS ────────────────────────────────────────── */}
      {activeTab === 'plans' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'خطط وباقات الاشتراك (Plans Management)' : 'Subscription Plans Management'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'إنشاء وتعديل أسعار الباقات، حدود رسائل الذكاء الاصطناعي الشهرية واليومية، وعدد المنتجات المسموح بها.'
                  : 'Configure plan pricing, monthly & daily AI quotas, allowed features, and catalog limits.'}
              </p>
            </div>
            <Button
              size="sm"
              variant="primary"
              className={adminProfile?.isSuperAdmin ? '' : 'hidden'}
              icon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setEditingPlan({
                  id: `custom_${Date.now().toString().slice(-4)}`,
                  name: 'New Custom Plan',
                  tier: 'starter',
                  description: 'باقة مخصصة للمتاجر',
                  priceMonthly: 5000,
                  priceYearly: 50000,
                  currency: 'DZD',
                  durationDays: 30,
                  aiLimits: {
                    messagesPerMonth: 2000,
                    dailyUsageLimit: 80,
                    maxActiveConversations: 200,
                    allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction'],
                    advancedAiAccess: false,
                  },
                  productLimit: 150,
                  teamMemberLimit: 5,
                  channelLimit: 3,
                  enabled: true,
                });
                setPlanModalOpen(true);
              }}
            >
              {language === 'ar' ? 'إنشاء باقة جديدة' : 'Create New Plan'}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.map((p) => (
              <Card key={p.id} padding="md" className="flex flex-col justify-between space-y-4 border">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-[#121A2D] dark:text-[#F8FAFC]">{p.name}</span>
                    <span className={`text-[10px] font-bold ${p.enabled ? 'text-[#16A36A]' : 'text-[#E5484D]'}`}>
                      {p.enabled ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div className="text-2xl font-bold font-mono-num text-[#214FD8]">
                    {p.priceMonthly} <span className="text-xs font-normal text-[#667085]">{p.currency} / mo</span>
                  </div>
                  <div className="text-xs text-[#667085] font-mono-num">
                    Yearly: {p.priceYearly} {p.currency} / yr
                  </div>

                  <p className="text-xs text-[#667085] dark:text-[#A8B3C7] pt-1 leading-relaxed">
                    {p.description}
                  </p>

                  <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247] space-y-1.5 text-xs text-[#667085] dark:text-[#A8B3C7]">
                    <div className="flex justify-between">
                      <span>Monthly AI:</span>
                      <strong className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                        {p.aiLimits.messagesPerMonth === -1 ? 'Unlimited' : `${p.aiLimits.messagesPerMonth} msgs`}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Daily AI Limit:</span>
                      <strong className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                        {p.aiLimits.dailyUsageLimit} msgs/day
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Max Products:</span>
                      <strong className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                        {p.productLimit === -1 ? 'Unlimited' : p.productLimit}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Team Members:</span>
                      <strong className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                        {p.teamMemberLimit === -1 ? 'Unlimited' : p.teamMemberLimit}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2">
                  {adminProfile?.isSuperAdmin ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingPlan({ ...p });
                          setPlanModalOpen(true);
                        }}
                      >
                        {language === 'ar' ? 'تعديل الخطة' : 'Edit Plan'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-[#E5484D] hover:bg-[#E5484D]/10"
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        onClick={() => handleDeletePlan(p.id)}
                      >
                        {language === 'ar' ? 'حذف' : 'Delete'}
                      </Button>
                    </>
                  ) : (
                    <span className="text-[10px] text-[#667085]">Super Admin only</span>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </Card>
      )}

      {/* ── TAB 6: PAYMENT REQUESTS ──────────────────────────────────────────── */}
      {activeTab === 'payment_requests' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'طلبات الدفع والترقية البنكية' : 'Payment Verification Requests'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'مراجعة إيصالات الدفع المرفوعة وتفعيل الاشتراكات بعد التحقق الفعلي من الحساب البنكي.'
                  : 'Review payment proofs and manually approve subscriptions with verified dates.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247]">
              {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setPaymentFilter(status)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                    paymentFilter === status
                      ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                      : 'text-[#667085]'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[720px] text-xs text-start">
              <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                <tr>
                  <th className="p-3 text-start">{language === 'ar' ? 'المتجر / المالك' : 'Store & Owner'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الخطة المطلوبة' : 'Plan Requested'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'رقم الإشعار / الحوالة' : 'Reference / Notes'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'إثبات الدفع' : 'Proof'}</th>
                  <th className="p-3 text-start">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-end">{language === 'ar' ? 'قرار المشرف' : 'Admin Decision'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {filteredRequests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-[#667085]">
                      {language === 'ar' ? 'لا توجد طلبات دفع في هذه الحالة.' : 'No payment requests found.'}
                    </td>
                  </tr>
                ) : (
                  filteredRequests.map((r) => (
                    <tr key={r.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="p-3">
                        <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">{r.businessName}</div>
                        <div className="text-[11px] text-[#667085] font-mono-num">{r.ownerEmail}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-[#214FD8]">{r.planName}</div>
                        <div className="text-[11px] text-[#667085]">{r.billingCycle}</div>
                      </td>
                      <td className="p-3 font-mono-num font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                        {r.amount.toLocaleString()} {r.currency}
                      </td>
                      <td className="p-3">
                        <div className="font-mono-num">{r.referenceNumber || 'N/A'}</div>
                        {r.customerNotes && <div className="text-[11px] text-[#667085]">{r.customerNotes}</div>}
                      </td>
                      <td className="p-3">
                        {r.proofData ? (
                          <Button
                            size="sm"
                            variant="outline"
                            icon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setProofModalRequest(r)}
                          >
                            {language === 'ar' ? 'معاينة الإيصال' : 'View Proof'}
                          </Button>
                        ) : (
                          <span className="text-[#667085]">No file attached</span>
                        )}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.status === 'APPROVED'
                              ? 'bg-[#16A36A]/10 text-[#16A36A]'
                              : r.status === 'REJECTED'
                              ? 'bg-[#E5484D]/10 text-[#E5484D]'
                              : 'bg-[#F5A623]/10 text-[#F5A623]'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="p-3 text-end">
                        {adminProfile?.isSuperAdmin && isPendingPaymentStatus(r.status) ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="primary"
                              icon={<Check className="w-3.5 h-3.5" />}
                              onClick={() => {
                                setApprovalModalRequest(r);
                                setApprovalDuration(r.billingCycle === 'yearly' ? 365 : 30);
                              }}
                            >
                              {language === 'ar' ? 'قبول وتفعيل' : 'Approve'}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              icon={<X className="w-3.5 h-3.5" />}
                              onClick={() => setRejectionModalRequest(r)}
                            >
                              {language === 'ar' ? 'رفض' : 'Reject'}
                            </Button>
                          </div>
                        ) : isPendingPaymentStatus(r.status) ? (
                          <div className="text-[11px] text-[#667085]">Super Admin only</div>
                        ) : (
                          <div className="text-[11px] text-[#667085]">
                            Reviewed by {r.reviewedBy?.split('@')[0] || 'admin'}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ── TAB 6B: PAYMENT INSTRUCTIONS & TRIAL POLICY (SUPER ADMIN) ──────────── */}
      {activeTab === 'payment_instructions' && adminProfile?.isSuperAdmin && (
        <div className="grid grid-cols-1 gap-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'إعدادات الحسابات البنكية و BaridiMob / CCP للدفع اليدوي'
                    : 'Official Manual Payment Instructions (CCP / BaridiMob / Bank)'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'تظهر هذه البيانات الحقيقية لأصحاب المتاجر عند ترقية الباقة ورفع إيصال التحويل.'
                    : 'Shown directly to store owners inside the Subscriptions checkout drawer.'}
                </p>
              </div>
              <StatusLabel
                label={paymentInstructions.configured ? 'Configured' : 'Not Configured'}
                tone={paymentInstructions.configured ? 'success' : 'warning'}
              />
            </div>

            <form onSubmit={handleSavePaymentInstructions} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <InputField
                  label={language === 'ar' ? 'اسم المستفيد / الحساب' : 'Beneficiary Name'}
                  placeholder="e.g. SARL OrderPilot AI"
                  value={paymentInstructions.beneficiaryName}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, beneficiaryName: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'حساب بريدي موب (RIP)' : 'BaridiMob RIP'}
                  placeholder="00799999..."
                  dir="ltr"
                  value={paymentInstructions.ripBaridiMob}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, ripBaridiMob: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'رقم الحساب البريدي (CCP)' : 'CCP Account Number'}
                  placeholder="e.g. 12345678"
                  dir="ltr"
                  value={paymentInstructions.ccpAccount}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, ccpAccount: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'مفتاح الحساب (Clé CCP)' : 'CCP Key'}
                  placeholder="e.g. 42"
                  dir="ltr"
                  value={paymentInstructions.ccpKey}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, ccpKey: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'تفاصيل بنكية إضافية' : 'Bank / RIB Details'}
                  placeholder="Bank name & RIB"
                  value={paymentInstructions.bankDetails}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, bankDetails: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'هاتف تأكيد الدفع' : 'Contact Phone'}
                  dir="ltr"
                  value={paymentInstructions.contactPhone}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, contactPhone: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'بريد الفوترة' : 'Billing Contact Email'}
                  type="email"
                  dir="ltr"
                  value={paymentInstructions.contactEmail}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, contactEmail: e.target.value }))
                  }
                />
                <InputField
                  label={language === 'ar' ? 'مدة المراجعة المتوقعة' : 'Review Time Notice'}
                  placeholder="24-48h"
                  value={paymentInstructions.reviewTimeNotice}
                  onChange={(e) =>
                    setPaymentInstructions((p) => ({ ...p, reviewTimeNotice: e.target.value }))
                  }
                />
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC] mb-1">
                    {language === 'ar' ? 'تعليمات التحويل (بالعربية)' : 'Transfer Instructions (Arabic)'}
                  </label>
                  <textarea
                    rows={2}
                    value={paymentInstructions.instructionsAr}
                    onChange={(e) =>
                      setPaymentInstructions((p) => ({ ...p, instructionsAr: e.target.value }))
                    }
                    className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC] mb-1">
                      Instructions (French)
                    </label>
                    <textarea
                      rows={2}
                      value={paymentInstructions.instructionsFr}
                      onChange={(e) =>
                        setPaymentInstructions((p) => ({ ...p, instructionsFr: e.target.value }))
                      }
                      className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC] mb-1">
                      Instructions (English)
                    </label>
                    <textarea
                      rows={2}
                      value={paymentInstructions.instructionsEn}
                      onChange={(e) =>
                        setPaymentInstructions((p) => ({ ...p, instructionsEn: e.target.value }))
                      }
                      className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={savingPaymentConfig}>
                  {language === 'ar' ? 'حفظ تعليمات الدفع' : 'Save Payment Instructions'}
                </Button>
              </div>
            </form>
          </Card>

        </div>
      )}

      {/* ── TAB 6C: MERCHANT SUPPORT TICKETS INBOX ──────────────────────────────── */}
      {activeTab === 'support_tickets' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card padding="md" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'محادثات وتذاكر الدعم' : 'Support Tickets'}
              </h2>
              <div className="flex gap-1">
                {(['ALL', 'OPEN', 'RESOLVED'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSupportFilter(f)}
                    className={`px-2 py-1 text-[10px] font-bold rounded-lg cursor-pointer ${
                      supportFilter === f
                        ? 'bg-[#214FD8] text-white'
                        : 'bg-[#F1F5F9] dark:bg-[#162032] text-[#667085]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] max-h-[520px] overflow-y-auto">
              {supportConversations
                .filter((c) => {
                  if (supportFilter === 'OPEN') return c.status !== 'resolved' && c.status !== 'closed';
                  if (supportFilter === 'RESOLVED') return c.status === 'resolved' || c.status === 'closed';
                  return true;
                })
                .map((conv) => {
                  const selected = selectedSupportConv?.id === conv.id;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => void openSupportConversation(conv)}
                      className={`w-full text-start p-3 rounded-xl transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#EEF3FF] dark:bg-[#214FD8]/15'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-[#162032]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs text-[#121A2D] dark:text-[#F8FAFC] truncate">
                          {conv.subject}
                        </span>
                        {conv.unreadByAdmin > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#214FD8] text-white text-[10px] font-mono-num">
                            {conv.unreadByAdmin}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#667085] truncate mt-0.5">
                        {conv.businessName ? `${conv.businessName} · ` : ''}
                        {conv.userEmail}
                      </div>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#667085]">
                          {conv.status}
                        </span>
                        <span className="text-[10px] text-[#667085] font-mono-num">
                          {new Date(conv.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                    </button>
                  );
                })}
              {supportConversations.length === 0 && (
                <div className="p-6 text-center text-xs text-[#667085]">
                  {language === 'ar' ? 'لا توجد تذاكر دعم حالياً.' : 'No support tickets yet.'}
                </div>
              )}
            </div>
          </Card>

          <Card padding="lg" className="lg:col-span-2 flex flex-col justify-between min-h-[460px] space-y-4">
            {selectedSupportConv ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                      {selectedSupportConv.subject}
                    </h3>
                    <div className="text-xs text-[#667085]">
                      {selectedSupportConv.userName} ({selectedSupportConv.userEmail})
                      {selectedSupportConv.businessName ? ` · ${selectedSupportConv.businessName}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedSupportConv.status}
                      onChange={(e) => void handleUpdateSupportStatus(e.target.value as SupportTicketStatus)}
                      className="h-9 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs"
                    >
                      <option value="open">Open</option>
                      <option value="waiting_admin">Waiting Admin</option>
                      <option value="waiting_user">Waiting User</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                </div>

                <div className="flex-1 space-y-3 max-h-[360px] overflow-y-auto py-2">
                  {supportLoadingThread ? (
                    <div className="text-xs text-[#667085] text-center py-8">Loading thread...</div>
                  ) : (
                    supportMessages.map((msg) => {
                      const isAdmin = msg.senderRole === 'admin';
                      return (
                        <div
                          key={msg.id}
                          className={`p-3 rounded-xl text-xs max-w-[85%] ${
                            isAdmin
                              ? 'ms-auto bg-[#214FD8]/10 border border-[#214FD8]/30 text-[#121A2D] dark:text-[#F8FAFC]'
                              : 'me-auto bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247] text-[#121A2D] dark:text-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 text-[10px] text-[#667085] mb-1">
                            <span className="font-bold">
                              {isAdmin ? `Admin (${msg.senderName})` : msg.senderName}
                            </span>
                            <span className="font-mono-num">
                              {new Date(msg.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="whitespace-pre-wrap leading-relaxed">{msg.text}</div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleSendSupportReply} className="flex items-end gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                  <textarea
                    rows={2}
                    placeholder={language === 'ar' ? 'اكتب رد الإدارة هنا...' : 'Write admin reply...'}
                    value={supportReplyText}
                    onChange={(e) => setSupportReplyText(e.target.value)}
                    className="flex-1 p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-xs"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    loading={supportSendingReply}
                    icon={<Send className="w-4 h-4" />}
                  >
                    {language === 'ar' ? 'إرسال' : 'Reply'}
                  </Button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-[#667085] py-12">
                <MessageSquare className="w-8 h-8 mb-2 opacity-40" />
                {language === 'ar'
                  ? 'اختر تذكرة من القائمة لعرض المحادثة والرد عليها.'
                  : 'Select a support ticket from the list to view messages and reply.'}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ── TAB 7: AI PROVIDERS (UPGRADED EXISTING AI CONTROL CENTER) ──────────── */}
      {activeTab === 'ai_providers' && (
        <div className="space-y-4">
          <Card padding="md" className="bg-[#EEF3FF]/40 dark:bg-[#214FD8]/5 border-[#214FD8]/30">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#214FD8]" />
              <div>
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'مركز التحكم الموحد بمزودي الذكاء الاصطناعي (AI Providers)'
                    : 'Unified AI Providers & Central Platform Engine'}
                </h3>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'تم ربط إعدادات مفاتيح API الحالية هنا مباشرة. يمكنك إضافة المفاتيح، اختبار الاتصال الحقيقي، اختيار الموديلات وتحديد الأولويات دون إجبار أصحاب المتاجر على توفير مفاتيحهم الخاصة.'
                    : 'Upgraded and connected directly to the Super Admin panel. Configure platform API keys, model routing, and priorities.'}
                </p>
              </div>
            </div>
          </Card>
          <AdminAiControlPage
            language={language}
            getIdToken={getIdToken}
            onStartTour={onStartTour || (() => {})}
            onToast={onToast}
          />
        </div>
      )}

      {/* ── TAB 7B: META & FACEBOOK API SETTINGS (SUPER ADMIN ONLY) ────────────── */}
      {activeTab === 'meta_settings' && adminProfile?.isSuperAdmin && (
        <div className="space-y-5">
          {/* Status & Last Connection Test Header */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Facebook className="w-5 h-5 text-[#1877F2]" />
                  <h2 className="text-base md:text-lg font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    Meta & Facebook API Settings
                  </h2>
                  <StatusLabel
                    label={
                      metaConfig?.configStatus === 'configured'
                        ? language === 'ar'
                          ? 'مكتمل ومهيأ'
                          : 'Configured'
                        : metaConfig?.configStatus === 'error'
                        ? language === 'ar'
                          ? 'خطأ في الاختبار'
                          : 'Test Failed'
                        : metaConfig?.configStatus === 'partial'
                        ? language === 'ar'
                          ? 'إعداد جزئي'
                          : 'Partial Config'
                        : language === 'ar'
                        ? 'غير مهيأ'
                        : 'Not Configured'
                    }
                    tone={
                      metaConfig?.configStatus === 'configured'
                        ? 'success'
                        : metaConfig?.configStatus === 'error'
                        ? 'danger'
                        : metaConfig?.configStatus === 'partial'
                        ? 'warning'
                        : 'neutral'
                    }
                  />
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'إعداد مركزي مشفر لربط تطبيق Meta الرسمي عبر المنصة. لا يتم كشف Meta App Secret أو Webhook Verify Token لأصحاب المتاجر العاديين أبداً.'
                    : 'Central platform Meta Developers configuration encrypted at rest with AES-256-GCM. Secrets are strictly restricted to Super Admin and never exposed to store owners.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Activity className="w-3.5 h-3.5" />}
                  onClick={() => setDiagnosticsModalOpen(true)}
                >
                  {language === 'ar' ? 'فحص التشخيص الشامل (A-G)' : 'Run Full Diagnostics (A-G)'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  onClick={() => void loadMetaAdminConfig()}
                >
                  {language === 'ar' ? 'تحديث الحالة' : 'Refresh Status'}
                </Button>
              </div>

            </div>

            {metaConfig?.lastTestAt && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  metaConfig.lastTestOk
                    ? 'border-[#16A36A]/40 bg-[#ECFDF3] dark:bg-[#0D2618] text-[#15803D] dark:text-[#4ADE80]'
                    : 'border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#FCA5A5]'
                }`}
              >
                <div className="flex items-start gap-2">
                  {metaConfig.lastTestOk ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold">
                      {language === 'ar' ? 'آخر اختبار اتصال بـ Meta API:' : 'Last Connection Test:'}{' '}
                      {metaConfig.lastTestAppName || (metaConfig.lastTestOk ? 'Passed' : 'Failed')}
                    </div>
                    <div className="opacity-90 mt-0.5">{metaConfig.lastTestMessage}</div>
                  </div>
                </div>
                <div className="text-[11px] font-mono-num opacity-80 shrink-0">
                  {new Date(metaConfig.lastTestAt).toLocaleString()}
                </div>
              </div>
            )}

            {metaError && (
              <div
                role="alert"
                className="p-3 rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] text-xs text-[#E5484D] flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{metaError}</span>
              </div>
            )}

            {metaSuccess && (
              <div
                role="status"
                className="p-3 rounded-xl border border-[#16A36A]/40 bg-[#ECFDF3] dark:bg-[#0D2618] text-xs text-[#16A36A] flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{metaSuccess}</span>
              </div>
            )}
          </Card>

          {/* One-page numbered setup guide for Super Admin */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'خطوات إعداد Facebook في صفحة واحدة' : 'One-page Facebook setup steps'}
                </h3>
                <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'نفّذ الخطوات بالترتيب. أصحاب المتاجر يرون فقط زر «ربط فيسبوك» ولا يرون أي أسرار.'
                    : 'Follow the steps in order. Merchants only see “Connect Facebook” and never see secrets.'}
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                loading={metaTesting}
                icon={<Activity className="w-3.5 h-3.5" />}
                onClick={() => void handleTestMetaConnection()}
              >
                {language === 'ar' ? 'اختبار الإعداد' : 'Test setup'}
              </Button>
            </div>

            <ol className="space-y-3 text-xs text-[#344054] dark:text-[#CBD5E1] leading-relaxed">
              <li className="flex gap-2">
                <span className="w-5 h-5 shrink-0 rounded-full bg-[#214FD8] text-white text-[11px] font-bold flex items-center justify-center">1</span>
                <div>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'App ID و App Secret:' : 'App ID and App Secret:'}
                  </strong>{' '}
                  {language === 'ar'
                    ? 'من Meta for Developers ← تطبيقك ← App Settings ← Basic، انسخ App ID وApp Secret (اضغط Show). ومن Facebook Login for Business ← Configurations انسخ Configuration ID. ضع الثلاثة في الحقول أدناه ثم احفظ.'
                    : 'From Meta for Developers → your App → App Settings → Basic, copy App ID and App Secret (click Show). From Facebook Login for Business → Configurations copy Configuration ID. Paste all three below and save.'}
                </div>
              </li>
              <li className="flex gap-2">
                <span className="w-5 h-5 shrink-0 rounded-full bg-[#214FD8] text-white text-[11px] font-bold flex items-center justify-center">2</span>
                <div className="space-y-1">
                  <div>
                    <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'رابط OAuth Redirect URI:' : 'OAuth Redirect URI:'}
                    </strong>{' '}
                    {language === 'ar'
                      ? 'أضفه في Facebook Login ← Settings ← Valid OAuth Redirect URIs.'
                      : 'Add it in Facebook Login → Settings → Valid OAuth Redirect URIs.'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <code className="font-mono-num text-[11px] break-all p-1.5 rounded bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                      {metaConfig?.oauthRedirectUri || `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/callback`}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<Copy className="w-3 h-3" />}
                      onClick={() =>
                        void handleCopyMetaUrl(
                          metaConfig?.oauthRedirectUri || `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/callback`
                        )
                      }
                    >
                      {language === 'ar' ? 'نسخ' : 'Copy'}
                    </Button>
                  </div>
                </div>
              </li>
              <li className="flex gap-2">
                <span className="w-5 h-5 shrink-0 rounded-full bg-[#214FD8] text-white text-[11px] font-bold flex items-center justify-center">3</span>
                <div className="space-y-1">
                  <div>
                    <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'Webhook URL و Verify Token:' : 'Webhook URL and Verify Token:'}
                    </strong>{' '}
                    {language === 'ar'
                      ? 'في Webhooks ← Messenger الصق الرابط ورمز التحقق (انسخه من الحقل أدناه أو ولّده) ثم Verify and Save واشترك في messages و messaging_postbacks.'
                      : 'In Webhooks → Messenger paste the URL and verify token (copy or generate below), click Verify and Save, then subscribe to messages and messaging_postbacks.'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <code className="font-mono-num text-[11px] break-all p-1.5 rounded bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                      {metaConfig?.webhookCallbackUrl || `${typeof window !== 'undefined' ? window.location.origin : ''}/api/webhooks/messenger`}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<Copy className="w-3 h-3" />}
                      onClick={() =>
                        void handleCopyMetaUrl(
                          metaConfig?.webhookCallbackUrl || `${typeof window !== 'undefined' ? window.location.origin : ''}/api/webhooks/messenger`
                        )
                      }
                    >
                      {language === 'ar' ? 'نسخ' : 'Copy'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<Copy className="w-3 h-3" />}
                      onClick={handleGenerateVerifyToken}
                    >
                      {language === 'ar' ? 'توليد رمز التحقق' : 'Generate verify token'}
                    </Button>
                  </div>
                </div>
              </li>
              <li className="flex gap-2">
                <span className="w-5 h-5 shrink-0 rounded-full bg-[#214FD8] text-white text-[11px] font-bold flex items-center justify-center">4</span>
                <div>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'اضغط «اختبار الإعداد»:' : 'Click “Test setup”:'}
                  </strong>{' '}
                  {language === 'ar'
                    ? 'يتحقق الخادم من App ID وApp Secret مباشرة مع Meta Graph API ويعرض اسم التطبيق عند النجاح.'
                    : 'The server verifies App ID and App Secret live against Meta Graph API and shows the app name on success.'}
                </div>
              </li>
            </ol>

            <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3 space-y-2">
              <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'قائمة تحقق قبل الاستخدام الحقيقي' : 'Go-live checklist'}
              </div>
              {(
                [
                  ['liveMode', 'التطبيق في وضع Live (App Mode = Live) في Meta for Developers.', 'App is in Live mode in Meta for Developers.'],
                  ['appDomains', 'الدومين مضاف في App Settings ← Basic ← App Domains.', 'Domain is added in App Settings → Basic → App Domains.'],
                  ['webhookFields', 'Webhook مشترك في messages و messaging_postbacks والصفحة مشتركة مع التطبيق.', 'Webhook is subscribed to messages and messaging_postbacks and the Page is subscribed to the app.'],
                  ['appReview', 'Meta App Review تمت الموافقة عليه لصلاحيات pages_show_list و pages_messaging و pages_manage_metadata و pages_read_engagement.', 'Meta App Review approved for pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement.'],
                  ['advancedAccess', 'Advanced Access مفعّل لهذه الصلاحيات (بدونه يعمل الربط فقط لحسابات المختبرين).', 'Advanced Access granted for these permissions (otherwise only tester accounts can connect).'],
                ] as Array<[keyof typeof metaChecklist, string, string]>
              ).map(([key, arText, enText]) => (
                <label key={key} className="flex items-start gap-2 text-xs text-[#344054] dark:text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={metaChecklist[key]}
                    onChange={() => toggleMetaChecklist(key)}
                    className="mt-0.5 accent-[#16A36A]"
                  />
                  <span>{language === 'ar' ? arText : enText}</span>
                </label>
              ))}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Configuration Form */}
            <Card padding="lg" className="lg:col-span-2 space-y-4">
              <form onSubmit={handleSaveMetaConfig} className="space-y-4">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#214FD8]" />
                    <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'بيانات اعتماد تطبيق Meta' : 'Meta App Credentials'}
                    </h3>
                  </div>
                  {metaConfig?.updatedAt && (
                    <span className="text-[11px] text-[#667085] font-mono-num">
                      Updated {new Date(metaConfig.updatedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>

                {/* Meta App ID */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      Meta App ID
                    </label>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#667085] dark:text-[#A8B3C7] font-mono-num">
                      {metaConfig?.appIdSource === 'vault'
                        ? 'Encrypted Vault'
                        : metaConfig?.appIdSource === 'env'
                        ? 'Env (META_APP_ID)'
                        : 'Not Set'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <InputField
                        placeholder="e.g. 1234567890123456"
                        value={metaAppIdInput}
                        onChange={(e) => setMetaAppIdInput(e.target.value)}
                        dir="ltr"
                      />
                    </div>
                    {metaAppIdInput.trim() && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        icon={<Copy className="w-3.5 h-3.5" />}
                        onClick={() => void handleCopyMetaUrl(metaAppIdInput.trim())}
                      >
                        {language === 'ar' ? 'نسخ' : 'Copy'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Facebook Login for Business Configuration ID */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      Facebook Login for Business Configuration ID
                    </label>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] text-[#667085] dark:text-[#A8B3C7] font-mono-num">
                      {metaConfig?.configurationIdSource === 'vault'
                        ? 'Encrypted Vault'
                        : metaConfig?.configurationIdSource === 'env'
                        ? 'Env (META_CONFIGURATION_ID)'
                        : 'Not Set'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <InputField
                        placeholder="e.g. 1234567890123456"
                        value={metaConfigurationIdInput}
                        onChange={(e) => setMetaConfigurationIdInput(e.target.value)}
                        dir="ltr"
                      />
                    </div>
                    {metaConfigurationIdInput.trim() && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        icon={<Copy className="w-3.5 h-3.5" />}
                        onClick={() => void handleCopyMetaUrl(metaConfigurationIdInput.trim())}
                      >
                        {language === 'ar' ? 'نسخ' : 'Copy'}
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar'
                      ? 'أنشئ Configuration في Facebook Login for Business ← Configurations، وفعّل الصلاحيات: pages_show_list، pages_messaging، pages_manage_metadata، pages_read_engagement، business_management. زر «ربط صفحتي» يستخدم هذا المعرّف تلقائياً.'
                      : 'Create a Configuration in Facebook Login for Business → Configurations and enable: pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement, business_management. The “Connect my Page” button uses this ID automatically.'}
                  </p>
                </div>

                {/* Meta App Secret */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      Meta App Secret
                    </label>
                    <div className="flex items-center gap-2">
                      {metaConfig?.hasAppSecret && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-[#ECFDF3] dark:bg-[#0D2618] text-[#16A36A] font-mono-num">
                          Stored ({metaConfig.appSecretSource === 'vault' ? 'Vault' : 'Env'}):{' '}
                          {metaConfig.maskedAppSecret}
                        </span>
                      )}
                      {metaConfig?.appSecretSource === 'vault' && (
                        <button
                          type="button"
                          onClick={() => void handleClearMetaSecret('appSecret')}
                          className="text-[10px] text-[#E5484D] hover:underline cursor-pointer"
                        >
                          {language === 'ar' ? 'مسح' : 'Clear'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      type={showMetaAppSecret ? 'text' : 'password'}
                      value={metaAppSecretInput}
                      onChange={(e) => setMetaAppSecretInput(e.target.value)}
                      dir="ltr"
                      autoComplete="new-password"
                      placeholder={
                        metaConfig?.hasAppSecret
                          ? 'Leave blank to keep stored App Secret, or enter new secret to rotate'
                          : 'Enter Meta App Secret from App Settings > Basic'
                      }
                      className="w-full h-10 ps-3.5 pe-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMetaAppSecret((v) => !v)}
                      aria-label={showMetaAppSecret ? 'Hide Meta App Secret' : 'Show Meta App Secret'}
                      className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#667085] hover:text-[#121A2D] dark:hover:text-white cursor-pointer"
                    >
                      {showMetaAppSecret ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Meta Webhook Verify Token */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      Meta Webhook Verify Token
                    </label>
                    <div className="flex items-center gap-2">
                      {metaConfig?.hasWebhookVerifyToken && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-[#ECFDF3] dark:bg-[#0D2618] text-[#16A36A] font-mono-num">
                          Stored ({metaConfig.webhookVerifyTokenSource === 'vault' ? 'Vault' : 'Env'}):{' '}
                          {metaConfig.maskedWebhookVerifyToken}
                        </span>
                      )}
                      {metaConfig?.webhookVerifyTokenSource === 'vault' && (
                        <button
                          type="button"
                          onClick={() => void handleClearMetaSecret('webhookVerifyToken')}
                          className="text-[10px] text-[#E5484D] hover:underline cursor-pointer"
                        >
                          {language === 'ar' ? 'مسح' : 'Clear'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleGenerateVerifyToken}
                        className="text-[11px] font-semibold text-[#214FD8] hover:underline cursor-pointer"
                      >
                        {language === 'ar' ? 'توليد رمز عشوائي' : 'Generate Token'}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showMetaVerifyToken ? 'text' : 'password'}
                        value={metaVerifyTokenInput}
                        onChange={(e) => setMetaVerifyTokenInput(e.target.value)}
                        dir="ltr"
                        autoComplete="new-password"
                        placeholder={
                          metaConfig?.hasWebhookVerifyToken
                            ? 'Leave blank to keep stored Verify Token, or enter new token'
                            : 'Enter or generate a secret Verify Token to paste into Meta Webhooks'
                        }
                        className="w-full h-10 ps-3.5 pe-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
                      />
                      <button
                        type="button"
                        onClick={() => setShowMetaVerifyToken((v) => !v)}
                        aria-label={
                          showMetaVerifyToken
                            ? 'Hide Meta Webhook Verify Token'
                            : 'Show Meta Webhook Verify Token'
                        }
                        className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#667085] hover:text-[#121A2D] dark:hover:text-white cursor-pointer"
                      >
                        {showMetaVerifyToken ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {metaVerifyTokenInput.trim() && (
                      <Button
                        size="sm"
                        variant="outline"
                        icon={<Copy className="w-3.5 h-3.5" />}
                        onClick={() => void handleCopyMetaUrl(metaVerifyTokenInput.trim())}
                      >
                        {language === 'ar' ? 'نسخ' : 'Copy'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Meta Graph API Version */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      Meta Graph API Version
                    </label>
                    <input
                      list="meta-graph-versions"
                      value={metaGraphVersionInput}
                      onChange={(e) => setMetaGraphVersionInput(e.target.value)}
                      dir="ltr"
                      placeholder="v21.0"
                      className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
                    />
                    <datalist id="meta-graph-versions">
                      <option value="v27.0" />
                      <option value="v26.0" />
                      <option value="v25.0" />
                      <option value="v22.0" />
                      <option value="v21.0" />
                      <option value="v20.0" />
                    </datalist>
                  </div>

                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex flex-col justify-center text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    <div>
                      <strong>{language === 'ar' ? 'الإصدار النشط:' : 'Active Version:'}</strong>{' '}
                      <code className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                        {metaConfig?.graphApiVersion || 'v21.0'}
                      </code>
                    </div>
                    <div className="mt-0.5">
                      {language === 'ar'
                        ? 'يُستخدم في OAuth و Webhooks و Messenger Send API.'
                        : 'Applied across OAuth, Webhooks, and Messenger Send API.'}
                    </div>
                  </div>
                </div>

                {/* Callback URLs moved to the merchant page */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                  {language === 'ar'
                    ? 'روابط Callback (OAuth Redirect URI و Webhook) تظهر الآن في صفحة كل مستخدم: الإعدادات ← التكاملات، مع حالة اتصال حساباته الخاصة.'
                    : 'Callback URLs (OAuth Redirect URI and Webhooks) are now shown on each user page: Settings → Integrations, together with their own account connection status.'}
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    loading={metaTesting}
                    disabled={metaSaving}
                    icon={<Activity className="w-4 h-4" />}
                    onClick={() => void handleTestMetaConnection()}
                  >
                    {language === 'ar' ? 'اختبار الإعداد' : 'Test setup'}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={metaSaving}
                    disabled={metaTesting}
                    icon={<ShieldCheck className="w-4 h-4" />}
                  >
                    {language === 'ar' ? 'حفظ الإعدادات المشفرة' : 'Save Configuration'}
                  </Button>
                </div>
              </form>
            </Card>

            {/* Instructions Panel */}
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
                <HelpCircle className="w-4 h-4 text-[#1877F2]" />
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'دليل استخراج إعدادات Meta Developers'
                    : 'Where to Obtain Meta Credentials'}
                </h3>
              </div>

              <ol className="space-y-3 text-xs text-[#667085] dark:text-[#A8B3C7] list-decimal list-inside leading-relaxed">
                <li>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    Meta App ID & App Secret:
                  </strong>{' '}
                  {language === 'ar'
                    ? 'افتح لوحة تطبيقك في developers.facebook.com ← App Settings ← Basic ← انسخ App ID و App Secret.'
                    : 'Open your app in developers.facebook.com > App Settings > Basic and copy App ID and App Secret.'}
                </li>
                <li>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    Valid OAuth Redirect URIs:
                  </strong>{' '}
                  {language === 'ar'
                    ? 'أضف منتج Facebook Login for Business ← Settings ← الصق رابط OAuth Redirect URI المعروض هنا في Valid OAuth Redirect URIs.'
                    : 'Under Facebook Login for Business > Settings, add the OAuth Redirect URI shown on the left to Valid OAuth Redirect URIs.'}
                </li>
                <li>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    Messenger Webhooks:
                  </strong>{' '}
                  {language === 'ar'
                    ? 'من Messenger ← Messenger API Settings ← Webhooks أدخل Webhook Callback URL ونفس Meta Webhook Verify Token الذي حفظته هنا، ثم اشترك في حقول messages و messaging_postbacks.'
                    : 'In Messenger > Messenger API Settings > Webhooks, enter the Webhook Callback URL and the exact Webhook Verify Token saved here, then subscribe to messages and messaging_postbacks.'}
                </li>
                <li>
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'وضع الاختبار مقابل النشر العام:' : 'Dev Testers vs App Review:'}
                  </strong>{' '}
                  {language === 'ar'
                    ? 'في وضع Development يمكنك الربط والاختبار فوراً لحسابات المشرفين/المختبرين (App Roles). لاستخدام جميع المتاجر العامة في Live Mode يلزم اجتياز Meta App Review لصلاحيات pages_show_list و pages_messaging و pages_manage_metadata و pages_read_engagement.'
                    : 'In Development Mode, app admins/testers can connect immediately. Public store owners in Live Mode require Meta App Review approval for pages_show_list, pages_messaging, pages_manage_metadata, and pages_read_engagement.'}
                </li>
              </ol>

              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] hover:underline pt-1"
              >
                <span>developers.facebook.com/apps</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </Card>
          </div>
        </div>
      )}

      {/* ── TAB 8: USAGE & LIMITS ────────────────────────────────────────────── */}
      {activeTab === 'usage_limits' && (
        <Card padding="lg" className="space-y-4">
          <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'حدود واستهلاك الذكاء الاصطناعي للمتاجر' : 'AI Quota Usage & Plan Enforcement'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'يتم تطبيق حدود الاستهلاك مباشرة على الخادم الخلفي لمنع التجاوزات وحماية حصص الذكاء المجاني للمنصة.'
              : 'Backend-enforced token and message quotas per business based on their active plan.'}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Free Plan Limits</div>
              <div className="text-lg font-bold text-[#121A2D] dark:text-[#F8FAFC]">100 msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 15 msgs/day · 25 active chats</div>
            </Card>
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Starter Plan Limits</div>
              <div className="text-lg font-bold text-[#121A2D] dark:text-[#F8FAFC]">1,000 msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 50 msgs/day · 100 active chats</div>
            </Card>
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Pro / Business Limits</div>
              <div className="text-lg font-bold text-[#214FD8]">5,000+ msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 200 - 1,000 msgs/day · Advanced AI enabled</div>
            </Card>
          </div>
        </Card>
      )}

      {/* ── TAB 9: SYSTEM HEALTH ─────────────────────────────────────────────── */}
      {activeTab === 'system_health' && (
        <div className="space-y-5">
          <FirebaseDiagnosticsCard
            language={language}
            authMode={adminProfile ? 'firebase' : 'unauthenticated'}
            authEmail={adminProfile?.email}
            getIdToken={getIdToken}
            systemHealth={systemHealth}
            onHealthUpdated={loadSystemHealth}
          />
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'تشخيص النظام الحقيقي (8 مجالات تشغيلية)'
                    : 'Live Platform & Infrastructure Health (8 Domains)'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {systemHealth
                    ? `${language === 'ar' ? 'آخر فحص فعلي:' : 'Last live check:'} ${new Date(systemHealth.checkedAt).toLocaleString()} · Runtime: ${systemHealth.runtime}`
                    : language === 'ar'
                    ? 'جاري انتظار تقرير الفحص الفعلي من الخادم...'
                    : 'Waiting for real telemetry from /api/admin/system-health...'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {systemHealth && (
                  <StatusLabel
                    tone={
                      systemHealth.overallStatus === 'healthy'
                        ? 'success'
                        : systemHealth.overallStatus === 'error'
                        ? 'danger'
                        : 'warning'
                    }
                    label={systemHealth.overallStatus.toUpperCase()}
                  />
                )}
                <Button
                  size="sm"
                  variant="outline"
                  loading={refreshingHealth}
                  onClick={() => void loadSystemHealth()}
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  {language === 'ar' ? 'تحديث الفحص' : 'Refresh Health'}
                </Button>
              </div>
            </div>

            {(() => {
              const toneOf = (s?: string): 'success' | 'warning' | 'danger' | 'neutral' =>
                s === 'healthy'
                  ? 'success'
                  : s === 'degraded' || s === 'warning' || s === 'partial'
                  ? 'warning'
                  : s === 'error' || s === 'unavailable' || s === 'unconfigured'
                  ? 'danger'
                  : 'neutral';
              const items = systemHealth
                ? [
                    {
                      title: '1. Firebase Auth & JWT',
                      status: systemHealth.firebaseAuth.status,
                      detail: `Project: ${systemHealth.firebaseAuth.activeProjectId} · Mode: ${systemHealth.firebaseAuth.jwtVerificationMode} · Google Certs: ${systemHealth.firebaseAuth.googleCertsReachable ? 'Reachable' : 'Unreachable'}`,
                    },
                    {
                      title: '2. Firestore Server Auth',
                      status: systemHealth.firestoreServer.status,
                      detail: (() => {
                        const fs = systemHealth.firestoreServer;
                        if (!fs.configured) {
                          return fs.error || `Missing binding: ${(fs.missingSecrets ?? []).join(', ') || 'FIRESTORE_GCP'}`;
                        }
                        const authText = fs.authenticationVerified
                          ? language === 'ar' ? 'مُتحققة' : language === 'fr' ? 'Vérifiée' : 'Verified'
                          : language === 'ar' ? 'غير مُتحققة بعد' : language === 'fr' ? 'Non vérifiée' : 'Not verified yet';
                        const lastSuccess = fs.lastSuccessfulProbeAt
                          ? ` · Last success: ${new Date(fs.lastSuccessfulProbeAt).toLocaleString()}`
                          : '';
                        return `Method: ${fs.authMethod === 'direct_wif' ? 'Direct WIF' : fs.authMethod} · Provider: Cloudflare Federated Credentials · Project: ${fs.projectId} · DB: ${fs.databaseId} · Auth: ${authText}${lastSuccess}${fs.error ? ` — ${fs.error}` : ''}`;
                      })(),
                    },
                    {
                      title: '3. Database Persistence Probe',
                      status: !systemHealth.databaseProbe.configured
                        ? 'unconfigured'
                        : systemHealth.databaseProbe.tested
                        ? systemHealth.databaseProbe.ok
                          ? 'healthy'
                          : 'error'
                        : 'warning',
                      detail: systemHealth.databaseProbe.tested
                        ? `Auth: ${systemHealth.databaseProbe.authOk ? 'OK' : 'FAIL'} · Write: ${systemHealth.databaseProbe.writeOk ? 'OK' : 'FAIL'} · Read: ${systemHealth.databaseProbe.readOk ? 'OK' : 'FAIL'} · Delete: ${systemHealth.databaseProbe.deleteOk ? 'OK' : 'FAIL'}${systemHealth.databaseProbe.latencyMs ? ` (${systemHealth.databaseProbe.latencyMs}ms)` : ''}${systemHealth.databaseProbe.lastSuccessAt ? ` · Last success: ${new Date(systemHealth.databaseProbe.lastSuccessAt).toLocaleString()}` : ' · Last success: N/A'}${systemHealth.databaseProbe.error ? ` — ${systemHealth.databaseProbe.error}` : ''}`
                        : systemHealth.databaseProbe.error || 'Not tested yet — run the Live Server DB Test above.',
                    },
                    {
                      title: '4. AI Providers & Vault Crypto',
                      status: systemHealth.aiProviders.status,
                      detail: `Vault Key Valid: ${systemHealth.aiProviders.encryptionSecretValid ? 'Yes' : 'No'} · Gemini Env: ${systemHealth.aiProviders.geminiEnvConfigured ? 'Configured' : 'Not set'} · Connected: ${systemHealth.aiProviders.connectedProviders}/${systemHealth.aiProviders.enabledProviders} · Avg: ${systemHealth.aiProviders.avgLatencyMs !== null ? `${systemHealth.aiProviders.avgLatencyMs}ms` : 'N/A'} (${systemHealth.aiProviders.successRate !== null ? `${systemHealth.aiProviders.successRate}%` : 'N/A'})`,
                    },
                    {
                      title: '5. Meta Graph & OAuth',
                      status: systemHealth.metaIntegration.status,
                      detail: `Config: ${systemHealth.metaIntegration.configStatus} · App ID: ${systemHealth.metaIntegration.hasAppId ? 'Set' : 'Missing'} · Secret: ${systemHealth.metaIntegration.hasAppSecret ? 'Set' : 'Missing'} · ${systemHealth.metaIntegration.graphApiVersion}${systemHealth.metaIntegration.error ? ` — ${systemHealth.metaIntegration.error}` : ''}`,
                    },
                    {
                      title: '6. Subscription Persistence',
                      status: systemHealth.subscriptionSystem.status,
                      detail: `Store: ${systemHealth.subscriptionSystem.persistenceMode} · Plans: ${systemHealth.subscriptionSystem.enabledPlansCount}/${systemHealth.subscriptionSystem.plansCount} active · Payment Setup: ${systemHealth.subscriptionSystem.paymentInstructionsConfigured ? 'Set' : 'Pending'}${systemHealth.subscriptionSystem.error ? ` — ${systemHealth.subscriptionSystem.error}` : ''}`,
                    },
                    {
                      title: '7. Webhooks & Signatures',
                      status: systemHealth.webhooks.status,
                      detail: `Verify Token: ${systemHealth.webhooks.verifyTokenConfigured ? 'Set' : 'Missing'} · HMAC Secret: ${systemHealth.webhooks.appSecretConfigured ? 'Set' : 'Missing'} · Pages: ${systemHealth.webhooks.connectedPagesCount} connected`,
                    },
                    {
                      title: '8. Worker Environment Secrets',
                      status: systemHealth.workerEnv.status,
                      detail:
                        systemHealth.workerEnv.missingCriticalSecrets.length === 0
                          ? 'All critical Worker secrets present.'
                          : `Missing critical secrets: ${systemHealth.workerEnv.missingCriticalSecrets.join(', ')}`,
                    },
                  ]
                : [];

              return items.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'لم يتم استلام تقرير /api/admin/system-health بعد. اضغط "تحديث الفحص".'
                    : 'No system health telemetry loaded yet. Click "Refresh Health".'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {items.map((item) => (
                    <div
                      key={item.title}
                      className="p-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#162032] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                          {item.title}
                        </span>
                        <StatusLabel
                          tone={toneOf(item.status)}
                          label={item.status.toUpperCase()}
                        />
                      </div>
                      <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] leading-relaxed break-words">
                        {item.detail}
                      </p>
                    </div>
                  ))}
                </div>
              );
            })()}

            {systemHealth && (
              <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#214FD8]" />
                    {language === 'ar'
                      ? 'حالة متغيرات وأسرار الخادم (بدون عرض القيم)'
                      : 'Worker Environment Variables & Secrets Checklist (Values Never Exposed)'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {systemHealth.workerEnv.variables.map((v) => (
                    <div
                      key={v.name}
                      className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#263247] flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-bold text-[#121A2D] dark:text-[#F8FAFC] truncate">
                          {v.name}
                        </div>
                        <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7]">
                          {(v.classification || (v.required ? 'core_required' : 'optional')).replace(/_/g, ' ')} · {v.note}
                        </div>
                      </div>
                      <StatusLabel
                        tone={v.configured ? 'success' : v.required ? 'danger' : 'neutral'}
                        label={v.configured ? 'SET' : 'MISSING'}
                      />
                    </div>
                  ))}
                </div>
                {systemHealth.workerEnv.missingCriticalSecrets.length > 0 && (
                  <div className="p-3 rounded-xl border border-[#F5A623]/40 bg-[#FFFBEB] dark:bg-[#2A1F0B] text-xs space-y-1.5">
                    <div className="font-bold text-[#92400E] dark:text-[#FCD34D] flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5" />
                      {language === 'ar'
                        ? 'أوامر Cloudflare Workers المطلوبة لتكوين الأسرار المفقودة:'
                        : 'Required Cloudflare Worker Secret Commands:'}
                    </div>
                    <pre className="p-2.5 rounded-lg bg-[#0B1220] text-[#E2E8F0] font-mono text-[11px] overflow-x-auto">
                      {systemHealth.workerEnv.missingCriticalSecrets
                        .map((secretName) => `npx wrangler secret put ${secretName}`)
                        .join('\n')}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Configuration Validator Checklist */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'قائمة التحقق من الإعدادات (مُهيأ ≠ مُختبر)'
                    : 'Configuration Checklist (Configured ≠ Tested)'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'يفصل هذا الفحص بين وجود القيمة، والقيمة غير الصالحة، وفشل الاتصال، والاتصال المُتحقق منه فعلياً.'
                    : 'Separates a stored value from an invalid value, a failed connection, and a real verified connection.'}
                </p>
              </div>
              {systemHealth?.configurationChecklist && (
                <StatusLabel
                  tone={
                    systemHealth.configurationChecklist.overallStatus === 'ready'
                      ? 'success'
                      : systemHealth.configurationChecklist.overallStatus === 'blocked'
                      ? 'danger'
                      : 'warning'
                  }
                  label={systemHealth.configurationChecklist.overallStatus.toUpperCase()}
                />
              )}
            </div>
            {!systemHealth?.configurationChecklist ? (
              <div className="text-xs text-[#667085]">
                {language === 'ar'
                  ? 'اضغط "تحديث الفحص" لتحميل قائمة التحقق.'
                  : 'Click "Refresh Health" to load the configuration checklist.'}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono-num">
                  {(
                    [
                      ['verified', 'VERIFIED', 'success'],
                      ['configured', 'CONFIGURED (NOT TESTED)', 'warning'],
                      ['missing', 'MISSING', 'danger'],
                      ['invalid', 'INVALID', 'danger'],
                      ['connection_failed', 'CONNECTION FAILED', 'danger'],
                      ['not_required', 'NOT REQUIRED', 'neutral'],
                    ] as Array<[keyof typeof systemHealth.configurationChecklist.counts, string, 'success' | 'warning' | 'danger' | 'neutral']>
                  ).map(([key, label, tone]) => (
                    <StatusLabel
                      key={key}
                      tone={tone}
                      label={`${label}: ${systemHealth.configurationChecklist.counts[key] || 0}`}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  {systemHealth.configurationChecklist.items.map((check) => (
                    <div
                      key={check.id}
                      className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#162032] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">{check.label}</div>
                          <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7]">
                            {check.category.replace(/_/g, ' ')}
                            {check.envVars.length > 0 ? ` · ${check.envVars.join(', ')}` : ''}
                          </div>
                        </div>
                        <StatusLabel
                          tone={
                            check.status === 'verified'
                              ? 'success'
                              : check.status === 'configured'
                              ? 'warning'
                              : check.status === 'missing' ||
                                check.status === 'invalid' ||
                                check.status === 'connection_failed'
                              ? 'danger'
                              : 'neutral'
                          }
                          label={
                            check.status === 'configured'
                              ? 'CONFIGURED · NOT TESTED'
                              : check.status === 'connection_failed'
                              ? 'CONNECTION FAILED'
                              : check.status.replace(/_/g, ' ').toUpperCase()
                          }
                        />
                      </div>
                      <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] leading-relaxed break-words">
                        {check.detail}
                      </p>
                      {check.fix && (
                        <p className="text-[11px] text-[#92400E] dark:text-[#FCD34D] leading-relaxed">
                          {language === 'ar' ? 'الإصلاح: ' : 'Fix: '}
                          {check.fix}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>

          {/* AI Provider Latency & Error Summary */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'زمن استجابة مزودي الذكاء الاصطناعي' : 'AI Provider Latency & Reliability'}
              </h3>
              <span className="text-xs text-[#667085] font-mono-num">
                {aiLatencyStats?.totalRecorded ?? 0} sampled calls
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032]">
                <div className="text-[#667085]">Avg Latency</div>
                <div className="text-lg font-bold font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                  {aiLatencyStats && aiLatencyStats.totalRecorded > 0 ? `${aiLatencyStats.avgLatencyMs} ms` : 'N/A'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032]">
                <div className="text-[#667085]">P95 Latency</div>
                <div className="text-lg font-bold font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">
                  {aiLatencyStats && aiLatencyStats.totalRecorded > 0 ? `${aiLatencyStats.p95LatencyMs} ms` : 'N/A'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032]">
                <div className="text-[#667085]">Success Rate</div>
                <div className="text-lg font-bold font-mono-num text-[#16A36A]">
                  {aiLatencyStats && aiLatencyStats.totalRecorded > 0 ? `${aiLatencyStats.successRate}%` : 'N/A'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032]">
                <div className="text-[#667085]">24h Requests</div>
                <div className="text-lg font-bold font-mono-num text-[#214FD8]">
                  {stats?.totalAiRequests24h ?? 0}
                </div>
              </div>
            </div>
          </Card>

          {/* Connected Facebook Pages & Messenger Status */}
          {adminProfile?.isSuperAdmin && (
            <Card padding="lg" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'صفحات فيسبوك المتصلة وحالة Messenger'
                    : 'Connected Facebook Pages & Messenger Status'}
                </h3>
                <span className="text-xs font-mono-num text-[#667085]">
                  {messengerStores.length} connected
                </span>
              </div>
              <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
                <table className="w-full min-w-[640px] text-xs text-start">
                  <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                    <tr>
                      <th className="p-3 text-start">Page</th>
                      <th className="p-3 text-start">Business ID</th>
                      <th className="p-3 text-start">Token</th>
                      <th className="p-3 text-start">Webhook</th>
                      <th className="p-3 text-start">AI Auto-Reply</th>
                      <th className="p-3 text-start">Conversations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                    {messengerStores.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-[#667085]">
                          {language === 'ar'
                            ? 'لا توجد صفحات فيسبوك مربوطة حالياً.'
                            : 'No Facebook Pages connected yet.'}
                        </td>
                      </tr>
                    ) : (
                      messengerStores.map((ms) => (
                        <tr key={`${ms.businessId}_${ms.pageId}`}>
                          <td className="p-3 font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                            {ms.accountName}
                            <div className="text-[10px] text-[#667085] font-mono-num">ID: {ms.pageId}</div>
                          </td>
                          <td className="p-3 font-mono-num text-[#667085]">{ms.businessId}</td>
                          <td className="p-3">
                            <StatusLabel
                              label={ms.tokenStatus || 'unknown'}
                              tone={ms.tokenStatus === 'valid' ? 'success' : 'warning'}
                            />
                          </td>
                          <td className="p-3">
                            <StatusLabel
                              label={ms.webhookVerified ? 'Verified' : 'Pending'}
                              tone={ms.webhookVerified ? 'success' : 'neutral'}
                            />
                          </td>
                          <td className="p-3">
                            {ms.aiAutoReplyEnabled ? 'Enabled' : 'Paused'}
                          </td>
                          <td className="p-3 font-mono-num">{ms.conversationCount}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ── TAB 10: AUDIT LOGS ───────────────────────────────────────────────── */}
      {activeTab === 'audit_logs' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'سجلات تدقيق المشرفين (Immutable Audit Logs)' : 'Administrator Audit Trail'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'تسجيل دقيق وغير قابل للتعديل لجميع العمليات الحساسة (تفعيل الاشتراكات، تغيير الباقات، وتجميد الحسابات).'
                  : 'Immutable security log of all sensitive admin mutations and approvals.'}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[680px] text-xs text-start">
              <thead className="bg-[#F8FAFC] dark:bg-[#162032] border-b border-[#E5E7EB] dark:border-[#263247] text-[#667085]">
                <tr>
                  <th className="p-3 text-start">Timestamp</th>
                  <th className="p-3 text-start">Admin</th>
                  <th className="p-3 text-start">Action</th>
                  <th className="p-3 text-start">Target</th>
                  <th className="p-3 text-start">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-[#667085]">
                      No audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="p-3 font-mono-num text-[#667085]">
                        {new Date(l.timestamp).toLocaleString()}
                      </td>
                      <td className="p-3 font-medium text-[#121A2D] dark:text-[#F8FAFC]">
                        {l.adminEmail}
                      </td>
                      <td className="p-3">
                        <span className="font-mono-num px-2 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] font-bold text-[#214FD8]">
                          {l.action}
                        </span>
                      </td>
                      <td className="p-3 text-[#667085]">
                        {l.targetType}: {l.targetName || l.targetId}
                      </td>
                      <td className="p-3 text-[#121A2D] dark:text-[#F8FAFC]">
                        {l.details}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ── TAB 11: ADMIN SETTINGS & TEAM ─────────────────────────────────────── */}
      {activeTab === 'admin_settings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'فريق المشرفين المصرح لهم' : 'Authorized Platform Administrators'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'فقط المشرف العام (Super Admin) يملك حق منح أو إلغاء صلاحيات الإدارة.'
                    : 'Only Super Admin can grant or revoke administrative roles.'}
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => setGrantModalOpen(true)}
              >
                {language === 'ar' ? 'إضافة مشرف' : 'Add Admin'}
              </Button>
            </div>

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
              {adminRoles.map((admin) => (
                <div key={admin.uid} className="py-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">{admin.email}</div>
                    <div className="text-[11px] text-[#667085]">
                      Role: <strong>{admin.role}</strong> · Granted: {new Date(admin.grantedAt).toLocaleDateString()}
                    </div>
                  </div>
                  {admin.email !== adminProfile?.email && admin.email !== 'ramimc679@gmail.com' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[#E5484D]"
                      onClick={() => handleRevokeAdmin(admin)}
                    >
                      {language === 'ar' ? 'إلغاء الصلاحية' : 'Revoke'}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'إعدادات الأمان وبيئة الخادم' : 'Security & Bootstrap Secret'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
              {language === 'ar'
                ? 'يتم تعيين حساب المشرف العام عبر المتغيرات البيئية مثل SUPER_ADMIN_EMAIL و SUPER_ADMIN_BOOTSTRAP_SECRET لمنع أي تسجيل عام غير مصرح به.'
                : 'Super Admin privileges are secured by server-side verification using SUPER_ADMIN_EMAIL and bootstrap secrets.'}
            </p>
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] space-y-1.5 text-xs">
              <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                Environment Variables Status (Live Backend Check):
              </div>
              {(['SUPER_ADMIN_EMAIL', 'ADMIN_EMAILS', 'FIRESTORE_GCP', 'API_KEY_ENCRYPTION_SECRET'] as const).map(
                (varName) => {
                  const found = systemHealth?.workerEnv.variables.find((v) => v.name === varName);
                  const isSet = found?.configured ?? false;
                  return (
                    <div key={varName} className="text-[#667085] flex items-center justify-between">
                      <span>{varName}:</span>
                      <span
                        className={`font-mono-num font-semibold ${
                          !systemHealth
                            ? 'text-[#667085]'
                            : isSet
                            ? 'text-[#16A36A]'
                            : 'text-[#E5484D]'
                        }`}
                      >
                        {!systemHealth ? 'Checking...' : isSet ? 'Set' : 'Missing'}
                      </span>
                    </div>
                  );
                }
              )}
              <div className="text-[#667085] flex items-center justify-between">
                <span>Vault Encryption (AES-256-GCM):</span>
                <span
                  className={`font-mono-num font-semibold ${
                    !systemHealth
                      ? 'text-[#667085]'
                      : systemHealth.aiProviders.encryptionSecretValid
                      ? 'text-[#16A36A]'
                      : 'text-[#E5484D]'
                  }`}
                >
                  {!systemHealth
                    ? 'Checking...'
                    : systemHealth.aiProviders.encryptionSecretValid
                    ? 'Active (>=32 bytes)'
                    : 'Not Configured / Invalid'}
                </span>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ── MODALS ───────────────────────────────────────────────────────────── */}

      {/* View Payment Proof Modal */}
      {proofModalRequest && (
        <Modal
          open={true}
          onClose={() => setProofModalRequest(null)}
          title={language === 'ar' ? 'معاينة إثبات الدفع' : 'Payment Proof Verification'}
          maxWidthClass="max-w-2xl"
        >
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] flex justify-between text-xs">
              <div>
                <span className="text-[#667085]">Store:</span>{' '}
                <strong>{proofModalRequest.businessName}</strong>
              </div>
              <div>
                <span className="text-[#667085]">Plan:</span>{' '}
                <strong className="text-[#214FD8]">{proofModalRequest.planName}</strong>
              </div>
              <div>
                <span className="text-[#667085]">Amount:</span>{' '}
                <strong className="font-mono-num">{proofModalRequest.amount} {proofModalRequest.currency}</strong>
              </div>
            </div>

            {proofModalRequest.proofData ? (
              <div className="border border-[#E5E7EB] dark:border-[#263247] rounded-xl overflow-hidden bg-black/5 dark:bg-black/20 max-h-[420px] flex items-center justify-center p-2">
                {proofModalRequest.proofData.startsWith('data:image') ||
                proofModalRequest.proofData.startsWith('http') ? (
                  <img
                    src={proofModalRequest.proofData}
                    alt="Payment receipt proof"
                    className="max-h-[380px] max-w-full object-contain rounded-lg shadow-sm"
                  />
                ) : (
                  <div className="p-6 text-center text-xs text-[#667085]">
                    Document format: {proofModalRequest.proofFileName || 'Receipt'}.
                  </div>
                )}
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-[#667085]">No proof attached.</div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setProofModalRequest(null)}>
                {language === 'ar' ? 'إغلاق' : 'Close'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Approval Confirmation Modal */}
      {approvalModalRequest && (
        <Modal
          open={true}
          onClose={() => setApprovalModalRequest(null)}
          title={language === 'ar' ? 'تأكيد تفعيل الاشتراك' : 'Approve & Activate Subscription'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
              {language === 'ar'
                ? `سيتم تفعيل باقة "${approvalModalRequest.planName}" لمتجر "${approvalModalRequest.businessName}" بمبلغ ${approvalModalRequest.amount} ${approvalModalRequest.currency}.`
                : `Activate "${approvalModalRequest.planName}" for "${approvalModalRequest.businessName}" (${approvalModalRequest.amount} ${approvalModalRequest.currency}).`}
            </p>

            <InputField
              label={language === 'ar' ? 'مدة الصلاحية بالأيام' : 'Validity Duration (Days)'}
              type="number"
              value={approvalDuration}
              onChange={(e) => setApprovalDuration(Number(e.target.value) || 30)}
            />

            <InputField
              label={language === 'ar' ? 'ملاحظة إدارية داخلية (اختياري)' : 'Internal Admin Notes'}
              placeholder="e.g. Verified via CCP transaction #12345"
              value={approvalNotes}
              onChange={(e) => setApprovalNotes(e.target.value)}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setApprovalModalRequest(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant="primary"
                loading={actionBusy}
                icon={<Check className="w-4 h-4" />}
                onClick={handleApprovePayment}
              >
                {language === 'ar' ? 'تأكيد وتفعيل الآن' : 'Confirm & Activate'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Rejection Modal */}
      {rejectionModalRequest && (
        <Modal
          open={true}
          onClose={() => setRejectionModalRequest(null)}
          title={language === 'ar' ? 'رفض طلب الدفع' : 'Reject Payment Request'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <InputField
              label={language === 'ar' ? 'سبب الرفض (سيظهر للمشترك)' : 'Rejection Reason'}
              placeholder="e.g. Receipt image unreadable / amount does not match"
              value={rejectionNotes}
              onChange={(e) => setRejectionNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setRejectionModalRequest(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant="danger"
                loading={actionBusy}
                onClick={handleRejectPayment}
              >
                {language === 'ar' ? 'تأكيد الرفض' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Edit / Create Plan Modal */}
      {planModalOpen && editingPlan && (
        <Modal
          open={true}
          onClose={() => setPlanModalOpen(false)}
          title={language === 'ar' ? 'تعديل باقة الاشتراك' : 'Subscription Plan Editor'}
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={handleSavePlan} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <InputField
                label="Plan ID"
                value={editingPlan.id || ''}
                onChange={(e) => setEditingPlan({ ...editingPlan, id: e.target.value })}
                disabled={Boolean(plans.find((p) => p.id === editingPlan.id))}
              />
              <InputField
                label="Plan Name"
                value={editingPlan.name || ''}
                onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
              />
            </div>

            <InputField
              label="Description"
              value={editingPlan.description || ''}
              onChange={(e) => setEditingPlan({ ...editingPlan, description: e.target.value })}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <InputField
                label="Monthly Price (DZD)"
                type="number"
                value={editingPlan.priceMonthly ?? 0}
                onChange={(e) => setEditingPlan({ ...editingPlan, priceMonthly: Number(e.target.value) })}
              />
              <InputField
                label="Yearly Price (DZD)"
                type="number"
                value={editingPlan.priceYearly ?? 0}
                onChange={(e) => setEditingPlan({ ...editingPlan, priceYearly: Number(e.target.value) })}
              />
              <InputField
                label="Duration (Days)"
                type="number"
                value={editingPlan.durationDays ?? 30}
                onChange={(e) => setEditingPlan({ ...editingPlan, durationDays: Number(e.target.value) })}
              />
            </div>

            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] space-y-3">
              <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">AI & Catalog Limits</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <InputField
                  label="Monthly AI Msgs (-1 for unlimited)"
                  type="number"
                  value={editingPlan.aiLimits?.messagesPerMonth ?? 1000}
                  onChange={(e) =>
                    setEditingPlan({
                      ...editingPlan,
                      aiLimits: {
                        ...editingPlan.aiLimits!,
                        messagesPerMonth: Number(e.target.value),
                      },
                    })
                  }
                />
                <InputField
                  label="Daily AI Limit"
                  type="number"
                  value={editingPlan.aiLimits?.dailyUsageLimit ?? 50}
                  onChange={(e) =>
                    setEditingPlan({
                      ...editingPlan,
                      aiLimits: {
                        ...editingPlan.aiLimits!,
                        dailyUsageLimit: Number(e.target.value),
                      },
                    })
                  }
                />
                <InputField
                  label="Product Limit (-1 for unlimited)"
                  type="number"
                  value={editingPlan.productLimit ?? 100}
                  onChange={(e) => setEditingPlan({ ...editingPlan, productLimit: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <ToggleSwitch
                checked={editingPlan.enabled ?? true}
                onChange={(checked) => setEditingPlan({ ...editingPlan, enabled: checked })}
                label="Plan Enabled for Customers"
              />
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setPlanModalOpen(false)}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit" loading={actionBusy}>
                  Save Plan
                </Button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* User Suspension Modal */}
      {userActionModal && (
        <Modal
          open={true}
          onClose={() => setUserActionModal(null)}
          title={
            userActionModal.targetStatus === 'suspended'
              ? language === 'ar' ? 'إيقاف حساب المستخدم' : 'Suspend User Account'
              : language === 'ar' ? 'إعادة تفعيل الحساب' : 'Reactivate User Account'
          }
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {userActionModal.targetStatus === 'suspended'
                ? language === 'ar'
                  ? `هل أنت متأكد من إيقاف حساب "${userActionModal.user.email}"؟ ستبقى جميع بيانات المتاجر والطلبات محفوظة بالكامل وسيتمكن المالك من الدخول للاشتراك والتواصل مع الدعم.`
                  : `Are you sure you want to suspend "${userActionModal.user.email}"? All store data remains completely preserved.`
                : language === 'ar'
                ? `إعادة تفعيل حساب "${userActionModal.user.email}" وإلغاء القيود؟`
                : `Reactivate account "${userActionModal.user.email}"?`}
            </p>

            {userActionModal.targetStatus === 'suspended' && (
              <InputField
                label={language === 'ar' ? 'سبب الإيقاف' : 'Suspension Reason'}
                placeholder="e.g. Terms of Service violation"
                value={suspensionReason}
                onChange={(e) => setSuspensionReason(e.target.value)}
              />
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setUserActionModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant={userActionModal.targetStatus === 'suspended' ? 'danger' : 'primary'}
                loading={actionBusy}
                onClick={handleUpdateUserStatus}
              >
                {language === 'ar' ? 'تأكيد الإجراء' : 'Confirm Action'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Assign Plan Modal */}
      {assignSubModal && (
        <Modal
          open={true}
          onClose={() => setAssignSubModal(null)}
          title={language === 'ar' ? 'تعيين باقة لمتجر' : 'Assign Subscription Plan'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <SelectField
              label={language === 'ar' ? 'اختر الباقة' : 'Select Plan'}
              value={assignPlanId}
              onChange={(e) => setAssignPlanId(e.target.value)}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.priceMonthly} DZD/mo)
                </option>
              ))}
            </SelectField>

            <SelectField
              label={language === 'ar' ? 'الدورة' : 'Billing Cycle'}
              value={assignCycle}
              onChange={(e) => setAssignCycle(e.target.value as any)}
            >
              <option value="monthly">Monthly (30 Days)</option>
              <option value="yearly">Yearly (365 Days)</option>
            </SelectField>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setAssignSubModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button variant="primary" loading={actionBusy} onClick={handleAssignSubscription}>
                {language === 'ar' ? 'تفعيل الباقة للمتجر' : 'Activate Plan'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Extend Subscription Modal */}
      {extendSubModal && (
        <Modal
          open={true}
          onClose={() => setExtendSubModal(null)}
          title={language === 'ar' ? 'تمديد صلاحية الاشتراك' : 'Extend Subscription Duration'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? `تمديد اشتراك متجر "${extendSubModal.businessName}" (${extendSubModal.planName}).`
                : `Extend subscription for "${extendSubModal.businessName}".`}
            </p>
            <InputField
              label={language === 'ar' ? 'عدد الأيام الإضافية' : 'Additional Days'}
              type="number"
              value={extendDays}
              onChange={(e) => setExtendDays(Number(e.target.value) || 30)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setExtendSubModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button variant="primary" loading={actionBusy} onClick={handleExtendSubscription}>
                {language === 'ar' ? 'تمديد الصلاحية' : 'Extend'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Grant Admin Role Modal */}
      {grantModalOpen && (
        <Modal
          open={true}
          onClose={() => setGrantModalOpen(false)}
          title={language === 'ar' ? 'منح صلاحيات مشرف' : 'Grant Administrative Role'}
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleGrantAdmin} className="space-y-4">
            <InputField
              label="Admin Account Email"
              type="email"
              placeholder="admin@domain.com"
              value={grantEmail}
              onChange={(e) => setGrantEmail(e.target.value)}
              required
            />
            <SelectField
              label="Role Level"
              value={grantRole}
              onChange={(e) => setGrantRole(e.target.value as any)}
            >
              <option value="platform_admin">Platform Admin (AI & Tenants)</option>
              <option value="billing_admin">Billing Admin (Payments & Plans)</option>
              <option value="support_admin">Support Admin (User Management)</option>
              <option value="super_admin">Super Admin (Full Root Privileges)</option>
            </SelectField>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setGrantModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" loading={actionBusy}>
                Grant Privileges
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Business Suspension Modal */}
      {bizSuspendModal && (
        <Modal
          open={true}
          onClose={() => setBizSuspendModal(null)}
          title={language === 'ar' ? 'إيقاف المتجر مؤقتاً' : 'Suspend Store Temporarily'}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? `هل أنت متأكد من إيقاف متجر "${bizSuspendModal.businessName}"؟ ستبقى جميع المنتجات والطلبات والمحادثات محفوظة بالكامل.`
                : `Suspend "${bizSuspendModal.businessName}"? All store products, conversations, and orders remain intact.`}
            </p>
            <InputField
              label={language === 'ar' ? 'سبب الإيقاف المؤقت' : 'Suspension Reason'}
              placeholder="e.g. Payment overdue / Policy review"
              value={bizSuspendReason}
              onChange={(e) => setBizSuspendReason(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setBizSuspendModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button variant="danger" loading={actionBusy} onClick={handleSuspendBusinessConfirm}>
                {language === 'ar' ? 'تأكيد الإيقاف' : 'Confirm Suspend'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Review Activation Request Modal */}

      {reviewingActivation && (
        <Modal
          open={true}
          onClose={() => setReviewingActivation(null)}
          title={
            language === 'ar'
              ? 'مراجعة واعتماد طلب تفعيل المتجر'
              : 'Review Store Activation Request'
          }
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-[#121A2D] dark:text-[#F8FAFC]">
                  {reviewingActivation.stores?.name || `Store #${reviewingActivation.store_id.slice(0, 8)}`}
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#214FD8]/10 text-[#214FD8]">
                  {reviewingActivation.status}
                </span>
              </div>
              <div className="text-[#667085]">
                {language === 'ar' ? 'المالك:' : 'Owner:'}{' '}
                <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                  {reviewingActivation.profiles?.full_name || reviewingActivation.profiles?.email}
                </strong>{' '}
                ({reviewingActivation.profiles?.email})
              </div>
              {reviewingActivation.contact_phone && (
                <div className="text-[#667085]">
                  {language === 'ar' ? 'الهاتف:' : 'Phone:'} {reviewingActivation.contact_phone}
                </div>
              )}
              {reviewingActivation.commercial_register_number && (
                <div className="text-[#667085]">
                  {language === 'ar' ? 'السجل التجاري:' : 'Commercial Reg:'}{' '}
                  {reviewingActivation.commercial_register_number}
                </div>
              )}
              {reviewingActivation.tax_number && (
                <div className="text-[#667085]">
                  {language === 'ar' ? 'الرقم الجبائي NIF:' : 'Tax ID:'}{' '}
                  {reviewingActivation.tax_number}
                </div>
              )}
              {reviewingActivation.merchant_notes && (
                <div className="p-2 rounded bg-black/5 dark:bg-white/5 text-[11px]">
                  <strong>{language === 'ar' ? 'ملاحظة التاجر:' : 'Merchant Note:'}</strong>{' '}
                  {reviewingActivation.merchant_notes}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'القرار الإداري' : 'Administrative Decision'}
              </label>
              <select
                value={reviewActivationStatus}
                onChange={(e) => setReviewActivationStatus(e.target.value as any)}
                className="w-full text-xs p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] text-[#121A2D] dark:text-[#F8FAFC]"
              >
                <option value="APPROVED">{language === 'ar' ? 'اعتماد وتفعيل المتجر (APPROVED)' : 'Approve & Activate Store'}</option>
                <option value="UNDER_REVIEW">{language === 'ar' ? 'قيد المراجعة والتدقيق (UNDER_REVIEW)' : 'Mark Under Review'}</option>
                <option value="CONFIGURATION_REQUIRED">{language === 'ar' ? 'طلب استكمال بيانات المتجر (CONFIGURATION_REQUIRED)' : 'Request Additional Store Configuration'}</option>
                <option value="REJECTED">{language === 'ar' ? 'رفض الطلب (REJECTED)' : 'Reject Request'}</option>
                <option value="SUSPENDED">{language === 'ar' ? 'تعليق المتجر (SUSPENDED)' : 'Suspend Store'}</option>
              </select>
            </div>

            {reviewActivationStatus === 'APPROVED' && (
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
                <div>
                  <label className="block font-semibold mb-1 text-emerald-800 dark:text-emerald-200">
                    {language === 'ar' ? 'تعيين باقة الاشتراك' : 'Assign Subscription Plan'}
                  </label>
                  <select
                    value={reviewPlanId}
                    onChange={(e) => setReviewPlanId(e.target.value)}
                    className="w-full text-xs p-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-[#111C2E]"
                  >
                    <option value="free">Free Starter</option>
                    <option value="starter">Starter Pilot</option>
                    <option value="pro">Professional</option>
                    <option value="business">Enterprise Scale</option>
                  </select>
                </div>
                <div>
                  <InputField
                    label={language === 'ar' ? 'مدة الصلاحية (بالأيام)' : 'Duration (Days)'}
                    type="number"
                    value={reviewDurationDays}
                    onChange={(e) => setReviewDurationDays(Number(e.target.value) || 30)}
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block font-semibold mb-1 text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'ملاحظات الإدارة الخاصة (Private Admin Notes)' : 'Private Admin Notes'}
              </label>
              <textarea
                value={reviewAdminNotes}
                onChange={(e) => setReviewAdminNotes(e.target.value)}
                placeholder={
                  language === 'ar'
                    ? 'اكتب أي ملاحظات للتاجر أو لسجل المراجعة...'
                    : 'Notes visible to merchant or audit log...'
                }
                rows={3}
                className="w-full text-xs p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] text-[#121A2D] dark:text-[#F8FAFC]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setReviewingActivation(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant="primary"
                loading={reviewSubmitting}
                onClick={handleReviewActivation}
              >
                {language === 'ar' ? 'حفظ القرار' : 'Submit Review'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Meta Diagnostics Modal */}
      <MetaDiagnosticsModal
        isOpen={diagnosticsModalOpen}
        onClose={() => setDiagnosticsModalOpen(false)}
        language={language}
      />
    </div>
  );
};

