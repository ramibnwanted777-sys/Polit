import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Flame,
  KeyRound,
  RotateCcw,
} from 'lucide-react';
import type { Language } from '../shared/types';
import {
  clearCustomFirebaseWebConfig,
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  EXPECTED_FIREBASE_PROJECT_ID,
  getFirebaseRuntimeDiagnostics,
  parseFirebaseConfigSnippet,
  saveCustomFirebaseWebConfig,
} from '../services/firebaseClient';
import { Button, InputField, Modal } from './ui/Primitives';

interface FirebaseConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
}

export const FirebaseConfigModal: React.FC<FirebaseConfigModalProps> = ({
  isOpen,
  onClose,
  language,
}) => {
  const diag = getFirebaseRuntimeDiagnostics();
  const isAr = language === 'ar';

  const [snippetInput, setSnippetInput] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [authDomain, setAuthDomain] = useState(EXPECTED_FIREBASE_AUTH_DOMAIN);
  const [projectId, setProjectId] = useState(EXPECTED_FIREBASE_PROJECT_ID);
  const [storageBucket, setStorageBucket] = useState(`${EXPECTED_FIREBASE_PROJECT_ID}.firebasestorage.app`);
  const [messagingSenderId, setMessagingSenderId] = useState('');
  const [appId, setAppId] = useState('');
  const [firestoreDatabaseId, setFirestoreDatabaseId] = useState('(default)');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);

  const handleParseSnippet = () => {
    setError(null);
    const parsed = parseFirebaseConfigSnippet(snippetInput);
    if (!parsed) {
      setError(
        isAr
          ? 'تعذر استخراج الحقول من النص الملصق. تأكد من لصق كائن firebaseConfig الكامل من لوحة Firebase.'
          : 'Could not parse Firebase config fields. Paste the full firebaseConfig JSON or JS snippet from Firebase Console.'
      );
      return;
    }
    if (parsed.apiKey) setApiKey(parsed.apiKey);
    if (parsed.authDomain) setAuthDomain(parsed.authDomain);
    if (parsed.projectId) setProjectId(parsed.projectId);
    if (parsed.storageBucket) setStorageBucket(parsed.storageBucket);
    if (parsed.messagingSenderId) setMessagingSenderId(parsed.messagingSenderId);
    if (parsed.appId) setAppId(parsed.appId);
    if (parsed.firestoreDatabaseId) setFirestoreDatabaseId(parsed.firestoreDatabaseId);
    setNotice(
      isAr
        ? 'تمت قراءة الحقول من المقطع بنجاح. راجعها ثم اضغط «حفظ وإعادة التشغيل».'
        : 'Parsed Firebase Web App fields. Review them below and click Save & Reload.'
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const res = saveCustomFirebaseWebConfig({
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
      firestoreDatabaseId,
    });
    if (!res.ok) {
      setError(res.error || 'Invalid Firebase Web App configuration.');
      return;
    }

    setNotice(
      isAr
        ? 'تم حفظ إعدادات الويب لمشروع order-pilot-ai-972df. جاري إعادة تحميل التطبيق...'
        : 'Saved Web App configuration for order-pilot-ai-972df. Reloading application...'
    );
    window.setTimeout(() => {
      window.location.reload();
    }, 350);
  };

  const handleClearOverride = () => {
    clearCustomFirebaseWebConfig();
    window.location.reload();
  };

  const envBlock = [
    `FIREBASE_PROJECT_ID=${EXPECTED_FIREBASE_PROJECT_ID}`,
    `FIREBASE_DATABASE_ID=${firestoreDatabaseId || '(default)'}`,
    `VITE_FIREBASE_PROJECT_ID=${projectId || EXPECTED_FIREBASE_PROJECT_ID}`,
    `VITE_FIREBASE_AUTH_DOMAIN=${authDomain || EXPECTED_FIREBASE_AUTH_DOMAIN}`,
    `VITE_FIREBASE_API_KEY=${apiKey || '<your-real-web-apiKey>'}`,
    `VITE_FIREBASE_APP_ID=${appId || '<your-real-web-appId>'}`,
    `VITE_FIREBASE_STORAGE_BUCKET=${storageBucket || `${EXPECTED_FIREBASE_PROJECT_ID}.firebasestorage.app`}`,
    `VITE_FIREBASE_MESSAGING_SENDER_ID=${messagingSenderId || '<your-sender-id>'}`,
    `VITE_FIREBASE_DATABASE_ID=${firestoreDatabaseId || '(default)'}`,
  ].join('\n');

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={
        isAr
          ? `ربط مشروع Firebase الفعلي (${EXPECTED_FIREBASE_PROJECT_ID})`
          : `Configure Firebase Project (${EXPECTED_FIREBASE_PROJECT_ID})`
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {/* Current Active Project Diagnostic */}
        <div
          className={`p-3 rounded-xl border flex items-start gap-2.5 ${
            diag.isConfigured
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          }`}
        >
          {diag.isConfigured ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="font-bold">
              {diag.isConfigured
                ? isAr
                  ? `التطبيق مربوط حالياً بمشروع ${diag.activeProjectId}`
                  : `Currently bound to ${diag.activeProjectId}`
                : isAr
                ? `التطبيق يشير حالياً إلى "${diag.activeProjectId || 'غير محدد'}" بدلاً من "${EXPECTED_FIREBASE_PROJECT_ID}"`
                : `Active project is "${diag.activeProjectId || 'none'}" instead of "${EXPECTED_FIREBASE_PROJECT_ID}"`}
            </div>
            <p className="opacity-90 leading-relaxed">
              {isAr
                ? 'لأسباب أمنية، لا نقوم بتوليد أو تخمين مفاتيح Firebase. الصق إعدادات تطبيق الويب الحقيقية من Firebase Console ← Project Settings ← General ← Your apps للمشروع order-pilot-ai-972df.'
                : 'For security, Firebase Web App credentials are never guessed or fabricated. Paste the real Web App config from Firebase Console > Project Settings > Your apps for order-pilot-ai-972df.'}
            </p>
          </div>
        </div>

        {/* Snippet Auto-Parser */}
        <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-[#FF7A36]" />
              <span>
                {isAr
                  ? 'لصق سريع: الصق كود firebaseConfig أو JSON هنا'
                  : 'Quick Paste: Paste firebaseConfig snippet or JSON'}
              </span>
            </label>
            <a
              href={`https://console.firebase.google.com/project/${EXPECTED_FIREBASE_PROJECT_ID}/settings/general`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#FF7A36] hover:underline font-semibold"
            >
              <span>{isAr ? 'فتح إعدادات Firebase' : 'Firebase Settings'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <textarea
            rows={4}
            dir="ltr"
            value={snippetInput}
            onChange={(e) => setSnippetInput(e.target.value)}
            placeholder={`const firebaseConfig = {\n  apiKey: "AIza...",\n  authDomain: "order-pilot-ai-972df.firebaseapp.com",\n  projectId: "order-pilot-ai-972df",\n  storageBucket: "order-pilot-ai-972df.firebasestorage.app",\n  messagingSenderId: "...",\n  appId: "1:...:web:..."\n};`}
            className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] p-2.5 font-mono text-[11px] text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
          />
          <Button type="button" size="sm" variant="secondary" onClick={handleParseSnippet}>
            {isAr ? 'استخراج الحقول تلقائياً' : 'Parse Config Fields'}
          </Button>
        </div>

        {/* Manual Fields Form */}
        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" dir="ltr">
            <InputField
              label="projectId"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              placeholder={EXPECTED_FIREBASE_PROJECT_ID}
              required
            />
            <InputField
              label="authDomain"
              value={authDomain}
              onChange={(e) => setAuthDomain(e.target.value)}
              placeholder={EXPECTED_FIREBASE_AUTH_DOMAIN}
              required
            />
            <InputField
              label="apiKey"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIzaSy..."
              required
            />
            <InputField
              label="appId"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="1:...:web:..."
              required
            />
            <InputField
              label="storageBucket"
              value={storageBucket}
              onChange={(e) => setStorageBucket(e.target.value)}
              placeholder={`${EXPECTED_FIREBASE_PROJECT_ID}.firebasestorage.app`}
            />
            <InputField
              label="messagingSenderId"
              value={messagingSenderId}
              onChange={(e) => setMessagingSenderId(e.target.value)}
              placeholder="Numeric sender ID"
            />
          </div>

          <div dir="ltr">
            <InputField
              label="firestoreDatabaseId (default: (default))"
              value={firestoreDatabaseId}
              onChange={(e) => setFirestoreDatabaseId(e.target.value)}
              placeholder="(default)"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
              {error}
            </div>
          )}

          {notice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              {notice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              {diag.hasLocalOverride && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={handleClearOverride}
                >
                  {isAr ? 'مسح الإعداد المحفوظ' : 'Reset Stored Config'}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {isAr ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button type="submit" variant="primary" icon={<KeyRound className="w-4 h-4" />}>
                {isAr ? 'حفظ وتطبيق الإعدادات' : 'Save & Reload App'}
              </Button>
            </div>
          </div>
        </form>

        {/* .env snippet for Cloud Run / repo permanence */}
        <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
              {isAr
                ? 'للتثبيت الدائم في Cloud Run أو ملف .env:'
                : 'For permanent Cloud Run / .env deployment:'}
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(envBlock);
                setCopiedEnv(true);
                setTimeout(() => setCopiedEnv(false), 2000);
              }}
              className="inline-flex items-center gap-1 text-[#FF7A36] font-semibold hover:underline cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedEnv ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ .env' : 'Copy .env'}</span>
            </button>
          </div>
          <pre
            dir="ltr"
            className="p-2.5 rounded-xl bg-[#0B1220] text-[#E2E8F0] font-mono text-[10px] overflow-x-auto"
          >
            {envBlock}
          </pre>
        </div>
      </div>
    </Modal>
  );
};
