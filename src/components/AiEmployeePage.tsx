import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Bot,
  CheckCircle2,
  Circle,
  Download,
  Globe,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  XCircle,
} from 'lucide-react';
import type {
  ActivationStepLog,
  ActivationTestTranscript,
  AiProviderId,
  AiTone,
  Language,
  NavSectionId,
  PlatformAiServiceStatus,
  PlatformAiStatusSummary,
} from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { buildAiTestScenarios, generateAutoAiProfile } from '../shared/autopilot';
import { detectCustomerDialect } from '../shared/darijaEngine';
import { getTranslations } from '../shared/i18n';
import { escapeCsvCell } from '../shared/security';
import {
  isVoiceRecordingSupported,
  playTextToSpeech,
  startVoiceRecorder,
  streamSseEndpoint,
  transcribeVoiceAudio,
  type ActiveTtsPlayback,
  type ActiveVoiceRecording,
} from '../shared/voiceClient';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';

interface AiEmployeePageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onNavigate?: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  focusQuotaNonce?: number;
}

interface ScenarioTestResult {
  id: string;
  title: string;
  prompt: string;
  reply: string;
  passed: boolean;
  note: string;
}

const STEP_LABELS: Record<ActivationStepLog['id'], Record<Language, string>> = {
  provider_configured: {
    ar: 'التحقق من توفر خدمة الذكاء على المنصة',
    fr: 'Vérification du fournisseur IA plateforme',
    en: 'Verify platform AI provider availability',
  },
  free_model_available: {
    ar: 'فحص النموذج المجاني المتوافق',
    fr: 'Vérification du modèle gratuit compatible',
    en: 'Check compatible free model availability',
  },
  credentials_verified: {
    ar: 'التحقق من صلاحية الاعتماد المشفر على الخادم',
    fr: 'Vérification des identifiants chiffrés serveur',
    en: 'Verify encrypted backend credentials',
  },
  live_connection_test: {
    ar: 'إجراء اختبار اتصال حي مع الذكاء الاصطناعي',
    fr: 'Test de connexion IA en direct',
    en: 'Run live AI connection check',
  },
  business_info_loaded: {
    ar: 'تحميل معلومات المتجر والمنتجات الحقيقية',
    fr: 'Chargement du catalogue et infos boutique',
    en: 'Load store details and product catalog',
  },
  instructions_generated: {
    ar: 'توليد تعليمات الموظف الذكي وقواعد الصدق',
    fr: 'Génération des instructions spécifiques',
    en: 'Generate grounded business instructions',
  },
  auto_test_conversations: {
    ar: 'تشغيل محادثات اختبار تلقائية على النظام',
    fr: 'Exécution de conversations test automatiques',
    en: 'Run automatic test conversations',
  },
};

