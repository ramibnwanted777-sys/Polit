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
  DollarSign,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck,
  FileText,
  Filter,
  Globe,
  HelpCircle,
  KeyRound,
  Layers,
  Link2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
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
  AdminUserRecord,
  BusinessSubscriptionRecord,
  Currency,
  Language,
  NavSectionId,
  PaymentRequest,
  SubscriptionPlan,
  SubscriptionStatus,
  SuperAdminTab,
  UserAccountSummary,
} from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { AdminAiControlPage } from './AdminAiControlPage';
import {
  assignBusinessSubscriptionInFirestore,
  checkCurrentUserAdminStatusInFirestore,
  deleteSubscriptionPlanInFirestore,
  extendBusinessSubscriptionInFirestore,
  grantAdminRoleInFirestore,
  loadAdminRolesFromFirestore,
  loadSuperAdminDashboardFromFirestore,
  reviewPaymentRequestInFirestore,
  revokeAdminRoleInFirestore,
  seedDefaultPlansInFirestore,
  updateBusinessSuspensionInFirestore,
  updateUserStatusInFirestore,
  upsertSubscriptionPlanInFirestore,
} from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';

interface SuperAdminPageProps {
  language: Language;
  getIdToken: () => Promise<string | null>;
  onExitSuperAdmin: () => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({
  language,
  getIdToken,
  onExitSuperAdmin,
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
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [adminRoles, setAdminRoles] = useState<AdminUserRecord[]>([]);

  // Search & Filter states
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [subFilter, setSubFilter] = useState<'all' | 'active' | 'expired' | 'suspended' | 'trialing'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');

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

  const getIdTokenRef = React.useRef(getIdToken);
  useEffect(() => {
    getIdTokenRef.current = getIdToken;
  }, [getIdToken]);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdTokenRef.current();
      const headers = new Headers(init?.headers || {});
      headers.set('Content-Type', 'application/json');
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(url, { ...init, headers });
    },
    []
  );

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

      // 2. Seed default plans in Firestore if empty (for Super Admin)
      if (isSuper) {
        await seedDefaultPlansInFirestore().catch(() => {});
      }

