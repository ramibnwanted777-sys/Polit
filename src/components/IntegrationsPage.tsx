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
import {
  getChannelAvailability,
  UNDER_DEVELOPMENT_LABEL,
  UNDER_DEVELOPMENT_NOTE,
} from '../shared/channelAvailability';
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
  isPlatformAdmin?: boolean;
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

/** Clear Arabic fix for each Meta connection error shown in the merchant card. */
function describeMetaErrorFix(
  input: { error?: string; tokenStatus?: string; webhookVerified?: boolean },
  language: Language
): string {
  const e = (input.error || '').toLowerCase();
  if (!e) return '';
  const ar = language === 'ar';
  if (/pending payment|subscription|plan allows|اشتراك/.test(e)) {
    return ar
      ? 'الحل: يجب تفعيل اشتراك المتجر أولاً (المشرف العام يفعّل المتجر من لوحة المتاجر)، ثم أعد المحاولة.'
      : 'Fix: activate the store subscription first (Super Admin activates the store), then try again.';
  }
  if (/client[_ ]secret|app secret/.test(e)) {
    return ar
      ? 'الحل: اطلب من المشرف العام إعادة نسخ Meta App Secret من Meta Developers ← App Settings ← Basic وحفظه في إعدادات Meta.'
      : 'Fix: ask the platform admin to re-copy the Meta App Secret from App Settings → Basic.';
  }
  if (/expired|invalid|postcard|between the .* and the payload|session has expired|token/.test(e) && /token|expired|postcard/.test(e)) {
    return ar
      ? 'الحل: أعد الربط بالضغط على «إعادة ربط صفحة فيسبوك» ووافق على كل الصلاحيات.'
      : 'Fix: reconnect the Facebook Page and approve all permissions.';
  }
  if (/permission|review|advanced access|#200|\(#10\)|pages_messaging|pages_manage_metadata/.test(e)) {
    return ar
      ? 'الحل: وافق على صلاحيات الصفحة أثناء الربط. إن لم تظهر الصلاحيات فالمشرف العام يحتاج Meta App Review وAdvanced Access.'
      : 'Fix: approve Page permissions during connect. If they are missing, the admin needs Meta App Review and Advanced Access.';
  }
  if (/subscribed|subscription|webhook/.test(e)) {
    return ar
      ? 'الحل: اضغط «إعادة اشتراك الصفحة» في التشخيص أدناه، وتأكد من حقل messages.'
      : 'Fix: click “Resubscribe the Page” in diagnostics below and confirm the messages field.';
  }
  if (/url blocked|domain|redirect|oauth/.test(e)) {
    return ar
      ? 'الحل: اطلب من المشرف العام إضافة الدومين وOAuth Redirect URI في إعدادات تطبيق Meta.'
      : 'Fix: ask the platform admin to add the domain and OAuth Redirect URI in the Meta App settings.';
  }
  if (/no manageable|no connectable|not found|no account/.test(e)) {
    return ar
      ? 'الحل: تأكد أنك مدير الصفحة، وأن حسابك مضاف كمختبر في تطبيق Meta أو أن التطبيق في وضع Live.'
      : 'Fix: confirm you manage the Page and your account is a Meta App tester or the app is in Live mode.';
  }
  return ar
    ? 'الحل: أعد الربط أو اضغط «فحص» لعرض آخر أحداث الاستقبال؛ إن بقي الخطأ أرسل النص للمشرف العام.'
    : 'Fix: reconnect or click “Check” to see the latest webhook events.';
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
    connectLabel: { ar: 'ربط صفحتي', fr: 'Connecter ma Page', en: 'Connect my Page' },
    reconnectLabel: { ar: 'إعادة ربط صفحتي', fr: 'Reconnecter ma Page', en: 'Reconnect my Page' },
    note: {
      ar: 'اضغط «ربط صفحتي» فقط: تسجل الدخول في نافذة Meta الرسمية وتختار الصفحة. الصلاحيات المطلوبة: pages_show_list وpages_messaging وpages_manage_metadata وpages_read_engagement وbusiness_management.',
      fr: 'Cliquez seulement sur « Connecter ma Page » : connectez-vous dans la fenêtre Meta officielle et choisissez votre Page. Permissions : pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement et business_management.',
      en: 'Just click “Connect my Page”: sign in inside the official Meta window and pick your Page. Permissions: pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement, and business_management.',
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
  isPlatformAdmin = false,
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
  const [connectTestResult, setConnectTestResult] = useState<{
    ok: boolean;
    pending?: boolean;
    channel?: MetaChannel;
    accountName?: string;
    delivered?: boolean;
    error?: string;
  } | null>(null);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualPageName, setManualPageName] = useState('');
  const [manualPageId, setManualPageId] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  const [metaAppId, setMetaAppId] = useState('');
  const [metaAppSecret, setMetaAppSecret] = useState('');
  const [metaVerifyToken, setMetaVerifyToken] = useState('');
  const [metaConfigStatus, setMetaConfigStatus] = useState<{
    appId?: string;
    hasAppSecret?: boolean;
    maskedAppSecret?: string;
    hasWebhookVerifyToken?: boolean;
    maskedWebhookVerifyToken?: string;
    configStatus?: 'configured' | 'partial' | 'unconfigured' | 'error';
    oauthRedirectUri?: string;
    webhookCallbackUrl?: string;
  } | null>(null);
  const [metaConfigBusy, setMetaConfigBusy] = useState(false);
  const [metaConfigError, setMetaConfigError] = useState<string | null>(null);
  const [metaConfigSaved, setMetaConfigSaved] = useState<string | null>(null);

  const [webhookDiagEvents, setWebhookDiagEvents] = useState<
    Array<{
      at: string;
      stage: string;
      signatureValid: boolean;
      pageIds?: string[];
      processedMessages?: number;
      aiRepliesSent?: number;
      error?: string;
      matchesStorePage?: boolean;
    }>
  >([]);
  const [webhookDiagLoaded, setWebhookDiagLoaded] = useState(false);
  const [webhookDiagBusy, setWebhookDiagBusy] = useState(false);
  const [webhookDiagError, setWebhookDiagError] = useState<string | null>(null);
  const [webhookDiagPageId, setWebhookDiagPageId] = useState('');
  const [pageSubBusy, setPageSubBusy] = useState(false);
  const [pageSubResult, setPageSubResult] = useState<{
    ok: boolean;
    pageId?: string;
    resubscribed?: boolean;
    hasMessagesField?: boolean;
    apps?: Array<{ appId: string; name?: string; subscribedFields: string[] }>;
    error?: string;
  } | null>(null);
  const [aiReadiness, setAiReadiness] = useState<{
    channelConnected: boolean;
    channelAiEnabled: boolean;
    aiEmployeeEnabled: boolean;
    subscription: { allowed: boolean; message?: string };
    platformAi: {
      aiAvailable: boolean;
      businessDailyUsed: number;
      businessDailyLimit: number;
      interruptionReason?: string;
    };
    lastConversation: {
      id?: string;
      aiPaused: boolean;
      lastError?: string;
      lastCustomerText?: string;
      awaitingReply?: boolean;
    } | null;
  } | null>(null);
  const [retryingLastAi, setRetryingLastAi] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pendingOAuthChannelRef = useRef<MetaChannel>('messenger');
  const pendingOAuthSessionKeyRef = useRef<string | null>(null);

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

  const handleLoadAiReadiness = useCallback(async () => {
    if (!isCloudAuth) return;
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/ai-readiness?businessId=${encodeURIComponent(
          workspace.business.id
        )}`,
        { headers }
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        channelConnected?: boolean;
        channelAiEnabled?: boolean;
        aiEmployeeEnabled?: boolean;
        subscription?: { allowed: boolean; message?: string };
        platformAi?: {
          aiAvailable: boolean;
          businessDailyUsed: number;
          businessDailyLimit: number;
          interruptionReason?: string;
        };
        lastConversation?: {
          id?: string;
          aiPaused: boolean;
          lastError?: string;
          lastCustomerText?: string;
          awaitingReply?: boolean;
        } | null;
      } | null;
      if (res.ok && data?.ok && data.subscription && data.platformAi) {
        setAiReadiness({
          channelConnected: Boolean(data.channelConnected),
          channelAiEnabled: Boolean(data.channelAiEnabled),
          aiEmployeeEnabled: Boolean(data.aiEmployeeEnabled),
          subscription: data.subscription,
          platformAi: data.platformAi,
          lastConversation: data.lastConversation || null,
        });
      }
    } catch {
      // Non-fatal: the readiness checklist is optional diagnostics.
    }
  }, [isCloudAuth, authHeaders, workspace.business.id]);

  const handleLoadWebhookDiag = useCallback(async () => {
    if (!isCloudAuth) return;
    setWebhookDiagBusy(true);
    setWebhookDiagError(null);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/webhook-diagnostics?businessId=${encodeURIComponent(
          workspace.business.id
        )}`,
        { headers }
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        events?: typeof webhookDiagEvents;
        pageId?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setWebhookDiagError(data?.error || tx('تعذر قراءة سجل استقبال الرسائل.', 'Impossible de lire le journal.', 'Could not read the webhook log.'));
        return;
      }
      setWebhookDiagEvents(Array.isArray(data.events) ? data.events : []);
      setWebhookDiagPageId(data.pageId || '');
      setWebhookDiagLoaded(true);
    } catch {
      setWebhookDiagError(tx('تعذر الاتصال بالخادم.', 'Serveur injoignable.', 'Could not reach the server.'));
    } finally {
      setWebhookDiagBusy(false);
    }
  }, [authHeaders, isCloudAuth, tx, workspace.business.id]);

  const describeWebhookDiag = (event: { stage: string; error?: string; pageIds?: string[] }): string => {
    switch (event.stage) {
      case 'verify_ok':
        return tx('تحقق Meta من رابط الاستدعاء بنجاح.', 'Meta a vérifié l’URL de callback avec succès.', 'Meta verified the callback URL successfully.');
      case 'verify_failed':
        return tx(
          'Meta حاول التحقق من رابط الاستدعاء لكن رمز التحقق غير مطابق. انسخ رمز التحقق من هذه البطاقة وضعه في Webhooks بتطبيق Meta.',
          'Meta a tenté de vérifier l’URL mais le Verify Token ne correspond pas. Copiez le Verify Token de cette carte dans Webhooks de votre app Meta.',
          'Meta tried to verify the callback URL but the verify token did not match. Copy the verify token from this card into your Meta App Webhooks.'
        );
      case 'message_stored_and_replied':
        return tx('وصلت الرسالة وتم إرسال الرد التلقائي.', 'Message reçu et réponse IA envoyée.', 'Message received and AI reply sent.');
      case 'message_stored_reply_queued':
        return tx('وصلت الرسالة وحُفظت، وجارٍ توليد الرد التلقائي وإرساله.', 'Message enregistré, la réponse IA est en cours d’envoi.', 'Message stored; the AI reply is being generated and sent.');
      case 'message_stored_ai_skipped':
        return tx('وصلت الرسالة وحُفظت، لكن لم يُرسل رد تلقائي (الذكاء متوقف أو الحصة اليومية ممتلئة).', 'Message enregistré, aucune réponse IA (IA désactivée ou quota atteint).', 'Message stored, no AI reply (AI off or daily quota reached).');
      case 'message_stored_error':
        return tx('وصلت الرسالة وحُفظت، لكن فشل إرسال الرد التلقائي.', 'Message enregistré, échec de l’envoi de la réponse IA.', 'Message stored, AI reply failed to send.');
      case 'invalid_signature':
        return tx('وصل طلب من Meta لكن التوقيع غير مطابق. تأكد أن Meta App Secret هنا هو نفسه في تطبيق Meta.', 'Requête Meta reçue mais signature invalide. Vérifiez l’App Secret.', 'Meta reached the server but the signature did not match. Check the App Secret.');
      case 'app_secret_missing':
        return tx('وصل طلب من Meta لكن لا يوجد Meta App Secret محفوظ هنا.', 'Requête Meta reçue mais aucun App Secret enregistré.', 'Meta reached the server but no App Secret is saved here.');
      case 'unmapped_page':
        if (event.pageIds?.includes('0')) {
          return tx(
            'وصل اختبار من زر «اختبار» في لوحة Meta بنجاح. رقم الصفحة 0 رقم تجريبي فقط. الإعداد يعمل.',
            'Le test du bouton « Tester » de Meta est bien arrivé. L’ID de Page 0 est un ID de test. La configuration fonctionne.',
            'The test from Meta’s “Test” button arrived successfully. Page ID 0 is only a sample ID. The setup works.'
          );
        }
        return tx('وصل حدث من Meta لصفحة غير مربوطة بهذا المتجر.', 'Événement Meta pour une Page non liée à cette boutique.', 'Meta sent an event for a Page that is not linked to this store.');
      case 'duplicate_event':
        return tx('وصل حدث مكرر، تم تجاهله.', 'Événement en double ignoré.', 'Duplicate event ignored.');
      case 'processing_exception':
        return tx('وصلت الرسالة لكن حدث خطأ أثناء المعالجة، وستعيد Meta المحاولة.', 'Message reçu mais erreur de traitement, Meta va réessayer.', 'Message received but processing failed, Meta will retry.');
      default:
        return tx('وصل حدث من Meta لا يحتوي رسالة زبون (إشعار قراءة أو رسالة صادرة من الصفحة).', 'Événement Meta sans message client (accusé de lecture ou message de la Page).', 'Meta event with no customer message (read receipt or a Page-sent message).');
    }
  };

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

  const handleCheckPageSubscription = useCallback(
    async (resubscribe: boolean) => {
      if (!isCloudAuth) return;
      setPageSubBusy(true);
      try {
        const headers = await authHeaders();
        const res = await fetch('/api/integrations/messenger/subscription-check', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ businessId: workspace.business.id, resubscribe }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          pageId?: string;
          resubscribed?: boolean;
          hasMessagesField?: boolean;
          apps?: Array<{ appId: string; name?: string; subscribedFields: string[] }>;
          error?: string;
          integration?: Partial<ChannelIntegration>;
        } | null;
        if (!res.ok || !data?.ok) {
          setPageSubResult({
            ok: false,
            pageId: data?.pageId,
            error:
              data?.error ||
              tx(
                'تعذر قراءة اشتراك الصفحة من Meta.',
                'Impossible de lire l’abonnement de la Page.',
                'Could not read the Page subscription from Meta.'
              ),
          });
          return;
        }
        setPageSubResult({
          ok: true,
          pageId: data.pageId,
          resubscribed: data.resubscribed,
          hasMessagesField: data.hasMessagesField,
          apps: data.apps,
        });
        if (data.integration) applyServerIntegration('messenger', data.integration);
      } catch {
        setPageSubResult({
          ok: false,
          error: tx('تعذر الاتصال بالخادم.', 'Serveur injoignable.', 'Could not reach the server.'),
        });
      } finally {
        setPageSubBusy(false);
      }
    },
    [applyServerIntegration, authHeaders, isCloudAuth, tx, workspace.business.id]
  );

  const loadAuthorizedAccounts = useCallback(
    async (channel: MetaChannel, options?: { popupClosed?: boolean }): Promise<boolean> => {
      try {
        const headers = await authHeaders();
        const sessionKey = pendingOAuthSessionKeyRef.current;
        const res = await fetch(
          `/api/integrations/meta/oauth/accounts?businessId=${encodeURIComponent(
            workspace.business.id
          )}&channel=${encodeURIComponent(channel)}${
            sessionKey ? `&sessionId=${encodeURIComponent(sessionKey)}` : ''
          }`,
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
          const rawErr = data.error || 'Could not load your authorized Meta accounts. Please try connecting again.';
          const closedHint =
            language === 'ar'
              ? 'أُغلقت نافذة Meta قبل إكمال الربط. تأكد من إعدادات تطبيق Meta: أضف الدومين في App Domains، وأضف رابط OAuth Redirect URI في Valid OAuth Redirect URIs، وفعّل Client OAuth login و Web OAuth login. ثم اضغط «ربط صفحة فيسبوك» مرة أخرى.'
              : language === 'fr'
              ? 'La fenêtre Meta s’est fermée avant la fin de la connexion. Vérifiez les paramètres de votre application Meta : ajoutez le domaine dans App Domains, ajoutez l’OAuth Redirect URI dans Valid OAuth Redirect URIs, activez Client OAuth login et Web OAuth login, puis cliquez à nouveau sur « Connecter une Page Facebook ».'
              : 'The Meta window closed before the connection finished. Check your Meta App settings: add the domain to App Domains, add the OAuth Redirect URI to Valid OAuth Redirect URIs, and turn on Client OAuth login and Web OAuth login. Then click “Connect Facebook Page” again.';
          const errMsg =
            options?.popupClosed && /No active Meta account selection session/i.test(rawErr)
              ? closedHint
              : rawErr;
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
    [authHeaders, language, onToast, workspace.business.id]
  );

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        if (typeof event.data?.sessionId === 'string' && event.data.sessionId) {
          pendingOAuthSessionKeyRef.current = event.data.sessionId;
        }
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

  const loadMetaConfig = useCallback(async () => {
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/meta/config?businessId=${encodeURIComponent(workspace.business.id)}`,
        { headers, credentials: 'include' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: typeof metaConfigStatus;
        error?: string;
      };
      if (res.ok && data.ok && data.config) {
        setMetaConfigStatus(data.config);
        setMetaAppId(data.config.appId || '');
      }
    } catch {
      // Keep the card usable even if the initial status load fails.
    }
  }, [authHeaders, workspace.business.id]);

  useEffect(() => {
    if (isCloudAuth) {
      void loadMetaConfig();
    }
  }, [isCloudAuth, loadMetaConfig]);

  const handleSaveMetaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaConfigError(null);
    setMetaConfigSaved(null);
    if (!metaAppId.trim() && !metaAppSecret.trim() && !metaVerifyToken.trim()) {
      setMetaConfigError(
        tx(
          'أدخل Meta App ID أولاً.',
          'Entrez d’abord le Meta App ID.',
          'Enter your Meta App ID first.'
        )
      );
      return;
    }
    setMetaConfigBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/meta/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({
          businessId: workspace.business.id,
          appId: metaAppId.trim(),
          appSecret: metaAppSecret.trim() || undefined,
          webhookVerifyToken: metaVerifyToken.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        config?: typeof metaConfigStatus;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg = data.error || 'Could not save Meta App settings.';
        setMetaConfigError(msg);
        onToast(msg, 'error');
        return;
      }
      if (data.config) {
        setMetaConfigStatus(data.config);
        setMetaAppId(data.config.appId || metaAppId.trim());
      }
      setMetaAppSecret('');
      setMetaVerifyToken('');
      const okMsg = tx(
        'تم حفظ إعدادات Meta App لمتجرك بأمان.',
        'Paramètres Meta App de votre boutique enregistrés.',
        'Meta App settings saved for your store.'
      );
      setMetaConfigSaved(okMsg);
      onToast(okMsg, 'success');
    } catch {
      const msg = 'Network error while saving Meta App settings.';
      setMetaConfigError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaConfigBusy(false);
    }
  };

  const handleTestMetaConfig = async () => {
    setMetaConfigError(null);
    setMetaConfigSaved(null);
    setMetaConfigBusy(true);
    try {
      const headers = await authHeaders();
      const res = await fetch('/api/meta/config/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        credentials: 'include',
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        appName?: string;
        config?: typeof metaConfigStatus;
        error?: string;
      };
      if (data.config) {
        setMetaConfigStatus(data.config);
      }
      if (!res.ok || !data.ok) {
        const msg = data.error || 'Meta App test failed.';
        setMetaConfigError(msg);
        onToast(msg, 'error');
        return;
      }
      const okMsg = tx(
        `تم التحقق من تطبيق Meta: ${data.appName || metaAppId}`,
        `Application Meta vérifiée : ${data.appName || metaAppId}`,
        `Meta App verified: ${data.appName || metaAppId}`
      );
      setMetaConfigSaved(okMsg);
      onToast(okMsg, 'success');
    } catch {
      const msg = 'Network error while testing Meta App settings.';
      setMetaConfigError(msg);
      onToast(msg, 'error');
    } finally {
      setMetaConfigBusy(false);
    }
  };

  const handleStartMetaOAuth = async (channel: MetaChannel) => {
    if (!getChannelAvailability(channel).connectEnabled) {
      onToast(UNDER_DEVELOPMENT_NOTE[language], 'info');
      return;
    }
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
    setConnectTestResult(null);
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
        state?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.url) {
        const errMsg = data.error || 'Could not start Meta OAuth flow.';
        setOauthConnecting(null);
        setOauthError(errMsg);
        onToast(errMsg, 'error');
        return;
      }

      pendingOAuthSessionKeyRef.current = data.state || null;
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
        await loadAuthorizedAccounts(pendingOAuthChannelRef.current, { popupClosed: true });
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
          sessionId: pendingOAuthSessionKeyRef.current || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        integration?: Partial<ChannelIntegration>;
        test?: {
          ok?: boolean;
          delivered?: boolean;
          pendingConversation?: boolean;
          accountName?: string;
          error?: string;
        };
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
      const test = data.test || {
        ok: false,
        delivered: false,
        error: 'Test result missing. The real Messenger test message was not sent.',
      };
      // A brand-new Page has no customer conversation yet. The connection is
      // saved and working; show a calm "waiting for first message" state instead
      // of a red test failure.
      const pendingConversation =
        pickerChannel === 'messenger' && test.pendingConversation === true;
      // Green is allowed only when the real Messenger message was delivered.
      // Other channels keep their existing token/webhook check.
      const testPassed = pendingConversation
        ? false
        : pickerChannel === 'messenger'
          ? Boolean(test.ok === true && test.delivered === true)
          : Boolean(test.ok);
      const testError = testPassed
        ? undefined
        : test.error ||
          (pickerChannel === 'messenger'
            ? 'Meta did not confirm delivery of the real test message.'
            : 'Connection test failed.');
      setConnectTestResult({
        ok: testPassed,
        pending: pendingConversation,
        channel: pickerChannel,
        accountName: test.accountName || data.integration.accountName,
        delivered: test.delivered === true,
        error: pendingConversation ? undefined : testError,
      });
      pendingOAuthSessionKeyRef.current = null;
      setPickerOpen(false);
      setAvailableAccounts([]);
      setPermissions([]);
      setRequestedScopes([]);
      if (onRefreshMessengerStatus) {
        await onRefreshMessengerStatus();
      }
      if (testPassed) {
        onToast(
          tx(
            `تم ربط "${data.integration.accountName || selectedAccountId}" بنجاح.`,
            `"${data.integration.accountName || selectedAccountId}" est connecté avec succès.`,
            `Connected "${data.integration.accountName || selectedAccountId}" successfully.`
          ),
          'success'
        );
      } else if (pendingConversation) {
        onToast(
          tx(
            'تم ربط الصفحة بنجاح. لا توجد محادثة زبون بعد؛ أرسل رسالة من حساب آخر إلى الصفحة ثم اضغط «فحص» لإرسال رسالة اختبار حقيقية.',
            'Page connectée avec succès. Aucune conversation client pour le moment ; envoyez un message à la Page depuis un autre compte puis cliquez sur « Vérifier » pour envoyer un vrai message de test.',
            'Page connected successfully. No customer conversation exists yet; send a message to the Page from another account, then click “Check” to send a real test message.'
          ),
          'info'
        );
      } else {
        onToast(
          tx(
            `تم حفظ الربط لكن اختبار الرسالة فشل (أحمر): ${testError}`,
            `Connexion enregistrée mais le test du message a échoué (rouge) : ${testError}`,
            `Connection saved but the message test failed (red): ${testError}`
          ),
          'error'
        );
      }
    } finally {
      setSelectingAccount(false);
    }
  };

  const handleRetryLastMessengerAi = async () => {
    const convId = aiReadiness?.lastConversation?.id;
    if (!convId) return;
    setRetryingLastAi(true);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/integrations/messenger/conversations/${encodeURIComponent(convId)}/retry-ai`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ businessId: workspace.business.id }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyReplied?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Could not send the AI reply.', 'error');
      } else {
        onToast(
          data.alreadyReplied
            ? tx('هذه المحادثة تم الرد عليها بالفعل.', 'Cette conversation a déjà une réponse.', 'This conversation already has a reply.')
            : tx('تم توليد الرد وإرساله للعميل عبر مسنجر.', 'Réponse générée et envoyée sur Messenger.', 'AI reply generated and sent on Messenger.'),
          'success'
        );
      }
      await handleLoadAiReadiness();
      if (onRefreshMessengerStatus) await onRefreshMessengerStatus();
    } catch {
      onToast('Network error while retrying the AI reply.', 'error');
    } finally {
      setRetryingLastAi(false);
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
        delivered?: boolean;
        pendingConversation?: boolean;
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
      const pendingConversation = channel === 'messenger' && data.pendingConversation === true;
      const testPassed = pendingConversation
        ? false
        : channel === 'messenger'
          ? Boolean(data.ok === true && data.delivered === true)
          : Boolean(data.ok);
      const testError = testPassed
        ? undefined
        : data.error ||
          (channel === 'messenger'
            ? 'Meta did not confirm delivery of the real test message.'
            : 'Test failed.');
      setConnectTestResult({
        ok: testPassed,
        pending: pendingConversation,
        channel,
        accountName: data.accountName,
        delivered: data.delivered === true,
        error: pendingConversation ? undefined : testError,
      });
      onToast(
        pendingConversation
          ? tx(
              'الصفحة مربوطة، لكن لا توجد محادثة زبون بعد على هذه الصفحة. أرسل رسالة من حساب آخر إلى الصفحة ثم اضغط «فحص».',
              'La Page est connectée, mais aucune conversation client n’existe encore. Envoyez un message à la Page depuis un autre compte puis cliquez sur « Vérifier ».',
              'The Page is connected, but no customer conversation exists yet. Send a message to the Page from another account, then click “Check”.'
            )
          : testPassed
            ? channel === 'messenger'
              ? tx(
                  'تم إرسال رسالة اختبار حقيقية وتسليمها عبر Messenger.',
                  'Vrai message de test envoyé et livré sur Messenger.',
                  'Real test message sent and delivered on Messenger.'
                )
              : tx('الاتصال سليم.', 'Connexion saine.', 'Channel connection healthy.')
            : tx(
                `فشل الاختبار (أحمر): ${testError}`,
                `Test échoué (rouge) : ${testError}`,
                `Test failed (red): ${testError}`
              ),
        pendingConversation ? 'info' : testPassed ? 'success' : 'error'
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

  const handleCopyVerifyToken = async () => {
    const typed = metaVerifyToken.trim();
    if (typed) {
      await copyValue(typed);
      return;
    }
    if (!metaConfigStatus?.hasWebhookVerifyToken) {
      onToast(
        tx('لا يوجد رمز تحقق بعد. ولّد رمزاً أو اكتبه أولاً.', 'Aucun verify token pour le moment.', 'No verify token yet. Generate or type one first.'),
        'info'
      );
      return;
    }
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/meta/config/verify-token?businessId=${encodeURIComponent(workspace.business.id)}`,
        { headers, credentials: 'include' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        webhookVerifyToken?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.webhookVerifyToken) {
        const msg = data.error || 'Could not load the verify token.';
        onToast(msg, 'error');
        return;
      }
      await copyValue(data.webhookVerifyToken);
    } catch {
      onToast('Network error while loading the verify token.', 'error');
    }
  };

  const webhookBase = typeof window !== 'undefined' ? window.location.origin : '';
  const appDomain = webhookBase.replace(/^https?:\/\//, '');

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
              className="text-xs font-semibold text-[#214FD8] hover:underline cursor-pointer mb-1"
            >
              {tx('← رجوع إلى التكاملات', '← Retour aux intégrations', '← Back to Integrations')}
            </button>
            <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC] flex items-center gap-2">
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
                <h2 className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {tx('بيانات صفحة فيسبوك', 'Données de la Page Facebook', 'Facebook Page details')}
                </h2>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                  {tx('اسم الصفحة (اختياري)', 'Nom de la Page (optionnel)', 'Page Name (optional)')}
                </label>
                <input
                  type="text"
                  value={manualPageName}
                  onChange={(e) => setManualPageName(e.target.value)}
                  placeholder={tx('مثال: متجر النور', 'Ex : Boutique Annour', 'Example: Annour Store')}
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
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
                <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                  {tx('معرف الصفحة (Page ID)', 'ID de la Page (Page ID)', 'Page ID')}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={manualPageId}
                  onChange={(e) => setManualPageId(e.target.value)}
                  placeholder="123456789012345"
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                  {tx('رمز وصول الصفحة (Page Access Token)', 'Jeton d’accès de la Page', 'Page Access Token')}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="EAAB..."
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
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
            <div className="flex items-center gap-2 text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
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
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.integrations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx(
              'اربط حساباتك الخاصة عبر Meta OAuth الرسمي. لكل متجر إعدادات تطبيق Meta الخاصة به، ولا تُطلب منك كلمات المرور.',
              'Connectez vos propres comptes via Meta OAuth officiel. Chaque boutique a ses propres paramètres Meta App ; aucun mot de passe n’est demandé.',
              'Connect your own accounts through official Meta OAuth. Each store has its own Meta App settings, and you never enter passwords.'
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

      {connectTestResult && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
            connectTestResult.pending
              ? 'border-[#214FD8]/40 bg-[#EFF6FF] dark:bg-[#10233F] text-[#1D4ED8] dark:text-[#93C5FD]'
              : connectTestResult.ok
                ? 'border-[#16A36A]/40 bg-[#ECFDF3] dark:bg-[#0D2618] text-[#15803D] dark:text-[#4ADE80]'
                : 'border-[#E5484D]/40 bg-[#FEF2F2] dark:bg-[#2A1215] text-[#E5484D]'
          }`}
        >
          {connectTestResult.ok || connectTestResult.pending ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="flex-1">
            {connectTestResult.pending
              ? tx(
                  `تم ربط "${connectTestResult.accountName || 'الصفحة'}" بنجاح. لا توجد محادثة زبون بعد؛ عندما يرسل أول زبون رسالة إلى الصفحة ستظهر المحادثة هنا، ويمكنك بعدها إرسال رسالة الاختبار الحقيقية.`,
                  `"${connectTestResult.accountName || 'La Page'}" est connectée. Aucune conversation client pour le moment ; lorsque le premier client écrira à la Page, la conversation apparaîtra ici et vous pourrez envoyer le vrai message de test.`,
                  `"${connectTestResult.accountName || 'Page'}" is connected. No customer conversation exists yet; when the first customer messages the Page, the conversation will appear here and you can send the real test message.`
                )
              : connectTestResult.ok
              ? connectTestResult.channel === 'messenger'
                ? tx(
                    `الربط ناجح والاختبار أخضر: أُرسلت رسالة اختبار حقيقية وتم تسليمها عبر Messenger إلى ${connectTestResult.accountName || 'الصفحة'}.`,
                    `Connexion et test réussis : un vrai message de test a été envoyé et livré sur Messenger pour ${connectTestResult.accountName || 'Page'}.`,
                    `Connection and test passed: a real test message was sent and delivered on Messenger for ${connectTestResult.accountName || 'Page'}.`
                  )
                : tx(
                    `الربط ناجح والاختبار أخضر: ${connectTestResult.accountName || 'الصفحة'} جاهزة لاستقبال الرسائل.`,
                    `Connexion et test réussis : ${connectTestResult.accountName || 'Page'} est prête.`,
                    `Connection and test passed: ${connectTestResult.accountName || 'Page'} is ready.`
                  )
              : tx(
                  `${connectTestResult.channel === 'messenger' ? 'اختبار الرسالة الحقيقية فشل (أحمر): ' : 'الربط يحتاج إصلاحاً (أحمر): '}${connectTestResult.error || 'فشل الاختبار'}`,
                  `${connectTestResult.channel === 'messenger' ? 'Le vrai test de message a échoué (rouge) : ' : 'Connexion à corriger (rouge) : '}${connectTestResult.error || 'test échoué'}`,
                  `${connectTestResult.channel === 'messenger' ? 'Real message test failed (red): ' : 'Connection needs a fix (red): '}${connectTestResult.error || 'test failed'}`
                )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[#214FD8]/25 bg-[#EEF3FF] dark:bg-[#214FD8]/10 px-4 py-3 text-xs text-[#121A2D] dark:text-[#F8FAFC] leading-relaxed">
        {tx(
          'طريقة الربط سهلة ولا تحتاج أي أكواد: اضغط زر «ربط صفحة فيسبوك» (أو إنستغرام / واتساب)، سجّل الدخول بحسابك على فيسبوك داخل نافذة Meta الرسمية، ثم اختر صفحتك واضغط السماح. تتم العملية كلها من Meta مباشرة.',
          'Connexion simple sans aucun code : cliquez sur « Connecter une page Facebook » (ou Instagram / WhatsApp), connectez-vous à votre compte dans la fenêtre officielle Meta, choisissez votre Page puis autorisez l’accès. Tout se fait directement dans Meta.',
          'Linking is easy and needs no codes: click “Connect Facebook Page” (or Instagram / WhatsApp), sign in with your Facebook account in the official Meta window, pick your Page, and allow access. Everything happens inside Meta.'
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {workspace.integrations.map((intg) => {
          const channel = intg.channel;
          const isSupportedMeta = channel === 'messenger' || channel === 'instagram' || channel === 'whatsapp';
          if (!isSupportedMeta) return null;
          const meta = CHANNEL_META[channel];
          const availability = getChannelAvailability(channel);
          const underDevelopment = availability.status === 'under_development';
          const isConnected = !underDevelopment && intg.status === 'connected';
          const hasError = !underDevelopment && (intg.status === 'error' || intg.tokenStatus === 'expired');
          const tokenExpired = !underDevelopment && intg.tokenStatus === 'expired';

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
                      underDevelopment
                        ? UNDER_DEVELOPMENT_LABEL[language]
                        : tokenExpired
                        ? tx('الرمز منتهي', 'Jeton expiré', 'Token Expired')
                        : isConnected
                        ? t.statuses.connected
                        : intg.status === 'error'
                        ? t.statuses.error
                        : t.statuses.not_configured
                    }
                    tone={underDevelopment ? 'neutral' : isConnected ? 'success' : hasError ? 'danger' : 'neutral'}
                  />
                </div>

                <div className="text-xs space-y-1.5 text-[#667085] dark:text-[#A8B3C7]">
                  <div>
                    <strong>{meta.accountLabel[language]}:</strong>{' '}
                    <span className="text-[#121A2D] dark:text-[#F8FAFC] font-medium">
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
                    <div className="rounded-lg bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/30 px-2.5 py-2 text-[#E5484D] text-[11px] leading-relaxed space-y-1">
                      <div>{intg.lastError}</div>
                      <div className="font-semibold">
                        {describeMetaErrorFix(
                          { error: intg.lastError, tokenStatus: intg.tokenStatus, webhookVerified: intg.webhookVerified },
                          language
                        )}
                      </div>
                    </div>
                  )}
                  {isConnected && !intg.lastError && !underDevelopment && (
                    <div className="rounded-lg bg-[#ECFDF3] dark:bg-[#0D2618] border border-[#16A36A]/30 px-2.5 py-2 text-[#15803D] dark:text-[#4ADE80] text-[11px] leading-relaxed">
                      {tx(
                        'الاتصال يعمل: الصفحة مربوطة وWebhook مفعّل. إن لم يصل رد تلقائي افتح «فحص» بالأسفل.',
                        'Connexion active : Page liée et webhook actif. Ouvrez « Vérifier » ci-dessous si aucune réponse IA n’arrive.',
                        'Connection is healthy: Page linked and webhook active. If no AI reply arrives, click “Check” below.'
                      )}
                    </div>
                  )}

                  {underDevelopment && (
                    <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] px-2.5 py-2 text-[11px] leading-relaxed">
                      {UNDER_DEVELOPMENT_NOTE[language]}
                    </div>
                  )}
                  <p className="text-[11px] leading-relaxed pt-1">{meta.note[language]}</p>
                </div>

                {isConnected && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <Bot className="w-4 h-4 text-[#214FD8] shrink-0" />
                      <div>
                        <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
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

                {channel === 'messenger' && isConnected && isCloudAuth && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                        {tx('آخر أحداث استقبال رسائل ماسنجر', 'Derniers événements webhook Messenger', 'Latest Messenger webhook events')}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={webhookDiagBusy}
                        onClick={() => {
                          void handleLoadWebhookDiag();
                          void handleCheckPageSubscription(false);
                          void handleLoadAiReadiness();
                        }}
                      >
                        {tx('فحص', 'Vérifier', 'Check')}
                      </Button>
                    </div>
                    {webhookDiagError && (
                      <div className="text-[11px] text-[#E5484D]">{webhookDiagError}</div>
                    )}
                    {(pageSubBusy || pageSubResult) && (
                      <div className="text-[11px] leading-relaxed">
                        {pageSubBusy ? (
                          <span className="text-[#667085] dark:text-[#A8B3C7]">
                            {tx('جارٍ فحص اشتراك الصفحة في Meta…', 'Vérification de l’abonnement Meta…', 'Checking the Meta Page subscription…')}
                          </span>
                        ) : pageSubResult && !pageSubResult.ok ? (
                          <span className="text-[#E5484D] break-words">{pageSubResult.error}</span>
                        ) : pageSubResult?.hasMessagesField ? (
                          <span className="text-[#15803D] dark:text-[#4ADE80]">
                            {tx(
                              'الصفحة مشتركة مع تطبيق Meta وتستقبل حقل messages.',
                              'La Page est abonnée à l’app Meta et reçoit le champ messages.',
                              'The Page is subscribed to the Meta app and receives the messages field.'
                            )}
                          </span>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="text-[#B45309] dark:text-[#FBBF24]">
                              {tx(
                                'الصفحة غير مشتركة مع التطبيق في Meta أو حقل messages غير مفعّل، لذلك لا ترسل Meta أي رسالة.',
                                'La Page n’est pas abonnée à l’app Meta ou le champ messages est inactif : Meta n’envoie donc aucun message.',
                                'The Page is not subscribed to the Meta app, or the messages field is inactive, so Meta sends no messages.'
                              )}
                            </div>
                            {pageSubResult?.apps && pageSubResult.apps.length > 0 && (
                              <div className="text-[#667085] dark:text-[#A8B3C7] font-mono-num break-words">
                                {pageSubResult.apps
                                  .map((a) => `${a.appId}: ${a.subscribedFields.join(', ') || '—'}`)
                                  .join(' | ')}
                              </div>
                            )}
                            <Button
                              size="sm"
                              variant="primary"
                              loading={pageSubBusy}
                              onClick={() => void handleCheckPageSubscription(true)}
                            >
                              {tx('إعادة اشتراك الصفحة', 'Réabonner la Page', 'Resubscribe the Page')}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                    {aiReadiness && (
                      <div className="space-y-1 text-[11px] leading-relaxed border-t border-[#E5E7EB] dark:border-[#263247] pt-2">
                        <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                          {tx('جاهزية الرد التلقائي', 'Prêt pour la réponse IA', 'AI auto-reply readiness')}
                        </div>
                        <div
                          className={
                            aiReadiness.channelAiEnabled
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#E5484D]'
                          }
                        >
                          {aiReadiness.channelAiEnabled
                            ? tx(
                                'مفتاح «ردود الذكاء على مسنجر»: مفعّل',
                                'Interrupteur IA Messenger : activé',
                                'Messenger AI switch: ON'
                              )
                            : tx(
                                'مفتاح «ردود الذكاء على مسنجر»: معطّل — فعّله من البطاقة أعلاه.',
                                'Interrupteur IA Messenger : désactivé — activez-le ci-dessus.',
                                'Messenger AI switch: OFF — turn it on above.'
                              )}
                        </div>
                        <div
                          className={
                            aiReadiness.aiEmployeeEnabled
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#E5484D]'
                          }
                        >
                          {aiReadiness.aiEmployeeEnabled
                            ? tx(
                                'جاهزية الموظف الذكي لمسنجر: جاهز للرد',
                                'Employé IA pour Messenger : prêt',
                                'AI employee for Messenger: ready to reply'
                              )
                            : tx(
                                'جاهزية الموظف الذكي لمسنجر: غير جاهز — فعّل مفتاح الرد التلقائي أعلاه.',
                                'Employé IA pour Messenger : non prêt — activez l’interrupteur ci-dessus.',
                                'AI employee for Messenger: not ready — turn on the auto-reply switch above.'
                              )}
                        </div>
                        <div
                          className={
                            aiReadiness.subscription.allowed
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#E5484D]'
                          }
                        >
                          {aiReadiness.subscription.allowed
                            ? tx(
                                'الاشتراك: يسمح بالرد التلقائي',
                                'Abonnement : réponse IA autorisée',
                                'Subscription: allows auto-reply'
                              )
                            : tx(
                                'الاشتراك يمنع الرد: ',
                                'Abonnement bloque la réponse IA : ',
                                'Subscription blocks auto-reply: '
                              ) + (aiReadiness.subscription.message || '')}
                        </div>
                        <div
                          className={
                            aiReadiness.platformAi.aiAvailable
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#E5484D]'
                          }
                        >
                          {aiReadiness.platformAi.aiAvailable
                            ? tx(
                                `خدمة الذكاء: تعمل (${aiReadiness.platformAi.businessDailyUsed}/${aiReadiness.platformAi.businessDailyLimit} اليوم)`,
                                `Service IA : disponible (${aiReadiness.platformAi.businessDailyUsed}/${aiReadiness.platformAi.businessDailyLimit} aujourd’hui)`,
                                `AI service: available (${aiReadiness.platformAi.businessDailyUsed}/${aiReadiness.platformAi.businessDailyLimit} today)`
                              )
                            : tx(
                                'خدمة الذكاء متوقفة: ',
                                'Service IA interrompu : ',
                                'AI service unavailable: '
                              ) + (aiReadiness.platformAi.interruptionReason || '')}
                        </div>
                        {aiReadiness.lastConversation && (
                          <div
                            className={
                              aiReadiness.lastConversation.aiPaused || aiReadiness.lastConversation.lastError
                                ? 'text-[#E5484D]'
                                : 'text-[#15803D] dark:text-[#4ADE80]'
                            }
                          >
                            {aiReadiness.lastConversation.aiPaused
                              ? tx(
                                  'آخر محادثة: الذكاء موقوف فيها — اضغط «تشغيل الذكاء» في صندوق الرسائل.',
                                  'Dernière conversation : IA en pause — réactivez-la depuis la boîte de réception.',
                                  'Last conversation: AI paused — re-enable it in the Inbox.'
                                )
                              : aiReadiness.lastConversation.lastError
                              ? tx('آخر محادثة: آخر خطأ: ', 'Dernière conversation, dernière erreur : ', 'Last conversation, last error: ') +
                                aiReadiness.lastConversation.lastError
                              : tx(
                                  'آخر محادثة: الذكاء نشط فيها.',
                                  'Dernière conversation : IA active.',
                                  'Last conversation: AI active.'
                                )}
                          </div>
                        )}
                        {aiReadiness.lastConversation?.id &&
                          aiReadiness.lastConversation.awaitingReply && (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={retryingLastAi}
                              icon={<RefreshCw className="w-3.5 h-3.5" />}
                              onClick={() => void handleRetryLastMessengerAi()}
                            >
                              {tx(
                                'إعادة إرسال الرد بالذكاء على آخر رسالة زبون',
                                'Renvoyer la réponse IA au dernier message client',
                                'Send the AI reply again to the last customer message'
                              )}
                            </Button>
                          )}
                      </div>
                    )}
                    {webhookDiagLoaded && webhookDiagPageId && (
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                        {tx('رقم الصفحة المربوطة في التطبيق: ', 'ID de la Page liée dans l’app : ', 'Linked Page ID in the app: ')}
                        <span className="font-mono-num">{webhookDiagPageId}</span>
                      </div>
                    )}
                    {webhookDiagLoaded &&
                      webhookDiagEvents.length === 0 &&
                      !webhookDiagEvents.some((e) => e.stage === 'verify_ok') && (
                      <div className="text-[11px] leading-relaxed text-[#B45309] dark:text-[#FBBF24]">
                        {tx(
                          'Meta لم يتحقق بعد من رابط الاستدعاء الخاص بك. افتح تطبيق Meta ← Webhooks، والصق رابط الاستدعاء ورمز التحقق من هذه البطاقة، ثم اضغط Verify and Save.',
                          'Meta n’a pas encore vérifié votre URL de callback. Ouvrez votre app Meta ← Webhooks, collez l’URL et le Verify Token de cette carte, puis cliquez Verify and Save.',
                          'Meta has not verified your callback URL yet. Open your Meta App → Webhooks, paste the callback URL and verify token from this card, then click Verify and Save.'
                        )}
                      </div>
                    )}
                    {webhookDiagLoaded && webhookDiagEvents.length === 0 && (
                      <div className="text-[11px] leading-relaxed text-[#667085] dark:text-[#A8B3C7]">
                        {tx(
                          'لم يصل أي طلب من Meta إلى الخادم بعد. أرسل رسالة اختبار من حساب شخصي إلى الصفحة، ثم اضغط «فحص». إن بقي السجل فارغاً فراجع Webhooks في تطبيق Meta: رابط الاستدعاء، والتحقق، واشتراك حقل messages، ووضع التطبيق Live.',
                          'Aucune requête Meta reçue pour le moment. Envoyez un message test depuis un compte personnel puis cliquez « Vérifier ». Si le journal reste vide, vérifiez Webhooks dans votre app Meta : URL, vérification, champ messages et mode Live.',
                          'No Meta request reached the server yet. Send a test message from a personal account, then click “Check”. If the log stays empty, review Webhooks in your Meta App: callback URL, verification, messages field, and Live mode.'
                        )}
                      </div>
                    )}
                    {webhookDiagEvents.length > 0 && (
                      <ul className="space-y-1.5">
                        {webhookDiagEvents.slice(0, 6).map((evt, idx) => (
                          <li key={`${evt.at}_${idx}`} className="text-[11px] leading-relaxed">
                            <div className="text-[#667085] dark:text-[#A8B3C7] font-mono-num">
                              {new Date(evt.at).toLocaleString()}
                            </div>
                            <div className="text-[#121A2D] dark:text-[#F8FAFC]">{describeWebhookDiag(evt)}</div>
                            {evt.matchesStorePage === false &&
                              evt.pageIds &&
                              evt.pageIds.length > 0 &&
                              !(evt.pageIds.length === 1 && evt.pageIds[0] === '0') && (
                              <div className="text-[#B45309] dark:text-[#FBBF24] font-mono-num break-words">
                                {tx('رقم الصفحة في هذا الحدث (لا يطابق الصفحة المربوطة): ', 'ID de Page de l’événement (différent de la Page liée) : ', 'Page ID in this event (different from the linked Page): ')}
                                {evt.pageIds.join(', ')}
                              </div>
                            )}
                            {evt.error && (
                              <div className="text-[#E5484D] break-words">{evt.error}</div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={underDevelopment}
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
                  {underDevelopment
                    ? UNDER_DEVELOPMENT_LABEL[language]
                    : isConnected || hasError
                    ? meta.reconnectLabel[language]
                    : meta.connectLabel[language]}
                </Button>
                {(isConnected || hasError) && !underDevelopment && (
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
                  <details className="w-full text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    <summary className="cursor-pointer select-none font-semibold py-1">
                      {tx('خيارات متقدمة (ربط يدوي وتشخيص)', 'Options avancées (connexion manuelle & diagnostic)', 'Advanced (manual connect & diagnostics)')}
                    </summary>
                    <div className="flex flex-wrap gap-2 pt-2">
                      {isPlatformAdmin && (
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
                      {isPlatformAdmin && (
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
                  </details>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {isPlatformAdmin && (
      <details className="rounded-2xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E]">
        <summary className="cursor-pointer select-none px-4 py-3 text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
          {tx(
            'إعدادات تطبيق Meta للمشرف فقط — الربط العادي لا يحتاجها (المتاجر لا ترى أي أسرار)',
            'Paramètres Meta App de la boutique (administrateur avancé uniquement — inutiles pour la connexion normale)',
            'Store Meta App settings (advanced admin only — not needed for normal linking)'
          )}
        </summary>
      <Card padding="lg" className="space-y-4 border-0 shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <Facebook className="w-4 h-4 text-[#1877F2]" />
              {tx(
                'إعدادات تطبيق Meta الخاصة بمتجرك',
                'Paramètres Meta App de votre boutique',
                'Your Store Meta App Settings'
              )}
            </div>
            <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-1">
              {tx(
                'كل مستخدم يدخل بيانات تطبيق Meta الخاص به (App ID وApp Secret وVerify Token) لتفعيل زر «ربط صفحة فيسبوك». هذه القيم تخص متجرك فقط.',
                'Chaque utilisateur saisit les données de sa propre application Meta (App ID, App Secret, Verify Token) pour activer « Connecter une Page Facebook ». Ces valeurs concernent votre boutique uniquement.',
                'Each user enters their own Meta App details (App ID, App Secret, Verify Token) to enable “Connect Facebook Page”. These values belong to your store only.'
              )}
            </p>
          </div>
          <StatusLabel
            label={
              metaConfigStatus?.configStatus === 'configured'
                ? tx('مكتمل', 'Configuré', 'Configured')
                : metaConfigStatus?.configStatus === 'partial'
                ? tx('ناقص', 'Partiel', 'Partial')
                : tx('غير مضبوط', 'Non configuré', 'Not configured')
            }
            tone={metaConfigStatus?.configStatus === 'configured' ? 'success' : 'neutral'}
          />
        </div>

        <form onSubmit={handleSaveMetaConfig} className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">Meta App ID</label>
            <input
              type="text"
              dir="ltr"
              value={metaAppId}
              onChange={(e) => setMetaAppId(e.target.value)}
              placeholder="1234567890123456"
              className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">Meta App Secret</label>
            <input
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={metaAppSecret}
              onChange={(e) => setMetaAppSecret(e.target.value)}
              placeholder={
                metaConfigStatus?.hasAppSecret
                  ? tx('محفوظ — اتركه فارغًا للإبقاء عليه', 'Enregistré — laissez vide pour garder', 'Stored — leave blank to keep')
                  : tx('من App Settings ← Basic', 'Depuis App Settings → Basic', 'From App Settings → Basic')
              }
              className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">Meta Webhook Verify Token</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyVerifyToken()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#214FD8] hover:underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {tx('نسخ', 'Copier', 'Copy')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const bytes = new Uint8Array(24);
                    window.crypto.getRandomValues(bytes);
                    setMetaVerifyToken(
                      'op_meta_wh_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
                    );
                  }}
                  className="text-[11px] font-semibold text-[#214FD8] hover:underline cursor-pointer"
                >
                  {tx('توليد رمز', 'Générer', 'Generate')}
                </button>
              </div>
            </div>
            <input
              type="text"
              dir="ltr"
              autoComplete="new-password"
              value={metaVerifyToken}
              onChange={(e) => setMetaVerifyToken(e.target.value)}
              placeholder={
                metaConfigStatus?.hasWebhookVerifyToken
                  ? tx('محفوظ — اتركه فارغًا للإبقاء عليه', 'Enregistré — laissez vide pour garder', 'Stored — leave blank to keep')
                  : tx('نص سري طويل', 'Texte secret long', 'Long secret text')
              }
              className="w-full h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] text-sm font-mono-num text-[#121A2D] dark:text-[#F8FAFC] placeholder:text-[#98A2B3] focus:outline-none focus:ring-2 focus:ring-[#214FD8]/40"
            />
          </div>
          {metaConfigError && (
            <div className="md:col-span-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#E5484D]/30 px-3 py-2 text-[11px] text-[#E5484D]">
              {metaConfigError}
            </div>
          )}
          {metaConfigSaved && (
            <div className="md:col-span-3 rounded-lg bg-[#ECFDF3] dark:bg-[#0D2618] border border-[#16A36A]/30 px-3 py-2 text-[11px] text-[#16A36A]">
              {metaConfigSaved}
            </div>
          )}
          <div className="md:col-span-3 flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" variant="primary" loading={metaConfigBusy}>
              {tx('حفظ إعدادات Meta', 'Enregistrer', 'Save Meta Settings')}
            </Button>
            <Button type="button" size="sm" variant="outline" loading={metaConfigBusy} onClick={() => void handleTestMetaConfig()}>
              {tx('اختبار إعدادات Meta', 'Tester', 'Test Meta Settings')}
            </Button>
            {metaConfigStatus?.maskedAppSecret && (
              <span className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                Secret: <code className="font-mono-num">{metaConfigStatus.maskedAppSecret}</code>
              </span>
            )}
            {metaConfigStatus?.maskedWebhookVerifyToken && (
              <span className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                Verify: <code className="font-mono-num">{metaConfigStatus.maskedWebhookVerifyToken}</code>
              </span>
            )}
          </div>
        </form>

        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] space-y-1 border-t border-[#E5E7EB] dark:border-[#263247] pt-3">
          <div className="flex flex-wrap items-center gap-1">
            <strong>App Domain:</strong>{' '}
            <code className="font-mono-num break-all">{appDomain}</code>
            <button
              type="button"
              onClick={() => void copyValue(appDomain)}
              aria-label="Copy App Domain"
              className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <Copy className="w-3 h-3" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <strong>OAuth Redirect URI:</strong>{' '}
            <code className="font-mono-num break-all">
              {metaConfigStatus?.oauthRedirectUri || `${webhookBase}/auth/callback`}
            </code>
            <button
              type="button"
              onClick={() => void copyValue(metaConfigStatus?.oauthRedirectUri || `${webhookBase}/auth/callback`)}
              aria-label="Copy OAuth Redirect URI"
              className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <Copy className="w-3 h-3" />
            </button>
          </div>
          <div>
            <strong>Webhook URL:</strong>{' '}
            <code className="font-mono-num break-all">
              {metaConfigStatus?.webhookCallbackUrl || `${webhookBase}/api/webhooks/messenger`}
            </code>
          </div>
          <ol className="list-decimal list-inside space-y-1 pt-1 leading-relaxed">
            <li>
              {tx(
                'افتح تطبيقك في Meta for Developers ← App Settings ← Basic، وأضف الدومين أعلاه في حقل App Domains ثم اضغط Save. بدونه ترفض Meta نافذة الربط برسالة «لم يتم تضمين نطاق عنوان URL هذا في نطاقات التطبيق».',
                'Ouvrez votre App dans Meta for Developers ← App Settings ← Basic, ajoutez le domaine ci-dessus dans App Domains puis cliquez Save. Sans cela, Meta refuse la fenêtre de connexion avec « Ce domaine n’est pas inclus dans les domaines de l’application ».',
                'Open your App in Meta for Developers → App Settings → Basic, add the domain above to App Domains, then click Save. Without it, Meta rejects the login window with “the domain of this URL isn’t included in the app’s domains”.'
              )}
            </li>
            <li>
              {tx(
                'افتح Facebook Login ← Settings، فعّل Client OAuth login وWeb OAuth login، وأضف OAuth Redirect URI أعلاه في Valid OAuth Redirect URIs ثم اضغط Save. بدونه ترفض Meta الربط برسالة «عنوان URL محظور».',
                'Ouvrez Facebook Login ← Settings, activez Client OAuth login et Web OAuth login, ajoutez l’OAuth Redirect URI ci-dessus dans Valid OAuth Redirect URIs puis cliquez Save. Sans cela, Meta refuse avec « URL bloquée ».',
                'Open Facebook Login → Settings, turn on Client OAuth login and Web OAuth login, add the OAuth Redirect URI above to Valid OAuth Redirect URIs, then click Save. Without it, Meta rejects with “URL blocked”.'
              )}
            </li>
            <li>
              {tx(
                'افتح Webhooks ← Messenger (أو Page)، الصق Webhook URL أعلاه والـ Verify Token نفسه واضغط Verify and Save، ثم اشترك في الحقول messages وmessaging_postbacks.',
                'Ouvrez Webhooks ← Messenger (ou Page), collez l’URL du webhook et le même Verify Token, cliquez Verify and Save, puis abonnez les champs messages et messaging_postbacks.',
                'Open Webhooks → Messenger (or Page), paste the Webhook URL above and the same Verify Token, click Verify and Save, then subscribe to the messages and messaging_postbacks fields.'
              )}
            </li>
            <li>
              {tx(
                'ضع تطبيق Meta في وضع Live، أو أضف حساب فيسبوك الذي ترسل منه رسالة الاختبار كـ Admin/Tester في التطبيق (وضع Development لا يرسل الويب هوك لغير المختبرين).',
                'Mettez l’app Meta en mode Live, ou ajoutez le compte Facebook de test comme Admin/Tester (le mode Development n’envoie pas les webhooks aux non-testeurs).',
                'Set the Meta App to Live mode, or add the Facebook account you test from as an Admin/Tester (Development mode does not send webhooks to non-testers).'
              )}
            </li>
          </ol>
        </div>
      </Card>
      </details>
      )}

      <Card padding="lg" className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
        <div className="flex items-center gap-2 text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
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
            'إعداد تطبيق Meta الخاص بمتجرك تدخله أنت في الأعلى. هذا لا يمنح المنصة وصولاً إلى حساباتك؛ أنت تفوّض حساباتك بنفسك عبر نافذة Meta الرسمية.',
            'Les paramètres de votre application Meta sont saisis par vous ci-dessus. Cela ne donne pas accès à vos comptes : vous autorisez vos propres comptes dans la fenêtre Meta officielle.',
            'Your store Meta App settings are entered by you above. That does not give the platform access to your accounts; you authorize your own accounts in the official Meta window.'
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
              <div className="text-xs font-bold text-[#121A2D] dark:text-[#F8FAFC]">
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
                      ? 'border-[#214FD8] bg-[#EEF3FF]/60 dark:bg-[#214FD8]/10'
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
                    <div className="text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC] truncate">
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

      {isPlatformAdmin && (
        <MetaDiagnosticsModal
          isOpen={diagnosticsModalOpen}
          onClose={() => setDiagnosticsModalOpen(false)}
          businessId={workspace.business.id}
          language={language}
        />
      )}
    </div>
  );
};
