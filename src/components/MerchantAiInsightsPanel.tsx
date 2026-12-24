import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ThumbsUp, XCircle } from 'lucide-react';
import type {
  AiFeedbackCategory,
  AiFeedbackRecord,
  AiUsageSummary,
  Language,
} from '../shared/types';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, InputField, SelectField, StatusLabel } from './ui/Primitives';

interface MerchantAiInsightsPanelProps {
  businessId: string;
  businessName: string;
  language: Language;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const CATEGORY_LABELS: Record<AiFeedbackCategory, { ar: string; en: string }> = {
  wrong_answer: { ar: 'جواب غير صحيح', en: 'Wrong answer' },
  wrong_price: { ar: 'سعر غير صحيح', en: 'Wrong price' },
  wrong_stock: { ar: 'مخزون غير صحيح', en: 'Wrong stock' },
  wrong_policy: { ar: 'سياسة غير صحيحة', en: 'Wrong policy' },
  wrong_delivery: { ar: 'توصيل غير صحيح', en: 'Wrong delivery' },
  tone: { ar: 'أسلوب غير مناسب', en: 'Wrong tone' },
  other: { ar: 'أخرى', en: 'Other' },
};

export const MerchantAiInsightsPanel: React.FC<MerchantAiInsightsPanelProps> = ({
  businessId,
  businessName,
  language,
  onToast,
}) => {
  const isAr = language === 'ar';
  const tx = (ar: string, en: string) => (isAr ? ar : en);

  const [usage, setUsage] = useState<AiUsageSummary | null>(null);
  const [feedback, setFeedback] = useState<AiFeedbackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [customerMessage, setCustomerMessage] = useState('');
  const [aiReply, setAiReply] = useState('');
  const [correctedReply, setCorrectedReply] = useState('');
  const [category, setCategory] = useState<AiFeedbackCategory>('wrong_answer');
  const [applyToKnowledge, setApplyToKnowledge] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const q = encodeURIComponent(businessId);
      const [usageRes, feedbackRes] = await Promise.all([
        fetch(`/api/ai/usage?businessId=${q}`, { headers }),
        fetch(`/api/ai/feedback?businessId=${q}`, { headers }),
      ]);
      if (usageRes.ok) {
        const data = (await usageRes.json().catch(() => ({}))) as { summary?: AiUsageSummary };
        if (data.summary) setUsage(data.summary);
      }
      if (feedbackRes.ok) {
        const data = (await feedbackRes.json().catch(() => ({}))) as {
          feedback?: AiFeedbackRecord[];
        };
        setFeedback(Array.isArray(data.feedback) ? data.feedback : []);
      }
    } catch {
      // Keep the panel usable even if the backend is unreachable.
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerMessage.trim() || !correctedReply.trim()) {
      onToast(tx('أدخل سؤال العميل والجواب الصحيح.', 'Enter the customer question and the correct answer.'), 'error');
      return;
    }
    setSaving(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId,
          customerMessage: customerMessage.trim(),
          aiReply: aiReply.trim(),
          correctedReply: correctedReply.trim(),
          category,
          applyToKnowledge,
          source: 'merchant_panel',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onToast(data.error || tx('تعذر حفظ التصحيح.', 'Could not save the correction.'), 'error');
        return;
      }
      setCustomerMessage('');
      setAiReply('');
      setCorrectedReply('');
      setCategory('wrong_answer');
      setApplyToKnowledge(true);
      await loadData();
      onToast(
        applyToKnowledge
          ? tx('تم حفظ التصحيح وتطبيقه على ردود الذكاء لهذا المتجر.', 'Correction saved and applied to this store AI answers.')
          : tx('تم حفظ التصحيح للمراجعة.', 'Correction saved for review.'),
        'success'
      );
    } catch {
      onToast(tx('تعذر الاتصال بالخادم.', 'Could not reach the server.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePatch = async (
    id: string,
    patch: { applyToKnowledge?: boolean; status?: 'open' | 'resolved' | 'dismissed' }
  ) => {
    setBusyId(id);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch(`/api/ai/feedback/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ businessId, ...patch }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onToast(data.error || tx('تعذر تحديث التصحيح.', 'Could not update the correction.'), 'error');
        return;
      }
      await loadData();
      onToast(
        patch.applyToKnowledge
          ? tx('تم تطبيق التصحيح على ردود الذكاء.', 'Correction applied to AI answers.')
          : tx('تم تحديث حالة التصحيح.', 'Correction status updated.'),
        'success'
      );
    } catch {
      onToast(tx('تعذر الاتصال بالخادم.', 'Could not reach the server.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <Card padding="lg" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {tx(`سجل استخدام الذكاء الاصطناعي — ${businessName}`, `AI Usage Log — ${businessName}`)}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tx(
                'عدادات حقيقية محفوظة على الخادم لهذا المتجر فقط: الطلبات، الأخطاء، الرموز، وزمن الاستجابة.',
                'Real server-side counters isolated to this store: requests, errors, tokens, and latency.'
              )}
            </p>
          </div>
          <Button size="sm" variant="outline" icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadData}>
            {tx('تحديث', 'Refresh')}
          </Button>
        </div>
        {loading && !usage ? (
          <div className="text-xs text-[#667085]">{tx('جاري التحميل...', 'Loading...')}</div>
        ) : !usage || usage.totalRequests === 0 ? (
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx('لا توجد طلبات ذكاء مسجلة بعد لهذا المتجر.', 'No AI requests recorded for this store yet.')}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[#667085]">{tx('إجمالي الطلبات', 'Total Requests')}</div>
                <div className="text-lg font-bold font-mono-num">{usage.totalRequests}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[#667085]">{tx('ناجحة / فاشلة', 'Success / Failed')}</div>
                <div className="text-lg font-bold font-mono-num">
                  {usage.successfulRequests} / {usage.failedRequests}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[#667085]">{tx('حد المعدل', 'Rate Limited')}</div>
                <div className="text-lg font-bold font-mono-num">{usage.rateLimitedRequests}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[#667085]">{tx('إجمالي الرموز', 'Total Tokens')}</div>
                <div className="text-lg font-bold font-mono-num">{usage.totalTokens}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[#667085]">{tx('متوسط الاستجابة', 'Avg Latency')}</div>
                <div className="text-lg font-bold font-mono-num">{usage.averageLatencyMs} ms</div>
              </div>
            </div>
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs max-h-56 overflow-y-auto">
              {usage.recent.slice(0, 12).map((r) => (
                <div key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono-num font-semibold">{r.providerId}</span>
                    <span className="text-[#667085]"> · {r.model} · {r.requestType}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {typeof r.totalTokens === 'number' && (
                      <span className="font-mono-num text-[#667085]">{r.totalTokens} tok</span>
                    )}
                    {typeof r.latencyMs === 'number' && (
                      <span className="font-mono-num text-[#667085]">{r.latencyMs} ms</span>
                    )}
                    <StatusLabel
                      label={r.success ? 'OK' : r.rateLimited ? 'RATE LIMITED' : 'FAILED'}
                      tone={r.success ? 'success' : r.rateLimited ? 'warning' : 'danger'}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card padding="lg" className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {tx('تصحيح ردود الذكاء الاصطناعي (معرفة خاصة بالمتجر)', 'AI Correction Feedback (Merchant-Specific Knowledge)')}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx(
              'سجّل الجواب الصحيح عندما يخطئ الموظف الذكي. التصحيحات المطبقة تُضاف إلى تعليمات هذا المتجر فقط ولا تؤثر على أي متجر آخر.',
              'Record the correct answer when the AI is wrong. Applied corrections are added to this store prompt only and never affect another store.'
            )}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1.5">{tx('سؤال العميل', 'Customer question')}</label>
              <textarea
                rows={2}
                value={customerMessage}
                onChange={(e) => setCustomerMessage(e.target.value)}
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-2.5 text-sm"
                placeholder={tx('مثال: هل التوصيل متوفر لولاية وهران؟', 'e.g. Do you deliver to Oran?')}
                required
              />
            </div>
            <div>
              <label className="block font-medium mb-1.5">{tx('رد الذكاء الخاطئ (اختياري)', 'Wrong AI answer (optional)')}</label>
              <textarea
                rows={2}
                value={aiReply}
                onChange={(e) => setAiReply(e.target.value)}
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-2.5 text-sm"
                placeholder={tx('الصق الرد الخاطئ هنا', 'Paste the wrong answer here')}
              />
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1.5">{tx('الجواب الصحيح المعتمد', 'Approved correct answer')}</label>
            <textarea
              rows={2}
              value={correctedReply}
              onChange={(e) => setCorrectedReply(e.target.value)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-2.5 text-sm"
              placeholder={tx('اكتب الإجابة الصحيحة التي يجب أن يستخدمها الموظف الذكي', 'Write the correct answer the AI must use')}
              required
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
            <SelectField
              label={tx('نوع الخطأ', 'Error type')}
              value={category}
              onChange={(e) => setCategory(e.target.value as AiFeedbackCategory)}
            >
              {(Object.keys(CATEGORY_LABELS) as AiFeedbackCategory[]).map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c][isAr ? 'ar' : 'en']}
                </option>
              ))}
            </SelectField>
            <label className="flex items-center gap-2 pb-2.5">
              <input
                type="checkbox"
                checked={applyToKnowledge}
                onChange={(e) => setApplyToKnowledge(e.target.checked)}
                className="accent-[#7C3AED]"
              />
              <span>{tx('تطبيق التصحيح فوراً على ردود الذكاء', 'Apply correction to AI answers immediately')}</span>
            </label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={saving} icon={<CheckCircle2 className="w-4 h-4" />}>
              {tx('حفظ التصحيح', 'Save correction')}
            </Button>
          </div>
        </form>

        <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-3">
          <h3 className="text-sm font-bold">
            {tx('سجل التصحيحات', 'Correction history')} ({feedback.length})
          </h3>
          {feedback.length === 0 ? (
            <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tx('لم تُسجل تصحيحات لهذا المتجر بعد.', 'No corrections recorded for this store yet.')}
            </div>
          ) : (
            feedback.map((f) => (
              <div
                key={f.id}
                className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLabel
                      label={f.status.toUpperCase()}
                      tone={f.status === 'resolved' ? 'success' : f.status === 'dismissed' ? 'neutral' : 'warning'}
                    />
                    <StatusLabel
                      label={f.appliedToKnowledge ? tx('مُطبّق على الذكاء', 'APPLIED TO AI') : tx('غير مُطبّق', 'NOT APPLIED')}
                      tone={f.appliedToKnowledge ? 'success' : 'neutral'}
                    />
                    <span className="text-[#667085]">{CATEGORY_LABELS[f.category][isAr ? 'ar' : 'en']}</span>
                  </div>
                  <span className="text-[10px] text-[#667085]">{new Date(f.createdAt).toLocaleString()}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div>
                    <div className="font-semibold text-[#667085]">{tx('السؤال', 'Question')}</div>
                    <div>{f.customerMessage}</div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#667085]">{tx('رد الذكاء', 'AI answer')}</div>
                    <div>{f.aiReply || '—'}</div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#16A36A]">{tx('الجواب الصحيح', 'Correct answer')}</div>
                    <div>{f.correctedReply}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {!f.appliedToKnowledge && (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busyId === f.id}
                      icon={<ThumbsUp className="w-3.5 h-3.5" />}
                      onClick={() => void handlePatch(f.id, { applyToKnowledge: true })}
                    >
                      {tx('تطبيق على الذكاء', 'Apply to AI')}
                    </Button>
                  )}
                  {f.status !== 'dismissed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyId === f.id}
                      icon={<XCircle className="w-3.5 h-3.5" />}
                      onClick={() => void handlePatch(f.id, { status: 'dismissed' })}
                    >
                      {tx('إلغاء التطبيق', 'Dismiss')}
                    </Button>
                  )}
                  {f.status === 'dismissed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyId === f.id}
                      onClick={() => void handlePatch(f.id, { status: 'open' })}
                    >
                      {tx('إعادة فتح', 'Reopen')}
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
};
