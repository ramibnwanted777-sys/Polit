import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Facebook,
  HelpCircle,
  Info,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  ShoppingCart,
  Sparkles,
  Square,
  UserCheck,
  UserCircle2,
  Volume2,
} from 'lucide-react';
import type { AiProviderId, ChannelType, Conversation, Language, Message, NavSectionId, Order } from '../shared/types';
import { isSupabaseConfigured, upsertOrderInSupabase } from '../services/supabaseClient';
import type { WorkspaceState } from '../data/workspaceTemplates';
import {
  extractOrderDraftFromConversation,
  type ExtractedOrderDraft,
} from '../shared/autopilot';
import { detectCustomerDialect } from '../shared/darijaEngine';
import { validateOrderDraftForSave } from '../shared/aiRouter';
import { MESSENGER_MAX_AUTO_REPLIES } from '../shared/messengerReplyReasons';
import { getTranslations } from '../shared/i18n';
import {
  isVoiceRecordingSupported,
  playTextToSpeech,
  startVoiceRecorder,
  streamSseEndpoint,
  transcribeVoiceAudio,
  type ActiveTtsPlayback,
  type ActiveVoiceRecording,
} from '../shared/voiceClient';
import { Button, Card, EmptyState, StatusLabel } from './ui/Primitives';

