import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField, Modal, SelectField, StatusLabel } from './ui/Primitives';

interface SupportPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth: boolean;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const STATUS_TONE: Record<SupportTicketStatus, 'info' | 'warning' | 'success' | 'neutral'> = {
  open: 'info',
  waiting_admin: 'warning',
  pending_admin: 'warning',
  waiting_user: 'success',
  replied: 'success',
  resolved: 'neutral',
  closed: 'neutral',
};

export const SupportPage: React.FC<SupportPageProps> = ({
  workspace,
  language,
  isCloudAuth,
  onToast,
}) => {
  const t = getTranslations(language);
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] =
    useState<SupportConversation['category']>('general');
  const [newMessage, setNewMessage] = useState('');
  const [creatingTicket, setCreatingTicket] = useState(false);

  const statusLabel = (status: SupportTicketStatus): string => {
    const map: Record<SupportTicketStatus, Record<Language, string>> = {
      open: { ar: 'مفتوحة', fr: 'Ouvert', en: 'Open' },
      waiting_admin: { ar: 'بانتظار الإدارة', fr: 'Attente admin', en: 'Waiting Admin' },
      pending_admin: { ar: 'بانتظار الإدارة', fr: 'Attente admin', en: 'Waiting Admin' },
      waiting_user: { ar: 'تم الرد من الدعم', fr: 'Réponse support', en: 'Waiting Your Reply' },
      replied: { ar: 'تم الرد من الدعم', fr: 'Répondu', en: 'Replied' },
      resolved: { ar: 'تم الحل', fr: 'Résolu', en: 'Resolved' },
      closed: { ar: 'مغلقة', fr: 'Fermé', en: 'Closed' },
    };
    return map[status]?.[language] || status;
  };

  const categoryLabel = (cat: SupportConversation['category']): string => {
    const map: Record<SupportConversation['category'], Record<Language, string>> = {
      activation: { ar: 'التفعيل', fr: 'Activation', en: 'Activation' },
      payment: { ar: 'الدفع', fr: 'Paiement', en: 'Payment' },
      billing: { ar: 'الفوترة والاشتراك', fr: 'Facturation', en: 'Billing' },
      technical: { ar: 'تقني', fr: 'Technique', en: 'Technical' },
      general: { ar: 'عام', fr: 'Général', en: 'General' },
    };
    return map[cat]?.[language] || cat;
  };

  const loadConversations = useCallback(async () => {
    if (!isCloudAuth) return;
    setLoadingList(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/support/conversations', { headers });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversations?: SupportConversation[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to load support tickets.', 'error');
        return;
      }
      const list = data.conversations || [];
      setConversations(list);
      setSelectedId((prev) => prev || list[0]?.id || null);
    } finally {
      setLoadingList(false);
    }
  }, [isCloudAuth, onToast]);

  const loadThread = useCallback(
    async (convId: string) => {
      if (!isCloudAuth || !convId) return;
      setLoadingThread(true);
      try {
        const headers = await getFirebaseAuthHeaders();
        const res = await fetch(
          `/api/support/conversations/${encodeURIComponent(convId)}/messages`,
          { headers }
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          conversation?: SupportConversation;
          messages?: SupportMessage[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          onToast(data.error || 'Could not load ticket messages.', 'error');
          return;
        }
        setMessages(data.messages || []);
        if (data.conversation && data.conversation.unreadByUser > 0) {
          await fetch(
            `/api/support/conversations/${encodeURIComponent(convId)}/read`,
            { method: 'POST', headers }
          ).catch(() => {});
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, unreadByUser: 0 } : c))
          );
        }
      } finally {
        setLoadingThread(false);
      }
    },
    [isCloudAuth, onToast]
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

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (statusFilter === 'open') {
        return c.status !== 'resolved' && c.status !== 'closed';
      }
      if (statusFilter === 'resolved') {
        return c.status === 'resolved' || c.status === 'closed';
      }
      return true;
    });
  }, [conversations, statusFilter]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) || null,
    [conversations, selectedId]
  );

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubject.trim() || !newMessage.trim()) return;
    setCreatingTicket(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/support/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId: workspace.business.id,
          businessName: workspace.business.name,
          subject: newSubject.trim(),
          category: newCategory,
          message: newMessage.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        message?: SupportMessage;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.conversation) {
        onToast(data.error || 'Failed to create support ticket.', 'error');
        return;
      }
      setConversations((prev) => [data.conversation!, ...prev]);
      setSelectedId(data.conversation.id);
      if (data.message) setMessages([data.message]);
      setNewModalOpen(false);
      setNewSubject('');
      setNewMessage('');
      setNewCategory('general');
      onToast(
        language === 'ar'
          ? 'تم إرسال تذكرة الدعم إلى إدارة المنصة.'
          : 'Support ticket sent to platform team.',
        'success'
      );
    } finally {
      setCreatingTicket(false);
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
          body: JSON.stringify({ text: replyText.trim() }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        message?: SupportMessage;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.message) {
        onToast(data.error || 'Could not send reply.', 'error');
        return;
      }
      setMessages((prev) => [...prev, data.message!]);
      if (data.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? data.conversation! : c))
        );
      }
      setReplyText('');
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2.5">
            <LifeBuoy className="w-7 h-7 text-[#FF7A36]" />
            <span>{t.nav.support}</span>
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
            {language === 'ar'
              ? 'تواصل مباشرة مع فريق دعم OrderPilot AI بخصوص التفعيل، الدفع، أو المشاكل التقنية.'
              : 'Direct messaging with OrderPilot AI support for activation, payments, and technical help.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            loading={loadingList}
            icon={<RefreshCw className="w-4 h-4" />}
            onClick={() => void loadConversations()}
          >
            {language === 'ar' ? 'تحديث' : 'Refresh'}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!isCloudAuth}
            icon={<Plus className="w-4 h-4" />}
            onClick={() => setNewModalOpen(true)}
          >
            {language === 'ar' ? 'تذكرة جديدة' : 'New Ticket'}
          </Button>
        </div>
      </div>

      {!isCloudAuth ? (
        <Card padding="lg" className="text-center space-y-2 py-10">
          <ShieldCheck className="w-8 h-8 text-[#FF7A36] mx-auto" />
          <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
            {language === 'ar'
              ? 'يتطلب نظام التذاكر تسجيل الدخول السحابي'
              : 'Sign in with your cloud account to open support tickets'}
          </div>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'يتم حفظ جميع المحادثات والردود في حساب المتجر الخاص بك.'
              : 'All support conversations and admin replies are stored securely in your account.'}
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Ticket List */}
          <Card padding="md" className="lg:col-span-4 space-y-3">
            <div className="flex items-center gap-1.5">
              {(['all', 'open', 'resolved'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    statusFilter === f
                      ? 'bg-[#101828] dark:bg-[#FF7A36] text-white'
                      : 'bg-[#F8FAFC] dark:bg-[#0B1220] text-[#667085] dark:text-[#A8B3C7]'
                  }`}
                >
                  {f === 'all'
                    ? t.common.all
                    : f === 'open'
                    ? language === 'ar'
                      ? 'نشطة'
                      : 'Open'
                    : language === 'ar'
                    ? 'محلولة'
                    : 'Resolved'}
                </button>
              ))}
            </div>

            {filteredConversations.length === 0 ? (
              <div className="text-xs text-[#667085] dark:text-[#A8B3C7] text-center py-8">
                {language === 'ar'
                  ? 'لا توجد تذاكر دعم حالياً. اضغط «تذكرة جديدة» للتواصل معنا.'
                  : 'No support tickets yet. Click "New Ticket" to reach our team.'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {filteredConversations.map((c) => {
                  const selected = c.id === selectedId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      className={`w-full text-start p-3 rounded-xl border transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#FF7A36] bg-[#FFF0E8]/60 dark:bg-[#FF7A36]/10'
                          : 'border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC] truncate">
                          {c.subject}
                        </div>
                        {c.unreadByUser > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF7A36] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                            {c.unreadByUser}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] truncate mt-1">
                        {c.lastMessage}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-2">
                        <StatusLabel
                          label={statusLabel(c.status)}
                          tone={STATUS_TONE[c.status] || 'neutral'}
                        />
                        <span className="text-[10px] text-[#98A2B3]">
                          {categoryLabel(c.category)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Ticket Thread */}
          <Card padding="lg" className="lg:col-span-8 flex flex-col min-h-[460px]">
            {!selectedConversation ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-[#667085] dark:text-[#A8B3C7] gap-2 py-12">
                <MessageSquare className="w-8 h-8 text-[#98A2B3]" />
                <span>
                  {language === 'ar'
                    ? 'اختر تذكرة من القائمة لعرض المحادثة أو افتح تذكرة جديدة.'
                    : 'Select a ticket from the list or create a new one.'}
                </span>
              </div>
            ) : (
              <>
                <div className="pb-3 border-b border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {selectedConversation.subject}
                    </h2>
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                      {categoryLabel(selectedConversation.category)}
                      {selectedConversation.businessName
                        ? ` · ${selectedConversation.businessName}`
                        : ''}
                    </div>
                  </div>
                  <StatusLabel
                    label={statusLabel(selectedConversation.status)}
                    tone={STATUS_TONE[selectedConversation.status] || 'neutral'}
                  />
                </div>

                <div className="flex-1 overflow-y-auto max-h-[360px] space-y-3 my-4 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
                  {loadingThread ? (
                    <div className="text-xs text-[#667085] text-center py-8">
                      {t.common.loading}
                    </div>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex flex-col ${
                          m.senderRole === 'user' ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                            m.senderRole === 'user'
                              ? 'bg-[#101828] dark:bg-[#FF7A36] text-white'
                              : 'bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC]'
                          }`}
                        >
                          <div className="text-[10px] opacity-75 font-semibold mb-0.5">
                            {m.senderRole === 'admin'
                              ? language === 'ar'
                                ? 'فريق دعم OrderPilot AI'
                                : 'OrderPilot Support'
                              : m.senderName}
                          </div>
                          <div>{m.text}</div>
                        </div>
                        <span className="text-[10px] text-[#98A2B3] mt-1">
                          {new Date(m.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSendReply} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    disabled={selectedConversation.status === 'closed'}
                    placeholder={
                      selectedConversation.status === 'closed'
                        ? language === 'ar'
                          ? 'التذكرة مغلقة'
                          : 'This ticket is closed'
                        : language === 'ar'
                        ? 'اكتب رسالتك لفريق الدعم...'
                        : 'Write a message to support...'
                    }
                    className="flex-1 h-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm"
                  />
                  <Button
                    type="submit"
                    loading={sendingReply}
                    disabled={selectedConversation.status === 'closed' || !replyText.trim()}
                    icon={<Send className="w-4 h-4" />}
                  >
                    {language === 'ar' ? 'إرسال' : 'Send'}
                  </Button>
                </form>
              </>
            )}
          </Card>
        </div>
      )}

      <Modal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        title={language === 'ar' ? 'فتح تذكرة دعم جديدة' : 'Open New Support Ticket'}
      >
        <form onSubmit={handleCreateTicket} className="space-y-3.5">
          <InputField
            label={language === 'ar' ? 'الموضوع' : 'Subject'}
            value={newSubject}
            onChange={(e) => setNewSubject(e.target.value)}
            placeholder={
              language === 'ar'
                ? 'مثال: استفسار حول تفعيل الاشتراك'
                : 'e.g. Payment review status'
            }
            required
          />
          <SelectField
            label={language === 'ar' ? 'التصنيف' : 'Category'}
            value={newCategory}
            onChange={(e) =>
              setNewCategory(e.target.value as SupportConversation['category'])
            }
          >
            <option value="general">{categoryLabel('general')}</option>
            <option value="activation">{categoryLabel('activation')}</option>
            <option value="payment">{categoryLabel('payment')}</option>
            <option value="billing">{categoryLabel('billing')}</option>
            <option value="technical">{categoryLabel('technical')}</option>
          </SelectField>
          <div>
            <label className="block text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1.5">
              {language === 'ar' ? 'تفاصيل الرسالة' : 'Message'}
            </label>
            <textarea
              rows={4}
              required
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder={
                language === 'ar'
                  ? 'اشرح المشكلة أو الطلب بالتفصيل...'
                  : 'Describe your question or issue...'
              }
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setNewModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="primary" loading={creatingTicket}>
              {language === 'ar' ? 'إرسال التذكرة' : 'Submit Ticket'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
