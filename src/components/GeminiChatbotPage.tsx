import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  HelpCircle,
  MessageSquarePlus,
  Send,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  GeminiChatMessage,
  GeminiChatModelId,
  GeminiChatSession,
  Language,
  NavSectionId,
} from '../shared/types';
import {
  formatGeminiClientError,
  FREE_GEMINI_CHAT_MODELS,
  GEMINI_CHAT_ROLE_PRESETS,
} from '../shared/geminiChat';
import {
  deleteGeminiChatFromFirestore,
  getFirebaseAuthHeaders,
  loadGeminiChatsFromFirestore,
  saveGeminiChatToFirestore,
} from '../services/firebaseClient';
import { Button, Card, StatusLabel } from './ui/Primitives';

interface GeminiChatbotPageProps {
  language: Language;
  isCloudAuth: boolean;
  userId?: string;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const DEMO_CHATS_STORAGE_KEY = 'orderpilot_gemini_chats_v1';

function createBlankSession(language: Language, userId?: string): GeminiChatSession {
  const defaultRole = GEMINI_CHAT_ROLE_PRESETS[0];
  const now = new Date().toISOString();
  return {
    id: `chat_${Date.now().toString(36)}`,
    userId: userId || 'demo_user',
    title:
      language === 'ar'
        ? 'محادثة جديدة'
        : language === 'fr'
        ? 'Nouvelle discussion'
        : 'New Conversation',
    model: defaultRole.recommendedModel,
    roleId: defaultRole.id,
    systemInstruction: defaultRole.systemInstruction[language],
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export const GeminiChatbotPage: React.FC<GeminiChatbotPageProps> = ({
  language,
  isCloudAuth,
  userId,
  onStartTour,
  onToast,
}) => {
  const [sessions, setSessions] = useState<GeminiChatSession[]>(() => [
    createBlankSession(language, userId),
  ]);
  const [activeId, setActiveId] = useState<string>('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showRolePanel, setShowRolePanel] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const loadSessions = async () => {
      if (isCloudAuth && userId) {
        try {
          const cloudList = await loadGeminiChatsFromFirestore(userId);
          if (active && cloudList.length > 0) {
            setSessions(cloudList);
            setActiveId(cloudList[0].id);
            return;
          }
        } catch {
          // Non-blocking fallback
        }
      } else {
        try {
          const raw = localStorage.getItem(DEMO_CHATS_STORAGE_KEY);
          if (raw && active) {
            const parsed = JSON.parse(raw) as GeminiChatSession[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              setSessions(parsed);
              setActiveId(parsed[0].id);
              return;
            }
          }
        } catch {
          // Ignore parse error
        }
      }
      if (active) {
        const fresh = createBlankSession(language, userId);
        setSessions([fresh]);
        setActiveId(fresh.id);
      }
    };
    void loadSessions();
    return () => {
      active = false;
    };
  }, [isCloudAuth, userId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) || sessions[0],
    [sessions, activeId]
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.messages.length]);

  const persistSession = async (updated: GeminiChatSession, nextList: GeminiChatSession[]) => {
    if (isCloudAuth && userId) {
      await saveGeminiChatToFirestore(updated).catch(() => {});
    } else {
      try {
        localStorage.setItem(DEMO_CHATS_STORAGE_KEY, JSON.stringify(nextList.slice(0, 20)));
      } catch {
        // Ignore storage quota
      }
    }
  };

  const updateActiveSession = (updater: (s: GeminiChatSession) => GeminiChatSession) => {
    if (!activeSession) return;
    const updated = updater(activeSession);
    const nextList = sessions.map((s) => (s.id === updated.id ? updated : s));
    setSessions(nextList);
    return { updated, nextList };
  };

  const handleNewChat = () => {
    const fresh = createBlankSession(language, userId);
    const next = [fresh, ...sessions];
    setSessions(next);
    setActiveId(fresh.id);
    setErrorMsg(null);
  };

  const handleDeleteChat = async (chatId: string) => {
    const remaining = sessions.filter((s) => s.id !== chatId);
    if (remaining.length === 0) {
      const fresh = createBlankSession(language, userId);
      setSessions([fresh]);
      setActiveId(fresh.id);
    } else {
      setSessions(remaining);
      if (activeSession?.id === chatId) setActiveId(remaining[0].id);
    }
    if (isCloudAuth && userId) {
      await deleteGeminiChatFromFirestore(userId, chatId).catch(() => {});
    } else {
      localStorage.setItem(DEMO_CHATS_STORAGE_KEY, JSON.stringify(remaining));
    }
  };

