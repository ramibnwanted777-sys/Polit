import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import {
  submitStoreActivation,
  type ActivationRequestRecord,
  type StoreRecord,
  type UserProfile,
} from '../services/supabaseClient';
import { OrderPilotLogo } from './Logo';
import { Button, Card, StatusLabel } from './ui/Primitives';

interface ActivationStatusScreenProps {
  user: UserProfile;
  store: StoreRecord | null;
  activationRequest: ActivationRequestRecord | null;
  language: Language;
  theme: ThemeMode;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onProceedToDashboard: () => void;
}

export const ActivationStatusScreen: React.FC<ActivationStatusScreenProps> = ({
  user,
  store,
  activationRequest,
  language,
  onRefresh,
  onLogout,
  onProceedToDashboard,
}) => {
  const isAr = language === 'ar';
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const status = activationRequest?.status || 'PENDING';

  const handleRefresh = async () => {
    setRefreshing(true);
    setFeedback(null);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmitActivation = async () => {
    if (!store) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitStoreActivation({
        storeId: store.id,
        ownerId: user.id,
        notes: notes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback(res.error || (isAr ? 'تعذر إرسال طلب التفعيل.' : 'Failed to submit request.'));
        return;
      }
      await onRefresh();
      setFeedback(
        isAr
          ? 'تم إرسال طلب تفعيل المتجر للمراجعة الإدارية.'
          : 'Activation request submitted for admin review.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const tone: 'success' | 'warning' | 'danger' | 'info' =
    status === 'APPROVED'
      ? 'success'
      : status === 'REJECTED' || status === 'SUSPENDED'
      ? 'danger'
      : status === 'UNDER_REVIEW'
      ? 'info'
      : 'warning';

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] text-[#172033] dark:text-[#F8FAFC] flex items-center justify-center p-4 sm:p-6">
      <Card padding="lg" className="max-w-lg w-full space-y-5">
        <div className="flex items-center justify-between gap-3">
          <OrderPilotLogo variant="full" />
          <StatusLabel tone={tone} label={status} />
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {status === 'APPROVED' ? (
              <CheckCircle2 className="w-5 h-5 text-[#16A36A] shrink-0" />
            ) : status === 'REJECTED' || status === 'SUSPENDED' ? (
              <AlertTriangle className="w-5 h-5 text-[#E5484D] shrink-0" />
            ) : (
              <Clock className="w-5 h-5 text-[#FF7A36] shrink-0" />
            )}
            <h1 className="text-lg font-bold">
              {status === 'APPROVED'
                ? isAr
                  ? 'تم تفعيل حساب متجرك بنجاح'
                  : 'Your store account is approved'
                : status === 'REJECTED' || status === 'SUSPENDED'
                ? isAr
                  ? 'يتطلب حساب المتجر مراجعة إدارية'
                  : 'Store activation requires admin attention'
                : isAr
                ? 'حسابك قيد المراجعة والتفعيل اليدوي'
                : 'Account pending manual activation'}
            </h1>
          </div>

          <p className="text-sm text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {isAr
              ? `الحساب: ${user.email} — المتجر: ${store?.name || 'غير مسجل بعد'}. تتم مراجعة طلبات التفعيل يدوياً خلال 24 إلى 48 ساعة لحماية أمان المنصة.`
              : `Account: ${user.email} — Store: ${store?.name || 'Pending store'}. Manual verification typically completes within 24–48 hours.`}
          </p>
        </div>

        {activationRequest?.adminNotes && (
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#3485E4]" />
              <span>{isAr ? 'ملاحظات الإدارة:' : 'Admin Notes:'}</span>
            </div>
            <p className="text-[#667085] dark:text-[#A8B3C7]">{activationRequest.adminNotes}</p>
          </div>
        )}

        {(!activationRequest || status === 'CONFIGURATION_REQUIRED') && store && (
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold">
              {isAr ? 'ملاحظات أو تفاصيل إضافية لطلب التفعيل' : 'Additional activation notes'}
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder={
                isAr
                  ? 'أدخل رابط صفحة متجرك أو أي تفاصيل تساعد الإدارة على تفعيل الحساب...'
                  : 'Enter your store page link or details to help verify your store...'
              }
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
            />
            <Button
              variant="primary"
              className="w-full"
              loading={submitting}
              onClick={handleSubmitActivation}
              icon={<Send className="w-4 h-4" />}
            >
              {isAr ? 'إرسال طلب التفعيل الآن' : 'Submit Activation Request'}
            </Button>
          </div>
        )}

        {feedback && (
          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] text-xs text-[#172033] dark:text-[#F8FAFC]">
            {feedback}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              loading={refreshing}
              onClick={handleRefresh}
              icon={<RefreshCw className="w-4 h-4" />}
            >
              {isAr ? 'تحديث الحالة' : 'Refresh Status'}
            </Button>
            {status === 'APPROVED' && (
              <Button variant="primary" size="sm" onClick={onProceedToDashboard}>
                {isAr ? 'الدخول للوحة التحكم' : 'Enter Dashboard'}
              </Button>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onLogout}
            icon={<LogOut className="w-4 h-4" />}
          >
            {isAr ? 'تسجيل الخروج' : 'Sign Out'}
          </Button>
        </div>
      </Card>
    </div>
  );
};
