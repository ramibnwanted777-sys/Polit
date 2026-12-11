import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Facebook,
  HelpCircle,
  KeyRound,
  Link2,
  RefreshCw,
  Shield,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import type {
  ChannelIntegration,
  ChannelType,
  Language,
  MetaPlatformConfigStatus,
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
  if (typeof window === 'undefined') return false;
  if (!origin) return false;
  if (origin === window.location.origin) return true;
  try {
    const originHost = new URL(origin).hostname;
    const currentHost = window.location.hostname;
    if (originHost === currentHost) return true;
    if (
      originHost.endsWith('.workers.dev') ||
      originHost.endsWith('.run.app') ||
      originHost.endsWith('.web.app') ||
      originHost.endsWith('.firebaseapp.com') ||
      originHost === 'localhost' ||
      originHost === '127.0.0.1'
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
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
  const [manualConnectError, setManualConnectError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Meta OAuth Page Picker state
  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [availablePages, setAvailablePages] = useState<AdministeredMetaPage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState('');
  const [selectingPage, setSelectingPage] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);

  // Per-store Meta & Facebook API settings state
  const [metaConfig, setMetaConfig] = useState<MetaPlatformConfigStatus | null>(null);
  const [metaAppIdInput, setMetaAppIdInput] = useState('');
  const [metaAppSecretInput, setMetaAppSecretInput] = useState('');
  const [metaVerifyTokenInput, setMetaVerifyTokenInput] = useState('');
  const [metaGraphVersionInput, setMetaGraphVersionInput] = useState('v21.0');
  const [showMetaAppSecret, setShowMetaAppSecret] = useState(false);
  const [showMetaVerifyToken, setShowMetaVerifyToken] = useState(false);
  const [metaSaving, setMetaSaving] = useState(false);
  const [metaTesting, setMetaTesting] = useState(false);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaSuccess, setMetaSuccess] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const messageHandledRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);

  const getIdTokenRef = useRef(getIdToken);
  useEffect(() => {
    getIdTokenRef.current = getIdToken;
  }, [getIdToken]);

  const localizeMetaError = useCallback(
    (rawErr: string): string => {
      if (language !== 'ar') return rawErr;
      if (rawErr.includes('No manageable Facebook Pages')) {
        return 'لم يتم العثور على أي صفحات فيسبوك تملك صلاحيات إدارتها في هذا الحساب. يرجى التأكد من إنشاء صفحة فيسبوك ومنح إذن إدارتها لـ OrderPilot.';
      }
      if (/cannot parse access token/i.test(rawErr)) {
        return 'تعذر قراءة رمز الوصول من فيسبوك (Invalid OAuth access token). يرجى إعادة ربط صفحة فيسبوك من جديد، أو التأكد من لصق رمز Meta Access Token كامل دون كلمة Bearer أو روابط.';
      }
      if (/invalid or expired oauth state/i.test(rawErr) || /invalid or expired oauth launch/i.test(rawErr)) {
        return 'انتهت صلاحية جلسة التحقق مع فيسبوك. يرجى الضغط على «ربط صفحة فيسبوك» والمحاولة مجدداً.';
      }
      if (/authorization cancelled|denied/i.test(rawErr)) {
        return 'تم إلغاء أو رفض المصادقة من فيسبوك.';
      }
      if (rawErr.includes('Rate limit exceeded')) {
        return 'تم تجاوز الحد المسموح من الطلبات مؤقتاً، يرجى الانتظار بضع ثوانٍ ثم إعادة المحاولة.';
      }
      return rawErr;
    },
    [language]
  );

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = getIdTokenRef.current ? await getIdTokenRef.current() : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const loadMetaBusinessConfig = useCallback(async () => {
    if (!isCloudAuth || !workspace.business.id) return;
    setMetaLoading(true);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/meta/config?businessId=${encodeURIComponent(workspace.business.id)}`,
        { headers }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
        errorAr?: string;
      };
      if (res.ok && data.ok && data.config) {
        setMetaConfig(data.config);
        setMetaAppIdInput(data.config.appId || '');
        setMetaGraphVersionInput(data.config.graphApiVersion || 'v21.0');
        setMetaError(null);
      } else if (data.error) {
        setMetaError(
          language === 'ar'
            ? localizeMetaError(data.errorAr || data.error)
            : data.error
        );
      }
    } catch {
      // Non-blocking on initial load
    } finally {
      setMetaLoading(false);
    }
  }, [authHeaders, isCloudAuth, language, localizeMetaError, workspace.business.id]);

  useEffect(() => {
    void loadMetaBusinessConfig();
  }, [loadMetaBusinessConfig]);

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

  const loadAuthorizedFacebookPages = useCallback(
    async (sessionIdOverride?: string): Promise<boolean> => {
      try {
        const sid = sessionIdOverride || activeSessionIdRef.current;
        const headers = await authHeaders();
        if (sid) {
          headers['x-meta-oauth-session'] = sid;
        }
        const queryParams = new URLSearchParams({
          businessId: workspace.business.id,
        });
        if (sid) {
          queryParams.set('sessionId', sid);
        }
        const res = await fetch(
          `/api/integrations/messenger/oauth/pages?${queryParams.toString()}`,
          {
            headers,
            credentials: 'include',
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          sessionId?: string;
          pages?: AdministeredMetaPage[];
          error?: string;
          errorAr?: string;
        };
        if (!res.ok || !data.ok || !Array.isArray(data.pages)) {
          const errMsg =
            language === 'ar'
              ? localizeMetaError(
                  data.errorAr || data.error || 'تعذر استرجاع صفحات فيسبوك المتاحة.'
                )
              : data.error || 'Could not load authorized Facebook Pages.';
          setOauthError(errMsg);
          onToast(errMsg, 'error');
          return false;
        }
        if (data.sessionId) {
          activeSessionIdRef.current = data.sessionId;
        }
        setAvailablePages(data.pages);
        setSelectedPageId(data.pages[0]?.id || '');
        setPagePickerOpen(true);
        setOauthError(null);
        return true;
      } catch {
        return false;
      }
    },
    [authHeaders, language, localizeMetaError, onToast, workspace.business.id]
  );

  const handleOAuthPayload = useCallback(
    (payload: { type?: string; sessionId?: string; error?: string } | null | undefined) => {
      if (!payload || !payload.type) return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        if (messageHandledRef.current) return;
        messageHandledRef.current = true;
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);
        const sid = payload.sessionId;
        if (sid) {
          activeSessionIdRef.current = sid;
        }
        void loadAuthorizedFacebookPages(sid);
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        if (messageHandledRef.current) return;
        messageHandledRef.current = true;
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);
        const rawErr = String(payload.error || '');
        const errMsg = localizeMetaError(
          rawErr || (language === 'ar' ? 'فشل إتمام ربط حساب Facebook.' : 'Meta OAuth authentication failed.')
        );
        setOauthError(errMsg);
        onToast(errMsg, 'error');
      }
    },
    [language, loadAuthorizedFacebookPages, localizeMetaError, onToast, stopPopupPolling]
  );

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' || event.data?.type === 'OAUTH_AUTH_ERROR') {
        handleOAuthPayload(event.data);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== 'orderpilot_meta_oauth_event' || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue);
        handleOAuthPayload(parsed);
      } catch {}
    };

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('orderpilot_meta_oauth');
        bc.onmessage = (ev) => {
          handleOAuthPayload(ev.data);
        };
      }
    } catch {}

    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorage);
      try {
        bc?.close();
      } catch {}
      stopPopupPolling();
    };
  }, [handleOAuthPayload, stopPopupPolling]);

  const handleStartMetaOAuth = async () => {
    if (!isCloudAuth) {
      onToast(
        language === 'ar'
          ? 'يرجى تسجيل الدخول بحساب متجرك لربط صفحة فيسبوك رسمياً.'
          : 'Sign in with your store account to connect a Facebook Page via Meta OAuth.',
        'error'
      );
      return;
    }

    setOauthError(null);
    setOauthConnecting(true);
    messageHandledRef.current = false;
    activeSessionIdRef.current = null;
    try {
      window.localStorage?.removeItem('orderpilot_meta_oauth_event');
    } catch {}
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
        errorAr?: string;
      };
      if (!res.ok || !data.ok || !data.url) {
        const errMsg =
          language === 'ar'
            ? data.errorAr || data.error || 'تعذر بدء عملية الربط مع فيسبوك. تأكد من إدخال Meta App ID و App Secret في إعدادات Meta أدناه.'
            : data.error || 'Could not start Facebook OAuth flow. Ensure Meta App ID & Secret are saved below.';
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
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(false);

        window.setTimeout(() => {
          if (messageHandledRef.current) return;

          try {
            const rawEvt = window.localStorage?.getItem('orderpilot_meta_oauth_event');
            if (rawEvt) {
              window.localStorage?.removeItem('orderpilot_meta_oauth_event');
              const parsed = JSON.parse(rawEvt);
              if (parsed?.type === 'OAUTH_AUTH_SUCCESS' || parsed?.type === 'OAUTH_AUTH_ERROR') {
                handleOAuthPayload(parsed);
                return;
              }
            }
          } catch {}

          let fallbackSid: string | null = null;
          try {
            fallbackSid = window.sessionStorage?.getItem('meta_oauth_pending_session') || null;
            if (fallbackSid) {
              window.sessionStorage?.removeItem('meta_oauth_pending_session');
            }
          } catch {}

          if (fallbackSid) {
            activeSessionIdRef.current = fallbackSid;
          }
          void loadAuthorizedFacebookPages(fallbackSid || undefined);
        }, 250);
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
      const sid = activeSessionIdRef.current;
      const headers = await authHeaders();
      if (sid) {
        headers['x-meta-oauth-session'] = sid;
      }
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
          sessionId: sid || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warning?: string;
        error?: string;
        errorAr?: string;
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
        const errMsg =
          language === 'ar'
            ? data.errorAr || data.error || 'تعذر ربط صفحة فيسبوك المختارة.'
            : data.error || 'Failed to connect selected Facebook Page.';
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
      void loadMetaBusinessConfig();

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
      onUpdateWorkspace((prev) => ({
        ...prev,
        integrations: prev.integrations.map((i) =>
          i.channel === 'messenger'
            ? { ...i, aiAutoReplyEnabled: nextEnabled, updatedAt: new Date().toISOString() }
            : i
        ),
        aiSettings: {
          ...prev.aiSettings,
          enabled: nextEnabled ? true : prev.aiSettings.enabled,
          autoReply: nextEnabled,
        },
      }));
      if (onSyncStoreContext) {
        void onSyncStoreContext();
      }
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
    if (!isCloudAuth) {
      onToast(
        language === 'ar'
          ? 'يتطلب الربط الرسمي تسجيل الدخول بحساب متجرك.'
          : 'Official channel connection requires signing in with your store account.',
        'error'
      );
      return;
    }

    setManualConnectError(null);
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
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accountName?: string;
        error?: string;
        errorAr?: string;
      };
      if (!res.ok || !data.ok) {
        const errMsg =
          language === 'ar'
            ? localizeMetaError(
                data.errorAr || data.error || 'فشل التحقق من رمز الوصول مع Meta API.'
              )
            : data.error || 'Meta API connection check failed.';
        setManualConnectError(errMsg);
        updateIntegration(connectChannel, {
          status: 'error',
          lastError: errMsg,
        });
        onToast(errMsg, 'error');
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
      setManualConnectError(null);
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
        data.ok
          ? language === 'ar'
            ? 'الاتصال بالقناة يعمل بشكل سليم.'
            : 'Channel connection healthy.'
          : data.error || 'Test failed.',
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

  const handleGenerateVerifyToken = () => {
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    const token =
      'op_meta_wh_' +
      Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    setMetaVerifyTokenInput(token);
    setShowMetaVerifyToken(true);
  };

  const handleSaveMetaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaError(null);
    setMetaSuccess(null);
    setMetaSaving(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/meta/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          businessId: workspace.business.id,
          appId: metaAppIdInput.trim(),
          appSecret: metaAppSecretInput.trim() || undefined,
          webhookVerifyToken: metaVerifyTokenInput.trim() || undefined,
          graphApiVersion: metaGraphVersionInput.trim() || 'v21.0',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
        errorAr?: string;
      };
      if (!res.ok || !data.ok || !data.config) {
        const msg =
          language === 'ar'
            ? localizeMetaError(data.errorAr || data.error || 'تعذر حفظ إعدادات Meta.')
            : data.error || 'Failed to save Meta API settings.';
        setMetaError(msg);
        onToast(msg, 'error');
        return;
      }
      setMetaConfig(data.config);
      setMetaAppIdInput(data.config.appId || '');
      setMetaGraphVersionInput(data.config.graphApiVersion || 'v21.0');
      setMetaAppSecretInput('');
      setMetaVerifyTokenInput('');
      const okMsg =
        language === 'ar'
          ? 'تم تشفير وحفظ إعدادات Meta & Facebook لهذا المتجر بنجاح.'
          : 'Store Meta & Facebook API settings encrypted and saved.';
      setMetaSuccess(okMsg);
      onToast(okMsg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error saving Meta configuration.';
      setMetaError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaSaving(false);
    }
  };

  const handleClearMetaSecret = async (field: 'appSecret' | 'webhookVerifyToken') => {
    setMetaError(null);
    setMetaSuccess(null);
    setMetaSaving(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/meta/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          businessId: workspace.business.id,
          clearAppSecret: field === 'appSecret',
          clearWebhookVerifyToken: field === 'webhookVerifyToken',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: MetaPlatformConfigStatus;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.config) {
        setMetaError(data.error || 'Failed to clear secret from vault.');
        return;
      }
      setMetaConfig(data.config);
      if (field === 'appSecret') setMetaAppSecretInput('');
      else setMetaVerifyTokenInput('');
      onToast(
        language === 'ar'
          ? 'تم مسح القيمة المخزنة لهذا المتجر.'
          : 'Stored store secret cleared.',
        'info'
      );
    } finally {
      setMetaSaving(false);
    }
  };

  const handleTestMetaConnection = async () => {
    setMetaError(null);
    setMetaSuccess(null);
    setMetaTesting(true);
    try {
      const headers = await authHeaders();
      if (
        metaAppSecretInput.trim() ||
        metaVerifyTokenInput.trim() ||
        (metaConfig &&
          (metaAppIdInput.trim() !== metaConfig.appId ||
            metaGraphVersionInput.trim() !== metaConfig.graphApiVersion))
      ) {
        const saveRes = await fetch('/api/meta/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({
            businessId: workspace.business.id,
            appId: metaAppIdInput.trim(),
            appSecret: metaAppSecretInput.trim() || undefined,
            webhookVerifyToken: metaVerifyTokenInput.trim() || undefined,
            graphApiVersion: metaGraphVersionInput.trim() || 'v21.0',
          }),
        });
        const saveData = (await saveRes.json().catch(() => ({}))) as {
          ok?: boolean;
          config?: MetaPlatformConfigStatus;
          error?: string;
          errorAr?: string;
        };
        if (!saveRes.ok || !saveData.ok) {
          const errMsg =
            language === 'ar'
              ? localizeMetaError(saveData.errorAr || saveData.error || 'بيانات Meta غير صالحة.')
              : saveData.error || 'Invalid Meta settings.';
          setMetaError(errMsg);
          onToast(errMsg, 'error');
          return;
        }
        if (saveData.config) setMetaConfig(saveData.config);
        setMetaAppSecretInput('');
        setMetaVerifyTokenInput('');
      }

      const res = await fetch('/api/meta/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        appName?: string;
        config?: MetaPlatformConfigStatus;
        error?: string;
        errorAr?: string;
      };
      if (data.config) setMetaConfig(data.config);
      if (!res.ok || !data.ok) {
        const errMsg =
          language === 'ar'
            ? localizeMetaError(data.errorAr || data.error || 'فشل اختبار الاتصال مع Meta API.')
            : data.error || 'Meta Graph API connection test failed.';
        setMetaError(errMsg);
        onToast(errMsg, 'error');
        return;
      }
      const successMsg =
        language === 'ar'
          ? `تم التحقق بنجاح من تطبيق Meta (${data.appName || metaAppIdInput}).`
          : `Verified live Meta Graph API app (${data.appName || metaAppIdInput}).`;
      setMetaSuccess(successMsg);
      onToast(successMsg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to test Meta API connection.';
      setMetaError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaTesting(false);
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
  const storeBusinessQuery = `businessId=${encodeURIComponent(workspace.business.id)}`;
  const storeMessengerWebhookUrl = `${webhookBase}/api/webhooks/messenger?${storeBusinessQuery}`;
  const oauthRedirectUrl = `${webhookBase}/auth/callback`;
  const diag = metaConfig?.webhookDiagnostics;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.integrations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'إعداد مفاتيح Meta لمتجرك، ربط القنوات الرسمية، ومراقبة Webhook والرد التلقائي مباشرة'
              : 'Configure your store Meta API keys, connect official channels, and inspect live webhook & AI diagnostics'}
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
          className="rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] px-4 py-3 text-xs text-[#E5484D] flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1">{oauthError}</div>
          </div>
          <button
            type="button"
            onClick={() => setOauthError(null)}
            className="text-[#E5484D] hover:opacity-75 p-0.5 cursor-pointer shrink-0"
            aria-label="Close alert"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Channel Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {workspace.integrations.map((intg) => {
          const isMessenger = intg.channel === 'messenger';
          const isConnected = intg.status === 'connected';
          const tokenExpired = intg.tokenStatus === 'expired';
          const channelWebhookUrl = `${webhookBase}/api/webhooks/${intg.channel}?${storeBusinessQuery}`;

          return (
            <Card key={intg.channel} padding="lg" className="space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                      {isMessenger ? 'Meta OAuth · Messenger API' : 'Meta Official API'}
                    </div>
                    <h2 className="text-base font-bold mt-0.5">{t.channels[intg.channel]}</h2>
                  </div>
                  <StatusLabel
                    label={
                      tokenExpired
                        ? language === 'ar'
                          ? 'الرمز منتهي'
                          : 'Token Expired'
                        : isConnected
                        ? t.statuses.connected
                        : intg.status === 'error'
                        ? t.statuses.error
                        : t.statuses.not_configured
                    }
                    tone={
                      isConnected && !tokenExpired
                        ? 'success'
                        : intg.status === 'error' || tokenExpired
                        ? 'danger'
                        : 'neutral'
                    }
                  />
                </div>

                <div className="text-xs space-y-1.5 text-[#667085] dark:text-[#A8B3C7]">
                  <div>
                    <strong>
                      {isMessenger
                        ? language === 'ar'
                          ? 'الصفحة المربوطة:'
                          : 'Connected Page:'
                        : language === 'ar'
                        ? 'الحساب:'
                        : 'Account:'}
                    </strong>{' '}
                    <span className="text-[#172033] dark:text-[#F8FAFC] font-medium">
                      {intg.accountName || '—'}
                    </span>
                  </div>

                  {isMessenger && intg.pageOrPhoneId && (
                    <div>
                      <strong>Page ID:</strong>{' '}
                      <code dir="ltr" className="font-mono-num text-[11px]">
                        {intg.pageOrPhoneId}
                      </code>
                    </div>
                  )}

                  {isMessenger && (
                    <div>
                      <strong>{language === 'ar' ? 'Webhook الصفحة:' : 'Page Webhook:'}</strong>{' '}
                      {intg.webhookVerified
                        ? language === 'ar'
                          ? 'مشترك ومفعّل'
                          : 'Subscribed'
                        : language === 'ar'
                        ? 'بانتظار الربط / التحقق'
                        : 'Not subscribed'}
                    </div>
                  )}

                  <div>
                    <strong>Webhook URL:</strong>{' '}
                    <div className="flex items-center gap-1 mt-0.5">
                      <code dir="ltr" className="font-mono-num text-[11px] break-all">
                        {channelWebhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyValue(channelWebhookUrl)}
                        aria-label="Copy Webhook URL"
                        className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {isMessenger && (
                    <div>
                      <strong>OAuth Redirect URI:</strong>{' '}
                      <div className="flex items-center gap-1 mt-0.5">
                        <code dir="ltr" className="font-mono-num text-[11px] break-all">
                          {oauthRedirectUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyValue(oauthRedirectUrl)}
                          aria-label="Copy OAuth Redirect URI"
                          className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}

                  {intg.lastError && (
                    <div className="rounded-lg bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/30 px-2.5 py-2 text-[#E5484D] text-[11px] leading-relaxed">
                      {intg.lastError}
                    </div>
                  )}
                </div>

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
                              ? 'مفعّل — يرد تلقائياً على رسائل الصفحة'
                              : 'Active — replies automatically to inbound messages'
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
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Link2 className="w-3.5 h-3.5" />}
                      onClick={() => {
                        setManualConnectError(null);
                        setConnectChannel(intg.channel);
                      }}
                    >
                      {isConnected
                        ? language === 'ar'
                          ? 'إعادة الربط'
                          : 'Reconnect'
                        : language === 'ar'
                        ? 'إعداد الربط الرسمي'
                        : 'Connect Official API'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busy === intg.channel}
                      icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                      onClick={() => void handleTest(intg.channel)}
                    >
                      {t.common.testConnection}
                    </Button>
                    {intg.status !== 'disconnected' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === `disconnect_${intg.channel}`}
                        icon={<Unlink className="w-3.5 h-3.5" />}
                        onClick={() => void handleDisconnect(intg.channel)}
                      >
                        {language === 'ar' ? 'فصل' : 'Disconnect'}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Live Webhook & AI Auto-Reply Diagnostics */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-[#FF7A36]" />
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'فحص Webhook والرد التلقائي المباشر'
                  : 'Live Webhook & AI Auto-Reply Diagnostics'}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'تحقق لحظياً ما إذا كانت رسائل فيسبوك تصل إلى الخادم وتتم معالجتها بالذكاء الاصطناعي'
                  : 'Verify whether Meta is delivering webhook events to your store and whether AI auto-replies succeed'}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            loading={metaLoading}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void loadMetaBusinessConfig()}
          >
            {language === 'ar' ? 'تحديث الفحص' : 'Refresh Diagnostics'}
          </Button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar' ? 'تحقق Meta Webhook' : 'Webhook Verify Handshake'}
            </div>
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
              {diag?.lastVerifyAt
                ? diag.lastVerifyOk
                  ? language === 'ar'
                    ? 'ناجح ✓'
                    : 'Verified ✓'
                  : language === 'ar'
                  ? 'مرفوض (Verify Token غير مطابق)'
                  : 'Failed (Token Mismatch)'
                : language === 'ar'
                ? 'لم يتم بعد'
                : 'Not tested yet'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar' ? 'الأحداث المستلمة' : 'Webhooks Received'}
            </div>
            <div className="font-mono-num text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {diag?.totalWebhooksReceived ?? 0}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar' ? 'توقيع Meta HMAC' : 'Webhook Signature'}
            </div>
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
              {diag?.lastWebhookAt
                ? diag.lastSignatureValid
                  ? language === 'ar'
                    ? 'صالح ✓'
                    : 'Valid ✓'
                  : language === 'ar'
                  ? 'غير مطابق (تأكد من App Secret)'
                  : 'Invalid (Check App Secret)'
                : '—'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar' ? 'ردود الذكاء المرسلة' : 'AI Replies Sent'}
            </div>
            <div className="font-mono-num text-base font-bold text-[#16A36A]">
              {diag?.totalAiRepliesSent ?? 0}
            </div>
          </div>
        </div>

        {(diag?.lastWebhookAt || diag?.lastAiReplyError) && (
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] text-xs space-y-1.5">
            {diag.lastWebhookAt && (
              <div className="text-[#667085] dark:text-[#A8B3C7]">
                <strong>{language === 'ar' ? 'آخر رسالة واردة:' : 'Last Webhook:'}</strong>{' '}
                <span className="font-mono-num">
                  {new Date(diag.lastWebhookAt).toLocaleString()}
                </span>
                {diag.lastWebhookPreview ? ` — "${diag.lastWebhookPreview}"` : ''}
              </div>
            )}
            {diag.lastAiReplyAt && (
              <div
                className={
                  diag.lastAiReplyOk
                    ? 'text-[#16A36A] font-medium'
                    : 'text-[#E5484D] font-medium'
                }
              >
                <strong>
                  {language === 'ar' ? 'حالة آخر رد تلقائي:' : 'Last AI Reply Status:'}
                </strong>{' '}
                {diag.lastAiReplyOk
                  ? language === 'ar'
                    ? 'تم إرسال الرد التلقائي للعميل بنجاح ✓'
                    : 'Auto-reply delivered successfully ✓'
                  : diag.lastAiReplyError || 'Skipped or failed'}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Store-Scoped Meta & Facebook API Settings */}
      <Card padding="lg" className="space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Facebook className="w-5 h-5 text-[#1877F2]" />
              <h2 className="text-base md:text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'إعدادات Meta و Facebook API الخاصة بمتجرك'
                  : 'Store Meta & Facebook API Settings'}
              </h2>
              <StatusLabel
                label={
                  metaConfig?.configStatus === 'configured'
                    ? language === 'ar'
                      ? 'مكتمل ومهيأ'
                      : 'Configured'
                    : metaConfig?.configStatus === 'error'
                    ? language === 'ar'
                      ? 'خطأ في الاختبار'
                      : 'Test Failed'
                    : metaConfig?.configStatus === 'partial'
                    ? language === 'ar'
                      ? 'إعداد جزئي'
                      : 'Partial Config'
                    : language === 'ar'
                    ? 'غير مهيأ'
                    : 'Not Configured'
                }
                tone={
                  metaConfig?.configStatus === 'configured'
                    ? 'success'
                    : metaConfig?.configStatus === 'error'
                    ? 'danger'
                    : metaConfig?.configStatus === 'partial'
                    ? 'warning'
                    : 'neutral'
                }
              />
            </div>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'أدخل App ID و App Secret و Verify Token الخاص بتطبيق Meta لمتجرك. يتم تشفير جميع الأسرار بخوارزمية AES-256-GCM على الخادم.'
                : 'Configure your store Meta Developer credentials. App Secret and Verify Token are encrypted with AES-256-GCM on the server.'}
            </p>
          </div>
        </div>

        {metaConfig?.lastTestAt && (
          <div
            className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              metaConfig.lastTestOk
                ? 'border-[#16A36A]/40 bg-[#ECFDF3] dark:bg-[#0D2618] text-[#15803D] dark:text-[#4ADE80]'
                : 'border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#FCA5A5]'
            }`}
          >
            <div className="flex items-start gap-2">
              {metaConfig.lastTestOk ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold">
                  {language === 'ar' ? 'آخر اختبار اتصال Meta API:' : 'Last Meta Test:'}{' '}
                  {metaConfig.lastTestAppName || (metaConfig.lastTestOk ? 'Passed' : 'Failed')}
                </div>
                <div className="opacity-90 mt-0.5">{metaConfig.lastTestMessage}</div>
              </div>
            </div>
            <div className="text-[11px] font-mono-num opacity-80 shrink-0">
              {new Date(metaConfig.lastTestAt).toLocaleString()}
            </div>
          </div>
        )}

        {metaError && (
          <div
            role="alert"
            className="p-3 rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] text-xs text-[#E5484D] flex items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{metaError}</span>
            </div>
            <button
              type="button"
              onClick={() => setMetaError(null)}
              className="text-[#E5484D] hover:opacity-75 p-0.5 cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {metaSuccess && (
          <div
            role="status"
            className="p-3 rounded-xl border border-[#16A36A]/40 bg-[#ECFDF3] dark:bg-[#0D2618] text-xs text-[#16A36A] flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{metaSuccess}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSaveMetaConfig} className="lg:col-span-2 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#FF7A36]" />
                  <span>Meta App ID</span>
                </label>
                <span className="text-[10px] font-mono-num text-[#667085] dark:text-[#A8B3C7]">
                  {metaConfig?.appIdSource === 'vault'
                    ? 'Store Vault'
                    : metaConfig?.appIdSource === 'env'
                    ? 'Default'
                    : 'Not Set'}
                </span>
              </div>
              <InputField
                placeholder="e.g. 1234567890123456"
                value={metaAppIdInput}
                onChange={(e) => setMetaAppIdInput(e.target.value)}
                dir="ltr"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  Meta App Secret
                </label>
                <div className="flex items-center gap-2">
                  {metaConfig?.hasAppSecret && (
                    <span className="text-[10px] text-[#16A36A] font-mono-num">
                      {metaConfig.maskedAppSecret}
                    </span>
                  )}
                  {metaConfig?.appSecretSource === 'vault' && (
                    <button
                      type="button"
                      onClick={() => void handleClearMetaSecret('appSecret')}
                      className="text-[10px] text-[#E5484D] hover:underline cursor-pointer"
                    >
                      {language === 'ar' ? 'مسح' : 'Clear'}
                    </button>
                  )}
                </div>
              </div>
              <div className="relative" dir="ltr">
                <input
                  type={showMetaAppSecret ? 'text' : 'password'}
                  value={metaAppSecretInput}
                  onChange={(e) => setMetaAppSecretInput(e.target.value)}
                  dir="ltr"
                  autoComplete="new-password"
                  placeholder={
                    metaConfig?.hasAppSecret
                      ? 'Leave blank to keep stored App Secret, or paste new secret'
                      : 'Enter Meta App Secret'
                  }
                  className="w-full h-10 pl-3.5 pr-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                />
                <button
                  type="button"
                  onClick={() => setShowMetaAppSecret((v) => !v)}
                  aria-label={showMetaAppSecret ? 'Hide Meta App Secret' : 'Show Meta App Secret'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#667085] hover:text-[#172033] dark:hover:text-white cursor-pointer"
                >
                  {showMetaAppSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  Meta Webhook Verify Token
                </label>
                <div className="flex items-center gap-2">
                  {metaConfig?.hasWebhookVerifyToken && (
                    <span className="text-[10px] text-[#16A36A] font-mono-num">
                      {metaConfig.maskedWebhookVerifyToken}
                    </span>
                  )}
                  {metaConfig?.webhookVerifyTokenSource === 'vault' && (
                    <button
                      type="button"
                      onClick={() => void handleClearMetaSecret('webhookVerifyToken')}
                      className="text-[10px] text-[#E5484D] hover:underline cursor-pointer"
                    >
                      {language === 'ar' ? 'مسح' : 'Clear'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleGenerateVerifyToken}
                    className="text-[11px] font-semibold text-[#FF7A36] hover:underline cursor-pointer"
                  >
                    {language === 'ar' ? 'توليد رمز عشوائي' : 'Generate Token'}
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1" dir="ltr">
                  <input
                    type={showMetaVerifyToken ? 'text' : 'password'}
                    value={metaVerifyTokenInput}
                    onChange={(e) => setMetaVerifyTokenInput(e.target.value)}
                    dir="ltr"
                    autoComplete="new-password"
                    placeholder={
                      metaConfig?.hasWebhookVerifyToken
                        ? 'Leave blank to keep stored Verify Token, or paste new token'
                        : 'Enter or generate Verify Token'
                    }
                    className="w-full h-10 pl-3.5 pr-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMetaVerifyToken((v) => !v)}
                    aria-label={
                      showMetaVerifyToken
                        ? 'Hide Meta Webhook Verify Token'
                        : 'Show Meta Webhook Verify Token'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#667085] hover:text-[#172033] dark:hover:text-white cursor-pointer"
                  >
                    {showMetaVerifyToken ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {metaVerifyTokenInput.trim() && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => void copyValue(metaVerifyTokenInput.trim())}
                  >
                    {language === 'ar' ? 'نسخ' : 'Copy'}
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  Meta Graph API Version
                </label>
                <input
                  list="store-meta-graph-versions"
                  value={metaGraphVersionInput}
                  onChange={(e) => setMetaGraphVersionInput(e.target.value)}
                  dir="ltr"
                  placeholder="v21.0"
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#172033] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                />
                <datalist id="store-meta-graph-versions">
                  <option value="v22.0" />
                  <option value="v21.0" />
                  <option value="v20.0" />
                  <option value="v19.0" />
                </datalist>
              </div>

              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex flex-col justify-center text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                <div>
                  <strong>{language === 'ar' ? 'الإصدار النشط:' : 'Active Version:'}</strong>{' '}
                  <code dir="ltr" className="font-mono-num text-[#172033] dark:text-[#F8FAFC]">
                    {metaConfig?.graphApiVersion || 'v21.0'}
                  </code>
                </div>
                <div className="mt-0.5">
                  {language === 'ar'
                    ? 'يُطبق على OAuth و Webhooks وإرسال الردود.'
                    : 'Used for OAuth, Webhooks, and Send API.'}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2.5 text-xs">
              <div>
                <div className="font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1">
                  OAuth Redirect URI
                </div>
                <div className="flex items-center gap-2">
                  <code
                    dir="ltr"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] font-mono-num text-[11px] break-all"
                  >
                    {oauthRedirectUrl}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => void copyValue(oauthRedirectUrl)}
                  >
                    {language === 'ar' ? 'نسخ' : 'Copy'}
                  </Button>
                </div>
              </div>
              <div>
                <div className="font-semibold text-[#172033] dark:text-[#F8FAFC] mb-1">
                  {language === 'ar'
                    ? 'Webhook Callback URL الخاص بمتجرك'
                    : 'Store Webhook Callback URL'}
                </div>
                <div className="flex items-center gap-2">
                  <code
                    dir="ltr"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] font-mono-num text-[11px] break-all"
                  >
                    {storeMessengerWebhookUrl}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => void copyValue(storeMessengerWebhookUrl)}
                  >
                    {language === 'ar' ? 'نسخ' : 'Copy'}
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                loading={metaTesting}
                disabled={metaSaving}
                icon={<Activity className="w-4 h-4" />}
                onClick={() => void handleTestMetaConnection()}
              >
                {language === 'ar' ? 'اختبار اتصال Meta API' : 'Test Meta API'}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={metaSaving}
                disabled={metaTesting}
                icon={<ShieldCheck className="w-4 h-4" />}
              >
                {language === 'ar' ? 'حفظ إعدادات المتجر' : 'Save Meta Settings'}
              </Button>
            </div>
          </form>

          {/* Step-by-step troubleshooting & checklist */}
          <div className="p-4 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-3 text-xs text-[#667085] dark:text-[#A8B3C7]">
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4 text-[#1877F2]" />
              <span>
                {language === 'ar'
                  ? 'قائمة التحقق لوصول رسائل فيسبوك ورد الذكاء'
                  : 'Messenger Webhook & Auto-Reply Checklist'}
              </span>
            </div>
            <ol className="space-y-2.5 list-decimal list-inside leading-relaxed">
              <li>
                <strong className="text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'إعداد Webhook في Meta:' : 'Meta Webhooks:'}
                </strong>{' '}
                {language === 'ar'
                  ? 'في Messenger ← Webhooks أدخل رابط Webhook الخاص بمتجرك أعلاه ونفس Verify Token المحفوظ هنا، ثم اشترك في حقول messages و messaging_postbacks.'
                  : 'In Meta Webhooks, paste your Store Webhook Callback URL and saved Verify Token, then subscribe to messages and messaging_postbacks.'}
              </li>
              <li>
                <strong className="text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'تطابق App Secret:' : 'App Secret Signature:'}
                </strong>{' '}
                {language === 'ar'
                  ? 'تأكد من حفظ App Secret الصحيح ليقبل الخادم توقيع X-Hub-Signature-256 من فيسبوك.'
                  : 'Ensure App Secret matches your Meta App so X-Hub-Signature-256 verification succeeds.'}
              </li>
              <li>
                <strong className="text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'حالة التطبيق (Live / Testers):' : 'App Mode & Testers:'}
                </strong>{' '}
                {language === 'ar'
                  ? 'إذا كان تطبيق Meta في وضع Development، لن تصل الرسائل إلا إذا أُرسلت من حساب مضاف في App Roles ← Testers أو بعد تحويل التطبيق إلى Live.'
                  : 'While in Meta Development mode, only messages from accounts listed in App Roles > Testers trigger webhooks until switched to Live mode.'}
              </li>
              <li>
                <strong className="text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'تفعيل الرد التلقائي:' : 'AI Auto-Reply Toggle:'}
                </strong>{' '}
                {language === 'ar'
                  ? 'فعّل مفتاح «الرد التلقائي بالذكاء الاصطناعي» في بطاقة مسنجر أعلاه وتأكد أن حالة فحص Webhook في الأعلى تُظهر استلام الأحداث.'
                  : 'Keep AI Auto-Replies enabled on the Messenger card above and verify inbound webhook counts increment.'}
              </li>
            </ol>
            <a
              href="https://developers.facebook.com/apps/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#1877F2] hover:underline pt-1"
            >
              <span>developers.facebook.com/apps</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </Card>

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
            ? 'يتم التحقق من حالة CSRF المرتبطة بالمتصفح في Meta OAuth، وتُشفّر مفاتيح التطبيق ورموز الوصول بتشفير AES-256-GCM على الخادم لكل متجر على حدة، مع التحقق من توقيع X-Hub-Signature-256 ومنع التكرار لكل رسالة واردة.'
            : 'Meta OAuth uses browser-bound CSRF state verification, encrypts store credentials and Page tokens with AES-256-GCM on the server, verifies X-Hub-Signature-256 on incoming webhooks, and deduplicates events by message ID.'}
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
                    ID: <code dir="ltr" className="font-mono-num">{page.id}</code>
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
        onClose={() => {
          setManualConnectError(null);
          setConnectChannel(null);
        }}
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
                ? 'أدخل رمز الوصول الرسمي (Access Token) ومعرف الحساب أو رقم WhatsApp Cloud API. سيتم اختبار الاتصال قبل تفعيل القناة.'
                : 'Provide your official Meta Access Token and Instagram Account / Phone Number ID. Connection is verified live before activation.'}
            </p>
            {manualConnectError && (
              <div
                role="alert"
                className="rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] px-3 py-2.5 text-xs text-[#E5484D] flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{manualConnectError}</span>
              </div>
            )}
            <InputField
              label={
                connectChannel === 'whatsapp'
                  ? 'WhatsApp Phone Number ID'
                  : 'Instagram Business Account / Page ID'
              }
              value={pageOrPhoneId}
              onChange={(e) => setPageOrPhoneId(e.target.value)}
              dir="ltr"
              required
            />
            <InputField
              label="Meta System User Access Token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              dir="ltr"
              required
            />
            <InputField
              label="Meta App Secret (Optional for Webhook HMAC)"
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              dir="ltr"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => {
                  setManualConnectError(null);
                  setConnectChannel(null);
                }}
              >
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
