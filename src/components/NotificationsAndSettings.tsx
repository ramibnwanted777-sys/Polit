import React, { useState, useEffect } from 'react';
import {
  Bell,
  CheckCheck,
  CreditCard,
  Download,
  HelpCircle,
  Plus,
  Shield,
  Trash2,
  Users,
  Upload,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  Lock,
} from 'lucide-react';
import type {
  Currency,
  Language,
  NavSectionId,
  TeamRole,
  ThemeMode,
  UiMode,
  SubscriptionPlan,
  BusinessSubscriptionRecord,
  PaymentRequest,
  PaymentInstructions,
} from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { evaluateResourceUsageThreshold } from '../shared/aiRouter';
import { AiProvidersPage } from './AiProvidersPage';
import {
  auth,
  createPaymentRequestInFirestore,
  getDefaultSubscriptionPlans,
  getFirebaseAuthHeaders,
  loadBusinessPaymentRequestsFromFirestore,
  loadBusinessSubscriptionFromFirestore,
  loadSubscriptionPlansFromFirestore,
  updateFirebaseAccountPassword,
} from '../services/firebaseClient';
import { isSupabaseConfigured, updateAccountPassword } from '../services/supabaseClient';
import { Button, Card, InputField, Modal, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';
import { FirebaseDiagnosticsCard } from './FirebaseDiagnosticsCard';

interface NotificationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const items = workspace.notifications.filter((n) =>
    filter === 'unread' ? !n.read : true
  );

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      onToast('Browser notifications unavailable.', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    onToast(
      perm === 'granted'
        ? language === 'ar'
          ? 'تم تفعيل إشعارات المتصفح.'
          : 'Browser notifications enabled.'
        : language === 'ar'
        ? 'تم رفض إذن إشعارات المتصفح.'
        : 'Browser notification permission not granted.',
      perm === 'granted' ? 'success' : 'info'
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.notifications}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'تنبيهات الطلبات الجديدة، انخفاض المخزون، وحالة حصص الذكاء'
              : 'Alerts for pending orders, low stock, AI quota, and channel health'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" icon={<Bell className="w-4 h-4" />} onClick={requestBrowserNotifications}>
            {language === 'ar' ? 'إشعارات المتصفح' : 'Browser Alerts'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCheck className="w-4 h-4" />}
            onClick={() =>
              onUpdateWorkspace((prev) => ({
                ...prev,
                notifications: prev.notifications.map((n) => ({ ...n, read: true })),
              }))
            }
          >
            {language === 'ar' ? 'تحديد الكل كمقروء' : 'Mark All Read'}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('notifications')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'all' ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
          }`}
        >
          {t.common.all}
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'unread' ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
          }`}
        >
          {language === 'ar' ? 'غير مقروءة' : 'Unread'}
        </button>
      </div>

      <div className="space-y-3">
        {items.length === 0 ? (
          <Card padding="lg" className="text-center text-xs text-[#667085]">
            {t.common.empty}
          </Card>
        ) : (
          items.map((n) => (
            <Card key={n.id} padding="md" className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {n.title}
                  </span>
                  {!n.read && <StatusLabel label={language === 'ar' ? 'جديد' : 'New'} tone="accent" />}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">{n.body}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!n.read && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        notifications: prev.notifications.map((item) =>
                          item.id === n.id ? { ...item, read: true } : item
                        ),
                      }))
                    }
                  >
                    {language === 'ar' ? 'مقروء' : 'Read'}
                  </Button>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${n.title}`}
                  onClick={() =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      notifications: prev.notifications.filter((item) => item.id !== n.id),
                    }))
                  }
                  className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </Card>
          ))
        )}
      </div>
    </div>
  );
};

interface SettingsPageProps {
  workspace: WorkspaceState;
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onNavigate: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  workspace,
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onUpdateWorkspace,
  onNavigate,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [sectionTab, setSectionTab] = useState<
    'general' | 'delivery' | 'team' | 'billing' | 'security' | 'advanced'
  >('general');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('support_agent');
  const [newArea, setNewArea] = useState('');
  const [newFee, setNewFee] = useState('500');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Live Subscription & Payment Request States
  const [livePlans, setLivePlans] = useState<SubscriptionPlan[]>(() => getDefaultSubscriptionPlans());
  const [liveSub, setLiveSub] = useState<BusinessSubscriptionRecord | null>(null);
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedPlanForPayment, setSelectedPlanForPayment] = useState<SubscriptionPlan | null>(null);
  const [paymentCycle, setPaymentCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [paymentRefNumber, setPaymentRefNumber] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentProofData, setPaymentProofData] = useState<string | undefined>();
  const [paymentProofFileName, setPaymentProofFileName] = useState<string | undefined>();
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentInstructions, setPaymentInstructions] = useState<PaymentInstructions | null>(null);

  // Resource Usage Metrics (70% / 85% / 95% Threshold Alerts)
  const [aiUsageCounts, setAiUsageCounts] = useState<{ dailyUsed: number; dailyLimit: number }>({
    dailyUsed: workspace.aiUsageRecords.length,
    dailyLimit: workspace.aiSettings.dailyMessageLimit || 100,
  });

  // Password Change State
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ msg: string; isError?: boolean } | null>(null);

  useEffect(() => {
    if (sectionTab !== 'billing') return;
    void (async () => {
      const authHeaders = await getFirebaseAuthHeaders();
      // Fetch live AI service usage status alongside billing
      void fetch(`/api/ai/service-status/${encodeURIComponent(workspace.business.id)}`, {
        headers: authHeaders,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && typeof d.businessDailyUsed === 'number' && typeof d.businessDailyLimit === 'number') {
            setAiUsageCounts({ dailyUsed: d.businessDailyUsed, dailyLimit: d.businessDailyLimit });
          }
        })
        .catch(() => {});

      void fetch('/api/payment-instructions')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.ok && d.instructions) {
            setPaymentInstructions(d.instructions as PaymentInstructions);
          }
        })
        .catch(() => {});

      const currentUser = auth.currentUser;
      if (currentUser && !isSupabaseConfigured()) {
        try {
          const [plansList, subState, reqsList] = await Promise.all([
            loadSubscriptionPlansFromFirestore(true),
            loadBusinessSubscriptionFromFirestore(workspace.business.id, {
              ownerId: workspace.business.ownerId,
              businessName: workspace.business.name,
              ownerEmail: currentUser.email || workspace.subscription.billingEmail,
            }),
            loadBusinessPaymentRequestsFromFirestore(currentUser.uid, workspace.business.id),
          ]);
          setLivePlans(plansList.length > 0 ? plansList : getDefaultSubscriptionPlans());
          if (subState.subscription) {
            setLiveSub(subState.subscription);
            setDaysRemaining(subState.daysRemaining);
          }
          setPaymentRequests(reqsList);
          return;
        } catch {
          // Fall back gracefully to server/defaults below
        }
      }

      try {
        const [plansRes, subRes, reqsRes] = await Promise.all([
          fetch('/api/plans'),
          fetch(`/api/subscriptions/${workspace.business.id}`, { headers: authHeaders }),
          fetch(`/api/payment-requests/${workspace.business.id}`, { headers: authHeaders }),
        ]);
        if (plansRes.ok) {
          const data = await plansRes.json();
          if (data.plans) setLivePlans(data.plans);
        }
        if (subRes.ok) {
          const data = await subRes.json();
          if (data.subscription) {
            setLiveSub(data.subscription);
            setDaysRemaining(data.daysRemaining);
          }
        }
        if (reqsRes.ok) {
          const data = await reqsRes.json();
          if (data.requests) setPaymentRequests(data.requests);
        }
      } catch {
        setLivePlans(getDefaultSubscriptionPlans());
      }
    })();
  }, [sectionTab, workspace.business.id, workspace.business.name, workspace.business.ownerId, workspace.subscription.billingEmail]);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    if (newPassword.length < 6) {
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل.'
            : 'New password must be at least 6 characters.',
        isError: true,
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'كلمتا المرور غير متطابقتين.'
            : 'Passwords do not match.',
        isError: true,
      });
      return;
    }

    setChangingPassword(true);
    try {
      if (auth.currentUser) {
        await updateFirebaseAccountPassword(newPassword);
      } else if (isSupabaseConfigured()) {
        const res = await updateAccountPassword(newPassword);
        if (res.error) {
          setPasswordFeedback({ msg: res.error, isError: true });
          return;
        }
      } else {
        setPasswordFeedback({
          msg:
            language === 'ar'
              ? 'يرجى تسجيل الدخول بحساب Firebase أو Supabase لتغيير كلمة المرور.'
              : 'Sign in with Firebase or Supabase to update your password.',
          isError: true,
        });
        return;
      }
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'تم تحديث كلمة المرور بنجاح.'
            : 'Your password has been updated successfully.',
      });
      onToast(
        language === 'ar' ? 'تم تغيير كلمة المرور بنجاح.' : 'Password updated.',
        'success'
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setPasswordFeedback({
        msg: raw.includes('auth/requires-recent-login')
          ? language === 'ar'
            ? 'يتطلب تغيير كلمة المرور إعادة تسجيل الدخول حديثاً لأسباب أمنية.'
            : 'Please re-authenticate (log out and sign in again) before changing your password.'
          : raw,
        isError: true,
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const compressImageDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!file.type.startsWith('image/')) {
          resolve(dataUrl);
          return;
        }
        const img = new Image();
        img.onerror = () => resolve(dataUrl);
        img.onload = () => {
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          let out = canvas.toDataURL('image/jpeg', 0.72);
          if (out.length > 140000) {
            out = canvas.toDataURL('image/jpeg', 0.45);
          }
          resolve(out);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      onToast(language === 'ar' ? 'حجم الملف يجب ألا يتجاوز 5 ميغابايت.' : 'File size must be under 5MB.', 'error');
      return;
    }
    try {
      const processed = await compressImageDataUrl(file);
      if (processed.length > 148000) {
        onToast(
          language === 'ar'
            ? 'حجم الملف بعد الضغط ما زال كبيراً. يرجى اختيار صورة أصغر للإيصال.'
            : 'Receipt file is too large for cloud storage. Please upload a smaller image.',
          'error'
        );
        return;
      }
      setPaymentProofData(processed);
      setPaymentProofFileName(file.name);
    } catch {
      onToast(language === 'ar' ? 'تعذر قراءة ملف الإيصال.' : 'Unable to read receipt file.', 'error');
    }
  };

  const handleSubmitPaymentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlanForPayment) return;
    setSubmittingPayment(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const currentUser = auth.currentUser;
      if (currentUser) {
        const created = await createPaymentRequestInFirestore({
          businessId: workspace.business.id,
          businessName: workspace.business.name,
          ownerId: currentUser.uid,
          ownerEmail: currentUser.email || workspace.subscription.billingEmail || '',
          plan: selectedPlanForPayment,
          billingCycle: paymentCycle,
          proofData: paymentProofData,
          proofFileName: paymentProofFileName,
          referenceNumber: paymentRefNumber.trim(),
          customerNotes: paymentNotes.trim(),
        });

        // Fire-and-forget sync to server vault
        void fetch('/api/payment-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            businessId: workspace.business.id,
            businessName: workspace.business.name,
            ownerId: currentUser.uid,
            ownerEmail: currentUser.email || workspace.subscription.billingEmail || '',
            planId: selectedPlanForPayment.id,
            billingCycle: paymentCycle,
            proofData: paymentProofData,
            proofFileName: paymentProofFileName,
            referenceNumber: paymentRefNumber.trim(),
            customerNotes: paymentNotes.trim(),
          }),
        }).catch(() => {});

        setPaymentRequests((prev) => [created, ...prev]);
      } else {
        const res = await fetch('/api/payment-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            businessId: workspace.business.id,
            businessName: workspace.business.name,
            ownerId: workspace.business.ownerId,
            ownerEmail: workspace.subscription.billingEmail || '',
            planId: selectedPlanForPayment.id,
            billingCycle: paymentCycle,
            proofData: paymentProofData,
            proofFileName: paymentProofFileName,
            referenceNumber: paymentRefNumber.trim(),
            customerNotes: paymentNotes.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          onToast(data.error || 'Failed to submit payment request.', 'error');
          return;
        }
        const reqsRes = await fetch(`/api/payment-requests/${workspace.business.id}`, {
          headers: authHeaders,
        });
        if (reqsRes.ok) {
          const d = await reqsRes.json();
          setPaymentRequests(d.requests || []);
        }
      }

      onToast(
        language === 'ar'
          ? 'تم إرسال طلب الدفع بنجاح! سيقوم المشرف بمراجعته وتفعيل اشتراكك قريباً.'
          : 'Payment request submitted! The administrator will review and activate your plan.',
        'success'
      );
      setPaymentModalOpen(false);
      setPaymentRefNumber('');
      setPaymentNotes('');
      setPaymentProofData(undefined);
      setPaymentProofFileName(undefined);
    } catch {
      onToast(
        language === 'ar'
          ? 'تعذر إرسال طلب الدفع. تأكد من اتصالك بالإنترنت.'
          : 'Connection error submitting payment request.',
        'error'
      );
    } finally {
      setSubmittingPayment(false);
    }
  };

  const uiMode: UiMode = workspace.business.uiMode || 'simple';

  const handleExportAllJson = () => {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orderpilot-export-${workspace.business.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(language === 'ar' ? 'تم تصدير جميع بيانات المتجر.' : 'Workspace exported.', 'success');
  };

  const handleInviteMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    onUpdateWorkspace((prev) => ({
      ...prev,
      teamMembers: [
        ...prev.teamMembers,
        {
          id: `mem_${Date.now()}`,
          businessId: prev.business.id,
          userId: `invited_${Date.now()}`,
          displayName: inviteName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
          status: 'invited',
          createdAt: new Date().toISOString(),
        },
      ],
      auditLogs: [
        {
          id: `log_${Date.now()}`,
          businessId: prev.business.id,
          actorName: 'Owner',
          action: `Invited ${inviteEmail.trim()} as ${inviteRole}`,
          target: 'Team RBAC',
          createdAt: new Date().toISOString(),
        },
        ...prev.auditLogs,
      ],
    }));
    setInviteName('');
    setInviteEmail('');
    onToast(language === 'ar' ? 'تمت إضافة العضو للفريق.' : 'Team member invited.', 'success');
  };

  const plans = [
    {
      id: 'free_trial',
      name: 'Free Trial',
      price: '0 DZD',
      limits: '100 conversations · 1 channel · 20 products · 2 team members',
    },
    {
      id: 'starter',
      name: 'Starter',
      price: '3,900 DZD / mo',
      limits: '1,000 conversations · 2 channels · 100 products · 3 team members',
    },
    {
      id: 'pro',
      name: 'Pro',
      price: '7,900 DZD / mo',
      limits: '5,000 conversations · 3 channels · Unlimited products · 10 team members',
    },
    {
      id: 'business',
      name: 'Business',
      price: '14,900 DZD / mo',
      limits: 'Unlimited conversations · 3 channels · Priority RBAC & Audit Logs',
    },
  ] as const;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.settings}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'إدارة المتجر، اللغة، المظهر، التوصيل، صلاحيات الفريق، الاشتراك، والأمان'
              : 'Store profile, localization, delivery zones, RBAC team, billing architecture, and privacy'}
          </p>
        </div>
        <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('settings')}>
          {t.common.showMeHow}
        </Button>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        {(
          [
            { id: 'general', label: language === 'ar' ? 'المتجر والمظهر' : 'General & UI' },
            { id: 'delivery', label: language === 'ar' ? 'التوصيل والروابط' : 'Delivery & Shortcuts' },
            { id: 'team', label: language === 'ar' ? 'الفريق والصلاحيات' : 'Team & RBAC' },
            { id: 'billing', label: language === 'ar' ? 'الاشتراك والفوترة' : 'Billing & Plans' },
            { id: 'security', label: language === 'ar' ? 'الخصوصية والبيانات' : 'Privacy & Export' },
            { id: 'advanced', label: language === 'ar' ? 'إعدادات متقدمة' : 'Advanced' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
              sectionTab === tab.id ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {sectionTab === 'general' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">{language === 'ar' ? 'ملف المتجر' : 'Business Profile'}</h2>
            <InputField
              label={language === 'ar' ? 'اسم المتجر' : 'Business Name'}
              value={workspace.business.name}
              onChange={(e) =>
                onUpdateWorkspace((prev) => ({
                  ...prev,
                  business: { ...prev.business, name: e.target.value },
                  knowledge: { ...prev.knowledge, businessName: e.target.value },
                }))
              }
            />
            <SelectField
              label={language === 'ar' ? 'العملة الافتراضية' : 'Currency'}
              value={workspace.business.currency}
              onChange={(e) =>
                onUpdateWorkspace((prev) => ({
                  ...prev,
                  business: { ...prev.business, currency: e.target.value as Currency },
                }))
              }
            >
              <option value="DZD">DZD</option>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="MAD">MAD</option>
              <option value="TND">TND</option>
            </SelectField>
            <Button
              variant="primary"
              onClick={() =>
                onToast(language === 'ar' ? 'تم حفظ إعدادات المتجر.' : 'Store settings saved.', 'success')
              }
            >
              {t.common.save}
            </Button>
          </Card>

          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">{language === 'ar' ? 'اللغة والمظهر ووضع الواجهة' : 'Language, Appearance & Beginner Mode'}</h2>
            <SelectField
              label={t.topbar.language}
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as Language)}
            >
              <option value="ar">العربية (RTL)</option>
              <option value="fr">Français (LTR)</option>
              <option value="en">English (LTR)</option>
            </SelectField>
            <ToggleSwitch
              checked={theme === 'dark'}
              onChange={() => onToggleTheme()}
              label={language === 'ar' ? 'الوضع الداكن (Dark Mode)' : 'Dark Mode'}
            />

            <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2.5">
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'وضع سهولة الاستخدام (Beginner Mode)' : 'Interface Mode'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      id: 'simple' as UiMode,
                      title: language === 'ar' ? 'الوضع البسيط (للمبتدئين)' : 'Simple Mode (Beginner)',
                      desc:
                        language === 'ar'
                          ? 'يعرض أهم الصفحات اليومية فقط بدون تعقيد مع إبقاء بياناتك محفوظة.'
                          : 'Focuses on essential daily pages while keeping all data intact.',
                    },
                    {
                      id: 'advanced' as UiMode,
                      title: language === 'ar' ? 'الوضع المتقدم (الكامل)' : 'Advanced Mode (Full)',
                      desc:
                        language === 'ar'
                          ? 'يظهر جميع الأقسام المتقدمة (التحليلات، القواعد، القنوات، السجلات...).'
                          : 'Shows all advanced modules (Analytics, Automations, Channels, Logs).',
                    },
                  ]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        business: { ...prev.business, uiMode: m.id },
                      }));
                      onToast(
                        m.id === 'simple'
                          ? language === 'ar'
                            ? 'تم التبديل إلى الوضع البسيط.'
                            : 'Switched to Simple Mode.'
                          : language === 'ar'
                          ? 'تم التبديل إلى الوضع المتقدم.'
                          : 'Switched to Advanced Mode.',
                        'success'
                      );
                    }}
                    className={`p-3 rounded-xl border text-start cursor-pointer transition-colors ${
                      uiMode === m.id
                        ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/10'
                        : 'border-[#E5E7EB] dark:border-[#263247]'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {m.title}
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                      {m.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'delivery' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">{language === 'ar' ? 'مناطق وأسعار التوصيل' : 'Delivery Areas & Fees'}</h2>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <InputField
                label={language === 'ar' ? 'المنطقة' : 'Area'}
                value={newArea}
                onChange={(e) => setNewArea(e.target.value)}
              />
              <InputField
                label={language === 'ar' ? 'السعر' : 'Fee'}
                type="number"
                value={newFee}
                onChange={(e) => setNewFee(e.target.value)}
              />
              <Button
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => {
                  if (!newArea.trim()) return;
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: {
                      ...prev.business,
                      deliveryAreas: [
                        ...prev.business.deliveryAreas,
                        { id: `area_${Date.now()}`, name: newArea.trim(), fee: Number(newFee) || 0, estimatedDays: '24-48h' },
                      ],
                    },
                  }));
                  setNewArea('');
                }}
              >
                {t.common.add}
              </Button>
            </div>
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
              {workspace.business.deliveryAreas.map((a) => (
                <div key={a.id} className="py-2 flex items-center justify-between">
                  <span>{a.name}</span>
                  <span className="font-mono-num font-bold">
                    {a.fee} {workspace.business.currency}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card padding="lg" className="space-y-3">
            <h2 className="text-base font-bold">{language === 'ar' ? 'اختصارات الأقسام' : 'Quick Configuration Links'}</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" onClick={() => onNavigate('ai_employee')}>{t.nav.ai_employee}</Button>
              <Button variant="outline" onClick={() => onNavigate('setup_assistant')}>{t.nav.setup_assistant}</Button>
              <Button variant="outline" onClick={() => onNavigate('integrations')}>{t.nav.integrations}</Button>
              <Button variant="outline" onClick={() => onNavigate('products')}>{t.nav.products}</Button>
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'team' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#FF7A36]" />
              <h2 className="text-base font-bold">{language === 'ar' ? 'إدارة الفريق والصلاحيات' : 'Team & Role Permissions'}</h2>
            </div>
            <form onSubmit={handleInviteMember} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <InputField label={language === 'ar' ? 'الاسم' : 'Name'} value={inviteName} onChange={(e) => setInviteName(e.target.value)} required />
              <InputField label={language === 'ar' ? 'البريد' : 'Email'} type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
              <SelectField label={language === 'ar' ? 'الدور' : 'Role'} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)}>
                <option value="admin">Admin</option>
                <option value="manager">Manager</option>
                <option value="support_agent">Support Agent</option>
                <option value="viewer">Viewer</option>
              </SelectField>
              <Button type="submit" variant="primary">{language === 'ar' ? 'دعوة عضو' : 'Invite'}</Button>
            </form>

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
              {workspace.teamMembers.map((m) => (
                <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">{m.displayName}</div>
                    <div className="text-xs text-[#667085]">{m.email} · {m.status}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      disabled={m.role === 'owner'}
                      value={m.role}
                      onChange={(e) =>
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          teamMembers: prev.teamMembers.map((item) =>
                            item.id === m.id ? { ...item, role: e.target.value as TeamRole } : item
                          ),
                        }))
                      }
                      className="h-9 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-2 text-xs"
                    >
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="manager">Manager</option>
                      <option value="support_agent">Support Agent</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    {m.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            teamMembers: prev.teamMembers.filter((item) => item.id !== m.id),
                          }))
                        }
                        className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card padding="lg" className="space-y-3">
            <h3 className="text-sm font-bold">{language === 'ar' ? 'سجل التدقيق والنشاط (Audit Log)' : 'Activity & Audit Logs'}</h3>
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
              {workspace.auditLogs.slice(0, 8).map((log) => (
                <div key={log.id} className="py-2 flex justify-between gap-2">
                  <span>
                    <strong>{log.actorName}</strong> — {log.action} ({log.target})
                  </span>
                  <span className="font-mono-num text-[#667085]">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'billing' && (
        <div className="space-y-6">
          {/* Active Subscription Status Banner */}
          <Card padding="md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FF7A36]/10 text-[#FF7A36] flex items-center justify-center shrink-0">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'الخطة الحالية:' : 'Current Plan:'}{' '}
                    <span className="text-[#FF7A36] font-bold">
                      {liveSub?.planName || workspace.subscription.plan.toUpperCase()}
                    </span>
                  </div>
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                    {liveSub ? (
                      <span>
                        {language === 'ar' ? 'الصلاحية حتى:' : 'Valid until:'}{' '}
                        <strong className="font-mono-num">{new Date(liveSub.expiresAt).toLocaleDateString()}</strong>
                        {typeof daysRemaining === 'number' && (
                          <span className="ms-2">({daysRemaining} {language === 'ar' ? 'يوم متبقي' : 'days left'})</span>
                        )}
                      </span>
                    ) : (
                      <span>{language === 'ar' ? 'فوترة المنصة منفصلة تماماً عن مزودي الذكاء (BYOK).' : 'SaaS billing is independent of AI providers.'}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold ${
                    liveSub?.status === 'active'
                      ? 'bg-[#16A36A]/10 text-[#16A36A]'
                      : liveSub?.status === 'suspended'
                      ? 'bg-[#E5484D]/10 text-[#E5484D]'
                      : 'bg-[#F5A623]/10 text-[#F5A623]'
                  }`}
                >
                  {(liveSub?.status || workspace.subscription.status).toUpperCase()}
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setSelectedPlanForPayment(livePlans[1] || livePlans[0] || null);
                    setPaymentModalOpen(true);
                  }}
                >
                  {language === 'ar' ? 'ترقية / تجديد الاشتراك' : 'Upgrade / Renew'}
                </Button>
              </div>
            </div>
          </Card>

          {/* Resource Usage & Plan Limits (70% / 85% / 95% Threshold Alerts) */}
          {(() => {
            const activePlan =
              livePlans.find((p) => p.id === (liveSub?.planId || workspace.subscription.plan)) ||
              livePlans[0];
            const aiLimit = activePlan?.aiLimits?.dailyUsageLimit ?? aiUsageCounts.dailyLimit;
            const productLimit = activePlan?.productLimit ?? 20;
            const teamLimit = activePlan?.teamMemberLimit ?? 1;
            const channelLimit = activePlan?.channelLimit ?? 1;
            const connectedChannelsCount = workspace.integrations.filter(
              (i) => i.status === 'connected'
            ).length;

            const meters = [
              {
                key: 'ai',
                label: language === 'ar' ? 'ردود الذكاء الاصطناعي اليومية' : 'Daily AI Replies',
                eval: evaluateResourceUsageThreshold(aiUsageCounts.dailyUsed, aiLimit),
              },
              {
                key: 'products',
                label: language === 'ar' ? 'المنتجات في الكتالوج' : 'Catalog Products',
                eval: evaluateResourceUsageThreshold(workspace.products.length, productLimit),
              },
              {
                key: 'team',
                label: language === 'ar' ? 'أعضاء الفريق' : 'Team Members',
                eval: evaluateResourceUsageThreshold(workspace.teamMembers.length, teamLimit),
              },
              {
                key: 'channels',
                label: language === 'ar' ? 'القنوات المرتبطة' : 'Connected Channels',
                eval: evaluateResourceUsageThreshold(connectedChannelsCount, channelLimit),
              },
            ];

            const highestAlert = meters.some((m) => m.eval.level === 'critical_95')
              ? 'critical_95'
              : meters.some((m) => m.eval.level === 'high_85')
              ? 'high_85'
              : meters.some((m) => m.eval.level === 'warning_70')
              ? 'warning_70'
              : 'ok';

            return (
              <Card padding="md" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'استهلاك موارد الخطة والتنبيهات' : 'Plan Resource Usage & Quota Alerts'}
                    </h3>
                    <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                      {language === 'ar'
                        ? 'مراقبة ذكية للحدود مع تنبيهات تلقائية عند 70% و 85% و 95%.'
                        : 'Live monitoring with automatic alerts at 70%, 85%, and 95% capacity.'}
                    </p>
                  </div>
                  {highestAlert !== 'ok' && (
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
                        highestAlert === 'critical_95'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                          : highestAlert === 'high_85'
                          ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        {highestAlert === 'critical_95'
                          ? language === 'ar' ? 'تنبيه حرج (95%+)' : 'Critical Limit (95%+)'
                          : highestAlert === 'high_85'
                          ? language === 'ar' ? 'استهلاك مرتفع (85%+)' : 'High Usage (85%+)'
                          : language === 'ar' ? 'اقتراب من الحد (70%+)' : 'Approaching Limit (70%+)'}
                      </span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {meters.map((m) => (
                    <div
                      key={m.key}
                      className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#172033] dark:text-[#F8FAFC]">{m.label}</span>
                        <span className="font-mono-num font-bold text-[#667085] dark:text-[#A8B3C7]">
                          {m.eval.used} / {m.eval.unlimited ? '∞' : m.eval.limit}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#E5E7EB] dark:bg-[#1E293B] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            m.eval.level === 'critical_95'
                              ? 'bg-[#E5484D]'
                              : m.eval.level === 'high_85'
                              ? 'bg-[#FF7A36]'
                              : m.eval.level === 'warning_70'
                              ? 'bg-[#F5A623]'
                              : 'bg-[#16A36A]'
                          }`}
                          style={{ width: `${m.eval.unlimited ? 15 : m.eval.percent}%` }}
                        />
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] flex justify-between">
                        <span>{m.eval.unlimited ? (language === 'ar' ? 'غير محدود' : 'Unlimited') : `${m.eval.percent}%`}</span>
                        {m.eval.level !== 'ok' && (
                          <span className="font-semibold text-[#FF7A36]">
                            {m.eval.level === 'critical_95' ? '≥95%' : m.eval.level === 'high_85' ? '≥85%' : '≥70%'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })()}

          {/* Available Plans Catalog */}
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC] mb-3">
              {language === 'ar' ? 'باقات الاشتراك المتاحة' : 'Available Subscription Tiers'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(livePlans.length > 0 ? livePlans : plans).map((p: any) => {
                const planId = p.id;
                const isCurrent =
                  (liveSub?.planId || workspace.subscription.plan) === planId;
                const monthlyPrice = p.priceMonthly !== undefined ? `${p.priceMonthly} ${p.currency || 'DZD'} / mo` : p.price;
                return (
                  <Card key={planId} padding="md" className="flex flex-col justify-between space-y-4 border">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">{p.name}</span>
                        {p.isPopular && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FF7A36] text-white font-bold">
                            Popular
                          </span>
                        )}
                      </div>
                      <div className="font-mono-num text-xl font-bold text-[#FF7A36] mt-2">
                        {monthlyPrice}
                      </div>
                      <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-2 leading-relaxed">
                        {p.description || p.limits}
                      </p>
                      {p.aiLimits && (
                        <div className="pt-2 text-[11px] text-[#667085] space-y-1">
                          <div>
                            • AI: {p.aiLimits.messagesPerMonth === -1 ? 'Unlimited msgs' : `${p.aiLimits.messagesPerMonth} msgs/mo`}
                          </div>
                          <div>
                            • Products: {p.productLimit === -1 ? 'Unlimited' : `${p.productLimit} max`}
                          </div>
                        </div>
                      )}
                    </div>

                    <Button
                      size="sm"
                      variant={isCurrent ? 'secondary' : 'outline'}
                      disabled={isCurrent}
                      onClick={() => {
                        setSelectedPlanForPayment(p);
                        setPaymentModalOpen(true);
                      }}
                    >
                      {isCurrent
                        ? language === 'ar'
                          ? 'خطتك الحالية'
                          : 'Current Plan'
                        : language === 'ar'
                        ? 'طلب ترقية / دفع'
                        : 'Request Upgrade'}
                    </Button>
                  </Card>
                );
              })}
            </div>
          </div>

          {/* Payment Requests & Invoices History */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'سجل طلبات الدفع والتحويل' : 'Payment Requests & Invoices'}
            </h3>
            {paymentRequests.length === 0 ? (
              <Card padding="md" className="text-center text-xs text-[#667085]">
                {language === 'ar'
                  ? 'لم يتم تقديم أي طلبات دفع سابقة بعد.'
                  : 'No payment requests submitted yet.'}
              </Card>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] overflow-hidden text-xs">
                {paymentRequests.map((req: PaymentRequest) => (
                  <div key={req.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                          {req.planName} ({req.billingCycle})
                        </span>
                        <span className="font-mono-num text-[#FF7A36] font-bold">
                          {req.amount} {req.currency}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#667085]">
                        Ref: <span className="font-mono-num">{req.referenceNumber || 'N/A'}</span> · Submitted on {new Date(req.createdAt).toLocaleDateString()}
                      </div>
                      {req.adminNotes && (
                        <div className="text-[11px] text-[#3485E4] font-medium">
                          Admin note: {req.adminNotes}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                          req.status === 'APPROVED'
                            ? 'bg-[#16A36A]/10 text-[#16A36A]'
                            : req.status === 'REJECTED'
                            ? 'bg-[#E5484D]/10 text-[#E5484D]'
                            : 'bg-[#F5A623]/10 text-[#F5A623]'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payment Request Submission Modal */}
          {paymentModalOpen && (
            <Modal
              open={paymentModalOpen}
              onClose={() => setPaymentModalOpen(false)}
              title={language === 'ar' ? 'تقديم طلب ترقية واشتراك جديد' : 'Submit Subscription Payment Request'}
              maxWidthClass="max-w-2xl"
            >
              <form onSubmit={handleSubmitPaymentRequest} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SelectField
                    label={language === 'ar' ? 'الخطة المختارة' : 'Selected Plan'}
                    value={selectedPlanForPayment?.id || ''}
                    onChange={(e) => {
                      const found = livePlans.find((p) => p.id === e.target.value);
                      if (found) setSelectedPlanForPayment(found);
                    }}
                  >
                    {(livePlans.length > 0 ? livePlans : plans).map((p: { id: string; name: string }) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </SelectField>

                  <SelectField
                    label={language === 'ar' ? 'دورة الدفع' : 'Billing Cycle'}
                    value={paymentCycle}
                    onChange={(e) => setPaymentCycle(e.target.value as any)}
                  >
                    <option value="monthly">Monthly (30 Days)</option>
                    <option value="yearly">Yearly (365 Days — 2 Months Free)</option>
                  </SelectField>
                </div>

                {/* Amount preview */}
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247] flex justify-between items-center text-xs">
                  <div>
                    <span className="text-[#667085]">{language === 'ar' ? 'المبلغ الإجمالي للدفع:' : 'Total Payable Amount:'}</span>
                    <div className="text-lg font-bold font-mono-num text-[#FF7A36]">
                      {paymentCycle === 'yearly'
                        ? (selectedPlanForPayment?.priceYearly || 39000).toLocaleString()
                        : (selectedPlanForPayment?.priceMonthly || 3900).toLocaleString()}{' '}
                      {selectedPlanForPayment?.currency || 'DZD'}
                    </div>
                  </div>
                  <span className="text-xs text-[#667085]">
                    Duration: {paymentCycle === 'yearly' ? '365 Days' : '30 Days'}
                  </span>
                </div>

                {/* Admin-Configured Bank / CCP / BaridiMob Payment Instructions */}
                <div className="p-3.5 rounded-xl border border-[#3485E4]/30 bg-[#3485E4]/5 text-xs space-y-1.5 text-[#172033] dark:text-[#F8FAFC]">
                  <div className="font-bold flex items-center gap-1.5 text-[#3485E4]">
                    <CreditCard className="w-4 h-4" />
                    <span>{language === 'ar' ? 'معلومات التحويل البنكي و CCP / بريدي موب' : 'Bank & BaridiMob Transfer Instructions'}</span>
                  </div>
                  {paymentInstructions &&
                  paymentInstructions.enabled &&
                  (paymentInstructions.rip || paymentInstructions.ccp || paymentInstructions.baridimob) ? (
                    <div className="text-[#667085] dark:text-[#A8B3C7] space-y-0.5 font-mono-num">
                      {paymentInstructions.rip && (
                        <div>RIP: <strong>{paymentInstructions.rip}</strong></div>
                      )}
                      {paymentInstructions.baridimob && (
                        <div>BaridiMob: <strong>{paymentInstructions.baridimob}</strong></div>
                      )}
                      {paymentInstructions.ccp && (
                        <div>CCP: <strong>{paymentInstructions.ccp}</strong></div>
                      )}
                      {paymentInstructions.accountHolder && (
                        <div>{language === 'ar' ? 'المستفيد:' : 'Account Holder:'} <strong>{paymentInstructions.accountHolder}</strong></div>
                      )}
                      {paymentInstructions.notes && (
                        <div className="font-sans text-[11px] pt-1">{paymentInstructions.notes}</div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                      {language === 'ar'
                        ? 'لم يقم مدير المنصة بتحديد إحداثيات الدفع بعد. يمكنك مراسلة فريق الدعم للحصول على تفاصيل التحويل.'
                        : 'Payment transfer coordinates have not been published by the administrator yet. Please contact Support.'}
                    </div>
                  )}
                  <div className="text-[11px] text-[#667085] pt-1">
                    {language === 'ar'
                      ? 'بعد إتمام التحويل، يرجى إدخال رقم المعاملة وإرفاق الوصل للمراجعة وتفعيل الحساب خلال 24–48 ساعة.'
                      : 'After transfer, enter transaction reference and attach receipt. Activation typically takes 24–48 hours.'}
                  </div>
                </div>

                <InputField
                  label={language === 'ar' ? 'رقم الحوالة أو وصل الإيداع (Transaction Reference)' : 'Transaction Reference #'}
                  placeholder="e.g. RIP-2026-987654 or Receipt #445"
                  value={paymentRefNumber}
                  onChange={(e) => setPaymentRefNumber(e.target.value)}
                  required
                />

                {/* File Upload for Payment Receipt */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'إرفاق إثبات الدفع (صورة الوصل أو PDF)' : 'Payment Receipt Proof (Image or PDF)'}
                  </label>
                  <div className="border-2 border-dashed border-[#E5E7EB] dark:border-[#263247] rounded-xl p-4 text-center cursor-pointer hover:bg-black/[0.02]">
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleFileUpload}
                      className="hidden"
                      id="payment-proof-input"
                    />
                    <label htmlFor="payment-proof-input" className="cursor-pointer space-y-1 block">
                      <Upload className="w-6 h-6 text-[#667085] mx-auto" />
                      <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                        {paymentProofFileName ? paymentProofFileName : language === 'ar' ? 'اضغط لاختيار صورة الوصل' : 'Click to select receipt file'}
                      </div>
                      <div className="text-[11px] text-[#667085]">PNG, JPG, WebP up to 5MB</div>
                    </label>
                  </div>
                  {paymentProofData && paymentProofData.startsWith('data:image') && (
                    <div className="mt-2 max-h-32 flex items-center justify-center border rounded-lg p-1 bg-black/5">
                      <img src={paymentProofData} alt="Proof preview" className="max-h-28 object-contain rounded" />
                    </div>
                  )}
                </div>

                <InputField
                  label={language === 'ar' ? 'ملاحظات إضافية (اختياري)' : 'Customer Notes'}
                  placeholder="e.g. Paid via BaridiMob app by Ahmed"
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                />

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={() => setPaymentModalOpen(false)}>
                    {language === 'ar' ? 'إلغاء' : 'Cancel'}
                  </Button>
                  <Button variant="primary" type="submit" loading={submittingPayment}>
                    {language === 'ar' ? 'إرسال طلب الدفع للمراجعة' : 'Submit Payment Request'}
                  </Button>
                </div>
              </form>
            </Modal>
          )}
        </div>
      )}

      {sectionTab === 'security' && (
        <div className="space-y-5">
          <FirebaseDiagnosticsCard
            language={language}
            authMode={auth.currentUser ? 'firebase' : isSupabaseConfigured() ? 'supabase' : 'unauthenticated'}
            authEmail={auth.currentUser?.email || workspace.subscription.billingEmail}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Account Password Change Card */}
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#FF7A36]" />
              <h2 className="text-base font-bold">
                {language === 'ar' ? 'تغيير كلمة المرور وأمان الحساب' : 'Account Password & Security'}
              </h2>
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'حدّث كلمة مرور حسابك بشكل آمن عبر Firebase Auth أو Supabase Auth.'
                : 'Securely update your login password through your active authentication provider.'}
            </p>
            <form onSubmit={handlePasswordChange} className="space-y-3">
              <InputField
                label={language === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
              <InputField
                label={language === 'ar' ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
              {passwordFeedback && (
                <div
                  className={`p-2.5 rounded-xl text-xs border ${
                    passwordFeedback.isError
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border-red-200 dark:border-red-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  }`}
                >
                  {passwordFeedback.msg}
                </div>
              )}
              <Button
                type="submit"
                variant="primary"
                loading={changingPassword}
                disabled={!auth.currentUser && !isSupabaseConfigured()}
              >
                {language === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
              </Button>
            </form>
          </Card>

          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#16A36A]" />
              <h2 className="text-base font-bold">{language === 'ar' ? 'تصدير بيانات المتجر' : 'Workspace Data Export'}</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Download className="w-4 h-4" />} onClick={handleExportAllJson}>
                {language === 'ar' ? 'تصدير كامل بيانات المتجر (JSON)' : 'Export Full Workspace JSON'}
              </Button>
            </div>
          </Card>

          <Card padding="lg" className="space-y-3 border-[#E5484D]/40">
            <h2 className="text-base font-bold text-[#E5484D]">
              {language === 'ar' ? 'طلب حذف الحساب' : 'Account Deletion Request'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'اكتب DELETE للتأكيد قبل تسجيل طلب حذف بيانات المتجر.'
                : 'Type DELETE to confirm submitting a store data deletion request.'}
            </p>
            <InputField
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="DELETE"
            />
            {!confirmDeleteOpen ? (
              <Button
                variant="danger"
                disabled={deleteConfirm !== 'DELETE'}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                {language === 'ar' ? 'متابعة طلب الحذف' : 'Request Account Deletion'}
              </Button>
            ) : (
              <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 space-y-2 text-xs">
                <div className="font-bold text-[#E5484D]">
                  {language === 'ar'
                    ? 'هل أنت متأكد تماماً من تسجيل طلب حذف المتجر؟'
                    : 'Are you sure you want to log a store deletion request?'}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setDeleteConfirm('');
                      setConfirmDeleteOpen(false);
                      onToast(
                        language === 'ar'
                          ? 'تم تسجيل طلب حذف الحساب في سجل التدقيق.'
                          : 'Account deletion request logged.',
                        'info'
                      );
                    }}
                  >
                    {language === 'ar' ? 'نعم، تأكيد طلب الحذف' : 'Confirm Deletion Request'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmDeleteOpen(false)}
                  >
                    {t.common.cancel}
                  </Button>
                </div>
              </div>
            )}
          </Card>
          </div>
        </div>
      )}
      {sectionTab === 'advanced' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'مزود الذكاء الاصطناعي المخصص (اختياري للمتقدمين فقط)'
                    : 'Custom AI Provider Connection (Optional Advanced)'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'بشكل افتراضي، يعمل موظفك الذكي عبر خدمة المنصة بدون أي مفاتيح. يمكنك تفعيل هذا الخيار فقط إذا أردت ربط مفتاح خاص بك.'
                    : 'By default your AI Employee uses OrderPilot managed AI with zero keys required. Enable this override only if you prefer your own credentials.'}
                </p>
              </div>
              <ToggleSwitch
                checked={Boolean(workspace.business.customAiOverrideEnabled)}
                onChange={(v) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, customAiOverrideEnabled: v },
                  }))
                }
                label={
                  language === 'ar'
                    ? 'استخدام مزود مخصص بدلاً من المنصة'
                    : 'Use Custom Provider Override'
                }
              />
            </div>
          </Card>

          <AiProvidersPage
            workspace={workspace}
            language={language}
            onUpdateWorkspace={onUpdateWorkspace}
            onStartTour={onStartTour}
            onToast={onToast}
          />
        </div>
      )}
    </div>
  );
};
