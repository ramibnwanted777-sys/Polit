import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  Facebook,
  HelpCircle,
  Link2,
  RefreshCw,
  Shield,
  Unlink,
} from 'lucide-react';
import type {
  ChannelIntegration,
  ChannelType,
  Language,
  MessengerDiagnosticsReport,
  NavSectionId,
} from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField, Modal, StatusLabel } from './ui/Primitives';

interface AdministeredMetaPage {
  id: string;
  name: string;
  category?: string;
  canMessage?: boolean;
}

interface IntegrationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  getIdToken?: () => Promise<string | null>;
  onSyncStoreContext?: () => Promise<void>;
  onRefreshMessengerStatus?: () => Promise<void>;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return typeof window !== 'undefined' && origin === window.location.origin;
}

export const IntegrationsPage: React.FC<IntegrationsPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  getIdToken,
  onSyncStoreContext,
  onRefreshMessengerStatus,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [connectChannel, setConnectChannel] = useState<ChannelType | null>(null);
  const [accessToken, setAccessToken] = useState('');
  const [pageOrPhoneId, setPageOrPhoneId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // Meta OAuth Page Picker state
  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [availablePages, setAvailablePages] = useState<AdministeredMetaPage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState('');
  const [selectingPage, setSelectingPage] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [messengerDiagReport, setMessengerDiagReport] =
    useState<MessengerDiagnosticsReport | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = getIdToken ? await getIdToken() : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, [getIdToken]);

  const updateIntegration = useCallback(
    (channel: ChannelType, patch: Partial<ChannelIntegration>) => {
      onUpdateWorkspace((prev) => ({
        ...prev,
        integrations: prev.integrations.map((i) =>
          i.channel === channel ? { ...i, ...patch, updatedAt: new Date().toISOString() } : i
        ),
      }));
    },
    [onUpdateWorkspace]
  );

  const loadAuthorizedFacebookPages = useCallback(async (): Promise<boolean> => {
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/oauth/pages?businessId=${encodeURIComponent(
          workspace.business.id
        )}`,
        {
          headers,
          credentials: 'include',
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        pages?: AdministeredMetaPage[];
        error?: string;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.pages)) {
        if (data.error) {
          setOauthError(data.error);
          onToast(data.error, 'error');
        }
        return false;
      }
      setAvailablePages(data.pages);
      setSelectedPageId(data.pages[0]?.id || '');
      setPagePickerOpen(true);
      setOauthError(null);
      return true;
    } catch {
      return false;
    }
  }, [authHeaders, onToast, workspace.business.id]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);
        void loadAuthorizedFacebookPages();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);
        const errMsg = String(event.data?.error || 'Meta OAuth authentication failed.');
        setOauthError(errMsg);
        onToast(errMsg, 'error');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [loadAuthorizedFacebookPages, onToast, stopPopupPolling]);

  const handleStartMetaOAuth = async () => {
    if (!isCloudAuth || workspace.business.isDemo) {
      onToast(
        language === 'ar'
          ? 'يرجى تسجيل الدخول بحساب متجر حقيقي لربط صفحة فيسبوك رسمياً (لا يتم استخدام ربط وهمي).'
          : 'Sign in with a real store account to connect a live Facebook Page via Meta OAuth.',
        'error'
      );
      return;
    }

    setOauthError(null);
    setOauthConnecting(true);
    try {
      if (onSyncStoreContext) {
        await onSyncStoreContext();
      }
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/oauth/url?businessId=${encodeURIComponent(
          workspace.business.id
        )}`,
        {
          headers,
          credentials: 'include',
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.url) {
        const errMsg = data.error || 'Could not start Facebook OAuth flow.';
        setOauthConnecting(false);
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return;
      }

      const popup = window.open(data.url, 'meta_oauth_popup', 'width=640,height=740');
      if (!popup) {
        setOauthConnecting(false);
        const popupMsg =
          language === 'ar'
            ? 'يرجى السماح بالنوافذ المنبثقة لهذا الموقع لإتمام ربط صفحة فيسبوك.'
            : 'Please allow popups for this site to connect your Facebook Page.';
        setOauthError(popupMsg);
        onToast(popupMsg, 'error');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);
        await loadAuthorizedFacebookPages();
      }, 500);
    } catch (err) {
      setOauthConnecting(false);
      const msg = err instanceof Error ? err.message : 'Meta OAuth error.';
      setOauthError(msg);
      onToast(msg, 'error');
    }
  };

  const handleSelectFacebookPage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPageId) return;
    setSelectingPage(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/integrations/messenger/oauth/select-page', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({
          businessId: workspace.business.id,
          pageId: selectedPageId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string;
        error?: string;
        integration?: {
          status: 'connected' | 'disconnected' | 'error';
          accountName: string;
          pageOrPhoneId: string;
          webhookVerified: boolean;
          tokenStatus?: ChannelIntegration['tokenStatus'];
          aiAutoReplyEnabled: boolean;
          lastError?: string;
          connectedAt?: string;
        };
      };

      if (!res.ok || !data.ok || !data.integration) {
        const errMsg = data.error || 'Failed to connect selected Facebook Page.';
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return;
      }

      updateIntegration('messenger', {
        status: data.integration.status,
        accountName: data.integration.accountName,
        pageOrPhoneId: data.integration.pageOrPhoneId,
        webhookVerified: data.integration.webhookVerified,
        tokenStatus: data.integration.tokenStatus,
        aiAutoReplyEnabled: data.integration.aiAutoReplyEnabled,
        lastError: data.integration.lastError,
        connectedAt: data.integration.connectedAt,
        lastCheckedAt: new Date().toISOString(),
      });

      setPagePickerOpen(false);
      setAvailablePages([]);
      if (onRefreshMessengerStatus) {
        await onRefreshMessengerStatus();
      }

      if (data.warning) {
        onToast(data.warning, 'info');
      } else {
        onToast(
          language === 'ar'
            ? `تم ربط صفحة "${data.integration.accountName}" بنجاح.`
            : `Connected Facebook Page "${data.integration.accountName}".`,
          'success'
        );
      }
    } finally {
      setSelectingPage(false);
    }
  };

  const handleToggleMessengerAi = async (nextEnabled: boolean) => {
    setBusy('messenger_ai');
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/integrations/messenger/ai-toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          businessId: workspace.business.id,
          enabled: nextEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Could not update Messenger AI setting.', 'error');
        return;
      }
      updateIntegration('messenger', {
        aiAutoReplyEnabled: nextEnabled,
      });
      onToast(
        nextEnabled
          ? language === 'ar'
            ? 'تم تفعيل الرد التلقائي بالذكاء الاصطناعي على مسنجر.'
            : 'Messenger AI auto-replies enabled.'
          : language === 'ar'
          ? 'تم إيقاف الرد التلقائي على مسنجر — تبقى المحادثات للرد اليدوي.'
          : 'Messenger AI auto-replies paused — manual replies remain active.',
        'info'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectChannel) return;
    if (!isCloudAuth || workspace.business.isDemo) {
      onToast(
        language === 'ar'
          ? 'يتطلب الربط الرسمي تسجيل الدخول بحساب متجر حقيقي.'
          : 'Official channel connection requires signing in with a real store account.',
        'error'
      );
      return;
    }

    setBusy(connectChannel);
    try {
      if (onSyncStoreContext) {
        await onSyncStoreContext();
      }
      const headers = await authHeaders();
      const res = await fetch(`/api/integrations/${connectChannel}/connect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          businessId: workspace.business.id,
          accessToken,
          pageOrPhoneId,
          appSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        updateIntegration(connectChannel, {
          status: 'error',
          lastError: data.error || 'Meta API connection check failed.',
        });
        onToast(data.error || 'Verification failed. Channel remains disconnected.', 'error');
        return;
      }
      updateIntegration(connectChannel, {
        status: 'connected',
        accountName: data.accountName || pageOrPhoneId,
        pageOrPhoneId,
        webhookVerified: true,
        tokenStatus: 'valid',
        lastCheckedAt: new Date().toISOString(),
        lastError: undefined,
      });
      setConnectChannel(null);
      setAccessToken('');
      setPageOrPhoneId('');
      onToast(
        language === 'ar'
          ? `تم التحقق من ربط قناة ${t.channels[connectChannel]} بنجاح.`
          : `${t.channels[connectChannel]} verified and connected.`,
        'success'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async (channel: ChannelType) => {
    setBusy(channel);
    try {
      const headers = await authHeaders();
      if (channel === 'messenger') {
        const res = await fetch('/api/integrations/messenger/diagnostics', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({ businessId: workspace.business.id }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          report?: MessengerDiagnosticsReport;
          integration?: Partial<ChannelIntegration>;
          error?: string;
        };
        if (data.report) {
          setMessengerDiagReport(data.report);
          updateIntegration('messenger', {
            status: data.report.messengerConnected ? 'connected' : 'error',
            accountName: data.report.pageName || data.integration?.accountName,
            tokenStatus: data.integration?.tokenStatus,
            webhookVerified: data.report.checks.webhookVerification.status === 'passed',
            lastCheckedAt: data.report.testedAt,
            lastError: data.report.messengerConnected
              ? undefined
              : data.report.recommendedFix || data.report.errorCategory,
          });
          onToast(
            data.report.messengerConnected
              ? language === 'ar'
                ? 'اتصال صفحة فيسبوك ومسنجر سليم ومفعّل.'
                : 'Facebook Messenger checks passed and connection is verified.'
              : data.report.recommendedFix ||
                  data.report.errorCategory ||
                  'Messenger diagnostics found an issue.',
            data.report.messengerConnected ? 'success' : 'error'
          );
        } else {
          onToast(data.error || 'Failed to run Messenger diagnostics.', 'error');
        }
        return;
      }

      const res = await fetch(`/api/integrations/${channel}/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      const data = await res.json();
      updateIntegration(channel, {
        status: data.ok ? 'connected' : 'error',
        accountName: data.accountName || undefined,
        tokenStatus: data.tokenStatus,
        lastCheckedAt: new Date().toISOString(),
        lastError: data.ok ? undefined : data.error,
      });
      onToast(
        data.ok ? 'Channel connection healthy.' : data.error || 'Test failed.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async (channel: ChannelType) => {
    setBusy(`disconnect_${channel}`);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/integrations/${channel}/disconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onToast(err.error || 'Failed to disconnect channel.', 'error');
        return;
      }
      updateIntegration(channel, {
        status: 'disconnected',
        accountName: '',
        pageOrPhoneId: '',
        webhookVerified: false,
        tokenStatus: undefined,
        lastError: undefined,
      });
      onToast(language === 'ar' ? 'تم فصل القناة بأمان.' : 'Channel disconnected.', 'info');
    } finally {
      setBusy(null);
    }
  };

  const copyValue = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onToast(language === 'ar' ? 'تم النسخ.' : 'Copied to clipboard.', 'success');
    } catch {
      onToast(val, 'info');
    }
  };

  const webhookBase = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.integrations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'ربط رسمي وآمن عبر Meta OAuth و Graph API — الرموز مشفرة بالكامل على الخادم'
              : 'Official Meta OAuth & Graph API integrations — access tokens remain encrypted on the server'}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          icon={<HelpCircle className="w-4 h-4" />}
          onClick={() => onStartTour('integrations')}
        >
          {t.common.showMeHow}
        </Button>
      </div>

      {oauthError && (
        <div
          role="alert"
          className="rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] px-4 py-3 text-xs text-[#E5484D] flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{oauthError}</div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {workspace.integrations.map((intg) => {
          const isMessenger = intg.channel === 'messenger';
          const isComingSoon = !isMessenger;
          const isConnected = isMessenger && intg.status === 'connected';
          const tokenExpired = isMessenger && intg.tokenStatus === 'expired';

          return (
            <Card
              key={intg.channel}
              padding="lg"
              className={`space-y-4 flex flex-col justify-between ${
                isComingSoon ? 'opacity-85' : ''
              }`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                      {isMessenger
                        ? 'Meta OAuth · Messenger API (V1 Live)'
                        : language === 'ar'
                        ? 'قريباً في الإصدار القادم'
                        : 'Meta Official API · Coming Soon'}
                    </div>
                    <h2 className="text-base font-bold mt-0.5">{t.channels[intg.channel]}</h2>
                  </div>
                  <StatusLabel
                    label={
                      isComingSoon
                        ? language === 'ar'
                          ? 'قريباً'
                          : language === 'fr'
                          ? 'Bientôt'
                          : 'Coming Soon'
                        : tokenExpired
                        ? language === 'ar'
                          ? 'الرمز منتهي'
                          : 'Token Expired'
                        : isConnected
                        ? t.statuses.connected
                        : intg.status === 'demo'
                        ? t.common.demoTag
                        : intg.status === 'error'
                        ? t.statuses.error
                        : t.statuses.not_configured
                    }
                    tone={
                      isComingSoon
                        ? 'info'
                        : isConnected && !tokenExpired
                        ? 'success'
                        : intg.status === 'demo'
                        ? 'warning'
                        : intg.status === 'error' || tokenExpired
                        ? 'danger'
                        : 'neutral'
                    }
                  />
                </div>

                {isComingSoon ? (
                  <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] p-3 text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                    {intg.channel === 'instagram'
                      ? language === 'ar'
                        ? 'تكامل Instagram DM قيد التجهيز وسيُتاح قريباً بعد إكمال قناة Facebook Messenger في الإصدار الأول.'
                        : language === 'fr'
                        ? 'L’intégration officielle Instagram DM arrive bientôt après la V1 Messenger.'
                        : 'Official Instagram DM integration is coming soon while V1 launches live on Facebook Messenger.'
                      : language === 'ar'
                      ? 'تكامل WhatsApp Cloud API قيد التجهيز وسيُتاح قريباً بعد إطلاق قناة Facebook Messenger في الإصدار الأول.'
                      : language === 'fr'
                      ? 'L’intégration officielle WhatsApp Cloud API arrive bientôt après la V1 Messenger.'
                      : 'Official WhatsApp Cloud API integration is coming soon while V1 launches live on Facebook Messenger.'}
                  </div>
                ) : (
                  <div className="text-xs space-y-1.5 text-[#667085] dark:text-[#A8B3C7]">
                    <div>
                      <strong>
                        {language === 'ar' ? 'الصفحة المربوطة:' : 'Connected Page:'}
                      </strong>{' '}
                      <span className="text-[#172033] dark:text-[#F8FAFC] font-medium">
                        {intg.accountName || '—'}
                      </span>
                    </div>

                    {intg.pageOrPhoneId && (
                      <div>
                        <strong>Page ID:</strong>{' '}
                        <code className="font-mono-num text-[11px]">{intg.pageOrPhoneId}</code>
                      </div>
                    )}

                    <div>
                      <strong>{language === 'ar' ? 'Webhook الصفحة:' : 'Page Webhook:'}</strong>{' '}
                      {intg.webhookVerified
                        ? language === 'ar'
                          ? 'مشترك ومفعّل'
                          : 'Subscribed'
                        : language === 'ar'
                        ? 'بانتظار الربط / الصلاحيات'
                        : 'Not subscribed'}
                    </div>

                    <div>
                      <strong>Webhook URL:</strong>{' '}
                      <div className="flex items-center gap-1 mt-0.5">
                        <code className="font-mono-num text-[11px] break-all">
                          {webhookBase}/api/webhooks/{intg.channel}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            void copyValue(`${webhookBase}/api/webhooks/${intg.channel}`)
                          }
                          aria-label="Copy Webhook URL"
                          className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <strong>OAuth Redirect URI:</strong>{' '}
                      <div className="flex items-center gap-1 mt-0.5">
                        <code className="font-mono-num text-[11px] break-all">
                          {webhookBase}/auth/callback
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyValue(`${webhookBase}/auth/callback`)}
                          aria-label="Copy OAuth Redirect URI"
                          className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {intg.lastError && (
                      <div className="rounded-lg bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/30 px-2.5 py-2 text-[#E5484D] text-[11px] leading-relaxed">
                        {intg.lastError}
                      </div>
                    )}
                  </div>
                )}

                {isMessenger && (isConnected || intg.status === 'error') && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <Bot className="w-4 h-4 text-[#FF7A36] shrink-0" />
                      <div>
                        <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                          {language === 'ar'
                            ? 'الرد التلقائي بالذكاء الاصطناعي'
                            : 'AI Auto-Replies'}
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                          {intg.aiAutoReplyEnabled !== false
                            ? language === 'ar'
                              ? 'يرد تلقائياً حسب منتجات وأسعار متجرك'
                              : 'Active — uses store catalog & limits'
                            : language === 'ar'
                            ? 'متوقف — الردود اليدوية متاحة'
                            : 'Disabled — manual replies only'}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={intg.aiAutoReplyEnabled !== false ? 'primary' : 'outline'}
                      loading={busy === 'messenger_ai'}
                      onClick={() =>
                        void handleToggleMessengerAi(intg.aiAutoReplyEnabled === false)
                      }
                    >
                      {intg.aiAutoReplyEnabled !== false
                        ? language === 'ar'
                          ? 'مفعّل'
                          : 'On'
                        : language === 'ar'
                        ? 'معطّل'
                        : 'Off'}
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
                {isMessenger ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={oauthConnecting}
                      icon={<Facebook className="w-3.5 h-3.5" />}
                      onClick={() => void handleStartMetaOAuth()}
                    >
                      {isConnected || intg.status === 'error'
                        ? language === 'ar'
                          ? 'إعادة ربط صفحة فيسبوك'
                          : 'Reconnect Facebook Page'
                        : language === 'ar'
                        ? 'ربط صفحة فيسبوك'
                        : 'Connect Facebook Page'}
                    </Button>
                    {(isConnected || intg.status === 'error') && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busy === 'messenger'}
                        icon={<RefreshCw className="w-3.5 h-3.5" />}
                        onClick={() => void handleTest('messenger')}
                      >
                        {t.common.testConnection}
                      </Button>
                    )}
                    {intg.status !== 'disconnected' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === 'disconnect_messenger'}
                        icon={<Unlink className="w-3.5 h-3.5" />}
                        onClick={() => void handleDisconnect('messenger')}
                      >
                        {language === 'ar' ? 'فصل' : 'Disconnect'}
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled
                    icon={<Link2 className="w-3.5 h-3.5" />}
                  >
                    {language === 'ar'
                      ? 'قريباً · Coming Soon'
                      : language === 'fr'
                      ? 'Bientôt disponible'
                      : 'Coming Soon'}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {messengerDiagReport && (
        <Card padding="lg" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar'
                ? 'نتائج فحص Facebook Messenger (A–F)'
                : 'Facebook Messenger Diagnostics (A–F)'}
            </div>
            <StatusLabel
              label={messengerDiagReport.overallStatus}
              tone={
                messengerDiagReport.messengerConnected
                  ? 'success'
                  : messengerDiagReport.overallStatus === 'Configuration Missing'
                  ? 'warning'
                  : 'danger'
              }
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(
              [
                messengerDiagReport.checks.metaAppAuth,
                messengerDiagReport.checks.pageConnection,
                messengerDiagReport.checks.pageAccessToken,
                messengerDiagReport.checks.messengerPermissions,
                messengerDiagReport.checks.webhookVerification,
                messengerDiagReport.checks.sendingCapability,
              ] as const
            ).map((chk) => (
              <div
                key={chk.key}
                className="p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] space-y-1 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 font-bold text-[#172033] dark:text-[#F8FAFC]">
                  <span>
                    {chk.code}. {chk.title}
                  </span>
                  <StatusLabel
                    label={
                      chk.status === 'passed'
                        ? 'Verified'
                        : chk.status === 'missing'
                        ? 'Missing'
                        : 'Failed'
                    }
                    tone={
                      chk.status === 'passed'
                        ? 'success'
                        : chk.status === 'missing'
                        ? 'warning'
                        : 'danger'
                    }
                  />
                </div>
                <div className="text-[#667085] dark:text-[#A8B3C7]">{chk.detail}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card padding="lg" className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
        <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
          <Shield className="w-4 h-4 text-[#16A36A]" />
          <span>
            {language === 'ar'
              ? 'أمان ربط Meta OAuth و Webhooks'
              : 'Meta OAuth, Token Encryption & Webhook Security'}
          </span>
        </div>
        <p>
          {language === 'ar'
            ? 'يتم التحقق من حالة CSRF المرتبطة بالمتصفح في Meta OAuth، وتُشفّر رموز الوصول بتشفير AES-256-GCM على الخادم دون كشفها للمتصفح، مع التحقق من توقيع X-Hub-Signature-256 ومنع التكرار لكل رسالة واردة.'
            : 'Meta OAuth uses browser-bound CSRF state verification, encrypts Page access tokens with AES-256-GCM on the server without exposing them to clients, verifies X-Hub-Signature-256 on incoming webhooks, and deduplicates events by message ID.'}
        </p>
      </Card>

      {/* Facebook Page Selection Modal (after OAuth) */}
      <Modal
        open={pagePickerOpen}
        onClose={() => setPagePickerOpen(false)}
        title={
          language === 'ar'
            ? 'اختر صفحة فيسبوك لربطها بالمتجر'
            : 'Select a Facebook Page to Connect'
        }
      >
        <form onSubmit={handleSelectFacebookPage} className="space-y-4">
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'اختر صفحة فيسبوك التي تديرها لاستقبال رسائل العملاء والرد عليها من لوحة OrderPilot AI.'
              : 'Choose the Facebook Page you administer to receive Messenger messages and reply from OrderPilot AI.'}
          </p>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {availablePages.map((page) => (
              <label
                key={page.id}
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                  selectedPageId === page.id
                    ? 'border-[#FF7A36] bg-[#FFF0E8]/60 dark:bg-[#FF7A36]/10'
                    : 'border-[#E5E7EB] dark:border-[#263247] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]'
                }`}
              >
                <input
                  type="radio"
                  name="meta_page_id"
                  value={page.id}
                  checked={selectedPageId === page.id}
                  onChange={() => setSelectedPageId(page.id)}
                  className="mt-1"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC] truncate">
                    {page.name}
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    ID: <code className="font-mono-num">{page.id}</code>
                    {page.category ? ` · ${page.category}` : ''}
                  </div>
                </div>
              </label>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setPagePickerOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={selectingPage}
              disabled={!selectedPageId}
            >
              {language === 'ar' ? 'ربط الصفحة وتفعيل Webhook' : 'Connect Page'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Manual Token Modal for Instagram / WhatsApp */}
      <Modal
        open={Boolean(connectChannel)}
        onClose={() => setConnectChannel(null)}
        title={
          connectChannel
            ? `${language === 'ar' ? 'ربط قناة' : 'Connect'} ${t.channels[connectChannel]}`
            : ''
        }
      >
        {connectChannel && (
          <form onSubmit={handleConnectSubmit} className="space-y-3.5">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'أدخل رمز الوصول الرسمي (Access Token) ومعرف الصفحة أو رقم WhatsApp Cloud API. سيتم اختبار الاتصال قبل تفعيل القناة.'
                : 'Provide your official Meta Access Token and Page/Phone Number ID. Connection is verified live before activation.'}
            </p>
            <InputField
              label={
                connectChannel === 'whatsapp'
                  ? 'WhatsApp Phone Number ID'
                  : 'Meta Page / IG Account ID'
              }
              value={pageOrPhoneId}
              onChange={(e) => setPageOrPhoneId(e.target.value)}
              required
            />
            <InputField
              label="Meta System User Access Token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              required
            />
            <InputField
              label="Meta App Secret (Optional for Webhook HMAC)"
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setConnectChannel(null)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="primary" loading={Boolean(busy)}>
                {language === 'ar' ? 'تحقق وربط' : 'Verify & Connect'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
