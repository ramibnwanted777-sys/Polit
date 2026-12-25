/** Maximum automatic retries after the first deferred reply task for one customer message. */
export const MESSENGER_MAX_AUTO_REPLIES = 3;

export type MessengerReplyReasonCode =
  | 'ai_channel_off'
  | 'ai_paused'
  | 'subscription_pending_payment'
  | 'subscription_suspended'
  | 'subscription_expired'
  | 'subscription_cancelled'
  | 'subscription_inactive'
  | 'subscription_business_suspended'
  | 'ai_provider_failed'
  | 'processing_interrupted'
  | 'meta_send_failed'
  | 'image_not_found'
  | 'image_send_failed';

const REASON_AR: Record<MessengerReplyReasonCode, string> = {
  ai_channel_off:
    'الرد التلقائي متوقف لقناة مسنجر — فعّل «ردود الذكاء على مسنجر» من صفحة التكاملات أو من صندوق الرسائل.',
  ai_paused:
    'الذكاء الاصطناعي موقوف مؤقتاً في هذه المحادثة — اضغط «استئناف الذكاء» ثم أعد المحاولة.',
  subscription_pending_payment:
    'اشتراك المتجر بانتظار الدفع (pending_payment) — يجب على المشرف العام تفعيل المتجر أولاً، ثم أعد المحاولة.',
  subscription_suspended:
    'اشتراك المتجر موقوف من الإدارة — راجع المشرف العام ثم أعد المحاولة.',
  subscription_expired:
    'انتهى اشتراك المتجر — جدّد الخطة من صفحة الاشتراك ثم أعد المحاولة.',
  subscription_cancelled:
    'اشتراك المتجر ملغى — جدّد الخطة ثم أعد المحاولة.',
  subscription_inactive:
    'اشتراك المتجر غير مفعّل بعد (قيد المراجعة أو الدفع) — انتظر التفعيل من المشرف العام.',
  subscription_business_suspended:
    'حساب المتجر موقوف من الإدارة — راجع المشرف العام.',
  ai_provider_failed:
    'فشل مزود الذكاء الاصطناعي في توليد الرد — الرسالة محفوظة ويمكنك الضغط على «إعادة إرسال الرد بالذكاء».',
  processing_interrupted:
    'انقطع معالجة الرد (انتهت مهلة الخادم أو خطأ داخلي) — الرسالة محفوظة. اضغط «إعادة إرسال الرد بالذكاء» لإعادة المحاولة.',
  meta_send_failed:
    'رفضت Meta إرسال الرد إلى مسنجر — الرسالة لم تُرسل للزبون وتظهر بحالة فشل.',
  image_not_found:
    'طلب الزبون صورة منتج، لكن لا يوجد منتج مطابق بصورة في كتالوج المتجر.',
  image_send_failed:
    'رفضت Meta إرسال صورة المنتج إلى مسنجر — لم تُسجَّل الصورة كمرسلة.',
};

export function isMessengerReplyReasonCode(
  value: unknown
): value is MessengerReplyReasonCode {
  return typeof value === 'string' && value in REASON_AR;
}

export function mapSubscriptionFailureCode(reasonCode?: string): MessengerReplyReasonCode {
  switch ((reasonCode || '').toUpperCase()) {
    case 'BUSINESS_SUSPENDED':
      return 'subscription_business_suspended';
    case 'SUBSCRIPTION_SUSPENDED':
      return 'subscription_suspended';
    case 'SUBSCRIPTION_EXPIRED':
      return 'subscription_expired';
    case 'SUBSCRIPTION_CANCELLED':
      return 'subscription_cancelled';
    case 'PAYMENT_REQUIRED':
      return 'subscription_pending_payment';
    default:
      return 'subscription_inactive';
  }
}

/** Arabic reason plus the exact original error detail (Meta / provider) for debugging. */
export function formatMessengerReplyReasonAr(
  code: MessengerReplyReasonCode,
  detail?: string
): string {
  const base = REASON_AR[code] || 'تعذر إرسال الرد التلقائي.';
  const clean = (detail || '').trim();
  return clean ? `${base} — التفصيل: ${clean}` : base;
}
