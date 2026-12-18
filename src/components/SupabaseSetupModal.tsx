import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database } from 'lucide-react';
import type { Language } from '../shared/types';
import { Button, Modal, StatusLabel } from './ui/Primitives';

interface SupabaseSetupModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  language?: Language;
}

export const SupabaseSetupModal: React.FC<SupabaseSetupModalProps> = ({
  isOpen,
  open,
  onClose,
  language = 'ar',
}) => {
  const visible = Boolean(isOpen ?? open);
  const isAr = language === 'ar';
  const [status, setStatus] = useState<{
    configured?: boolean;
    hasServiceKey?: boolean;
    instructions?: { steps?: string[] };
  } | null>(null);

  useEffect(() => {
    if (!visible) return;
    void fetch('/api/supabase/setup-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setStatus(d);
      })
      .catch(() => {});
  }, [visible]);

  const steps = status?.instructions?.steps || [
    'Open your Supabase project settings -> API',
    'Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY in environment variables',
    'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for browser authentication',
    'Run supabase/schema.sql inside Supabase SQL Editor',
  ];

  return (
    <Modal
      open={visible}
      onClose={onClose}
      title={isAr ? 'دليل إعداد Supabase (اختياري)' : 'Supabase Setup Guide'}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220]">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Database className="w-4 h-4 text-[#00C48C]" />
            <span>{isAr ? 'حالة خادم Supabase' : 'Server Supabase Status'}</span>
          </div>
          <StatusLabel
            tone={status?.configured ? 'success' : 'warning'}
            label={
              status?.configured
                ? isAr
                  ? 'مفعل'
                  : 'Configured'
                : isAr
                ? 'غير مضبوط'
                : 'Not Configured'
            }
          />
        </div>

        <ol className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7] list-decimal ps-5">
          {steps.map((step, i) => (
            <li key={i} className="leading-relaxed">
              {step}
            </li>
          ))}
        </ol>

        {status?.configured && status?.hasServiceKey && (
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{isAr ? 'مفاتيح Supabase مضبوطة على الخادم.' : 'Server Supabase keys detected.'}</span>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button variant="primary" onClick={onClose}>
            {isAr ? 'إغلاق' : 'Close'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