  const handleRoleChange = (roleId: string) => {
    const preset = GEMINI_CHAT_ROLE_PRESETS.find((r) => r.id === roleId);
    if (!preset) return;
    const res = updateActiveSession((s) => ({
      ...s,
      roleId: preset.id,
      model: preset.recommendedModel,
      systemInstruction: preset.systemInstruction[language],
      updatedAt: new Date().toISOString(),
    }));
    if (res && res.updated.messages.length > 0) {
      void persistSession(res.updated, res.nextList);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || !activeSession || sending) return;

    setSending(true);
    setErrorMsg(null);
    setInput('');

    const userMsg: GeminiChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    const priorHistory = activeSession.messages.map((m: any) => ({
      role: m.role,
      text: m.text,
    }));

    const isFirstMessage = activeSession.messages.length === 0;
    const autoTitle = isFirstMessage ? trimmed.slice(0, 48) : activeSession.title;

    const withUser: GeminiChatSession = {
      ...activeSession,
      title: autoTitle,
      messages: [...activeSession.messages, userMsg],
      updatedAt: new Date().toISOString(),
    };

    const listWithUser = sessions.map((s) => (s.id === withUser.id ? withUser : s));
    setSessions(listWithUser);

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          model: activeSession.model,
          systemInstruction: activeSession.systemInstruction,
          history: priorHistory,
          message: trimmed,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        text?: string;
        model?: GeminiChatModelId;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.text) {
        const msg = formatGeminiClientError(res.status, data.error || '', language);
        setErrorMsg(msg);
        onToast(msg, 'error');
        return;
      }

      const aiMsg: GeminiChatMessage = {
        id: `msg_${Date.now()}_m`,
        role: 'model',
        text: data.text,
        model: data.model || activeSession.model,
        createdAt: new Date().toISOString(),
      };

