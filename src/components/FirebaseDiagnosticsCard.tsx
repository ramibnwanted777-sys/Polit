import React, { useEffect, useState } from 'react';
import { CheckCircle2, Flame, RefreshCw, Settings2, AlertTriangle } from 'lucide-react';
import type { Language } from '../shared/types';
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
}

export const FirebaseDiagnosticsCard: React.FC<FirebaseDiagnosticsCardProps> = ({
  language,
  authMode,
  authEmail,
}) => {
  const isAr = language === 'ar';
  const diag = getFirebaseRuntimeDiagnostics();
  const [modalOpen, setModalOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fsStatus, setFsStatus] = useState<{ ok: boolean; detail: string } | null>(null);
  const [serverDiag, setServerDiag] = useState<{
    activeProjectId?: string;
    jwtVerificationMode?: string;
  } | null>(null);

  useEffect(() => {
    void fetch('/api/diagnostics/firebase')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setServerDiag(d);
      })
      .catch(() => {});
  }, []);

  const handleTestFirestore = async () => {
    setTesting(true);
    try {
      const ok = await testFirestoreConnection();
      setFsStatus({
        ok,
        detail: ok
          ? isAr
            ? 'اتصال Firestore يعمل بنجاح.'
            : 'Firestore connection verified.'
          : isAr
          ? 'تعذر الاتصال بـ Firestore.'
          : 'Firestore connection test failed.',
      });
    } catch (err) {
      setFsStatus({
        ok: false,
        detail: err instanceof Error ? err.message : 'Firestore check failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-[#FF7A36]" />
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {isAr ? 'تشخيص اتصال Firebase و Firestore' : 'Firebase & Firestore Diagnostics'}
            </h2>
          </div>
          <StatusLabel
            tone={diag.isConfigured ? 'success' : 'warning'}
            label={
              diag.isConfigured
                ? isAr
                  ? 'متصل'
                  : 'Configured'
                : diag.status
            }
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'المشروع المعتمد' : 'Expected Project'}
            </div>
            <div className="font-mono font-bold">{EXPECTED_FIREBASE_PROJECT_ID}</div>
          </div>
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'المشروع النشط' : 'Active Project'}
            </div>
            <div className="font-mono font-bold">{diag.activeProjectId || '—'}</div>
          </div>
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'وضع المصادقة' : 'Auth Mode'}
            </div>
            <div className="font-semibold">
              {authMode}
              {authEmail ? ` (${authEmail})` : ''}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {isAr ? 'التحقق على الخادم' : 'Backend Verifier'}
            </div>
            <div className="font-mono text-[11px]">
              {serverDiag?.activeProjectId || EXPECTED_FIREBASE_PROJECT_ID}
            </div>
          </div>
        </div>

        {fsStatus && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
              fsStatus.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {fsStatus.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{fsStatus.detail}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={testing}
            onClick={handleTestFirestore}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            {isAr ? 'اختبار اتصال Firestore' : 'Test Firestore Connection'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setModalOpen(true)}
            icon={<Settings2 className="w-3.5 h-3.5" />}
          >
            {isAr ? 'تحديث مفاتيح Web App' : 'Configure Web App Keys'}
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
