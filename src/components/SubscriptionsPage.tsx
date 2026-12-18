import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  HelpCircle,
  History,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  BusinessSubscriptionRecord,
  Language,
  NavSectionId,
  PaymentInstructionsConfig,
  PaymentRequest,
  PlatformSubscriptionSettings,
  SubscriptionHistoryEntry,
  SubscriptionPlan,
} from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { evaluateResourceUsageThreshold } from '../shared/aiRouter';
import {
  auth,
  cancelBusinessSubscriptionInFirestore,
  createPaymentRequestInFirestore,
  getDefaultSubscriptionPlans,
  getFirebaseAuthHeaders,
  loadBusinessPaymentRequestsFromFirestore,
  loadBusinessSubscriptionFromFirestore,
  loadPlatformSubscriptionSettingsFromFirestore,
  loadSubscriptionHistoryFromFirestore,
  loadSubscriptionPlansFromFirestore,
} from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField } from './ui/Primitives';

interface SubscriptionsPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  embedded?: boolean;
  onNavigate?: (section: NavSectionId) => void;
  onStartTour?: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface SubscriptionUsageCounters {
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
}

function mergePlansByLatestUpdated(
  primaryList: SubscriptionPlan[],
  secondaryList: SubscriptionPlan[]
): SubscriptionPlan[] {
  const byId = new Map<string, SubscriptionPlan>();
  for (const plan of [...secondaryList, ...primaryList]) {
    if (!plan?.id) continue;
    const prev = byId.get(plan.id);
    if (!prev) {
      byId.set(plan.id, plan);
      continue;
    }
    const prevTs = prev.updatedAt ? new Date(prev.updatedAt).getTime() : 0;
    const nextTs = plan.updatedAt ? new Date(plan.updatedAt).getTime() : 0;
    if (nextTs >= prevTs) {
      byId.set(plan.id, plan);
    }
  }
  return Array.from(byId.values())
    .filter((p) => p.enabled !== false)
    .sort((a, b) => a.priceMonthly - b.priceMonthly);
}

const ALLOWED_PROOF_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
]);

