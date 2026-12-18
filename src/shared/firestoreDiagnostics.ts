import {
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  EXPECTED_FIREBASE_PROJECT_ID,
  type FirebaseRuntimeDiagnostics,
} from './firebaseConfig';

export type FirestoreErrorCategory =
  | 'connected'
  | 'wrong_project'
  | 'missing_config'
  | 'database_not_created'
  | 'incorrect_database_id'
  | 'permission_denied'
  | 'network_unavailable'
  | 'service_unavailable'
  | 'email_not_verified'
  | 'unauthenticated'
  | 'unknown';

export interface ClassifiedFirestoreError {
  category: FirestoreErrorCategory;
  code: string;
  rawMessage: string;
  retryable: boolean;
  messageEn: string;
  messageAr: string;
  actionHintEn: string;
  actionHintAr: string;
}

export interface FirestoreConnectivityResult {
  online: boolean;
  checkedAt: string;
  projectId: string;
  databaseId: string;
  status: FirestoreErrorCategory;
  code?: string;
  message: string;
  actionHint?: string;
  latencyMs?: number;
}

function extractRawCodeAndMessage(error: unknown): { code: string; message: string } {
  if (!error) return { code: '', message: '' };
  if (typeof error === 'string') return { code: '', message: error };
  const errObj = error as { code?: unknown; message?: unknown };
  const code = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof errObj.message === 'string'
      ? errObj.message
      : String(error);
  return { code, message };
}

