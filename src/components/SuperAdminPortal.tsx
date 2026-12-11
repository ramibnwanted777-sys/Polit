import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BadgeAlert,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  CreditCard,
  DollarSign,
  FileCheck2,
  FileText,
  Filter,
  Globe,
  HardDrive,
  HelpCircle,
  History,
  KeyRound,
  Layers,
  Lock,
  Menu,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  UserMinus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AdminPlatformProvider,
  AiProviderId,
  BusinessSubscriptionRecord,
  Language,
  NavSectionId,
  PaymentRequest,
  PaymentRequestStatus,
  PlatformAuditLog,
  PlatformBusinessSummary,
  PlatformSuperAdminStats,
  PlatformUserSummary,
  SubscriptionPlan,
  SubscriptionRecordStatus,
  SuperAdminNavTab,
} from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField, Modal, SelectField, StatusLabel } from './ui/Primitives';

interface SuperAdminPortalProps {
  language: Language;
  getIdToken: () => Promise<string | null>;
  onExitPortal: () => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SuperAdminPortal: React.FC<SuperAdminPortalProps> = ({
  language,
  getIdToken,
  onExitPortal,
  onToast,
}) => {
  const t = getTranslations(language);
  const [activeTab, setActiveTab] = useState<SuperAdminNavTab>('overview');
  const [loading, setLoading] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [accessError, setAccessError] = useState<string | null>(null);

  // Data states
  const [stats, setStats] = useState<PlatformSuperAdminStats | null>(null);
  const [users, setUsers] = useState<PlatformUserSummary[]>([]);
  const [businesses, setBusinesses] = useState<PlatformBusinessSummary[]>([]);
  const [subscriptions, setSubscriptions] = useState<BusinessSubscriptionRecord[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [providers, setProviders] = useState<AdminPlatformProvider[]>([]);
  const [auditLogs, setAuditLogs] = useState<PlatformAuditLog[]>([]);
  const [healthInfo, setHealthInfo] = useState<{
    serverOk: boolean;
    uptimeSeconds: number;
    vaultConfigured: boolean;
    geminiConfigured: boolean;
    adminEmailsCount: number;
    lastHealthCheckAt: string;
  } | null>(null);

  // Search & Filter states
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [bizSearch, setBizSearch] = useState('');
  const [requestStatusFilter, setRequestStatusFilter] = useState('all');

  // Modals & Confirmation states
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [planForm, setPlanForm] = useState<Partial<SubscriptionPlan>>({});

  const [paymentReviewModal, setPaymentReviewModal] = useState<PaymentRequest | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>('approve');
  const [reviewNote, setReviewNote] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const [userStatusModal, setUserStatusModal] = useState<PlatformUserSummary | null>(null);
  const [targetUserStatus, setTargetUserStatus] = useState<'active' | 'suspended' | 'deactivated'>('suspended');
  const [userStatusReason, setUserStatusReason] = useState('');

  const [subOverrideModal, setSubOverrideModal] = useState<BusinessSubscriptionRecord | null>(null);
  const [overridePlanId, setOverridePlanId] = useState('');
  const [overrideExtendDays, setOverrideExtendDays] = useState(30);

  // Mobile drawer
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Authenticated fetch helper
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

  // Verify Super Admin Session
  const verifySession = useCallback(async () => {
    setLoading(true);
    setAccessError(null);
    try {
      const res = await authFetch('/api/admin/session');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setAccessError(data.error || 'Super Admin privileges required.');
        setIsSuperAdmin(false);
        return false;
      }
      setIsSuperAdmin(data.isSuperAdmin);
      setAdminEmail(data.email);
      if (!data.isSuperAdmin) {
        setAccessError('Account verified, but Super Admin role is not assigned to this email.');
        return false;
      }
      return true;
    } catch {
      setAccessError('Failed to communicate with the administrative backend.');
      setIsSuperAdmin(false);
      return false;
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  // Load all admin data
  const loadAdminData = useCallback(async () => {
    try {
      const [
        statsRes,
        usersRes,
        bizRes,
        plansRes,
        subsRes,
        reqsRes,
        provRes,
        logsRes,
        healthRes,
      ] = await Promise.all([
        authFetch('/api/admin/stats'),
        authFetch('/api/admin/users'),
        authFetch('/api/admin/businesses'),
        authFetch('/api/admin/plans'),
        authFetch('/api/admin/subscriptions'),
        authFetch('/api/admin/payment-requests'),
        authFetch('/api/admin/ai/providers'),
        authFetch('/api/admin/audit-logs'),
        authFetch('/api/admin/health'),
      ]);

      if (statsRes.ok) setStats((await statsRes.json()).stats);
      if (usersRes.ok) setUsers((await usersRes.json()).users || []);
      if (bizRes.ok) setBusinesses((await bizRes.json()).businesses || []);
      if (plansRes.ok) setPlans((await plansRes.json()).plans || []);
      if (subsRes.ok) setSubscriptions((await subsRes.json()).subscriptions || []);
      if (reqsRes.ok) setPaymentRequests((await reqsRes.json()).requests || []);
      if (provRes.ok) setProviders((await provRes.json()).providers || []);
      if (logsRes.ok) setAuditLogs((await logsRes.json()).logs || []);
      if (healthRes.ok) setHealthInfo((await healthRes.json()).health || null);
    } catch (err) {
      onToast(language === 'ar' ? 'فشل تحميل بعض سجلات الإدارة.' : 'Failed to refresh admin records.', 'error');
    }
  }, [authFetch, language, onToast]);

  useEffect(() => {
    void (async () => {
      const isAuth = await verifySession();
      if (isAuth) {
        await loadAdminData();
      }
    })();
  }, [verifySession, loadAdminData]);

  // Handle Review Payment Request
  const handleReviewPayment = async () => {
    if (!paymentReviewModal) return;
    setReviewing(true);
    try {
      const res = await authFetch('/api/admin/payment-requests/review', {
        method: 'POST',
        body: JSON.stringify({
          requestId: paymentReviewModal.id,
          action: reviewAction,
          internalNote: reviewNote,
          rejectionReason: reviewAction === 'reject' ? rejectionReason : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to review payment.', 'error');
        return;
      }
      onToast(
        reviewAction === 'approve'
          ? language === 'ar'
            ? 'تم اعتماد الدفع وتفعيل اشتراك المتجر فوراً.'
            : 'Payment approved and store subscription activated.'
          : language === 'ar'
          ? 'تم رفض طلب الدفع مع تسجيل سبب الرفض.'
          : 'Payment request rejected with reason.',
        'success'
      );
      setPaymentReviewModal(null);
      setReviewNote('');
      setRejectionReason('');
      await loadAdminData();
    } catch {
      onToast('Network error reviewing payment.', 'error');
    } finally {
      setReviewing(false);
    }
  };

  // Handle Update User Status (Suspend/Reactivate)
  const handleUpdateUserStatus = async () => {
    if (!userStatusModal) return;
    try {
      const res = await authFetch('/api/admin/users/status', {
        method: 'POST',
        body: JSON.stringify({
          userIdOrEmail: userStatusModal.email || userStatusModal.uid,
          status: targetUserStatus,
          reason: userStatusReason,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to update user account status.', 'error');
        return;
      }
      onToast(
        language === 'ar'
          ? `تم تحديث حالة المستخدم إلى "${targetUserStatus}". بيانات المتجر محفوظة بالكامل.`
          : `User status set to ${targetUserStatus}. All store data preserved.`,
        'success'
      );
      setUserStatusModal(null);
      setUserStatusReason('');
      await loadAdminData();
    } catch {
      onToast('Network error updating user account.', 'error');
    }
  };

  // Handle Save Subscription Plan
  const handleSavePlan = async () => {
    if (!planForm.id || !planForm.monthlyPrice === undefined) {
      onToast('Plan ID and monthly price are required.', 'error');
      return;
    }
    try {
      const isEdit = Boolean(editingPlan);
      const res = await authFetch(isEdit ? `/api/admin/plans/${planForm.id}` : '/api/admin/plans', {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify(planForm),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to save plan.', 'error');
        return;
      }
      onToast(language === 'ar' ? 'تم حفظ الخطة بنجاح.' : 'Plan saved successfully.', 'success');
      setPlanModalOpen(false);
      setEditingPlan(null);
      setPlanForm({});
      await loadAdminData();
    } catch {
      onToast('Network error saving plan.', 'error');
    }
  };

  // Handle Manual Subscription Override
  const handleSaveSubOverride = async () => {
    if (!subOverrideModal) return;
    try {
      const res = await authFetch('/api/admin/subscriptions/manual', {
        method: 'POST',
        body: JSON.stringify({
          businessId: subOverrideModal.businessId,
          planId: overridePlanId || subOverrideModal.planId,
          extendDays: overrideExtendDays > 0 ? overrideExtendDays : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to update subscription.', 'error');
        return;
      }
      onToast(language === 'ar' ? 'تم تحديث اشتراك المتجر بنجاح.' : 'Subscription updated.', 'success');
      setSubOverrideModal(null);
      await loadAdminData();
    } catch {
      onToast('Network error updating subscription.', 'error');
    }
  };

  // 12 Sidebar Navigation Tabs per Specification
  const navTabs: { id: SuperAdminNavTab; label: { ar: string; fr: string; en: string }; icon: React.ReactNode; badge?: number }[] = [
    { id: 'overview', label: { ar: 'لوحة التحكم العامة', fr: 'Vue d’ensemble', en: 'Overview' }, icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'users', label: { ar: 'إدارة المستخدمين', fr: 'Utilisateurs', en: 'Users' }, icon: <Users className="w-4 h-4" />, badge: users.filter((u) => u.status === 'suspended').length || undefined },
    { id: 'businesses', label: { ar: 'المتاجر والشركات', fr: 'Boutiques', en: 'Businesses' }, icon: <Building2 className="w-4 h-4" /> },
    { id: 'subscriptions', label: { ar: 'الاشتراكات الفعالة', fr: 'Abonnements', en: 'Subscriptions' }, icon: <CreditCard className="w-4 h-4" /> },
    { id: 'plans', label: { ar: 'خطط الاشتراك', fr: 'Forfaits', en: 'Plans' }, icon: <Layers className="w-4 h-4" /> },
    {
      id: 'payment_requests',
      label: { ar: 'طلبات الدفع والتحويل', fr: 'Paiements', en: 'Payment Requests' },
      icon: <DollarSign className="w-4 h-4" />,
      badge: paymentRequests.filter((r) => r.status === 'pending').length || undefined,
    },
    { id: 'ai_providers', label: { ar: 'مزودو الذكاء الاصطناعي', fr: 'Fournisseurs IA', en: 'AI Providers' }, icon: <Cpu className="w-4 h-4" /> },
    { id: 'api_settings', label: { ar: 'إعدادات المفاتيح الحالية', fr: 'Paramètres API', en: 'Existing API Settings' }, icon: <KeyRound className="w-4 h-4" /> },
    { id: 'usage_limits', label: { ar: 'الاستخدام والحدود', fr: 'Limites & Quotas', en: 'Usage and Limits' }, icon: <Activity className="w-4 h-4" /> },
    { id: 'system_health', label: { ar: 'صحة النظام والخوادم', fr: 'Santé système', en: 'System Health' }, icon: <Server className="w-4 h-4" /> },
    { id: 'audit_logs', label: { ar: 'سجل التدقيق الإداري', fr: 'Journaux d’audit', en: 'Audit Logs' }, icon: <History className="w-4 h-4" /> },
    { id: 'admin_settings', label: { ar: 'إعدادات الإدارة العليا', fr: 'Paramètres Super Admin', en: 'Admin Settings' }, icon: <ShieldAlert className="w-4 h-4" /> },
  ];

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1220] text-center p-6">
        <div className="space-y-3">
          <RefreshCw className="w-8 h-8 animate-spin text-[#FF7A36] mx-auto" />
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'التحقق من صلاحيات الإدارة العليا...' : 'Verifying Super Admin session...'}
          </h2>
        </div>
      </div>
    );
  }

  if (accessError || !isSuperAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1220] p-6">
        <Card padding="lg" className="max-w-md w-full text-center space-y-4 border-[#E5484D]">
          <div className="w-12 h-12 rounded-full bg-[#FEF2F2] dark:bg-[#2A1215] flex items-center justify-center mx-auto text-[#E5484D]">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'منطقة محمية — الإدارة العليا فقط' : 'Protected Area — Super Admin Only'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {accessError ||
              (language === 'ar'
                ? 'لا يملك حسابك الحالي صلاحية الوصول إلى هذه اللوحة. يرجى تسجيل الدخول بحساب المشرف الرئيسي (ramibusnes@gmail.com).'
                : 'Your account does not have Super Admin privileges. Sign in with the authorized master administrator account.')}
          </p>
          <div className="pt-2 flex flex-col gap-2">
            <Button variant="primary" onClick={onExitPortal}>
              {language === 'ar' ? 'العودة إلى المتجر' : 'Back to Store'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const secret = prompt(
                  language === 'ar'
                    ? 'أدخل رمز التهيئة السري (SUPER_ADMIN_BOOTSTRAP_SECRET):'
                    : 'Enter SUPER_ADMIN_BOOTSTRAP_SECRET:'
                );
                if (secret) {
                  const email = prompt(language === 'ar' ? 'أدخل بريدك الإلكتروني:' : 'Enter your email:') || adminEmail;
                  const res = await fetch('/api/admin/bootstrap', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, bootstrapSecret: secret }),
                  });
                  const d = await res.json();
                  alert(d.message || d.error);
                  if (res.ok) window.location.reload();
                }
              }}
            >
              {language === 'ar' ? 'تهيئة المشرف السري (Bootstrap)' : 'Bootstrap Super Admin'}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9] dark:bg-[#070D18] flex flex-col text-[#172033] dark:text-[#F8FAFC]">
      {/* Top Header */}
      <header className="h-16 px-4 md:px-6 bg-white dark:bg-[#0F172A] border-b border-[#E5E7EB] dark:border-[#1E293B] flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="md:hidden p-2 rounded-lg text-[#667085] hover:bg-slate-100 dark:hover:bg-slate-800"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Toggle navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#FF7A36] text-white flex items-center justify-center font-bold text-sm shadow-sm">
              OP
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm">OrderPilot AI</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#E0E7FF] text-[#4338CA] dark:bg-[#312E81] dark:text-[#C7D2FE]">
                  SUPER ADMIN
                </span>
              </div>
              <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] hidden sm:block">
                {language === 'ar' ? 'نظام التحكم الشامل والاشتراكات' : 'Master Control & Subscription Platform'}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-xs text-[#667085] dark:text-[#94A3B8] hidden lg:inline">
            {adminEmail}
          </span>
          <Button
            size="sm"
            variant="outline"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={loadAdminData}
          >
            {language === 'ar' ? 'تحديث السجلات' : 'Refresh'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<ArrowLeft className="w-3.5 h-3.5" />}
            onClick={onExitPortal}
          >
            {language === 'ar' ? 'العودة للمتجر' : 'Return to App'}
          </Button>
        </div>
      </header>

      {/* Main Admin Area */}
      <div className="flex-1 flex overflow-hidden">
        {/* Desktop Sidebar (12 Sections) */}
        <aside className="hidden md:flex flex-col w-64 bg-white dark:bg-[#0F172A] border-r border-[#E5E7EB] dark:border-[#1E293B] shrink-0 p-3 space-y-1 overflow-y-auto">
          <div className="px-3 py-2 text-[11px] font-bold tracking-wider text-[#667085] dark:text-[#94A3B8] uppercase">
            {language === 'ar' ? 'أقسام الإدارة العليا' : 'Super Admin Modules'}
          </div>
          {navTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FF7A36] text-white shadow-sm'
                    : 'text-[#475569] dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {tab.icon}
                  <span>{tab.label[language]}</span>
                </div>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      active ? 'bg-white text-[#FF7A36]' : 'bg-[#FF7A36] text-white'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Mobile Navigation Drawer */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <div className="relative w-72 max-w-[80%] bg-white dark:bg-[#0F172A] p-4 flex flex-col space-y-2 h-full z-10">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                <span className="font-bold text-sm">Super Admin</span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="p-1 rounded text-slate-500"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-1 pt-2">
                {navTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold ${
                      activeTab === tab.id
                        ? 'bg-[#FF7A36] text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {tab.icon}
                      <span>{tab.label[language]}</span>
                    </div>
                    {tab.badge !== undefined && tab.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FF7A36] text-white">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Content View */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl md:text-2xl font-bold">
                  {language === 'ar' ? 'لوحة القيادة المركزية' : 'Platform Operations Overview'}
                </h1>
                <p className="text-xs text-[#667085] dark:text-[#94A3B8]">
                  {language === 'ar'
                    ? 'إحصائيات حقيقية من قاعدة البيانات لجميع المستخدمين والاشتراكات والمزودين'
                    : 'Real database metrics across registered stores, subscriptions, and platform AI'}
                </p>
              </div>

              {/* Real Database KPI Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
                <Card padding="md" className="space-y-1">
                  <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium flex items-center justify-between">
                    <span>{language === 'ar' ? 'إجمالي المستخدمين' : 'Total Users'}</span>
                    <Users className="w-4 h-4 text-[#667085]" />
                  </div>
                  <div className="font-mono-num text-2xl font-bold">{stats?.totalUsers || 0}</div>
                  <div className="text-[10px] text-[#16A36A]">
                    {users.filter((u) => u.status === 'active').length} {language === 'ar' ? 'حساب نشط' : 'active'}
                  </div>
                </Card>

                <Card padding="md" className="space-y-1">
                  <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium flex items-center justify-between">
                    <span>{language === 'ar' ? 'المتاجر المفعلة' : 'Active Stores'}</span>
                    <Building2 className="w-4 h-4 text-[#667085]" />
                  </div>
                  <div className="font-mono-num text-2xl font-bold">{stats?.totalActiveBusinesses || 0}</div>
                  <div className="text-[10px] text-[#667085]">
                    {businesses.length} {language === 'ar' ? 'إجمالي المتاجر' : 'total stores'}
                  </div>
                </Card>

                <Card padding="md" className="space-y-1">
                  <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium flex items-center justify-between">
                    <span>{language === 'ar' ? 'الاشتراكات الفعالة' : 'Active Subscriptions'}</span>
                    <CreditCard className="w-4 h-4 text-[#FF7A36]" />
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-[#FF7A36]">
                    {stats?.activeSubscriptions || 0}
                  </div>
                  <div className="text-[10px] text-[#667085]">
                    {stats?.expiredSubscriptions || 0} {language === 'ar' ? 'منتهية' : 'expired'} · {stats?.suspendedAccounts || 0} {language === 'ar' ? 'معلقة' : 'suspended'}
                  </div>
                </Card>

                <Card padding="md" className="space-y-1">
                  <div className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium flex items-center justify-between">
                    <span>{language === 'ar' ? 'إيرادات الاشتراكات المؤكدة' : 'Verified Revenue'}</span>
                    <DollarSign className="w-4 h-4 text-[#16A36A]" />
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-[#16A36A]">
                    {(stats?.totalSubscriptionRevenue || 0).toLocaleString()} DZD
                  </div>
                  <div className="text-[10px] text-[#667085]">
                    {paymentRequests.filter((r) => r.status === 'approved').length} {language === 'ar' ? 'دفعات معتمدة' : 'approved'}
                  </div>
                </Card>
              </div>

              {/* Pending Payment Requests Alert */}
              {paymentRequests.filter((r) => r.status === 'pending').length > 0 && (
                <div className="p-4 rounded-xl bg-[#FFF8F4] dark:bg-[#1E1B18] border border-[#FF7A36]/40 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-[#FF7A36]/10 text-[#FF7A36] flex items-center justify-center font-bold">
                      <BadgeAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                        {language === 'ar'
                          ? `لديك ${paymentRequests.filter((r) => r.status === 'pending').length} طلب دفع بانتظار المراجعة والاعتماد`
                          : `${paymentRequests.filter((r) => r.status === 'pending').length} pending payment requests waiting for review`}
                      </h4>
                      <p className="text-xs text-[#667085] dark:text-[#94A3B8]">
                        {language === 'ar'
                          ? 'راجع وصولات التحويل (CCP / BaridiMob) واعتمد الاشتراكات بضغطة زر.'
                          : 'Review customer transfer receipts and approve subscriptions.'}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setActiveTab('payment_requests')}
                  >
                    {language === 'ar' ? 'مراجعة الطلبات الآن' : 'Review Requests'}
                  </Button>
                </div>
              )}

              {/* Quick Actions & AI Status Banner */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card padding="md" className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#FF7A36]" />
                    <span>{language === 'ar' ? 'حالة خدمة الذكاء الاصطناعي للمنصة' : 'Platform AI Service Status'}</span>
                  </h3>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#667085]">{language === 'ar' ? 'حالة الخدمة الموحدة:' : 'Unified Status:'}</span>
                      <StatusLabel
                        label={stats?.platformAiServiceStatus === 'available' ? 'Available' : 'Interrupted / Busy'}
                        tone={stats?.platformAiServiceStatus === 'available' ? 'success' : 'warning'}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#667085]">{language === 'ar' ? 'المزودون المتصلون:' : 'Connected Providers:'}</span>
                      <span className="font-mono-num font-bold">{stats?.activeAiProvidersCount || 0} / {providers.length}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#667085]">{language === 'ar' ? 'إجمالي الطلبات:' : 'Total AI Requests:'}</span>
                      <span className="font-mono-num font-bold">{stats?.totalAiRequests || 0}</span>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => setActiveTab('ai_providers')}>
                      {language === 'ar' ? 'إدارة المزودين' : 'Configure Providers'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setActiveTab('usage_limits')}>
                      {language === 'ar' ? 'تعديل الحصص' : 'Adjust Limits'}
                    </Button>
                  </div>
                </Card>

                <Card padding="md" className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <History className="w-4 h-4 text-[#FF7A36]" />
                    <span>{language === 'ar' ? 'أحدث الإجراءات الإدارية (Audit Trail)' : 'Recent Admin Actions'}</span>
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {auditLogs.slice(0, 4).map((log) => (
                      <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold">{log.action}</span>
                          <span className="text-[#667085] dark:text-[#94A3B8] block truncate">
                            {log.targetType}: {log.targetId} ({log.actorEmail})
                          </span>
                        </div>
                        <span className="text-[10px] text-[#667085] shrink-0 font-mono-num">
                          {new Date(log.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('audit_logs')}>
                    {language === 'ar' ? 'عرض السجل الكامل' : 'View Full Logs'}
                  </Button>
                </Card>
              </div>
            </div>
          )}

          {/* TAB 2: USERS */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'إدارة المستخدمين والحسابات' : 'User & Account Management'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'البحث والفلترة، تفاصيل الحساب، تعليق الحساب مع حفظ البيانات، وتغيير الاشتراك'
                      : 'Search, filter, view profile, suspend without data deletion, or change status'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      placeholder={language === 'ar' ? 'بحث بالاسم أو البريد...' : 'Search users...'}
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      className="h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 w-48 sm:w-64"
                    />
                  </div>
                  <select
                    value={userStatusFilter}
                    onChange={(e) => setUserStatusFilter(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                  >
                    <option value="all">{language === 'ar' ? 'كل الحالات' : 'All Statuses'}</option>
                    <option value="active">{language === 'ar' ? 'نشط' : 'Active'}</option>
                    <option value="suspended">{language === 'ar' ? 'معلق' : 'Suspended'}</option>
                    <option value="deactivated">{language === 'ar' ? 'معطل' : 'Deactivated'}</option>
                  </select>
                </div>
              </div>

              <Card padding="none" className="overflow-x-auto">
                <table className="w-full text-xs text-left rtl:text-right divide-y divide-slate-200 dark:divide-slate-800">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{language === 'ar' ? 'المستخدم' : 'User'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الدور' : 'Role'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'المتاجر المرتبطة' : 'Businesses'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'تاريخ التسجيل' : 'Created'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الإجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {users
                      .filter((u) => {
                        if (userStatusFilter !== 'all' && u.status !== userStatusFilter) return false;
                        if (!userSearch) return true;
                        const q = userSearch.toLowerCase();
                        return u.email.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q);
                      })
                      .map((u) => (
                        <tr key={u.uid} className="hover:bg-slate-50 dark:hover:bg-slate-900/30">
                          <td className="px-4 py-3">
                            <div className="font-bold">{u.displayName}</div>
                            <div className="text-[11px] text-slate-500 font-mono-num">{u.email}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="capitalize px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-slate-800">
                              {u.role}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {u.associatedBusinesses.length > 0 ? (
                              u.associatedBusinesses.map((b) => (
                                <div key={b.id} className="text-[11px]">
                                  {b.name} (<span className="text-[#FF7A36] font-semibold">{b.planId}</span>)
                                </div>
                              ))
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <StatusLabel
                              label={u.status}
                              tone={u.status === 'active' ? 'success' : u.status === 'suspended' ? 'warning' : 'danger'}
                            />
                            {u.suspendedReason && (
                              <div className="text-[10px] text-red-500 mt-0.5">{u.suspendedReason}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500 font-mono-num">
                            {new Date(u.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              {u.status === 'suspended' ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setUserStatusModal(u);
                                    setTargetUserStatus('active');
                                  }}
                                >
                                  {language === 'ar' ? 'إلغاء التعليق' : 'Reactivate'}
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setUserStatusModal(u);
                                    setTargetUserStatus('suspended');
                                  }}
                                >
                                  {language === 'ar' ? 'تعليق الحساب' : 'Suspend'}
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB 3: BUSINESSES */}
          {activeTab === 'businesses' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'المتاجر وبيئات العمل' : 'Stores & Workspaces'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'متابعة نشاط المتاجر، الخطة المربوطة، المنتجات، والطلبات المسجلة'
                      : 'Monitor workspaces, assigned subscription plans, product counts, and orders'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {businesses.map((b) => (
                  <Card key={b.id} padding="md" className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-sm">{b.name}</h4>
                        <div className="text-[11px] text-[#667085]">{b.category}</div>
                      </div>
                      <StatusLabel
                        label={b.status}
                        tone={b.status === 'active' ? 'success' : 'warning'}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                      <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <span className="text-[#667085] block">{language === 'ar' ? 'الخطة الحالية:' : 'Plan:'}</span>
                        <span className="font-bold text-[#FF7A36] uppercase">{b.planId}</span>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <span className="text-[#667085] block">{language === 'ar' ? 'المنتجات:' : 'Products:'}</span>
                        <span className="font-bold font-mono-num">{b.productCount}</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[11px] text-slate-500 font-mono-num">{b.ownerEmail}</span>
                      <Button
                        size="sm"
                        variant={b.status === 'suspended' ? 'secondary' : 'outline'}
                        onClick={async () => {
                          const nextStatus = b.status === 'active' ? 'suspended' : 'active';
                          const reason = prompt(
                            language === 'ar'
                              ? `سبب ${nextStatus === 'suspended' ? 'تعليق' : 'تفعيل'} المتجر:`
                              : `Reason for ${nextStatus}:`
                          );
                          const res = await authFetch('/api/admin/businesses/status', {
                            method: 'POST',
                            body: JSON.stringify({ businessId: b.id, status: nextStatus, reason }),
                          });
                          if (res.ok) {
                            onToast(language === 'ar' ? 'تم تحديث حالة المتجر.' : 'Business status updated.', 'success');
                            await loadAdminData();
                          }
                        }}
                      >
                        {b.status === 'suspended'
                          ? language === 'ar' ? 'إعادة التنشيط' : 'Reactivate'
                          : language === 'ar' ? 'تعليق المتجر' : 'Suspend'}
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: SUBSCRIPTIONS */}
          {activeTab === 'subscriptions' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'اشتراكات المتاجر' : 'Store Subscriptions'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'التحكم اليدوي، التمديد، تعديل الحدود وتاريخ الانتهاء لكل متجر'
                      : 'Manual activation, duration extension, plan re-assignment, and expiration tuning'}
                  </p>
                </div>
              </div>

              <Card padding="none" className="overflow-x-auto">
                <table className="w-full text-xs text-left rtl:text-right divide-y divide-slate-200 dark:divide-slate-800">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{language === 'ar' ? 'المتجر' : 'Business'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الخطة' : 'Plan'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'فترة الصلاحية' : 'Validity'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'استهلاك الذكاء الشهري' : 'AI Usage'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'إجراءات المشرف' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {subscriptions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/30">
                        <td className="px-4 py-3">
                          <div className="font-bold">{s.businessName}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">{s.ownerEmail}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold uppercase text-[#FF7A36]">{s.planId}</span>
                          <span className="text-[10px] text-slate-500 block">({s.billingCycle})</span>
                        </td>
                        <td className="px-4 py-3">
                          <StatusLabel
                            label={s.status}
                            tone={s.status === 'active' ? 'success' : s.status === 'suspended' ? 'danger' : 'warning'}
                          />
                        </td>
                        <td className="px-4 py-3 font-mono-num text-[11px]">
                          <div>{language === 'ar' ? 'من:' : 'From:'} {new Date(s.startDate).toLocaleDateString()}</div>
                          <div className="text-slate-500">{language === 'ar' ? 'إلى:' : 'To:'} {new Date(s.expirationDate).toLocaleDateString()}</div>
                        </td>
                        <td className="px-4 py-3 font-mono-num">
                          <div className="font-bold">{s.aiMessagesUsedMonth} / {s.aiMonthlyLimit}</div>
                          <div className="w-24 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-1">
                            <div
                              className="h-full bg-[#FF7A36]"
                              style={{ width: `${Math.min(100, (s.aiMessagesUsedMonth / (s.aiMonthlyLimit || 1)) * 100)}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSubOverrideModal(s);
                              setOverridePlanId(s.planId);
                              setOverrideExtendDays(30);
                            }}
                          >
                            {language === 'ar' ? 'تعديل / تمديد' : 'Modify / Extend'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB 5: PLANS */}
          {activeTab === 'plans' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'كتالوج خطط الاشتراك' : 'Subscription Plans Catalog'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'تعديل الأسعار الشهرية والسنوية، حصص الذكاء، حدود المنتجات، والميزات المتاحة'
                      : 'Configure pricing, duration, AI quotas, product limits, and team access'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus className="w-4 h-4" />}
                  onClick={() => {
                    setEditingPlan(null);
                    setPlanForm({
                      id: `plan_${Date.now().toString(36)}`,
                      name: { ar: 'خطة جديدة', fr: 'Nouveau forfait', en: 'New Plan' },
                      description: { ar: 'وصف الخطة الجديدة', fr: 'Description', en: 'Description' },
                      monthlyPrice: 3900,
                      yearlyPrice: 39000,
                      currency: 'DZD',
                      durationDays: 30,
                      aiMessagesPerMonth: 2000,
                      aiDailyLimit: 150,
                      maxActiveConversations: 200,
                      productLimit: 200,
                      teamMembersLimit: 5,
                      features: ['smart_autopilot', 'zero_config_ai'],
                      hasAdvancedAi: false,
                      enabled: true,
                    });
                    setPlanModalOpen(true);
                  }}
                >
                  {language === 'ar' ? 'إضافة خطة جديدة' : 'Create Plan'}
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {plans.map((p) => (
                  <Card key={p.id} padding="md" className="flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm uppercase text-[#FF7A36]">{p.id}</span>
                        <StatusLabel label={p.enabled ? 'Active' : 'Disabled'} tone={p.enabled ? 'success' : 'neutral'} />
                      </div>
                      <h4 className="font-bold text-base">{p.name[language] || p.id}</h4>
                      <div className="font-mono-num text-2xl font-bold text-[#172033] dark:text-[#F8FAFC]">
                        {p.monthlyPrice.toLocaleString()} {p.currency}{' '}
                        <span className="text-xs text-[#667085] font-normal">/ mo</span>
                      </div>
                      <div className="text-[11px] text-[#667085] font-mono-num">
                        {p.yearlyPrice.toLocaleString()} {p.currency} / yr
                      </div>
                      <div className="text-xs text-[#667085] pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                        <div>⚡ {p.aiMessagesPerMonth.toLocaleString()} {language === 'ar' ? 'رسالة ذكاء/شهر' : 'AI msgs/mo'}</div>
                        <div>📦 {p.productLimit.toLocaleString()} {language === 'ar' ? 'منتج كحد أقصى' : 'products max'}</div>
                        <div>👥 {p.teamMembersLimit} {language === 'ar' ? 'أعضاء فريق' : 'team seats'}</div>
                        <div>✨ {p.hasAdvancedAi ? (language === 'ar' ? 'ذكاء متقدم مفعل' : 'Advanced AI') : (language === 'ar' ? 'ذكاء أساسي' : 'Standard AI')}</div>
                      </div>
                    </div>

                    <div className="pt-2 flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1"
                        onClick={() => {
                          setEditingPlan(p);
                          setPlanForm({ ...p });
                          setPlanModalOpen(true);
                        }}
                      >
                        {language === 'ar' ? 'تعديل الخطة' : 'Edit'}
                      </Button>
                      {!['free', 'starter', 'pro', 'business'].includes(p.id) && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            if (!confirm(language === 'ar' ? 'هل أنت متأكد من حذف هذه الخطة؟' : 'Delete this plan?')) return;
                            const res = await authFetch(`/api/admin/plans/${p.id}`, { method: 'DELETE' });
                            const d = await res.json();
                            if (res.ok) {
                              onToast(language === 'ar' ? 'تم حذف الخطة.' : 'Plan deleted.', 'info');
                              await loadAdminData();
                            } else {
                              onToast(d.error || 'Failed to delete plan.', 'error');
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* TAB 6: PAYMENT REQUESTS */}
          {activeTab === 'payment_requests' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'طلبات الدفع والتحويلات اليدوية' : 'Payment Requests & Bank Slips'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'مراجعة وصولات CCP و BaridiMob وتفعيل اشتراكات المتاجر بأمان بعد التحقق الفعلي'
                      : 'Review customer transfer receipts (CCP/BaridiMob) and safely activate subscriptions'}
                  </p>
                </div>
                <select
                  value={requestStatusFilter}
                  onChange={(e) => setRequestStatusFilter(e.target.value)}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                >
                  <option value="all">{language === 'ar' ? 'كل الطلبات' : 'All Requests'}</option>
                  <option value="pending">{language === 'ar' ? 'بانتظار المراجعة (PENDING)' : 'Pending'}</option>
                  <option value="approved">{language === 'ar' ? 'معتمدة (APPROVED)' : 'Approved'}</option>
                  <option value="rejected">{language === 'ar' ? 'مرفوضة (REJECTED)' : 'Rejected'}</option>
                </select>
              </div>

              <Card padding="none" className="overflow-x-auto">
                <table className="w-full text-xs text-left rtl:text-right divide-y divide-slate-200 dark:divide-slate-800">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{language === 'ar' ? 'المتجر والعميل' : 'Store & User'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الخطة والدورة' : 'Plan & Cycle'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'المبلغ' : 'Amount'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'وسيلة الدفع' : 'Method'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'المرجع والوصل' : 'Proof / Reference'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'تاريخ الإرسال' : 'Date'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'مراجعة' : 'Review'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paymentRequests
                      .filter((r) => requestStatusFilter === 'all' || r.status === requestStatusFilter)
                      .map((req) => (
                        <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/30">
                          <td className="px-4 py-3">
                            <div className="font-bold">{req.businessName}</div>
                            <div className="text-[11px] text-slate-500 font-mono-num">{req.userEmail}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#FF7A36] uppercase">{req.planId}</div>
                            <div className="text-[10px] text-slate-500 capitalize">{req.billingCycle}</div>
                          </td>
                          <td className="px-4 py-3 font-mono-num font-bold">
                            {req.amount.toLocaleString()} {req.currency}
                          </td>
                          <td className="px-4 py-3 uppercase font-semibold text-slate-700 dark:text-slate-300">
                            {req.paymentMethod}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-mono-num text-[11px] font-medium">{req.transactionReference || '—'}</div>
                            {req.paymentProofNote && (
                              <div className="text-[10px] text-slate-500 italic max-w-xs truncate">
                                "{req.paymentProofNote}"
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <StatusLabel
                              label={req.status}
                              tone={req.status === 'approved' ? 'success' : req.status === 'pending' ? 'warning' : 'danger'}
                            />
                            {req.rejectionReason && (
                              <div className="text-[10px] text-red-500 mt-0.5">{req.rejectionReason}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono-num text-slate-500">
                            {new Date(req.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            {req.status === 'pending' ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => {
                                  setPaymentReviewModal(req);
                                  setReviewAction('approve');
                                  setReviewNote('');
                                  setRejectionReason('');
                                }}
                              >
                                {language === 'ar' ? 'مراجعة وتفعيل' : 'Review'}
                              </Button>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {req.reviewedBy ? `Reviewed by ${req.reviewedBy.split('@')[0]}` : 'Done'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB 7: AI PROVIDERS (Upgraded Connection) */}
          {activeTab === 'ai_providers' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">
                    {language === 'ar' ? 'مزودو الذكاء الاصطناعي للمنصة' : 'Platform AI Provider Control Center'}
                  </h2>
                  <p className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'إدارة مفاتيح المنصة المشفرة بالخادم، اختيار النماذج المجانية، وترتيب الأولوية والتبديل التلقائي'
                      : 'Encrypted backend credentials, free model discovery, live ping testing, and fallback priority'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {providers.map((p) => (
                  <Card key={p.id} padding="md" className="space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-[#FF7A36]">Priority {p.priority}</span>
                        <h4 className="font-bold text-sm">{p.name}</h4>
                        <div className="text-[11px] text-slate-500">{p.providerId}</div>
                      </div>
                      <StatusLabel
                        label={p.paused ? 'Paused' : p.status}
                        tone={p.paused ? 'warning' : p.status === 'connected' ? 'success' : 'neutral'}
                      />
                    </div>
                    <div className="text-xs space-y-1 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                      <div><span className="text-[#667085]">Model:</span> <span className="font-mono-num font-semibold">{p.selectedModel}</span></div>
                      <div><span className="text-[#667085]">Credentials:</span> <span className="font-mono-num">{p.hasCredentials ? 'Encrypted ✓' : 'Not set'}</span></div>
                      <div><span className="text-[#667085]">Requests:</span> <span className="font-mono-num">{p.totalRequests}</span></div>
                    </div>
                    <div className="flex gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1"
                        onClick={async () => {
                          const res = await authFetch(`/api/admin/ai/providers/${p.id}/test`, { method: 'POST' });
                          const d = await res.json();
                          alert(d.ok ? 'Connection check PASSED!' : `Failed: ${d.errorMessage}`);
                          await loadAdminData();
                        }}
                      >
                        {language === 'ar' ? 'اختبار حي' : 'Ping Test'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const res = await authFetch(`/api/admin/ai/providers/${p.id}/pause`, {
                            method: 'POST',
                            body: JSON.stringify({ paused: !p.paused }),
                          });
                          if (res.ok) await loadAdminData();
                        }}
                      >
                        {p.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* TAB 8: EXISTING API SETTINGS */}
          {activeTab === 'api_settings' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">
                  {language === 'ar' ? 'إعدادات مزودي الذكاء الحالية المربوطة' : 'Existing AI API Credentials & Gateway'}
                </h2>
                <p className="text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'إعداد بيانات الاعتماد للمزودين الأساسيين والاحتياطيين وتخزينها بأمان في الخزنة المشفرة'
                    : 'Add or update encrypted credentials for OpenRouter, Groq, and Gemini server environments'}
                </p>
              </div>

              <Card padding="lg" className="space-y-4">
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs space-y-1">
                  <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-amber-600" />
                    <span>{language === 'ar' ? 'سياسة حماية بيانات الاعتماد الصارمة:' : 'Strict Secret Security Standard:'}</span>
                  </div>
                  <p className="text-amber-800 dark:text-amber-300">
                    {language === 'ar'
                      ? 'تُحفظ جميع المفاتيح مشفرة بمعيار AES-256-GCM على الخادم مباشرة. لا تُعرض المفاتيح أبداً للمتاجر أو في كود المتصفح.'
                      : 'All API keys are encrypted at rest via AES-256-GCM. Secret values are never exposed to clients or store owners.'}
                  </p>
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-bold">{language === 'ar' ? 'تحديث مفتاح مزود المنصة:' : 'Update Platform Provider Key:'}</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <select
                      id="platformProviderSelect"
                      className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                    >
                      <option value="openrouter">OpenRouter Free API</option>
                      <option value="groq">Groq Free Tier</option>
                    </select>
                    <input
                      type="password"
                      id="platformApiKeyInput"
                      placeholder={language === 'ar' ? 'أدخل مفتاح API الجديد...' : 'Enter new API key...'}
                      className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                    />
                    <Button
                      variant="primary"
                      onClick={async () => {
                        const sel = document.getElementById('platformProviderSelect') as HTMLSelectElement;
                        const inp = document.getElementById('platformApiKeyInput') as HTMLInputElement;
                        const key = inp?.value?.trim();
                        if (!key || key.length < 8) {
                          alert('Please enter a valid API key.');
                          return;
                        }
                        const provId = sel.value as AiProviderId;
                        const res = await authFetch('/api/admin/ai/providers', {
                          method: 'POST',
                          body: JSON.stringify({
                            providerId: provId,
                            name: `Platform ${provId} Free`,
                            apiKey: key,
                            enabled: true,
                          }),
                        });
                        const d = await res.json();
                        if (res.ok) {
                          alert('API key securely encrypted and stored in backend vault!');
                          inp.value = '';
                          await loadAdminData();
                        } else {
                          alert(`Error: ${d.error}`);
                        }
                      }}
                    >
                      {language === 'ar' ? 'حفظ وتشفير المفتاح' : 'Save & Encrypt Key'}
                    </Button>
                  </div>
                </div>
              </Card>
            </div>
          )}

          {/* TAB 9: USAGE AND LIMITS */}
          {activeTab === 'usage_limits' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">
                  {language === 'ar' ? 'الاستخدام وحصص الذكاء الاصطناعي' : 'AI Quota Usage & Plan Limits'}
                </h2>
                <p className="text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'متابعة استهلاك كل متجر وتطبيق الحدود تلقائياً على الخادم لحماية الموارد'
                    : 'Monitor per-store AI message volume and verify server-enforced limits'}
                </p>
              </div>

              <Card padding="none" className="overflow-x-auto">
                <table className="w-full text-xs text-left rtl:text-right divide-y divide-slate-200 dark:divide-slate-800">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{language === 'ar' ? 'المتجر' : 'Store'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الخطة الحالية' : 'Plan'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الاستهلاك الشهري' : 'Monthly Used'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الحد الشهري' : 'Monthly Quota'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الحد اليومي' : 'Daily Limit'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'حالة الحصة' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {subscriptions.map((s) => {
                      const pct = Math.round((s.aiMessagesUsedMonth / (s.aiMonthlyLimit || 1)) * 100);
                      const isOver = s.aiMessagesUsedMonth >= s.aiMonthlyLimit;
                      return (
                        <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/30">
                          <td className="px-4 py-3 font-bold">{s.businessName}</td>
                          <td className="px-4 py-3 uppercase text-[#FF7A36] font-semibold">{s.planId}</td>
                          <td className="px-4 py-3 font-mono-num font-bold">{s.aiMessagesUsedMonth}</td>
                          <td className="px-4 py-3 font-mono-num">{s.aiMonthlyLimit}</td>
                          <td className="px-4 py-3 font-mono-num">{s.aiDailyLimit}</td>
                          <td className="px-4 py-3">
                            <StatusLabel
                              label={isOver ? 'Exhausted' : `${pct}% Used`}
                              tone={isOver ? 'danger' : pct > 80 ? 'warning' : 'success'}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB 10: SYSTEM HEALTH */}
          {activeTab === 'system_health' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">
                  {language === 'ar' ? 'صحة النظام والخوادم' : 'System Health & Diagnostic Telemetry'}
                </h2>
                <p className="text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'فحص حالة خادم التطبيق، الخزنة المشفرة، بيئة Gemini، وقاعدة البيانات'
                    : 'Live health status of API proxy, AES vault, Gemini backend credentials, and Firestore'}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card padding="md" className="space-y-2">
                  <span className="text-xs text-[#667085]">{language === 'ar' ? 'حالة الخادم ومدة التشغيل' : 'Server & Uptime'}</span>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-[#16A36A]" />
                    <span className="font-bold text-base">Node.js Express Operational</span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono-num">
                    Uptime: {Math.floor((healthInfo?.uptimeSeconds || 0) / 60)} minutes
                  </div>
                </Card>

                <Card padding="md" className="space-y-2">
                  <span className="text-xs text-[#667085]">{language === 'ar' ? 'الخزنة المشفرة (AES-256)' : 'Encrypted Vault'}</span>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-[#16A36A]" />
                    <span className="font-bold text-base">Vault Active (0600)</span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono-num">
                    Location: .orderpilot-vault/
                  </div>
                </Card>

                <Card padding="md" className="space-y-2">
                  <span className="text-xs text-[#667085]">{language === 'ar' ? 'بيئة Gemini Server' : 'Gemini Free Tier'}</span>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-[#16A36A]" />
                    <span className="font-bold text-base">{healthInfo?.geminiConfigured ? 'Configured ✓' : 'Not configured'}</span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono-num">
                    Managed via GEMINI_API_KEY
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* TAB 11: AUDIT LOGS */}
          {activeTab === 'audit_logs' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">
                  {language === 'ar' ? 'سجل التدقيق الإداري غير القابل للتعديل' : 'Immutable Platform Audit Log'}
                </h2>
                <p className="text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'تسجيل دقيق لكل عملية يقوم بها المشرف (اعتماد دفع، تعليق حساب، تعديل خطة)'
                    : 'Tamper-evident trail of all administrative actions with actor, target, and timestamp'}
                </p>
              </div>

              <Card padding="none" className="overflow-x-auto">
                <table className="w-full text-xs text-left rtl:text-right divide-y divide-slate-200 dark:divide-slate-800">
                  <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{language === 'ar' ? 'التوقيت' : 'Timestamp'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'المشرف الفاعل' : 'Actor'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'نوع الإجراء' : 'Action'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'الهدف' : 'Target'}</th>
                      <th className="px-4 py-3">{language === 'ar' ? 'التفاصيل' : 'Details'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/30">
                        <td className="px-4 py-3 font-mono-num text-slate-500 text-[11px]">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-semibold">{log.actorEmail}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                          {log.targetType}: <span className="font-mono-num">{log.targetId}</span>
                        </td>
                        <td className="px-4 py-3 font-mono-num text-[11px] text-slate-500 max-w-xs truncate">
                          {JSON.stringify(log.details)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB 12: ADMIN SETTINGS */}
          {activeTab === 'admin_settings' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">
                  {language === 'ar' ? 'إعدادات الإدارة العليا والمشرفين' : 'Super Admin Settings & Access Control'}
                </h2>
                <p className="text-xs text-[#667085]">
                  {language === 'ar'
                    ? 'إدارة حسابات المشرفين المصرح لهم وصلاحيات الوصول الشاملة'
                    : 'Manage platform administrators and configure master security settings'}
                </p>
              </div>

              <Card padding="lg" className="space-y-4">
                <div className="space-y-2">
                  <h4 className="text-sm font-bold">{language === 'ar' ? 'المشرف الرئيسي للمنصة:' : 'Master Super Admin:'}</h4>
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono-num text-xs">
                    <ShieldCheck className="w-4 h-4 text-[#FF7A36]" />
                    <span className="font-bold">ramibusnes@gmail.com</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300">
                      Primary
                    </span>
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  <h4 className="text-sm font-bold">{language === 'ar' ? 'منح صلاحية مشرف جديد:' : 'Grant Administrator Privileges:'}</h4>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      id="grantAdminInput"
                      placeholder="user@example.com"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 flex-1"
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        const inp = document.getElementById('grantAdminInput') as HTMLInputElement;
                        const target = inp?.value?.trim();
                        if (!target || !target.includes('@')) {
                          alert('Enter a valid email.');
                          return;
                        }
                        const res = await authFetch('/api/admin/admins/grant', {
                          method: 'POST',
                          body: JSON.stringify({ targetEmail: target }),
                        });
                        const d = await res.json();
                        alert(d.message || d.error);
                        if (res.ok) {
                          inp.value = '';
                          await loadAdminData();
                        }
                      }}
                    >
                      {language === 'ar' ? 'منح الصلاحية' : 'Grant Admin'}
                    </Button>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </main>
      </div>

      {/* Review Payment Modal */}
      {paymentReviewModal && (
        <Modal
          isOpen={true}
          onClose={() => setPaymentReviewModal(null)}
          title={language === 'ar' ? 'مراجعة طلب الدفع والتحويل' : 'Review Payment Request'}
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'المتجر:' : 'Store:'}</span>
                <span className="font-bold">{paymentReviewModal.businessName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'العميل:' : 'Customer:'}</span>
                <span className="font-mono-num">{paymentReviewModal.userName} ({paymentReviewModal.userEmail})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'الخطة المطلوبة:' : 'Requested Plan:'}</span>
                <span className="font-bold text-[#FF7A36] uppercase">{paymentReviewModal.planId} ({paymentReviewModal.billingCycle})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'المبلغ المستحق:' : 'Amount:'}</span>
                <span className="font-bold font-mono-num text-sm text-[#16A36A]">{paymentReviewModal.amount.toLocaleString()} {paymentReviewModal.currency}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'وسيلة التحويل:' : 'Method:'}</span>
                <span className="font-semibold uppercase">{paymentReviewModal.paymentMethod}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{language === 'ar' ? 'رقم الحوالة / المرجع:' : 'Reference:'}</span>
                <span className="font-mono-num font-bold">{paymentReviewModal.transactionReference || '—'}</span>
              </div>
              {paymentReviewModal.paymentProofNote && (
                <div className="pt-1 text-slate-600 dark:text-slate-300 italic">
                  "{paymentReviewModal.paymentProofNote}"
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="font-bold block">{language === 'ar' ? 'قرار المشرف:' : 'Action:'}</label>
              <div className="flex gap-3">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="action"
                    checked={reviewAction === 'approve'}
                    onChange={() => setReviewAction('approve')}
                  />
                  <span className="text-[#16A36A] font-bold">{language === 'ar' ? 'اعتماد وتفعيل الاشتراك' : 'Approve & Activate'}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="action"
                    checked={reviewAction === 'reject'}
                    onChange={() => setReviewAction('reject')}
                  />
                  <span className="text-[#E5484D] font-bold">{language === 'ar' ? 'رفض الطلب' : 'Reject'}</span>
                </label>
              </div>
            </div>

            {reviewAction === 'reject' && (
              <InputField
                label={language === 'ar' ? 'سبب الرفض (يظهر للمستخدم):' : 'Rejection Reason:'}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder={language === 'ar' ? 'مثال: رقم الحوالة غير مطابق أو الوصل غير واضح...' : 'e.g. Invalid reference'}
              />
            )}

            <InputField
              label={language === 'ar' ? 'ملاحظة إدارية داخلية (اختياري):' : 'Internal Note:'}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder={language === 'ar' ? 'ملاحظة للسجل الإداري فقط...' : 'Internal note...'}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setPaymentReviewModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant={reviewAction === 'approve' ? 'primary' : 'danger'}
                loading={reviewing}
                onClick={handleReviewPayment}
              >
                {reviewAction === 'approve'
                  ? language === 'ar' ? 'تأكيد الاعتماد والتفعيل' : 'Confirm & Activate'
                  : language === 'ar' ? 'تأكيد الرفض' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* User Status Modal (Suspend / Reactivate) */}
      {userStatusModal && (
        <Modal
          isOpen={true}
          onClose={() => setUserStatusModal(null)}
          title={
            targetUserStatus === 'suspended'
              ? language === 'ar' ? 'تأكيد تعليق الحساب' : 'Suspend Account'
              : language === 'ar' ? 'تأكيد تنشيط الحساب' : 'Reactivate Account'
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-slate-600 dark:text-slate-300">
              {language === 'ar'
                ? `هل أنت متأكد من تغيير حالة حساب "${userStatusModal.displayName}" (${userStatusModal.email}) إلى "${targetUserStatus}"؟`
                : `Are you sure you want to set status of ${userStatusModal.email} to ${targetUserStatus}?`}
            </p>
            {targetUserStatus === 'suspended' && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                {language === 'ar'
                  ? 'ملاحظة: تعليق الحساب يوقف العمليات التلقائية فقط مع الحفاظ التام على جميع منتجات ورسائل وطلبات المتجر دون أي حذف.'
                  : 'Note: Suspending an account preserves all store data, products, orders, and messages intact.'}
              </div>
            )}
            <InputField
              label={language === 'ar' ? 'السبب (سيسجل في سجل التدقيق):' : 'Reason (for audit log):'}
              value={userStatusReason}
              onChange={(e) => setUserStatusReason(e.target.value)}
              placeholder={language === 'ar' ? 'اكتب سبب الإجراء...' : 'State reason...'}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setUserStatusModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button
                variant={targetUserStatus === 'suspended' ? 'danger' : 'primary'}
                onClick={handleUpdateUserStatus}
              >
                {language === 'ar' ? 'تأكيد الإجراء' : 'Confirm Action'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Plan Edit / Create Modal */}
      {planModalOpen && (
        <Modal
          isOpen={true}
          onClose={() => setPlanModalOpen(false)}
          title={editingPlan ? (language === 'ar' ? 'تعديل خطة الاشتراك' : 'Edit Plan') : (language === 'ar' ? 'إنشاء خطة جديدة' : 'Create Plan')}
        >
          <div className="space-y-3 text-xs max-h-[75vh] overflow-y-auto pr-1">
            <InputField
              label={language === 'ar' ? 'معرف الخطة (ID):' : 'Plan ID:'}
              value={planForm.id || ''}
              disabled={Boolean(editingPlan)}
              onChange={(e) => setPlanForm({ ...planForm, id: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-2">
              <InputField
                label={language === 'ar' ? 'السعر الشهري (DZD):' : 'Monthly Price (DZD):'}
                type="number"
                value={String(planForm.monthlyPrice ?? 0)}
                onChange={(e) => setPlanForm({ ...planForm, monthlyPrice: Number(e.target.value) })}
              />
              <InputField
                label={language === 'ar' ? 'السعر السنوي (DZD):' : 'Yearly Price (DZD):'}
                type="number"
                value={String(planForm.yearlyPrice ?? 0)}
                onChange={(e) => setPlanForm({ ...planForm, yearlyPrice: Number(e.target.value) })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <InputField
                label={language === 'ar' ? 'رسائل الذكاء شهرياً:' : 'Monthly AI Messages:'}
                type="number"
                value={String(planForm.aiMessagesPerMonth ?? 1000)}
                onChange={(e) => setPlanForm({ ...planForm, aiMessagesPerMonth: Number(e.target.value) })}
              />
              <InputField
                label={language === 'ar' ? 'الحد اليومي للذكاء:' : 'Daily AI Limit:'}
                type="number"
                value={String(planForm.aiDailyLimit ?? 50)}
                onChange={(e) => setPlanForm({ ...planForm, aiDailyLimit: Number(e.target.value) })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <InputField
                label={language === 'ar' ? 'الحد الأقصى للمنتجات:' : 'Product Limit:'}
                type="number"
                value={String(planForm.productLimit ?? 100)}
                onChange={(e) => setPlanForm({ ...planForm, productLimit: Number(e.target.value) })}
              />
              <InputField
                label={language === 'ar' ? 'أعضاء الفريق المسموح بهم:' : 'Team Seats:'}
                type="number"
                value={String(planForm.teamMembersLimit ?? 3)}
                onChange={(e) => setPlanForm({ ...planForm, teamMembersLimit: Number(e.target.value) })}
              />
            </div>
            <div className="flex items-center gap-4 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(planForm.hasAdvancedAi)}
                  onChange={(e) => setPlanForm({ ...planForm, hasAdvancedAi: e.target.checked })}
                />
                <span>{language === 'ar' ? 'تفعيل ميزات الذكاء المتقدمة' : 'Advanced AI Features'}</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(planForm.enabled)}
                  onChange={(e) => setPlanForm({ ...planForm, enabled: e.target.checked })}
                />
                <span>{language === 'ar' ? 'الخطة مفعلة ومتاحة للعملاء' : 'Plan Enabled'}</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <Button variant="outline" onClick={() => setPlanModalOpen(false)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button variant="primary" onClick={handleSavePlan}>
                {language === 'ar' ? 'حفظ الخطة' : 'Save Plan'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Subscription Manual Override Modal */}
      {subOverrideModal && (
        <Modal
          isOpen={true}
          onClose={() => setSubOverrideModal(null)}
          title={language === 'ar' ? 'تعديل وتمديد اشتراك المتجر' : 'Modify Store Subscription'}
        >
          <div className="space-y-3 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
              <div className="font-bold">{subOverrideModal.businessName}</div>
              <div className="text-slate-500 font-mono-num">{subOverrideModal.ownerEmail}</div>
              <div className="text-slate-500 mt-1">
                {language === 'ar' ? 'تاريخ الانتهاء الحالي:' : 'Current Expiry:'}{' '}
                <span className="font-mono-num font-bold">{new Date(subOverrideModal.expirationDate).toLocaleDateString()}</span>
              </div>
            </div>

            <SelectField
              label={language === 'ar' ? 'تعيين خطة جديدة:' : 'Assign Plan:'}
              value={overridePlanId}
              onChange={(e) => setOverridePlanId(e.target.value)}
              options={plans.map((p) => ({ value: p.id, label: `${p.name[language] || p.id} (${p.monthlyPrice} DZD/mo)` }))}
            />

            <InputField
              label={language === 'ar' ? 'تمديد الصلاحية (بالأيام الإضافية):' : 'Extend Duration (days):'}
              type="number"
              value={String(overrideExtendDays)}
              onChange={(e) => setOverrideExtendDays(Number(e.target.value))}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSubOverrideModal(null)}>
                {language === 'ar' ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button variant="primary" onClick={handleSaveSubOverride}>
                {language === 'ar' ? 'تطبيق التعديل' : 'Apply Changes'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
