import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Flame,
  Globe,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { Language } from '../shared/types';
import {
  auth,
  EXPECTED_FIREBASE_PROJECT_ID,
  getFirebaseRuntimeDiagnostics,
} from '../services/firebaseClient';
import { isSupabaseConfigured } from '../services/supabaseClient';
import { Button, Card, StatusLabel } from './ui/Primitives';
import { FirebaseConfigModal } from './FirebaseConfigModal';

interface BackendFirebaseDiagnosticsResponse {
  ok?: boolean;
  expectedProjectId?: string;
  activeProjectId?: string;
  configSource?: string;
  fileProjectId?: string;
  projectMismatch?: boolean;
  hasServerApiKey?: boolean;
  jwtVerificationMode?: string;
  supabaseAdminConfigured?: boolean;
  hostname?: string;
  timestamp?: string;
}

interface FirebaseDiagnosticsCardProps {
  language: Language;
  authMode?: 'firebase' | 'supabase' | 'demo' | 'unauthenticated';
  authEmail?: string | null;
}

export const FirebaseDiagnosticsCard: React.FC<FirebaseDiagnosticsCardProps> = ({
  language,
  authMode,
  authEmail,
}) => {
  const isAr = language === 'ar';
  const clientDiag = getFirebaseRuntimeDiagnostics();
  const [backendDiag, setBackendDiag] = useState<BackendFirebaseDiagnosticsResponse | null>(null);
  const [backendReachable, setBackendReachable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);

  const loadBackendDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/diagnostics/firebase');
      if (!res.ok) {
        setBackendReachable(false);
        setBackendDiag(null);
        return;
      }
      const data = (await res.json()) as BackendFirebaseDiagnosticsResponse;
      setBackendDiag(data);
      setBackendReachable(Boolean(data.ok));
    } catch {
      setBackendReachable(false);
      setBackendDiag(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBackendDiagnostics();
  }, [loadBackendDiagnostics]);

  const currentUser = auth.currentUser;
  const resolvedAuthStatus = (() => {
    if (authMode === 'demo') {
      return {
        label: isAr ? 'وضع تجريبي (Demo)' : 'Demo Mode',
        tone: 'warning' as const,
        detail: isAr ? 'جلسة تجريبية محلية بدون مصادقة سحابية' : 'Local demo session',
      };
    }
    if (authMode === 'supabase') {
      return {
        label: isAr ? 'متصل عبر Supabase Auth' : 'Authenticated (Supabase)',
        tone: 'success' as const,
        detail: authEmail || 'Supabase session active',
      };
    }
    if (currentUser || authMode === 'firebase') {
      const verified = currentUser?.emailVerified;
      return {
        label: isAr ? 'متصل عبر Firebase Auth' : 'Authenticated (Firebase)',
        tone: 'success' as const,
        detail: `${currentUser?.email || authEmail || 'User'} · ${
          verified
            ? isAr
              ? 'البريد مؤكد'
              : 'Email verified'
            : isAr
            ? 'بانتظار تأكيد البريد'
            : 'Email not verified yet'
        }`,
      };
    }
    return {
      label: isAr ? 'غير مسجل الدخول' : 'Unauthenticated',
      tone: 'neutral' as const,
      detail: isAr ? 'لا توجد جلسة نشطة حالياً' : 'No active user session',
    };
  })();

  const firebaseConnTone =
    clientDiag.status === 'connected'
      ? 'success'
      : clientDiag.status === 'project_mismatch'
      ? 'danger'
      : 'warning';

  const firebaseConnLabel =
    clientDiag.status === 'connected'
      ? isAr
        ? 'متصل بالمشروع الصحيح'
        : 'Connected'
      : clientDiag.status === 'project_mismatch'
      ? isAr
        ? 'تعارض في معرف المشروع'
        : 'Project Mismatch'
      : isAr
      ? 'بيانات Web App ناقصة'
      : 'Missing Web Config';

  return (
    <>
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FF7A36]/10 text-[#FF7A36] flex items-center justify-center shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                {isAr
                  ? 'تشخيص ربط Firebase Authentication والخادم'
                  : 'Firebase Authentication & Backend Diagnostics'}
              </h3>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                {isAr
                  ? `فحص مباشر بدون كشف المفاتيح السرية — المشروع المتوقع: ${EXPECTED_FIREBASE_PROJECT_ID}`
                  : `Live non-secret runtime inspection — Expected project: ${EXPECTED_FIREBASE_PROJECT_ID}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              icon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
              onClick={() => void loadBackendDiagnostics()}
            >
              {isAr ? 'تحديث' : 'Refresh'}
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<KeyRound className="w-3.5 h-3.5" />}
              onClick={() => setConfigModalOpen(true)}
            >
              {isAr ? 'ضبط ربط Firebase' : 'Configure Firebase'}
            </Button>
          </div>
        </div>

        {/* Mismatch Alert */}
        {!clientDiag.isConfigured && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">
                {clientDiag.status === 'project_mismatch'
                  ? isAr
                    ? `تحذير: الواجهة مربوطة بمشروع "${clientDiag.activeProjectId}" بدلاً من "${EXPECTED_FIREBASE_PROJECT_ID}"`
                    : `Mismatch: Frontend Firebase config targets "${clientDiag.activeProjectId}" instead of "${EXPECTED_FIREBASE_PROJECT_ID}"`
                  : isAr
                  ? `إعدادات تطبيق الويب (apiKey / appId) لمشروع ${EXPECTED_FIREBASE_PROJECT_ID} غير مكتملة.`
                  : `Web App credentials (apiKey / appId) for ${EXPECTED_FIREBASE_PROJECT_ID} are incomplete.`}
              </div>
              <p className="text-[11px] opacity-90">
                {isAr
                  ? 'تم إيقاف التحويل الصامت التلقائي لمنع الدخول لمشروع خاطئ. اضغط «ضبط ربط Firebase» لإدخال إعدادات الويب الصحيحة من Firebase Console.'
                  : 'Silent fallback switching is disabled to prevent authenticating against the wrong Firebase project. Click "Configure Firebase" to provide the real Web App config.'}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {/* 1. Firebase Connection Status */}
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#667085] dark:text-[#A8B3C7] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#FF7A36]" />
                <span>{isAr ? 'حالة اتصال Firebase' : 'Firebase Connection'}</span>
              </span>
              <StatusLabel label={firebaseConnLabel} tone={firebaseConnTone} />
            </div>
            <div className="text-[11px] text-[#172033] dark:text-[#F8FAFC] font-mono" dir="ltr">
              Source: {clientDiag.configSource}
            </div>
            <div className="text-[11px] text-[#667085]">
              {isAr ? 'قاعدة Firestore:' : 'Database ID:'}{' '}
              <code className="font-mono">{clientDiag.firestoreDatabaseId}</code>
            </div>
          </div>

          {/* 2. Active Firebase Project ID */}
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#667085] dark:text-[#A8B3C7] flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-[#FF7A36]" />
                <span>{isAr ? 'معرف مشروع Firebase النشط' : 'Active Firebase Project ID'}</span>
              </span>
              {clientDiag.isProjectMatch ? (
                <CheckCircle2 className="w-4 h-4 text-[#16A36A]" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#E5484D]" />
              )}
            </div>
            <div
              className={`font-mono text-xs font-bold break-all ${
                clientDiag.isProjectMatch ? 'text-[#16A36A]' : 'text-[#E5484D]'
              }`}
              dir="ltr"
            >
              {clientDiag.activeProjectId || '(not set)'}
            </div>
            <div className="text-[11px] text-[#667085]" dir="ltr">
              Expected: <span className="font-mono">{EXPECTED_FIREBASE_PROJECT_ID}</span>
            </div>
          </div>

          {/* 3. Authentication Status */}
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#667085] dark:text-[#A8B3C7] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#16A36A]" />
                <span>{isAr ? 'حالة المصادقة' : 'Authentication Status'}</span>
              </span>
              <StatusLabel label={resolvedAuthStatus.label} tone={resolvedAuthStatus.tone} />
            </div>
            <div className="text-[11px] text-[#172033] dark:text-[#F8FAFC] truncate">
              {resolvedAuthStatus.detail}
            </div>
            <div className="text-[11px] text-[#667085]">
              {isAr ? 'Supabase اختياري:' : 'Supabase configured:'}{' '}
              <span className="font-semibold">{isSupabaseConfigured() ? 'Yes' : 'No'}</span>
            </div>
          </div>

          {/* 4. Current Application Hostname */}
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#667085] dark:text-[#A8B3C7] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#3485E4]" />
                <span>{isAr ? 'نطاق التطبيق الحالي' : 'Current App Hostname'}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(clientDiag.hostname);
                  setCopiedHost(true);
                  setTimeout(() => setCopiedHost(false), 1800);
                }}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#FF7A36] hover:underline cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedHost ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] font-bold text-[#172033] dark:text-[#F8FAFC] break-all" dir="ltr">
              {clientDiag.hostname}
            </div>
            <div className="text-[11px] text-[#667085]" dir="ltr">
              authDomain: <span className="font-mono">{clientDiag.activeAuthDomain || '—'}</span>
            </div>
          </div>

          {/* 5. Backend Connection Status */}
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#667085] dark:text-[#A8B3C7] flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#3485E4]" />
                <span>{isAr ? 'حالة اتصال الخادم الخلفي (Backend)' : 'Backend Connection Status'}</span>
              </span>
              <StatusLabel
                label={
                  backendReachable === true
                    ? isAr
                      ? 'متصل ويعمل'
                      : 'ONLINE'
                    : backendReachable === false
                    ? isAr
                      ? 'غير متصل'
                      : 'OFFLINE'
                    : isAr
                    ? 'جاري الفحص...'
                    : 'CHECKING'
                }
                tone={backendReachable === true ? 'success' : backendReachable === false ? 'danger' : 'info'}
              />
            </div>
            {backendDiag ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#667085] dark:text-[#A8B3C7]" dir="ltr">
                <div>
                  Backend Expected Project:{' '}
                  <strong className="font-mono text-[#172033] dark:text-[#F8FAFC]">
                    {backendDiag.activeProjectId}
                  </strong>
                </div>
                <div>
                  Token Verification:{' '}
                  <strong className="font-mono text-[#16A36A]">
                    {backendDiag.jwtVerificationMode}
                  </strong>
                </div>
                <div>
                  Config File Project:{' '}
                  <strong
                    className={`font-mono ${
                      backendDiag.projectMismatch ? 'text-[#E5484D]' : 'text-[#16A36A]'
                    }`}
                  >
                    {backendDiag.fileProjectId || 'none'}
                  </strong>
                </div>
                <div>
                  Config Source:{' '}
                  <strong className="font-mono text-[#172033] dark:text-[#F8FAFC]">
                    {backendDiag.configSource}
                  </strong>
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[#667085]">
                {isAr
                  ? 'جاري جلب حالة التحقق من الخادم...'
                  : 'Fetching backend Firebase verification status...'}
              </div>
            )}
          </div>
        </div>
      </Card>

      <FirebaseConfigModal
        isOpen={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
        language={language}
      />
    </>
  );
};
