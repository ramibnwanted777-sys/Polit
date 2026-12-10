import React, { useState } from 'react';
import {
  Bell,
  CheckCheck,
  CreditCard,
  Download,
  HelpCircle,
  Plus,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type { Currency, Language, NavSectionId, TeamRole, ThemeMode, UiMode } from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { getTranslations } from '../shared/i18n';
import { AiProvidersPage } from './AiProvidersPage';
import { Button, Card, InputField, SelectField, StatusLabel, ToggleSwitch } from './ui/Primitives';

interface NotificationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const items = workspace.notifications.filter((n) =>
    filter === 'unread' ? !n.read : true
  );

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      onToast('Browser notifications unavailable.', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    onToast(
      perm === 'granted'
        ? language === 'ar'
          ? 'تم تفعيل إشعارات المتصفح.'
          : 'Browser notifications enabled.'
        : language === 'ar'
        ? 'تم رفض إذن إشعارات المتصفح.'
        : 'Browser notification permission not granted.',
      perm === 'granted' ? 'success' : 'info'
    );
  };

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
            onClick={() =>
              onUpdateWorkspace((prev) => ({
                ...prev,
                notifications: prev.notifications.map((n) => ({ ...n, read: true })),
              }))
            }
          >
            {language === 'ar' ? 'تحديد الكل كمقروء' : 'Mark All Read'}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('notifications')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'all' ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
          }`}
        >
          {t.common.all}
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
            filter === 'unread' ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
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
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {n.title}
                  </span>
                  {!n.read && <StatusLabel label={language === 'ar' ? 'جديد' : 'New'} tone="accent" />}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">{n.body}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!n.read && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onUpdateWorkspace((prev) => ({
                        ...prev,
                        notifications: prev.notifications.map((item) =>
                          item.id === n.id ? { ...item, read: true } : item
                        ),
                      }))
                    }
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
  onNavigate: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onResetDemo: () => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  workspace,
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onUpdateWorkspace,
  onNavigate,
  onStartTour,
  onResetDemo,
  onToast,
}) => {
  const t = getTranslations(language);
  const [sectionTab, setSectionTab] = useState<
    'general' | 'delivery' | 'team' | 'billing' | 'security' | 'advanced'
  >('general');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('support_agent');
  const [newArea, setNewArea] = useState('');
  const [newFee, setNewFee] = useState('500');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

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

  const handleInviteMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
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
  };

  const plans = [
    {
      id: 'free_trial',
      name: 'Free Trial',
      price: '0 DZD',
      limits: '100 conversations · 1 channel · 20 products · 2 team members',
    },
    {
      id: 'starter',
      name: 'Starter',
      price: '3,900 DZD / mo',
      limits: '1,000 conversations · 2 channels · 100 products · 3 team members',
    },
    {
      id: 'pro',
      name: 'Pro',
      price: '7,900 DZD / mo',
      limits: '5,000 conversations · 3 channels · Unlimited products · 10 team members',
    },
    {
      id: 'business',
      name: 'Business',
      price: '14,900 DZD / mo',
      limits: 'Unlimited conversations · 3 channels · Priority RBAC & Audit Logs',
    },
  ] as const;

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
            { id: 'security', label: language === 'ar' ? 'الخصوصية والبيانات' : 'Privacy & Export' },
            { id: 'advanced', label: language === 'ar' ? 'إعدادات متقدمة' : 'Advanced' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${
              sectionTab === tab.id ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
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
            <Button
              variant="primary"
              onClick={() =>
                onToast(language === 'ar' ? 'تم حفظ إعدادات المتجر.' : 'Store settings saved.', 'success')
              }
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
                        ? 'border-[#FF7A36] bg-[#FFF0E8]/70 dark:bg-[#FF7A36]/10'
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
              <Users className="w-5 h-5 text-[#FF7A36]" />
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
              <Button type="submit" variant="primary">{language === 'ar' ? 'دعوة عضو' : 'Invite'}</Button>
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
        <div className="space-y-5">
          <Card padding="md">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#FF7A36]" />
                <div>
                  <div className="text-sm font-bold">
                    {language === 'ar' ? 'الخطة الحالية:' : 'Current Plan:'} {workspace.subscription.plan}
                  </div>
                  <div className="text-xs text-[#667085]">
                    {language === 'ar'
                      ? 'فوترة المنصة منفصلة تماماً عن مزودي الذكاء المجانيين (BYOK).'
                      : 'SaaS subscription billing is strictly separated from AI API providers.'}
                  </div>
                </div>
              </div>
              <StatusLabel label={workspace.subscription.status} tone="info" />
            </div>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.map((p) => {
              const isCurrent = workspace.subscription.plan === p.id;
              return (
                <Card key={p.id} padding="md" className="flex flex-col justify-between space-y-4">
                  <div>
                    <div className="text-sm font-bold">{p.name}</div>
                    <div className="font-mono-num text-xl font-bold text-[#FF7A36] mt-1">{p.price}</div>
                    <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-2 leading-relaxed">
                      {p.limits}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={isCurrent ? 'secondary' : 'outline'}
                    disabled={isCurrent}
                    onClick={() =>
                      onToast(
                        language === 'ar'
                          ? 'بوابة الدفع غير مفعلة بعد: لا توجد بيانات اعتماد دفع حقيقية لتأكيد الترقية.'
                          : 'Payment gateway not configured: real payment credentials required before confirming upgrade.',
                        'info'
                      )
                    }
                  >
                    {isCurrent
                      ? language === 'ar'
                        ? 'خطتك الحالية'
                        : 'Current Plan'
                      : language === 'ar'
                      ? 'طلب ترقية'
                      : 'Request Upgrade'}
                  </Button>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {sectionTab === 'security' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#16A36A]" />
              <h2 className="text-base font-bold">{language === 'ar' ? 'تصدير البيانات وإعادة ضبط التجربة' : 'Data Export & Demo Reset'}</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Download className="w-4 h-4" />} onClick={handleExportAllJson}>
                {language === 'ar' ? 'تصدير كامل بيانات المتجر (JSON)' : 'Export Full Workspace JSON'}
              </Button>
              {workspace.business.isDemo && (
                <Button variant="outline" onClick={onResetDemo}>
                  {t.resetDemo}
                </Button>
              )}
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
      )}
      {sectionTab === 'advanced' && (
        <div className="space-y-5">
          <Card padding="lg" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'مزود الذكاء الاصطناعي المخصص (اختياري للمتقدمين فقط)'
                    : 'Custom AI Provider Connection (Optional Advanced)'}
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                  {language === 'ar'
                    ? 'بشكل افتراضي، يعمل موظفك الذكي عبر خدمة المنصة بدون أي مفاتيح. يمكنك تفعيل هذا الخيار فقط إذا أردت ربط مفتاح خاص بك.'
                    : 'By default your AI Employee uses OrderPilot managed AI with zero keys required. Enable this override only if you prefer your own credentials.'}
                </p>
              </div>
              <ToggleSwitch
                checked={Boolean(workspace.business.customAiOverrideEnabled)}
                onChange={(v) =>
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    business: { ...prev.business, customAiOverrideEnabled: v },
                  }))
                }
                label={
                  language === 'ar'
                    ? 'استخدام مزود مخصص بدلاً من المنصة'
                    : 'Use Custom Provider Override'
                }
              />
            </div>
          </Card>

          <AiProvidersPage
            workspace={workspace}
            language={language}
            onUpdateWorkspace={onUpdateWorkspace}
            onStartTour={onStartTour}
            onToast={onToast}
          />
        </div>
      )}
    </div>
  );
};