      const withAi: GeminiChatSession = {
        ...withUser,
        messages: [...withUser.messages, aiMsg],
        updatedAt: new Date().toISOString(),
      };
      const finalList = listWithUser.map((s) => (s.id === withAi.id ? withAi : s));
      setSessions(finalList);
      await persistSession(withAi, finalList);
    } catch {
      const msg =
        language === 'ar'
          ? 'تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.'
          : 'Network error while contacting Gemini.';
      setErrorMsg(msg);
      onToast(msg, 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2.5">
            <Bot className="w-6 h-6 text-[#FF7A36]" />
            <span>
              {language === 'ar'
                ? 'محادثة Gemini الذكية متعددة الأدوار'
                : language === 'fr'
                ? 'Chatbot Gemini Multi-Tours'
                : 'Multi-Turn Gemini Chatbot'}
            </span>
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#A8B3C7] mt-1">
            {language === 'ar'
              ? 'مساعد ذكي يحفظ سياق المحادثة مع تخصيص الدور والنظام واختيار النموذج المناسب.'
              : language === 'fr'
              ? 'Historique conservé, instructions système personnalisables et sélection de modèle.'
              : 'Persistent multi-turn conversation thread with customizable system role and model selection.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('gemini_chat')}
          >
            {language === 'ar' ? 'أرني كيف' : 'Guide'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<Settings2 className="w-4 h-4" />}
            onClick={() => setShowRolePanel((v) => !v)}
          >
            {language === 'ar' ? 'تخصيص الدور والنموذج' : 'Role & Model'}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<MessageSquarePlus className="w-4 h-4" />}
            onClick={handleNewChat}
          >
            {language === 'ar' ? 'محادثة جديدة' : 'New Chat'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Saved Conversations List */}
        <Card padding="md" className="lg:col-span-3 space-y-3">
          <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar' ? 'المحادثات المحفوظة' : 'Conversations'}
          </div>
          <div className="space-y-1.5 max-h-[460px] overflow-y-auto">
            {sessions.map((s) => {
              const isSelected = activeSession?.id === s.id;
              return (
                <div
                  key={s.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                    isSelected
                      ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/15 font-bold'
                      : 'border-[#E5E7EB] dark:border-[#263247] hover:bg-[#F8FAFC] dark:hover:bg-[#0B1220]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(s.id);
                      setErrorMsg(null);
                    }}
                    className="flex-1 text-start truncate text-[#172033] dark:text-[#F8FAFC] cursor-pointer"
                  >
                    {s.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteChat(s.id)}
                    aria-label={`Delete ${s.title}`}
                    className="text-[#98A2B3] hover:text-[#E5484D] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Active Chat Thread */}
        <Card padding="md" className="lg:col-span-9 flex flex-col gap-4 min-h-[540px]">
          {/* Model & Role Quick Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E7EB] dark:border-[#263247]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar' ? 'النموذج:' : 'Model:'}
              </label>
              <select
                value={activeSession?.model || 'gemini-4-hydrogen'}
                onChange={(e) => {
                  const val = e.target.value as GeminiChatModelId;
                  updateActiveSession((s) => ({ ...s, model: val }));
                }}
                aria-label={language === 'ar' ? 'اختيار نموذج Gemini' : 'Select Gemini Model'}
                className="h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]"
              >
                {FREE_GEMINI_CHAT_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label[language]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar' ? 'الدور:' : 'Role:'}
              </label>
              <select
                value={activeSession?.roleId || 'store_strategist'}
                onChange={(e) => handleRoleChange(e.target.value)}
                aria-label={language === 'ar' ? 'اختيار دور المساعد' : 'Select Assistant Role'}
                className="h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]"
              >
                {GEMINI_CHAT_ROLE_PRESETS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label[language]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {showRolePanel && activeSession && (
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'تعليمات النظام (System Instruction)'
                    : 'System Instruction'}
                </span>
                <StatusLabel tone="info" label="Multi-turn Context" />
              </div>
              <textarea
                rows={3}
                value={activeSession.systemInstruction}
                onChange={(e) =>
                  updateActiveSession((s) => ({ ...s, systemInstruction: e.target.value }))
                }
                className="w-full p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] text-xs text-[#172033] dark:text-[#F8FAFC]"
              />
            </div>
          )}

          {/* Scrollable Message Thread */}
          <div className="flex-1 overflow-y-auto space-y-3 max-h-[380px] pe-1">
            {(!activeSession || activeSession.messages.length === 0) ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center p-6 space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#FFF0E8] dark:bg-[#FF7A36]/15 flex items-center justify-center text-[#FF7A36]">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'ابدأ محادثة ذكية لإدارة وتطوير متجرك'
                    : 'Start a multi-turn Gemini conversation'}
                </div>
                <div className="flex flex-wrap justify-center gap-2 max-w-lg">
                  {(language === 'ar'
                    ? [
                        'اكتب لي وصفاً جذاباً لمنتج جديد مع عرض توصيل مجاني',
                        'كيف أرفع نسبة تحويل المحادثات في مسنجر إلى طلبات مؤكدة؟',
                        'اقترح 3 ردود دبلوماسية لعميل يطلب تخفيضاً إضافياً',
                      ]
                    : [
                        'Write a persuasive product description with free delivery hook',
                        'How can I boost Messenger chat-to-order conversion?',
                        'Suggest 3 polite replies when a customer asks for a discount',
                      ]
                  ).map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setInput(suggestion)}
                      className="px-3 py-1.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085] dark:text-[#A8B3C7] hover:border-[#FF7A36] hover:text-[#172033] dark:hover:text-white cursor-pointer"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeSession.messages.map((msg: any) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#FF7A36] text-white'
                        : 'bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC]'
                    }`}
                  >
                    <div>{msg.text}</div>
                    {msg.role === 'model' && msg.model && (
                      <div className="mt-1.5 text-[10px] opacity-70 font-mono-num">{msg.model}</div>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={scrollEndRef} />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 border border-[#E5484D]/30 text-xs text-[#E5484D]">
              {errorMsg}
            </div>
          )}

          {/* Message Input */}
          <form onSubmit={handleSend} className="flex items-center gap-2.5 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                language === 'ar'
                  ? 'اكتب سؤالك أو طلبك هنا...'
                  : 'Type your message to Gemini...'
              }
              aria-label={language === 'ar' ? 'رسالة إلى Gemini' : 'Message to Gemini'}
              className="flex-1 h-11 px-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
            />
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={sending}
              disabled={!input.trim()}
              icon={<Send className="w-4 h-4" />}
            >
              {language === 'ar' ? 'إرسال' : 'Send'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
};