export const SubscriptionsPage: React.FC<SubscriptionsPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  embedded = false,
  onNavigate,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [livePlans, setLivePlans] = useState<SubscriptionPlan[]>(() =>
    getDefaultSubscriptionPlans().filter((p) => p.enabled !== false)
  );
  const [liveSub, setLiveSub] = useState<BusinessSubscriptionRecord | null>(null);
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  const [hoursRemaining, setHoursRemaining] = useState<number | null>(null);
  const [trialExpiringSoon, setTrialExpiringSoon] = useState(false);
  const [trialSettings, setTrialSettings] = useState<PlatformSubscriptionSettings>({
    trialDurationDays: 7,
    allowFreeTrial: true,
    updatedAt: new Date(0).toISOString(),
  });
  const [usageCounters, setUsageCounters] = useState<SubscriptionUsageCounters>({
    dailyUsed: workspace.aiUsageRecords.length,
    dailyLimit: workspace.aiSettings.dailyMessageLimit || 15,
    monthlyUsed: workspace.aiUsageRecords.length,
    monthlyLimit: 100,
  });
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionHistoryEntry[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [paymentInstructions, setPaymentInstructions] = useState<PaymentInstructionsConfig | null>(
    null
  );
  const [loading, setLoading] = useState(true);

  const [displayCycle, setDisplayCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedPlanForPayment, setSelectedPlanForPayment] = useState<SubscriptionPlan | null>(null);
  const [paymentCycle, setPaymentCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [paymentRefNumber, setPaymentRefNumber] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentProofData, setPaymentProofData] = useState<string | undefined>();
  const [paymentProofFileName, setPaymentProofFileName] = useState<string | undefined>();
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingSub, setCancellingSub] = useState(false);

  const loadSubscriptionCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const currentUser = auth.currentUser;
      const authHeaders = await getFirebaseAuthHeaders();
      const [apiPlansRes, fsPlans, instrRes, settingsRes, apiSubRes] = await Promise.all([
        fetch('/api/plans')
          .then((r) => (r.ok ? r.json().catch(() => null) : null))
          .catch(() => null),
        currentUser ? loadSubscriptionPlansFromFirestore(true).catch(() => []) : Promise.resolve([]),
        fetch('/api/payment-instructions', { headers: authHeaders })
          .then((r) => (r.ok ? r.json().catch(() => null) : null))
          .catch(() => null),
        fetch('/api/subscription-settings')
          .then((r) => (r.ok ? r.json().catch(() => null) : null))
          .catch(() => null),
        authHeaders.Authorization
          ? fetch(`/api/subscriptions/${encodeURIComponent(workspace.business.id)}`, {
              headers: authHeaders,
            })
              .then((r) => (r.ok ? r.json().catch(() => null) : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (instrRes?.instructions) {
        setPaymentInstructions(instrRes.instructions as PaymentInstructionsConfig);
      }
      if (settingsRes?.settings) {
        setTrialSettings(settingsRes.settings as PlatformSubscriptionSettings);
      } else if (currentUser) {
        const fsTrial = await loadPlatformSubscriptionSettingsFromFirestore().catch(() => null);
        if (fsTrial) setTrialSettings(fsTrial);
      }

      const serverPlans = Array.isArray(apiPlansRes?.plans)
        ? (apiPlansRes.plans as SubscriptionPlan[])
        : [];
      const merged = mergePlansByLatestUpdated(
        fsPlans,
        serverPlans.length > 0 ? serverPlans : getDefaultSubscriptionPlans()
      );
      setLivePlans(merged);

      if (apiSubRes?.usage) {
        setUsageCounters({
          dailyUsed: Number(apiSubRes.usage.dailyUsed || 0),
          dailyLimit: Number(apiSubRes.usage.dailyLimit ?? 15),
          monthlyUsed: Number(apiSubRes.usage.monthlyUsed || 0),
          monthlyLimit: Number(apiSubRes.usage.monthlyLimit ?? 100),
        });
      }
      if (apiSubRes?.trialSettings) {
        setTrialSettings(apiSubRes.trialSettings as PlatformSubscriptionSettings);
      }

      if (currentUser && isCloudAuth) {
        const [subState, reqsList, fsHistory] = await Promise.all([
          loadBusinessSubscriptionFromFirestore(workspace.business.id, {
            ownerId: workspace.business.ownerId,
            businessName: workspace.business.name,
            ownerEmail: currentUser.email || workspace.subscription.billingEmail,
          }).catch(() => null),
          loadBusinessPaymentRequestsFromFirestore(currentUser.uid, workspace.business.id).catch(
            () => []
          ),
          loadSubscriptionHistoryFromFirestore(workspace.business.id).catch(() => []),
        ]);
        if (subState?.subscription) {
          setLiveSub(subState.subscription);
          setDaysRemaining(subState.daysRemaining);
          setHoursRemaining(subState.hoursRemaining);
          setTrialExpiringSoon(subState.trialExpiringSoon);
        } else if (apiSubRes?.subscription) {
          setLiveSub(apiSubRes.subscription);
          setDaysRemaining(apiSubRes.daysRemaining ?? null);
          setHoursRemaining(apiSubRes.hoursRemaining ?? null);
          setTrialExpiringSoon(Boolean(apiSubRes.trialExpiringSoon));
        }
        setPaymentRequests(reqsList);
        const serverHist = Array.isArray(apiSubRes?.history)
          ? (apiSubRes.history as SubscriptionHistoryEntry[])
          : [];
        setSubscriptionHistory(fsHistory.length >= serverHist.length ? fsHistory : serverHist);
      } else {
        if (apiSubRes?.subscription) {
          setLiveSub(apiSubRes.subscription);
          setDaysRemaining(apiSubRes.daysRemaining ?? null);
          setHoursRemaining(apiSubRes.hoursRemaining ?? null);
          setTrialExpiringSoon(Boolean(apiSubRes.trialExpiringSoon));
        }
        if (Array.isArray(apiSubRes?.history)) {
          setSubscriptionHistory(apiSubRes.history);
        }
        const reqsRes = await fetch(
          `/api/payment-requests/${encodeURIComponent(workspace.business.id)}`,
          { headers: authHeaders }
        ).catch(() => null);
        if (reqsRes?.ok) {
          const data = await reqsRes.json().catch(() => null);
          if (Array.isArray(data?.requests)) {
            setPaymentRequests(data.requests);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [
    isCloudAuth,
    workspace.business.id,
    workspace.business.name,
    workspace.business.ownerId,
    workspace.subscription.billingEmail,
  ]);

  useEffect(() => {
    void loadSubscriptionCatalog();
  }, [loadSubscriptionCatalog]);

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
    if (!ALLOWED_PROOF_MIME_TYPES.has(file.type.toLowerCase())) {
      onToast(
        language === 'ar'
          ? 'صيغة الملف غير مسموحة. الصيغ المقبولة: PNG, JPG, WebP, PDF.'
          : 'Unsupported file format. Only PNG, JPG, WebP, or PDF receipts are accepted.',
        'error'
      );
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onToast(
        language === 'ar' ? 'حجم الملف يجب ألا يتجاوز 5 ميغابايت.' : 'File size must be under 5MB.',
        'error'
      );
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
      onToast(
        language === 'ar' ? 'تعذر قراءة ملف الإيصال.' : 'Unable to read receipt file.',
        'error'
      );
    }
  };

  const handleSubmitPaymentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlanForPayment) return;

    const cleanRef = paymentRefNumber.trim();
    if (cleanRef.length < 4) {
      onToast(
        language === 'ar'
          ? 'يرجى إدخال رقم حوالة صحيح (4 أحرف على الأقل).'
          : 'Please enter a valid transaction reference (at least 4 characters).',
        'error'
      );
      return;
    }

    const hasPending = paymentRequests.some(
      (r) =>
        r.status === 'PENDING' ||
        r.status === 'PAYMENT_SUBMITTED' ||
        r.status === 'UNDER_REVIEW'
    );
    if (hasPending) {
      onToast(
        language === 'ar'
          ? 'يوجد طلب دفع قيد المراجعة بالفعل لهذا المتجر. انتظر مراجعة الإدارة قبل إرسال طلب جديد.'
          : 'A payment request is already pending review for this store.',
        'error'
      );
      return;
    }

    const duplicateRef = paymentRequests.some(
      (r) =>
        (r.referenceNumber || '').trim().toLowerCase() === cleanRef.toLowerCase() &&
        (r.status === 'APPROVED' ||
          r.status === 'PENDING' ||
          r.status === 'PAYMENT_SUBMITTED' ||
          r.status === 'UNDER_REVIEW')
    );
    if (duplicateRef) {
      onToast(
        language === 'ar'
          ? 'رقم الحوالة هذا مستخدم مسبقاً في طلب آخر. يرجى التحقق من الرقم.'
          : 'This transaction reference number was already submitted.',
        'error'
      );
      return;
    }

    setSubmittingPayment(true);
    try {
      const currentUser = auth.currentUser;
      const authHeaders = await getFirebaseAuthHeaders();
      let serverValidatedReq: PaymentRequest | null = null;

      if (authHeaders.Authorization) {
        const res = await fetch('/api/payment-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            businessId: workspace.business.id,
            businessName: workspace.business.name,
            ownerId: currentUser?.uid || workspace.business.ownerId,
            ownerEmail: currentUser?.email || workspace.subscription.billingEmail || '',
            planId: selectedPlanForPayment.id,
            billingCycle: paymentCycle,
            proofData: paymentProofData,
            proofFileName: paymentProofFileName,
            referenceNumber: cleanRef,
            customerNotes: paymentNotes.trim(),
          }),
        }).catch(() => null);

        if (res) {
          const data = await res.json().catch(() => ({}));
          if (res.status >= 400 && res.status < 500 && data?.error) {
            onToast(data.error, 'error');
            return;
          }
          if (res.ok && data?.request) {
            serverValidatedReq = data.request as PaymentRequest;
          }
        }
      }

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
          referenceNumber: cleanRef,
          customerNotes: paymentNotes.trim(),
        });
        setPaymentRequests((prev) => [created, ...prev]);
      } else if (serverValidatedReq) {
        setPaymentRequests((prev) => [serverValidatedReq!, ...prev]);
      } else {
        onToast(
          language === 'ar'
            ? 'يرجى تسجيل الدخول بحساب متجرك لتقديم طلب الاشتراك.'
            : 'Please sign in to your store account to submit a subscription request.',
          'error'
        );
        return;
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

  const handleCancelSubscription = async () => {
    setCancellingSub(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      if (authHeaders.Authorization) {
        const res = await fetch(
          `/api/subscriptions/${encodeURIComponent(workspace.business.id)}/cancel`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ reason: cancelReason.trim() || undefined }),
          }
        ).catch(() => null);
        if (res && !res.ok) {
          const data = await res.json().catch(() => ({}));
          if (res.status >= 400 && res.status < 500 && data?.error) {
            onToast(data.error, 'error');
            return;
          }
        }
      }

      if (auth.currentUser) {
        await cancelBusinessSubscriptionInFirestore(
          workspace.business.id,
          cancelReason.trim() || undefined
        ).catch(() => {});
      }

      setCancelModalOpen(false);
      setCancelReason('');
      onToast(
        language === 'ar'
          ? 'تم إلغاء الاشتراك مع الاحتفاظ بكافة بيانات المتجر والمنتجات والطلبات.'
          : 'Subscription cancelled. All store data, products, and orders remain safely preserved.',
        'info'
      );
      await loadSubscriptionCatalog();
    } finally {
      setCancellingSub(false);
    }
  };

  const currentPlanId = liveSub?.planId || workspace.subscription.plan;
  const subStatus = (liveSub?.status || workspace.subscription.status || 'trialing').toLowerCase();
  const isExpired = liveSub
    ? Date.now() > new Date(liveSub.expiresAt).getTime() ||
      subStatus === 'expired' ||
      subStatus === 'cancelled' ||
      subStatus === 'pending_payment'
    : false;
  const activePlanObj =
    livePlans.find((p) => p.id === currentPlanId) ||
    livePlans.find((p) => p.tier === currentPlanId) ||
    livePlans[0];

  const connectedChannelsCount = workspace.integrations.filter(
    (i) => i.status === 'connected'
  ).length;

  const usageMeters = [
    {
      key: 'ai_daily',
      label: language === 'ar' ? 'ردود الذكاء اليومية' : 'Daily AI Replies',
      eval: evaluateResourceUsageThreshold(
        usageCounters.dailyUsed,
        activePlanObj?.aiLimits?.dailyUsageLimit ?? usageCounters.dailyLimit
      ),
    },
    {
      key: 'ai_monthly',
      label: language === 'ar' ? 'ردود الذكاء الشهرية' : 'Monthly AI Quota',
      eval: evaluateResourceUsageThreshold(
        usageCounters.monthlyUsed,
        activePlanObj?.aiLimits?.messagesPerMonth ?? usageCounters.monthlyLimit
      ),
    },
    {
      key: 'products',
      label: language === 'ar' ? 'المنتجات في الكتالوج' : 'Catalog Products',
      eval: evaluateResourceUsageThreshold(
        workspace.products.length,
        activePlanObj?.productLimit ?? 20
      ),
    },
    {
      key: 'team',
      label: language === 'ar' ? 'أعضاء الفريق' : 'Team Seats',
      eval: evaluateResourceUsageThreshold(
        workspace.teamMembers.length,
        activePlanObj?.teamMemberLimit ?? 1
      ),
    },
    {
      key: 'channels',
      label: language === 'ar' ? 'القنوات المرتبطة' : 'Connected Channels',
      eval: evaluateResourceUsageThreshold(
        connectedChannelsCount,
        activePlanObj?.channelLimit ?? 1
      ),
    },
  ];

  const highestAlert = usageMeters.some((m) => m.eval.level === 'critical_95')
    ? 'critical_95'
    : usageMeters.some((m) => m.eval.level === 'high_85')
    ? 'high_85'
    : usageMeters.some((m) => m.eval.level === 'warning_70')
    ? 'warning_70'
    : 'ok';

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
              {t.nav.subscriptions}
            </h1>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? `إدارة باقة متجرك (فترة تجريبية ${trialSettings.trialDurationDays} أيام)، الحدود، وطلبات التجديد`
                : `Manage your store plan (${trialSettings.trialDurationDays}-day free trial), usage quotas, and manual renewals`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              loading={loading}
              icon={<RefreshCw className="w-4 h-4" />}
              onClick={() => void loadSubscriptionCatalog()}
            >
              {language === 'ar' ? 'تحديث الباقات' : 'Refresh Plans'}
            </Button>
            {onStartTour && (
              <Button
                size="sm"
                variant="outline"
                icon={<HelpCircle className="w-4 h-4" />}
                onClick={() => onStartTour('subscriptions')}
              >
                {t.common.showMeHow}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Trial Expiring Soon Warning Banner (<= 48h) */}
      {trialExpiringSoon && (
        <div className="p-4 rounded-2xl border border-[#F5A623] bg-[#FFFBEB] dark:bg-[#2A1F0B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Clock className="w-5 h-5 text-[#D97706] shrink-0" />
            <div className="text-xs">
              <div className="font-bold text-[#92400E] dark:text-[#FCD34D]">
                {language === 'ar'
                  ? `تنبيه: الفترة التجريبية المجانية تنتهي خلال ${hoursRemaining ?? 48} ساعة`
                  : `Trial Expiring Soon: ${hoursRemaining ?? 48} hours remaining`}
              </div>
              <div className="text-[#B45309] dark:text-[#FDE68A] mt-0.5">
                {language === 'ar'
                  ? 'اختر باقة مدفوعة وأرسل وصل التحويل قبل انتهاء المهلة لضمان استمرار الرد التلقائي دون انقطاع.'
                  : 'Select a paid plan and submit payment proof before expiration to avoid pausing automated AI replies.'}
              </div>
            </div>
          </div>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              const defaultPlan =
                livePlans.find((p) => p.priceMonthly > 0) || livePlans[0] || null;
              setSelectedPlanForPayment(defaultPlan);
              setPaymentCycle(displayCycle);
              setPaymentModalOpen(true);
            }}
          >
            {language === 'ar' ? 'الترقية الآن' : 'Upgrade Now'}
          </Button>
        </div>
      )}

      {/* Prior Trial Already Claimed Notice */}
      {subStatus === 'pending_payment' && (
        <div className="p-4 rounded-2xl border border-[#E5484D]/50 bg-[#FEF2F2] dark:bg-[#2A1215] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-[#E5484D] shrink-0" />
            <div>
              <div className="font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
                {language === 'ar'
                  ? 'تم استهلاك الفترة التجريبية المجانية مسبقاً لهذا الحساب'
                  : 'Free Trial Already Used on This Account'}
              </div>
              <div className="text-[#7F1D1D] dark:text-[#FECACA] mt-0.5">
                {language === 'ar'
                  ? 'التجربة المجانية متاحة مرة واحدة لكل مستخدم/بريد إلكتروني. يرجى اختيار باقة لتفعيل هذا المتجر.'
                  : 'Each user account and email is limited to one free trial. Select a subscription plan to activate this store.'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Current Subscription Card */}
      <Card padding="md" data-tour-id="subscription-status">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FF7A36]/10 text-[#FF7A36] flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'الباقة الحالية:' : 'Current Plan:'}{' '}
                <span className="text-[#FF7A36]">
                  {liveSub?.planName || workspace.subscription.plan.toUpperCase()}
                </span>
              </div>
              <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5 flex flex-wrap items-center gap-2">
                {liveSub ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {language === 'ar' ? 'تنتهي في:' : 'Valid until:'}{' '}
                      <strong className="font-mono-num">
                        {new Date(liveSub.expiresAt).toLocaleDateString()}
                      </strong>
                    </span>
                    {typeof daysRemaining === 'number' && (
                      <span className="font-mono-num">
                        ({daysRemaining}{' '}
                        {language === 'ar' ? 'يوم متبقي' : 'days left'})
                      </span>
                    )}
                  </>
                ) : (
                  <span>
                    {language === 'ar'
                      ? `فترة تجربة ${trialSettings.trialDurationDays} أيام مجانية، وبعدها اختر الباقة المناسبة وأرسل إثبات التحويل.`
                      : `${trialSettings.trialDurationDays}-day free trial included. Choose a paid plan below when ready to upgrade.`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold ${
                isExpired || subStatus === 'suspended' || subStatus === 'rejected'
                  ? 'bg-[#E5484D]/10 text-[#E5484D]'
                  : subStatus === 'active'
                  ? 'bg-[#16A36A]/10 text-[#16A36A]'
                  : 'bg-[#F5A623]/10 text-[#B45309] dark:text-[#FBBF24]'
              }`}
            >
              {isExpired || subStatus === 'suspended' || subStatus === 'rejected' ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>
                {subStatus === 'cancelled'
                  ? language === 'ar'
                    ? 'ملغى'
                    : 'CANCELLED'
                  : isExpired
                  ? language === 'ar'
                    ? 'منتهي الصلاحية'
                    : 'EXPIRED'
                  : subStatus.replace(/_/g, ' ').toUpperCase()}
              </span>
            </span>
            {onNavigate && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigate('support')}
              >
                {language === 'ar' ? 'تواصل مع الدعم' : 'Support'}
              </Button>
            )}
            {liveSub && subStatus !== 'cancelled' && subStatus !== 'pending_payment' && (
              <Button
                size="sm"
                variant="outline"
                icon={<XCircle className="w-3.5 h-3.5 text-[#E5484D]" />}
                onClick={() => setCancelModalOpen(true)}
              >
                {language === 'ar' ? 'إلغاء الاشتراك' : 'Cancel Plan'}
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                const defaultPlan =
                  livePlans.find((p) => p.priceMonthly > 0) || livePlans[0] || null;
                setSelectedPlanForPayment(defaultPlan);
                setPaymentCycle(displayCycle);
                setPaymentModalOpen(true);
              }}
            >
              {language === 'ar' ? 'ترقية / تجديد الاشتراك' : 'Upgrade / Renew'}
            </Button>
          </div>
        </div>
      </Card>

      {/* Live Quota & Resource Usage Bars */}
      <Card padding="md" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'استهلاك موارد الباقة والحدود' : 'Plan Resource Usage & Quotas'}
            </h3>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'مراقبة فورية للاستهلاك اليومي والشهري للذكاء الاصطناعي وحدود المتجر.'
                : 'Real-time tracking of daily/monthly AI replies, catalog items, team seats, and channels.'}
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
                  ? language === 'ar'
                    ? 'تنبيه حرج (95%+)'
                    : 'Critical Limit (95%+)'
                  : highestAlert === 'high_85'
                  ? language === 'ar'
                    ? 'استهلاك مرتفع (85%+)'
                    : 'High Usage (85%+)'
                  : language === 'ar'
                  ? 'اقتراب من الحد (70%+)'
                  : 'Approaching Limit (70%+)'}
              </span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {usageMeters.map((m) => (
            <div
              key={m.key}
              className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-2"
            >
              <div className="flex items-center justify-between text-xs gap-1">
                <span className="font-semibold text-[#172033] dark:text-[#F8FAFC] truncate">
                  {m.label}
                </span>
                <span className="font-mono-num font-bold text-[#667085] dark:text-[#A8B3C7] shrink-0">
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
                <span>
                  {m.eval.unlimited
                    ? language === 'ar'
                      ? 'غير محدود'
                      : 'Unlimited'
                    : `${m.eval.percent}%`}
                </span>
                {m.eval.level !== 'ok' && (
                  <span className="font-semibold text-[#FF7A36]">
                    {m.eval.level === 'critical_95'
                      ? '≥95%'
                      : m.eval.level === 'high_85'
                      ? '≥85%'
                      : '≥70%'}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Plans Header + Billing Cycle Toggle */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'باقات الاشتراك المتاحة' : 'Available Subscription Plans'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'يتم تحديث الأسعار والحدود مباشرة من إعدادات لوحة الإدارة الرئيسية'
                : 'Plan pricing and quotas sync live from the platform administration panel'}
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247]">
            <button
              type="button"
              onClick={() => setDisplayCycle('monthly')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                displayCycle === 'monthly'
                  ? 'bg-[#101828] text-white dark:bg-[#FF7A36]'
                  : 'text-[#667085] dark:text-[#A8B3C7]'
              }`}
            >
              {language === 'ar' ? 'شهري' : language === 'fr' ? 'Mensuel' : 'Monthly'}
            </button>
            <button
              type="button"
              onClick={() => setDisplayCycle('yearly')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                displayCycle === 'yearly'
                  ? 'bg-[#101828] text-white dark:bg-[#FF7A36]'
                  : 'text-[#667085] dark:text-[#A8B3C7]'
              }`}
            >
              {language === 'ar' ? 'سنوي' : language === 'fr' ? 'Annuel' : 'Yearly'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {livePlans.map((p) => {
            const isCurrent = currentPlanId === p.id && subStatus === 'active';
            const amount = displayCycle === 'yearly' ? p.priceYearly : p.priceMonthly;
            const periodLabel =
              displayCycle === 'yearly'
                ? language === 'ar'
                  ? 'سنة'
                  : 'yr'
                : language === 'ar'
                ? 'شهر'
                : 'mo';

            return (
              <Card
                key={p.id}
                padding="md"
                className={`flex flex-col justify-between space-y-4 ${
                  p.isPopular ? 'border-[#FF7A36]' : ''
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {p.name}
                    </span>
                    {p.isPopular && (
                      <span className="text-[11px] font-bold text-[#FF7A36]">
                        {language === 'ar' ? 'الأكثر طلباً' : 'Popular'}
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="font-mono-num text-2xl font-bold text-[#FF7A36]">
                      {amount.toLocaleString()}{' '}
                      <span className="text-xs font-semibold text-[#667085] dark:text-[#A8B3C7]">
                        {p.currency || 'DZD'} / {periodLabel}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                    {p.description}
                  </p>

                  <div className="pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247] space-y-1.5 text-xs text-[#667085] dark:text-[#A8B3C7]">
                    <div className="flex items-center justify-between">
                      <span>{language === 'ar' ? 'رسائل الذكاء/شهر:' : 'AI Msgs / mo:'}</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.aiLimits?.messagesPerMonth === -1
                          ? language === 'ar'
                            ? 'غير محدود'
                            : 'Unlimited'
                          : p.aiLimits?.messagesPerMonth ?? 0}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>{language === 'ar' ? 'الحد اليومي:' : 'Daily Cap:'}</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.aiLimits?.dailyUsageLimit === -1
                          ? language === 'ar'
                            ? 'غير محدود'
                            : 'Unlimited'
                          : p.aiLimits?.dailyUsageLimit ?? 0}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>{language === 'ar' ? 'المنتجات:' : 'Products:'}</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.productLimit === -1
                          ? language === 'ar'
                            ? 'غير محدود'
                            : 'Unlimited'
                          : p.productLimit}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>{language === 'ar' ? 'أعضاء الفريق:' : 'Team Seats:'}</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.teamMemberLimit === -1
                          ? language === 'ar'
                            ? 'غير محدود'
                            : 'Unlimited'
                          : p.teamMemberLimit}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>{language === 'ar' ? 'القنوات:' : 'Channels:'}</span>
                      <strong className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                        {p.channelLimit ?? 1}
                      </strong>
                    </div>
                  </div>
                </div>

                <Button
                  size="sm"
                  variant={isCurrent ? 'secondary' : p.isPopular ? 'primary' : 'outline'}
                  disabled={isCurrent}
                  onClick={() => {
                    setSelectedPlanForPayment(p);
                    setPaymentCycle(displayCycle);
                    setPaymentModalOpen(true);
                  }}
                >
                  {isCurrent
                    ? language === 'ar'
                      ? 'باقتك الحالية'
                      : 'Current Plan'
                    : language === 'ar'
                    ? 'اختيار وتقديم الدفع'
                    : 'Select & Subscribe'}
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
          <Card padding="md" className="text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'لم يتم تقديم أي طلبات دفع سابقة بعد.'
              : 'No payment requests submitted yet.'}
          </Card>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] overflow-hidden text-xs">
            {paymentRequests.map((req) => (
              <div
                key={req.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {req.planName} ({req.billingCycle})
                    </span>
                    <span className="font-mono-num text-[#FF7A36] font-bold">
                      {req.amount.toLocaleString()} {req.currency}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    Ref: <span className="font-mono-num">{req.referenceNumber || 'N/A'}</span> ·{' '}
                    {new Date(req.createdAt).toLocaleDateString()}
                  </div>
                  {req.adminNotes && (
                    <div className="text-[11px] text-[#3485E4] font-medium">
                      {req.adminNotes}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                      req.status === 'APPROVED'
                        ? 'bg-[#16A36A]/10 text-[#16A36A]'
                        : req.status === 'REJECTED'
                        ? 'bg-[#E5484D]/10 text-[#E5484D]'
                        : 'bg-[#F5A623]/10 text-[#B45309] dark:text-[#FBBF24]'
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

      {/* Subscription History Ledger */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
          <History className="w-4 h-4 text-[#667085]" />
          <span>{language === 'ar' ? 'سجل تغييرات الاشتراك' : 'Subscription Activity History'}</span>
        </h3>
        {subscriptionHistory.length === 0 ? (
          <Card padding="md" className="text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'لا توجد أحداث مسجلة للاشتراك بعد.'
              : 'No subscription lifecycle events recorded yet.'}
          </Card>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] overflow-hidden text-xs">
            {subscriptionHistory.map((item) => (
              <div
                key={item.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                    {item.planName} —{' '}
                    <span className="uppercase text-[11px] text-[#FF7A36]">
                      {item.eventType.replace(/_/g, ' ')}
                    </span>
                  </div>
                  {item.notes && (
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                      {item.notes}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-[#667085] font-mono-num shrink-0">
                  {typeof item.amount === 'number' && item.amount > 0 && (
                    <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {item.amount.toLocaleString()} {item.currency || 'DZD'}
                    </span>
                  )}
                  <span>{new Date(item.createdAt).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Cancel Subscription Confirmation Modal */}
      {cancelModalOpen && (
        <Modal
          open={cancelModalOpen}
          onClose={() => setCancelModalOpen(false)}
          title={language === 'ar' ? 'تأكيد إلغاء الاشتراك' : 'Cancel Subscription'}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 text-[#991B1B] dark:text-[#FCA5A5] leading-relaxed">
              {language === 'ar'
                ? 'عند إلغاء الاشتراك تتوقف ميزات الأتمتة والذكاء التلقائي، مع الحفاظ التام على جميع بيانات متجرك ومنتجاتك وطلباتك ومحادثاتك دون حذف.'
                : 'Cancelling pauses automated AI replies, while keeping all your store data, products, conversations, and orders completely preserved.'}
            </div>
            <InputField
              label={language === 'ar' ? 'سبب الإلغاء (اختياري)' : 'Cancellation Reason (optional)'}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={language === 'ar' ? 'مثال: إيقاف مؤقت للمتجر' : 'Optional note'}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCancelModalOpen(false)}>
                {t.common.close}
              </Button>
              <Button
                variant="danger"
                loading={cancellingSub}
                onClick={() => void handleCancelSubscription()}
              >
                {language === 'ar' ? 'تأكيد إلغاء الاشتراك' : 'Confirm Cancellation'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Payment Request Modal */}
      {paymentModalOpen && (
        <Modal
          open={paymentModalOpen}
          onClose={() => setPaymentModalOpen(false)}
          title={
            language === 'ar'
              ? 'تقديم طلب ترقية واشتراك جديد'
              : 'Submit Subscription Payment Request'
          }
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={handleSubmitPaymentRequest} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SelectField
                label={language === 'ar' ? 'الباقة المختارة' : 'Selected Plan'}
                value={selectedPlanForPayment?.id || ''}
                onChange={(e) => {
                  const found = livePlans.find((p) => p.id === e.target.value);
                  if (found) setSelectedPlanForPayment(found);
                }}
              >
                {livePlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </SelectField>

              <SelectField
                label={language === 'ar' ? 'دورة الدفع' : 'Billing Cycle'}
                value={paymentCycle}
                onChange={(e) =>
                  setPaymentCycle(e.target.value === 'yearly' ? 'yearly' : 'monthly')
                }
              >
                <option value="monthly">
                  {language === 'ar' ? 'شهري (30 يوماً)' : 'Monthly (30 Days)'}
                </option>
                <option value="yearly">
                  {language === 'ar' ? 'سنوي (365 يوماً)' : 'Yearly (365 Days)'}
                </option>
              </SelectField>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#162032] border border-[#E5E7EB] dark:border-[#263247] flex justify-between items-center text-xs">
              <div>
                <span className="text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'المبلغ المستحق للدفع:' : 'Total Payable Amount:'}
                </span>
                <div className="text-lg font-bold font-mono-num text-[#FF7A36]">
                  {(paymentCycle === 'yearly'
                    ? selectedPlanForPayment?.priceYearly ?? 0
                    : selectedPlanForPayment?.priceMonthly ?? 0
                  ).toLocaleString()}{' '}
                  {selectedPlanForPayment?.currency || 'DZD'}
                </div>
              </div>
              <span className="text-xs text-[#667085] dark:text-[#A8B3C7] font-mono-num">
                {paymentCycle === 'yearly' ? '365 Days' : '30 Days'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-[#3485E4]/30 bg-[#3485E4]/5 text-xs space-y-2 text-[#172033] dark:text-[#F8FAFC]">
              <div className="font-bold flex items-center justify-between gap-2 text-[#3485E4]">
                <span className="flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {language === 'ar'
                      ? 'بيانات الدفع الرسمية المعتمدة من الإدارة'
                      : language === 'fr'
                      ? 'Coordonnées officielles de paiement'
                      : 'Official Admin Payment Instructions'}
                  </span>
                </span>
                <span className="text-[10px] font-mono-num px-2 py-0.5 rounded bg-[#3485E4]/15">
                  {paymentInstructions?.reviewTimeNotice || '24-48h'}
                </span>
              </div>

              {paymentInstructions?.configured ? (
                <div className="text-[#667085] dark:text-[#A8B3C7] space-y-1">
                  {paymentInstructions.beneficiaryName && (
                    <div>
                      {language === 'ar' ? 'المستفيد:' : 'Beneficiary:'}{' '}
                      <strong className="text-[#172033] dark:text-[#F8FAFC]">
                        {paymentInstructions.beneficiaryName}
                      </strong>
                    </div>
                  )}
                  {paymentInstructions.ripBaridiMob && (
                    <div className="font-mono-num">
                      RIP BaridiMob:{' '}
                      <strong className="text-[#172033] dark:text-[#F8FAFC]">
                        {paymentInstructions.ripBaridiMob}
                      </strong>
                    </div>
                  )}
                  {paymentInstructions.ccpAccount && (
                    <div className="font-mono-num">
                      CCP:{' '}
                      <strong className="text-[#172033] dark:text-[#F8FAFC]">
                        {paymentInstructions.ccpAccount}
                        {paymentInstructions.ccpKey ? ` · Clé ${paymentInstructions.ccpKey}` : ''}
                      </strong>
                    </div>
                  )}
                  {paymentInstructions.bankDetails && (
                    <div className="whitespace-pre-wrap">{paymentInstructions.bankDetails}</div>
                  )}
                  {(paymentInstructions.contactPhone || paymentInstructions.contactEmail) && (
                    <div className="text-[11px] font-mono-num">
                      {paymentInstructions.contactPhone}
                      {paymentInstructions.contactPhone && paymentInstructions.contactEmail
                        ? ' · '
                        : ''}
                      {paymentInstructions.contactEmail}
                    </div>
                  )}
                  <p className="pt-1 text-[11px] leading-relaxed text-[#172033] dark:text-[#F8FAFC]">
                    {language === 'ar'
                      ? paymentInstructions.instructionsAr
                      : language === 'fr'
                      ? paymentInstructions.instructionsFr
                      : paymentInstructions.instructionsEn}
                  </p>
                </div>
              ) : (
                <div className="text-[11px] text-[#B45309] dark:text-[#FBBF24] space-y-1">
                  <p>
                    {language === 'ar'
                      ? 'لم يقم مدير المنصة بنشر إحداثيات الدفع الرسمية بعد. يرجى التواصل مع الدعم الفني للحصول على بيانات التحويل الرسمية.'
                      : language === 'fr'
                      ? 'Les coordonnées de paiement n’ont pas encore été publiées par l’administration. Veuillez contacter le support.'
                      : 'Official payment coordinates have not been published by platform administration yet. Please contact Support before sending funds.'}
                  </p>
                  <p className="text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar'
                      ? paymentInstructions?.instructionsAr ||
                        'تتم مراجعة وتفعيل طلبات الدفع يدوياً خلال 24 إلى 48 ساعة.'
                      : language === 'fr'
                      ? paymentInstructions?.instructionsFr ||
                        'Vérification et activation manuelles sous 24 à 48 heures.'
                      : paymentInstructions?.instructionsEn ||
                        'Manual verification and activation take 24 to 48 hours.'}
                  </p>
                </div>
              )}
            </div>

            <InputField
              label={
                language === 'ar'
                  ? 'رقم الحوالة أو وصل الإيداع (Transaction Reference)'
                  : 'Transaction Reference #'
              }
              placeholder="RIP-2026-987654"
              value={paymentRefNumber}
              onChange={(e) => setPaymentRefNumber(e.target.value)}
              required
            />

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'إرفاق إثبات الدفع (صورة الوصل أو PDF)'
                  : 'Payment Receipt Proof (Image or PDF)'}
              </label>
              <div className="border-2 border-dashed border-[#E5E7EB] dark:border-[#263247] rounded-xl p-4 text-center cursor-pointer hover:bg-black/[0.02]">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={handleFileUpload}
                  className="hidden"
                  id="sub-payment-proof-input"
                />
                <label htmlFor="sub-payment-proof-input" className="cursor-pointer space-y-1 block">
                  <Upload className="w-6 h-6 text-[#667085] mx-auto" />
                  <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {paymentProofFileName
                      ? paymentProofFileName
                      : language === 'ar'
                      ? 'اضغط لاختيار صورة الوصل'
                      : 'Click to select receipt file'}
                  </div>
                  <div className="text-[11px] text-[#667085]">PNG, JPG, WebP, PDF · max 5MB</div>
                </label>
              </div>
              {paymentProofData && paymentProofData.startsWith('data:image') && (
                <div className="mt-2 max-h-32 flex items-center justify-center border rounded-lg p-1 bg-black/5">
                  <img
                    src={paymentProofData}
                    alt="Payment proof"
                    className="max-h-28 object-contain rounded"
                  />
                </div>
              )}
            </div>

            <InputField
              label={language === 'ar' ? 'ملاحظات إضافية (اختياري)' : 'Customer Notes'}
              placeholder={language === 'ar' ? 'مثال: تم الدفع عبر بريدي موب' : 'Optional note'}
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setPaymentModalOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button variant="primary" type="submit" loading={submittingPayment}>
                {language === 'ar' ? 'إرسال طلب الدفع للمراجعة' : 'Submit Payment Request'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

