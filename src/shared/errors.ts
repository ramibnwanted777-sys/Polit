import type { Language } from './types';

/**
 * Turns raw API / runtime error strings (often English, JSON, or stack-like)
 * into clear, localized messages a merchant can understand.
 * Technical detail is intentionally hidden from the UI; logs keep the original.
 */
export function localizeApiError(raw: unknown, language: Language): string {
  let text = '';
  if (typeof raw === 'string') text = raw.trim();
  else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    text = String(obj.error || obj.message || obj.detail || '').trim();
  }
  if (!text) {
    return language === 'ar'
      ? 'حدث خطأ غير متوقع. حاول مرة أخرى.'
      : language === 'fr'
      ? 'Une erreur inattendue est survenue. Réessayez.'
      : 'Something went wrong. Please try again.';
  }

  // Unwrap nested JSON error bodies such as {"error":{"message":"..."}}.
  if (/^[{[]/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      const inner = localizeApiError(parsed, language);
      if (inner) return inner;
    } catch {
      // Keep the original text for the pattern checks below.
    }
  }

  // Already localized (Arabic text) → keep as is.
  if (/[\u0600-\u06FF]/.test(text)) return text;

  const has = (re: RegExp) => re.test(text);
  let key:
    | 'rate'
    | 'session'
    | 'permission'
    | 'notFound'
    | 'network'
    | 'quota'
    | 'invalid'
    | 'server'
    | 'service'
    | 'generic'
    | null = null;

  if (has(/rate limit|too many requests|\b429\b|too many attempts/i)) key = 'rate';
  else if (has(/unauthor|invalid or expired.*token|token.*expired|session.*expired|\b401\b|sign in|not signed in|authentication required|auth token/i)) key = 'session';
  else if (has(/forbidden|permission|not allowed|owner mismatch|access denied|\b403\b|admin privileges|unauthorized access|not authorized/i)) key = 'permission';
  else if (has(/not found|\b404\b|does not exist|no such/i)) key = 'notFound';
  else if (has(/failed to fetch|network|load failed|timed? ?out|timeout|abort|econn|fetch failed|offline|dns/i)) key = 'network';
  else if (has(/quota|daily limit|limit (?:reached|exceeded)|exceeded.*limit|maximum.*reached/i)) key = 'quota';
  else if (has(/invalid json|unexpected token|malformed|bad request|\b400\b|invalid input|missing.*(?:required|field|id|business)|is required/i)) key = 'invalid';
  else if (has(/subrequest|worker invocation|cloudflare|internal server|\b500\b|\b502\b|\b503\b/i)) key = 'server';
  else if (has(/firestore|firebase|service account|not configured|configuration|missing env|api key|provider/i)) key = 'service';

  const messages: Record<Exclude<NonNullable<typeof key>, 'generic'>, [string, string, string]> = {
    rate: [
      'طلبات كثيرة جداً. انتظر دقيقة ثم حاول مرة أخرى.',
      'Trop de requêtes. Patientez une minute puis réessayez.',
      'Too many requests. Wait a minute and try again.',
    ],
    session: [
      'انتهت الجلسة أو يجب تسجيل الدخول من جديد.',
      'Session expirée ou connexion requise. Reconnectez-vous.',
      'Your session expired or you need to sign in again.',
    ],
    permission: [
      'ليست لديك صلاحية لهذا الإجراء، أو أن البيانات لا تخص متجرك.',
      'Vous n’avez pas la permission pour cette action, ou ces données n’appartiennent pas à votre boutique.',
      'You do not have permission for this action, or this data does not belong to your store.',
    ],
    notFound: [
      'العنصر المطلوب غير موجود. ربما حُذف أو تغيّر الرابط.',
      'Élément introuvable. Il a peut-être été supprimé.',
      'The requested item was not found. It may have been deleted.',
    ],
    network: [
      'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.',
      'Impossible de joindre le serveur. Vérifiez votre connexion puis réessayez.',
      'Could not reach the server. Check your connection and try again.',
    ],
    quota: [
      'تم بلوغ الحد المسموح به. حاول لاحقاً أو راجع خطتك.',
      'Limite atteinte. Réessayez plus tard ou vérifiez votre offre.',
      'You reached a usage limit. Try again later or check your plan.',
    ],
    invalid: [
      'بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول وحاول مرة أخرى.',
      'Certaines données sont invalides ou incomplètes. Vérifiez les champs.',
      'Some input is invalid or missing. Check the fields and try again.',
    ],
    server: [
      'خدمة الطلبات مشغولة مؤقتاً. حاول مرة أخرى بعد لحظات.',
      'Le service est momentanément occupé. Réessayez dans quelques instants.',
      'The service is busy right now. Please try again in a moment.',
    ],
    service: [
      'خدمة مساعدة غير متاحة حالياً. تواصل مع الدعم إذا استمرت المشكلة.',
      'Un service requis est indisponible. Contactez le support si le problème persiste.',
      'A required service is unavailable. Contact support if this continues.',
    ],
  };

  if (key) {
    const [ar, fr, en] = messages[key];
    return language === 'ar' ? ar : language === 'fr' ? fr : en;
  }

  if (language === 'en') {
    // Clean, readable English: strip JSON braces and stack traces.
    return text.replace(/^[{["'\s]+|[}\]"'\s]+$/g, '').slice(0, 180) || 'Something went wrong. Please try again.';
  }
  return language === 'ar'
    ? 'حدث خطأ غير متوقع. حاول مرة أخرى.'
    : 'Une erreur inattendue est survenue. Réessayez.';
}