export function classifyFirestoreError(
  error: unknown,
  context?: {
    diagnostics?: Partial<FirebaseRuntimeDiagnostics>;
    isBrowserOnline?: boolean;
    databaseId?: string;
    emailVerified?: boolean;
  }
): ClassifiedFirestoreError {
  const { code, message } = extractRawCodeAndMessage(error);
  const lower = message.toLowerCase();
  const projectId = context?.diagnostics?.activeProjectId || EXPECTED_FIREBASE_PROJECT_ID;
  const databaseId = context?.databaseId || context?.diagnostics?.firestoreDatabaseId || '(default)';

  if (
    context?.diagnostics?.status === 'project_mismatch' ||
    lower.includes('firebase_project_mismatch')
  ) {
    return {
      category: 'wrong_project',
      code: code || 'firebase-project-mismatch',
      rawMessage: message,
      retryable: false,
      messageEn: `Wrong Firebase project configured ("${projectId}" instead of "${EXPECTED_FIREBASE_PROJECT_ID}").`,
      messageAr: `مشروع Firebase المضبوط خاطئ ("${projectId}" بدلاً من "${EXPECTED_FIREBASE_PROJECT_ID}").`,
      actionHintEn: `Update Firebase Web App config to project "${EXPECTED_FIREBASE_PROJECT_ID}" (${EXPECTED_FIREBASE_AUTH_DOMAIN}).`,
      actionHintAr: `حدّث إعدادات تطبيق الويب لتشير إلى مشروع "${EXPECTED_FIREBASE_PROJECT_ID}".`,
    };
  }

  if (
    context?.diagnostics?.status === 'missing_config' ||
    lower.includes('firebase_config_missing')
  ) {
    return {
      category: 'missing_config',
      code: code || 'firebase-config-missing',
      rawMessage: message,
      retryable: false,
      messageEn: `Firebase Web App configuration for "${EXPECTED_FIREBASE_PROJECT_ID}" is incomplete.`,
      messageAr: `إعدادات تطبيق الويب لمشروع "${EXPECTED_FIREBASE_PROJECT_ID}" غير مكتملة.`,
      actionHintEn: 'Supply valid apiKey and appId via .env or Configure Firebase.',
      actionHintAr: 'أدخل apiKey و appId الحقيقيين عبر .env أو نافذة إعداد Firebase.',
    };
  }

  if (
    code === 'not-found' ||
    (lower.includes('database') && lower.includes('does not exist')) ||
    lower.includes('requested entity was not found') ||
    (lower.includes('firestore') && lower.includes('has not been used in project')) ||
    (lower.includes('firestore') && lower.includes('is disabled')) ||
    lower.includes('permission denied on the service')
  ) {
    const isCustomDb = databaseId && databaseId !== '(default)';
    if (isCustomDb && lower.includes('does not exist')) {
      return {
        category: 'incorrect_database_id',
        code: code || 'not-found',
        rawMessage: message,
        retryable: false,
        messageEn: `Firestore database "${databaseId}" does not exist in project "${projectId}".`,
        messageAr: `قاعدة بيانات Firestore بالمعرف "${databaseId}" غير موجودة في مشروع "${projectId}".`,
        actionHintEn: `Use "(default)" unless you explicitly created a named Firestore database "${databaseId}" in Firebase Console.`,
        actionHintAr: `استخدم "(default)" ما لم تقم بإنشاء قاعدة بيانات باسم "${databaseId}" في لوحة Firebase.`,
      };
    }

    return {
      category: 'database_not_created',
      code: code || 'not-found',
      rawMessage: message,
      retryable: false,
      messageEn: `Firestore database is not created or Cloud Firestore API is disabled in project "${projectId}".`,
      messageAr: `قاعدة بيانات Firestore غير منشأة أو أن خدمة Cloud Firestore API غير مفعّلة في مشروع "${projectId}".`,
      actionHintEn: `Open Firebase Console -> Build -> Firestore Database for "${projectId}" and click "Create database" (Database ID: "${databaseId}").`,
      actionHintAr: `افتح لوحة Firebase لمشروع "${projectId}" واختر Firestore Database ثم أنشئ قاعدة البيانات (${databaseId}).`,
    };
  }

  if (code === 'permission-denied' || lower.includes('missing or insufficient permissions')) {
    if (context?.emailVerified === false) {
      return {
        category: 'email_not_verified',
        code: 'permission-denied',
        rawMessage: message,
        retryable: false,
        messageEn: 'Your email address is not verified yet, so Firestore security rules rejected this write.',
        messageAr: 'لم يتم تأكيد البريد الإلكتروني بعد، لذلك رفضت قواعد أمان Firestore هذه العملية.',
        actionHintEn: 'Verify your email address and sign in again.',
        actionHintAr: 'أكّد بريدك الإلكتروني ثم أعد تسجيل الدخول.',
      };
    }

    return {
      category: 'permission_denied',
      code: code || 'permission-denied',
      rawMessage: message,
      retryable: false,
      messageEn: 'Firestore permission denied by security rules.',
      messageAr: 'تم رفض الوصول إلى Firestore بواسطة قواعد الأمان (Permission Denied).',
      actionHintEn: `Ensure firestore.rules are deployed to project "${projectId}" (database "${databaseId}") and you are modifying only your own allowed profile fields.`,
      actionHintAr: `تأكد من نشر أحدث ملف firestore.rules على مشروع "${projectId}" وأنك تكتب في ملفك الشخصي المصرح به فقط.`,
    };
  }

  if (code === 'unauthenticated' || lower.includes('unauthenticated')) {
    return {
      category: 'unauthenticated',
      code: 'unauthenticated',
      rawMessage: message,
      retryable: false,
      messageEn: 'Your Firebase authentication session is missing or expired.',
      messageAr: 'جلسة المصادقة مفقودة أو انتهت صلاحيتها.',
      actionHintEn: 'Please sign in again with Google or Email & Password.',
      actionHintAr: 'يرجى تسجيل الدخول مجدداً.',
    };
  }

  const browserOffline =
    context?.isBrowserOnline === false ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    lower.includes('network-request-failed');

  if (browserOffline) {
    return {
      category: 'network_unavailable',
      code: code || 'network-unavailable',
      rawMessage: message,
      retryable: true,
      messageEn: 'No internet connection detected in the browser.',
      messageAr: 'لا يوجد اتصال بالإنترنت في المتصفح حالياً.',
      actionHintEn: 'Check your network connection and click Retry.',
      actionHintAr: 'تحقق من اتصالك بالإنترنت ثم أعد المحاولة.',
    };
  }

  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    lower.includes('the client is offline') ||
    lower.includes('could not reach cloud firestore backend') ||
    lower.includes('failed to get document because the client is offline')
  ) {
    return {
      category: 'service_unavailable',
      code: code || 'unavailable',
      rawMessage: message,
      retryable: true,
      messageEn: `Could not reach Firestore database "${databaseId}" in project "${projectId}". This usually means the Firestore database has not been created yet, the database ID is wrong, or the browser/proxy blocked Firestore streaming.`,
      messageAr: `تعذر الوصول إلى قاعدة بيانات Firestore ("${databaseId}") في مشروع "${projectId}". يحدث هذا غالباً إذا لم يتم إنشاء قاعدة البيانات بعد، أو كان معرف القاعدة خاطئاً، أو تم حظر اتصال Firestore في الشبكة.`,
      actionHintEn: `Verify Firestore Database "${databaseId}" exists in Firebase Console for "${projectId}" and ensure your rules are deployed.`,
      actionHintAr: `تحقق من إنشاء قاعدة البيانات "${databaseId}" في لوحة تحكم Firebase لمشروع "${projectId}" وتأكد من نشر القواعد.`,
    };
  }

  return {
    category: 'unknown',
    code: code || 'unknown',
    rawMessage: message || 'Unknown Firestore error',
    retryable: false,
    messageEn: message || 'Unexpected Firestore error.',
    messageAr: message || 'حدث خطأ غير متوقع أثناء الاتصال بقاعدة بيانات Firestore.',
    actionHintEn: 'Check browser console and Firebase Diagnostics for more details.',
    actionHintAr: 'راجع وحدة التحكم ولوحة تشخيص Firebase للمزيد من التفاصيل.',
  };
}

export async function withBoundedRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    shouldRetry?: (error: unknown, attempt: number) => boolean;
  }
): Promise<T> {
  const maxAttempts = Math.min(5, Math.max(1, options?.maxAttempts ?? 3));
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? 350);
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      const canRetry =
        attempt < maxAttempts &&
        (options?.shouldRetry ? options.shouldRetry(err, attempt) : true);
      if (!canRetry) {
        throw err;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError;
}
