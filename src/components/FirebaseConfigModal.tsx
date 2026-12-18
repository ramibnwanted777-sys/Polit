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
  const isFr = language === 'fr';
  const L = (ar: string, fr: string, en: string) => (isAr ? ar : isFr ? fr : en);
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
    if (!parsed) return;
    if (parsed.projectId && parsed.projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
      setError(
        L(
          `هذا الكود يخص مشروعاً آخر (${parsed.projectId}). استخدم إعدادات Web App الخاصة بمشروع ${EXPECTED_FIREBASE_PROJECT_ID} فقط.`,
          `Cet extrait appartient à un autre projet (${parsed.projectId}). Utilisez uniquement la configuration Web App de ${EXPECTED_FIREBASE_PROJECT_ID}.`,
          `This snippet belongs to another project (${parsed.projectId}). Use only the Web App config for ${EXPECTED_FIREBASE_PROJECT_ID}.`
        )
      );
      return;
    }
    if (parsed.authDomain && parsed.authDomain !== EXPECTED_FIREBASE_AUTH_DOMAIN) {
      setError(
        L(
          `نطاق المصادقة غير مطابق. يجب أن يكون ${EXPECTED_FIREBASE_AUTH_DOMAIN}.`,
          `Le domaine d’authentification ne correspond pas. Il doit être ${EXPECTED_FIREBASE_AUTH_DOMAIN}.`,
          `Auth domain mismatch. It must be ${EXPECTED_FIREBASE_AUTH_DOMAIN}.`
        )
      );
      return;
    }
    if (parsed.apiKey) setApiKey(parsed.apiKey);
    if (parsed.appId) setAppId(parsed.appId);
    if (parsed.messagingSenderId) setMessagingSenderId(parsed.messagingSenderId);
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
        L(
          `إعداد مفاتيح Firebase لمشروع ${EXPECTED_FIREBASE_PROJECT_ID}`,
          `Configurer Firebase (${EXPECTED_FIREBASE_PROJECT_ID})`,
          `Configure Firebase (${EXPECTED_FIREBASE_PROJECT_ID})`
        )
      }
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="p-3 rounded-xl bg-[#FFF0E8] dark:bg-[#1E293B] text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5 text-[#172033] dark:text-[#F8FAFC]">
            <Flame className="w-4 h-4 text-[#FF7A36]" />
            <span>
              {L('المشروع المعتمد:', 'Projet attendu :', 'Expected Project:')} {EXPECTED_FIREBASE_PROJECT_ID}
            </span>
          </div>
          <div className="text-[#667085] dark:text-[#A8B3C7]">
            {L(
              `الحالة الحالية: ${diag.activeProjectId || 'غير مضبوط'} (${diag.status === 'connected' ? 'متصل' : diag.status === 'project_mismatch' ? 'مشروع غير مطابق' : 'إعداد ناقص'})`,
              `État actuel : ${diag.activeProjectId || 'non défini'} (${diag.status === 'connected' ? 'connecté' : diag.status === 'project_mismatch' ? 'projet incorrect' : 'configuration manquante'})`,
              `Current status: ${diag.activeProjectId || 'unset'} (${diag.status === 'connected' ? 'connected' : diag.status === 'project_mismatch' ? 'project mismatch' : 'missing config'})`
            )}
          </div>
          <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7]">
            {L(
              `احصل على القيم من: Firebase Console ← ${EXPECTED_FIREBASE_PROJECT_ID} ← Project Settings ← General ← Your apps ← Web App ← SDK setup and configuration.`,
              `Obtenez les valeurs via : Firebase Console → ${EXPECTED_FIREBASE_PROJECT_ID} → Project Settings → General → Your apps → Web App → SDK setup and configuration.`,
              `Get these values from: Firebase Console → ${EXPECTED_FIREBASE_PROJECT_ID} → Project Settings → General → Your apps → Web App → SDK setup and configuration.`
            )}
          </div>
        </div>
        <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7]">
          {L(
            'ملاحظة: هذه إعدادات تطبيق الويب فقط. مصادقة الخادم تستخدم Direct WIF ولا تحتاج Service Account.',
            'Remarque : ceci concerne uniquement l’application Web. L’authentification serveur utilise Direct WIF et n’a pas besoin de compte de service.',
            'Note: this is the frontend Web App config only. Server auth uses Direct WIF and does not need a Service Account.'
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
            {L(
              'لصق كود firebaseConfig من لوحة تحكم Firebase (اختياري)',
              'Coller l’extrait firebaseConfig de la console Firebase (optionnel)',
              'Paste Firebase Web Config snippet (optional)'
            )}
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
            <span>{L('تم حفظ الإعدادات وجارٍ إعادة التحميل...', 'Enregistré ! Rechargement...', 'Saved! Reloading...')}</span>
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
              {L('مسح الإعداد المحلي', 'Effacer la configuration locale', 'Clear Override')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {L('إلغاء', 'Annuler', 'Cancel')}
            </Button>
            <Button type="submit" variant="primary">
              {L('حفظ وتطبيق', 'Enregistrer et appliquer', 'Save & Apply')}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
