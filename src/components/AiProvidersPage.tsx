import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { AiProviderId, AiProviderState, Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import {
  getFirebaseAuthHeaders,
  saveAiProviderStateToFirestore,
} from '../services/firebaseClient';
import { Button, Card, InputField, Modal, StatusLabel } from './ui/Primitives';
import { MerchantAiInsightsPanel } from './MerchantAiInsightsPanel';

interface AiProvidersPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const AiProvidersPage: React.FC<AiProvidersPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [keyModalProvider, setKeyModalProvider] = useState<AiProviderState | null>(null);
  const [rawApiKey, setRawApiKey] = useState('');
  const [showRawKey, setShowRawKey] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434');
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [docsProvider, setDocsProvider] = useState<AiProviderState | null>(null);

  const allExhausted = workspace.aiProviders.every(
    (p) => !p.enabled || p.status === 'quota_exhausted' || p.status === 'rate_limited'
  );

  const updateProvider = (
    providerId: AiProviderId,
    updater: (p: AiProviderState) => AiProviderState,
    persist = true
  ) => {
    const current = workspace.aiProviders.find((p) => p.providerId === providerId);
    if (!current) return;
    const updated = updater(current);
    onUpdateWorkspace((prev) => ({
      ...prev,
      aiProviders: prev.aiProviders.map((p) =>
        p.providerId === providerId ? updated : p
      ),
    }));
    if (persist) {
      void saveAiProviderStateToFirestore(workspace.business.id, updated).catch(() => {});
    }
  };

  useEffect(() => {
    let cancelled = false;
    const loadProviderStatuses = async () => {
      try {
        const headers = await getFirebaseAuthHeaders();
        const res = await fetch(
          `/api/ai/providers/status/${encodeURIComponent(workspace.business.id)}`,
          { headers }
        );
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as Record<
          string,
          { hasKey?: boolean; maskedKey?: string; managedByServer?: boolean }
        >;
        if (cancelled) return;
        onUpdateWorkspace((prev) => ({
          ...prev,
          aiProviders: prev.aiProviders.map((p) => {
            if (p.providerId === 'ollama') return p;
            const serverState = data[p.providerId];
            if (!serverState) return p;
            const hasKey = Boolean(serverState.hasKey);
            return {
              ...p,
              hasApiKey: hasKey,
              maskedKey: serverState.maskedKey || p.maskedKey,
              status: hasKey
                ? p.status === 'error'
                  ? 'error'
                  : 'connected'
                : 'not_configured',
            };
          }),
        }));
      } catch {
        // Keep local defaults when server status is unavailable.
      }
    };
    void loadProviderStatuses();
    return () => {
      cancelled = true;
    };
  }, [workspace.business.id, onUpdateWorkspace]);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyModalProvider) return;
    if (keyModalProvider.providerId === 'ollama') {
      updateProvider('ollama', (p) => ({
        ...p,
        endpointUrl: ollamaUrl.trim(),
        hasApiKey: true,
        status: 'connected',
        updatedAt: new Date().toISOString(),
      }));
      setKeyModalProvider(null);
      onToast(
        language === 'ar'
          ? 'تم حفظ عنوان Ollama المحلي. تأكد من تشغيل Ollama على جهازك.'
          : 'Saved local Ollama endpoint URL.',
        'info'
      );
      return;
    }

    if (rawApiKey.trim().length < 8) {
      onToast(
        language === 'ar' ? 'يرجى إدخال مفتاح API صالح.' : 'Please enter a valid API key.',
        'error'
      );
      return;
    }

    setBusyProvider(keyModalProvider.providerId);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/providers/key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId: workspace.business.id,
          providerId: keyModalProvider.providerId,
          apiKey: rawApiKey.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || 'Failed to save API key.', 'error');
        return;
      }
      updateProvider(keyModalProvider.providerId, (p) => ({
        ...p,
        hasApiKey: true,
        maskedKey: data.maskedKey,
        status: 'connected',
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      }));
      setRawApiKey('');
      setKeyModalProvider(null);
      onToast(
        language === 'ar'
          ? 'تم تشفير المفتاح وحفظه على الخادم بأمان.'
          : 'API key encrypted and saved on the server.',
        'success'
      );
    } catch {
      onToast('Network error saving key.', 'error');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleRemoveKey = async (providerId: AiProviderId) => {
    setBusyProvider(providerId);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/providers/key', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ businessId: workspace.business.id, providerId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        onToast(data.error || 'Failed to remove API key.', 'error');
        return;
      }
      updateProvider(providerId, (p) => ({
        ...p,
        hasApiKey: false,
        maskedKey: undefined,
        status: 'not_configured',
        updatedAt: new Date().toISOString(),
      }));
      onToast(
        language === 'ar' ? 'تمت إزالة المفتاح بنجاح.' : 'Provider key removed.',
        'info'
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const handleRefreshModels = async (provider: AiProviderState) => {
    setBusyProvider(provider.providerId);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId: workspace.business.id,
          providerId: provider.providerId,
          ollamaEndpoint: provider.endpointUrl,
        }),
      });
      const data = await res.json();
      updateProvider(provider.providerId, (p) => ({
        ...p,
        availableModels: data.models?.length ? data.models : p.availableModels,
        selectedModel:
          data.models?.length && !data.models.some((m: { id: string }) => m.id === p.selectedModel)
            ? data.models[0].id
            : p.selectedModel,
        remainingQuota: data.remainingQuota || p.remainingQuota,
        rateLimitInfo: data.rateLimitInfo || p.rateLimitInfo,
        resetTimeInfo: data.resetTimeInfo || p.resetTimeInfo,
        lastError: data.ok ? undefined : data.errorMessage,
        status: data.ok ? 'connected' : p.hasApiKey ? 'error' : 'not_configured',
        updatedAt: new Date().toISOString(),
      }));
      onToast(
        data.ok
          ? language === 'ar'
            ? `تم تحديث ${data.models?.length || 0} نموذج مجاني.`
            : `Refreshed ${data.models?.length || 0} free models.`
          : data.errorMessage || 'Failed to refresh models.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const handleTestConnection = async (provider: AiProviderState) => {
    setBusyProvider(provider.providerId);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId: workspace.business.id,
          providerId: provider.providerId,
          model: provider.selectedModel,
          ollamaEndpoint: provider.endpointUrl,
        }),
      });
      const data = await res.json();
      const nextStatus = data.ok
        ? 'connected'
        : data.errorClass === 'RATE_LIMIT_OR_QUOTA'
        ? 'rate_limited'
        : 'error';
      updateProvider(provider.providerId, (p) => ({
        ...p,
        status: nextStatus,
        hasApiKey: data.ok ? true : p.hasApiKey,
        remainingQuota: data.remainingQuota || p.remainingQuota,
        rateLimitInfo: data.rateLimitInfo || p.rateLimitInfo,
        resetTimeInfo: data.resetTimeInfo || p.resetTimeInfo,
        lastSuccessfulRequest: data.ok ? new Date().toISOString() : p.lastSuccessfulRequest,
        lastError: data.ok ? undefined : data.errorMessage,
        dailyRequests: p.dailyRequests + 1,
        monthlyRequests: p.monthlyRequests + 1,
        updatedAt: new Date().toISOString(),
      }));
      onToast(
        data.ok
          ? language === 'ar'
            ? `نجح الاتصال بمزود ${provider.name}`
            : `${provider.name} connection verified.`
          : data.errorMessage || 'Connection failed.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusyProvider(null);
    }
  };

  const setPriority = (providerId: AiProviderId, role: 'primary' | 'backup' | 'disabled') => {
    const nextProviders = workspace.aiProviders.map((p) => {
      if (p.providerId === providerId) {
        return { ...p, priorityRole: role, enabled: role !== 'disabled' };
      }
      if (role === 'primary' && p.priorityRole === 'primary') {
        return { ...p, priorityRole: 'backup' as const };
      }
      return p;
    });
    onUpdateWorkspace((prev) => ({ ...prev, aiProviders: nextProviders }));
    for (const p of nextProviders) {
      const before = workspace.aiProviders.find((x) => x.providerId === p.providerId);
      if (before && (before.priorityRole !== p.priorityRole || before.enabled !== p.enabled)) {
        void saveAiProviderStateToFirestore(workspace.business.id, p).catch(() => {});
      }
    }
  };

  const totalToday = workspace.aiUsageRecords.length;
  const primaryProvider = workspace.aiProviders.find((p) => p.priorityRole === 'primary');
  const backupProvider = workspace.aiProviders.find((p) => p.priorityRole === 'backup');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.ai_providers}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'محرك ذكاء اصطناعي يعطي الأولوية للنماذج المجانية بالكامل — لا انتقال صامت للنماذج المدفوعة أبداً'
              : 'Free-first AI provider routing with strict zero-paid-fallback guarantee and BYOK encryption'}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          icon={<HelpCircle className="w-4 h-4" />}
          onClick={() => onStartTour('ai_providers')}
        >
          {t.common.showMeHow}
        </Button>
      </div>

      {/* Exhausted Quota Banner */}
      {allExhausted && (
        <Card className="border-[#E5484D]/50 bg-[#FEF2F2] dark:bg-[#E5484D]/10" padding="md">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#E5484D] shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-bold text-[#E5484D]">
                {language === 'ar'
                  ? 'حصة الذكاء المجاني مستنفدة مؤقتاً (Free AI quota exhausted)'
                  : 'Free AI quota exhausted across enabled providers'}
              </div>
              <p className="text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'تم إيقاف الردود التلقائية مؤقتاً مع حفظ جميع الرسائل الواردة. يمكنك الرد يدوياً في صندوق الرسائل أو فحص مزود مجاني آخر.'
                  : 'Automatic AI replies are paused while preserving incoming messages. Manual human replies remain available.'}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Usage Monitoring Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'المزود الأساسي الحالي' : 'Current Primary Provider'}
          </div>
          <div className="text-sm font-bold mt-1">{primaryProvider?.name || '—'}</div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'المزود الاحتياطي' : 'Current Backup Provider'}
          </div>
          <div className="text-sm font-bold mt-1">{backupProvider?.name || '—'}</div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'الطلبات المسجلة (مراقبة داخلية)' : 'Recorded Requests (Internal Monitor)'}
          </div>
          <div className="font-mono-num text-xl font-bold mt-1">{totalToday}</div>
        </Card>
      </div>

      {/* Provider Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {workspace.aiProviders.map((provider) => {
          const isGemini = provider.providerId === 'gemini';
          const isOllama = provider.providerId === 'ollama';
          return (
            <Card key={provider.providerId} padding="lg" className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#16A36A]">
                    {provider.providerId === 'deepseek'
                      ? language === 'ar'
                        ? 'مزود مدفوع بمفتاحك الخاص (معطّل افتراضياً)'
                        : 'Bring Your Own Key (paid provider, disabled by default)'
                      : provider.classification === 'local_free'
                      ? language === 'ar'
                        ? 'مجاني محلياً (Local)'
                        : 'Free Local Self-Hosted'
                      : language === 'ar'
                      ? 'مجاني — بدون فواتير مفاجئة'
                      : 'Free Tier / Free Models Only'}
                  </div>
                  <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC] mt-0.5">
                    {provider.name}
                  </h2>
                </div>
                <StatusLabel
                  label={t.statuses[provider.status] || provider.status}
                  tone={
                    provider.status === 'connected'
                      ? 'success'
                      : provider.status === 'rate_limited' || provider.status === 'quota_exhausted'
                      ? 'warning'
                      : provider.status === 'error'
                      ? 'danger'
                      : 'neutral'
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#F8FAFC] dark:bg-[#0B1220] p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247]">
                <div>
                  <span className="text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar' ? 'حالة المفتاح:' : 'API Key:'}
                  </span>
                  <div className="font-mono-num font-semibold mt-0.5">
                    {isGemini
                      ? language === 'ar'
                        ? 'مُدار عبر بيئة الخادم'
                        : 'Managed on Server'
                      : isOllama
                      ? provider.endpointUrl || 'http://127.0.0.1:11434'
                      : provider.hasApiKey
                      ? provider.maskedKey || '••••••••'
                      : language === 'ar'
                      ? 'غير مضاف'
                      : 'Not configured'}
                  </div>
                </div>
                <div>
                  <span className="text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar' ? 'الحصة المتبقية:' : 'Remaining Quota:'}
                  </span>
                  <div className="font-medium mt-0.5">{provider.remainingQuota}</div>
                </div>
                <div>
                  <span className="text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar' ? 'حد المعدل:' : 'Rate Limit:'}
                  </span>
                  <div className="font-medium mt-0.5">{provider.rateLimitInfo}</div>
                </div>
                <div>
                  <span className="text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar' ? 'وقت التجديد:' : 'Reset Time:'}
                  </span>
                  <div className="font-medium mt-0.5">{provider.resetTimeInfo}</div>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                  {provider.providerId === 'deepseek'
                    ? language === 'ar'
                      ? 'نموذج DeepSeek المختار'
                      : 'Selected DeepSeek Model'
                    : language === 'ar'
                    ? 'النموذج المجاني المختار'
                    : 'Selected Free Model'}
                </label>
                <select
                  value={provider.selectedModel}
                  onChange={(e) => {
                    const nextModel = e.target.value;
                    updateProvider(provider.providerId, (p) => ({
                      ...p,
                      selectedModel: nextModel,
                    }));
                  }}
                  className="mt-1.5 w-full h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs font-mono-num"
                >
                  {provider.availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              {provider.lastError && (
                <div className="text-xs text-[#E5484D] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{provider.lastError}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                {!isGemini && (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<KeyRound className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setRawApiKey('');
                      setShowRawKey(false);
                      setKeyModalProvider(provider);
                    }}
                  >
                    {isOllama
                      ? language === 'ar'
                        ? 'عنوان Ollama'
                        : 'Configure Endpoint'
                      : language === 'ar'
                      ? 'إضافة مفتاح API'
                      : 'Add API Key'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busyProvider === provider.providerId}
                  icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  onClick={() => handleTestConnection(provider)}
                >
                  {t.common.testConnection}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busyProvider === provider.providerId}
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  onClick={() => handleRefreshModels(provider)}
                >
                  {t.common.refreshModels}
                </Button>
                <Button
                  size="sm"
                  variant={provider.priorityRole === 'primary' ? 'primary' : 'outline'}
                  onClick={() => setPriority(provider.providerId, 'primary')}
                >
                  {language === 'ar' ? 'تعيين كأساسي' : 'Set Primary'}
                </Button>
                <Button
                  size="sm"
                  variant={provider.priorityRole === 'backup' ? 'secondary' : 'outline'}
                  onClick={() => setPriority(provider.providerId, 'backup')}
                >
                  {language === 'ar' ? 'احتياطي' : 'Set Backup'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setPriority(
                      provider.providerId,
                      provider.priorityRole === 'disabled' ? 'backup' : 'disabled'
                    )
                  }
                >
                  {provider.priorityRole === 'disabled'
                    ? language === 'ar'
                      ? 'تفعيل'
                      : 'Enable'
                    : language === 'ar'
                    ? 'تعطيل'
                    : 'Disable'}
                </Button>
                {!isGemini && !isOllama && provider.hasApiKey && (
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => handleRemoveKey(provider.providerId)}
                  >
                    {language === 'ar' ? 'حذف المفتاح' : 'Remove Key'}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setDocsProvider(provider)}>
                  {language === 'ar' ? 'التوثيق' : 'Docs'}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Add Key Modal */}
      <Modal
        open={Boolean(keyModalProvider)}
        onClose={() => setKeyModalProvider(null)}
        title={keyModalProvider?.name || ''}
      >
        {keyModalProvider && (
          <form onSubmit={handleSaveKey} className="space-y-4">
            <div className="p-3 rounded-xl bg-[#F5F3FF] dark:bg-[#7C3AED]/15 text-xs text-[#172033] dark:text-[#F8FAFC] border border-[#7C3AED]/30">
              {keyModalProvider.providerId === 'ollama'
                ? language === 'ar'
                  ? 'ملاحظة: يجب تشغيل Ollama محلياً على جهازك. الخوادم السحابية لا تستطيع الوصول تلقائياً لجهازك الشخصي.'
                  : 'Ollama runs locally on your machine; cloud servers cannot reach localhost automatically.'
                : language === 'ar'
                ? 'تحذير أمني: يتم تشفير مفتاحك (AES-256-GCM) على الخادم وعزله لحساب متجرك فقط، ولن يظهر مجدداً في الواجهة.'
                : 'Security notice: Your key is encrypted at rest on the server, isolated to your business, and never returned to the browser.'}
            </div>

            {keyModalProvider.providerId === 'ollama' ? (
              <InputField
                label="Ollama Endpoint URL"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434"
              />
            ) : (
              <div className="relative">
                <InputField
                  label={language === 'ar' ? 'مفتاح API السري' : 'API Key'}
                  type={showRawKey ? 'text' : 'password'}
                  value={rawApiKey}
                  onChange={(e) => setRawApiKey(e.target.value)}
                  placeholder="sk-..."
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowRawKey(!showRawKey)}
                  aria-label="Toggle key visibility"
                  className="absolute top-8 ltr:right-3 rtl:left-3 text-[#667085] cursor-pointer"
                >
                  {showRawKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setKeyModalProvider(null)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="primary" loading={Boolean(busyProvider)}>
                {t.common.save}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Docs Modal */}
      <Modal
        open={Boolean(docsProvider)}
        onClose={() => setDocsProvider(null)}
        title={docsProvider?.name || ''}
      >
        {docsProvider && (
          <div className="space-y-3 text-sm text-[#667085] dark:text-[#A8B3C7]">
            <p className="text-[#172033] dark:text-[#F8FAFC] font-medium">
              {docsProvider.providerId === 'openrouter' &&
                'OpenRouter Free Models filter strictly to models ending in ":free" or the official "openrouter/free" router.'}
              {docsProvider.providerId === 'gemini' &&
                'Google Gemini Free Tier runs server-side with gemini-4-hydrogen and gemini-3.5-flash-lite respecting free-tier quotas.'}
              {docsProvider.providerId === 'groq' &&
                'Groq checks account model availability dynamically and enforces provider rate-limit headers.'}
              {docsProvider.providerId === 'deepseek' &&
                'DeepSeek uses your own API key with deepseek-chat or deepseek-reasoner. It is a paid provider and stays disabled unless you enable it and pass a connection test.'}
              {docsProvider.providerId === 'ollama' &&
                'Ollama provides 100% local inference on your own hardware via http://127.0.0.1:11434.'}
            </p>
            <p className="text-xs">
              OrderPilot AI never upgrades plans or purchases credits automatically, and pauses AI auto-replies when all free quotas are exhausted.
            </p>
          </div>
        )}
      </Modal>

      <MerchantAiInsightsPanel
        businessId={workspace.business.id}
        businessName={workspace.business.name}
        language={language}
        onToast={onToast}
      />
    </div>
  );
};
