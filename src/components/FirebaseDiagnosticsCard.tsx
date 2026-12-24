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
  const isFr = language === 'fr';
  const L = (ar: string, fr: string, en: string) => (isAr ? ar : isFr ? fr : en);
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
    void (async () => {
      const token = getIdToken ? await getIdToken() : null;
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
      fetch('/api/diagnostics/firebase', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setPublicDiag(d);
        })
        .catch(() => {});
    })();
  }, [getIdToken]);

  const fsServer = systemHealth?.firestoreServer;
  const fbAuth = systemHealth?.firebaseAuth;

  const handleTestClientSdk = async () => {
    setTestingClient(true);
    try {
      const ok = await testFirestoreConnection();
      setClientStatus({
        ok,
        detail: ok
          ? L(
              'اتصال المتصفح (Client SDK) بـ Firestore يعمل بنجاح.',
              'Connexion du SDK client (navigateur) à Firestore vérifiée.',
              'Browser client SDK connection to Firestore verified.'
            )
          : L(
              'تعذر الاتصال بـ Firestore من المتصفح.',
              'Échec du test Firestore du SDK client.',
              'Browser client SDK Firestore test failed.'
            ),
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
            ? L(
                `نجحت مصادقة Direct WIF والكتابة والقراءة والحذف الحقيقي في Firestore (${data.latencyMs ?? 0}ms).`,
                `Authentification Direct WIF + écriture, relecture et suppression Firestore réelles réussies (${data.latencyMs ?? 0}ms).`,
                `Direct WIF auth + real Firestore write, readback, and cleanup succeeded (${data.latencyMs ?? 0}ms).`
              )
            : data.error ||
              L(
                'فشل اختبار الكتابة والقراءة الحقيقي على الخادم.',
                'Le test réel d’écriture/lecture Firestore côté serveur a échoué.',
                'Live server Firestore write/read probe failed.'
              ),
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

  const probe = systemHealth?.databaseProbe;
  const authVerified = Boolean(
    fsServer?.configured &&
      (fsServer.authenticationVerified || (probe?.tested && probe?.authOk))
  );
  const persistenceVerified = Boolean(
    fsServer?.configured && (fsServer.persistenceVerified || probe?.ok)
  );
  const lastSuccessAt =
    fsServer?.lastSuccessfulProbeAt || (probe?.ok ? probe?.checkedAt || probe?.lastSuccessAt : probe?.lastSuccessAt);

  const serverStatusText = !fsServer
    ? L('بانتظار فحص الخادم', 'Vérification serveur en attente', 'Pending Server Check')
    : !fsServer.configured
    ? fsServer.memoryFallbackActive
      ? L('وضع التطوير المحلي', 'Mémoire locale de développement', 'Local Dev Memory')
      : 'FIRESTORE_WIF_NOT_CONFIGURED'
    : authVerified && persistenceVerified
    ? L('موثّق ومُتحقق (Direct WIF)', 'Authentifié et vérifié (Direct WIF)', 'Authenticated & Verified (Direct WIF)')
    : authVerified
    ? L(
        'موثّق (التخزين غير مُتحقق)',
        'Authentifié (persistance non vérifiée)',
        'Authenticated (Persistence Not Verified)'
      )
    : L(
        'ربط WIF مهيأ (المصادقة غير مُتحققة)',
        'Liaison WIF configurée (auth non vérifiée)',
        'WIF Binding Configured (Auth Not Verified)'
      );

  return (
    <>
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-[#7C3AED]" />
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {L(
                'تشخيص مصادقة Firebase و Firestore على الخادم',
                'Diagnostic Firebase Auth et Firestore côté serveur',
                'Firebase Auth & Server Firestore Diagnostics'
              )}
            </h2>
          </div>
          <StatusLabel tone={serverTone} label={serverStatusText} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {L('المشروع / قاعدة البيانات', 'Projet / Base de données', 'Project / Database')}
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
              {L('طريقة المصادقة', 'Méthode d’authentification', 'Authentication Method')}
            </div>
            <div className="font-semibold">
              {fsServer
                ? fsServer.authMethod === 'direct_wif'
                  ? 'Direct WIF'
                  : fsServer.memoryFallbackActive
                  ? L('ذاكرة محلية للاختبار', 'Mémoire locale de test', 'Local In-Memory Store')
                  : fsServer.authMethod === 'in_memory'
                  ? 'In-Memory (Test)'
                  : L('غير مهيأ', 'Non configuré', 'Not Configured')
                : '—'}
            </div>
            <div className="text-[11px] text-[#667085] truncate">
              Provider:{' '}
              {fsServer?.provider === 'cloudflare_federated_credentials'
                ? 'Cloudflare Federated Credentials'
                : fsServer?.hasWifBinding
                ? 'Cloudflare Federated Credentials'
                : '—'}
            </div>
            <div className="text-[11px] text-[#667085] truncate">
              {fsServer?.wifBindingDetails
                ? `${fsServer.wifBindingDetails.binding}: ${fsServer.wifBindingDetails.pool}/${fsServer.wifBindingDetails.provider}`
                : L('بدون مفتاح خاص', 'Sans clé privée', 'No private key')}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {L('وضع التحقق من التوكن', 'Mode de vérification JWT', 'JWT Verifier Mode')}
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
            <div className="text-[11px] text-[#667085] truncate">
              {L('مفتاح الخادم الاختياري FIREBASE_API_KEY:', 'Clé serveur optionnelle FIREBASE_API_KEY :', 'Optional server FIREBASE_API_KEY:')}{' '}
              {fbAuth ? (fbAuth.hasServerApiKey ? 'SET' : 'NOT SET') : '—'}
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {L('تطبيق الويب (Client SDK)', 'Application Web (SDK client)', 'Web App Client SDK')}
            </div>
            <div className="font-semibold">
              {diag.isConfigured
                ? L('مفاتيح المتصفح مهيأة', 'Configuration client prête', 'Client Config Ready')
                : diag.status === 'project_mismatch'
                ? L('مشروع غير مطابق', 'Projet incorrect', 'Project Mismatch')
                : L('إعداد Web App ناقص', 'Configuration Web App manquante', 'Web App Config Missing')}
            </div>
            <div className="text-[11px] text-[#667085]">
              {diag.isConfigured
                ? `Project: ${diag.activeProjectId}${authEmail ? ` · ${authEmail}` : ''}`
                : `${!diag.hasApiKey ? 'apiKey ' : ''}${!diag.hasAppId ? 'appId ' : ''}${
                    !diag.hasApiKey || !diag.hasAppId ? L('مفقود', 'manquant', 'missing') : ''
                  } · ${diag.activeProjectId || L('غير مضبوط', 'non défini', 'unset')}`}
            </div>
          </div>
        </div>

        {fsServer && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
              <div className="text-[#667085] dark:text-[#A8B3C7]">
                {L('مصادقة WIF (طلب حقيقي)', 'Auth WIF (requête réelle)', 'WIF Auth (Real Request)')}
              </div>
              <div className={authVerified ? 'font-bold text-emerald-700 dark:text-emerald-300' : 'font-bold text-amber-700 dark:text-amber-300'}>
                {authVerified ? L('مُتحققة', 'Vérifiée', 'Verified') : L('غير مُتحققة بعد', 'Non vérifiée', 'Not Verified Yet')}
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
              <div className="text-[#667085] dark:text-[#A8B3C7]">
                {L('استمرارية Firestore (كتابة/قراءة/حذف)', 'Persistance Firestore (écriture/lecture/suppression)', 'Firestore Persistence (Write/Read/Delete)')}
              </div>
              <div className={persistenceVerified ? 'font-bold text-emerald-700 dark:text-emerald-300' : 'font-bold text-amber-700 dark:text-amber-300'}>
                {persistenceVerified ? L('مُتحققة', 'Vérifiée', 'Verified') : L('غير مُتحققة', 'Non vérifiée', 'Not Verified')}
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
              <div className="text-[#667085] dark:text-[#A8B3C7]">
                {L('آخر فحص ناجح', 'Dernier test réussi', 'Last Successful Probe')}
              </div>
              <div className="font-mono text-[11px] font-semibold">
                {lastSuccessAt ? new Date(lastSuccessAt).toLocaleString() : L('لا يوجد', 'Aucun', 'N/A')}
              </div>
            </div>
            <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
              <div className="text-[#667085] dark:text-[#A8B3C7]">
                {L('سبب الفشل', 'Raison de l’échec', 'Failure Reason')}
              </div>
              <div className="text-[11px] font-semibold break-words">
                {probe?.error || fsServer.error || L('لا يوجد', 'Aucune', 'None')}
              </div>
            </div>
          </div>
        )}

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
                {L('الربط المطلوب في Cloudflare Worker:', 'Liaison Cloudflare Worker requise :', 'Required Cloudflare Worker binding:')}{' '}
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
              <span>{L('المصادقة', 'Auth', 'Auth')}: {serverProbe.authOk === true ? 'PASS' : serverProbe.authOk === false ? 'FAIL' : 'N/A'}</span>
              <span>{L('الكتابة', 'Écriture', 'Write')}: {serverProbe.writeOk === true ? 'PASS' : serverProbe.writeOk === false ? 'FAIL' : 'N/A'}</span>
              <span>{L('إعادة القراءة', 'Relecture', 'Readback')}: {serverProbe.readOk === true ? 'PASS' : serverProbe.readOk === false ? 'FAIL' : 'N/A'}</span>
              <span>{L('حذف التنظيف', 'Suppression', 'Cleanup Delete')}: {serverProbe.deleteOk === true ? 'PASS' : serverProbe.deleteOk === false ? 'FAIL' : 'N/A'}</span>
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
            {L('اختبار كتابة/قراءة Firestore على الخادم', 'Tester écriture/lecture Firestore sur le serveur', 'Run Live Server DB Test')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={testingClient}
            onClick={handleTestClientSdk}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            {L('اختبار اتصال المتصفح', 'Tester le SDK client', 'Test Client SDK')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setModalOpen(true)}
            icon={<Settings2 className="w-3.5 h-3.5" />}
          >
            {L('إعدادات تطبيق الويب', 'Configuration Web App', 'Web App Config')}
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
