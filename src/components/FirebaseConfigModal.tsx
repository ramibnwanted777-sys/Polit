import React, { useState } from 'react';
import { CheckCircle2, Flame, Trash2 } from 'lucide-react';
import type { Language } from '../shared/types';
import {
  clearCustomFirebaseWebConfig,
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  EXPECTED_FIREBASE_PROJECT_ID,
  parseFirebaseConfigSnippet,
  saveCustomFirebaseWebConfig,
} from '../shared/firebaseConfig';
import { getFirebaseRuntimeDiagnostics } from '../services/firebaseClient';
import { Button, InputField, Modal } from './ui/Primitives';

interface FirebaseConfigModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  language?: Language;
}

export const FirebaseConfigModal: React.FC<FirebaseConfigModalProps> = ({
  isOpen,
  open,
  onClose,
  language = 'ar',
}) => {
  const visible = Boolean(isOpen ?? open);
  const isAr = language === 'ar';
  const diag = getFirebaseRuntimeDiagnostics();

  const [snippet, setSnippet] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [appId, setAppId] = useState('');
  const [messagingSenderId, setMessagingSenderId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const handleParseSnippet = (val: string) => {
    setSnippet(val);
    setError(null);
    const parsed = parseFirebaseConfigSnippet(val);
    if (parsed) {
      if (parsed.apiKey) setApiKey(parsed.apiKey);
      if (parsed.appId) setAppId(parsed.appId);
      if (parsed.messagingSenderId) setMessagingSenderId(parsed.messagingSenderId);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = saveCustomFirebaseWebConfig({
      projectId: EXPECTED_FIREBASE_PROJECT_ID,
      authDomain: EXPECTED_FIREBASE_AUTH_DOMAIN,
      apiKey,
      appId,
      messagingSenderId,
    });
    if (!res.ok) {
      setError(res.error || 'Invalid Firebase Web App configuration.');
      return;
    }
    setSaved(true);
    setTimeout(() => {
      window.location.reload();
    }, 500);
  };

  const handleClear = () => {
    clearCustomFirebaseWebConfig();
    window.location.reload();
  };

  return (
    <Modal
      open={visible}
      onClose={onClose}
      title={
        isAr
          ? `إعداد مفاتيح Firebase لمشروع ${EXPECTED_FIREBASE_PROJECT_ID}`
          : `Configure Firebase (${EXPECTED_FIREBASE_PROJECT_ID})`
      }
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="p-3 rounded-xl bg-[#FFF0E8] dark:bg-[#1E293B] text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5 text-[#172033] dark:text-[#F8FAFC]">
            <Flame className="w-4 h-4 text-[#FF7A36]" />
            <span>
              {isAr ? 'المشروع المعتمد:' : 'Expected Project:'} {EXPECTED_FIREBASE_PROJECT_ID}
            </span>
          </div>
          <div className="text-[#667085] dark:text-[#A8B3C7]">
            {isAr
              ? `الحالة الحالية: ${diag.activeProjectId || 'غير مضبوط'} (${diag.status})`
              : `Current status: ${diag.activeProjectId || 'unset'} (${diag.status})`}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
            {isAr
              ? 'لصق كود firebaseConfig من لوحة تحكم Firebase (اختياري)'
              : 'Paste Firebase Web Config snippet (optional)'}
          </label>
          <textarea
            value={snippet}
            onChange={(e) => handleParseSnippet(e.target.value)}
            rows={3}
            dir="ltr"
            placeholder={'const firebaseConfig = { apiKey: "...", appId: "...", projectId: "order-pilot-ai-972df" };'}
            className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] p-2.5 text-xs font-mono"
          />
        </div>

        <InputField
          label="Web API Key"
          dir="ltr"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="AIzaSy..."
          required
        />

        <InputField
          label="Web App ID"
          dir="ltr"
          value={appId}
          onChange={(e) => setAppId(e.target.value)}
          placeholder="1:...:web:..."
          required
        />

        <InputField
          label="Messaging Sender ID"
          dir="ltr"
          value={messagingSenderId}
          onChange={(e) => setMessagingSenderId(e.target.value)}
          placeholder="123456789"
        />

        {error && (
          <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
            {error}
          </div>
        )}

        {saved && (
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>{isAr ? 'تم حفظ الإعدادات وجارٍ إعادة التحميل...' : 'Saved! Reloading...'}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {diag.hasLocalOverride ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClear}
              icon={<Trash2 className="w-3.5 h-3.5" />}
            >
              {isAr ? 'مسح الإعداد المحلي' : 'Clear Override'}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {isAr ? 'إلغاء' : 'Cancel'}
            </Button>
            <Button type="submit" variant="primary">
              {isAr ? 'حفظ وتطبيق' : 'Save & Apply'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
