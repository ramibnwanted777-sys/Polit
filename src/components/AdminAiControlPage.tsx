import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  HelpCircle,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AdminAiUsageSummary,
  AdminPlatformProvider,
  AiProviderCapability,
  AiProviderId,
  Language,
  NavSectionId,
} from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { detectProviderFromApiKey } from '../shared/aiRouter';
import { Button, Card, InputField, Modal, SelectField, StatusLabel } from './ui/Primitives';

interface AdminAiControlPageProps {
  language: Language;
  getIdToken: () => Promise<string | null>;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface StoreUsageRow {
  businessId: string;
  dailyUsed: number;
  dailyLimit: number;
}

type AssignmentProviderId = 'openrouter' | 'groq' | 'deepseek' | 'nvidia' | 'custom';

interface BusinessAiAssignmentRow {
  businessId: string;
  providerId: AssignmentProviderId;
  model: string;
  endpointUrl?: string;
  enabled: boolean;
  updatedAt: string;
  hasApiKey: boolean;
  maskedKey?: string;
}

const ASSIGNMENT_DEFAULT_MODELS: Record<AssignmentProviderId, string> = {
  openrouter: 'openrouter/free',
  groq: 'openai/gpt-oss-120b',
  deepseek: 'deepseek-chat',
  nvidia: 'meta/llama-3.3-70b-instruct',
  custom: '',
};

export const AdminAiControlPage: React.FC<AdminAiControlPageProps> = ({
  language,
  getIdToken,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [providers, setProviders] = useState<AdminPlatformProvider[]>([]);
  const [usageRows, setUsageRows] = useState<StoreUsageRow[]>([]);
  const [usageSummary, setUsageSummary] = useState<AdminAiUsageSummary | null>(null);
  const [lastCheck, setLastCheck] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Edit Provider Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [formProviderId, setFormProviderId] = useState<AiProviderId>('openrouter');
  const [formName, setFormName] = useState('Platform OpenRouter Free');
  const [formModel, setFormModel] = useState('openrouter/free');
  const [formApiKey, setFormApiKey] = useState('');
  const [formEndpoint, setFormEndpoint] = useState('');
  const [formCapabilities, setFormCapabilities] = useState<AiProviderCapability[]>(['chat']);
  const [saving, setSaving] = useState(false);

  // Quick add: API key only (provider detected from key prefix)
  const [quickKey, setQuickKey] = useState('');
  const [quickProvider, setQuickProvider] = useState<string>('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickResult, setQuickResult] = useState<{
    tone: 'green' | 'red' | 'warning';
    text: string;
  } | null>(null);

  // Per-account dedicated AI provider & key
  const [assignments, setAssignments] = useState<BusinessAiAssignmentRow[]>([]);
  const [assignBusinessId, setAssignBusinessId] = useState('');
  const [assignProvider, setAssignProvider] = useState<AssignmentProviderId>('openrouter');
  const [assignModel, setAssignModel] = useState('openrouter/free');
  const [assignEndpoint, setAssignEndpoint] = useState('');
  const [assignKey, setAssignKey] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdToken();
      const headers = new Headers(init?.headers || {});
      headers.set('Content-Type', 'application/json');
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(url, { ...init, headers });
    },
    [getIdToken]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setAccessError(null);
    try {
      const res = await authFetch('/api/admin/ai/providers');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setAccessError(data.error || 'Administrator privileges required.');
        setProviders([]);
        return;
      }
      setProviders(data.providers || []);
      setUsageRows(data.businessUsageSummary || []);
      setLastCheck(data.lastHealthCheckAt);
      const assignRes = await authFetch('/api/admin/ai/business-assignments').catch(() => null);
      if (assignRes?.ok) {
        const assignData = (await assignRes.json().catch(() => ({}))) as {
          assignments?: BusinessAiAssignmentRow[];
        };
        setAssignments(assignData.assignments || []);
      }
      if (data.usageSummary) {
        setUsageSummary(data.usageSummary);
      } else {
        const usageRes = await authFetch('/api/admin/ai/usage').catch(() => null);
        if (usageRes?.ok) {
          const usageData = (await usageRes.json().catch(() => ({}))) as {
            summary?: AdminAiUsageSummary;
          };
          if (usageData.summary) setUsageSummary(usageData.summary);
        }
      }
    } catch {
      setAccessError('Failed to contact platform admin API.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const quickDetection = detectProviderFromApiKey(quickKey);
  const quickNeedsChoice = quickKey.trim().length >= 8 && !quickDetection.providerId;
  const quickOptions = quickDetection.ambiguous
    ? quickDetection.candidates
    : (['groq', 'openrouter', 'gemini', 'nvidia', 'anthropic', 'deepseek'] as const);
  const providerNameAr = (id: string) =>
    id === 'groq'
      ? 'Groq'
      : id === 'openrouter'
      ? 'OpenRouter'
      : id === 'gemini'
      ? 'Google Gemini'
      : id === 'nvidia'
      ? 'NVIDIA'
      : id === 'anthropic'
      ? 'Anthropic'
      : id === 'deepseek'
      ? 'DeepSeek'
      : id;

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = quickKey.trim();
    if (key.length < 8) {
      setQuickResult({ tone: 'red', text: '❌ أدخل مفتاح API صالحاً أولاً.' });
      return;
    }
    const chosen = quickDetection.providerId || quickProvider;
    if (!chosen) {
      setQuickResult({
        tone: 'warning',
        text: quickDetection.ambiguous
          ? '⚠️ المفتاح يبدأ بـ sk- ولا يكفي لتحديد المزود. اختر المزود أولاً. لن يُرسل المفتاح إلى أي شركة قبل اختيارك.'
          : '⚠️ لم أتعرف على نوع المزود من شكل المفتاح. اختر المزود أولاً.',
      });
      return;
    }
    setQuickBusy(true);
    setQuickResult(null);
    try {
      const res = await authFetch('/api/admin/ai/providers/auto-add', {
        method: 'POST',
        body: JSON.stringify({ apiKey: key, providerId: chosen }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: 'green' | 'red' | 'needs_choice';
        messageAr?: string;
        error?: string;
      };
      if (data.ok && data.status === 'green') {
        setQuickResult({ tone: 'green', text: data.messageAr || '✅ تمت إضافة المزود بنجاح.' });
        setQuickKey('');
        setQuickProvider('');
        await loadData();
        onToast(data.messageAr || '✅ تمت إضافة المزود بنجاح.', 'success');
      } else if (data.status === 'needs_choice') {
        setQuickResult({ tone: 'warning', text: data.messageAr || '⚠️ اختر المزود أولاً.' });
      } else {
        setQuickResult({
          tone: 'red',
          text: data.messageAr || data.error || '❌ فشلت إضافة المزود. تحقق من المفتاح.',
        });
        onToast(data.messageAr || data.error || 'Failed to add provider.', 'error');
      }
    } catch {
      setQuickResult({ tone: 'red', text: '❌ تعذر الاتصال بالخادم. أعد المحاولة.' });
    } finally {
      setQuickBusy(false);
    }
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignBusinessId.trim()) {
      onToast(language === 'ar' ? 'أدخل معرّف الحساب/المتجر.' : 'Enter the account/business ID.', 'error');
      return;
    }
    setAssignSaving(true);
    try {
      const res = await authFetch('/api/admin/ai/business-assignments', {
        method: 'POST',
        body: JSON.stringify({
          businessId: assignBusinessId.trim(),
          providerId: assignProvider,
          model: assignModel.trim() || ASSIGNMENT_DEFAULT_MODELS[assignProvider],
          endpointUrl: assignProvider === 'custom' ? assignEndpoint.trim() : undefined,
          apiKey: assignKey.trim() || undefined,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to save account AI assignment.', 'error');
        return;
      }
      setAssignKey('');
      await loadData();
      onToast(
        language === 'ar'
          ? 'تم ربط مزود الذكاء والمفتاح الخاص بهذا الحساب.'
          : 'Dedicated AI provider and key saved for this account.',
        'success'
      );
    } finally {
      setAssignSaving(false);
    }
  };

  const handleDeleteAssignment = async (businessId: string) => {
    setAssignBusyId(businessId);
    try {
      const res = await authFetch(
        `/api/admin/ai/business-assignments/${encodeURIComponent(businessId)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to remove assignment.', 'error');
        return;
      }
      await loadData();
      onToast(
        language === 'ar' ? 'تم حذف إعداد الذكاء الخاص بالحساب.' : 'Account AI assignment removed.',
        'info'
      );
    } finally {
      setAssignBusyId(null);
    }
  };

  const handleOpenAdd = () => {
    setEditingId(undefined);
    setFormProviderId('openrouter');
    setFormName('Platform OpenRouter Free');
    setFormModel('openrouter/free');
    setFormApiKey('');
    setFormEndpoint('');
    setFormCapabilities(['chat']);
    setModalOpen(true);
  };

  const handleOpenEdit = (p: AdminPlatformProvider) => {
    setEditingId(p.id);
    setFormProviderId(p.providerId);
    setFormName(p.name);
    setFormModel(p.selectedModel);
    setFormApiKey('');
    setFormEndpoint(p.endpointUrl || '');
    setFormCapabilities(
      Array.isArray(p.capabilities) && p.capabilities.length > 0 ? p.capabilities : ['chat']
    );
    setModalOpen(true);
  };

  const toggleCapability = (cap: AiProviderCapability) => {
    if (cap === 'chat') return;
    setFormCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]
    );
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const existing = editingId ? providers.find((p) => p.id === editingId) : undefined;
      const res = await authFetch('/api/admin/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          id: editingId,
          providerId: formProviderId,
          name: formName.trim(),
          selectedModel: formModel.trim(),
          apiKey: formApiKey.trim() || undefined,
          endpointUrl: formEndpoint.trim() || undefined,
          capabilities: formCapabilities,
          enabled: existing ? existing.enabled : true,
          paused: existing ? existing.paused : false,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to save provider.', 'error');
        return;
      }
      setModalOpen(false);
      await loadData();
      onToast(
        language === 'ar'
          ? 'تم حفظ مزود المنصة وتشفير بيانات الاعتماد على الخادم.'
          : 'Platform provider saved with encrypted server credentials.',
        'success'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSelectModel = async (p: AdminPlatformProvider, nextModel: string) => {
    setBusyId(p.id);
    try {
      const res = await authFetch('/api/admin/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          id: p.id,
          providerId: p.providerId,
          name: p.name,
          selectedModel: nextModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Model rejected (must be free tier).', 'error');
        return;
      }
      await loadData();
      onToast(language === 'ar' ? 'تم تحديث النموذج.' : 'Model updated.', 'success');
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscover = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/admin/ai/providers/${encodeURIComponent(id)}/discover`, {
        method: 'POST',
      });
      const data = await res.json();
      await loadData();
      onToast(
        data.ok
          ? language === 'ar'
            ? 'تم اكتشاف النماذج المجانية المتوافقة.'
            : 'Discovered eligible free models.'
          : data.errorMessage || 'Model discovery failed.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/api/admin/ai/providers/${encodeURIComponent(id)}/test`, {
        method: 'POST',
      });
      const data = await res.json();
      await loadData();
      onToast(
        data.ok
          ? language === 'ar'
            ? 'نجح فحص صحة المزود الحي.'
            : 'Provider live health check passed.'
          : data.errorMessage || 'Health check failed.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (p: AdminPlatformProvider) => {
    setBusyId(p.id);
    try {
      const res = await authFetch('/api/admin/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          id: p.id,
          providerId: p.providerId,
          name: p.name,
          selectedModel: p.selectedModel,
          enabled: !p.enabled,
          paused: p.paused,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to update provider state.', 'error');
        return;
      }
      await loadData();
      onToast(
        !p.enabled
          ? language === 'ar'
            ? 'تم تفعيل المزود.'
            : 'Provider enabled.'
          : language === 'ar'
          ? 'تم تعطيل المزود.'
          : 'Provider disabled.',
        'info'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePause = async (p: AdminPlatformProvider) => {
    setBusyId(p.id);
    try {
      const res = await authFetch(`/api/admin/ai/providers/${encodeURIComponent(p.id)}/pause`, {
        method: 'POST',
        body: JSON.stringify({ paused: !p.paused }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to update provider pause state.', 'error');
        return;
      }
      await loadData();
      onToast(
        !p.paused
          ? language === 'ar'
            ? 'تم إيقاف المزود مؤقتاً.'
            : 'Provider paused.'
          : language === 'ar'
          ? 'تم استئناف المزود.'
          : 'Provider resumed.',
        'info'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMovePriority = async (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= providers.length) return;
    const reordered = [...providers];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(target, 0, moved);
    const orderedIds = reordered.map((p) => p.id);
    try {
      const res = await authFetch('/api/admin/ai/providers/priority', {
        method: 'POST',
        body: JSON.stringify({ orderedIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to update provider priority.', 'error');
        return;
      }
      await loadData();
      onToast(language === 'ar' ? 'تم تحديث أولوية المزودين.' : 'Provider priorities updated.', 'success');
    } catch {
      onToast('Network error updating provider priority.', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm(language === 'ar' ? 'هل تريد حذف هذا المزود؟' : 'Delete this provider?')) return;
    setBusyId(id);
    try {
      const res = await authFetch(`/api/admin/ai/providers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to delete provider.', 'error');
        return;
      }
      await loadData();
      onToast(language === 'ar' ? 'تم حذف المزود.' : 'Provider removed.', 'info');
    } finally {
      setBusyId(null);
    }
  };

  if (accessError) {
    return (
      <Card padding="lg" className="border-[#E5484D]/50 bg-[#FEF2F2] dark:bg-[#2A1215] space-y-3">
        <div className="flex items-center gap-2 text-[#E5484D] font-bold text-base">
          <ShieldAlert className="w-5 h-5" />
          <span>{language === 'ar' ? 'وصول مقيّد لمديري المنصة فقط' : 'Restricted Administrator Access'}</span>
        </div>
        <p className="text-xs text-[#172033] dark:text-[#F8FAFC]">{accessError}</p>
      </Card>
    );
  }

  const totalReq = usageSummary?.totalRequests ?? providers.reduce((s, p) => s + p.totalRequests, 0);
  const totalErr = usageSummary?.failedRequests ?? providers.reduce((s, p) => s + p.totalErrors, 0);
  const activeCount = providers.filter((p) => p.enabled && !p.paused && p.hasCredentials).length;
  const successRate =
    usageSummary && usageSummary.totalRequests > 0
      ? Math.round((usageSummary.successfulRequests / usageSummary.totalRequests) * 100)
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold text-[#7C3AED] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{language === 'ar' ? 'صلاحية مسؤول المنصة الموثق' : 'VERIFIED PLATFORM ADMIN ONLY'}</span>
          </div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.admin_ai_control}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'إدارة مفاتيح المنصة المشفرة، النماذج المجانية فقط، أولويات التبديل التلقائي، واستهلاك المتاجر'
              : 'Configure encrypted backend credentials, eligible free models, fallback priority, and store allowances'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" icon={<Plus className="w-4 h-4" />} onClick={handleOpenAdd}>
            {language === 'ar' ? 'إضافة مزود منصة' : 'Add Platform Provider'}
          </Button>
          <Button size="sm" variant="outline" icon={<RefreshCw className="w-4 h-4" />} onClick={loadData}>
            {language === 'ar' ? 'تحديث' : 'Refresh'}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('admin_ai_control')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'المزودون النشطون' : 'Active Providers'}
          </div>
          <div dir="ltr" className="font-mono-num text-xl font-bold mt-1">
            {activeCount} / {providers.length}
          </div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'طلبات 24 ساعة' : 'Requests (24h)'}
          </div>
          <div className="font-mono-num text-xl font-bold mt-1">
            {usageSummary?.requests24h ?? 0}
          </div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'إجمالي الطلبات' : 'Total Requests'}
          </div>
          <div className="font-mono-num text-xl font-bold mt-1">{totalReq}</div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'الرموز (24 ساعة)' : 'Tokens (24h)'}
          </div>
          <div className="font-mono-num text-xl font-bold mt-1">
            {usageSummary?.tokens24h ?? 0}
          </div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'الأخطاء / النجاح' : 'Errors / Success'}
          </div>
          <div className="font-mono-num text-xl font-bold mt-1 text-[#E5484D]">
            {totalErr}
            <span className="text-xs font-normal text-[#16A36A] ms-1.5">
              {successRate === null ? '—' : `${successRate}%`}
            </span>
          </div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'آخر فحص صحة' : 'Last Health Check'}
          </div>
          <div className="font-mono-num text-xs font-semibold mt-2">
            {lastCheck ? new Date(lastCheck).toLocaleTimeString() : '—'}
          </div>
        </Card>
      </div>

      {/* Quick Add Provider: API key only */}
      <Card padding="lg" className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'إضافة مزود سريعة بمفتاح API فقط' : 'Quick Add Provider with API Key Only'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
            {language === 'ar'
              ? 'ألصق المفتاح فقط. يتم التعرف على المزود من بادئة المفتاح: gsk_ = Groq، sk-or- = OpenRouter، AIza أو AQ. = Gemini، nvapi- = NVIDIA، sk-ant- = Anthropic. إذا كان المفتاح يبدأ بـ sk- فقط فسيُطلب منك اختيار المزود قبل إرساله لأي شركة. بعدها نجلب قائمة النماذج ونختبرها ونختار نموذجاً يعمل تلقائياً.'
              : 'Paste only the API key. The provider is detected from the prefix: gsk_ = Groq, sk-or- = OpenRouter, AIza or AQ. = Gemini, nvapi- = NVIDIA, sk-ant- = Anthropic. A generic sk- key asks you to choose before any request is sent. Then models are listed, tested, and the first working one is saved.'}
          </p>
        </div>
        <form onSubmit={handleQuickAdd} className="space-y-3 text-xs">
          <InputField
            label={language === 'ar' ? 'مفتاح API' : 'API Key'}
            type="password"
            value={quickKey}
            onChange={(e) => {
              setQuickKey(e.target.value);
              setQuickResult(null);
            }}
            placeholder="gsk_... / sk-or-... / sk-ant-... / sk-... / AIza... / AQ.... / nvapi-..."
          />
          {quickKey.trim().length >= 8 && (
            <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
              {quickDetection.providerId ? (
                <span className="text-[#067647] dark:text-[#6CE9A6]">
                  {language === 'ar'
                    ? `تم التعرف على المزود من المفتاح: ${providerNameAr(quickDetection.providerId)}`
                    : `Detected provider from key: ${quickDetection.providerId}`}
                </span>
              ) : quickDetection.ambiguous ? (
                <span className="text-[#B54708] dark:text-[#FDB022]">
                  {language === 'ar'
                    ? 'المفتاح يبدأ بـ sk- ولا يحدد الشركة وحده. اختر المزود:'
                    : 'Key starts with sk- and is ambiguous. Choose the provider:'}
                </span>
              ) : (
                <span className="text-[#B54708] dark:text-[#FDB022]">
                  {language === 'ar'
                    ? 'بادئة المفتاح غير معروفة. اختر المزود:'
                    : 'Unknown key prefix. Choose the provider:'}
                </span>
              )}
            </div>
          )}
          {quickNeedsChoice && (
            <SelectField
              label={language === 'ar' ? 'اختر المزود' : 'Choose Provider'}
              value={quickProvider}
              onChange={(e) => setQuickProvider(e.target.value)}
            >
              <option value="">{language === 'ar' ? '— اختر —' : '— Select —'}</option>
              {quickOptions.map((id) => (
                <option key={id} value={id}>
                  {providerNameAr(id)}
                </option>
              ))}
            </SelectField>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" loading={quickBusy}>
              {language === 'ar' ? 'إضافة وفحص تلقائي' : 'Add & Test Automatically'}
            </Button>
          </div>
          {quickResult && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-xs font-medium ${
                quickResult.tone === 'green'
                  ? 'border-[#16A36A] bg-[#ECFDF3] text-[#067647] dark:bg-[#16A36A]/10 dark:text-[#6CE9A6]'
                  : quickResult.tone === 'warning'
                  ? 'border-[#F79009] bg-[#FFFAEB] text-[#B54708] dark:bg-[#F79009]/10 dark:text-[#FDB022]'
                  : 'border-[#E5484D] bg-[#FEF3F2] text-[#B42318] dark:bg-[#E5484D]/10 dark:text-[#FDA29B]'
              }`}
            >
              {quickResult.text}
            </div>
          )}
        </form>
      </Card>

      {/* Providers List */}
      {loading ? (
        <Card padding="lg" className="text-center text-xs text-[#667085]">
          {t.common.loading}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {providers.map((p, idx) => (
            <Card key={p.id} padding="lg" className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded-md bg-[#F5F3FF] text-[#7C3AED] dark:bg-[#7C3AED]/20">
                      #{p.priority}
                    </span>
                    <Cpu className="w-4 h-4 text-[#7C3AED]" />
                    <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">{p.name}</h2>
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5 font-mono-num break-all">
                    {p.providerId} · {p.maskedKey || (p.hasCredentials ? 'Configured' : 'No Key')}
                    {p.endpointUrl ? ` · ${p.endpointUrl}` : ''}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                    {language === 'ar' ? 'القدرات: ' : 'Capabilities: '}
                    {(p.capabilities && p.capabilities.length > 0 ? p.capabilities : ['chat']).join(', ')}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusLabel
                    label={t.statuses[p.status] || p.status}
                    tone={
                      p.status === 'connected'
                        ? 'success'
                        : p.status === 'paused' || p.status === 'rate_limited'
                        ? 'warning'
                        : p.status === 'error'
                        ? 'danger'
                        : 'neutral'
                    }
                  />
                  <StatusLabel
                    label={
                      p.connectionVerified
                        ? language === 'ar'
                          ? 'اتصال مُتحقق'
                          : 'VERIFIED'
                        : p.hasCredentials
                        ? language === 'ar'
                          ? 'مهيأ · غير مُختبر'
                          : 'CONFIGURED · NOT TESTED'
                        : language === 'ar'
                        ? 'غير مهيأ'
                        : 'NOT CONFIGURED'
                    }
                    tone={p.connectionVerified ? 'success' : p.hasCredentials ? 'warning' : 'neutral'}
                  />
                  {!p.enabled && (
                    <StatusLabel
                      label={language === 'ar' ? 'معطّل' : 'DISABLED'}
                      tone="neutral"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#F8FAFC] dark:bg-[#0B1220] p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247]">
                <div>
                  <span className="text-[#667085]">{language === 'ar' ? 'الحصة:' : 'Quota:'}</span>
                  <div className="font-medium mt-0.5">{p.remainingQuota}</div>
                </div>
                <div>
                  <span className="text-[#667085]">{language === 'ar' ? 'حد المعدل:' : 'Rate Limit:'}</span>
                  <div className="font-medium mt-0.5">{p.rateLimitInfo}</div>
                </div>
                <div>
                  <span className="text-[#667085]">{language === 'ar' ? 'الطلبات / الأخطاء:' : 'Req / Err:'}</span>
                  <div dir="ltr" className="font-mono-num font-bold mt-0.5">
                    {p.totalRequests} / {p.totalErrors}
                  </div>
                </div>
                <div>
                  <span className="text-[#667085]">{language === 'ar' ? 'التجديد:' : 'Reset:'}</span>
                  <div className="font-medium mt-0.5">{p.resetTimeInfo}</div>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'النموذج المختار' : 'Selected Model'}
                </label>
                <select
                  value={p.selectedModel}
                  onChange={(e) => handleSelectModel(p, e.target.value)}
                  className="mt-1.5 w-full h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs font-mono-num"
                >
                  {p.availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              {p.lastError && (
                <div className="text-xs text-[#E5484D] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{p.lastError}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<KeyRound className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenEdit(p)}
                >
                  {language === 'ar' ? 'بيانات الاعتماد' : 'Credentials'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busyId === p.id}
                  icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  onClick={() => handleTest(p.id)}
                >
                  {t.common.testConnection}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busyId === p.id}
                  icon={<RefreshCw className="w-3.5 h-3.5" />}
                  onClick={() => handleDiscover(p.id)}
                >
                  {language === 'ar' ? 'اكتشاف' : 'Discover'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === p.id}
                  onClick={() => void handleToggleEnabled(p)}
                >
                  {p.enabled ? (language === 'ar' ? 'تعطيل' : 'Disable') : language === 'ar' ? 'تفعيل' : 'Enable'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={p.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  onClick={() => handleTogglePause(p)}
                >
                  {p.paused ? (language === 'ar' ? 'استئناف' : 'Resume') : language === 'ar' ? 'إيقاف مؤقت' : 'Pause'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={idx === 0}
                  onClick={() => handleMovePriority(idx, -1)}
                  aria-label="Move priority up"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={idx === providers.length - 1}
                  onClick={() => handleMovePriority(idx, 1)}
                  aria-label="Move priority down"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </Button>
                {providers.length > 1 && (
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => handleDelete(p.id)}
                  >
                    {t.common.delete}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Per-Account Dedicated AI Provider & Key */}
      <Card padding="lg" className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar'
              ? 'ذكاء خاص ومفتاح خاص لكل حساب'
              : 'Dedicated AI Provider & Key per Account'}
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
            {language === 'ar'
              ? 'حدد لكل متجر مزوده ونموذجه ومفتاح API الخاص به. يستعمله الموظف الذكي وردود ماسنجر التلقائية لهذا الحساب أولاً، وإن تعذر يعود تلقائياً إلى مزود المنصة. المفتاح يُشفّر على الخادم ولا يُعرض بعد الحفظ.'
              : 'Assign each store its own provider, model, and API key. The AI employee and Messenger auto-replies for that account use it first, then fall back to the platform provider. The key is encrypted on the server and never shown again.'}
          </p>
        </div>

        <form onSubmit={handleSaveAssignment} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs">
          <div className="md:col-span-2">
            <InputField
              label={language === 'ar' ? 'معرّف الحساب / المتجر (Business ID)' : 'Account / Store ID (Business ID)'}
              value={assignBusinessId}
              onChange={(e) => setAssignBusinessId(e.target.value)}
              placeholder="biz_..."
              required
            />
          </div>
          <SelectField
            label={language === 'ar' ? 'المزود' : 'Provider'}
            value={assignProvider}
            onChange={(e) => {
              const id = e.target.value as AssignmentProviderId;
              setAssignProvider(id);
              setAssignModel(ASSIGNMENT_DEFAULT_MODELS[id]);
            }}
          >
            <option value="openrouter">OpenRouter (:free only)</option>
            <option value="groq">Groq Free Tier</option>
            <option value="deepseek">DeepSeek</option>
            <option value="nvidia">NVIDIA</option>
            <option value="custom">Custom OpenAI-compatible</option>
          </SelectField>
          <InputField
            label={language === 'ar' ? 'النموذج' : 'Model'}
            value={assignModel}
            onChange={(e) => setAssignModel(e.target.value)}
            required
          />
          {assignProvider === 'custom' && (
            <InputField
              label={language === 'ar' ? 'عنوان Base URL' : 'Base URL'}
              value={assignEndpoint}
              onChange={(e) => setAssignEndpoint(e.target.value)}
              placeholder="https://api.example.com/v1"
              required
            />
          )}
          <InputField
            label={language === 'ar' ? 'مفتاح API الخاص بالحساب' : 'Account API Key'}
            type="password"
            value={assignKey}
            onChange={(e) => setAssignKey(e.target.value)}
            placeholder={language === 'ar' ? 'أدخل مفتاحاً جديداً' : 'Enter a new key'}
          />
          <div className="md:col-span-5 flex justify-end">
            <Button type="submit" variant="primary" loading={assignSaving}>
              {language === 'ar' ? 'حفظ ذكاء الحساب' : 'Save Account AI'}
            </Button>
          </div>
        </form>

        {assignments.length === 0 ? (
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'لا يوجد حساب له ذكاء خاص بعد. كل الحسابات تستعمل مزود المنصة المشترك.'
              : 'No account has a dedicated AI yet. All accounts use the shared platform provider.'}
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
            {assignments.map((a) => (
              <div key={a.businessId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono-num font-semibold">{a.businessId}</span>
                  <span className="text-[#667085] dark:text-[#A8B3C7]">
                    {' '}
                    · {a.providerId} · {a.model}
                    {a.endpointUrl ? ` · ${a.endpointUrl}` : ''}
                  </span>
                  {a.maskedKey && (
                    <span className="text-[#667085] dark:text-[#A8B3C7] font-mono-num"> · {a.maskedKey}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusLabel
                    label={a.hasApiKey ? (a.enabled ? 'ACTIVE' : 'PAUSED') : 'NO KEY'}
                    tone={a.hasApiKey ? (a.enabled ? 'success' : 'warning') : 'danger'}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={assignBusyId === a.businessId}
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => void handleDeleteAssignment(a.businessId)}
                  >
                    {t.common.delete}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Per-Store Usage Monitoring Table */}
      <Card padding="lg" className="space-y-3">
        <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
          {language === 'ar' ? 'مراقبة استهلاك المتاجر اليومي (منع استنزاف المنصة)' : 'Per-Store Daily Quota Usage'}
        </h2>
        {usageRows.length === 0 ? (
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'لا توجد حصص يومية مسجلة لهذا اليوم.' : 'No store daily quota usage recorded for today.'}
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
            {usageRows.map((row) => (
              <div key={row.businessId} className="py-2.5 flex items-center justify-between gap-2">
                <span className="font-mono-num font-semibold">{row.businessId}</span>
                <span dir="ltr" className="font-mono-num font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {row.dailyUsed} / {row.dailyLimit}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Detailed AI Usage Tracking */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'تتبع استخدام الذكاء الاصطناعي التفصيلي' : 'Detailed AI Usage Tracking'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'أحداث حقيقية لكل طلب: المزود، النموذج، النوع، الرموز، زمن الاستجابة، والخطأ. محفوظة على الخادم.'
                : 'Real per-request events: provider, model, request type, tokens, latency, and error. Stored on the server.'}
            </p>
          </div>
          {usageSummary && usageSummary.totalRequests > 0 && (
            <span className="text-xs font-mono-num text-[#667085]">
              {language === 'ar' ? 'متوسط الاستجابة:' : 'Avg latency:'} {usageSummary.averageLatencyMs} ms
            </span>
          )}
        </div>
        {usageSummary && usageSummary.byBusiness.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold text-[#667085]">
                {language === 'ar' ? 'حسب المتجر' : 'By Store'}
              </h3>
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
                {usageSummary.byBusiness.slice(0, 8).map((row) => (
                  <div key={row.businessId} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-mono-num font-semibold truncate">{row.businessId}</span>
                    <span dir="ltr" className="font-mono-num text-[#667085]">
                      {row.requests} req · {row.tokens} tok · {row.errors} err
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold text-[#667085]">
                {language === 'ar' ? 'حسب المزود' : 'By Provider'}
              </h3>
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
                {usageSummary.byProvider.slice(0, 8).map((row) => (
                  <div key={row.providerId} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-mono-num font-semibold">{row.providerId}</span>
                    <span dir="ltr" className="font-mono-num text-[#667085]">
                      {row.requests} req · {row.tokens} tok · {row.errors} err
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {usageSummary && usageSummary.recent.length > 0 ? (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs max-h-72 overflow-y-auto">
            {usageSummary.recent.slice(0, 20).map((r) => (
              <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono-num font-semibold">{r.businessId}</span>
                  <span className="text-[#667085]"> · {r.providerId} · {r.model} · {r.requestType}</span>
                </div>
                <div className="flex items-center gap-2">
                  {typeof r.latencyMs === 'number' && (
                    <span className="font-mono-num text-[#667085]">{r.latencyMs} ms</span>
                  )}
                  {typeof r.totalTokens === 'number' && (
                    <span className="font-mono-num text-[#667085]">{r.totalTokens} tok</span>
                  )}
                  <StatusLabel
                    label={r.success ? 'OK' : r.rateLimited ? 'RATE LIMITED' : 'FAILED'}
                    tone={r.success ? 'success' : r.rateLimited ? 'warning' : 'danger'}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'لم تُسجل أحداث استخدام تفصيلية بعد. ستظهر هنا عند أول طلب ذكاء من أي متجر.'
              : 'No detailed usage events yet. They appear after the first AI request from any store.'}
          </div>
        )}
      </Card>

      {/* Add / Edit Platform Provider Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? (language === 'ar' ? 'تحديث مزود المنصة' : 'Configure Platform Provider') : language === 'ar' ? 'إضافة مزود منصة' : 'Add Platform Provider'}
      >
        <form onSubmit={handleSaveProvider} className="space-y-4 text-xs">
          <SelectField
            label={language === 'ar' ? 'نوع المزود' : 'Provider'}
            value={formProviderId}
            disabled={Boolean(editingId)}
            onChange={(e) => {
              const id = e.target.value as AiProviderId;
              setFormProviderId(id);
              if (id === 'openrouter') setFormModel('openrouter/free');
              else if (id === 'gemini') setFormModel('gemini-2.5-flash');
              else if (id === 'groq') setFormModel('openai/gpt-oss-120b');
              else if (id === 'deepseek') setFormModel('deepseek-chat');
              else if (id === 'nvidia') {
                setFormModel('meta/llama-3.3-70b-instruct');
                setFormName('Platform NVIDIA');
                setFormEndpoint('');
              } else if (id === 'anthropic') {
                setFormModel('claude-sonnet-4-5');
                setFormName('Platform Anthropic');
                setFormEndpoint('');
              } else if (id === 'custom') {
                setFormModel('');
                setFormName('');
                setFormEndpoint('');
              } else setFormModel('llama3.2');
            }}
          >
            <option value="gemini">Google Gemini Free Tier</option>
            <option value="openrouter">OpenRouter (:free only)</option>
            <option value="groq">Groq Free Tier</option>
            <option value="deepseek">DeepSeek (operator key, disabled by default)</option>
            <option value="nvidia">NVIDIA (OpenAI-compatible API)</option>
            <option value="anthropic">Anthropic (Claude API)</option>
            <option value="custom">Custom OpenAI-compatible provider</option>
            <option value="ollama">Self-Hosted Ollama</option>
          </SelectField>
          <InputField
            label={language === 'ar' ? 'الاسم التعريفي' : 'Display Name'}
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            required
          />
          {(formProviderId === 'nvidia' || formProviderId === 'custom') && (
            <InputField
              label={
                formProviderId === 'nvidia'
                  ? language === 'ar'
                    ? 'عنوان Base URL (اختياري — الافتراضي NVIDIA)'
                    : 'Base URL (optional — defaults to NVIDIA)'
                  : language === 'ar'
                  ? 'عنوان Base URL (مطلوب)'
                  : 'Base URL (required)'
              }
              value={formEndpoint}
              onChange={(e) => setFormEndpoint(e.target.value)}
              placeholder="https://integrate.api.nvidia.com/v1"
              required={formProviderId === 'custom'}
            />
          )}
          <InputField
            label={
              formProviderId === 'nvidia' || formProviderId === 'custom'
                ? language === 'ar'
                  ? 'معرّف النموذج'
                  : 'Model ID'
                : language === 'ar'
                ? 'معرّف النموذج المسموح'
                : 'Allowed Model ID (free-tier list; DeepSeek models are opt-in)'
            }
            value={formModel}
            onChange={(e) => setFormModel(e.target.value)}
            required
          />
          {formProviderId !== 'ollama' && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'القدرات المدعومة' : 'Supported Capabilities'}
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                {(['chat', 'vision', 'transcription'] as AiProviderCapability[]).map((cap) => (
                  <label key={cap} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cap === 'chat' || formCapabilities.includes(cap)}
                      disabled={cap === 'chat'}
                      onChange={() => toggleCapability(cap)}
                    />
                    <span>{cap}</span>
                  </label>
                ))}
              </div>
              <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'المحادثة مدعومة دائماً لمزودي OpenAI-compatible. الصور والصوت تحتاج محولاً مخصصاً.'
                  : 'Chat is always supported for OpenAI-compatible providers. Vision and transcription need a dedicated adapter.'}
              </div>
            </div>
          )}
          {formProviderId === 'ollama' ? (
            <InputField
              label="Ollama Endpoint URL"
              value={formEndpoint}
              onChange={(e) => setFormEndpoint(e.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
          ) : (
            <InputField
              label={
                editingId
                  ? language === 'ar'
                    ? 'مفتاح API جديد (اتركه فارغاً للإبقاء على الحالي)'
                    : 'New API Key (leave blank to keep current encrypted key)'
                  : language === 'ar'
                  ? 'مفتاح API (يُشفّر AES-256-GCM على الخادم)'
                  : 'Provider API Key (encrypted AES-256-GCM on backend)'
              }
              type="password"
              value={formApiKey}
              onChange={(e) => setFormApiKey(e.target.value)}
              placeholder="nvapi-... / sk-... / sk-ant-... / AIza... / AQ.... / gsk_..."
            />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
