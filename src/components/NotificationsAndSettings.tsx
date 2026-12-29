import React, { useState } from 'react';
import {
  Bell,
  CheckCheck,
  Download,
  FileText,
  HelpCircle,
  Lock,
  Plus,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  Currency,
  Language,
  NavSectionId,
  NotificationItem,
  TeamRole,
  ThemeMode,
  UiMode,
} from '../shared/types';
import {
  loadNotificationPrefs,
  saveNotificationPrefs,
  type NotificationPrefs,
} from '../shared/notificationPrefs';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { validateStoreBasics } from '../shared/storeProfile';
import { SubscriptionsPage } from './SubscriptionsPage';
import {
  auth,
  getFirebaseAuthHeaders,
  updateFirebaseAccountPassword,
} from '../services/firebaseClient';
import { isSupabaseConfigured, updateAccountPassword } from '../services/supabaseClient';
import { Button, Card, InputField, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';
import { FirebaseDiagnosticsCard } from './FirebaseDiagnosticsCard';
import { PrivacyPolicyPage } from './PrivacyPolicyPage';

const tr = (language: Language, ar: string, fr: string, en: string): string =>
  language === 'ar' ? ar : language === 'fr' ? fr : en;

interface NotificationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onOpenNotification?: (notification: NotificationItem) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onOpenNotification,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const unreadCount = workspace.notifications.filter((n) => !n.read).length;
  const items = workspace.notifications.filter((n) =>
    filter === 'unread' ? !n.read : true
  );

  const syncServerNotificationsRead = async (payload: {
    businessId: string;
    id?: string;
    all?: boolean;
  }): Promise<boolean> => {
    try {
      const headers = await getFirebaseAuthHeaders();
      if (!headers.Authorization) return false;
      const res = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const syncServerNotificationDelete = async (id: string): Promise<boolean> => {
    try {
      const headers = await getFirebaseAuthHeaders();
      if (!headers.Authorization) return false;
      const res = await fetch('/api/notifications/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ businessId: workspace.business.id, id }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const updatePrefs = async (next: NotificationPrefs) => {
    if (next.browserPush) {
      if (typeof Notification === 'undefined') {
        onToast(
          tr(language, 'إشعارات المتصفح غير مدعومة في هذا المتصفح.', 'Notifications navigateur indisponibles.', 'Browser notifications unavailable.'),
          'info'
        );
        const fallback = { ...next, browserPush: false };
        setPrefs(fallback);
        saveNotificationPrefs(fallback);
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onToast(
          tr(
            language,
            'تم رفض إذن إشعارات المتصفح. فعّله من إعدادات المتصفح.',
            'Autorisation refusée. Activez les notifications dans votre navigateur.',
            'Browser notification permission was not granted. Enable it in your browser settings.'
          ),
          'info'
        );
        const fallback = { ...next, browserPush: false };
        setPrefs(fallback);
        saveNotificationPrefs(fallback);
        return;
      }
    }
    setPrefs(next);
    saveNotificationPrefs(next);
    onToast(
      next.browserPush
        ? tr(language, 'تم تفعيل إشعارات المتصفح.', 'Notifications navigateur activées.', 'Browser notifications enabled.')
        : next.sound
        ? tr(language, 'تم حفظ إعدادات الإشعارات: الصوت مفعّل.', 'Préférences enregistrées : son activé.', 'Notification settings saved: sound on.')
        : tr(language, 'تم إيقاف صوت التنبيه.', 'Son désactivé.', 'Notification sound turned off.'),
      'success'
    );
  };

  const requestBrowserNotifications = () => void updatePrefs({ ...prefs, browserPush: !prefs.browserPush });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.notifications}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'تنبيهات الطلبات الجديدة، انخفاض المخزون، وحالة حصص الذكاء'
              : 'Alerts for pending orders, low stock, AI quota, and channel health'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" icon={<Bell className="w-4 h-4" />} onClick={requestBrowserNotifications}>
            {language === 'ar' ? 'إشعارات المتصفح' : 'Browser Alerts'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCheck className="w-4 h-4" />}
            loading={busyAction === 'mark_all'}
            disabled={unreadCount === 0}
            onClick={async () => {
              if (busyAction) return;
              setBusyAction('mark_all');
              onUpdateWorkspace((prev) => ({
                ...prev,
                notifications: prev.notifications.map((n) => ({ ...n, read: true })),
              }));
              const ok = await syncServerNotificationsRead({ businessId: workspace.business.id, all: true });
              setBusyAction(null);
              onToast(
                ok
                  ? tr(language, 'تم تحديد كل الإشعارات كمقروءة.', 'Toutes les notifications sont marquées comme lues.', 'All notifications marked as read.')
                  : tr(language, 'تم التحديد محلياً، لكن تعذر حفظ الحالة على الخادم. أعد المحاولة.', 'Marqué localement, mais la synchronisation serveur a échoué.', 'Marked locally, but saving to the server failed. Try again.'),
                ok ? 'success' : 'error'
              );
            }}
          >
            {tr(language, 'تحديد الكل كمقروء', 'Tout marquer comme lu', 'Mark All Read')}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('notifications')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      <Card padding="md" className="space-y-1">
        <ToggleSwitch
          checked={prefs.sound}
          onChange={(next) => void updatePrefs({ ...prefs, sound: next })}
          label={language === 'ar' ? 'صوت تنبيه' : 'Notification sound'}
          description={language === 'ar' ? 'تشغيل صوت قصير عند وصول إشعار جديد.' : 'Play a short sound when a new notification arrives.'}
        />
        <ToggleSwitch
          checked={prefs.browserPush}
          onChange={(next) => void updatePrefs({ ...prefs, browserPush: next })}
          label={language === 'ar' ? 'إشعارات المتصفح' : 'Browser push notifications'}
          description={language === 'ar' ? 'إظهار إشعار من المتصفح عند وصول تنبيه جديد. يمكنك إيقافه في أي وقت.' : 'Show a browser notification for new alerts. You can turn it off at any time.'}
        />
      </Card>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'all' ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]' : 'text-[#667085]'
          }`}
        >
          {t.common.all}
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'unread' ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]' : 'text-[#667085]'
          }`}
        >
          {tr(language, 'غير مقروءة', 'Non lues', 'Unread')} ({unreadCount})
        </button>
      </div>

      <div className="space-y-3">
        {items.length === 0 ? (
          <Card padding="lg" className="text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
            {filter === 'unread' && unreadCount === 0
              ? tr(language, 'لا توجد إشعارات غير مقروءة.', 'Aucune notification non lue.', 'No unread notifications.')
              : tr(language, 'لا توجد إشعارات بعد. ستظهر هنا إشعارات الطلبات والمخزون والقنوات.', 'Aucune notification pour le moment.', 'No notifications yet. Order, stock and channel alerts will appear here.')}
          </Card>
        ) : (
          items.map((n) => (
            <Card key={n.id} padding="md" className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <button
                type="button"
                onClick={() => onOpenNotification?.(n)}
                className="text-start flex-1 cursor-pointer"
                title={language === 'ar' ? 'فتح العنصر المرتبط' : 'Open related item'}
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {n.title}
                  </span>
                  {!n.read && <StatusLabel label={language === 'ar' ? 'جديد' : 'New'} tone="accent" />}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">{n.body}</p>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenNotification && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenNotification(n)}
                  >
                    {tr(language, 'فتح', 'Ouvrir', 'Open')}
                  </Button>
                )}
                {!n.read && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        notifications: prev.notifications.map((item) =>
                          item.id === n.id ? { ...item, read: true } : item
                        ),
                      }));
                      if (n.id.startsWith('notif_')) {
                        const ok = await syncServerNotificationsRead({
                          businessId: workspace.business.id,
                          id: n.id,
                        });
                        if (!ok) {
                          onToast(
                            tr(language, 'تم التحديد محلياً، لكن تعذر حفظه على الخادم.', 'Marqué localement, synchronisation serveur échouée.', 'Marked locally, but saving to the server failed.'),
                            'error'
                          );
                        }
                      }
                    }}
                  >
                    {tr(language, 'مقروء', 'Lu', 'Read')}
                  </Button>
                )}
                <button
                  type="button"
                  aria-label={tr(language, 'حذف', 'Supprimer', 'Delete') + ' ' + n.title}
                  disabled={busyAction === n.id}
                  onClick={async () => {
                    if (busyAction) return;
                    setBusyAction(n.id);
                    const isServer = n.id.startsWith('notif_');
                    let ok = true;
                    if (isServer && workspace.business.id !== 'pending_store') {
                      ok = await syncServerNotificationDelete(n.id);
                    }
                    if (ok) {
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        notifications: prev.notifications.filter((item) => item.id !== n.id),
                      }));
                    }
                    setBusyAction(null);
                    onToast(
                      ok
                        ? tr(language, 'تم حذف الإشعار.', 'Notification supprimée.', 'Notification deleted.')
                        : tr(language, 'تعذر حذف الإشعار. أعد المحاولة.', 'Impossible de supprimer la notification.', 'Could not delete the notification. Try again.'),
                      ok ? 'success' : 'error'
                    );
                  }}
                  className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </Card>
          ))
        )}
      </div>
    </div>
  );
};