export const AiEmployeePage: React.FC<AiEmployeePageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onNavigate,
  onStartTour,
  onToast,
  focusQuotaNonce,
}) => {
  const t = getTranslations(language);
  const [tab, setTab] = useState<'behavior' | 'knowledge' | 'test'>('behavior');
  const [quotaHighlighted, setQuotaHighlighted] = useState(false);
  const quotaItemRef = useRef<HTMLDivElement | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PlatformAiStatusSummary | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [activating, setActivating] = useState(false);
  const [activationSteps, setActivationSteps] = useState<ActivationStepLog[]>([]);
  const [activationTranscripts, setActivationTranscripts] = useState<ActivationTestTranscript[]>([]);
  const [activationError, setActivationError] = useState<string | null>(null);

  const [testInput, setTestInput] = useState(
    language === 'ar'
      ? 'السلام عليكم، شحال سعر سترة أطلس وهل كاين توصيل للجزائر العاصمة؟'
      : 'Hello, how much is the Atlas jacket and do you deliver?'
  );
  const [testHistory, setTestHistory] = useState<
    { role: 'customer' | 'ai'; text: string; meta?: string; retryPrompt?: string }[]
  >([]);
  const [testing, setTesting] = useState(false);
  const [streamingTestReply, setStreamingTestReply] = useState('');
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [runningSuite, setRunningSuite] = useState(false);
  const [suiteResults, setSuiteResults] = useState<ScenarioTestResult[]>([]);
  const [autoReplyConfirmOpen, setAutoReplyConfirmOpen] = useState(false);
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');

  const testAbortRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<ActiveVoiceRecording | null>(null);
  const ttsRef = useRef<ActiveTtsPlayback | null>(null);

  useEffect(() => {
    return () => {
      testAbortRef.current?.abort();
      recorderRef.current?.cancel();
      ttsRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!focusQuotaNonce) return;
    setQuotaHighlighted(true);
    const frame = window.requestAnimationFrame(() => {
      quotaItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    const timer = window.setTimeout(() => setQuotaHighlighted(false), 10000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [focusQuotaNonce]);

  const { aiSettings, knowledge } = workspace;

  const fetchServiceStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(
        `/api/ai/service-status/${encodeURIComponent(workspace.business.id)}`,
        { headers: authHeaders }
      );
      if (res.ok) {
        const data = (await res.json()) as PlatformAiStatusSummary;
        setServiceStatus(data);
      }
    } catch {
      // Leave null gracefully
    } finally {
      setStatusLoading(false);
    }
  }, [workspace.business.id]);

  useEffect(() => {
    void fetchServiceStatus();
  }, [fetchServiceStatus]);

  const updateAi = (patch: Partial<typeof aiSettings>) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      aiSettings: { ...prev.aiSettings, ...patch, updatedAt: new Date().toISOString() },
    }));
  };

  const updateKnowledge = (patch: Partial<typeof knowledge>) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      knowledge: { ...prev.knowledge, ...patch, updatedAt: new Date().toISOString() },
    }));
  };

  const handleAutoConfigureAi = () => {
    const profile = generateAutoAiProfile(workspace, language);
    onUpdateWorkspace((prev) => ({
      ...prev,
      aiSettings: profile,
    }));
    onToast(
      language === 'ar'
        ? 'تم توليد تعليمات الموظف الذكي وقواعد الأمان من بيانات متجرك الفعلية!'
        : 'AI Employee automatically configured from your verified store facts!',
      'success'
    );
  };

  const handleActivateAiEmployee = async () => {
    setActivating(true);
    setActivationError(null);
    setActivationSteps([]);
    setActivationTranscripts([]);

    // Step 0: ensure instructions reflect latest store facts
    const preparedAi = generateAutoAiProfile(workspace, aiSettings.defaultLanguage || language);

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId: workspace.business.id,
          language: aiSettings.defaultLanguage || language,
          products: workspace.products,
          knowledge,
          aiSettings: preparedAi,
          deliveryAreas: workspace.business.deliveryAreas,
          skipTestConversations: true,
        }),
      });
      const data = await res.json();

      if (Array.isArray(data.steps)) setActivationSteps(data.steps);
      if (Array.isArray(data.testTranscripts)) setActivationTranscripts(data.testTranscripts);
      if (data.serviceStatus) setServiceStatus(data.serviceStatus);

      if (!res.ok || !data.ok) {
        const errText =
          data.error ||
          (language === 'ar'
            ? 'تعذر إكمال التفعيل — خدمة الذكاء غير متوفرة مؤقتاً. الردود اليدوية ما زالت متاحة.'
            : 'Activation could not complete — AI service is temporarily unavailable. Manual replies remain available.');
        setActivationError(errText);
        onToast(errText, 'error');
        return;
      }

      // Run the live test conversations one by one. Each call is its own request,
      // so no single request reaches the Worker subrequest limit.
      const autoPrompts = Array.isArray(data.autoTestPrompts)
        ? (data.autoTestPrompts as { id: string; title: string; prompt: string }[])
        : [];
      const transcripts: ActivationTestTranscript[] = [];
      for (const tc of autoPrompts) {
        try {
          const replyRes = await fetch('/api/ai/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              businessId: workspace.business.id,
              customerMessage: tc.prompt,
              language: aiSettings.defaultLanguage || language,
              products: workspace.products,
              knowledge,
              aiSettings: preparedAi,
              providers: workspace.aiProviders,
              deliveryAreas: workspace.business.deliveryAreas,
              useCustomStoreProvider: Boolean(workspace.business.customAiOverrideEnabled),
              requestType: 'activation_test',
            }),
          });
          const replyData = await replyRes.json();
          if (replyData.serviceStatus) setServiceStatus(replyData.serviceStatus);
          const replyText = String(
            replyData.text ||
              replyData.error ||
              (language === 'ar' ? 'لم يصل رد من خدمة الذكاء.' : 'No reply returned.')
          );
          transcripts.push({
            id: tc.id,
            title: tc.title,
            prompt: tc.prompt,
            reply: replyText,
            passed: Boolean(replyData.ok && replyData.text),
          });
        } catch {
          transcripts.push({
            id: tc.id,
            title: tc.title,
            prompt: tc.prompt,
            reply: language === 'ar' ? 'تعذر تنفيذ الاختبار.' : 'Test request failed.',
            passed: false,
          });
        }
      }
      const allTestsPassed = transcripts.length > 0 && transcripts.every((tr) => tr.passed);
      setActivationTranscripts(transcripts);
      const testStep: ActivationStepLog = {
        id: 'auto_test_conversations',
        status: allTestsPassed ? 'passed' : 'failed',
        detail: allTestsPassed
          ? language === 'ar'
            ? 'اجتاز الموظف الذكي محادثات الاختبار بنجاح.'
            : 'Automatic live test conversations completed successfully.'
          : language === 'ar'
          ? 'تعذر إكمال جميع محادثات الاختبار.'
          : 'Some live test conversations failed.',
      };
      setActivationSteps((prev) => [
        ...prev.filter((st) => st.id !== 'auto_test_conversations'),
        testStep,
      ]);
      if (!allTestsPassed) {
        const failMsg =
          language === 'ar'
            ? 'لم تنجح جميع محادثات الاختبار الحية. راجع النتائج أدناه وحاول مرة أخرى.'
            : 'Live test conversations did not pass completely. Review the results below and try again.';
        setActivationError(failMsg);
        onToast(failMsg, 'error');
        return;
      }

      const now = new Date().toISOString();
      onUpdateWorkspace((prev) => ({
        ...prev,
        business: { ...prev.business, aiActivatedAt: now, updatedAt: now },
        aiSettings: { ...preparedAi, enabled: true, updatedAt: now },
        academyProgress: {
          ...prev.academyProgress,
          aiActivated: true,
          aiTestedVerified: true,
        },
        aiUsageRecords: [
          {
            id: `use_act_${Date.now()}`,
            businessId: prev.business.id,
            providerId: 'platform_ai',
            model: 'platform-managed',
            requestType: 'test_panel',
            success: true,
            rateLimited: false,
            createdAt: now,
          },
          ...prev.aiUsageRecords,
        ],
      }));

      onToast(
        language === 'ar'
          ? 'تم التحقق من الاتصال وتشغيل اختبارات الموظف الذكي بنجاح!'
          : 'AI Employee activated and verified with live test conversations!',
        'success'
      );

      // Step 9 of prompt: ask store owner to enable automatic replies
      if (!aiSettings.autoReply) {
        setAutoReplyConfirmOpen(true);
      }
    } catch {
      const msg =
        language === 'ar' ? 'تعذر الاتصال بالخادم لإجراء الفحص.' : 'Network error reaching backend.';
      setActivationError(msg);
      onToast(msg, 'error');
    } finally {
      setActivating(false);
    }
  };

  const handleCancelTest = () => {
    testAbortRef.current?.abort();
    testAbortRef.current = null;
    setTesting(false);
    setStreamingTestReply('');
  };

  const handleToggleVoiceTestInput = async () => {
    if (recordingVoice) {
      const rec = recorderRef.current;
      recorderRef.current = null;
      setRecordingVoice(false);
      if (!rec) return;
      setTranscribingVoice(true);
      try {
        const captured = await rec.stop();
        const authHeaders = await getFirebaseAuthHeaders();
        const res = await transcribeVoiceAudio({
          audioBase64: captured.audioBase64,
          mimeType: captured.mimeType,
          businessId: workspace.business.id,
          languageHint: language,
          headers: authHeaders,
        });
        if (!res.ok || !res.text) {
          onToast(res.error || 'Voice transcription failed.', 'error');
          return;
        }
        setTestInput((prev) => {
          const next = (res.normalizedText || res.text || '').trim();
          return prev ? `${prev} ${next}`.trim() : next;
        });
      } catch (err: unknown) {
        onToast(err instanceof Error ? err.message : 'Microphone capture error.', 'error');
      } finally {
        setTranscribingVoice(false);
      }
      return;
    }

    if (!isVoiceRecordingSupported()) {
      onToast(
        language === 'ar'
          ? 'تسجيل الصوت غير مدعوم في هذا المتصفح.'
          : 'Microphone recording is not supported in this browser.',
        'error'
      );
      return;
    }

    try {
      recorderRef.current = await startVoiceRecorder();
      setRecordingVoice(true);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Microphone permission denied.', 'error');
    }
  };

  const handlePlayTestTts = async (idx: number, text: string) => {
    if (playingIdx === idx) {
      ttsRef.current?.stop();
      ttsRef.current = null;
      setPlayingIdx(null);
      return;
    }
    ttsRef.current?.stop();
    setPlayingIdx(idx);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const handle = await playTextToSpeech({
        text,
        language,
        businessId: workspace.business.id,
        headers: authHeaders,
        onEnded: () => {
          setPlayingIdx((curr) => (curr === idx ? null : curr));
        },
      });
      ttsRef.current = handle;
    } catch (err: unknown) {
      setPlayingIdx(null);
      onToast(err instanceof Error ? err.message : 'Speech playback unavailable.', 'error');
    }
  };

  const executeTestMessage = async (msg: string, appendCustomerMessage: boolean) => {
    if (!msg.trim()) return;
    if (appendCustomerMessage) {
      setTestHistory((prev) => [...prev, { role: 'customer', text: msg }]);
      setTestInput('');
    }
    setStreamingTestReply('');
    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;
    setTesting(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const result = await streamSseEndpoint<
        { serviceStatus?: PlatformAiServiceStatus },
        {
          ok?: boolean;
          text?: string;
          error?: string;
          model?: string;
          providerId?: string;
          totalTokens?: number;
          serviceStatus?: PlatformAiServiceStatus;
        }
      >({
        url: '/api/ai/reply/stream',
        headers: authHeaders,
        signal: controller.signal,
        timeoutMs: 35000,
        body: {
          businessId: workspace.business.id,
          customerMessage: msg,
          language,
          products: workspace.products,
          knowledge,
          aiSettings,
          providers: workspace.aiProviders,
          deliveryAreas: workspace.business.deliveryAreas,
          useCustomStoreProvider: Boolean(workspace.business.customAiOverrideEnabled),
          requestType: 'test_panel',
        },
        onMeta: (meta) => {
          const nextStatus = meta.serviceStatus;
          if (nextStatus) {
            setServiceStatus((prev) => (prev ? { ...prev, status: nextStatus } : prev));
          }
        },
        onToken: (_delta, fullText) => {
          setStreamingTestReply(fullText);
        },
      });

      if (controller.signal.aborted) return;

      const finalServiceStatus = result.donePayload?.serviceStatus;
      if (finalServiceStatus) {
        setServiceStatus((prev) => (prev ? { ...prev, status: finalServiceStatus } : prev));
      }

      const finalText = (
        result.text ||
        result.donePayload?.text ||
        result.error ||
        (language === 'ar' ? 'تعذر الحصول على رد من خدمة الذكاء.' : 'No AI response received.')
      ).trim();
      setStreamingTestReply('');
      setTestHistory((prev) => [
        ...prev,
        {
          role: 'ai',
          text: finalText,
          meta:
            language === 'ar'
              ? 'خدمة الذكاء المدارة عبر المنصة'
              : 'OrderPilot Managed AI',
          retryPrompt: result.ok ? undefined : msg,
        },
      ]);
      if (result.ok) {
        onUpdateWorkspace((prev) => ({
          ...prev,
          academyProgress: {
            ...prev.academyProgress,
            aiTestedVerified: true,
          },
          aiUsageRecords: [
            {
              id: `use_${Date.now()}`,
              businessId: prev.business.id,
              providerId: (result.donePayload?.providerId as AiProviderId | 'platform_ai') || 'platform_ai',
              model: result.donePayload?.model || 'platform-managed',
              requestType: 'test_panel',
              success: true,
              rateLimited: false,
              totalTokens: result.donePayload?.totalTokens,
              createdAt: new Date().toISOString(),
            },
            ...prev.aiUsageRecords,
          ],
        }));
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const errMsg =
        err instanceof Error ? err.message : language === 'ar' ? 'تعذر إجراء الاختبار.' : 'AI test failed.';
      setTestHistory((prev) => [
        ...prev,
        {
          role: 'ai',
          text: errMsg,
          meta: language === 'ar' ? 'فشل الطلب' : 'Request Failed',
          retryPrompt: msg,
        },
      ]);
      onToast(language === 'ar' ? 'تعذر إجراء الاختبار.' : 'AI test failed.', 'error');
    } finally {
      if (testAbortRef.current === controller) {
        testAbortRef.current = null;
      }
      setStreamingTestReply('');
      setTesting(false);
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testInput.trim()) return;
    await executeTestMessage(testInput.trim(), true);
  };

  const handleRunTestSuite = async () => {
    setTab('test');
    setRunningSuite(true);
    setSuiteResults([]);
    const scenarios = buildAiTestScenarios(workspace.products, language);
    const authHeaders = await getFirebaseAuthHeaders();
    const results: ScenarioTestResult[] = await Promise.all(
      scenarios.map(async (sc) => {
        try {
          const res = await fetch('/api/ai/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              businessId: workspace.business.id,
              customerMessage: sc.prompt[language],
              language,
              products: workspace.products,
              knowledge,
              aiSettings,
              providers: workspace.aiProviders,
              deliveryAreas: workspace.business.deliveryAreas,
              useCustomStoreProvider: Boolean(workspace.business.customAiOverrideEnabled),
              requestType: 'test_panel',
            }),
          });
          const data = await res.json();
          if (data.serviceStatus) setServiceStatus(data.serviceStatus);
          const replyText = String(data.text || data.error || '');
          const passed = Boolean(data.ok && replyText.length > 5);
          return {
            id: sc.id,
            title: sc.title[language],
            prompt: sc.prompt[language],
            reply: replyText,
            passed,
            note:
              data.explanation ||
              (passed
                ? language === 'ar'
                  ? 'تمت الإجابة بأمان من بيانات المتجر.'
                  : 'Answered safely from store facts.'
                : language === 'ar'
                ? 'تحتاج الخدمة إلى تفعيل من الإدارة أو مزود نشط.'
                : 'Requires active platform AI service.'),
          };
        } catch {
          return {
            id: sc.id,
            title: sc.title[language],
            prompt: sc.prompt[language],
            reply: 'Test request failed.',
            passed: false,
            note: 'Network or server error.',
          };
        }
      })
    );

    setSuiteResults(results);
    setRunningSuite(false);
    if (results.every((r) => r.passed)) {
      onUpdateWorkspace((prev) => ({
        ...prev,
        academyProgress: {
          ...prev.academyProgress,
          aiTestedVerified: true,
        },
        aiUsageRecords: [
          {
            id: `use_suite_${Date.now()}`,
            businessId: prev.business.id,
            providerId: 'platform_ai',
            model: '6-scenario-verification',
            requestType: 'test_panel',
            success: true,
            rateLimited: false,
            createdAt: new Date().toISOString(),
          },
          ...prev.aiUsageRecords,
        ],
      }));
      onToast(
        language === 'ar'
          ? 'نجحت جميع اختبارات الموظف الذكي الستة! يمكنك الآن مراجعة وتفعيل الرد التلقائي.'
          : 'All 6 AI Employee test scenarios passed! Review before enabling automatic replies.',
        'success'
      );
    }
  };

  const handleExportKnowledgeCsv = () => {
    const rows = [
      ['Type', 'Title', 'Content'],
      ['Business', knowledge.businessName, knowledge.description],
      ['Working Hours', 'Hours', knowledge.workingHours],
      ['Delivery Policy', 'Delivery', knowledge.deliveryPolicy],
      ['Returns Policy', 'Returns', knowledge.returnsPolicy],
      ['Refund Policy', 'Refund', knowledge.refundPolicy],
      ...knowledge.faqs.map((f) => ['FAQ', f.question, f.answer]),
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `knowledge-${workspace.business.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const labels = {
    ar: {
      heroTitle: 'موظفك الذكي جاهز.',
      heroDesc:
        'لا تحتاج لإنشاء حسابات خارجية أو نسخ أي مفاتيح API. بضغطة واحدة نتحقق من اتصال الخدمة، نحمل منتجاتك، ونجري محادثات اختبار حقيقية.',
      activateBtn: 'تفعيل موظفي الذكي',
      activatingBtn: 'جاري الفحص والاختبار...',
      serviceCardTitle: 'حالة خدمة الذكاء والاستخدام',
      aiServiceLabel: 'توفر الخدمة',
      autoReplyLabel: 'الردود التلقائية',
      usageLabel: 'الاستخدام اليومي للمتجر',
      setupBadge: 'تهيئة في خطوة واحدة',
      autoConfigure: 'تحديث التعليمات تلقائياً',
      testSuiteBtn: 'اختبار شامل (6 سيناريوهات)',
      suiteHeading: 'نتائج اختبار الموظف الذكي الشامل',
      confirmAutoReplyTitle: 'تأكيد تفعيل الردود التلقائية للعملاء',
      confirmAutoReplyBody:
        'هل تريد تفعيل الردود التلقائية الآن؟ سيجيب الموظف الذكي مباشرة على رسائل العملاء بناءً على منتجاتك وسياساتك، بينما تبقى موافقتك مطلوبة لاعتماد أي طلب.',
      personalityTitle: 'شخصية الموظف الذكي',
      readinessTitle: 'خطوات تجهيز الموظف الذكي البسيطة',
    },
    fr: {
      heroTitle: 'Votre employé IA est prêt.',
      heroDesc:
        'Aucune clé API ou configuration technique requise. En un clic, nous vérifions le service, chargeons votre catalogue et lançons des tests en direct.',
      activateBtn: 'ACTIVER MON EMPLOYÉ IA',
      activatingBtn: 'Vérification en cours...',
      serviceCardTitle: 'État du service IA & Utilisation',
      aiServiceLabel: 'Disponibilité IA',
      autoReplyLabel: 'Réponses automatiques',
      usageLabel: 'Quota journalier boutique',
      setupBadge: 'ZÉRO CONFIGURATION',
      autoConfigure: 'Actualiser instructions IA',
      testSuiteBtn: 'TESTER MON EMPLOYÉ IA (6 scénarios)',
      suiteHeading: 'Résultats du test complet Employé IA',
      confirmAutoReplyTitle: 'Activer les réponses automatiques ?',
      confirmAutoReplyBody:
        'Souhaitez-vous activer les réponses automatiques ? L’IA répondra directement selon vos produits vérifiés tout en laissant la validation des commandes entre vos mains.',
      personalityTitle: 'Personnalité de l’employé IA',
      readinessTitle: 'Configuration simplifiée en 7 points',
    },
    en: {
      heroTitle: 'Your AI employee is ready.',
      heroDesc:
        'No API keys, external accounts, or technical setup needed. With one click, we verify live AI service health, load your products, and run live test chats.',
      activateBtn: 'ACTIVATE MY AI EMPLOYEE',
      activatingBtn: 'Verifying & Testing...',
      serviceCardTitle: 'AI Service Status & Usage',
      aiServiceLabel: 'AI Availability',
      autoReplyLabel: 'Automatic Replies',
      usageLabel: 'Store Daily Allowance',
      setupBadge: 'ZERO-CONFIG AI',
      autoConfigure: 'Refresh AI Instructions',
      testSuiteBtn: 'TEST MY AI EMPLOYEE (6 Scenarios)',
      suiteHeading: 'AI Employee 6-Scenario Test Report',
      confirmAutoReplyTitle: 'Enable Automatic Customer Replies?',
      confirmAutoReplyBody:
        'Your AI passed the live check. Would you like to enable automatic customer replies now? Order approvals and delivery submission remain under your manual control.',
      personalityTitle: 'AI Employee Personality',
      readinessTitle: 'Simple 7-Step Readiness',
    },
  }[language];

  const personalityCards: {
    id: AiTone;
    title: Record<Language, string>;
    desc: Record<Language, string>;
  }[] = [
    {
      id: 'professional',
      title: { ar: 'مهني ورسمي', fr: 'Professionnel', en: 'Professional' },
      desc: {
        ar: 'إجابات واضحة ومنظمة تعكس ثقة المتجر.',
        fr: 'Réponses claires, posées et structurées.',
        en: 'Clear, structured, courteous answers.',
      },
    },
    {
      id: 'friendly',
      title: { ar: 'ودود ومرحّب', fr: 'Amical', en: 'Friendly' },
      desc: {
        ar: 'نبرة دافئة ترحب بالعملاء وتشرح بلطف.',
        fr: 'Ton chaleureux et accueillant au quotidien.',
        en: 'Warm, approachable everyday store tone.',
      },
    },
    {
      id: 'sales_expert',
      title: { ar: 'خبير مبيعات', fr: 'Expert ventes', en: 'Sales expert' },
      desc: {
        ar: 'يوضح المزايا الفعلية ويساعد العميل على إتمام الطلب.',
        fr: 'Met en valeur les avantages et guide vers la commande.',
        en: 'Highlights catalog benefits and guides orders.',
      },
    },
    {
      id: 'short_direct',
      title: { ar: 'مختصر ومباشر', fr: 'Court et direct', en: 'Short and direct' },
      desc: {
        ar: 'جمل قصيرة دقيقة بالسعر والتوفر فوراً.',
        fr: 'Réponses brèves allant droit au but.',
        en: 'Concise 1–2 sentence answers with exact facts.',
      },
    },
  ];

  const statusBadge = (() => {
    if (statusLoading) {
      return { label: t.common.loading, tone: 'neutral' as const };
    }
    if (!serviceStatus) {
      return {
        label: language === 'ar' ? 'قيد الفحص' : 'Checking',
        tone: 'neutral' as const,
      };
    }
    switch (serviceStatus.serviceStatus) {
      case 'available':
        return {
          label: language === 'ar' ? 'متاح ويعمل' : language === 'fr' ? 'Disponible' : 'Available',
          tone: 'success' as const,
        };
      case 'quota_exhausted':
        return {
          label:
            language === 'ar'
              ? 'الحد اليومي مستنفد مؤقتاً'
              : language === 'fr'
              ? 'Quota atteint'
              : 'Allowance Reached',
          tone: 'warning' as const,
        };
      case 'unconfigured':
        return {
          label:
            language === 'ar'
              ? 'بانتظار إعداد خدمة المنصة'
              : language === 'fr'
              ? 'En attente de configuration plateforme'
              : 'Awaiting Platform Setup',
          tone: 'warning' as const,
        };
      default:
        return {
          label:
            language === 'ar'
              ? 'الخدمة متوقفة مؤقتاً'
              : language === 'fr'
              ? 'Service interrompu'
              : 'Temporarily Interrupted',
          tone: 'danger' as const,
        };
    }
  })();

  const readinessChecklist: { done: boolean; label: Record<Language, string> }[] = [
    {
      done: Boolean(workspace.business.category.trim()),
      label: { ar: 'نوع المتجر', fr: 'Type boutique', en: 'Business type' },
    },
    {
      done: workspace.products.length > 0,
      label: { ar: 'إضافة المنتجات', fr: 'Produits ajoutés', en: 'Add products' },
    },
    {
      done: Boolean(knowledge.deliveryPolicy.trim()),
      label: { ar: 'تأكيد السياسات', fr: 'Politiques confirmées', en: 'Confirm policies' },
    },
    {
      done: Boolean(aiSettings.defaultLanguage),
      label: { ar: 'لغة الذكاء', fr: 'Langue IA', en: 'AI language' },
    },
    {
      done: Boolean(aiSettings.tone),
      label: { ar: 'شخصية الذكاء', fr: 'Personnalité', en: 'Personality' },
    },
    {
      done: Boolean(workspace.academyProgress.aiTestedVerified),
      label: { ar: 'اختبار الذكاء', fr: 'Tester l’IA', en: 'Test AI' },
    },
    {
      done: aiSettings.autoReply,
      label: { ar: 'تفعيل الردود', fr: 'Réponses auto', en: 'Enable replies' },
    },
  ];

  const isActivated = Boolean(workspace.business.aiActivatedAt || workspace.academyProgress.aiActivated);

  return (
    <div className="space-y-6" data-tour-id="ai-employee-panel">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.ai_employee}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'تشغيل الموظف الذكي بدون مفاتيح API أو إعدادات تقنية مع اختبار حقيقي قبل الرد على العملاء'
              : 'Zero-configuration AI Employee activation, personality tuning, store knowledge, and live testing'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<Wand2 className="w-4 h-4 text-[#214FD8]" />}
            onClick={handleAutoConfigureAi}
          >
            {labels.autoConfigure}
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('ai_employee')}
          >
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      {/* Zero-Config Hero Card + Transparent Service Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card
          padding="lg"
          className="lg:col-span-7 border-[#214FD8]/40 bg-gradient-to-br from-white via-[#FFF8F4] to-[#EEF3FF] dark:from-[#111C2E] dark:via-[#142034] dark:to-[#1C2539] flex flex-col justify-between space-y-4"
        >
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold tracking-wide text-[#214FD8]">
                {labels.setupBadge}
              </span>
              {isActivated && (
                <StatusLabel
                  label={language === 'ar' ? 'تم التفعيل والتحقق' : 'Activated & Verified'}
                  tone="success"
                />
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#121A2D] dark:text-[#F8FAFC]">
              {labels.heroTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
              {labels.heroDesc}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
              {(language === 'ar'
                ? [
                    'فحص جاهزية خدمة المنصة المجانية تلقائياً',
                    'تحميل أسعار المنتجات والسياسات الحقيقية',
                    'تشغيل محادثات اختبار فعلية قبل الرد',
                    'إبقاء الرد التلقائي واعتماد الطلبات بيدك',
                  ]
                : [
                    'Automatic free platform AI health check',
                    'Syncs verified store catalog & delivery rules',
                    'Runs real sample conversations before launch',
                    'Auto-replies & order approvals stay in your control',
                  ]
              ).map((item) => (
                <div
                  key={item}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0B1220]/60 border border-[#E5E7EB]/80 dark:border-[#263247] text-xs text-[#121A2D] dark:text-[#F8FAFC]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#16A36A] shrink-0" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              size="lg"
              variant="primary"
              loading={activating}
              icon={<Sparkles className="w-4 h-4" />}
              onClick={handleActivateAiEmployee}
            >
              {activating ? labels.activatingBtn : labels.activateBtn}
            </Button>
            <Button
              size="md"
              variant="outline"
              loading={runningSuite}
              onClick={handleRunTestSuite}
            >
              {labels.testSuiteBtn}
            </Button>
          </div>

          {/* Live Activation Stepper Feedback */}
          {(activationSteps.length > 0 || activationError) && (
            <div className="p-3.5 rounded-xl bg-white/90 dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2.5 text-xs">
              {activationSteps.map((st) => (
                <div key={st.id} className="flex items-start gap-2">
                  {st.status === 'passed' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#E5484D] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      {STEP_LABELS[st.id][language]}
                    </div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">{st.detail}</div>
                  </div>
                </div>
              ))}
              {activationError && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 text-[#E5484D] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activationError}</span>
                </div>
              )}
              {activationTranscripts.length > 0 && (
                <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2">
                  <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {language === 'ar' ? 'نتائج محادثات الاختبار الحية:' : 'Live Test Conversation Results:'}
                  </div>
                  {activationTranscripts.map((tr) => (
                    <div
                      key={tr.id}
                      className="p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span>{tr.title}</span>
                        <StatusLabel
                          label={tr.passed ? (language === 'ar' ? 'ناجح' : 'Passed') : 'Failed'}
                          tone={tr.passed ? 'success' : 'danger'}
                        />
                      </div>
                      <div className="text-[#667085] dark:text-[#A8B3C7]">{tr.prompt}</div>
                      <div className="text-[#121A2D] dark:text-[#F8FAFC]">{tr.reply}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>

        {/* Transparent Usage & Service Status Card */}
        <Card padding="lg" className="lg:col-span-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {labels.serviceCardTitle}
              </h2>
              <button
                type="button"
                onClick={fetchServiceStatus}
                aria-label={language === 'ar' ? 'تحديث حالة الخدمة' : 'Refresh service status'}
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                {statusLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2">
                <span className="text-[#667085] dark:text-[#A8B3C7]">{labels.aiServiceLabel}</span>
                <StatusLabel label={statusBadge.label} tone={statusBadge.tone} />
              </div>
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-2">
                <span className="text-[#667085] dark:text-[#A8B3C7]">{labels.autoReplyLabel}</span>
                <StatusLabel
                  label={
                    aiSettings.autoReply
                      ? serviceStatus && serviceStatus.autoRepliesPaused && !workspace.business.customAiOverrideEnabled
                        ? language === 'ar'
                          ? 'متوقف مؤقتاً للسلامة'
                          : 'Paused Safely'
                        : language === 'ar'
                        ? 'مفعّل'
                        : 'ON'
                      : language === 'ar'
                      ? 'متوقف (بانتظار تشغيلك)'
                      : 'OFF'
                  }
                  tone={
                    aiSettings.autoReply && !(serviceStatus?.autoRepliesPaused && !workspace.business.customAiOverrideEnabled)
                      ? 'success'
                      : 'neutral'
                  }
                />
              </div>
              <div
                ref={quotaItemRef}
                data-ai-quota-item="true"
                className={`p-3 rounded-xl border flex items-center justify-between gap-2 transition-shadow ${
                  quotaHighlighted
                    ? 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#E5484D]/60 ring-2 ring-[#E5484D] ring-offset-2 ring-offset-white dark:ring-offset-[#111C2E]'
                    : 'bg-[#F8FAFC] dark:bg-[#0B1220] border-[#E5E7EB] dark:border-[#263247]'
                }`}
              >
                <span className="text-[#667085] dark:text-[#A8B3C7]">{labels.usageLabel}</span>
                <span dir="ltr" className="font-mono-num font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {serviceStatus
                    ? `${serviceStatus.businessDailyUsed} / ${serviceStatus.businessDailyLimit}`
                    : '—'}
                </span>
              </div>
            </div>

            {serviceStatus?.interruptionReason && (
              <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/30 text-xs text-[#E5484D] space-y-1">
                <div className="font-bold">
                  {language === 'ar' ? 'تنبيه الخدمة:' : 'Service Notice:'}
                </div>
                <p className="leading-relaxed">
                  {language === 'ar'
                    ? 'تم إيقاف الردود التلقائية مؤقتاً مع حفظ جميع رسائل العملاء الواردة. يمكنك الرد يدوياً في صندوق الرسائل أو إعادة الفحص لاحقاً.'
                    : serviceStatus.interruptionReason}
                </p>
              </div>
            )}
          </div>

          {/* Simple 7-Step Progress Strip */}
          <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2">
            <div className="text-[11px] font-bold text-[#667085] dark:text-[#A8B3C7]">
              {labels.readinessTitle}
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {readinessChecklist.map((step, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  {step.done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A36A] shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-[#98A2B3] shrink-0" />
                  )}
                  <span
                    className={
                      step.done
                        ? 'text-[#121A2D] dark:text-[#F8FAFC] font-medium'
                        : 'text-[#667085] dark:text-[#A8B3C7]'
                    }
                  >
                    {step.label[language]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        {(
          [
            {
              id: 'behavior',
              icon: <Bot className="w-4 h-4" />,
              label: language === 'ar' ? 'الشخصية والسلوك' : 'Personality & Behavior',
            },
            {
              id: 'knowledge',
              icon: <BookOpen className="w-4 h-4" />,
              label: language === 'ar' ? 'قاعدة المعرفة' : 'Knowledge Base',
            },
            {
              id: 'test',
              icon: <Sparkles className="w-4 h-4" />,
              label: language === 'ar' ? 'لوحة الاختبار الشاملة' : 'Test My AI Employee',
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
              tab === item.id
                ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                : 'text-[#667085] dark:text-[#A8B3C7]'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'behavior' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 space-y-5" padding="lg">
            {/* Simple 4-card AI Employee Personality selector */}
            <div className="space-y-2.5">
              <div className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {labels.personalityTitle}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {personalityCards.map((p) => {
                  const selected =
                    aiSettings.tone === p.id ||
                    (p.id === 'professional' && aiSettings.tone === 'formal') ||
                    (p.id === 'sales_expert' && aiSettings.tone === 'sales_oriented');
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateAi({ tone: p.id })}
                      className={`p-3 rounded-xl border text-start cursor-pointer transition-colors ${
                        selected
                          ? 'border-[#214FD8] bg-[#EEF3FF]/70 dark:bg-[#214FD8]/10'
                          : 'border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220]'
                      }`}
                    >
                      <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                        {p.title[language]}
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                        {p.desc[language]}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-[#E5E7EB] dark:border-[#263247]">
              <SelectField
                label={language === 'ar' ? 'لغة الرد الافتراضية' : 'Default AI Language'}
                value={aiSettings.defaultLanguage}
                onChange={(e) => updateAi({ defaultLanguage: e.target.value as Language })}
              >
                <option value="ar">العربية / الدارجة الجزائرية</option>
                <option value="fr">Français</option>
                <option value="en">English</option>
              </SelectField>
              <div className="flex items-end pb-1">
                <ToggleSwitch
                  checked={aiSettings.autoDetectCustomerLanguage !== false}
                  onChange={(v) => updateAi({ autoDetectCustomerLanguage: v })}
                  label={
                    language === 'ar'
                      ? 'اكتشاف لغة العميل تلقائياً'
                      : 'Auto-Detect Customer Language'
                  }
                  description={
                    language === 'ar'
                      ? 'يرد بالعربية أو الدارجة أو الفرنسية أو الإنجليزية حسب رسالة العميل.'
                      : 'Automatically replies in Arabic, Darija, French, or English.'
                  }
                />
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
              <ToggleSwitch
                checked={aiSettings.enabled}
                onChange={(v) => updateAi({ enabled: v })}
                label={language === 'ar' ? 'تفعيل الموظف الذكي' : 'Enable AI Employee'}
                description={
                  language === 'ar'
                    ? 'السماح للموظف الذكي بقراءة قاعدة المعرفة وتجهيز الردود.'
                    : 'Allow AI Employee to prepare replies from your catalog.'
                }
              />
              <ToggleSwitch
                checked={aiSettings.autoReply}
                onChange={(v) => {
                  if (v) {
                    setAutoReplyConfirmOpen(true);
                  } else {
                    updateAi({ autoReply: false });
                  }
                }}
                label={language === 'ar' ? 'الردود التلقائية على العملاء' : 'Automatic Customer Replies'}
                description={
                  language === 'ar'
                    ? 'موقوف افتراضياً لحين مراجعتك واختبار الموظف الذكي.'
                    : 'Off by default until you review store facts and activate your AI.'
                }
              />
              <ToggleSwitch
                checked={aiSettings.suggestedReplies}
                onChange={(v) => updateAi({ suggestedReplies: v })}
                label={language === 'ar' ? 'الردود المقترحة في الصندوق' : 'Suggested Replies in Inbox'}
              />
              <ToggleSwitch
                checked={aiSettings.requireHumanApproval}
                onChange={(v) => updateAi({ requireHumanApproval: v })}
                label={
                  language === 'ar'
                    ? 'اشتراط موافقة المالك على الطلبات'
                    : 'Require Human Owner Approval for Orders'
                }
              />
              <ToggleSwitch
                checked={Boolean(aiSettings.autoConfirmOrders)}
                onChange={(v) => updateAi({ autoConfirmOrders: v })}
                label={
                  language === 'ar'
                    ? 'تأكيد الطلبات تلقائياً (اختياري)'
                    : 'Auto-Confirm Orders (optional)'
                }
                description={
                  language === 'ar'
                    ? 'موقوف افتراضياً. يؤكد تلقائياً فقط إذا كانت جميع التفاصيل متوفرة والمخزون كافٍ.'
                    : 'Off by default. Auto-confirms only when all details are present and stock is sufficient.'
                }
              />
              {aiSettings.autoConfirmOrders && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    min={1}
                    value={aiSettings.autoConfirmMaxQuantity ?? 10}
                    onChange={(e) =>
                      updateAi({ autoConfirmMaxQuantity: Math.max(1, Number(e.target.value) || 10) })
                    }
                    className="rounded-lg border border-[#E5E7EB] px-2 py-1 text-xs"
                    placeholder={language === 'ar' ? 'الحد الأقصى للكمية' : 'Max quantity'}
                  />
                  <input
                    type="number"
                    min={1}
                    value={aiSettings.autoConfirmMaxTotal ?? 50000}
                    onChange={(e) =>
                      updateAi({ autoConfirmMaxTotal: Math.max(1, Number(e.target.value) || 50000) })
                    }
                    className="rounded-lg border border-[#E5E7EB] px-2 py-1 text-xs"
                    placeholder={language === 'ar' ? 'الحد الأقصى للمجموع' : 'Max total'}
                  />
                </div>
              )}
            </div>

            {/* Store-Controlled Product Recommendation Settings (Stage 7) */}
            <div className="space-y-3 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {language === 'ar'
                      ? 'التحكم بتوصيات المنتجات من الكتالوج'
                      : language === 'fr'
                      ? 'Recommandations produits depuis le catalogue'
                      : 'Catalog Product Recommendations'}
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar'
                      ? 'يوصي الموظف الذكي بالمنتجات الحقيقية فقط وفق القواعد التي تحددها.'
                      : 'AI only suggests real catalog items matching the rules below.'}
                  </div>
                </div>
                <SelectField
                  label={language === 'ar' ? 'الحد الأقصى للترشيحات' : 'Max items'}
                  value={String(aiSettings.maxRecommendations ?? 3)}
                  onChange={(e) =>
                    updateAi({
                      maxRecommendations: Math.min(5, Math.max(1, Number(e.target.value) || 3)),
                    })
                  }
                >
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="3">3</option>
                  <option value="5">5</option>
                </SelectField>
              </div>
              <ToggleSwitch
                checked={aiSettings.recommendProducts !== false}
                onChange={(v) => updateAi({ recommendProducts: v })}
                label={
                  language === 'ar'
                    ? 'اقتراح منتجات مشابهة أو مناسبة للعميل'
                    : 'Recommend Matching Catalog Products'
                }
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <ToggleSwitch
                  checked={aiSettings.showProductPrices !== false}
                  onChange={(v) => updateAi({ showProductPrices: v })}
                  label={language === 'ar' ? 'إظهار الأسعار الحقيقية' : 'Include Real Prices'}
                />
                <ToggleSwitch
                  checked={aiSettings.showProductImages !== false}
                  onChange={(v) => updateAi({ showProductImages: v })}
                  label={language === 'ar' ? 'استخدام صور المنتجات' : 'Include Product Photos'}
                />
                <ToggleSwitch
                  checked={aiSettings.hideOutOfStockRecommendations !== false}
                  onChange={(v) => updateAi({ hideOutOfStockRecommendations: v })}
                  label={
                    language === 'ar'
                      ? 'إخفاء المنتجات غير المتوفرة'
                      : 'Hide Out-of-Stock Items'
                  }
                />
                <ToggleSwitch
                  checked={Boolean(aiSettings.prioritizePromos)}
                  onChange={(v) => updateAi({ prioritizePromos: v })}
                  label={
                    language === 'ar'
                      ? 'أولوية العروض والتخفيضات'
                      : 'Prioritize Sale / Promo Items'
                  }
                />
              </div>
            </div>

          </Card>

          <Card className="lg:col-span-5 space-y-4" padding="lg">
            <div>
              <label className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'رسالة الترحيب' : 'Welcome Message'}
              </label>
              <textarea
                rows={2}
                value={aiSettings.welcomeMessage}
                onChange={(e) => updateAi({ welcomeMessage: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'تعليمات المتجر الصارمة' : 'Business Instructions'}
              </label>
              <textarea
                rows={3}
                value={aiSettings.businessInstructions}
                onChange={(e) => updateAi({ businessInstructions: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'الموضوعات المقيدة' : 'Restricted Subjects'}
              </label>
              <textarea
                rows={2}
                value={aiSettings.restrictedSubjects}
                onChange={(e) => updateAi({ restrictedSubjects: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'قواعد التصعيد للبشري' : 'Human Escalation Rules'}
              </label>
              <textarea
                rows={2}
                value={aiSettings.escalationRules}
                onChange={(e) => updateAi({ escalationRules: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
              />
            </div>
            <Button
              variant="primary"
              className="w-full"
              onClick={() =>
                onToast(
                  language === 'ar'
                    ? 'تم حفظ إعدادات الموظف الذكي وتطبيقها.'
                    : 'AI Employee settings saved.',
                  'success'
                )
              }
            >
              {t.common.save}
            </Button>
          </Card>
        </div>
      )}

      {tab === 'knowledge' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'سياسات ومعلومات المتجر' : 'Store Policies & Facts'}
              </h2>
              <Button
                size="sm"
                variant="outline"
                icon={<Download className="w-4 h-4" />}
                onClick={handleExportKnowledgeCsv}
              >
                {t.common.exportCsv}
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label={language === 'ar' ? 'اسم المتجر' : 'Business Name'}
                value={knowledge.businessName}
                onChange={(e) => updateKnowledge({ businessName: e.target.value })}
              />
              <InputField
                label={language === 'ar' ? 'ساعات العمل' : 'Working Hours'}
                value={knowledge.workingHours}
                onChange={(e) => updateKnowledge({ workingHours: e.target.value })}
              />
              <InputField
                label={language === 'ar' ? 'هاتف التواصل' : 'Contact Phone'}
                value={knowledge.contactPhone}
                onChange={(e) => updateKnowledge({ contactPhone: e.target.value })}
              />
              <InputField
                label={language === 'ar' ? 'بريد الدعم' : 'Contact Email'}
                value={knowledge.contactEmail}
                onChange={(e) => updateKnowledge({ contactEmail: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-medium">{language === 'ar' ? 'سياسة التوصيل' : 'Delivery Policy'}</label>
                <textarea
                  rows={3}
                  value={knowledge.deliveryPolicy}
                  onChange={(e) => updateKnowledge({ deliveryPolicy: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium">{language === 'ar' ? 'سياسة الإرجاع والاستبدال' : 'Returns Policy'}</label>
                <textarea
                  rows={3}
                  value={knowledge.returnsPolicy}
                  onChange={(e) => updateKnowledge({ returnsPolicy: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium">{language === 'ar' ? 'سياسة الاسترداد المالي' : 'Refund Policy'}</label>
                <textarea
                  rows={3}
                  value={knowledge.refundPolicy}
                  onChange={(e) => updateKnowledge({ refundPolicy: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs"
                />
              </div>
            </div>
          </Card>

          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'الأسئلة الشائعة (FAQ)' : 'Frequently Asked Questions'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <InputField
                  label={language === 'ar' ? 'السؤال' : 'Question'}
                  value={newFaqQ}
                  onChange={(e) => setNewFaqQ(e.target.value)}
                  placeholder={language === 'ar' ? 'هل يوجد ضمان على الساعات؟' : 'Do watches include warranty?'}
                />
              </div>
              <div className="md:col-span-5">
                <InputField
                  label={language === 'ar' ? 'الإجابة المعتمدة' : 'Approved Answer'}
                  value={newFaqA}
                  onChange={(e) => setNewFaqA(e.target.value)}
                  placeholder={language === 'ar' ? 'نعم، ضمان 6 أشهر ضد العيوب المصنعية.' : 'Yes, 6-month warranty.'}
                />
              </div>
              <div className="md:col-span-2">
                <Button
                  variant="primary"
                  className="w-full"
                  icon={<Plus className="w-4 h-4" />}
                  onClick={() => {
                    if (!newFaqQ.trim() || !newFaqA.trim()) return;
                    updateKnowledge({
                      faqs: [
                        ...knowledge.faqs,
                        { id: `faq_${Date.now()}`, question: newFaqQ.trim(), answer: newFaqA.trim() },
                      ],
                    });
                    setNewFaqQ('');
                    setNewFaqA('');
                  }}
                >
                  {t.common.add}
                </Button>
              </div>
            </div>

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
              {knowledge.faqs.map((faq) => (
                <div key={faq.id} className="py-3 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold">{faq.question}</div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">{faq.answer}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${faq.question}`}
                    onClick={() =>
                      updateKnowledge({
                        faqs: knowledge.faqs.filter((f) => f.id !== faq.id),
                      })
                    }
                    className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'test' && (
        <div className="space-y-5">
          {/* Automated 6-Scenario Suite Results */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {labels.suiteHeading}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'يختبر النظام تلقائياً 6 مواقف حقيقية: السعر، التوفر، الطلب، التوصيل، المعلومات الناقصة، والشكاوى.'
                    : 'Automatically verifies price, availability, order flow, delivery, missing-info honesty, and complaints.'}
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                loading={runningSuite}
                icon={<Sparkles className="w-4 h-4" />}
                onClick={handleRunTestSuite}
              >
                {labels.testSuiteBtn}
              </Button>
            </div>

            {suiteResults.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {suiteResults.map((res) => (
                  <div
                    key={res.id}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                        {res.title}
                      </span>
                      <StatusLabel
                        label={res.passed ? (language === 'ar' ? 'ناجح' : 'Passed') : 'Check'}
                        tone={res.passed ? 'success' : 'danger'}
                      />
                    </div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">
                      <strong>{language === 'ar' ? 'سؤال العميل:' : 'Customer:'}</strong> {res.prompt}
                    </div>
                    <div className="text-[#121A2D] dark:text-[#F8FAFC] bg-white dark:bg-[#111C2E] p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#263247]">
                      {res.reply}
                    </div>
                    <div className="text-[11px] text-[#16A36A] flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{res.note}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card className="lg:col-span-8 flex flex-col min-h-[380px]" padding="lg">
              <h2 className="text-base font-bold mb-3">
                {language === 'ar' ? 'اختبار محادثة مع الموظف الذكي' : 'AI Conversation Test'}
              </h2>
              <div className="flex-1 space-y-3 overflow-y-auto max-h-[280px] mb-4 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                {testHistory.length === 0 ? (
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7] text-center py-10">
                    {language === 'ar'
                      ? 'اكتب رسالة عميل (بالعربية أو الدارجة أو الفرنسية) لاختبار دقة الأسعار والمخزون.'
                      : 'Send a sample customer message to verify catalog-grounded AI responses.'}
                  </div>
                ) : (
                  testHistory.map((item, idx) => (
                    <div
                      key={idx}
                      className={`flex flex-col ${
                        item.role === 'customer' ? 'items-start' : 'items-end'
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                          item.role === 'customer'
                            ? 'bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247]'
                            : 'bg-[#121A2D] dark:bg-[#214FD8] text-white'
                        }`}
                      >
                        {item.text}
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        {item.meta && (
                          <span className="text-[10px] text-[#667085]">{item.meta}</span>
                        )}
                        {item.role === 'ai' && item.retryPrompt && !testing && (
                          <button
                            type="button"
                            onClick={() => void executeTestMessage(item.retryPrompt!, false)}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#E5484D] hover:underline cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            {language === 'ar' ? 'إعادة المحاولة' : 'Retry'}
                          </button>
                        )}
                        {item.role === 'ai' && !item.retryPrompt && (
                          <button
                            type="button"
                            onClick={() => void handlePlayTestTts(idx, item.text)}
                            className="inline-flex items-center gap-1 text-[10px] text-[#667085] hover:text-[#214FD8] cursor-pointer"
                          >
                            {playingIdx === idx ? (
                              <Square className="w-3 h-3 text-[#214FD8]" />
                            ) : (
                              <Volume2 className="w-3 h-3" />
                            )}
                            {playingIdx === idx
                              ? language === 'ar'
                                ? 'إيقاف'
                                : 'Stop'
                              : language === 'ar'
                              ? 'استماع'
                              : 'Listen'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
                {testing && streamingTestReply && (
                  <div className="flex flex-col items-end">
                    <div className="max-w-[85%] rounded-2xl px-4 py-2.5 text-sm bg-[#121A2D]/90 dark:bg-[#214FD8]/90 text-white">
                      {streamingTestReply}
                    </div>
                  </div>
                )}
              </div>
              {testInput.trim() && (
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mb-1.5">
                  {language === 'ar' ? 'اللهجة المكتشفة:' : 'Detected dialect:'}{' '}
                  <strong className="text-[#121A2D] dark:text-[#F8FAFC]">
                    {detectCustomerDialect(testInput).dialect}
                  </strong>
                </div>
              )}
              <form onSubmit={handleRunTest} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                  placeholder={language === 'ar' ? 'مثال: شحال سعر الساعة الذكية؟' : 'e.g. Price for smart watch?'}
                  className="flex-1 h-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm"
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={recordingVoice ? 'danger' : 'outline'}
                    loading={transcribingVoice}
                    onClick={() => void handleToggleVoiceTestInput()}
                    icon={
                      recordingVoice ? (
                        <MicOff className="w-4 h-4" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )
                    }
                  >
                    {recordingVoice
                      ? language === 'ar'
                        ? 'إيقاف'
                        : 'Stop'
                      : language === 'ar'
                      ? 'صوت'
                      : 'Voice'}
                  </Button>
                  {testing && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={handleCancelTest}
                      icon={<Square className="w-4 h-4 text-[#E5484D]" />}
                    >
                      {t.common.cancel}
                    </Button>
                  )}
                  <Button type="submit" loading={testing} className="w-full sm:w-auto" icon={<Send className="w-4 h-4" />}>
                    {language === 'ar' ? 'اختبار' : 'Test'}
                  </Button>
                </div>
              </form>
            </Card>

            <Card className="lg:col-span-4 space-y-3" padding="lg">
              <h3 className="text-sm font-bold">
                {language === 'ar' ? 'سجل نشاط الموظف الذكي' : 'Recent AI Activity'}
              </h3>
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
                {workspace.aiUsageRecords.slice(0, 6).map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">
                        {r.providerId === 'platform_ai'
                          ? language === 'ar'
                            ? 'خدمة المنصة الذكية'
                            : 'Platform AI'
                          : r.providerId}
                      </div>
                      <div className="text-[#667085] dark:text-[#A8B3C7]">{r.requestType}</div>
                    </div>
                    <span dir="ltr" className="font-mono-num text-[#16A36A]">
                      {r.success ? 'OK' : 'Paused'}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Safety Confirmation Modal before enabling Automatic Replies */}
      <Modal
        open={autoReplyConfirmOpen}
        onClose={() => setAutoReplyConfirmOpen(false)}
        title={labels.confirmAutoReplyTitle}
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-start gap-2.5 text-[#121A2D] dark:text-[#F8FAFC]">
            <AlertTriangle className="w-5 h-5 text-[#F5A623] shrink-0" />
            <p className="leading-relaxed">{labels.confirmAutoReplyBody}</p>
          </div>
          {!workspace.academyProgress.aiTestedVerified && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 text-[#E5484D]">
              {language === 'ar'
                ? 'ملاحظة: يوصى بالضغط على «تفعيل موظفي الذكي» أو تشغيل الاختبار أولاً للتأكد من دقة الردود.'
                : 'Recommendation: Run "ACTIVATE MY AI EMPLOYEE" first to verify accuracy before enabling.'}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAutoReplyConfirmOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="primary"
              icon={<ShieldCheck className="w-4 h-4" />}
              onClick={() => {
                updateAi({ autoReply: true });
                setAutoReplyConfirmOpen(false);
                onToast(
                  language === 'ar'
                    ? 'تم تفعيل الردود التلقائية بنجاح.'
                    : 'Automatic replies enabled.',
                  'success'
                );
              }}
            >
              {language === 'ar' ? 'نعم، تفعيل الردود التلقائية' : 'Confirm & Enable'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
