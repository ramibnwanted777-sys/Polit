import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  LifeBuoy,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type {
  Language,
  SupportConversation,
  SupportMessage,
  SupportTicketStatus,
} from '../shared/types';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, InputField, SelectField } from './ui/Primitives';

interface SupportPageProps {
  language: Language;
  businessId?: string;
  businessName?: string;
  userName?: string;
  embedded?: boolean;
  onUnreadCountChange?: (count: number) => void;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const STATUS_STYLES: Record<SupportTicketStatus, string> = {
  open: 'bg-[#3485E4]/10 text-[#3485E4]',
  waiting_admin: 'bg-[#F5A623]/10 text-[#B45309] dark:text-[#FBBF24]',
  waiting_user: 'bg-[#FF7A36]/10 text-[#FF7A36]',
  resolved: 'bg-[#16A36A]/10 text-[#16A36A]',
  closed: 'bg-[#667085]/10 text-[#667085] dark:text-[#A8B3C7]',
};

export const SupportPage: React.FC<SupportPageProps> = ({
  language,
  businessId,
  businessName,
  userName,
  embedded = false,
  onUnreadCountChange,
  onToast,
}) => {
  const isAr = language === 'ar';
  const isFr = language === 'fr';

  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [creating, setCreating] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [category, setCategory] = useState<SupportConversation['category']>(
    businessId && businessId !== 'pending_store' ? 'general' : 'activation'
  );
  const [subject, setSubject] = useState('');
  const [initialMessage, setInitialMessage] = useState('');
  const [replyText, setReplyText] = useState('');

  const notify = useCallback(
    (msg: string, tone: 'success' | 'error' | 'info' = 'info') => {
      if (onToast) {
        onToast(msg, tone);
      } else if (tone === 'error') {
        setErrorMsg(msg);
      }
    },
    [onToast]
  );

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      if (!headers.Authorization) {
        setConversations([]);
        return;
      }
      const res = await fetch('/api/support/conversations', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to load support conversations.');
        return;
      }
      const list = Array.isArray(data.conversations)
        ? (data.conversations as SupportConversation[])
        : [];
      setConversations(list);
      const totalUnread = list.reduce((sum, c) => sum + (c.unreadByUser || 0), 0);
      onUnreadCountChange?.(totalUnread);
      if (!selectedId && list.length > 0 && !showNewForm) {
        setSelectedId(list[0].id);
      }
    } catch {
      setErrorMsg(
        isAr
          ? 'تعذر تحميل تذاكر الدعم الفني.'
          : 'Unable to load support tickets. Check your connection.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [isAr, onUnreadCountChange, selectedId, showNewForm]);

  const loadThread = useCallback(
    async (convId: string) => {
      setLoadingThread(true);
      try {
        const headers = await getFirebaseAuthHeaders();
        if (!headers.Authorization) return;
        const res = await fetch(`/api/support/conversations/${encodeURIComponent(convId)}`, {
          headers,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(data.error || 'Failed to load conversation messages.');
          return;
        }
        setMessages(Array.isArray(data.messages) ? (data.messages as SupportMessage[]) : []);
        if (data.conversation) {
          setConversations((prev) => {
            const next = prev.map((c) => (c.id === convId ? data.conversation : c));
            onUnreadCountChange?.(next.reduce((sum, c) => sum + (c.unreadByUser || 0), 0));
            return next;
          });
        }
      } finally {
        setLoadingThread(false);
      }
    },
    [onUnreadCountChange]
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (selectedId) {
      void loadThread(selectedId);
    } else {
      setMessages([]);
    }
  }, [selectedId, loadThread]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !initialMessage.trim()) return;
    setCreating(true);
    setErrorMsg(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/support/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          subject: subject.trim(),
          category,
          message: initialMessage.trim(),
          businessId,
          businessName,
          userName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        notify(data.error || 'Failed to create support ticket.', 'error');
        return;
      }
      const created = data.conversation as SupportConversation;
      const createdMsg = data.message as SupportMessage;
      setConversations((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setMessages(createdMsg ? [createdMsg] : []);
      setShowNewForm(false);
      setSubject('');
      setInitialMessage('');
      notify(
        isAr
          ? 'تم إرسال رسالتك إلى فريق الدعم بنجاح.'
          : isFr
          ? 'Votre message a été envoyé au support.'
          : 'Support message sent to the platform team.',
        'success'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setSendingReply(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch(
        `/api/support/conversations/${encodeURIComponent(selectedId)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            text: replyText.trim(),
            userName,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        notify(data.error || 'Failed to send reply.', 'error');
        return;
      }
      if (data.message) {
        setMessages((prev) => [...prev, data.message as SupportMessage]);
      }
      if (data.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? (data.conversation as SupportConversation) : c))
        );
      }
      setReplyText('');
    } finally {
      setSendingReply(false);
    }
  };

  const selectedConv = conversations.find((c) => c.id === selectedId) || null;

  const statusLabel = (s: SupportTicketStatus) => {
    if (isAr) {
      if (s === 'waiting_admin') return 'بانتظار رد الإدارة';
      if (s === 'waiting_user') return 'رد جديد من الإدارة';
      if (s === 'resolved') return 'تم الحل';
      if (s === 'closed') return 'مغلقة';
      return 'مفتوحة';
    }
    if (isFr) {
      if (s === 'waiting_admin') return 'En attente support';
      if (s === 'waiting_user') return 'Réponse reçue';
      if (s === 'resolved') return 'Résolu';
      if (s === 'closed') return 'Fermé';
      return 'Ouvert';
    }
    return s.replace('_', ' ').toUpperCase();
  };

  return (
    <div className="space-y-5" data-tour-id="support-center">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!embedded ? (
            <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
              {isAr ? 'الدعم الفني والتواصل المباشر' : isFr ? 'Support Direct' : 'Direct Support'}
            </h1>
          ) : (
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-[#FF7A36]" />
              <span>
                {isAr
                  ? 'التواصل المباشر مع الإدارة والدعم'
                  : isFr
                  ? 'Contacter le Support Administrateur'
                  : 'Message Platform Support'}
              </span>
            </h2>
          )}
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
            {isAr
              ? 'تواصل مباشرة مع فريق OrderPilot AI بخصوص التفعيل، التحويل البنكي، أو الإعدادات (الرد خلال 24 ساعة).'
              : isFr
              ? 'Discutez directement avec l’équipe OrderPilot AI au sujet de l’activation ou des paiements.'
              : 'Chat directly with the OrderPilot AI administration team for activation, billing, or technical help.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            loading={loadingList}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void loadConversations()}
          >
            {isAr ? 'تحديث' : 'Refresh'}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => setShowNewForm(true)}
          >
            {isAr ? 'تذكرة دعم جديدة' : isFr ? 'Nouveau ticket' : 'New Ticket'}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {showNewForm && (
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {isAr ? 'فتح محادثة دعم جديدة' : isFr ? 'Ouvrir un ticket de support' : 'Open New Support Conversation'}
            </h3>
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="text-xs text-[#667085] hover:text-[#172033] dark:hover:text-white cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
          </div>
          <form onSubmit={handleCreateTicket} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SelectField
                label={isAr ? 'القسم' : 'Category'}
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SupportConversation['category'])
                }
              >
                <option value="activation">{isAr ? 'تفعيل المتجر' : 'Account Activation'}</option>
                <option value="payment">{isAr ? 'تأكيد الدفع والاشتراك' : 'Payment & Subscription'}</option>
                <option value="technical">{isAr ? 'مشكلة تقنية / Messenger' : 'Technical / Meta Setup'}</option>
                <option value="billing">{isAr ? 'الفواتير والباقات' : 'Billing'}</option>
                <option value="general">{isAr ? 'استفسار عام' : 'General Inquiry'}</option>
              </SelectField>
              <InputField
                label={isAr ? 'الموضوع' : 'Subject'}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={
                  isAr
                    ? 'مثال: استفسار حول تفعيل حسابي أو وصل الدفع'
                    : 'e.g. Activation status or payment reference follow-up'
                }
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1">
                {isAr ? 'تفاصيل الرسالة' : 'Message'}
              </label>
              <textarea
                rows={4}
                required
                value={initialMessage}
                onChange={(e) => setInitialMessage(e.target.value)}
                placeholder={
                  isAr
                    ? 'اشرح استفسارك أو أرفق رقم المرجع إن وجد...'
                    : 'Describe your question or payment reference...'
                }
                className="w-full text-xs p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/30"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowNewForm(false)}>
                {isAr ? 'إلغاء' : 'Cancel'}
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={creating} icon={<Send className="w-3.5 h-3.5" />}>
                {isAr ? 'إرسال للإدارة' : 'Send to Support'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left List */}
        <Card padding="sm" className="lg:col-span-5 space-y-2 max-h-[520px] overflow-y-auto">
          {loadingList && conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#667085]">
              {isAr ? 'جارٍ تحميل المحادثات...' : 'Loading tickets...'}
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <MessageSquare className="w-8 h-8 text-[#667085]/50 mx-auto" />
              <div className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {isAr ? 'لا توجد تذاكر دعم حالياً' : 'No support conversations yet'}
              </div>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                {isAr
                  ? 'اضغط على "تذكرة دعم جديدة" لمراسلة الإدارة.'
                  : 'Click "New Ticket" to start a conversation with the admin team.'}
              </p>
            </div>
          ) : (
            conversations.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => setSelectedId(conv.id)}
                className={`w-full text-start p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                  selectedId === conv.id
                    ? 'border-[#FF7A36] bg-[#FF7A36]/5'
                    : 'border-[#E5E7EB] dark:border-[#263247] hover:bg-black/[0.02] dark:hover:bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC] truncate">
                    {conv.subject}
                  </span>
                  {conv.unreadByUser > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[#FF7A36] text-white text-[10px] font-bold shrink-0">
                      {conv.unreadByUser}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] line-clamp-1">
                  {conv.lastMessage}
                </p>
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className={`px-2 py-0.5 rounded-md font-semibold ${STATUS_STYLES[conv.status]}`}>
                    {statusLabel(conv.status)}
                  </span>
                  <span className="text-[#667085] font-mono-num">
                    {new Date(conv.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              </button>
            ))
          )}
        </Card>

        {/* Right Thread */}
        <Card padding="md" className="lg:col-span-7 flex flex-col min-h-[380px] max-h-[520px]">
          {!selectedConv ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-2">
              <ShieldCheck className="w-9 h-9 text-[#3485E4]/60" />
              <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                {isAr ? 'اختر محادثة لعرض الردود' : 'Select a conversation to view replies'}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] max-w-sm">
                {isAr
                  ? 'جميع ردود الإدارة تظهر هنا وتبقى محفوظة بأمان لحسابك.'
                  : 'All admin replies appear here securely tied to your account.'}
              </p>
            </div>
          ) : (
            <>
              <div className="pb-3 border-b border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {selectedConv.subject}
                  </h3>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] font-mono-num">
                    #{selectedConv.id.slice(0, 12)} · {selectedConv.category}
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${STATUS_STYLES[selectedConv.status]}`}>
                  {statusLabel(selectedConv.status)}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto py-3 space-y-3">
                {loadingThread ? (
                  <div className="text-center text-xs text-[#667085] py-8">
                    {isAr ? 'جارٍ تحميل الرسائل...' : 'Loading thread...'}
                  </div>
                ) : (
                  messages.map((m) => {
                    const isAdmin = m.senderRole === 'admin';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdmin ? 'items-start' : 'items-end'}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                            isAdmin
                              ? 'bg-[#3485E4]/10 border border-[#3485E4]/20 text-[#172033] dark:text-[#F8FAFC]'
                              : 'bg-[#FF7A36] text-white'
                          }`}
                        >
                          <div className="text-[10px] font-bold opacity-80 mb-1 flex items-center gap-1">
                            {isAdmin && <CheckCircle2 className="w-3 h-3 text-[#3485E4]" />}
                            <span>{m.senderName}</span>
                          </div>
                          <div className="whitespace-pre-wrap">{m.text}</div>
                        </div>
                        <span className="text-[10px] text-[#667085] mt-1 font-mono-num">
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {selectedConv.status !== 'closed' && (
                <form
                  onSubmit={handleSendReply}
                  className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={
                      isAr ? 'اكتب ردك للإدارة هنا...' : 'Write your follow-up message...'
                    }
                    className="flex-1 text-xs px-3 py-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/30"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    loading={sendingReply}
                    disabled={!replyText.trim()}
                    icon={<Send className="w-3.5 h-3.5" />}
                  >
                    {isAr ? 'إرسال' : 'Send'}
                  </Button>
                </form>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
};
