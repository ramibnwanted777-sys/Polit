import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Flame,
  RefreshCw,
  Settings2,
  Terminal,
} from 'lucide-react';
import type { AdminSystemHealthReport, Language } from '../shared/types';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  getFirebaseRuntimeDiagnostics,
  testFirestoreConnection,
} from '../services/firebaseClient';
import { FirebaseConfigModal } from './FirebaseConfigModal';
import { Button, Card, StatusLabel } from './ui/Primitives';

interface FirebaseDiagnosticsCardProps {
  language: Language;
  authMode: string;
  authEmail?: string;
  getIdToken?: () => Promise<string | null>;
  systemHealth?: AdminSystemHealthReport | null;
  onHealthUpdated?: () => void | Promise<void>;
}

interface ProbeStepState {
  tested: boolean;
  ok: boolean;
  authOk?: boolean;
  writeOk?: boolean;
  readOk?: boolean;
  deleteOk?: boolean;
  latencyMs?: number;
  detail: string;
}

export const FirebaseDiagnosticsCard: React.FC<FirebaseDiagnosticsCardProps> = ({
  language,
  authMode,
  authEmail,
  getIdToken,
  systemHealth,
  onHealthUpdated,
}) => {
  const isAr = language === 'ar';
  const diag = getFirebaseRuntimeDiagnostics();
  const [modalOpen, setModalOpen] = useState(false);
  const [testingClient, setTestingClient] = useState(false);
  const [testingServer, setTestingServer] = useState(false);
  const [clientStatus, setClientStatus] = useState<{ ok: boolean; detail: string } | null>(null);
  const [serverProbe, setServerProbe] = useState<ProbeStepState | null>(null);
  const [publicDiag, setPublicDiag] = useState<{
    activeProjectId?: string;
    jwtVerificationMode?: string;
  } | null>(null);

  useEffect(() => {
    void fetch('/api/diagnostics/firebase')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setPublicDiag(d);
      })
      .catch(() => {});
  }, []);

  const fsServer = systemHealth?.firestoreServer;
  const fbAuth = systemHealth?.firebaseAuth;

  const handleTestClientSdk = async () => {
    setTestingClient(true);
    try {
      const ok = await testFirestoreConnection();
      setClientStatus({
        ok,
        detail: ok
          ? isAr
            ? 'اتصال المتصفح (Client SDK) بـ Firestore يعمل بنجاح.'
            : 'Browser client SDK connection to Firestore verified.'
          : isAr
          ? 'تعذر الاتصال بـ Firestore من المتصفح.'
          : 'Browser client SDK Firestore test failed.',
      });
    } catch (err) {
      setClientStatus({
        ok: false,
        detail: err instanceof Error ? err.message : 'Client Firestore check failed.',
      });
    } finally {
      setTestingClient(false);
    }
  };

  const handleTestServerPersistence = async () => {
    setTestingServer(true);
    try {
      const token = getIdToken ? await getIdToken() : null;
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch('/api/admin/system-health/firestore-test', {
        method: 'POST',
        headers,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        configured?: boolean;
        authOk?: boolean;
        writeOk?: boolean;
        readOk?: boolean;
        deleteOk?: boolean;
        latencyMs?: number;
        error?: string;
      };
      setServerProbe({
        tested: true,
        ok: Boolean(res.ok && data.ok),
        authOk: data.authOk,
        writeOk: data.writeOk,
        readOk: data.readOk,
        deleteOk: data.deleteOk,
        latencyMs: data.latencyMs,
        detail:
          res.ok && data.ok
            ? isAr
              ? `نجحت مصادقة Direct WIF والكتابة والقراءة والحذف الحقيقي في Firestore (${data.latencyMs ?? 0}ms).`
              : `Direct WIF auth + real Firestore write, readback, and cleanup succeeded (${data.latencyMs ?? 0}ms).`
            : data.error ||
              (isAr
                ? 'فشل اختبار الكتابة والقراءة الحقيقي على الخادم.'
                : 'Live server Firestore write/read probe failed.'),
      });
      await onHealthUpdated?.();
    } catch (err) {
      setServerProbe({
        tested: true,
        ok: false,
        detail: err instanceof Error ? err.message : 'Server persistence probe failed.',
      });
    } finally {
      setTestingServer(false);
    }
  };

  const serverTone: 'success' | 'warning' | 'danger' = !fsServer
    ? diag.isConfigured
      ? 'warning'
      : 'danger'
    : fsServer.status === 'healthy'
    ? 'success'
    : fsServer.status === 'warning'
    ? 'warning'
    : 'danger';

  const serverStatusText = !fsServer
    ? isAr
      ? 'بانتظار فحص الخادم'
      : 'Pending Server Check'
    : fsServer.configured
    ? isAr
      ? 'موثّق (Direct WIF)'
      : 'Authenticated (Direct WIF)'
    : fsServer.memoryFallbackActive
    ? isAr
      ? 'وضع التطوير المحلي'
      : 'Local Dev Memory'
    : isAr
    ? 'ربط WIF غير مهيأ'
    : 'FIRESTORE_WIF_NOT_CONFIGURED';

  return (
    <>
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-[#FF7A36]" />
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {isAr ? 'تشخيص مصادقة Firebase و Firestore على الخادم' : 'Firebase Auth & Server Firestore Diagnostics'}
            </h2>
          </div>
          <StatusLabel tone={serverTone} label={serverStatusText} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'المشروع المعتمد / النشط' : 'Expected / Active Project'}
            </div>
            <div className="font-mono font-bold truncate">
              {fbAuth?.activeProjectId || diag.activeProjectId || EXPECTED_FIREBASE_PROJECT_ID}
            </div>
            <div className="text-[11px] text-[#667085]">
              DB: {fsServer?.databaseId || '(default)'}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'مصادقة الخادم (Direct WIF)' : 'Server Firestore Auth (Direct WIF)'}
            </div>
            <div className="font-semibold">
              {fsServer
                ? fsServer.hasWifBinding
                  ? `WIF (${fsServer.wifBindingDetails?.binding || 'FIRESTORE_GCP'})`
                  : fsServer.memoryFallbackActive
                  ? isAr
                    ? 'ذاكرة محلية للاختبار'
                    : 'Local In-Memory Store'
                  : isAr
                  ? 'ربط FIRESTORE_GCP مفقود'
                  : 'Missing FIRESTORE_GCP Binding'
                : '—'}
            </div>
            <div className="text-[11px] text-[#667085] truncate">
              {fsServer?.wifBindingDetails
                ? `${fsServer.wifBindingDetails.pool}/${fsServer.wifBindingDetails.provider}`
                : isAr
                ? 'بدون مفتاح خاص (No Private Key)'
                : 'No private key / JWT'}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'وضع التحقق من التوكن' : 'JWT Verifier Mode'}
            </div>
            <div className="font-mono text-[11px] font-semibold">
              {fbAuth?.jwtVerificationMode || publicDiag?.jwtVerificationMode || '—'}
            </div>
            <div className="text-[11px] text-[#667085]">
              {fbAuth
                ? fbAuth.googleCertsReachable
                  ? `X.509 Certs: ${fbAuth.googleCertCount}`
                  : 'X.509 Certs unreachable'
                : `${authMode}${authEmail ? ` (${authEmail})` : ''}`}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'تطبيق الويب (Client SDK)' : 'Web App Client SDK'}
            </div>
            <div className="font-semibold">
              {diag.isConfigured
                ? isAr
                  ? 'مفاتيح المتصفح مهيأة'
                  : 'Client Config Ready'
                : diag.status}
            </div>
            <div className="text-[11px] text-[#667085]">
              {authEmail || authMode}
            </div>
          </div>
        </div>

        {fsServer && !fsServer.configured && (
          <div className="p-4 rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-red-950/30 text-xs space-y-2.5">
            <div className="flex items-start gap-2 text-[#B42318] dark:text-red-300 font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                FIRESTORE_WIF_NOT_CONFIGURED:{' '}
                {fsServer.error ||
                  'Missing FIRESTORE_GCP federated_credentials binding in Worker env.'}
              </span>
            </div>
            {(fsServer.missingSecrets ?? []).length > 0 && (
              <div className="text-[#7A271A] dark:text-red-200">
                {isAr ? 'الربط المطلوب في Cloudflare Worker:' : 'Required Cloudflare Worker binding:'}{' '}
                <span className="font-mono font-bold">{(fsServer.missingSecrets ?? []).join(', ')}</span>
              </div>
            )}
            <div className="p-2.5 rounded-lg bg-black/90 text-emerald-300 font-mono text-[11px] space-y-1 overflow-x-auto">
              <div className="flex items-center gap-1.5 text-slate-300">
                <Terminal className="w-3.5 h-3.5" />
                <span>Cloudflare Direct WIF Binding Setup:</span>
              </div>
              {(fsServer.cloudflareGuide ?? []).map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        )}

        {serverProbe && (
          <div
            className={`p-3 rounded-xl text-xs space-y-2 border ${
              serverProbe.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {serverProbe.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{serverProbe.detail}</span>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px]">
              <span>OAuth2 Auth: {serverProbe.authOk ? 'PASS' : 'FAIL'}</span>
              <span>Write: {serverProbe.writeOk ? 'PASS' : 'FAIL'}</span>
              <span>Readback: {serverProbe.readOk ? 'PASS' : 'FAIL'}</span>
              <span>Cleanup Delete: {serverProbe.deleteOk ? 'PASS' : 'FAIL'}</span>
            </div>
          </div>
        )}

        {clientStatus && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
              clientStatus.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {clientStatus.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{clientStatus.detail}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={testingServer}
            onClick={handleTestServerPersistence}
            icon={<Database className="w-3.5 h-3.5" />}
          >
            {isAr ? 'اختبار كتابة/قراءة Firestore على الخادم' : 'Run Live Server DB Test'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={testingClient}
            onClick={handleTestClientSdk}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            {isAr ? 'اختبار اتصال المتصفح' : 'Test Client SDK'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setModalOpen(true)}
            icon={<Settings2 className="w-3.5 h-3.5" />}
          >
            {isAr ? 'إعدادات تطبيق الويب' : 'Web App Config'}
          </Button>
        </div>
      </Card>

      <FirebaseConfigModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        language={language}
      />
    </>
  );
};
