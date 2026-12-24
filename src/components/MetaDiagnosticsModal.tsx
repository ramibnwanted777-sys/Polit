import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import type { Language } from '../shared/types';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Modal, StatusLabel } from './ui/Primitives';

interface DiagnosticCheckItem {
  code: string;
  title?: string;
  label?: string;
  status: 'passed' | 'failed' | 'skipped' | string;
  category?: string;
  detail?: string;
  actionHint?: string;
}

interface MetaDiagnosticsModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  businessId?: string;
  language: Language;
}

export const MetaDiagnosticsModal: React.FC<MetaDiagnosticsModalProps> = ({
  isOpen,
  open,
  onClose,
  businessId,
  language,
}) => {
  const visible = Boolean(isOpen ?? open);
  const isAr = language === 'ar';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{
    overallStatus?: string;
    checks?: DiagnosticCheckItem[];
  } | null>(null);

  const runDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const url = businessId
        ? `/api/meta/diagnostics?businessId=${encodeURIComponent(businessId)}`
        : '/api/admin/meta/diagnostics';
      const res = await fetch(url, { headers });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        overallStatus?: string;
        checks?: DiagnosticCheckItem[];
        report?: { overallStatus?: string; checks?: DiagnosticCheckItem[] };
      };
      if (!res.ok || data.ok === false) {
        setError(data.error || 'Failed to run Meta diagnostics.');
        setReport(null);
        return;
      }
      setReport(data.report || data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Diagnostics request failed.');
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    if (visible) {
      void runDiagnostics();
    }
  }, [visible, runDiagnostics]);

  return (
    <Modal
      open={visible}
      onClose={onClose}
      title={isAr ? 'فحص تشخيص Meta Messenger (A–G)' : 'Meta Messenger Diagnostics (Checks A–G)'}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {isAr ? 'الحالة العامة:' : 'Overall Status:'}{' '}
            <strong className="text-[#172033] dark:text-[#F8FAFC]">
              {report?.overallStatus || (loading ? '...' : '—')}
            </strong>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={loading}
            onClick={runDiagnostics}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            {isAr ? 'إعادة الفحص' : 'Re-run Checks'}
          </Button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
            {error}
          </div>
        )}

        <div className="space-y-2 max-h-[55vh] overflow-y-auto">
          {(report?.checks || []).map((chk) => (
            <div
              key={chk.code}
              className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-start justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {chk.status === 'passed' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0 mt-0.5" />
                ) : chk.status === 'failed' ? (
                  <XCircle className="w-4 h-4 text-[#E5484D] shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                    [{chk.code}] {chk.title || chk.label || chk.category}
                  </div>
                  {chk.detail && (
                    <div className="text-[#667085] dark:text-[#A8B3C7] break-words">
                      {chk.detail}
                    </div>
                  )}
                  {chk.actionHint && (
                    <div className="text-[#7C3AED] font-medium">{chk.actionHint}</div>
                  )}
                </div>
              </div>
              <StatusLabel
                tone={
                  chk.status === 'passed'
                    ? 'success'
                    : chk.status === 'failed'
                    ? 'danger'
                    : 'warning'
                }
                label={chk.status}
              />
            </div>
          ))}
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="primary" onClick={onClose}>
            {isAr ? 'إغلاق' : 'Close'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