interface SettingsPageProps {
  workspace: WorkspaceState;
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onSaveBusinessProfile?: (workspaceOverride?: WorkspaceState) => Promise<boolean>;
  autoSaveStatus?: 'idle' | 'saving' | 'saved' | 'error';
  onNavigate: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  isPlatformAdmin?: boolean;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  workspace,
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onUpdateWorkspace,
  onSaveBusinessProfile,
  autoSaveStatus = 'idle',
  onNavigate,
  onStartTour,
  onToast,
  isPlatformAdmin = false,
}) => {
  const t = getTranslations(language);
  const [sectionTab, setSectionTab] = useState<
    | 'general'
    | 'delivery'
    | 'ai'
    | 'facebook'
    | 'notifications'
    | 'team'
    | 'billing'
    | 'security'
    | 'policy'
    | 'advanced'
  >('general');
  const [settingsPrefs, setSettingsPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('support_agent');
  const [newArea, setNewArea] = useState('');
  const [newFee, setNewFee] = useState('500');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [invitingMember, setInvitingMember] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const saveWorkspaceWithFeedback = async (
    next: WorkspaceState,
    successMsg: string,
    failureMsg: string
  ) => {
    onUpdateWorkspace(() => next);
    if (!onSaveBusinessProfile) {
      onToast(
        tr(language, 'تم التطبيق محلياً فقط. تعذر الحفظ على الخادم.', 'Appliqué localement seulement. Échec de l\'enregistrement serveur.', 'Applied locally only. Saving to the server failed.'),
        'error'
      );
      return;
    }
    setSavingProfile(true);
    try {
      const ok = await onSaveBusinessProfile(next);
      onToast(ok ? successMsg : failureMsg, ok ? 'success' : 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const saveNotificationPrefsFromSettings = async (next: NotificationPrefs) => {
    if (next.browserPush) {
      if (typeof Notification === 'undefined') {
        onToast(
          tr(language, 'إشعارات المتصفح غير مدعومة في هذا المتصفح.', 'Notifications navigateur indisponibles.', 'Browser notifications unavailable.'),
          'info'
        );
        const fallback = { ...next, browserPush: false };
        setSettingsPrefs(fallback);
        saveNotificationPrefs(fallback);
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        const fallback = { ...next, browserPush: false };
        setSettingsPrefs(fallback);
        saveNotificationPrefs(fallback);
        onToast(
          tr(language, 'تم رفض إذن إشعارات المتصفح.', 'Autorisation refusée.', 'Browser notification permission was not granted.'),
          'info'
        );
        return;
      }
    }
    setSettingsPrefs(next);
    saveNotificationPrefs(next);
    onToast(
      tr(language, 'تم حفظ إعدادات الإشعارات.', 'Préférences de notification enregistrées.', 'Notification settings saved.'),
      'success'
    );
  };

  // Password Change State
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ msg: string; isError?: boolean } | null>(null);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    if (newPassword.length < 6) {
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل.'
            : 'New password must be at least 6 characters.',
        isError: true,
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'كلمتا المرور غير متطابقتين.'
            : 'Passwords do not match.',
        isError: true,
      });
      return;
    }

    setChangingPassword(true);
    try {
      if (auth.currentUser) {
        await updateFirebaseAccountPassword(newPassword);
      } else if (isSupabaseConfigured()) {
        const res = await updateAccountPassword(newPassword);
        if (res.error) {
          setPasswordFeedback({ msg: res.error, isError: true });
          return;
        }
      } else {
        setPasswordFeedback({
          msg:
            language === 'ar'
              ? 'يرجى تسجيل الدخول بحساب Firebase أو Supabase لتغيير كلمة المرور.'
              : 'Sign in with Firebase or Supabase to update your password.',
          isError: true,
        });
        return;
      }
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback({
        msg:
          language === 'ar'
            ? 'تم تحديث كلمة المرور بنجاح.'
            : 'Your password has been updated successfully.',
      });
      onToast(
        language === 'ar' ? 'تم تغيير كلمة المرور بنجاح.' : 'Password updated.',
        'success'
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setPasswordFeedback({
        msg: raw.includes('auth/requires-recent-login')
          ? language === 'ar'
            ? 'يتطلب تغيير كلمة المرور إعادة تسجيل الدخول حديثاً لأسباب أمنية.'
            : 'Please re-authenticate (log out and sign in again) before changing your password.'
          : raw,
        isError: true,
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const uiMode: UiMode = workspace.business.uiMode || 'simple';

  const handleExportAllJson = () => {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orderpilot-export-${workspace.business.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(language === 'ar' ? 'تم تصدير جميع بيانات المتجر.' : 'Workspace exported.', 'success');
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    setInvitingMember(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      if (authHeaders.Authorization) {
        const quotaRes = await fetch(
          `/api/subscriptions/${encodeURIComponent(workspace.business.id)}/check-quota`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              feature: 'add_team_member',
              currentTeamCount: workspace.teamMembers.length,
            }),
          }
        ).catch(() => null);
        if (quotaRes && !quotaRes.ok) {
          const data = await quotaRes.json().catch(() => ({}));
          if (quotaRes.status >= 400 && quotaRes.status < 500 && data?.reason) {
            onToast(data.reason, 'error');
            return;
          }
        }
      }

      onUpdateWorkspace((prev) => ({
        ...prev,
        teamMembers: [
          ...prev.teamMembers,
          {
            id: `mem_${Date.now()}`,
            businessId: prev.business.id,
            userId: `invited_${Date.now()}`,
            displayName: inviteName.trim(),
            email: inviteEmail.trim(),
            role: inviteRole,
            status: 'invited',
            createdAt: new Date().toISOString(),
          },
        ],
        auditLogs: [
          {
            id: `log_${Date.now()}`,
            businessId: prev.business.id,
            actorName: 'Owner',
            action: `Invited ${inviteEmail.trim()} as ${inviteRole}`,
            target: 'Team RBAC',
            createdAt: new Date().toISOString(),
          },
          ...prev.auditLogs,
        ],
      }));
      setInviteName('');
      setInviteEmail('');
      onToast(language === 'ar' ? 'تمت إضافة العضو للفريق.' : 'Team member invited.', 'success');
    } finally {
      setInvitingMember(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.settings}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tr(
              language,
              'إدارة المتجر، الذكاء الاصطناعي، أسعار التوصيل، فيسبوك، الإشعارات، الاشتراك، والحساب',
              'Boutique, IA, frais de livraison, Facebook, notifications, abonnement et compte',
              'Store, AI, delivery prices, Facebook, notifications, subscription and account'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {autoSaveStatus !== 'idle' && (
            <span
              role="status"
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
                autoSaveStatus === 'saved'
                  ? 'text-[#15803D] dark:text-[#4ADE80] border-[#16A36A]/30 bg-[#ECFDF3] dark:bg-[#0D2618]'
                  : autoSaveStatus === 'saving'
                  ? 'text-[#667085] dark:text-[#A8B3C7] border-[#E5E7EB] dark:border-[#263247]'
                  : 'text-[#B42318] dark:text-[#FCA5A5] border-[#E5484D]/30 bg-[#FEF2F2] dark:bg-[#2A1215]'
              }`}
            >
              {autoSaveStatus === 'saved'
                ? tr(language, 'تم حفظ التغييرات', 'Modifications enregistrées', 'Changes saved')
                : autoSaveStatus === 'saving'
                ? tr(language, 'جارٍ الحفظ...', 'Enregistrement...', 'Saving...')
                : tr(language, 'تعذر الحفظ — تحقق من الاتصال', 'Échec de l\'enregistrement', 'Save failed — check connection')}
            </span>
          )}
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('settings')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        {(
          [
            { id: 'general', label: tr(language, 'المتجر', 'Boutique', 'Store') },
            { id: 'ai', label: tr(language, 'الذكاء الاصطناعي', 'IA', 'AI') },
            { id: 'delivery', label: tr(language, 'التوصيل حسب الولاية', 'Livraison par wilaya', 'Delivery by wilaya') },
            { id: 'facebook', label: tr(language, 'فيسبوك', 'Facebook', 'Facebook') },
            { id: 'notifications', label: tr(language, 'الإشعارات', 'Notifications', 'Notifications') },
            { id: 'billing', label: tr(language, 'الاشتراك', 'Abonnement', 'Subscription') },
            { id: 'security', label: tr(language, 'الحساب والأمان', 'Compte et sécurité', 'Account & security') },
            { id: 'policy', label: tr(language, 'السياسات', 'Politiques', 'Policies') },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
              sectionTab === tab.id ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]' : 'text-[#667085]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {sectionTab === 'general' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">{language === 'ar' ? 'ملف المتجر' : 'Business Profile'}</h2>
            <InputField
              label={language === 'ar' ? 'اسم المتجر' : 'Business Name'}
              value={workspace.business.name}
              onChange={(e) =>
                onUpdateWorkspace((prev) => ({
                  ...prev,
                  business: { ...prev.business, name: e.target.value },
                  knowledge: { ...prev.knowledge, businessName: e.target.value },
                }))
              }
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <InputField
                label={language === 'ar' ? 'اسم المالك' : 'Owner Name'}
                value={workspace.business.ownerName || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, ownerName: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'هاتف العمل' : 'Business Phone'}
                value={workspace.business.phone || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, phone: e.target.value },
                    knowledge: { ...prev.knowledge, contactPhone: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'البريد الإلكتروني للعمل' : 'Business Email'}
                type="email"
                value={workspace.business.email || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, email: e.target.value },
                    knowledge: { ...prev.knowledge, contactEmail: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'رابط شعار المتجر' : 'Logo URL'}
                value={workspace.business.logoUrl || ''}
                placeholder="https://..."
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, logoUrl: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'البلد' : 'Country'}
                value={workspace.business.country || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, country: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'الولاية' : 'Wilaya'}
                value={workspace.business.wilaya || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, wilaya: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'المدينة' : 'City'}
                value={workspace.business.city || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, city: e.target.value },
                  }))
                }
              />
              <InputField
                label={language === 'ar' ? 'العنوان' : 'Address'}
                value={workspace.business.address || ''}
                onChange={(e) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, address: e.target.value },
                  }))
                }
              />
            </div>
            <SelectField
              label={language === 'ar' ? 'العملة الافتراضية' : 'Currency'}
              value={workspace.business.currency}
              onChange={(e) =>
                onUpdateWorkspace((prev) => ({
                  ...prev,
                  business: { ...prev.business, currency: e.target.value as Currency },
                }))
              }
            >
              <option value="DZD">DZD</option>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="MAD">MAD</option>
              <option value="TND">TND</option>
            </SelectField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium">
                  {language === 'ar' ? 'سياسة الإرجاع' : 'Return Policy'}
                </label>
                <textarea
                  rows={2}
                  value={workspace.business.returnPolicy || ''}
                  onChange={(e) =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      business: { ...prev.business, returnPolicy: e.target.value },
                      knowledge: { ...prev.knowledge, returnsPolicy: e.target.value },
                    }))
                  }
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs text-[#121A2D] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="text-xs font-medium">
                  {language === 'ar' ? 'سياسة الاستبدال' : 'Exchange Policy'}
                </label>
                <textarea
                  rows={2}
                  value={workspace.business.exchangePolicy || ''}
                  onChange={(e) =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      business: { ...prev.business, exchangePolicy: e.target.value },
                    }))
                  }
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs text-[#121A2D] dark:text-[#F8FAFC]"
                />
              </div>
            </div>
            <Button
              variant="primary"
              loading={savingProfile}
              onClick={async () => {
                const basicsCheck = validateStoreBasics(workspace.business);
                if (!basicsCheck.ok) {
                  onToast(
                    language === 'ar'
                      ? 'أكمل الحقول الإلزامية: اسم المتجر، اسم المالك، البريد، الهاتف، البلد، الولاية، المدينة، والعنوان.'
                      : 'Complete the required fields: store name, owner name, business email, phone, country, wilaya, city, and address.',
                    'error'
                  );
                  return;
                }
                if (!onSaveBusinessProfile) {
                  onToast(
                    language === 'ar'
                      ? 'تعذر حفظ الملف الشخصي في هذه الجلسة. أعد تسجيل الدخول وحاول مرة أخرى.'
                      : 'Could not save the profile in this session. Sign in again and try once more.',
                    'error'
                  );
                  return;
                }
                setSavingProfile(true);
                try {
                  const saved = await onSaveBusinessProfile();
                  onToast(
                    saved
                      ? language === 'ar'
                        ? 'تم حفظ معلومات المتجر بنجاح.'
                        : 'Store information saved successfully.'
                      : language === 'ar'
                      ? 'تعذر حفظ معلومات المتجر. تحقق من الاتصال وحاول مرة أخرى.'
                      : 'Could not save store information. Check your connection and try again.',
                    saved ? 'success' : 'error'
                  );
                } finally {
                  setSavingProfile(false);
                }
              }}
            >
              {t.common.save}
            </Button>
          </Card>

          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">{language === 'ar' ? 'اللغة والمظهر ووضع الواجهة' : 'Language, Appearance & Beginner Mode'}</h2>
            <SelectField
              label={t.topbar.language}
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as Language)}
            >
              <option value="ar">العربية (RTL)</option>
              <option value="fr">Français (LTR)</option>
              <option value="en">English (LTR)</option>
            </SelectField>
            <ToggleSwitch
              checked={theme === 'dark'}
              onChange={() => onToggleTheme()}
              label={language === 'ar' ? 'الوضع الداكن (Dark Mode)' : 'Dark Mode'}
            />

            <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2.5">
              <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'وضع سهولة الاستخدام (Beginner Mode)' : 'Interface Mode'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      id: 'simple' as UiMode,
                      title: language === 'ar' ? 'الوضع البسيط (للمبتدئين)' : 'Simple Mode (Beginner)',
                      desc:
                        language === 'ar'
                          ? 'يعرض أهم الصفحات اليومية فقط بدون تعقيد مع إبقاء بياناتك محفوظة.'
                          : 'Focuses on essential daily pages while keeping all data intact.',
                    },
                    {
                      id: 'advanced' as UiMode,
                      title: language === 'ar' ? 'الوضع المتقدم (الكامل)' : 'Advanced Mode (Full)',
                      desc:
                        language === 'ar'
                          ? 'يظهر جميع الأقسام المتقدمة (التحليلات، القواعد، القنوات، السجلات...).'
                          : 'Shows all advanced modules (Analytics, Automations, Channels, Logs).',
                    },
                  ]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      const next: WorkspaceState = {
                        ...workspace,
                        business: { ...workspace.business, uiMode: m.id },
                      };
                      void saveWorkspaceWithFeedback(
                        next,
                        m.id === 'simple'
                          ? tr(language, 'تم التبديل إلى الوضع البسيط وحفظه.', 'Mode simple activé et enregistré.', 'Switched to Simple Mode and saved.')
                          : tr(language, 'تم التبديل إلى الوضع المتقدم وحفظه.', 'Mode avancé activé et enregistré.', 'Switched to Advanced Mode and saved.'),
                        tr(language, 'تعذر حفظ وضع الواجهة. حاول مرة أخرى.', 'Échec de l\'enregistrement du mode d\'interface.', 'Could not save the interface mode. Try again.')
                      );
                    }}
                    className={`p-3 rounded-xl border text-start cursor-pointer transition-colors ${
                      uiMode === m.id
                        ? 'border-[#214FD8] bg-[#EEF3FF]/70 dark:bg-[#214FD8]/10'
                        : 'border-[#E5E7EB] dark:border-[#263247]'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                      {m.title}
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                      {m.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'delivery' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-bold">
              {tr(language, 'أسعار التوصيل حسب الولاية', 'Frais de livraison par wilaya', 'Delivery prices by wilaya')}
            </h2>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <InputField
                label={tr(language, 'الولاية / المنطقة', 'Wilaya / zone', 'Wilaya / area')}
                value={newArea}
                onChange={(e) => setNewArea(e.target.value)}
              />
              <InputField
                label={tr(language, 'السعر', 'Frais', 'Fee')}
                type="number"
                min={0}
                value={newFee}
                onChange={(e) => setNewFee(e.target.value)}
              />
              <Button
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                disabled={!newArea.trim()}
                onClick={() => {
                  const name = newArea.trim();
                  const fee = Number(newFee);
                  if (!name) {
                    onToast(tr(language, 'اكتب اسم الولاية أولاً.', 'Saisissez d’abord la wilaya.', 'Enter the wilaya name first.'), 'error');
                    return;
                  }
                  if (!Number.isFinite(fee) || fee < 0) {
                    onToast(tr(language, 'سعر التوصيل يجب أن يكون رقماً موجباً.', 'Les frais doivent être un nombre positif.', 'Delivery fee must be a positive number.'), 'error');
                    return;
                  }
                  const next: WorkspaceState = {
                    ...workspace,
                    business: {
                      ...workspace.business,
                      deliveryAreas: [
                        ...workspace.business.deliveryAreas,
                        { id: `area_${Date.now()}`, name, fee, estimatedDays: '24-48h' },
                      ],
                    },
                  };
                  setNewArea('');
                  void saveWorkspaceWithFeedback(
                    next,
                    tr(language, 'تمت إضافة الولاية وحفظ سعر التوصيل.', 'Wilaya et frais ajoutés et enregistrés.', 'Wilaya and delivery fee added and saved.'),
                    tr(language, 'تمت الإضافة محلياً، لكن تعذر الحفظ على الخادم.', 'Ajouté localement, échec de l\'enregistrement serveur.', 'Added locally, but saving to the server failed.')
                  );
                }}
              >
                {t.common.add}
              </Button>
            </div>
            {workspace.business.deliveryAreas.length === 0 ? (
              <div className="text-xs text-[#667085] dark:text-[#A8B3C7] py-3">
                {tr(language, 'لم تضف أي ولاية بعد. أضف الولايات وسعر التوصيل لكل واحدة.', 'Aucune wilaya ajoutée. Ajoutez vos wilayas et leurs frais.', 'No wilayas yet. Add your wilayas and fees.')}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
                {workspace.business.deliveryAreas.map((a) => (
                  <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{a.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num font-bold">
                        {a.fee} {workspace.business.currency}
                      </span>
                      <button
                        type="button"
                        aria-label={tr(language, 'حذف', 'Supprimer', 'Delete') + ' ' + a.name}
                        onClick={() => {
                          const next: WorkspaceState = {
                            ...workspace,
                            business: {
                              ...workspace.business,
                              deliveryAreas: workspace.business.deliveryAreas.filter((x) => x.id !== a.id),
                            },
                          };
                          void saveWorkspaceWithFeedback(
                            next,
                            tr(language, 'تم حذف الولاية وحفظ القائمة.', 'Wilaya supprimée et liste enregistrée.', 'Wilaya deleted and list saved.'),
                            tr(language, 'تعذر حفظ القائمة على الخادم.', 'Échec de l\'enregistrement serveur.', 'Could not save the list to the server.')
                          );
                        }}
                        className="p-1.5 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Button
              variant="outline"
              loading={savingProfile}
              onClick={() =>
                void saveWorkspaceWithFeedback(
                  workspace,
                  tr(language, 'تم حفظ أسعار التوصيل.', 'Frais de livraison enregistrés.', 'Delivery prices saved.'),
                  tr(language, 'تعذر حفظ أسعار التوصيل. تحقق من الاتصال.', 'Échec de l\'enregistrement des frais.', 'Could not save delivery prices. Check your connection.')
                )
              }
            >
              {tr(language, 'حفظ أسعار التوصيل', 'Enregistrer les frais', 'Save delivery prices')}
            </Button>
          </Card>

          <Card padding="lg" className="space-y-3">
            <h2 className="text-base font-bold">{tr(language, 'اختصارات الأقسام', 'Raccourcis', 'Quick links')}</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" onClick={() => onNavigate('ai_employee')}>{t.nav.ai_employee}</Button>
              <Button variant="outline" onClick={() => onNavigate('setup_assistant')}>{t.nav.setup_assistant}</Button>
              <Button variant="outline" onClick={() => onNavigate('integrations')}>{t.nav.integrations}</Button>
              <Button variant="outline" onClick={() => onNavigate('products')}>{t.nav.products}</Button>
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'ai' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-2">
            <h2 className="text-base font-bold">{tr(language, 'إعدادات الذكاء الاصطناعي', 'Paramètres IA', 'AI settings')}</h2>
            <ToggleSwitch
              checked={workspace.aiSettings.enabled}
              onChange={(v) => {
                const next: WorkspaceState = { ...workspace, aiSettings: { ...workspace.aiSettings, enabled: v } };
                void saveWorkspaceWithFeedback(next, tr(language, 'تم حفظ إعداد الذكاء.', 'Réglage IA enregistré.', 'AI setting saved.'), tr(language, 'تعذر حفظ إعداد الذكاء.', 'Échec de l\'enregistrement IA.', 'Could not save the AI setting.'));
              }}
              label={tr(language, 'تشغيل الذكاء الاصطناعي', 'Activer l’IA', 'Enable AI')}
              description={tr(language, 'السماح للنظام باستخدام الذكاء الاصطناعي للمتجر.', 'Autoriser l’IA pour cette boutique.', 'Allow AI processing for this store.')}
            />
            <ToggleSwitch
              checked={workspace.aiSettings.autoReply}
              onChange={(v) => {
                const next: WorkspaceState = { ...workspace, aiSettings: { ...workspace.aiSettings, autoReply: v } };
                void saveWorkspaceWithFeedback(next, tr(language, 'تم حفظ الرد التلقائي.', 'Réponse automatique enregistrée.', 'Auto-reply saved.'), tr(language, 'تعذر حفظ الرد التلقائي.', 'Échec de l\'enregistrement.', 'Could not save auto-reply.'));
              }}
              label={tr(language, 'الرد التلقائي على الرسائل', 'Réponse automatique', 'Automatic replies')}
              description={tr(language, 'يرد الموظف الذكي على رسائل العملاء الجديدة.', 'L’employé IA répond aux nouveaux messages.', 'The AI employee answers new customer messages.')}
            />
            <ToggleSwitch
              checked={workspace.aiSettings.requireHumanApproval}
              onChange={(v) => {
                const next: WorkspaceState = { ...workspace, aiSettings: { ...workspace.aiSettings, requireHumanApproval: v } };
                void saveWorkspaceWithFeedback(next, tr(language, 'تم حفظ إعداد الموافقة.', 'Réglage enregistré.', 'Setting saved.'), tr(language, 'تعذر الحفظ.', 'Échec de l\'enregistrement.', 'Could not save.'));
              }}
              label={tr(language, 'موافقة التاجر قبل تأكيد الطلبات', 'Validation marchand avant commande', 'Merchant approval before orders')}
            />
          </Card>
          <Card padding="lg" className="space-y-3">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tr(language, 'اللهجة، طول الرد، التعليمات، الكلمات المحظورة، والحد اليومي موجودة في صفحة الموظف الذكي.', 'Ton, longueur, instructions, sujets interdits et limite quotidienne sont sur la page Employé IA.', 'Tone, length, instructions, restricted topics and daily limits live on the AI Employee page.')}
            </p>
            <Button variant="primary" onClick={() => onNavigate('ai_employee')}>{t.nav.ai_employee}</Button>
          </Card>
        </div>
      )}

      {sectionTab === 'facebook' && (
        <Card padding="lg" className="space-y-3">
          <h2 className="text-base font-bold">{tr(language, 'ربط صفحة فيسبوك ومسنجر', 'Page Facebook et Messenger', 'Facebook Page and Messenger')}</h2>
          {(() => {
            const meta = workspace.integrations.find((i) => i.channel === 'messenger');
            const connected = meta?.status === 'connected';
            return (
              <div className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel
                    label={connected ? tr(language, 'متصل', 'Connecté', 'Connected') : tr(language, 'غير متصل', 'Non connecté', 'Not connected')}
                    tone={connected ? 'success' : 'neutral'}
                  />
                  {meta?.accountName && <span className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">{meta.accountName}</span>}
                  {meta?.pageOrPhoneId && <span className="font-mono-num">{meta.pageOrPhoneId}</span>}
                </div>
                <p>
                  {connected
                    ? tr(language, 'الرد التلقائي على مسنجر:', 'Réponse auto Messenger :', 'Messenger auto-reply:') + ' ' + (meta?.aiAutoReplyEnabled ? tr(language, 'مفعّل', 'activée', 'on') : tr(language, 'متوقف', 'désactivée', 'off'))
                    : tr(language, 'اربط صفحتك وامنح صلاحيات الرسائل لتظهر المحادثات هنا.', 'Connectez votre Page avec la permission messages.', 'Connect your Page with messaging permission to receive chats here.')}
                </p>
                <Button variant="primary" onClick={() => onNavigate('integrations')}>{t.nav.integrations}</Button>
              </div>
            );
          })()}
        </Card>
      )}

      {sectionTab === 'notifications' && (
        <Card padding="lg" className="space-y-1">
          <h2 className="text-base font-bold mb-2">{tr(language, 'إعدادات الإشعارات', 'Préférences de notification', 'Notification settings')}</h2>
          <ToggleSwitch
            checked={settingsPrefs.sound}
            onChange={(v) => void saveNotificationPrefsFromSettings({ ...settingsPrefs, sound: v })}
            label={tr(language, 'صوت تنبيه', 'Son de notification', 'Notification sound')}
            description={tr(language, 'تشغيل صوت قصير عند وصول إشعار جديد.', 'Jouer un son court à la réception.', 'Play a short sound when a new alert arrives.')}
          />
          <ToggleSwitch
            checked={settingsPrefs.browserPush}
            onChange={(v) => void saveNotificationPrefsFromSettings({ ...settingsPrefs, browserPush: v })}
            label={tr(language, 'إشعارات المتصفح', 'Notifications du navigateur', 'Browser push notifications')}
            description={tr(language, 'إظهار إشعار من المتصفح. يمكنك إيقافه في أي وقت.', 'Afficher une notification du navigateur. Désactivable à tout moment.', 'Show a browser notification. You can turn it off at any time.')}
          />
          <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] pt-2">
            {tr(language, 'تُحفظ هذه الإعدادات في هذا الجهاز والمتصفح.', 'Ces réglages sont enregistrés sur cet appareil et ce navigateur.', 'These settings are saved on this device and browser.')}
          </p>
        </Card>
      )}

      {sectionTab === 'team' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#214FD8]" />
              <h2 className="text-base font-bold">{language === 'ar' ? 'إدارة الفريق والصلاحيات' : 'Team & Role Permissions'}</h2>
            </div>
            <form onSubmit={handleInviteMember} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <InputField label={language === 'ar' ? 'الاسم' : 'Name'} value={inviteName} onChange={(e) => setInviteName(e.target.value)} required />
              <InputField label={language === 'ar' ? 'البريد' : 'Email'} type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
              <SelectField label={language === 'ar' ? 'الدور' : 'Role'} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)}>
                <option value="admin">Admin</option>
                <option value="manager">Manager</option>
                <option value="support_agent">Support Agent</option>
                <option value="viewer">Viewer</option>
              </SelectField>
              <Button type="submit" variant="primary" loading={invitingMember}>
                {language === 'ar' ? 'دعوة عضو' : 'Invite'}
              </Button>
            </form>

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
              {workspace.teamMembers.map((m) => (
                <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">{m.displayName}</div>
                    <div className="text-xs text-[#667085]">{m.email} · {m.status}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      disabled={m.role === 'owner'}
                      value={m.role}
                      onChange={(e) =>
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          teamMembers: prev.teamMembers.map((item) =>
                            item.id === m.id ? { ...item, role: e.target.value as TeamRole } : item
                          ),
                        }))
                      }
                      className="h-9 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-2 text-xs"
                    >
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="manager">Manager</option>
                      <option value="support_agent">Support Agent</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    {m.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            teamMembers: prev.teamMembers.filter((item) => item.id !== m.id),
                          }))
                        }
                        className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card padding="lg" className="space-y-3">
            <h3 className="text-sm font-bold">{language === 'ar' ? 'سجل التدقيق والنشاط (Audit Log)' : 'Activity & Audit Logs'}</h3>
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
              {workspace.auditLogs.slice(0, 8).map((log) => (
                <div key={log.id} className="py-2 flex justify-between gap-2">
                  <span>
                    <strong>{log.actorName}</strong> — {log.action} ({log.target})
                  </span>
                  <span className="font-mono-num text-[#667085]">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'billing' && (
        <SubscriptionsPage
          workspace={workspace}
          language={language}
          isCloudAuth={Boolean(auth.currentUser || isSupabaseConfigured())}
          embedded
          onNavigate={onNavigate}
          onStartTour={onStartTour}
          onToast={onToast}
        />
      )}

      {sectionTab === 'security' && (
        <div className="space-y-5">
          {isPlatformAdmin && (
            <FirebaseDiagnosticsCard
              language={language}
              authMode={auth.currentUser ? 'firebase' : isSupabaseConfigured() ? 'supabase' : 'unauthenticated'}
              authEmail={auth.currentUser?.email || workspace.subscription.billingEmail}
            />
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Account Password Change Card */}
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#214FD8]" />
              <h2 className="text-base font-bold">
                {language === 'ar' ? 'تغيير كلمة المرور وأمان الحساب' : 'Account Password & Security'}
              </h2>
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'حدّث كلمة مرور حسابك بشكل آمن عبر Firebase Auth أو Supabase Auth.'
                : 'Securely update your login password through your active authentication provider.'}
            </p>
            <form onSubmit={handlePasswordChange} className="space-y-3">
              <InputField
                label={language === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
              <InputField
                label={language === 'ar' ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
              {passwordFeedback && (
                <div
                  className={`p-2.5 rounded-xl text-xs border ${
                    passwordFeedback.isError
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border-red-200 dark:border-red-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  }`}
                >
                  {passwordFeedback.msg}
                </div>
              )}
              <Button
                type="submit"
                variant="primary"
                loading={changingPassword}
                disabled={!auth.currentUser && !isSupabaseConfigured()}
              >
                {language === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
              </Button>
            </form>
          </Card>

          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#16A36A]" />
              <h2 className="text-base font-bold">{language === 'ar' ? 'تصدير بيانات المتجر' : 'Workspace Data Export'}</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Download className="w-4 h-4" />} onClick={handleExportAllJson}>
                {language === 'ar' ? 'تصدير كامل بيانات المتجر (JSON)' : 'Export Full Workspace JSON'}
              </Button>
            </div>
          </Card>

          <Card padding="lg" className="space-y-3 border-[#E5484D]/40">
            <h2 className="text-base font-bold text-[#E5484D]">
              {language === 'ar' ? 'طلب حذف الحساب' : 'Account Deletion Request'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tr(
                language,
                'اكتب DELETE للتأكيد. سيُفتح برنامج البريد لإرسال طلب الحذف إلى فريق الدعم. راجع أيضاً صفحة حذف البيانات.',
                'Tapez DELETE pour confirmer. Votre messagerie s’ouvrira pour envoyer la demande au support. Voir aussi la page Suppression des données.',
                'Type DELETE to confirm. Your email app opens to send the deletion request to support. See also the Data Deletion page.'
              )}
            </p>
            <InputField
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="DELETE"
            />
            {!confirmDeleteOpen ? (
              <Button
                variant="danger"
                disabled={deleteConfirm !== 'DELETE'}
                onClick={() => setConfirmDeleteOpen(true)}
              >
                {language === 'ar' ? 'متابعة طلب الحذف' : 'Request Account Deletion'}
              </Button>
            ) : (
              <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/40 space-y-2 text-xs">
                <div className="font-bold text-[#E5484D]">
                  {language === 'ar'
                    ? 'هل أنت متأكد تماماً من تسجيل طلب حذف المتجر؟'
                    : 'Are you sure you want to log a store deletion request?'}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      const subject = encodeURIComponent('Data Deletion Request - OrderPilot AI');
                      const body = encodeURIComponent(
                        `Business: ${workspace.business.name}\nBusiness ID: ${workspace.business.id}\nAccount email: ${auth.currentUser?.email || workspace.business.email || ''}\n\nPlease delete my OrderPilot AI account and store data.`
                      );
                      window.location.href = `mailto:ramineger675@gmail.com?subject=${subject}&body=${body}`;
                      setDeleteConfirm('');
                      setConfirmDeleteOpen(false);
                      onToast(
                        tr(language, 'فُتح برنامج البريد لطلب الحذف. أرسل الرسالة لتأكيد الطلب.', 'Votre messagerie est ouverte. Envoyez l’e-mail pour confirmer.', 'Your email app opened. Send the email to confirm the request.'),
                        'info'
                      );
                    }}
                  >
                    {tr(language, 'نعم، فتح البريد وإرسال الطلب', 'Oui, ouvrir l’e-mail', 'Yes, open email request')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmDeleteOpen(false)}
                  >
                    {t.common.cancel}
                  </Button>
                </div>
                <a href="/data-deletion" target="_blank" rel="noopener noreferrer" className="text-[#214FD8] underline inline-block">
                  {tr(language, 'قراءة صفحة حذف البيانات', 'Lire la page Suppression des données', 'Read the Data Deletion page')}
                </a>
              </div>
            )}
          </Card>
          </div>
        </div>
      )}
      {sectionTab === 'policy' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-2">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#214FD8]" />
              <h2 className="text-base font-bold">
                {language === 'ar' ? 'السياسات والخصوصية' : 'Policies & Privacy'}
              </h2>
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'راجع سياسة الخصوصية وشروط استخدام المنصة هنا.'
                : 'Review the Privacy Policy and platform terms here.'}
            </p>
          </Card>
          <PrivacyPolicyPage language={language} />
        </div>
      )}
    </div>
  );
};
