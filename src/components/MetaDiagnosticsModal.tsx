import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Info,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type { Language } from '../shared/types';
import type { MetaDiagnosticsReport, DiagnosticCheckResult } from '../server/metaDiagnostics';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Modal, StatusLabel } from './ui/Primitives';

interface MetaDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  businessId?: string;
  language: Language;
}

export const MetaDiagnosticsModal: React.FC<MetaDiagnosticsModalProps> = ({
  isOpen,
  onClose,
  businessId,
  language,
}) => {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<MetaDiagnosticsReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchDiagnostics = async () => {
    setLoading(true);
    setError(null);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const q = businessId ? `?businessId=${encodeURIComponent(businessId)}` : '';
      const res = await fetch(`/api/meta/diagnostics${q}`, { headers: authHeaders });
      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as MetaDiagnosticsReport;
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run diagnostics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void fetchDiagnostics();
    }
  }, [isOpen, businessId]);

  const getCheckTone = (status: DiagnosticCheckResult['status']): 'success' | 'danger' | 'warning' | 'neutral' => {
    switch (status) {
      case 'passed':
        return 'success';
      case 'failed':
        return 'danger';
      case 'warning':
        return 'warning';
      default:
        return 'neutral';
    }
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={
        language === 'ar'
          ? 'الفحص التشخيصي المتقدم لـ Meta Graph API (A-G)'
          : language === 'fr'
          ? 'Diagnostic Approfondi Meta Graph API (A-G)'
          : 'Meta Graph API Multi-Check Diagnostics (A-G)'
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5 text-xs">
        {/* Top Header Summary */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'الحالة العامة للاتصال:' : 'Overall Connection Status:'}
              </span>
              {report && (
                <StatusLabel
                  label={report.overallStatus}
                  tone={
                    report.overallStatus === 'Connected'
                      ? 'success'
                      : report.overallStatus === 'Degraded'
                      ? 'warning'
                      : 'danger'
                  }
                />
              )}
            </div>
            {report && (
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-1">
                {language === 'ar' ? 'إصدار Graph API:' : 'Graph API Version:'} {report.graphApiVersion} •{' '}
                {language === 'ar' ? 'وقت الفحص:' : 'Audited at:'} {new Date(report.timestamp).toLocaleTimeString()}
              </p>
            )}
          </div>

          <Button
            size="sm"
            variant="outline"
            loading={loading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void fetchDiagnostics()}
          >
            {language === 'ar' ? 'إعادة الفحص' : 'Re-run Diagnostics'}
          </Button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 7 Checks List */}
        <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
          {report?.checks.map((c) => (
            <div
              key={c.code}
              className={`p-3.5 rounded-xl border transition-all ${
                c.status === 'passed'
                  ? 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20'
                  : c.status === 'failed'
                  ? 'border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20'
                  : c.status === 'warning'
                  ? 'border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/20'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 ${
                      c.status === 'passed'
                        ? 'bg-emerald-500 text-white'
                        : c.status === 'failed'
                        ? 'bg-red-500 text-white'
                        : c.status === 'warning'
                        ? 'bg-amber-500 text-white'
                        : 'bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {c.code}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-[#172033] dark:text-[#F8FAFC]">
                        {c.name}
                      </span>
                      <StatusLabel label={c.status.toUpperCase()} tone={getCheckTone(c.status)} />
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-[#667085] dark:text-[#A8B3C7]">
                        {c.category}
                      </span>
                      {c.metaErrorCode && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-600 dark:text-red-300">
                          Code {c.metaErrorCode}
                          {c.metaSubcode ? `:${c.metaSubcode}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#172033] dark:text-[#F8FAFC] mt-1 leading-relaxed">
                      {c.message}
                    </p>
                  </div>
                </div>
              </div>

              {c.recommendedFix && (
                <div className="mt-2.5 p-2.5 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-start gap-2 text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                  <Wrench className="w-3.5 h-3.5 text-[#FF7A36] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-[#FF7A36]">
                      {language === 'ar' ? 'الإجراء المقترح:' : 'Recommended Fix:'}{' '}
                    </span>
                    <span>{c.recommendedFix}</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
          <a
            href="https://developers.facebook.com/apps"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-[#1877F2] hover:underline font-semibold"
          >
            <span>developers.facebook.com/apps</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          <Button variant="primary" onClick={onClose}>
            {language === 'ar' ? 'إغلاق' : 'Close'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
