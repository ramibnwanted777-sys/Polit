import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  Facebook,
  HelpCircle,
  Instagram,
  MessageCircle,
  RefreshCw,
  Shield,
  Unlink,
} from 'lucide-react';
import type { ChannelIntegration, ChannelType, Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { Button, Card, Modal, StatusLabel } from './ui/Primitives';
import { MetaDiagnosticsModal } from './MetaDiagnosticsModal';

type MetaChannel = 'messenger' | 'instagram' | 'whatsapp';

interface MetaAccount {
  id: string;
  name: string;
  channel: MetaChannel;
  category?: string;
  username?: string;
  phoneNumber?: string;
  pageId?: string;
  pageName?: string;
  wabaId?: string;
  businessName?: string;
  canMessage?: boolean;
}

interface MetaPermissionReview {
  name: string;
  status: 'granted' | 'declined' | 'expired' | 'unknown';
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

const CHANNEL_META: Record<
  MetaChannel,
  {
    title: string;
    subtitle: string;
    accountLabel: { ar: string; fr: string; en: string };
    connectLabel: { ar: string; fr: string; en: string };
    reconnectLabel: { ar: string; fr: string; en: string };
    note: { ar: string; fr: string; en: string };
  }
> = {
  messenger: {
    title: 'Facebook Messenger',
    subtitle: 'Meta OAuth · Messenger API',
    accountLabel: { ar: 'صفحة فيسبوك المربوطة', fr: 'Page Facebook connectée', en: 'Connected Facebook Page' },
    connectLabel: { ar: 'ربط صفحة فيسبوك', fr: 'Connecter une Page Facebook', en: 'Connect Facebook Page' },
    reconnectLabel: { ar: 'إعادة ربط صفحة فيسبوك', fr: 'Reconnecter la Page Facebook', en: 'Reconnect Facebook Page' },
    note: {
      ar: 'يتصل عبر OAuth الرسمي بصفحتك. يتطلب صلاحيات pages_show_list وpages_messaging وpages_manage_metadata.',
      fr: 'Connexion OAuth officielle à votre Page. Nécessite pages_show_list, pages_messaging et pages_manage_metadata.',
      en: 'Official OAuth connection to your Page. Requires pages_show_list, pages_messaging, and pages_manage_metadata.',
    },
  },
  instagram: {
    title: 'Instagram Business',
    subtitle: 'Meta OAuth · Instagram Messaging API',
    accountLabel: { ar: 'حساب إنستغرام التجاري', fr: 'Compte Instagram professionnel', en: 'Connected Instagram account' },
    connectLabel: { ar: 'ربط حساب إنستغرام', fr: 'Connecter Instagram', en: 'Connect Instagram' },
    reconnectLabel: { ar: 'إعادة ربط إنستغرام', fr: 'Reconnecter Instagram', en: 'Reconnect Instagram' },
    note: {
      ar: 'يتطلب حساب إنستغرام احترافي مرتبط بصفحة فيسبوك تديرها، وموافقة Meta على الصلاحيات instagram_basic وinstagram_manage_messages وpages_manage_metadata. إن لم تمنحها Meta ستظهر رسالة السبب الدقيقة.',
      fr: 'Nécessite un compte Instagram professionnel lié à une Page Facebook que vous gérez, et l’approbation Meta pour instagram_basic, instagram_manage_messages et pages_manage_metadata. Tout refus Meta s’affiche avec le motif exact.',
      en: 'Requires an Instagram professional account linked to a Facebook Page you manage, plus Meta approval for instagram_basic, instagram_manage_messages, and pages_manage_metadata. Any Meta refusal is shown with the exact reason.',
    },
  },
  whatsapp: {
    title: 'WhatsApp Business',
    subtitle: 'Meta OAuth · WhatsApp Business Cloud API',
    accountLabel: { ar: 'رقم واتساب للأعمال', fr: 'Numéro WhatsApp Business', en: 'Connected WhatsApp Business number' },
    connectLabel: { ar: 'ربط واتساب للأعمال', fr: 'Connecter WhatsApp Business', en: 'Connect WhatsApp Business' },
    reconnectLabel: { ar: 'إعادة ربط واتساب', fr: 'Reconnecter WhatsApp', en: 'Reconnect WhatsApp' },
    note: {
      ar: 'يتطلب حساب WhatsApp Business نشطاً ورقماً مضافاً إليه، وصلاحيات business_management وwhatsapp_business_management وwhatsapp_business_messaging. إن منعت Meta الربط ستظهر رسالة السبب الدقيقة.',
      fr: 'Nécessite un compte WhatsApp Business actif avec un numéro ajouté, et les permissions business_management, whatsapp_business_management et whatsapp_business_messaging. Tout blocage Meta s’affiche avec le motif exact.',
      en: 'Requires an active WhatsApp Business Account with an added phone number, plus business_management, whatsapp_business_management, and whatsapp_business_messaging permissions. Any Meta blocker is shown with the exact reason.',
    },
  },
};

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
  const tx = (ar: string, fr: string, en: string) =>
    language === 'ar' ? ar : language === 'fr' ? fr : en;

  const [busy, setBusy] = useState<string | null>(null);
  const [oauthConnecting, setOauthConnecting] = useState<MetaChannel | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerChannel, setPickerChannel] = useState<MetaChannel | null>(null);
  const [availableAccounts, setAvailableAccounts] = useState<MetaAccount[]>([]);
  const [permissions, setPermissions] = useState<MetaPermissionReview[]>([]);
  const [requestedScopes, setRequestedScopes] = useState<string[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectingAccount, setSelectingAccount] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualPageName, setManualPageName] = useState('');
  const [manualPageId, setManualPageId] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pendingOAuthChannelRef = useRef<MetaChannel>('messenger');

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

  const applyServerIntegration = useCallback(
    (channel: ChannelType, integration: Partial<ChannelIntegration>) => {
      updateIntegration(channel, {
        status: integration.status || 'disconnected',
        accountName: integration.accountName || '',
        pageOrPhoneId: integration.pageOrPhoneId || '',
        webhookVerified: Boolean(integration.webhookVerified),
        tokenStatus: integration.tokenStatus,
        aiAutoReplyEnabled: integration.aiAutoReplyEnabled,
        lastError: integration.lastError,
        connectedAt: integration.connectedAt,
        lastCheckedAt: integration.lastCheckedAt || new Date().toISOString(),
      });
    },
    [updateIntegration]
  );

  const loadAuthorizedAccounts = useCallback(
    async (channel: MetaChannel): Promise<boolean> => {
      try {
        const headers = await authHeaders();
        const res = await fetch(
          `/api/integrations/meta/oauth/accounts?businessId=${encodeURIComponent(
            workspace.business.id
          )}&channel=${encodeURIComponent(channel)}`,
          {
            headers,
            credentials: 'include',
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          channel?: MetaChannel;
          accounts?: MetaAccount[];
          permissions?: MetaPermissionReview[];
          requestedScopes?: string[];
          error?: string;
        };
        if (!res.ok || !data.ok || !Array.isArray(data.accounts)) {
          const errMsg = data.error || 'Could not load your authorized Meta accounts. Please try connecting again.';
          setOauthError(errMsg);
          onToast(errMsg, 'error');
          return false;
        }
        setPickerChannel(data.channel || channel);
        setAvailableAccounts(data.accounts);
        setPermissions(Array.isArray(data.permissions) ? data.permissions : []);
        setRequestedScopes(Array.isArray(data.requestedScopes) ? data.requestedScopes : []);
        setSelectedAccountId(data.accounts[0]?.id || '');
        setPickerOpen(true);
        setOauthError(null);
        return true;
      } catch {
        const errMsg = 'Network error while loading Meta accounts.';
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return false;
      }
    },
    [authHeaders, onToast, workspace.business.id]
  );

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(null);
        void loadAuthorizedAccounts(pendingOAuthChannelRef.current);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setOauthConnecting(null);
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
  }, [loadAuthorizedAccounts, onToast, stopPopupPolling]);

  const handleStartMetaOAuth = async (channel: MetaChannel) => {
    if (!isCloudAuth) {
      onToast(
        tx(
          'يرجى تسجيل الدخول بحساب متجر حقيقي لربط حسابات Meta.',
          'Connectez-vous avec un compte boutique réel pour lier vos comptes Meta.',
          'Sign in with a real store account to connect your Meta accounts.'
        ),
        'error'
      );
      return;
    }

    setOauthError(null);
    setOauthConnecting(channel);
    pendingOAuthChannelRef.current = channel;
    try {
      if (onSyncStoreContext) {
        await onSyncStoreContext();
      }
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/meta/oauth/url?businessId=${encodeURIComponent(
          workspace.business.id
        )}&channel=${encodeURIComponent(channel)}`,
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
        const errMsg = data.error || 'Could not start Meta OAuth flow.';
        setOauthConnecting(null);
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return;
      }

      const popup = window.open(data.url, 'meta_oauth_popup', 'width=680,height=780');
      if (!popup) {
        setOauthConnecting(null);
        const popupMsg = tx(
          'يرجى السماح بالنوافذ المنبثقة لهذا الموقع لإتمام الربط عبر Meta.',
          'Autorisez les fenêtres pop-up pour ce site afin de terminer la connexion Meta.',
          'Please allow popups for this site to connect with Meta.'
        );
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
        setOauthConnecting(null);
        await loadAuthorizedAccounts(pendingOAuthChannelRef.current);
      }, 500);
    } catch (err) {
      setOauthConnecting(null);
      const msg = err instanceof Error ? err.message : 'Meta OAuth error.';
      setOauthError(msg);
      onToast(msg, 'error');
    }
  };

  const handleSelectMetaAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickerChannel || !selectedAccountId) return;
    setSelectingAccount(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/integrations/meta/oauth/select-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({
          businessId: workspace.business.id,
          channel: pickerChannel,
          accountId: selectedAccountId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        integration?: Partial<ChannelIntegration>;
      };

      if (!res.ok || !data.ok || !data.integration) {
        if (data.integration) {
          applyServerIntegration(pickerChannel, data.integration);
        }
        const errMsg = data.error || 'Meta could not activate the selected account. No connection was completed.';
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return;
      }

      applyServerIntegration(pickerChannel, data.integration);
      setPickerOpen(false);
      setAvailableAccounts([]);
      setPermissions([]);
      setRequestedScopes([]);
      if (onRefreshMessengerStatus) {
        await onRefreshMessengerStatus();
      }
      onToast(
        tx(
          `تم ربط "${data.integration.accountName || selectedAccountId}" بنجاح.`,
          `"${data.integration.accountName || selectedAccountId}" est connecté avec succès.`,
          `Connected "${data.integration.accountName || selectedAccountId}" successfully.`
        ),
        'success'
      );
    } finally {
      setSelectingAccount(false);
    }
  };

  const handleToggleChannelAi = async (channel: MetaChannel, nextEnabled: boolean) => {
    setBusy(`${channel}_ai`);
    try {
      const headers = await authHeaders();
      const res = await fetch(`/api/integrations/${channel}/ai-toggle`, {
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
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        integration?: Partial<ChannelIntegration>;
      };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Could not update AI setting.', 'error');
        return;
      }
      if (data.integration) {
        applyServerIntegration(channel, data.integration);
      } else {
        updateIntegration(channel, { aiAutoReplyEnabled: nextEnabled });
      }
      onToast(
        nextEnabled
          ? tx('تم تفعيل الرد التلقائي بالذكاء الاصطناعي.', 'Réponses IA activées.', 'AI auto-replies enabled.')
          : tx('تم إيقاف الرد التلقائي.', 'Réponses IA désactivées.', 'AI auto-replies paused.'),
        'info'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async (channel: MetaChannel) => {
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
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accountName?: string;
        tokenStatus?: ChannelIntegration['tokenStatus'];
        error?: string;
        integration?: Partial<ChannelIntegration>;
      };
      if (data.integration) {
        applyServerIntegration(channel, data.integration);
      } else {
        updateIntegration(channel, {
          status: data.ok ? 'connected' : 'error',
          accountName: data.accountName || undefined,
          tokenStatus: data.tokenStatus,
          lastCheckedAt: new Date().toISOString(),
          lastError: data.ok ? undefined : data.error,
        });
      }
      onToast(
        data.ok ? tx('الاتصال سليم.', 'Connexion saine.', 'Channel connection healthy.') : data.error || 'Test failed.',
        data.ok ? 'success' : 'error'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async (channel: MetaChannel) => {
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
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        integration?: Partial<ChannelIntegration>;
      };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Failed to disconnect channel.', 'error');
        return;
      }
      if (data.integration) {
        applyServerIntegration(channel, data.integration);
      } else {
        updateIntegration(channel, {
          status: 'disconnected',
          accountName: '',
          pageOrPhoneId: '',
          webhookVerified: false,
          tokenStatus: undefined,
          lastError: undefined,
        });
      }
      onToast(tx('تم فصل القناة بأمان.', 'Canal déconnecté.', 'Channel disconnected.'), 'info');
    } finally {
      setBusy(null);
    }
  };

  const handleManualFacebookConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    if (!manualPageId.trim() || !manualToken.trim()) {
      setManualError(
        tx(
          'أدخل معرف الصفحة ورمز وصول الصفحة أولاً.',
          'Entrez l’ID de la Page et le jeton d’accès de la Page.',
          'Enter the Page ID and the Page Access Token first.'
        )
      );
      return;
    }
    setManualBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/integrations/messenger/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({
          businessId: workspace.business.id,
          pageOrPhoneId: manualPageId.trim(),
          pageName: manualPageName.trim() || undefined,
          accessToken: manualToken.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        integration?: Partial<ChannelIntegration>;
      };
      if (data.integration) {
        applyServerIntegration('messenger', data.integration);
      }
      if (!res.ok || !data.ok) {
        const errMsg =
          data.error ||
          tx(
            'تعذر ربط صفحة فيسبوك. تحقق من البيانات وحاول مرة أخرى.',
            'Impossible de connecter la Page Facebook. Vérifiez les données et réessayez.',
            'Could not connect the Facebook Page. Check the details and try again.'
          );
        setManualError(errMsg);
        onToast(errMsg, 'error');
        return;
      }
      setManualOpen(false);
      setManualPageName('');
      setManualPageId('');
      setManualToken('');
      if (onRefreshMessengerStatus) {
        await onRefreshMessengerStatus();
      }
      onToast(
        tx(
          'تم ربط صفحة فيسبوك والتحقق من الاتصال بنجاح.',
          'La Page Facebook est connectée et vérifiée.',
          'Facebook Page connected and verified successfully.'
        ),
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error while connecting Facebook Page.';
      setManualError(msg);
      onToast(msg, 'error');
    } finally {
      setManualBusy(false);
    }
  };

  const copyValue = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onToast(tx('تم النسخ.', 'Copié.', 'Copied to clipboard.'), 'success');
    } catch {
      onToast(val, 'info');
    }
  };

  const webhookBase = typeof window !== 'undefined' ? window.location.origin : '';

  if (manualOpen) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => {
                setManualOpen(false);
                setManualError(null);
              }}
              className="text-xs font-semibold text-[#FF7A36] hover:underline cursor-pointer mb-1"
            >
              {tx('← رجوع إلى التكاملات', '← Retour aux intégrations', '← Back to Integrations')}
            </button>
            <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2">
              <Facebook className="w-6 h-6 text-[#1877F2]" />
              {tx(
                'ربط صفحة فيسبوك يدوياً',
                'Connexion manuelle de votre Page Facebook',
                'Connect your Facebook Page manually'
              )}
            </h1>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {tx(
                'أدخل بيانات حساب صفحتك على فيسبوك واربطها بمتجرك بنفسك. لا تطلب المنصة كلمة مرور فيسبوك أبداً.',
                'Entrez les données de votre Page Facebook et liez-la vous-même. La plateforme ne demande jamais votre mot de passe Facebook.',
                'Enter your own Facebook Page details and link it yourself. The platform never asks for your Facebook password.'
              )}
            </p>
          </div>
        </div>

        {manualError && (
          <div
            role="alert"
            className="rounded-xl border border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] px-4 py-3 text-xs text-[#E5484D] flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1">{manualError}</div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card padding="lg" className="lg:col-span-2">
            <form onSubmit={handleManualFacebookConnect} className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E5E7EB] dark:border-[#263247] pb-3">
                <Facebook className="w-4 h-4 text-[#1877F2]" />
                <h2 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {tx('بيانات صفحة فيسبوك', 'Données de la Page Facebook', 'Facebook Page details')}
                </h2>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  {tx('اسم الصفحة (اختياري)', 'Nom de la Page (optionnel)', 'Page Name (optional)')}
                </label>
                <input
                  type="text"
                  value={manualPageName}
                  onChange={(e) => setManualPageName(e.target.value)}
                  placeholder={tx('مثال: متجر النور', 'Ex : Boutique Annour', 'Example: Annour Store')}
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                />
                <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                  {tx(
                    'إن تركته فارغاً ستُقرأ أسماء الصفحة تلقائياً من Meta.',
                    'Si vide, le nom sera lu depuis Meta.',
                    'If empty, the name is read from Meta automatically.'
                  )}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  {tx('معرف الصفحة (Page ID)', 'ID de la Page (Page ID)', 'Page ID')}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={manualPageId}
                  onChange={(e) => setManualPageId(e.target.value)}
                  placeholder="123456789012345"
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#172033] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  {tx('رمز وصول الصفحة (Page Access Token)', 'Jeton d’accès de la Page', 'Page Access Token')}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="EAAB..."
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#172033] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#FF7A36]/40"
                />
                <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                  {tx(
                    'لا تدخل كلمة مرور فيسبوك. الصق فقط رمز وصول الصفحة الذي أنشأته من Meta for Developers.',
                    'N’entrez jamais votre mot de passe Facebook. Collez uniquement le jeton de Page créé dans Meta for Developers.',
                    'Never enter your Facebook password. Paste only the Page token created in Meta for Developers.'
                  )}
                </p>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setManualOpen(false);
                    setManualError(null);
                  }}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  loading={manualBusy}
                  disabled={!manualPageId.trim() || !manualToken.trim()}
                  icon={<Facebook className="w-4 h-4" />}
                >
                  {tx('التحقق والربط', 'Vérifier et connecter', 'Verify & Connect')}
                </Button>
              </div>
            </form>
          </Card>

          <Card padding="lg" className="space-y-3 text-xs text-[#667085] dark:text-[#A8B3C7]">
            <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              <HelpCircle className="w-4 h-4 text-[#1877F2]" />
              {tx('من أين أحصل على البيانات؟', 'Où trouver ces données ?', 'Where do I get these details?')}
            </div>
            <ol className="list-decimal list-inside space-y-2 leading-relaxed">
              <li>
                {tx(
                  'افتح صفحتك على فيسبوك ثم الإعدادات لمعرفة اسم الصفحة.',
                  'Ouvrez votre Page Facebook pour lire son nom.',
                  'Open your Facebook Page to read its name.'
                )}
              </li>
              <li>
                {tx(
                  'انسخ Page ID من About ← Page transparency أو من Meta for Developers.',
                  'Copiez le Page ID depuis About ← Page transparency ou Meta for Developers.',
                  'Copy the Page ID from About → Page transparency or Meta for Developers.'
                )}
              </li>
              <li>
                {tx(
                  'أنشئ Page Access Token من Meta for Developers ← Messenger ← Settings وانسخه كاملاً.',
                  'Générez un Page Access Token dans Meta for Developers ← Messenger ← Settings et copiez-le en entier.',
                  'Generate a Page Access Token in Meta for Developers → Messenger → Settings and copy it fully.'
                )}
              </li>
              <li>
                {tx(
                  'اضغط «التحقق والربط». سيتحقق الخادم من الرمز لدى Meta ويشترك في webhook الصفحة قبل إظهار حالة «متصل».',
                  'Cliquez sur « Vérifier et connecter ». Le serveur vérifie le jeton auprès de Meta et abonne le webhook avant d’afficher « connecté ».',
                  'Click “Verify & Connect”. The server checks the token with Meta and subscribes the Page webhook before showing “Connected”.'
                )}
              </li>
            </ol>
            <p className="text-[11px] leading-relaxed pt-1">
              {tx(
                'إن رفضت Meta الرمز أو الصلاحيات سيظهر السبب الدقيق، ولن تُظهر الصفحة اتصالاً وهمياً.',
                'Si Meta refuse le jeton ou les permissions, le motif exact s’affiche et aucun faux succès n’est montré.',
                'If Meta rejects the token or permissions, the exact reason is shown and no fake success appears.'
              )}
            </p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.integrations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx(
              'اربط حساباتك الخاصة عبر Meta OAuth الرسمي — لا تُطلب منك مفاتيح المنصة ولا كلمات المرور.',
              'Connectez vos propres comptes via Meta OAuth officiel — aucun secret de plateforme ni mot de passe ne vous est demandé.',
              'Connect your own accounts through official Meta OAuth — you never enter platform secrets or passwords.'
            )}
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
          const channel = intg.channel;
          const isSupportedMeta = channel === 'messenger' || channel === 'instagram' || channel === 'whatsapp';
          if (!isSupportedMeta) return null;
          const meta = CHANNEL_META[channel];
          const isConnected = intg.status === 'connected';
          const hasError = intg.status === 'error' || intg.tokenStatus === 'expired';
          const tokenExpired = intg.tokenStatus === 'expired';

          return (
            <Card key={channel} padding="lg" className="space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">{meta.subtitle}</div>
                    <h2 className="text-base font-bold mt-0.5 flex items-center gap-1.5">
                      {channel === 'messenger' && <Facebook className="w-4 h-4 text-[#1877F2]" />}
                      {channel === 'instagram' && <Instagram className="w-4 h-4 text-[#C13584]" />}
                      {channel === 'whatsapp' && <MessageCircle className="w-4 h-4 text-[#16A36A]" />}
                      {language === 'ar'
                        ? channel === 'messenger'
                          ? 'فيسبوك مسنجر'
                          : meta.title
                        : meta.title}
                    </h2>
                  </div>
                  <StatusLabel
                    label={
                      tokenExpired
                        ? tx('الرمز منتهي', 'Jeton expiré', 'Token Expired')
                        : isConnected
                        ? t.statuses.connected
                        : intg.status === 'error'
                        ? t.statuses.error
                        : t.statuses.not_configured
                    }
                    tone={isConnected ? 'success' : hasError ? 'danger' : 'neutral'}
                  />
                </div>

                <div className="text-xs space-y-1.5 text-[#667085] dark:text-[#A8B3C7]">
                  <div>
                    <strong>{meta.accountLabel[language]}:</strong>{' '}
                    <span className="text-[#172033] dark:text-[#F8FAFC] font-medium">
                      {intg.accountName || '—'}
                    </span>
                  </div>

                  {intg.pageOrPhoneId && (
                    <div>
                      <strong>{tx('المعرّف:', 'ID:', 'Account ID:')}</strong>{' '}
                      <code className="font-mono-num text-[11px]">{intg.pageOrPhoneId}</code>
                    </div>
                  )}

                  <div>
                    <strong>{tx('حالة Webhook:', 'Webhook:', 'Webhook status:')}</strong>{' '}
                    {intg.webhookVerified
                      ? tx('مشترك ومفعّل', 'Abonné', 'Subscribed')
                      : tx('غير مشترك / بانتظار الصلاحيات', 'Non abonné', 'Not subscribed')}
                  </div>

                  <div>
                    <strong>Webhook URL:</strong>{' '}
                    <div className="flex items-center gap-1 mt-0.5">
                      <code className="font-mono-num text-[11px] break-all">
                        {webhookBase}/api/webhooks/{channel}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyValue(`${webhookBase}/api/webhooks/${channel}`)}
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

                  <p className="text-[11px] leading-relaxed pt-1">{meta.note[language]}</p>
                </div>

                {isConnected && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <Bot className="w-4 h-4 text-[#FF7A36] shrink-0" />
                      <div>
                        <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                          {tx('الرد التلقائي بالذكاء الاصطناعي', 'Réponses IA automatiques', 'AI Auto-Replies')}
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                          {intg.aiAutoReplyEnabled !== false
                            ? tx('يرد تلقائياً حسب بيانات متجرك', 'Actif — utilise le catalogue', 'Active — uses store data')
                            : tx('متوقف — الردود اليدوية متاحة', 'Désactivé — réponses manuelles', 'Disabled — manual replies only')}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={intg.aiAutoReplyEnabled !== false ? 'primary' : 'outline'}
                      loading={busy === `${channel}_ai`}
                      onClick={() => void handleToggleChannelAi(channel, intg.aiAutoReplyEnabled === false)}
                    >
                      {intg.aiAutoReplyEnabled !== false
                        ? tx('مفعّل', 'Activé', 'On')
                        : tx('معطّل', 'Désactivé', 'Off')}
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
                <Button
                  size="sm"
                  variant="primary"
                  loading={oauthConnecting === channel}
                  icon={
                    channel === 'instagram' ? (
                      <Instagram className="w-3.5 h-3.5" />
                    ) : channel === 'whatsapp' ? (
                      <MessageCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Facebook className="w-3.5 h-3.5" />
                    )
                  }
                  onClick={() => void handleStartMetaOAuth(channel)}
                >
                  {isConnected || hasError ? meta.reconnectLabel[language] : meta.connectLabel[language]}
                </Button>
                {(isConnected || hasError) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === channel}
                    icon={<RefreshCw className="w-3.5 h-3.5" />}
                    onClick={() => void handleTest(channel)}
                  >
                    {t.common.testConnection}
                  </Button>
                )}
                {intg.status !== 'disconnected' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === `disconnect_${channel}`}
                    icon={<Unlink className="w-3.5 h-3.5" />}
                    onClick={() => void handleDisconnect(channel)}
                  >
                    {tx('فصل', 'Déconnecter', 'Disconnect')}
                  </Button>
                )}
                {channel === 'messenger' && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Facebook className="w-3.5 h-3.5 text-[#1877F2]" />}
                    onClick={() => {
                      setManualError(null);
                      setManualOpen(true);
                    }}
                  >
                    {tx('ربط يدوي ببيانات فيسبوك', 'Connexion manuelle Facebook', 'Manual Facebook connect')}
                  </Button>
                )}
                {channel === 'messenger' && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Activity className="w-3.5 h-3.5 text-[#1877F2]" />}
                    onClick={() => setDiagnosticsModalOpen(true)}
                  >
                    {tx('فحص التشخيص (A-G)', 'Diagnostic (A-G)', 'Diagnostics (A-G)')}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card padding="lg" className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
        <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
          <Shield className="w-4 h-4 text-[#16A36A]" />
          <span>
            {tx(
              'أمان OAuth والرموز وWebhooks',
              'Sécurité OAuth, jetons et webhooks',
              'OAuth, Token Encryption & Webhook Security'
            )}
          </span>
        </div>
        <p>
          {tx(
            'تحمي حالة CSRF المرتبطة بالمتصفح جلسة OAuth. تُشفّر رموز الوصول على الخادم بتشفير AES-256-GCM ولا تُرسل إلى المتصفح. تُتحقق توقيعات X-Hub-Signature-256 للرسائل الواردة وتُمنع التكرار. كل متجر يرى فقط اتصالاته.',
            'L’état CSRF lié au navigateur protège OAuth. Les jetons sont chiffrés côté serveur en AES-256-GCM et jamais exposés au navigateur. Les signatures X-Hub-Signature-256 sont vérifiées et les événements dédupliqués. Chaque boutique ne voit que ses connexions.',
            'Browser-bound CSRF state protects OAuth. Access tokens stay AES-256-GCM encrypted on the server and never reach the browser. X-Hub-Signature-256 is verified and events are deduplicated. Each store sees only its own connections.'
          )}
        </p>
        <p>
          {tx(
            'إعداد تطبيق Meta للمنصة يتم مرة واحدة من Super Admin. هذا لا يمنح المنصة وصولاً إلى حساباتك؛ أنت تفوّض حساباتك بنفسك عبر نافذة Meta الرسمية.',
            'La configuration de l’application Meta de la plateforme est faite une seule fois par le Super Admin. Elle ne donne pas accès à vos comptes : vous autorisez vos propres comptes dans la fenêtre Meta officielle.',
            'The platform Meta application is configured once by the Super Admin. That does not give the platform access to your accounts; you authorize your own accounts in the official Meta window.'
          )}
        </p>
      </Card>

      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={
          pickerChannel
            ? tx(
                `اختر حساب ${CHANNEL_META[pickerChannel].title} لربطه`,
                `Choisir le compte ${CHANNEL_META[pickerChannel].title}`,
                `Select a ${CHANNEL_META[pickerChannel].title} account`
              )
            : ''
        }
      >
        <form onSubmit={handleSelectMetaAccount} className="space-y-4">
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx(
              'اختر الحساب الذي تملكه أو تديره. ستُربط فقط الحسابات التي اخترتها بحساب متجرك.',
              'Choisissez le compte que vous possédez ou gérez. Seul le compte choisi sera lié à votre boutique.',
              'Choose the account you own or manage. Only the account you select is linked to your store.'
            )}
          </p>

          {(permissions.length > 0 || requestedScopes.length > 0) && (
            <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3 space-y-2">
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                {tx('مراجعة الصلاحيات المطلوبة', 'Vérification des permissions', 'Permissions review')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(permissions.length > 0
                  ? permissions
                  : requestedScopes.map((name) => ({ name, status: 'unknown' as const }))
                ).map((perm) => (
                  <span
                    key={perm.name}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                      perm.status === 'granted'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : perm.status === 'declined' || perm.status === 'expired'
                        ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                        : 'border-[#E5E7EB] bg-[#F8FAFC] text-[#667085] dark:border-[#263247] dark:bg-[#0B1220] dark:text-[#A8B3C7]'
                    }`}
                  >
                    {perm.status === 'granted' && <CheckCircle2 className="w-3 h-3" />}
                    {(perm.status === 'declined' || perm.status === 'expired') && (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    <span>{perm.name}</span>
                    <span className="opacity-75">
                      {perm.status === 'granted'
                        ? tx('ممنوحة', 'accordée', 'granted')
                        : perm.status === 'declined'
                        ? tx('مرفوضة', 'refusée', 'declined')
                        : perm.status === 'expired'
                        ? tx('منتهية', 'expirée', 'expired')
                        : tx('غير مؤكدة', 'inconnue', 'unknown')}
                    </span>
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                {tx(
                  'إن رفضت Meta صلاحية إلزامية فلن يتم الربط، وستظهر لك رسالة السبب. الموافقة على الصلاحيات تتم من نافذة Meta الرسمية.',
                  'Si Meta refuse une permission requise, la connexion échoue avec le motif exact. Les autorisations se donnent dans la fenêtre Meta officielle.',
                  'If Meta declines a required permission, connection fails with the exact reason. Permissions are granted only in the official Meta window.'
                )}
              </p>
            </div>
          )}

          {availableAccounts.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
              {tx(
                'لم تُرجع Meta أي حساب قابل للربط لهذه القناة. أغلق النافذة وأعد المحاولة أو راجع الرسالة الظاهرة.',
                'Meta n’a renvoyé aucun compte connectable pour ce canal. Fermez et réessayez, ou consultez le message affiché.',
                'Meta returned no connectable account for this channel. Close and try again, or read the message shown.'
              )}
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {availableAccounts.map((account) => (
                <label
                  key={account.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                    selectedAccountId === account.id
                      ? 'border-[#FF7A36] bg-[#FFF0E8]/60 dark:bg-[#FF7A36]/10'
                      : 'border-[#E5E7EB] dark:border-[#263247] hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]'
                  }`}
                >
                  <input
                    type="radio"
                    name="meta_account_id"
                    value={account.id}
                    checked={selectedAccountId === account.id}
                    onChange={() => setSelectedAccountId(account.id)}
                    className="mt-1"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC] truncate">
                      {account.name}
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                      ID: <code className="font-mono-num">{account.id}</code>
                      {account.username ? ` · @${account.username}` : ''}
                      {account.phoneNumber ? ` · ${account.phoneNumber}` : ''}
                      {account.category ? ` · ${account.category}` : ''}
                    </div>
                    {account.pageName && (
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                        {tx('مرتبط بصفحة:', 'Page liée :', 'Linked Page:')} {account.pageName}
                      </div>
                    )}
                    {account.businessName && (
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                        {tx('محفظة الأعمال:', 'Portefeuille :', 'Business portfolio:')} {account.businessName}
                      </div>
                    )}
                    {account.canMessage === false && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                        {tx(
                          'حسابك لا يملك صلاحية المراسلة على هذه الصفحة؛ قد يحتاج الربط إلى موافقة مدير الصفحة.',
                          'Votre compte n’a pas la permission de messagerie sur cette Page ; l’administrateur de la Page peut devoir approuver.',
                          'Your account lacks messaging permission on this Page; the Page admin may need to approve access.'
                        )}
                      </div>
                    )}
                  </div>
                </label>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setPickerOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={selectingAccount}
              disabled={!selectedAccountId || availableAccounts.length === 0}
            >
              {tx('ربط الحساب المحدد', 'Connecter le compte', 'Connect selected account')}
            </Button>
          </div>
        </form>
      </Modal>

      <MetaDiagnosticsModal
        isOpen={diagnosticsModalOpen}
        onClose={() => setDiagnosticsModalOpen(false)}
        businessId={workspace.business.id}
        language={language}
      />
    </div>
  );
};