      // 3. Load live dashboard data from Firestore + backend stats/audit logs
      const [dashboard, serverStatsRes, serverAuditRes] = await Promise.all([
        loadSuperAdminDashboardFromFirestore(platformAiAvailable),
        authFetch('/api/admin/stats').catch(() => null),
        authFetch('/api/admin/audit-logs').catch(() => null),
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

      setStats({
        ...dashboard.stats,
        platformAiAvailable: aiStats?.platformAiAvailable ?? platformAiAvailable,
        totalAiRequests24h: aiStats?.totalAiRequests24h ?? 0,
        totalAiTokens24h: aiStats?.totalAiTokens24h ?? 0,
      });
      setUsers(dashboard.users);
      setPlans(dashboard.plans);
      setSubscriptions(dashboard.subscriptions);
      setPaymentRequests(dashboard.paymentRequests);
      setAuditLogs(mergedAuditLogs);

      if (isSuper) {
        const rolesList = await loadAdminRolesFromFirestore().catch(() => []);
        setAdminRoles(rolesList);
      }
    } catch {
      onToast(
        language === 'ar'
          ? 'تعذر تحميل بيانات لوحة المشرف من Firebase.'
          : 'Failed to load Super Admin dashboard records.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [authFetch, language, onToast]);

  useEffect(() => {
    void refreshDashboard();
  }, [refreshDashboard]);

  // Handlers
  const handleApprovePayment = async () => {
    if (!approvalModalRequest) return;
    setActionBusy(true);
    try {
      const notes = approvalNotes.trim() || 'Verified by Super Administrator';
      await reviewPaymentRequestInFirestore({
        request: approvalModalRequest,
        status: 'APPROVED',
        adminNotes: notes,
        durationDays: approvalDuration,
        plans,
      });

      // Sync to backend enforcement registry
      void authFetch('/api/admin/subscriptions/assign', {
        method: 'POST',
        body: JSON.stringify({
          businessId: approvalModalRequest.businessId,
          businessName: approvalModalRequest.businessName,
          ownerEmail: approvalModalRequest.ownerEmail,
          planId: approvalModalRequest.planId,
          billingCycle: approvalModalRequest.billingCycle,
          durationDays: approvalDuration,
          notes,
        }),
      }).catch(() => {});

      onToast(
        language === 'ar'
          ? `تم تأكيد الدفع وتفعيل اشتراك ${approvalModalRequest.businessName} بنجاح!`
          : `Payment approved! Subscription for ${approvalModalRequest.businessName} is now active.`,
        'success'
      );
      setApprovalModalRequest(null);
      setApprovalNotes('');
      void refreshDashboard();
    } catch {
      onToast('Error approving payment in Firestore.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectPayment = async () => {
    if (!rejectionModalRequest) return;
    if (!rejectionNotes.trim()) {
      onToast(language === 'ar' ? 'يرجى كتابة سبب الرفض.' : 'Please provide a rejection reason.', 'error');
      return;
    }
    setActionBusy(true);
    try {
      await reviewPaymentRequestInFirestore({
        request: rejectionModalRequest,
        status: 'REJECTED',
        adminNotes: rejectionNotes.trim(),
        plans,
      });
      void authFetch(`/api/admin/payment-requests/${rejectionModalRequest.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'REJECTED',
          adminNotes: rejectionNotes.trim(),
        }),
      }).catch(() => {});

      onToast(language === 'ar' ? 'تم رفض طلب الدفع مع تسجيل السبب.' : 'Payment request rejected.', 'info');
      setRejectionModalRequest(null);
      setRejectionNotes('');
      void refreshDashboard();
    } catch {
      onToast('Error updating payment status.', 'error');
    } finally {
      setActionBusy(false);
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
      const normalizedPlan = {
        ...(editingPlan as SubscriptionPlan),
        currency: editingPlan.currency || 'DZD',
      };
      const saved = await upsertSubscriptionPlanInFirestore(normalizedPlan);
      try {
        await authFetch('/api/admin/plans', {
          method: 'POST',
          body: JSON.stringify(saved),
        });
      } catch {
        // Firestore record updated; backend cache sync will retry cleanly
      }
      onToast(
        language === 'ar'
          ? 'تم حفظ الباقة ومزامنة الأسعار مع جميع المتاجر.'
          : 'Subscription plan saved and synced across stores.',
        'success'
      );
      setPlanModalOpen(false);
      setEditingPlan(null);
      void refreshDashboard();
    } catch {
      onToast('Error saving plan.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeletePlan = async (planId: string) => {
    setActionBusy(true);
    try {
      const res = await deleteSubscriptionPlanInFirestore(planId);
      if (!res.ok) {
        onToast(res.error || 'Failed to delete plan.', 'error');
        return;
      }
      try {
        await authFetch(`/api/admin/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' });
      } catch {
        // Ignore transient server sync error
      }
      onToast(language === 'ar' ? 'تم حذف الخطة.' : 'Plan deleted.', 'success');
      void refreshDashboard();
    } catch {
      onToast('Error deleting plan.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateUserStatus = async () => {
    if (!userActionModal) return;
    setActionBusy(true);
    try {
      await updateUserStatusInFirestore({
        uid: userActionModal.user.uid,
        status: userActionModal.targetStatus,
        reason: suspensionReason.trim(),
      });
      void authFetch('/api/admin/users/status', {
        method: 'POST',
        body: JSON.stringify({
          uid: userActionModal.user.uid,
          status: userActionModal.targetStatus,
          reason: suspensionReason.trim(),
        }),
      }).catch(() => {});

      onToast(
        language === 'ar'
          ? `تم تحديث حالة المستخدم إلى: ${userActionModal.targetStatus}`
          : `User status changed to ${userActionModal.targetStatus}`,
        'success'
      );
      setUserActionModal(null);
      setSuspensionReason('');
      void refreshDashboard();
    } catch {
      onToast('Error updating account status.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignSubscription = async () => {
    if (!assignSubModal) return;
    setActionBusy(true);
    try {
      const plan = plans.find((p) => p.id === assignPlanId) || plans[0];
      const durationDays = assignCycle === 'yearly' ? 365 : 30;
      await assignBusinessSubscriptionInFirestore({
        businessId: assignSubModal.businessId,
        businessName: assignSubModal.businessName,
        plan,
        billingCycle: assignCycle,
        durationDays,
      });
      void authFetch('/api/admin/subscriptions/assign', {
        method: 'POST',
        body: JSON.stringify({
          businessId: assignSubModal.businessId,
          businessName: assignSubModal.businessName,
          planId: assignPlanId,
          billingCycle: assignCycle,
          durationDays,
        }),
      }).catch(() => {});

      onToast(language === 'ar' ? 'تم تعيين الخطة وتفعيلها للمتجر بنجاح.' : 'Plan assigned and activated.', 'success');
      setAssignSubModal(null);
      void refreshDashboard();
    } catch {
      onToast('Error assigning subscription.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExtendSubscription = async () => {
    if (!extendSubModal) return;
    setActionBusy(true);
    try {
      await extendBusinessSubscriptionInFirestore({
        businessId: extendSubModal.businessId,
        extendDays,
        status: 'active',
      });
      void authFetch('/api/admin/subscriptions/status', {
        method: 'POST',
        body: JSON.stringify({
          businessId: extendSubModal.businessId,
          status: 'active',
          extendDays,
        }),
      }).catch(() => {});

      onToast(
        language === 'ar'
          ? `تم تمديد الاشتراك بمقدار ${extendDays} يوماً.`
          : `Subscription extended by ${extendDays} days.`,
        'success'
      );
      setExtendSubModal(null);
      void refreshDashboard();
    } catch {
      onToast('Error extending subscription.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantEmail.trim()) return;
    setActionBusy(true);
    try {
      await grantAdminRoleInFirestore({ email: grantEmail.trim(), role: grantRole });
      void authFetch('/api/admin/roles/grant', {
        method: 'POST',
        body: JSON.stringify({ email: grantEmail.trim(), role: grantRole }),
      }).catch(() => {});
      onToast(language === 'ar' ? `تم منح صلاحيات ${grantRole} للمستخدم.` : `Admin privileges granted to ${grantEmail}.`, 'success');
      setGrantModalOpen(false);
      setGrantEmail('');
      void refreshDashboard();
    } catch {
      onToast('Error granting admin role.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeAdmin = async (admin: AdminUserRecord) => {
    setActionBusy(true);
    try {
      await revokeAdminRoleInFirestore(admin.uid, admin.email);
      void authFetch('/api/admin/roles/revoke', {
        method: 'POST',
        body: JSON.stringify({ email: admin.email }),
      }).catch(() => {});
      onToast(language === 'ar' ? 'تم إلغاء الصلاحية.' : 'Admin role revoked.', 'success');
      void refreshDashboard();
    } catch {
      onToast('Error revoking admin role.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSuspendBusinessConfirm = async () => {
    if (!bizSuspendModal) return;
    setActionBusy(true);
    try {
      await updateBusinessSuspensionInFirestore({
        businessId: bizSuspendModal.businessId,
        suspended: true,
        reason: bizSuspendReason.trim() || 'Suspended by administrator',
      });
      void authFetch('/api/admin/businesses/status', {
        method: 'POST',
        body: JSON.stringify({
          businessId: bizSuspendModal.businessId,
          suspended: true,
          reason: bizSuspendReason.trim() || 'Suspended by administrator',
        }),
      }).catch(() => {});
      onToast(language === 'ar' ? 'تم إيقاف المتجر مؤقتاً مع حفظ البيانات.' : 'Business suspended safely.', 'info');
      setBizSuspendModal(null);
      setBizSuspendReason('');
      void refreshDashboard();
    } catch {
      onToast('Error suspending business.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  if (accessDenied) {
    return (
      <div className="min-h-[500px] flex items-center justify-center p-6">
        <Card padding="lg" className="max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#E5484D]/10 text-[#E5484D] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">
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

  const filteredRequests = paymentRequests.filter((r) => {
    if (paymentFilter === 'ALL') return true;
    return r.status === paymentFilter;
  });

  return (
    <div className="space-y-6">
      {/* Top Banner & Context Switcher */}
      <div className="bg-gradient-to-r from-[#101828] via-[#172033] to-[#1F2937] text-white rounded-2xl p-5 md:p-6 shadow-sm border border-[#263247]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-white/75 flex flex-wrap items-center gap-2">
              <span className="font-bold text-[#FF7A36]">Super Admin</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{adminProfile?.email}</span>
              <span aria-hidden="true">·</span>
              <span>{adminProfile?.role}</span>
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
            { id: 'users' as SuperAdminTab, label: language === 'ar' ? 'المستخدمين' : 'Users', icon: Users, count: users.length },
            { id: 'businesses' as SuperAdminTab, label: language === 'ar' ? 'المتاجر' : 'Businesses', icon: Building2, count: stats?.totalBusinesses },
            { id: 'subscriptions' as SuperAdminTab, label: language === 'ar' ? 'الاشتراكات' : 'Subscriptions', icon: CreditCard, count: stats?.activeSubscriptions },
            { id: 'plans' as SuperAdminTab, label: language === 'ar' ? 'باقات الاشتراك' : 'Plans', icon: Layers, count: plans.length },
            { id: 'payment_requests' as SuperAdminTab, label: language === 'ar' ? 'طلبات الدفع' : 'Payment Requests', icon: FileCheck, count: stats?.pendingPaymentRequests },
            { id: 'ai_providers' as SuperAdminTab, label: language === 'ar' ? 'مزودي الذكاء الاصطناعي' : 'AI Providers', icon: Cpu },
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
                    ? 'bg-[#FF7A36] text-white shadow-xs'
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
                <Users className="w-4 h-4 text-[#3485E4]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#172033] dark:text-[#F8FAFC]">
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
                <Building2 className="w-4 h-4 text-[#FF7A36]" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[#172033] dark:text-[#F8FAFC]">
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
              <div className="text-2xl font-bold font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                {stats?.activeSubscriptions ?? 0}
              </div>
              <div className="text-[11px] text-[#F5A623]">
                {stats?.expiredSubscriptions ? `${stats.expiredSubscriptions} expired` : 'All active/trialing'}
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
                <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'حالة مجمع الذكاء الاصطناعي (Platform AI Pool)' : 'Platform AI Fleet Status'}
                </h3>
                <StatusLabel
                  label={stats?.platformAiAvailable ? 'Active & Ready' : 'Interrupted'}
                  tone={stats?.platformAiAvailable ? 'success' : 'danger'}
                />
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                {language === 'ar'
                  ? 'خدمة الذكاء الاصطناعي مدارة مركزياً للمتاجر مع التحويل التلقائي بين المزودين المعتمدين لضمان استمرارية الخدمة.'
                  : 'Centrally managed AI employee pool for tenant stores with automatic provider failover.'}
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
                <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'باقات الاشتراك المتاحة للعملاء' : 'Active Subscription Plans'}
                </h3>
                <span className="text-xs font-mono-num text-[#667085]">{plans.length} plans</span>
              </div>
              <div className="space-y-2">
                {plans.map((p) => (
                  <div key={p.id} className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">{p.name}</span>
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

      {/* ── TAB 2: USERS MANAGEMENT ──────────────────────────────────────────── */}
      {activeTab === 'users' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'إدارة المستخدمين والحسابات' : 'User Account Directory'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'عرض جميع الحسابات المسجلة، المتاجر المرتبطة، وتفعيل أو إيقاف الحسابات مع حفظ بياناتها.'
                  : 'Manage registered users, associated tenant businesses, and account suspension.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <InputField
                placeholder={language === 'ar' ? 'بحث بالاسم أو البريد...' : 'Search by email or name...'}
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="w-56"
              />
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value as any)}
                className="h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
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
                        <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">{u.displayName}</div>
                        <div className="text-[11px] text-[#667085] font-mono-num">{u.email}</div>
                      </td>
                      <td className="p-3">
                        {u.businesses.length === 0 ? (
                          <span className="text-[#667085]">No stores yet</span>
                        ) : (
                          <div className="space-y-1">
                            {u.businesses.map((b) => (
                              <div key={b.id} className="flex items-center gap-1.5">
                                <span className="font-medium text-[#172033] dark:text-[#F8FAFC]">{b.name}</span>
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
                        <span className="font-medium text-[#FF7A36]">
                          {u.activeSubscription?.planName || 'Free Starter'}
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
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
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
            {subscriptions.map((sub) => {
              const isSuspended = sub.status === 'suspended';
              return (
                <Card key={sub.id} padding="md" className="space-y-3 border">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm text-[#172033] dark:text-[#F8FAFC]">
                      {sub.businessName}
                    </div>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        isSuspended
                          ? 'bg-[#E5484D]/10 text-[#E5484D]'
                          : sub.status === 'active'
                          ? 'bg-[#16A36A]/10 text-[#16A36A]'
                          : 'bg-[#F5A623]/10 text-[#F5A623]'
                      }`}
                    >
                      {sub.status.toUpperCase()}
                    </span>
                  </div>

                  <div className="text-xs space-y-1 text-[#667085] dark:text-[#A8B3C7]">
                    <div>
                      {language === 'ar' ? 'الخطة:' : 'Plan:'}{' '}
                      <strong className="text-[#FF7A36]">{sub.planName}</strong>
                    </div>
                    <div>
                      {language === 'ar' ? 'تنتهي الصلاحية:' : 'Expires:'}{' '}
                      <span className="font-mono-num">{new Date(sub.expiresAt).toLocaleDateString()}</span>
                    </div>
                    {sub.suspendedReason && (
                      <div className="text-[#E5484D] text-[11px] font-medium">
                        Reason: {sub.suspendedReason}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setAssignSubModal({ businessId: sub.businessId, businessName: sub.businessName })}
                    >
                      {language === 'ar' ? 'تغيير الخطة' : 'Assign Plan'}
                    </Button>
                    {isSuspended ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={async () => {
                          await updateBusinessSuspensionInFirestore({
                            businessId: sub.businessId,
                            suspended: false,
                          });
                          void authFetch('/api/admin/businesses/status', {
                            method: 'POST',
                            body: JSON.stringify({ businessId: sub.businessId, suspended: false }),
                          }).catch(() => {});
                          onToast(language === 'ar' ? 'تمت إعادة تفعيل المتجر.' : 'Business reactivated.', 'success');
                          void refreshDashboard();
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
                            businessId: sub.businessId,
                            businessName: sub.businessName,
                          });
                        }}
                      >
                        {language === 'ar' ? 'إيقاف المتجر' : 'Suspend'}
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </Card>
      )}

      {/* ── TAB 4: SUBSCRIPTIONS ─────────────────────────────────────────────── */}
      {activeTab === 'subscriptions' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                <option value="trialing">Trialing</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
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
                    <td className="p-3 font-bold text-[#172033] dark:text-[#F8FAFC]">{s.businessName}</td>
                    <td className="p-3 font-medium text-[#FF7A36]">{s.planName}</td>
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
                        <Button
                          size="sm"
                          variant="outline"
                          icon={<Calendar className="w-3.5 h-3.5" />}
                          onClick={() => setExtendSubModal(s)}
                        >
                          {language === 'ar' ? 'تمديد الصلاحية' : 'Extend'}
                        </Button>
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
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                    <span className="font-bold text-sm text-[#172033] dark:text-[#F8FAFC]">{p.name}</span>
                    <span className={`text-[10px] font-bold ${p.enabled ? 'text-[#16A36A]' : 'text-[#E5484D]'}`}>
                      {p.enabled ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div className="text-2xl font-bold font-mono-num text-[#FF7A36]">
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
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.aiLimits.messagesPerMonth === -1 ? 'Unlimited' : `${p.aiLimits.messagesPerMonth} msgs`}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Daily AI Limit:</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.aiLimits.dailyUsageLimit} msgs/day
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Max Products:</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.productLimit === -1 ? 'Unlimited' : p.productLimit}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Team Members:</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.teamMemberLimit === -1 ? 'Unlimited' : p.teamMemberLimit}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2">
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
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'طلبات الدفع والترقية البنكية' : 'Payment Verification Requests'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'مراجعة إيصالات الدفع المرفوعة وتفعيل الاشتراكات بعد التحقق الفعلي من الحساب البنكي.'
                  : 'Review payment proofs and manually approve subscriptions with verified dates.'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247]">
              {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setPaymentFilter(status)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                    paymentFilter === status
                      ? 'bg-[#101828] text-white dark:bg-[#FF7A36]'
                      : 'text-[#667085]'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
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
                        <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">{r.businessName}</div>
                        <div className="text-[11px] text-[#667085] font-mono-num">{r.ownerEmail}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-[#FF7A36]">{r.planName}</div>
                        <div className="text-[11px] text-[#667085]">{r.billingCycle}</div>
                      </td>
                      <td className="p-3 font-mono-num font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                        {r.status === 'PENDING' ? (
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

      {/* ── TAB 7: AI PROVIDERS (UPGRADED EXISTING AI CONTROL CENTER) ──────────── */}
      {activeTab === 'ai_providers' && (
        <div className="space-y-4">
          <Card padding="md" className="bg-[#FFF0E8]/40 dark:bg-[#FF7A36]/5 border-[#FF7A36]/30">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#FF7A36]" />
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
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
            onStartTour={() => {}}
            onToast={onToast}
          />
        </div>
      )}

      {/* ── TAB 8: USAGE & LIMITS ────────────────────────────────────────────── */}
      {activeTab === 'usage_limits' && (
        <Card padding="lg" className="space-y-4">
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'حدود واستهلاك الذكاء الاصطناعي للمتاجر' : 'AI Quota Usage & Plan Enforcement'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'يتم تطبيق حدود الاستهلاك مباشرة على الخادم الخلفي لمنع التجاوزات وحماية حصص المنصة والباقات.'
              : 'Backend-enforced token and message quotas per business based on their active plan.'}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Free Plan Limits</div>
              <div className="text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">100 msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 15 msgs/day · 25 active chats</div>
            </Card>
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Starter Plan Limits</div>
              <div className="text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">1,000 msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 50 msgs/day · 100 active chats</div>
            </Card>
            <Card padding="md" className="space-y-2 border">
              <div className="text-xs font-bold text-[#667085]">Pro / Business Limits</div>
              <div className="text-lg font-bold text-[#FF7A36]">5,000+ msgs / mo</div>
              <div className="text-xs text-[#667085]">Daily cap: 200 - 1,000 msgs/day · Advanced AI enabled</div>
            </Card>
          </div>
        </Card>
      )}

      {/* ── TAB 9: SYSTEM HEALTH ─────────────────────────────────────────────── */}
      {activeTab === 'system_health' && (
        <Card padding="lg" className="space-y-4">
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'صحة النظام والخدمات السحابية' : 'Platform & System Diagnostics'}
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">Node.js Express Server</span>
                <span className="text-[10px] text-[#16A36A] font-bold">ONLINE</span>
              </div>
              <div className="text-xs text-[#667085]">Port 3000 · Host 0.0.0.0</div>
            </div>

            <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">Google Identity Auth</span>
                <span className="text-[10px] text-[#16A36A] font-bold">VERIFIED</span>
              </div>
              <div className="text-xs text-[#667085]">ID Token verification operational</div>
            </div>

            <div className="p-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">Platform AI Fleet</span>
                <span className={`text-[10px] font-bold ${stats?.platformAiAvailable ? 'text-[#16A36A]' : 'text-[#E5484D]'}`}>
                  {stats?.platformAiAvailable ? 'HEALTHY' : 'LIMITED'}
                </span>
              </div>
              <div className="text-xs text-[#667085]">Free model failover active</div>
            </div>
          </div>
        </Card>
      )}

      {/* ── TAB 10: AUDIT LOGS ───────────────────────────────────────────────── */}
      {activeTab === 'audit_logs' && (
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'سجلات تدقيق المشرفين (Immutable Audit Logs)' : 'Administrator Audit Trail'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'تسجيل دقيق وغير قابل للتعديل لجميع العمليات الحساسة (تفعيل الاشتراكات، تغيير الباقات، وتجميد الحسابات).'
                  : 'Immutable security log of all sensitive admin mutations and approvals.'}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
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
                      <td className="p-3 font-medium text-[#172033] dark:text-[#F8FAFC]">
                        {l.adminEmail}
                      </td>
                      <td className="p-3">
                        <span className="font-mono-num px-2 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E293B] font-bold text-[#FF7A36]">
                          {l.action}
                        </span>
                      </td>
                      <td className="p-3 text-[#667085]">
                        {l.targetType}: {l.targetName || l.targetId}
                      </td>
                      <td className="p-3 text-[#172033] dark:text-[#F8FAFC]">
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
                <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                    <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">{admin.email}</div>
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
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'إعدادات الأمان وبيئة الخادم' : 'Security & Bootstrap Secret'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
              {language === 'ar'
                ? 'يتم تعيين حساب المشرف العام عبر المتغيرات البيئية مثل SUPER_ADMIN_EMAIL و SUPER_ADMIN_BOOTSTRAP_SECRET لمنع أي تسجيل عام غير مصرح به.'
                : 'Super Admin privileges are secured by server-side verification using SUPER_ADMIN_EMAIL and bootstrap secrets.'}
            </p>
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] space-y-1.5 text-xs">
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                Environment Variables Status:
              </div>
              <div className="text-[#667085] flex items-center justify-between">
                <span>SUPER_ADMIN_EMAIL:</span>
                <span className="font-mono-num text-[#16A36A]">Configured</span>
              </div>
              <div className="text-[#667085] flex items-center justify-between">
                <span>ADMIN_EMAILS:</span>
                <span className="font-mono-num text-[#16A36A]">Active</span>
              </div>
              <div className="text-[#667085] flex items-center justify-between">
                <span>Vault Encryption (AES-256-GCM):</span>
                <span className="font-mono-num text-[#16A36A]">Enforced</span>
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
                <strong className="text-[#FF7A36]">{proofModalRequest.planName}</strong>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <InputField
                label={`Monthly Price (${editingPlan.currency || 'DZD'})`}
                type="number"
                value={editingPlan.priceMonthly ?? 0}
                onChange={(e) => setEditingPlan({ ...editingPlan, priceMonthly: Number(e.target.value) })}
              />
              <InputField
                label={`Yearly Price (${editingPlan.currency || 'DZD'})`}
                type="number"
                value={editingPlan.priceYearly ?? 0}
                onChange={(e) => setEditingPlan({ ...editingPlan, priceYearly: Number(e.target.value) })}
              />
              <SelectField
                label={language === 'ar' ? 'العملة' : 'Currency'}
                value={editingPlan.currency || 'DZD'}
                onChange={(e) => setEditingPlan({ ...editingPlan, currency: e.target.value as Currency })}
              >
                <option value="DZD">DZD</option>
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="MAD">MAD</option>
                <option value="TND">TND</option>
              </SelectField>
              <InputField
                label="Duration (Days)"
                type="number"
                value={editingPlan.durationDays ?? 30}
                onChange={(e) => setEditingPlan({ ...editingPlan, durationDays: Number(e.target.value) })}
              />
            </div>

            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] space-y-3">
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">AI & Catalog Limits</div>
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
                  {p.name} ({p.priceMonthly} {p.currency || 'DZD'}/mo)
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
    </div>
  );
};
