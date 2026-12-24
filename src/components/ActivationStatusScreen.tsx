import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LifeBuoy,
  LogOut,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { Language, SupportConversation, SupportMessage, ThemeMode } from '../shared/types';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import {
  submitStoreActivation,
  type ActivationRequestRecord,
  type StoreRecord,
  type UserProfile,
} from '../services/supabaseClient';
import { OrderPilotLogo } from './Logo';
import { Button, Card, StatusLabel } from './ui/Primitives';

interface ActivationStatusScreenProps {
  user: UserProfile;
  store: StoreRecord | null;
  activationRequest: ActivationRequestRecord | null;
  language: Language;
  theme: ThemeMode;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onProceedToDashboard: () => void;
}

export const ActivationStatusScreen: React.FC<ActivationStatusScreenProps> = ({
  user,
  store,
  activationRequest,
  language,
  onRefresh,
  onLogout,
  onProceedToDashboard,
}) => {
  const isAr = language === 'ar';
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Direct Support access while awaiting manual activation or review
  const [supportOpen, setSupportOpen] = useState(false);
  const [tickets, setTickets] = useState<SupportConversation[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<SupportMessage[]>([]);
  const [loadingSupport, setLoadingSupport] = useState(false);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sendingSupport, setSendingSupport] = useState(false);
  const [supportError, setSupportError] = useState<string | null>(null);

  const status = activationRequest?.status || 'PENDING';

  const loadTickets = useCallback(async () => {
    setLoadingSupport(true);
    setSupportError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/support/conversations', { headers });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversations?: SupportConversation[];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setSupportError(
          data.error || (isAr ? 'تعذر تحميل تذاكر الدعم.' : 'Failed to load support tickets.')
        );
        return;
      }
      const list = data.conversations || [];
      setTickets(list);
      if (list.length > 0) {
        setSelectedTicketId((prev) => prev || list[0].id);
      }
    } catch {
      setSupportError(
        isAr ? 'تعذر الاتصال بخدمة الدعم الفني.' : 'Unable to reach support service.'
      );
    } finally {
      setLoadingSupport(false);
    }
  }, [isAr]);

  const loadMessages = useCallback(async (ticketId: string) => {
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch(
        `/api/support/conversations/${encodeURIComponent(ticketId)}/messages`,
        { headers }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messages?: SupportMessage[];
      };
      if (res.ok && data.ok) {
        setThreadMessages(data.messages || []);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    if (supportOpen) {
      void loadTickets();
    }
  }, [supportOpen, loadTickets]);

  useEffect(() => {
    if (supportOpen && selectedTicketId) {
      void loadMessages(selectedTicketId);
    }
  }, [supportOpen, selectedTicketId, loadMessages]);

  const handleCreateSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportSubject.trim() || !supportMessage.trim() || sendingSupport) return;
    setSendingSupport(true);
    setSupportError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/support/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId: store?.id || `pending_${user.id}`,
          businessName: store?.name || user.email,
          subject: supportSubject.trim(),
          category: 'activation',
          message: supportMessage.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        conversation?: SupportConversation;
        message?: SupportMessage;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.conversation) {
        setSupportError(
          data.error || (isAr ? 'تعذر إرسال رسالة الدعم.' : 'Failed to create support ticket.')
        );
        return;
      }
      setTickets((prev) => [data.conversation!, ...prev]);
      setSelectedTicketId(data.conversation.id);
      setThreadMessages(data.message ? [data.message] : []);
      setSupportSubject('');
      setSupportMessage('');
      setFeedback(
        isAr
          ? 'تم إرسال رسالتك إلى فريق الدعم بنجاح.'
          : 'Your message has been sent to the support team.'
      );
    } finally {
      setSendingSupport(false);
    }
  };

  const handleReplySupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicketId || !replyText.trim() || sendingSupport) return;
    setSendingSupport(true);
    setSupportError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch(
        `/api/support/conversations/${encodeURIComponent(selectedTicketId)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ text: replyText.trim() }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: SupportMessage;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.message) {
        setSupportError(
          data.error || (isAr ? 'تعذر إرسال الرد.' : 'Could not send reply.')
        );
        return;
      }
      setThreadMessages((prev) => [...prev, data.message!]);
      setReplyText('');
    } finally {
      setSendingSupport(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setFeedback(null);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmitActivation = async () => {
    if (!store) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitStoreActivation({
        storeId: store.id,
        ownerId: user.id,
        notes: notes.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback(res.error || (isAr ? 'تعذر إرسال طلب التفعيل.' : 'Failed to submit request.'));
        return;
      }
      await onRefresh();
      setFeedback(
        isAr
          ? 'تم إرسال طلب تفعيل المتجر للمراجعة الإدارية.'
          : 'Activation request submitted for admin review.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const tone: 'success' | 'warning' | 'danger' | 'info' =
    status === 'APPROVED'
      ? 'success'
      : status === 'REJECTED' || status === 'SUSPENDED'
      ? 'danger'
      : status === 'UNDER_REVIEW'
      ? 'info'
      : 'warning';

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] text-[#172033] dark:text-[#F8FAFC] flex items-center justify-center p-4 sm:p-6">
      <Card padding="lg" className="max-w-lg w-full space-y-5">
        <div className="flex items-center justify-between gap-3">
          <OrderPilotLogo variant="full" />
          <StatusLabel tone={tone} label={status} />
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {status === 'APPROVED' ? (
              <CheckCircle2 className="w-5 h-5 text-[#16A36A] shrink-0" />
            ) : status === 'REJECTED' || status === 'SUSPENDED' ? (
              <AlertTriangle className="w-5 h-5 text-[#E5484D] shrink-0" />
            ) : (
              <Clock className="w-5 h-5 text-[#7C3AED] shrink-0" />
            )}
            <h1 className="text-lg font-bold">
              {status === 'APPROVED'
                ? isAr
                  ? 'تم تفعيل حساب متجرك بنجاح'
                  : 'Your store account is approved'
                : status === 'REJECTED' || status === 'SUSPENDED'
                ? isAr
                  ? 'يتطلب حساب المتجر مراجعة إدارية'
                  : 'Store activation requires admin attention'
                : isAr
                ? 'حسابك قيد المراجعة والتفعيل اليدوي'
                : 'Account pending manual activation'}
            </h1>
          </div>

          <p className="text-sm text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {isAr
              ? `الحساب: ${user.email} — المتجر: ${store?.name || 'غير مسجل بعد'}. تتم مراجعة طلبات التفعيل يدوياً خلال 24 إلى 48 ساعة لحماية أمان المنصة.`
              : `Account: ${user.email} — Store: ${store?.name || 'Pending store'}. Manual verification typically completes within 24–48 hours.`}
          </p>
        </div>

        {activationRequest?.adminNotes && (
          <div className="p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#3485E4]" />
              <span>{isAr ? 'ملاحظات الإدارة:' : 'Admin Notes:'}</span>
            </div>
            <p className="text-[#667085] dark:text-[#A8B3C7]">{activationRequest.adminNotes}</p>
          </div>
        )}

        {(!activationRequest || status === 'CONFIGURATION_REQUIRED') && store && (
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold">
              {isAr ? 'ملاحظات أو تفاصيل إضافية لطلب التفعيل' : 'Additional activation notes'}
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder={
                isAr
                  ? 'أدخل رابط صفحة متجرك أو أي تفاصيل تساعد الإدارة على تفعيل الحساب...'
                  : 'Enter your store page link or details to help verify your store...'
              }
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-sm"
            />
            <Button
              variant="primary"
              className="w-full"
              loading={submitting}
              onClick={handleSubmitActivation}
              icon={<Send className="w-4 h-4" />}
            >
              {isAr ? 'إرسال طلب التفعيل الآن' : 'Submit Activation Request'}
            </Button>
          </div>
        )}

        {feedback && (
          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] text-xs text-[#172033] dark:text-[#F8FAFC]">
            {feedback}
          </div>
        )}

        {/* Direct Support Desk Drawer while awaiting activation or suspended */}
        {supportOpen && (
          <div className="p-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-[#7C3AED]" />
                <span>{isAr ? 'مراسلة الدعم الفني' : 'Direct Support Desk'}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadTickets()}
                className="text-[11px] font-semibold text-[#3485E4] hover:underline"
              >
                {loadingSupport
                  ? isAr ? 'جاري التحميل...' : 'Loading...'
                  : isAr ? 'تحديث' : 'Refresh'}
              </button>
            </div>

            {supportError && (
              <div className="p-2.5 rounded-lg bg-[#E5484D]/10 text-[#E5484D] text-xs">
                {supportError}
              </div>
            )}

            {tickets.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {tickets.map((tItem) => (
                    <button
                      key={tItem.id}
                      type="button"
                      onClick={() => setSelectedTicketId(tItem.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                        selectedTicketId === tItem.id
                          ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                          : 'bg-white dark:bg-[#162032] border-[#E5E7EB] dark:border-[#263247]'
                      }`}
                    >
                      {tItem.subject} ({tItem.status})
                    </button>
                  ))}
                </div>
                {selectedTicketId && (
                  <div className="space-y-2">
                    <div className="max-h-44 overflow-y-auto space-y-1.5 p-2 rounded-lg bg-white dark:bg-[#111927] border border-[#E5E7EB] dark:border-[#263247]">
                      {threadMessages.map((m) => (
                        <div
                          key={m.id}
                          className={`p-2 rounded-lg text-xs ${
                            m.senderRole === 'admin'
                              ? 'bg-[#EEF6FF] dark:bg-[#1B2B44] text-[#172033] dark:text-[#F8FAFC]'
                              : 'bg-[#F8FAFC] dark:bg-[#162032]'
                          }`}
                        >
                          <div className="text-[10px] font-bold text-[#667085] mb-0.5">
                            {m.senderRole === 'admin'
                              ? isAr ? 'فريق الدعم' : 'Support Team'
                              : user.email}
                          </div>
                          <div>{m.text}</div>
                        </div>
                      ))}
                    </div>
                    <form onSubmit={handleReplySupport} className="flex gap-2">
                      <input
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder={isAr ? 'اكتب ردك هنا...' : 'Write a reply...'}
                        className="flex-1 h-9 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111927] px-2.5 text-xs"
                      />
                      <Button type="submit" size="sm" variant="primary" loading={sendingSupport}>
                        {isAr ? 'إرسال' : 'Send'}
                      </Button>
                    </form>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleCreateSupportTicket} className="space-y-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
              <div className="text-[11px] font-semibold text-[#667085]">
                {isAr ? 'فتح تذكرة دعم جديدة للاستفسار عن التفعيل:' : 'Open a new support ticket:'}
              </div>
              <input
                value={supportSubject}
                onChange={(e) => setSupportSubject(e.target.value)}
                placeholder={isAr ? 'موضوع الرسالة (مثال: استفسار عن تفعيل المتجر)' : 'Subject (e.g., Store activation inquiry)'}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111927] px-2.5 text-xs"
                required
              />
              <textarea
                value={supportMessage}
                onChange={(e) => setSupportMessage(e.target.value)}
                rows={2}
                placeholder={isAr ? 'اشرح استفسارك لفريق الدعم...' : 'Describe how we can help...'}
                className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111927] p-2.5 text-xs"
                required
              />
              <Button
                type="submit"
                size="sm"
                variant="primary"
                loading={sendingSupport}
                icon={<Send className="w-3.5 h-3.5" />}
              >
                {isAr ? 'إرسال تذكرة الدعم' : 'Send Support Ticket'}
              </Button>
            </form>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              loading={refreshing}
              onClick={handleRefresh}
              icon={<RefreshCw className="w-4 h-4" />}
            >
              {isAr ? 'تحديث الحالة' : 'Refresh Status'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSupportOpen((prev) => !prev)}
              icon={<LifeBuoy className="w-4 h-4" />}
            >
              {supportOpen
                ? isAr ? 'إخفاء الدعم' : 'Hide Support'
                : isAr ? 'تواصل مع الدعم' : 'Contact Support'}
            </Button>
            {status === 'APPROVED' && (
              <Button variant="primary" size="sm" onClick={onProceedToDashboard}>
                {isAr ? 'الدخول للوحة التحكم' : 'Enter Dashboard'}
              </Button>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onLogout}
            icon={<LogOut className="w-4 h-4" />}
          >
            {isAr ? 'تسجيل الخروج' : 'Sign Out'}
          </Button>
        </div>
      </Card>
    </div>
  );
};
