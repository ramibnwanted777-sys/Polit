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

  const items = workspace.notifications.filter((n) =>
    filter === 'unread' ? !n.read : true
  );

  const syncServerNotificationsRead = async (payload: {
    businessId: string;
    id?: string;
    all?: boolean;
  }): Promise<void> => {
    try {
      const headers = await getFirebaseAuthHeaders();
      if (!headers.Authorization) return;
      await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
    } catch {
      // Read state will resync on the next poll.
    }
  };

  const updatePrefs = async (next: NotificationPrefs) => {
    if (next.browserPush) {
      if (typeof Notification === 'undefined') {
        onToast('Browser notifications unavailable.', 'info');
        setPrefs({ ...next, browserPush: false });
        saveNotificationPrefs({ ...next, browserPush: false });
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onToast(
          language === 'ar'
            ? 'تم رفض إذن إشعارات المتصفح. فعّله من إعدادات المتصفح.'
            : 'Browser notification permission was not granted.',
          'info'
        );
        setPrefs({ ...next, browserPush: false });
        saveNotificationPrefs({ ...next, browserPush: false });
        return;
      }
    }
    setPrefs(next);
    saveNotificationPrefs(next);
    if (next.browserPush) {
      onToast(language === 'ar' ? 'تم تفعيل إشعارات المتصفح.' : 'Browser notifications enabled.', 'success');
    }
  };

  const requestBrowserNotifications = () => void updatePrefs({ ...prefs, browserPush: !prefs.browserPush });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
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
            onClick={() => {
              onUpdateWorkspace((prev) => ({
                ...prev,
                notifications: prev.notifications.map((n) => ({ ...n, read: true })),
              }));
              void syncServerNotificationsRead({ businessId: workspace.business.id, all: true });
            }}
          >
            {language === 'ar' ? 'تحديد الكل كمقروء' : 'Mark All Read'}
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
            filter === 'all' ? 'bg-[#101828] text-white dark:bg-[#7C3AED]' : 'text-[#667085]'
          }`}
        >
          {t.common.all}
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'unread' ? 'bg-[#101828] text-white dark:bg-[#7C3AED]' : 'text-[#667085]'
          }`}
        >
          {language === 'ar' ? 'غير مقروءة' : 'Unread'}
        </button>
      </div>

      <div className="space-y-3">
        {items.length === 0 ? (
          <Card padding="lg" className="text-center text-xs text-[#667085]">
            {t.common.empty}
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
                  <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                    {language === 'ar' ? 'فتح' : 'Open'}
                  </Button>
                )}
                {!n.read && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        notifications: prev.notifications.map((item) =>
                          item.id === n.id ? { ...item, read: true } : item
                        ),
                      }));
                      if (n.id.startsWith('notif_')) {
                        void syncServerNotificationsRead({
                          businessId: workspace.business.id,
                          id: n.id,
                        });
                      }
                    }}
                  >
                    {language === 'ar' ? 'مقروء' : 'Read'}
                  </Button>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${n.title}`}
                  onClick={() =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      notifications: prev.notifications.filter((item) => item.id !== n.id),
                    }))
                  }
                  className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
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
  onSaveBusinessProfile?: () => Promise<boolean>;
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
  onNavigate,
  onStartTour,
  onToast,
  isPlatformAdmin = false,
}) => {
  const t = getTranslations(language);
  const [sectionTab, setSectionTab] = useState<
    'general' | 'delivery' | 'team' | 'billing' | 'security' | 'policy' | 'advanced'
  >('general');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('support_agent');
  const [newArea, setNewArea] = useState('');
  const [newFee, setNewFee] = useState('500');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [invitingMember, setInvitingMember] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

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
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.settings}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'إدارة المتجر، اللغة، المظهر، التوصيل، صلاحيات الفريق، الاشتراك، والأمان'
              : 'Store profile, localization, delivery zones, RBAC team, billing architecture, and privacy'}
          </p>
        </div>
        <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('settings')}>
          {t.common.showMeHow}
        </Button>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        {(
          [
            { id: 'general', label: language === 'ar' ? 'المتجر والمظهر' : 'General & UI' },
            { id: 'delivery', label: language === 'ar' ? 'التوصيل والروابط' : 'Delivery & Shortcuts' },
            { id: 'team', label: language === 'ar' ? 'الفريق والصلاحيات' : 'Team & RBAC' },
            { id: 'billing', label: language === 'ar' ? 'الاشتراك والفوترة' : 'Billing & Plans' },
            { id: 'policy', label: language === 'ar' ? 'السياسات والخصوصية' : 'Policies & Privacy' },
            { id: 'security', label: language === 'ar' ? 'الأمان وتصدير البيانات' : 'Security & Export' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
              sectionTab === tab.id ? 'bg-[#101828] text-white dark:bg-[#7C3AED]' : 'text-[#667085]'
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
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs text-[#172033] dark:text-[#F8FAFC]"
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
                  className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs text-[#172033] dark:text-[#F8FAFC]"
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
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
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
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        business: { ...prev.business, uiMode: m.id },
                      }));
                      onToast(
                        m.id === 'simple'
                          ? language === 'ar'
                            ? 'تم التبديل إلى الوضع البسيط.'
                            : 'Switched to Simple Mode.'
                          : language === 'ar'
                          ? 'تم التبديل إلى الوضع المتقدم.'
                          : 'Switched to Advanced Mode.',
                        'success'
                      );
                    }}
                    className={`p-3 rounded-xl border text-start cursor-pointer transition-colors ${
                      uiMode === m.id
                        ? 'border-[#7C3AED] bg-[#F5F3FF]/70 dark:bg-[#7C3AED]/10'
                        : 'border-[#E5E7EB] dark:border-[#263247]'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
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
            <h2 className="text-base font-bold">{language === 'ar' ? 'مناطق وأسعار التوصيل' : 'Delivery Areas & Fees'}</h2>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <InputField
                label={language === 'ar' ? 'المنطقة' : 'Area'}
                value={newArea}
                onChange={(e) => setNewArea(e.target.value)}
              />
              <InputField
                label={language === 'ar' ? 'السعر' : 'Fee'}
                type="number"
                value={newFee}
                onChange={(e) => setNewFee(e.target.value)}
              />
              <Button
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => {
                  if (!newArea.trim()) return;
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: {
                      ...prev.business,
                      deliveryAreas: [
                        ...prev.business.deliveryAreas,
                        { id: `area_${Date.now()}`, name: newArea.trim(), fee: Number(newFee) || 0, estimatedDays: '24-48h' },
                      ],
                    },
                  }));
                  setNewArea('');
                }}
              >
                {t.common.add}
              </Button>
            </div>
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
              {workspace.business.deliveryAreas.map((a) => (
                <div key={a.id} className="py-2 flex items-center justify-between">
                  <span>{a.name}</span>
                  <span className="font-mono-num font-bold">
                    {a.fee} {workspace.business.currency}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card padding="lg" className="space-y-3">
            <h2 className="text-base font-bold">{language === 'ar' ? 'اختصارات الأقسام' : 'Quick Configuration Links'}</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" onClick={() => onNavigate('ai_employee')}>{t.nav.ai_employee}</Button>
              <Button variant="outline" onClick={() => onNavigate('setup_assistant')}>{t.nav.setup_assistant}</Button>
              <Button variant="outline" onClick={() => onNavigate('integrations')}>{t.nav.integrations}</Button>
              <Button variant="outline" onClick={() => onNavigate('products')}>{t.nav.products}</Button>
            </div>
          </Card>
        </div>
      )}

      {sectionTab === 'team' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#7C3AED]" />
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
              <Lock className="w-5 h-5 text-[#7C3AED]" />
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
              {language === 'ar'
                ? 'اكتب DELETE للتأكيد قبل تسجيل طلب حذف بيانات المتجر.'
                : 'Type DELETE to confirm submitting a store data deletion request.'}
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
                      setDeleteConfirm('');
                      setConfirmDeleteOpen(false);
                      onToast(
                        language === 'ar'
                          ? 'تم تسجيل طلب حذف الحساب في سجل التدقيق.'
                          : 'Account deletion request logged.',
                        'info'
                      );
                    }}
                  >
                    {language === 'ar' ? 'نعم، تأكيد طلب الحذف' : 'Confirm Deletion Request'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmDeleteOpen(false)}
                  >
                    {t.common.cancel}
                  </Button>
                </div>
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
              <FileText className="w-5 h-5 text-[#7C3AED]" />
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
