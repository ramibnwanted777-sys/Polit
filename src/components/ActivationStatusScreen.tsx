import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck,
  FileText,
  HelpCircle,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Store,
} from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import type { ActivationRequestRecord, StoreRecord, UserProfile } from '../services/supabaseClient';
import { submitStoreActivation } from '../services/supabaseClient';
import { OrderPilotLogo } from './Logo';
import { Button, Card, InputField } from './ui/Primitives';
import { SupportPage } from './SupportPage';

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
  theme,
  onRefresh,
  onLogout,
  onProceedToDashboard,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [phone, setPhone] = useState(activationRequest?.contactPhone || user.phone || '');
  const [commercialReg, setCommercialReg] = useState(activationRequest?.commercialRegisterNumber || '');
  const [taxNum, setTaxNum] = useState(activationRequest?.taxNumber || '');
  const [storeUrl, setStoreUrl] = useState(activationRequest?.storeUrl || '');
  const [merchantNotes, setMerchantNotes] = useState(activationRequest?.merchantNotes || '');
  const [formMsg, setFormMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const status = activationRequest?.status || 'PENDING';
  const isApproved = status === 'APPROVED';

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!store) return;
    setSubmitting(true);
    setFormMsg(null);
    try {
      const res = await submitStoreActivation({
        storeId: store.id,
        ownerId: user.id,
        contactPhone: phone.trim(),
        commercialRegisterNumber: commercialReg.trim(),
        taxNumber: taxNum.trim(),
        storeUrl: storeUrl.trim(),
        merchantNotes: merchantNotes.trim(),
      });
      if (res.ok) {
        setFormMsg({
          text:
            language === 'ar'
              ? 'تم إرسال طلب التفعيل بنجاح للإدارة! ستتم مراجعة بياناتك خلال 24 ساعة.'
              : 'Activation request submitted successfully! The administration will review within 24 hours.',
        });
        await onRefresh();
      } else {
        setFormMsg({ text: res.error || 'Failed to submit activation request.', error: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const getStatusBadge = () => {
    switch (status) {
      case 'APPROVED':
        return {
          icon: <CheckCircle2 className="w-5 h-5 text-emerald-500" />,
          title: language === 'ar' ? 'تم تفعيل المتجر بنجاح' : 'Store Approved & Activated',
          bg: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300',
          desc: language === 'ar' ? 'متجرك معتمد ونشط بالكامل. يمكنك الانتقال إلى لوحة التحكم الآن.' : 'Your store is fully approved. You can enter the dashboard now.',
        };
      case 'UNDER_REVIEW':
        return {
          icon: <Clock className="w-5 h-5 text-amber-500 animate-pulse" />,
          title: language === 'ar' ? 'الطلب قيد المراجعة الإدارية' : 'Under Review by Administration',
          bg: 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200',
          desc: language === 'ar' ? 'يقوم فريق الإدارة بالتحقق من بيانات المتجر وسيتم إشعارك فور الاعتماد.' : 'Our team is reviewing your store information. You will be notified once reviewed.',
        };
      case 'CONFIGURATION_REQUIRED':
        return {
          icon: <AlertCircle className="w-5 h-5 text-orange-500" />,
          title: language === 'ar' ? 'مطلوب استكمال بيانات المتجر' : 'Store Configuration Required',
          bg: 'bg-orange-50 dark:bg-orange-950/40 border-orange-300 dark:border-orange-800 text-orange-800 dark:text-orange-200',
          desc: language === 'ar' ? 'طلبت الإدارة تحديث بعض البيانات أدناه للمتابعة.' : 'Administration requested updates to your store details below.',
        };
      case 'REJECTED':
        return {
          icon: <AlertTriangle className="w-5 h-5 text-red-500" />,
          title: language === 'ar' ? 'تم رفض طلب التفعيل' : 'Activation Request Rejected',
          bg: 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300',
          desc: language === 'ar' ? 'تعذر قبول الطلب بناءً على سياسات المنصة. يرجى مراجعة ملاحظات الإدارة أو التواصل معنا.' : 'Request declined based on store policies. Review notes or contact support.',
        };
      case 'SUSPENDED':
        return {
          icon: <ShieldAlert className="w-5 h-5 text-red-500" />,
          title: language === 'ar' ? 'تم تعليق الحساب مؤقتاً' : 'Account Suspended',
          bg: 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300',
          desc: language === 'ar' ? 'تم إيقاف المتجر مؤقتاً بواسطة الإدارة. تواصل مع الدعم الفني للاستفسار.' : 'Store is suspended by platform administration. Contact support to resolve.',
        };
      default: // PENDING
        return {
          icon: <Clock className="w-5 h-5 text-blue-500" />,
          title: language === 'ar' ? 'في انتظار المراجعة الإدارية' : 'Pending Administrative Review',
          bg: 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800 text-blue-800 dark:text-blue-200',
          desc: language === 'ar' ? 'تم تسجيل متجرك بنجاح وفي انتظار مراجعة مسؤول المنصة.' : 'Your store was registered and is waiting in the administration queue.',
        };
    }
  };

  const badge = getStatusBadge();

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] flex flex-col">
      {/* Top Header */}
      <header className="h-[68px] px-6 border-b border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] flex items-center justify-between">
        <OrderPilotLogo variant="sidebar" tone={theme === 'dark' ? 'dark' : 'light'} />
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            loading={refreshing}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={handleRefresh}
          >
            {language === 'ar' ? 'تحديث الحالة' : 'Refresh Status'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<LogOut className="w-3.5 h-3.5 text-[#E5484D]" />}
            onClick={onLogout}
          >
            {language === 'ar' ? 'تسجيل الخروج' : 'Log Out'}
          </Button>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-8 space-y-6">
        {/* Status Hero Card */}
        <div className={`p-6 rounded-2xl border ${badge.bg} flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all shadow-xs`}>
          <div className="flex items-start gap-4">
            <div className="p-2.5 rounded-xl bg-white/80 dark:bg-black/20 shrink-0">
              {badge.icon}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold">{badge.title}</h2>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border border-current opacity-80">
                  {status}
                </span>
              </div>
              <p className="text-xs opacity-90 mt-1 max-w-xl leading-relaxed">{badge.desc}</p>
              <p className="text-[11px] font-semibold mt-1.5 opacity-95">
                {language === 'ar'
                  ? 'ملاحظة المراجعة: تتم مراجعة طلبات التفعيل وإثباتات الدفع يدوياً خلال 24 إلى 48 ساعة.'
                  : 'Review Window: Activation requests and manual payment proofs are reviewed within 24–48 hours.'}
              </p>
              {activationRequest?.adminNotes && (
                <div className="mt-3 p-3 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-xs">
                  <span className="font-bold">{language === 'ar' ? 'ملاحظة الإدارة:' : 'Admin Note:'} </span>
                  <span>{activationRequest.adminNotes}</span>
                </div>
              )}
            </div>
          </div>

          {isApproved && (
            <Button
              variant="primary"
              size="lg"
              className="shrink-0"
              icon={<Store className="w-4 h-4" />}
              onClick={onProceedToDashboard}
            >
              {language === 'ar' ? 'الدخول إلى المتجر' : 'Enter Dashboard'}
            </Button>
          )}
        </div>

        {/* Store Profile Overview */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card padding="md">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#667085] dark:text-[#A8B3C7] mb-1">
              <Store className="w-4 h-4 text-[#FF7A36]" />
              <span>{language === 'ar' ? 'اسم المتجر' : 'Store Name'}</span>
            </div>
            <div className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {store?.name || 'My Store'}
            </div>
            <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
              {store?.category || 'General'}
            </div>
          </Card>

          <Card padding="md">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#667085] dark:text-[#A8B3C7] mb-1">
              <Mail className="w-4 h-4 text-[#3485E4]" />
              <span>{language === 'ar' ? 'حساب المالك' : 'Merchant Account'}</span>
            </div>
            <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC] truncate">
              {user.fullName || user.email}
            </div>
            <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5 truncate">
              {user.email}
            </div>
          </Card>

          <Card padding="md">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#667085] dark:text-[#A8B3C7] mb-1">
              <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
              <span>{language === 'ar' ? 'تاريخ التسجيل' : 'Registered On'}</span>
            </div>
            <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
              {activationRequest?.submittedAt ? new Date(activationRequest.submittedAt).toLocaleDateString() : 'Today'}
            </div>
            <div className="text-xs text-[#16A36A] mt-0.5 font-medium">
              {language === 'ar' ? 'باقة تجريبية مجانية 14 يوماً' : '14-Day Free Trial Attached'}
            </div>
          </Card>
        </div>

        {/* Update or Submit Activation Details */}
        {!isApproved && status !== 'SUSPENDED' && (
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              <FileCheck className="w-4 h-4 text-[#FF7A36]" />
              <span>
                {activationRequest
                  ? language === 'ar' ? 'تحديث وتأكيد بيانات المتجر للإدارة' : 'Update Store Verification Details'
                  : language === 'ar' ? 'تقديم طلب اعتماد المتجر' : 'Submit Store Verification Request'}
              </span>
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'تساعد هذه البيانات الإضافية في تسريع اعتماد متجرك وربط قنوات إنستغرام ومسنجر وواتساب بأمان.'
                : 'Providing these details accelerates store approval and official Meta channel integration.'}
            </p>

            {formMsg && (
              <div
                className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                  formMsg.error
                    ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border border-red-200'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200'
                }`}
              >
                {formMsg.error ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span>{formMsg.text}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <InputField
                  label={language === 'ar' ? 'رقم الهاتف للتواصل' : 'Contact Phone'}
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0550 12 34 56"
                  required
                />
                <InputField
                  label={language === 'ar' ? 'رابط صفحة المتجر أو الموقع' : 'Store Website or Social Page URL'}
                  type="url"
                  value={storeUrl}
                  onChange={(e) => setStoreUrl(e.target.value)}
                  placeholder="https://facebook.com/mystore"
                />
                <InputField
                  label={language === 'ar' ? 'رقم السجل التجاري (اختياري)' : 'Commercial Register (Optional)'}
                  value={commercialReg}
                  onChange={(e) => setCommercialReg(e.target.value)}
                  placeholder="RC-16/00-1234567B"
                />
                <InputField
                  label={language === 'ar' ? 'الرقم الجبائي NIF (اختياري)' : 'Tax ID (Optional)'}
                  value={taxNum}
                  onChange={(e) => setTaxNum(e.target.value)}
                  placeholder="001234567890123"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1">
                  {language === 'ar' ? 'ملاحظات إضافية للإدارة' : 'Additional Notes for Administration'}
                </label>
                <textarea
                  value={merchantNotes}
                  onChange={(e) => setMerchantNotes(e.target.value)}
                  placeholder={
                    language === 'ar'
                      ? 'نبذة عن متجرك، طبيعة المنتجات، أو أي استفسار...'
                      : 'Tell us briefly about your business, products, or questions...'
                  }
                  rows={3}
                  className="w-full text-xs p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/30"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  icon={<Send className="w-4 h-4" />}
                >
                  {language === 'ar' ? 'إرسال طلب التفعيل' : 'Submit Activation Request'}
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* Pre-Activation Support Communication */}
        <Card padding="lg">
          <SupportPage
            language={language}
            businessId={store?.id}
            businessName={store?.name}
            userName={user.fullName || user.email}
            embedded
          />
        </Card>
      </main>
    </div>
  );
};