interface InboxPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  initialConversationId?: string;
  getIdToken?: () => Promise<string | null>;
  onRefreshInbox?: () => Promise<void>;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const InboxPage: React.FC<InboxPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  initialConversationId,
  getIdToken,
  onRefreshInbox,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<ChannelType | 'all'>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(workspace.conversations[0]?.id || '');

  useEffect(() => {
    if (!initialConversationId) return;
    if (!workspace.conversations.some((c) => c.id === initialConversationId)) return;
    setSelectedId(initialConversationId);
    setMobilePane('chat');
  }, [initialConversationId, workspace.conversations]);
  const [composerText, setComposerText] = useState('');
  const [composerMode, setComposerMode] = useState<'reply' | 'internal_note'>('reply');
  const [suggestedReply, setSuggestedReply] = useState<{
    text: string;
    explanation: string;
    providerId: string;
  } | null>(null);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [showExplanation, setShowExplanation] = useState(false);
  const [sending, setSending] = useState(false);
  const [savingCorrection, setSavingCorrection] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'chat' | 'info'>('list');
  const [lastExtraction, setLastExtraction] = useState<ExtractedOrderDraft | null>(null);
  const [refreshingInbox, setRefreshingInbox] = useState(false);
  const [togglingGlobalAi, setTogglingGlobalAi] = useState(false);
  const [retryingAi, setRetryingAi] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [voiceWarning, setVoiceWarning] = useState<string | null>(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);

  const aiAbortRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<ActiveVoiceRecording | null>(null);
  const ttsRef = useRef<ActiveTtsPlayback | null>(null);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
      recorderRef.current?.cancel();
      ttsRef.current?.stop();
    };
  }, []);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = getIdToken ? await getIdToken() : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, [getIdToken]);

  const messengerIntegration = workspace.integrations.find(
    (i) => i.channel === 'messenger'
  );

  const filteredConversations = useMemo(() => {
    return workspace.conversations.filter((c) => {
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (unreadOnly && c.unreadCount === 0) return false;
      if (
        search.trim() &&
        !c.customerName.toLowerCase().includes(search.toLowerCase()) &&
        !c.lastMessage.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [workspace.conversations, channelFilter, unreadOnly, search]);

  const activeConv: Conversation | undefined =
    workspace.conversations.find((c) => c.id === selectedId) || filteredConversations[0];

  const activeCustomer = workspace.customers.find(
    (cust) => cust.id === activeConv?.customerId
  );

  // The real failure detail is shown directly in the banner, not only collapsed.
  const activeErrorDetail = (() => {
    const full = String(activeConv?.lastError || '');
    const marker = ' — التفصيل:';
    const idx = full.indexOf(marker);
    if (idx >= 0) return full.slice(idx + marker.length).trim();
    return String(activeConv?.processingError || '').trim();
  })();

  const activeDialect = useMemo(() => {
    if (!activeConv) return null;
    const customerText =
      [...activeConv.messages].reverse().find((m) => m.senderType === 'customer')?.text ||
      activeConv.lastMessage;
    return customerText ? detectCustomerDialect(customerText) : null;
  }, [activeConv]);

  const handleSelectConversation = (convId: string) => {
    setSelectedId(convId);
    setSuggestedReply(null);
    setShowExplanation(false);
    setLastExtraction(null);
    setVoiceWarning(null);
    setMobilePane('chat');
    onUpdateWorkspace((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === convId ? { ...c, unreadCount: 0 } : c
      ),
    }));
    if (isCloudAuth && convId.startsWith('conv_msg_')) {
      void authHeaders().then((headers) =>
        fetch(`/api/integrations/messenger/conversations/${encodeURIComponent(convId)}/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ businessId: workspace.business.id }),
        }).catch(() => {})
      );
    }
  };

  const handleToggleMessengerGlobalAi = async () => {
    if (!messengerIntegration) return;
    const nextEnabled = messengerIntegration.aiAutoReplyEnabled === false;
    setTogglingGlobalAi(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/integrations/messenger/ai-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId: workspace.business.id,
          enabled: nextEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Could not update Messenger AI auto-replies.', 'error');
        return;
      }
      onUpdateWorkspace((prev) => ({
        ...prev,
        integrations: prev.integrations.map((i) =>
          i.channel === 'messenger' ? { ...i, aiAutoReplyEnabled: nextEnabled } : i
        ),
      }));
      onToast(
        nextEnabled
          ? language === 'ar'
            ? 'تم تفعيل الرد التلقائي بالذكاء الاصطناعي على مسنجر.'
            : 'Messenger AI auto-replies enabled.'
          : language === 'ar'
          ? 'تم إيقاف الرد التلقائي على مسنجر.'
          : 'Messenger AI auto-replies disabled.',
        'info'
      );
    } finally {
      setTogglingGlobalAi(false);
    }
  };

  const handleCancelAiSuggestion = () => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setGeneratingAi(false);
  };

  const handleGenerateAiSuggestion = async () => {
    if (!activeConv) return;
    const lastCustomerMsg =
      [...activeConv.messages].reverse().find((m) => m.senderType === 'customer')?.text ||
      activeConv.lastMessage;

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setGeneratingAi(true);

    try {
      const headers = await authHeaders();
      let metaExplanation = '';
      let metaProviderId: AiProviderId | 'platform_ai' = 'platform_ai';

      const result = await streamSseEndpoint<
        { providerId?: string; explanation?: string },
        {
          ok?: boolean;
          text?: string;
          explanation?: string;
          providerId?: string;
          model?: string;
          totalTokens?: number;
          error?: string;
        }
      >({
        url: '/api/ai/reply/stream',
        headers,
        signal: controller.signal,
        body: {
          businessId: workspace.business.id,
          customerMessage: lastCustomerMsg,
          language,
          products: workspace.products,
          knowledge: workspace.knowledge,
          aiSettings: workspace.aiSettings,
          providers: workspace.aiProviders,
          deliveryAreas: workspace.business.deliveryAreas,
          useCustomStoreProvider: Boolean(workspace.business.customAiOverrideEnabled),
          requestType: 'suggested_reply',
        },
        onMeta: (meta) => {
          if (meta.explanation) metaExplanation = meta.explanation;
          if (meta.providerId) metaProviderId = meta.providerId as AiProviderId | 'platform_ai';
        },
        onToken: (_delta, fullText) => {
          setComposerText(fullText);
        },
      });

      if (controller.signal.aborted) return;

      const replyText = (result.text || result.donePayload?.text || '').trim();
      if (!result.ok || !replyText) {
        onToast(
          result.error ||
            result.donePayload?.error ||
            (language === 'ar'
              ? 'تم إيقاف الردود التلقائية مؤقتاً — يمكنك الرد يدوياً أدناه.'
              : 'AI service temporarily paused — manual replies remain available.'),
          'error'
        );
        return;
      }

      setSuggestedReply({
        text: replyText,
        explanation: result.donePayload?.explanation || metaExplanation,
        providerId: result.donePayload?.providerId || metaProviderId,
      });
      setComposerText(replyText);
      onUpdateWorkspace((prev) => ({
        ...prev,
        aiUsageRecords: [
          {
            id: `use_${Date.now()}`,
            businessId: prev.business.id,
            providerId: (result.donePayload?.providerId as AiProviderId | 'platform_ai') || metaProviderId,
            model: result.donePayload?.model || 'platform-managed',
            requestType: 'suggested_reply',
            success: true,
            rateLimited: false,
            totalTokens: result.donePayload?.totalTokens,
            createdAt: new Date().toISOString(),
          },
          ...prev.aiUsageRecords,
        ],
      }));
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      onToast(
        language === 'ar' ? 'حدث خطأ في الاتصال بالخادم.' : 'Server connection error.',
        'error'
      );
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setGeneratingAi(false);
    }
  };

  const handleToggleVoiceComposer = async () => {
    if (recordingVoice) {
      const rec = recorderRef.current;
      recorderRef.current = null;
      setRecordingVoice(false);
      if (!rec) return;
      setTranscribingVoice(true);
      try {
        const captured = await rec.stop();
        const headers = await authHeaders();
        const res = await transcribeVoiceAudio({
          audioBase64: captured.audioBase64,
          mimeType: captured.mimeType,
          businessId: workspace.business.id,
          languageHint: language,
          headers,
        });
        if (!res.ok || !res.text) {
          onToast(res.error || 'Voice transcription failed.', 'error');
          return;
        }
        const appended = res.normalizedText || res.text;
        setComposerText((prev) => (prev ? `${prev} ${appended}` : appended));
        setVoiceWarning(
          res.lowConfidence
            ? language === 'ar'
              ? 'يرجى مراجعة النص المستخرج من الصوت قبل الإرسال.'
              : 'Low voice confidence — please review the text before sending.'
            : null
        );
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
      setVoiceWarning(null);
      recorderRef.current = await startVoiceRecorder();
      setRecordingVoice(true);
    } catch (err: unknown) {
      onToast(
        err instanceof Error
          ? err.message
          : language === 'ar'
          ? 'تعذر الوصول للميكروفون.'
          : 'Microphone permission denied.',
        'error'
      );
    }
  };

  const handlePlayMessageTts = async (msgId: string, text: string) => {
    if (playingMessageId === msgId) {
      ttsRef.current?.stop();
      ttsRef.current = null;
      setPlayingMessageId(null);
      return;
    }
    ttsRef.current?.stop();
    setPlayingMessageId(msgId);
    try {
      const headers = await authHeaders();
      const handle = await playTextToSpeech({
        text,
        language,
        businessId: workspace.business.id,
        headers,
        onEnded: () => {
          setPlayingMessageId((curr) => (curr === msgId ? null : curr));
        },
      });
      ttsRef.current = handle;
    } catch (err: unknown) {
      setPlayingMessageId(null);
      onToast(err instanceof Error ? err.message : 'Speech playback unavailable.', 'error');
    }
  };

  const handleSaveAiCorrection = async () => {
    if (!activeConv || !suggestedReply || !composerText.trim()) return;
    if (composerText.trim() === suggestedReply.text.trim()) return;
    const lastCustomerMessage =
      [...activeConv.messages].reverse().find((m) => m.senderType === 'customer')?.text ||
      activeConv.lastMessage;
    if (!lastCustomerMessage.trim()) {
      onToast(
        language === 'ar'
          ? 'لا يوجد سؤال عميل مرتبط بهذا الرد.'
          : 'No customer question is linked to this reply.',
        'error'
      );
      return;
    }
    setSavingCorrection(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/ai/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId: workspace.business.id,
          customerMessage: lastCustomerMessage,
          aiReply: suggestedReply.text,
          correctedReply: composerText.trim(),
          category: 'wrong_answer',
          conversationId: activeConv.id,
          providerId: suggestedReply.providerId,
          source: 'inbox',
          applyToKnowledge: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onToast(data.error || (language === 'ar' ? 'تعذر حفظ التصحيح.' : 'Could not save correction.'), 'error');
        return;
      }
      onToast(
        language === 'ar'
          ? 'تم حفظ التصحيح وتطبيقه على ردود الذكاء لهذا المتجر.'
          : 'Correction saved and applied to this store AI answers.',
        'success'
      );
    } catch {
      onToast(language === 'ar' ? 'تعذر الاتصال بالخادم.' : 'Could not reach the server.', 'error');
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleSendMessage = async () => {
    if (!activeConv || !composerText.trim()) return;
    setSending(true);
    const integration = workspace.integrations.find((i) => i.channel === activeConv.channel);
    const cleanText = composerText.trim();
    const senderType: Message['senderType'] =
      composerMode === 'internal_note'
        ? 'internal_note'
        : suggestedReply && composerText === suggestedReply.text
        ? 'ai'
        : 'human';

    let deliveryStatus: Message['deliveryStatus'] = 'pending';
    let deliveryError: string | undefined;
    let serverReturnedMsg: Message | undefined;

    if (
      composerMode === 'reply' &&
      isCloudAuth &&
      (integration?.status === 'connected' || integration?.status === 'error')
    ) {
      try {
        const headers = await authHeaders();
        const res = await fetch(`/api/integrations/${activeConv.channel}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({
            businessId: workspace.business.id,
            recipientId:
              activeConv.externalParticipantId ||
              activeConv.customerPhone ||
              activeConv.customerId,
            conversationId: activeConv.id,
            text: cleanText,
            senderType: senderType === 'ai' ? 'ai' : 'human',
            providerUsed: suggestedReply?.providerId,
            explanation: suggestedReply?.explanation,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (data.message) {
          serverReturnedMsg = data.message as Message;
        }
        if (!res.ok || !data.ok) {
          deliveryStatus = 'failed';
          const errMsg = String(data.error || 'Message delivery failed.');
          deliveryError = errMsg;
          onToast(errMsg, 'error');
        } else {
          deliveryStatus = 'sent';
        }
      } catch {
        deliveryStatus = 'failed';
        deliveryError = 'Network error while sending channel message.';
        onToast(deliveryError, 'error');
      }
    }

    const newMsg: Message = serverReturnedMsg || {
      id: `msg_${Date.now()}`,
      businessId: workspace.business.id,
      conversationId: activeConv.id,
      senderType,
      text: cleanText,
      deliveryStatus,
      deliveryError,
      providerUsed: suggestedReply?.providerId,
      explanation: suggestedReply?.explanation,
      createdAt: new Date().toISOString(),
    };

    onUpdateWorkspace((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === activeConv.id
          ? {
              ...c,
              lastMessage:
                composerMode === 'internal_note' ? c.lastMessage : newMsg.text,
              lastError: deliveryError,
              messages: [...c.messages, newMsg],
              updatedAt: new Date().toISOString(),
            }
          : c
      ),
    }));

    setComposerText('');
    setSuggestedReply(null);
    setSending(false);
  };

  const toggleAiPaused = () => {
    if (!activeConv) return;
    const nextPaused = !activeConv.aiPaused;
    onUpdateWorkspace((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === activeConv.id ? { ...c, aiPaused: nextPaused } : c
      ),
    }));
    if (isCloudAuth && activeConv.channel === 'messenger') {
      void authHeaders().then((headers) =>
        fetch(
          `/api/integrations/messenger/conversations/${encodeURIComponent(
            activeConv.id
          )}/ai-pause`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({
              businessId: workspace.business.id,
              aiPaused: nextPaused,
            }),
          }
        ).catch(() => {})
      );
    }
  };

  const handleRetryMessengerAi = async () => {
    if (!activeConv) return;
    setRetryingAi(true);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/conversations/${encodeURIComponent(activeConv.id)}/retry-ai`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ businessId: workspace.business.id }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyReplied?: boolean;
        error?: string;
        conversation?: Conversation;
      };
      if (data.conversation) {
        const updatedConv = data.conversation;
        onUpdateWorkspace((prev) => ({
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.id === updatedConv.id ? updatedConv : c
          ),
        }));
      }
      if (!res.ok || !data.ok) {
        const rawError = data.error || '';
        onToast(
          /already in progress/i.test(rawError)
            ? language === 'ar'
              ? 'معالجة الرد التلقائي قيد التنفيذ بالفعل. انتظر قليلاً.'
              : 'The automatic reply is already being processed. Please wait.'
            : rawError ||
                (language === 'ar'
                  ? 'تعذر إرسال الرد التلقائي الآن. حاول مرة أخرى.'
                  : 'Could not send the automatic reply now. Try again.'),
          'error'
        );
        return;
      }
      onToast(
        data.alreadyReplied
          ? language === 'ar'
            ? 'هذه المحادثة تم الرد عليها بالفعل.'
            : 'This conversation already has a reply.'
          : language === 'ar'
          ? 'تم توليد الرد وإرساله للعميل عبر مسنجر.'
          : 'AI reply generated and sent to the customer on Messenger.',
        'success'
      );
    } catch {
      onToast(
        language === 'ar' ? 'تعذر الاتصال بالخادم.' : 'Could not reach the server.',
        'error'
      );
    } finally {
      setRetryingAi(false);
    }
  };

  const toggleResolve = () => {
    if (!activeConv) return;
    const nextStatus = activeConv.status === 'resolved' ? 'open' : 'resolved';
    onUpdateWorkspace((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === activeConv.id ? { ...c, status: nextStatus } : c
      ),
    }));
  };

  const handleCreateDraftOrderFromChat = () => {
    if (!activeConv) return;
    const extracted = extractOrderDraftFromConversation(
      activeConv,
      workspace.products,
      workspace.business.deliveryAreas,
      language
    );
    setLastExtraction(extracted);

    // Prefer the server-maintained draft: prices, quantity and corrections are
    // computed from the real catalog and persisted with the conversation.
    const serverDraft = activeConv.orderDraft;
    const matchedProductID = serverDraft?.productId || extracted.matchedProduct?.id;
    const matchedProduct = matchedProductID
      ? workspace.products.find((p) => p.id === matchedProductID) || extracted.matchedProduct
      : extracted.matchedProduct;
    const quantity = serverDraft?.quantity || extracted.quantity;
    const unitPrice = serverDraft
      ? serverDraft.unitPrice
      : matchedProduct
      ? matchedProduct.salePrice && matchedProduct.salePrice > 0
        ? matchedProduct.salePrice
        : matchedProduct.price
      : 0;
    const fee = serverDraft ? serverDraft.deliveryFee : extracted.deliveryFee;
    const subtotal = serverDraft ? serverDraft.subtotal : extracted.subtotal;
    const total = serverDraft ? serverDraft.total : extracted.total;
    const variant = serverDraft?.variant || extracted.variant;
    const customerName = serverDraft?.customerName || activeConv.customerName;
    const phone = serverDraft?.phone || extracted.phone;
    const address = serverDraft?.address || extracted.addressHint;
    const wilaya = serverDraft?.wilaya || extracted.matchedArea?.name || '';
    const missingFields = serverDraft ? serverDraft.missingFields : extracted.missingFields;
    const items = matchedProduct
      ? [
          {
            productId: matchedProduct.id,
            productName: matchedProduct.name,
            sku: matchedProduct.sku,
            quantity,
            variant,
            unitPrice,
          },
        ]
      : [];

    const draftCheck = validateOrderDraftForSave({
      customerName,
      items,
      subtotal,
      deliveryFee: fee,
      total,
    });
    if (!draftCheck.valid) {
      onToast(draftCheck.errors[0] || 'Invalid draft order data.', 'error');
      return;
    }

    // Prevent duplicate orders: an open draft for the same conversation is updated in place.
    const existingDraftOrder = workspace.orders.find(
      (o) =>
        o.conversationId === activeConv.id &&
        ['new', 'collecting_info', 'awaiting_confirmation', 'ready_for_approval'].includes(o.status)
    );
    const code = existingDraftOrder?.orderCode || `OP-${1044 + workspace.orders.length}`;
    const missingNote =
      missingFields.length > 0
        ? language === 'ar'
          ? `تنبيه — حقول ناقصة للمراجعة: ${missingFields.join('، ')}`
          : `Missing info to confirm: ${missingFields.join(', ')}`
        : language === 'ar'
        ? 'تم استخراج البيانات من المحادثة — جاهزة لمراجعة وموافقة المالك.'
        : 'Extracted from conversation — ready for owner review & approval.';

    const nowIso = new Date().toISOString();
    const draftOrderId =
      existingDraftOrder?.id || `ord_conv_${activeConv.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    const draftOrderCreatedAt = existingDraftOrder?.createdAt || nowIso;
    const orderBase = {
      businessId: workspace.business.id,
      orderCode: code,
      customerId: activeConv.customerId,
      customerName,
      phone,
      address,
      wilaya,
      channel: activeConv.channel,
      items,
      subtotal,
      deliveryFee: fee,
      total,
      status: 'ready_for_approval' as const,
      conversationId: activeConv.id,
      aiExtracted: true,
      aiConfidenceNote: missingNote,
      updatedAt: nowIso,
    };
    const savedDraftOrder: Order = {
      ...orderBase,
      id: draftOrderId,
      createdAt: draftOrderCreatedAt,
    };

    onUpdateWorkspace((prev) => ({
      ...prev,
      orders: existingDraftOrder
        ? prev.orders.map((o) =>
            o.id === existingDraftOrder.id ? { ...o, ...orderBase, orderCode: o.orderCode, createdAt: o.createdAt } : o
          )
        : [savedDraftOrder, ...prev.orders],
    }));
    if (isSupabaseConfigured()) {
      void upsertOrderInSupabase(workspace.business.id, savedDraftOrder).catch(() => {});
    }
    onToast(
      existingDraftOrder
        ? language === 'ar'
          ? `تم تحديث مسودة الطلب ${code} بدل إنشاء طلب مكرر.`
          : `Order draft ${code} updated instead of creating a duplicate.`
        : missingFields.length > 0
        ? language === 'ar'
          ? `تم إنشاء مسودة ${code} مع رصد حقول ناقصة للمتابعة.`
          : `Draft ${code} created (${missingFields.length} missing field(s) flagged).`
        : language === 'ar'
        ? `تم إنشاء مسودة الطلب ${code} بانتظار موافقتك.`
        : `Order draft ${code} created and queued for approval.`,
      existingDraftOrder || missingFields.length > 0 ? 'info' : 'success'
    );
  };

  return (
    <div className="space-y-4" data-tour-id="inbox-workspace">
      <div
        className={`flex-wrap items-center justify-between gap-3 ${
          mobilePane === 'list' ? 'flex' : 'hidden lg:flex'
        }`}
      >
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.inbox}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'إدارة رسائل إنستغرام وواتساب ومسنجر مع ردود مقترحة من الموظف الذكي'
              : 'Unified Instagram, WhatsApp & Messenger workspace with AI suggestions'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isCloudAuth && onRefreshInbox && (
            <Button
              size="sm"
              variant="secondary"
              loading={refreshingInbox}
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={async () => {
                setRefreshingInbox(true);
                try {
                  await onRefreshInbox();
                } finally {
                  setRefreshingInbox(false);
                }
              }}
            >
              {language === 'ar' ? 'تحديث الرسائل' : 'Refresh'}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('inbox')}
          >
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      {/* Live Messenger Connection & AI Toggle Bar */}
      {isCloudAuth &&
        messengerIntegration &&
        messengerIntegration.status !== 'disconnected' && (
          <Card padding="sm" className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs min-w-0">
              <Facebook className="w-4 h-4 text-[#1877F2] shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {messengerIntegration.accountName || 'Facebook Page'}
                </span>
                <span className="text-[#667085] dark:text-[#A8B3C7] ms-2">
                  ·{' '}
                  {messengerIntegration.tokenStatus === 'expired'
                    ? language === 'ar'
                      ? 'الرمز منتهي — أعد الربط من صفحة التكاملات'
                      : 'Token expired — reconnect in Integrations'
                    : messengerIntegration.lastError
                    ? messengerIntegration.lastError
                    : language === 'ar'
                    ? 'متصل عبر Meta Messenger'
                    : 'Connected via Meta Messenger'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar' ? 'ردود الذكاء على مسنجر:' : 'Messenger AI Replies:'}
              </span>
              <Button
                size="sm"
                variant={
                  messengerIntegration.aiAutoReplyEnabled !== false ? 'primary' : 'outline'
                }
                loading={togglingGlobalAi}
                onClick={() => void handleToggleMessengerGlobalAi()}
              >
                {messengerIntegration.aiAutoReplyEnabled !== false
                  ? language === 'ar'
                    ? 'مفعّل'
                    : 'Enabled'
                  : language === 'ar'
                  ? 'معطّل'
                  : 'Disabled'}
              </Button>
            </div>
          </Card>
        )}

      {/* 3-column Unified Inbox (desktop) / Focused Pane Switcher (mobile) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:min-h-[620px]">
        {/* Left: Conversation List */}
        <Card
          className={`lg:col-span-3 flex-col max-h-[640px] ${
            mobilePane === 'list' ? 'flex' : 'hidden'
          } lg:flex`}
          padding="none"
        >
          <div className="p-3.5 border-b border-[#E5E7EB] dark:border-[#263247] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#667085] absolute top-1/2 -translate-y-1/2 ltr:left-3 rtl:right-3 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.common.search}
                aria-label={t.common.search}
                className="w-full h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] ltr:pl-9 ltr:pr-3 rtl:pr-9 rtl:pl-3 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'instagram', 'whatsapp', 'messenger'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-lg cursor-pointer ${
                    channelFilter === ch
                      ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                      : 'text-[#667085] dark:text-[#A8B3C7] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]'
                  }`}
                >
                  {ch === 'all' ? t.common.all : t.channels[ch]}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setUnreadOnly(!unreadOnly)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-lg cursor-pointer ${
                  unreadOnly
                    ? 'bg-[#214FD8] text-white'
                    : 'text-[#667085] dark:text-[#A8B3C7] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]'
                }`}
              >
                {language === 'ar' ? 'غير مقروءة' : 'Unread'}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#E5E7EB] dark:divide-[#263247]">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#667085]">{t.common.empty}</div>
            ) : (
              filteredConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => handleSelectConversation(conv.id)}
                  className={`w-full text-start p-3.5 transition-colors cursor-pointer ${
                    activeConv?.id === conv.id
                      ? 'bg-[#EEF3FF]/70 dark:bg-[#214FD8]/10'
                      : 'hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#121A2D] dark:text-[#F8FAFC] truncate">
                      {conv.customerName}
                    </span>
                    {conv.unreadCount > 0 && (
                      <span className="font-mono-num text-[11px] font-bold text-[#214FD8]">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                    {t.channels[conv.channel]} · {t.statuses[conv.status]}
                  </div>
                  <p className="text-xs text-[#667085] dark:text-[#A8B3C7] truncate mt-1">
                    {conv.lastMessage}
                  </p>
                </button>
              ))
            )}
          </div>
        </Card>

        {/* Middle: Messages Stream + Composer */}
        <Card
          className={`lg:col-span-6 flex-col min-h-[420px] max-h-[640px] ${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex`}
          padding="none"
        >
          {!activeConv ? (
            <EmptyState
              icon={<Bot className="w-6 h-6" />}
              title={t.common.empty}
              description={
                language === 'ar'
                  ? 'اختر محادثة من القائمة لعرضها والرد عليها.'
                  : 'Select a conversation from the list to view messages.'
              }
            />
          ) : (
            <>
              <div className="px-3 sm:px-4 py-3 border-b border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    aria-label={language === 'ar' ? 'الرجوع للمحادثات' : 'Back to conversations'}
                    className="lg:hidden w-9 h-9 shrink-0 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] cursor-pointer"
                  >
                    {language === 'ar' ? (
                      <ArrowRight className="w-4 h-4" />
                    ) : (
                      <ArrowLeft className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC] truncate">
                      {activeConv.customerName}
                    </div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7] truncate">
                      {t.channels[activeConv.channel]}
                      {activeDialect ? (
                        <>
                          {' · '}
                          <span className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                            {activeDialect.dialect === 'darija'
                              ? language === 'ar'
                                ? 'دارجة جزائرية'
                                : 'Algerian Darija'
                              : activeDialect.dialect === 'arabizi'
                              ? 'Arabizi'
                              : activeDialect.dialect === 'arabic_msa'
                              ? language === 'ar'
                                ? 'عربية فصحى'
                                : 'Arabic MSA'
                              : activeDialect.dialect === 'french'
                              ? 'Français'
                              : 'English'}
                          </span>
                        </>
                      ) : null}{' '}
                      ·{' '}
                      {activeConv.aiPaused
                        ? language === 'ar'
                          ? 'الذكاء متوقف مؤقتاً'
                          : 'AI Paused'
                        : language === 'ar'
                        ? 'الذكاء نشط'
                        : 'AI Active'}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="lg:hidden"
                    icon={<UserCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => setMobilePane('info')}
                  >
                    {language === 'ar' ? 'ملف العميل' : 'Customer'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={toggleAiPaused}>
                    {activeConv.aiPaused ? (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        {language === 'ar' ? 'استئناف الذكاء' : 'Resume AI'}
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        {language === 'ar' ? 'إيقاف الذكاء' : 'Pause AI'}
                      </>
                    )}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={toggleResolve}>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {activeConv.status === 'resolved'
                      ? language === 'ar'
                        ? 'إعادة فتح'
                        : 'Reopen'
                      : language === 'ar'
                      ? 'إنهاء المحادثة'
                      : 'Resolve'}
                  </Button>
                </div>
              </div>

              <div className="flex-1 p-3 sm:p-4 space-y-3 overflow-y-auto min-h-[200px] lg:max-h-[420px]">
                {activeConv.messages.map((m) => {
                  const isCustomer = m.senderType === 'customer';
                  const isNote = m.senderType === 'internal_note';
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${
                        isCustomer ? 'items-start' : 'items-end'
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          isNote
                            ? 'bg-[#FEF3C7] dark:bg-[#F5A623]/20 text-[#92400E] dark:text-[#FCD34D] border border-[#F5A623]/30'
                            : isCustomer
                            ? 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#121A2D] dark:text-[#F8FAFC]'
                            : 'bg-[#121A2D] dark:bg-[#214FD8] text-white'
                        }`}
                      >
                        <div className="text-[11px] opacity-75 mb-1 font-medium">
                          {isNote
                            ? language === 'ar'
                              ? 'ملاحظة داخلية للفريق'
                              : 'Internal Note'
                            : isCustomer
                            ? activeConv.customerName
                            : m.senderType === 'ai'
                            ? language === 'ar'
                              ? 'الموظف الذكي'
                              : 'AI Employee'
                            : language === 'ar'
                            ? 'رد يدوي'
                            : 'Human Agent'}
                        </div>
                        <p className="whitespace-pre-wrap">{m.text}</p>
                        {m.mediaType === 'audio' && (
                          <div className="mt-2 space-y-1">
                            {m.mediaUrl && (
                              <audio
                                controls
                                preload="none"
                                src={m.mediaUrl}
                                className="w-full max-w-[240px] h-8"
                              />
                            )}
                            <div className="text-[10px] opacity-80">
                              {m.transcriptionStatus === 'transcribed'
                                ? language === 'ar'
                                  ? '✓ تم تفريغ الرسالة الصوتية تلقائياً'
                                  : '✓ Voice note transcribed automatically'
                                : m.transcriptionStatus === 'failed'
                                ? language === 'ar'
                                  ? '⚠ تعذر التفريغ التلقائي — راجع النص أعلاه'
                                  : '⚠ Auto-transcription failed — check the text above'
                                : language === 'ar'
                                ? 'التفريغ التلقائي غير متاح حالياً'
                                : 'Auto-transcription unavailable'}
                            </div>
                          </div>
                        )}
                        {m.imageUrl && (
                          <img
                            src={m.imageUrl}
                            alt={language === 'ar' ? 'صورة المنتج' : 'Product photo'}
                            className="mt-2 rounded-lg max-h-40 object-cover border border-white/20"
                          />
                        )}
                      </div>
                      <div className="text-[10px] text-[#667085] dark:text-[#A8B3C7] mt-1 px-1 flex items-center gap-2">
                        <span className="font-mono-num">
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span
                          className={
                            m.deliveryStatus === 'failed' ? 'text-[#E5484D] font-semibold' : ''
                          }
                        >
                          · {m.deliveryStatus}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handlePlayMessageTts(m.id, m.text)}
                          className="inline-flex items-center gap-1 hover:text-[#214FD8] cursor-pointer"
                          title={
                            playingMessageId === m.id
                              ? language === 'ar'
                                ? 'إيقاف الصوت'
                                : 'Stop Audio'
                              : language === 'ar'
                              ? 'استماع'
                              : 'Listen'
                          }
                        >
                          {playingMessageId === m.id ? (
                            <Square className="w-3 h-3 text-[#214FD8]" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      {m.deliveryError && (
                        <div className="text-[10px] text-[#E5484D] mt-0.5 px-1 max-w-[85%]">
                          {m.deliveryError}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Messenger auto-reply failure banner with retry */}
              {activeConv.channel === 'messenger' &&
                activeConv.lastError &&
                activeConv.messages[activeConv.messages.length - 1]?.senderType === 'customer' && (
                  <div className="mx-4 mb-2 p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2 text-[#E5484D] min-w-0">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-semibold">
                          {language === 'ar'
                            ? 'لم يُرسل الرد التلقائي لهذه الرسالة بعد'
                            : 'The automatic reply was not sent for this message yet'}
                        </div>
                        <div className="text-[11px] break-words opacity-90">
                          {String(activeConv.lastError || '').split(' — التفصيل:')[0]}
                        </div>
                        {activeErrorDetail && (
                          <div className="text-[11px] mt-1 break-words font-medium text-[#B42318] dark:text-[#FDA29B]">
                            {language === 'ar' ? 'السبب الفعلي: ' : 'Actual reason: '}
                            {activeErrorDetail}
                          </div>
                        )}
                        {activeConv.autoReplyNextAttemptAt &&
                          new Date(activeConv.autoReplyNextAttemptAt).getTime() > Date.now() && (
                            <div className="text-[11px] mt-1 font-medium text-[#92400E] dark:text-[#FCD34D]">
                              {language === 'ar'
                                ? `إعادة المحاولة التلقائية مجدولة (محاولة ${activeConv.autoReplyRetries || 1} من ${MESSENGER_MAX_AUTO_REPLIES})…`
                                : `Automatic retry scheduled (attempt ${activeConv.autoReplyRetries || 1} of ${MESSENGER_MAX_AUTO_REPLIES})…`}
                            </div>
                          )}
                        {activeConv.processingStep === 'failed' && (
                          <div className="text-[11px] mt-1 font-medium text-[#92400E] dark:text-[#FCD34D]">
                            {language === 'ar'
                              ? `توقفت المحاولات التلقائية بعد ${MESSENGER_MAX_AUTO_REPLIES} محاولات. يمكنك الضغط على «إعادة إرسال الرد بالذكاء».`
                              : `Automatic retries stopped after ${MESSENGER_MAX_AUTO_REPLIES} attempts. You can press Retry AI reply.`}
                          </div>
                        )}
                        <details className="mt-1 text-[10px] opacity-80">
                          <summary className="cursor-pointer select-none">
                            {language === 'ar' ? 'التفاصيل (للإدارة)' : 'Details (admins)'}
                          </summary>
                          <pre className="whitespace-pre-wrap break-words mt-1 max-h-32 overflow-auto">
                            {activeConv.lastError}
                          </pre>
                        </details>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={retryingAi}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => void handleRetryMessengerAi()}
                    >
                      {language === 'ar' ? 'إعادة إرسال الرد بالذكاء' : 'Retry AI reply'}
                    </Button>
                  </div>
                )}

              {/* Messenger processing-in-progress / interrupted banner */}
              {activeConv.channel === 'messenger' &&
                !activeConv.lastError &&
                activeConv.processingStep &&
                activeConv.processingStep !== 'completed' &&
                activeConv.messages[activeConv.messages.length - 1]?.senderType === 'customer' && (
                  <div className="mx-4 mb-2 p-3 rounded-xl bg-[#FFF7ED] dark:bg-[#2A1F0F] border border-[#F5A623]/40 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2 text-[#92400E] dark:text-[#FCD34D] min-w-0">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-semibold">
                          {language === 'ar'
                            ? 'معالجة الرد التلقائي قيد التنفيذ أو انقطعت'
                            : 'Automatic reply processing is in progress or was interrupted'}
                        </div>
                        <div className="text-[11px] break-words opacity-90">
                          {language === 'ar' ? 'آخر خطوة: ' : 'Last step: '}
                          {activeConv.processingStep}
                          {activeConv.processingUpdatedAt
                            ? ` · ${new Date(activeConv.processingUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                            : ''}
                        </div>
                        {(activeConv.processingError || activeErrorDetail) && (
                          <div className="text-[11px] mt-1 break-words font-medium text-[#B42318] dark:text-[#FDA29B]">
                            {language === 'ar' ? 'السبب الفعلي: ' : 'Actual reason: '}
                            {activeConv.processingError || activeErrorDetail}
                          </div>
                        )}
                        {activeConv.autoReplyNextAttemptAt && (
                          <div className="text-[11px] mt-1 opacity-90">
                            {language === 'ar'
                              ? `حماية تلقائية: ستتم إعادة المحاولة تلقائياً (محاولة ${activeConv.autoReplyRetries || 1} من ${MESSENGER_MAX_AUTO_REPLIES}) إن لم يبدأ الرد.`
                              : `Automatic protection: the reply is retried automatically (attempt ${activeConv.autoReplyRetries || 1} of ${MESSENGER_MAX_AUTO_REPLIES}) if it does not start.`}
                          </div>
                        )}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={retryingAi}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => void handleRetryMessengerAi()}
                    >
                      {language === 'ar' ? 'إعادة إرسال الرد بالذكاء' : 'Retry AI reply'}
                    </Button>
                  </div>
                )}

              {/* AI Suggested Reply Banner */}
              {suggestedReply && (
                <div className="mx-4 mb-2 p-3 rounded-xl bg-[#EEF3FF] dark:bg-[#214FD8]/15 border border-[#214FD8]/30 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#214FD8]">
                      {language === 'ar'
                        ? 'رد مقترح من الموظف الذكي'
                        : 'Suggested AI Reply'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handlePlayMessageTts('suggested_reply', suggestedReply.text)
                        }
                        className="inline-flex items-center gap-1 text-[#121A2D] dark:text-white underline cursor-pointer"
                      >
                        {playingMessageId === 'suggested_reply' ? (
                          <Square className="w-3 h-3" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        {playingMessageId === 'suggested_reply'
                          ? language === 'ar'
                            ? 'إيقاف'
                            : 'Stop'
                          : language === 'ar'
                          ? 'استماع'
                          : 'Listen'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowExplanation(!showExplanation)}
                        className="inline-flex items-center gap-1 text-[#121A2D] dark:text-white underline cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" />
                        {language === 'ar' ? 'شرح الرد' : 'Explain'}
                      </button>
                      <button
                        type="button"
                        onClick={handleGenerateAiSuggestion}
                        className="inline-flex items-center gap-1 text-[#121A2D] dark:text-white underline cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {language === 'ar' ? 'إعادة التوليد' : 'Regenerate'}
                      </button>
                      {composerText.trim() && composerText.trim() !== suggestedReply.text.trim() && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={savingCorrection}
                          onClick={() => void handleSaveAiCorrection()}
                        >
                          {language === 'ar' ? 'حفظ كتصحيح للذكاء' : 'Save as AI Correction'}
                        </Button>
                      )}
                    </div>
                  </div>
                  {showExplanation && suggestedReply.explanation && (
                    <p className="text-[#667085] dark:text-[#A8B3C7]">
                      {suggestedReply.explanation}
                    </p>
                  )}
                </div>
              )}

              {/* Composer */}
              <div className="p-3.5 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setComposerMode('reply')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                        composerMode === 'reply'
                          ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                          : 'text-[#667085]'
                      }`}
                    >
                      {language === 'ar' ? 'رد للعميل' : 'Customer Reply'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('internal_note')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                        composerMode === 'internal_note'
                          ? 'bg-[#F5A623] text-white'
                          : 'text-[#667085]'
                      }`}
                    >
                      {language === 'ar' ? 'ملاحظة داخلية' : 'Internal Note'}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    {generatingAi && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Square className="w-3.5 h-3.5 text-[#E5484D]" />}
                        onClick={handleCancelAiSuggestion}
                      >
                        {t.common.cancel}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      loading={generatingAi}
                      icon={<Sparkles className="w-3.5 h-3.5 text-[#214FD8]" />}
                      onClick={handleGenerateAiSuggestion}
                    >
                      {language === 'ar' ? 'توليد رد مقترح بالذكاء' : 'Generate AI Reply'}
                    </Button>
                  </div>
                </div>

                {voiceWarning && (
                  <div className="px-3 py-1.5 rounded-lg bg-[#FEF3C7] dark:bg-[#F5A623]/15 text-[#92400E] dark:text-[#FCD34D] text-[11px]">
                    {voiceWarning}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    rows={2}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    placeholder={
                      composerMode === 'internal_note'
                        ? language === 'ar'
                          ? 'اكتب ملاحظة خاصة لفريق العمل...'
                          : 'Write internal team note...'
                        : language === 'ar'
                        ? 'اكتب ردك هنا أو ولّد رداً مقترحاً...'
                        : 'Type your reply or generate an AI suggestion...'
                    }
                    className="flex-1 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
                  />
                  <div className="flex sm:flex-col justify-end gap-2">
                    <Button
                      type="button"
                      variant={recordingVoice ? 'danger' : 'outline'}
                      loading={transcribingVoice}
                      onClick={() => void handleToggleVoiceComposer()}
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
                    <Button
                      variant="primary"
                      loading={sending}
                      disabled={!composerText.trim()}
                      onClick={handleSendMessage}
                      icon={<Send className="w-4 h-4" />}
                    >
                      {language === 'ar' ? 'إرسال' : 'Send'}
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </Card>

        {/* Right: Customer Info & Quick Actions */}
        <Card
          className={`lg:col-span-3 space-y-4 ${
            mobilePane === 'info' ? 'block' : 'hidden'
          } lg:block`}
          padding="md"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'ملف العميل والتحكم' : 'Customer & Actions'}
            </h2>
            <button
              type="button"
              onClick={() => setMobilePane('chat')}
              className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-[#214FD8] cursor-pointer"
            >
              {language === 'ar' ? (
                <ArrowRight className="w-3.5 h-3.5" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5" />
              )}
              <span>{language === 'ar' ? 'رجوع للمحادثة' : 'Back to Chat'}</span>
            </button>
          </div>
          {activeConv ? (
            <div className="space-y-4 text-xs">
              <div>
                <div className="text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'الاسم الكامل' : 'Customer'}
                </div>
                <div className="text-sm font-semibold text-[#121A2D] dark:text-[#F8FAFC] mt-0.5">
                  {activeConv.customerName}
                </div>
              </div>
              <div>
                <div className="text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'الهاتف' : 'Phone'}
                </div>
                <div className="font-mono-num text-sm font-medium mt-0.5">
                  {activeCustomer?.phone || activeConv.customerPhone || '—'}
                </div>
              </div>
              <div>
                <div className="text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'إجمالي الإنفاق المؤكد' : 'Confirmed Spending'}
                </div>
                <div className="font-mono-num text-sm font-bold text-[#16A36A] mt-0.5">
                  {(activeCustomer?.confirmedSpending ?? 0).toLocaleString()} {workspace.business.currency}
                </div>
              </div>

              <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2">
                <label className="block text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'تعيين لموظف' : 'Assign Team Member'}
                </label>
                <select
                  value={activeConv.assignedMemberId || ''}
                  onChange={(e) => {
                    const memberId = e.target.value;
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === activeConv.id ? { ...c, assignedMemberId: memberId } : c
                      ),
                    }));
                  }}
                  className="w-full h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3 text-xs"
                >
                  <option value="">{language === 'ar' ? 'غير معين' : 'Unassigned'}</option>
                  {workspace.teamMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </div>

              {activeConv.orderDraft && (
                <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {activeConv.orderDraft.readyForApproval ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16A36A] shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#F5A623] shrink-0" />
                    )}
                    <span>
                      {language === 'ar'
                        ? 'مسودة الطلب المحفوظة من الذكاء الاصطناعي'
                        : language === 'fr'
                        ? 'Brouillon de commande enregistré par l’IA'
                        : 'AI-saved order draft'}
                    </span>
                  </div>
                  <div className="text-[#667085] dark:text-[#A8B3C7]">
                    {activeConv.orderDraft.productName}
                    {activeConv.orderDraft.sku ? ` (${activeConv.orderDraft.sku})` : ''} ×{' '}
                    {activeConv.orderDraft.quantity}
                    {activeConv.orderDraft.variant ? ` · ${activeConv.orderDraft.variant}` : ''}
                    {' · '}
                    <span className="font-mono-num font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                      {activeConv.orderDraft.total} {workspace.business.currency}
                    </span>
                  </div>
                  {(activeConv.orderDraft.customerName ||
                    activeConv.orderDraft.phone ||
                    activeConv.orderDraft.wilaya) && (
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                      {[
                        activeConv.orderDraft.customerName,
                        activeConv.orderDraft.phone,
                        activeConv.orderDraft.wilaya,
                        activeConv.orderDraft.address,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {!activeConv.orderDraft.readyForApproval &&
                    activeConv.orderDraft.missingFields.length > 0 && (
                      <div className="text-[#F5A623] font-medium text-[11px]">
                        {language === 'ar' ? 'ينقص: ' : 'Missing: '}
                        {activeConv.orderDraft.missingFields.join(', ')}
                      </div>
                    )}
                </div>
              )}

              {lastExtraction && (
                <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-2">
                  <div className="flex items-center gap-1.5 font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {lastExtraction.missingFields.length > 0 ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#F5A623] shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16A36A] shrink-0" />
                    )}
                    <span>
                      {language === 'ar'
                        ? lastExtraction.missingFields.length > 0
                          ? 'معلومات ناقصة في الطلب'
                          : 'المسودة مكتملة وجاهزة للمراجعة'
                        : lastExtraction.missingFields.length > 0
                        ? 'Missing Order Information'
                        : 'Draft Ready for Review'}
                    </span>
                  </div>
                  {lastExtraction.matchedProduct && (
                    <div className="text-[#667085] dark:text-[#A8B3C7]">
                      {lastExtraction.matchedProduct.name} × {lastExtraction.quantity}
                      {lastExtraction.variant ? ` (${lastExtraction.variant})` : ''}
                    </div>
                  )}
                  {lastExtraction.missingFields.length > 0 && (
                    <>
                      <div className="text-[#F5A623] font-medium">
                        {language === 'ar' ? 'الحقول الناقصة:' : 'Missing:'}{' '}
                        {lastExtraction.missingFields.join(', ')}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          setComposerMode('reply');
                          setComposerText(lastExtraction.followUpMessage);
                          setMobilePane('chat');
                        }}
                      >
                        {language === 'ar'
                          ? 'تجهيز رسالة طلب المعلومات الناقصة'
                          : 'Insert Missing-Info Follow-Up'}
                      </Button>
                    </>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2">
                <Button
                  size="sm"
                  variant="primary"
                  className="w-full"
                  icon={<ShoppingCart className="w-3.5 h-3.5" />}
                  onClick={handleCreateDraftOrderFromChat}
                >
                  {language === 'ar' ? 'إنشاء مسودة طلب للمراجعة' : 'Create Order Draft'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  icon={<UserCheck className="w-3.5 h-3.5" />}
                  onClick={() => {
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === activeConv.id
                          ? { ...c, status: 'pending_human', aiPaused: true }
                          : c
                      ),
                    }));
                    if (isCloudAuth && activeConv.channel === 'messenger') {
                      void authHeaders().then((headers) =>
                        fetch(
                          `/api/integrations/messenger/conversations/${encodeURIComponent(
                            activeConv.id
                          )}/ai-pause`,
                          {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', ...headers },
                            body: JSON.stringify({
                              businessId: workspace.business.id,
                              aiPaused: true,
                              status: 'pending_human',
                            }),
                          }
                        ).catch(() => {})
                      );
                    }
                    onToast(
                      language === 'ar'
                        ? 'تم تسليم المحادثة للموظف البشري وإيقاف الذكاء.'
                        : 'Conversation handed over to human agent.',
                      'info'
                    );
                  }}
                >
                  {language === 'ar' ? 'استلام يدوي (إيقاف الذكاء)' : 'Take Over Manually'}
                </Button>
              </div>

              <div className="pt-2">
                <StatusLabel
                  label={
                    messengerIntegration?.status === 'connected'
                      ? language === 'ar'
                        ? 'متصل بالقناة الحية'
                        : 'Live Channel Connected'
                      : language === 'ar'
                      ? 'جاهز'
                      : 'Active'
                  }
                  tone={messengerIntegration?.status === 'connected' ? 'success' : 'info'}
                />
              </div>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
};
