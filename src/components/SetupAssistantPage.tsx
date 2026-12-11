import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  HelpCircle,
  Link2,
  MessageSquare,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ChannelIntegration, ChannelType, Language, NavSectionId, PlatformAiStatusSummary } from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { getTranslations } from '../shared/i18n';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, InputField, Modal, StatusLabel } from './ui/Primitives';

interface SetupAssistantPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onNavigate: (section: NavSectionId) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SetupAssistantPage: React.FC<SetupAssistantPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onNavigate,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [aiStatus, setAiStatus] = useState<PlatformAiStatusSummary | null>(null);
  const [checkingAi, setCheckingAi] = useState(false);

  const [selectedChannel, setSelectedChannel] = useState<ChannelType | null>(null);
  const [pageOrPhoneId, setPageOrPhoneId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [confirmChannelOpen, setConfirmChannelOpen] = useState(false);
  const [channelBusy, setChannelBusy] = useState<string | null>(null);

  const refreshAiStatus = async () => {
    setCheckingAi(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(`/api/ai/service-status/${encodeURIComponent(workspace.business.id)}`, {
        headers: authHeaders,
      });
      if (res.ok) {
        const data = (await res.json()) as PlatformAiStatusSummary;
        setAiStatus(data);
      }
    } finally {
      setCheckingAi(false);
    }
  };

  useEffect(() => {
    void refreshAiStatus();
  }, [workspace.business.id]);

  const executeConnectChannel = async () => {
    if (!selectedChannel) return;
    setConfirmChannelOpen(false);
    setChannelBusy(selectedChannel);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(`/api/integrations/${selectedChannel}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId: workspace.business.id,
          accessToken: accessToken.trim(),
          pageOrPhoneId: pageOrPhoneId.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onUpdateWorkspace((prev) => ({
          ...prev,
          integrations: prev.integrations.map((i) =>
            i.channel === selectedChannel
              ? { ...i, status: 'error', lastError: data.error || 'Missing valid Meta token or Page ID.' }
              : i
          ),
        }));
        onToast(
          data.error ||
            (language === 'ar'
              ? 'فشل التحقق — تأكد من صحة المعرّف وصلاحيات Meta Token.'
              : 'Verification failed — check Meta Token permissions and ID.'),
          'error'
        );
        return;
      }

      onUpdateWorkspace((prev) => ({
        ...prev,
        integrations: prev.integrations.map((i) =>
          i.channel === selectedChannel
            ? {
                ...i,
                status: 'connected',
                accountName: data.accountName || pageOrPhoneId,
                pageOrPhoneId: pageOrPhoneId.trim(),
                webhookVerified: true,
                lastCheckedAt: new Date().toISOString(),
                lastError: undefined,
                updatedAt: new Date().toISOString(),
              }
            : i
        ),
      }));
      setSelectedChannel(null);
      setAccessToken('');
      setPageOrPhoneId('');
      onToast(
        language === 'ar'
          ? `تم ربط قناة ${t.channels[selectedChannel]} بنجاح!`
          : `${t.channels[selectedChannel]} connected successfully!`,
        'success'
      );
    } finally {
      setChannelBusy(null);
    }
  };

  const handleTestChannel = async (intg: ChannelIntegration) => {
    setChannelBusy(intg.channel);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(`/api/integrations/${intg.channel}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      const data = await res.json();
      onToast(
        data.ok
          ? language === 'ar'
            ? 'الاتصال بالقناة يعمل بنجاح.'
            : 'Channel connection is healthy.'
          : data.error ||
              (language === 'ar'
                ? 'القناة غير متصلة بعد — يرجى إكمال خطوات الربط الرسمية.'
                : 'Channel not connected yet — complete the official setup steps below.'),
        data.ok ? 'success' : 'error'
      );
    } finally {
      setChannelBusy(null);
    }
  };

  const labels = {
    ar: {
      title: 'مساعد الإعداد السريع للمبتدئين',
      subtitle: 'شغّل الموظف الذكي بدون مفاتيح API واربط قنوات متجرك بخطوات واضحة',
      aiSectionTitle: '1. الموظف الذكي الجاهز بدون إعداد تقني (Zero-Config AI)',
      aiSectionDesc:
        'تتولى المنصة إدارة الاتصال والنماذج المجانية تلقائياً وبأمان. لن تحتاج أبداً لإنشاء حسابات أو نسخ مفاتيح API.',
      activateNowBtn: 'الانتقال لتفعيل موظفي الذكي',
      recheckBtn: 'فحص جاهزية الخدمة',
      channelSectionTitle: '2. ربط قنوات الرسائل (واتساب، إنستغرام، مسنجر)',
      channelSectionDesc: 'اتصال رسمي وآمن عبر Meta API — لا نطلب كلمة مرور حسابك أبداً.',
      whatItDoes: 'ماذا يفعل:',
      whatYouNeed: 'ماذا تحتاج:',
      connectBtn: 'بدء الربط الإرشادي',
      testBtn: 'اختبار الاتصال',
      nextCatalog: 'الانتقال لإضافة / استيراد المنتجات',
    },
    fr: {
      title: 'Assistant de configuration facile',
      subtitle: 'Activez votre employé IA sans clé API et connectez vos canaux officiels simplement',
      aiSectionTitle: '1. Employé IA sans configuration technique (Zero-Config AI)',
      aiSectionDesc:
        'OrderPilot gère automatiquement les fournisseurs IA gratuits côté serveur. Vous n’avez jamais besoin de créer ou copier de clé API.',
      activateNowBtn: 'Activer mon employé IA',
      recheckBtn: 'Vérifier la disponibilité',
      channelSectionTitle: '2. Connecter vos canaux (WhatsApp, Instagram, Messenger)',
      channelSectionDesc: 'Connexion officielle Meta API — nous ne demandons jamais votre mot de passe.',
      whatItDoes: 'Ce que cela fait :',
      whatYouNeed: 'Ce dont vous avez besoin :',
      connectBtn: 'Assistant de connexion',
      testBtn: 'Tester la connexion',
      nextCatalog: 'Ajouter / Importer vos produits',
    },
    en: {
      title: 'Beginner Setup Assistant',
      subtitle: 'Activate zero-config AI and connect your official store channels step by step',
      aiSectionTitle: '1. Zero-Configuration Managed AI Employee',
      aiSectionDesc:
        'OrderPilot securely manages free AI providers and automatic fallback on the backend. Store owners never need API keys or model setup.',
      activateNowBtn: 'Go to Activate My AI Employee',
      recheckBtn: 'Check Service Readiness',
      channelSectionTitle: '2. Connect Your Messaging Channels',
      channelSectionDesc: 'Official Meta API setup — we never ask for your social media passwords.',
      whatItDoes: 'What it does:',
      whatYouNeed: 'What you need:',
      connectBtn: 'Guided Connect',
      testBtn: 'Test Connection',
      nextCatalog: 'Go to Add / Import Products',
    },
  }[language];

  const channelGuides: Record<
    ChannelType,
    { does: Record<Language, string>; needs: Record<Language, string>; steps: Record<Language, string[]> }
  > = {
    whatsapp: {
      does: {
        ar: 'يستقبل رسائل عملاء واتساب ويرد أو يجهز مسودات الطلبات مباشرة في صندوق الرسائل.',
        fr: 'Reçoit les messages WhatsApp et prépare vos brouillons de commande.',
        en: 'Receives WhatsApp Business messages and prepares order drafts in your inbox.',
      },
      needs: {
        ar: 'رقم WhatsApp Cloud API ID + رمز وصول رسمي من Meta Developers.',
        fr: 'ID de numéro WhatsApp Cloud API + Token officiel Meta.',
        en: 'WhatsApp Phone Number ID + official Meta System User Token.',
      },
      steps: {
        ar: [
          'افتح لوحة Meta for Developers ثم اختر تطبيق WhatsApp Cloud API.',
          'انسخ Phone Number ID ورمز الوصول المؤقت أو الدائم.',
          'الصقهما هنا واضغط التحقق والربط لاختبار الاتصال فوراً.',
        ],
        fr: [
          'Ouvrez Meta for Developers > WhatsApp Cloud API.',
          'Copiez votre Phone Number ID et Access Token.',
          'Collez-les ici pour vérifier la connexion en direct.',
        ],
        en: [
          'Open Meta for Developers > WhatsApp Cloud API.',
          'Copy your Phone Number ID and official Access Token.',
          'Paste them below to test and verify the connection live.',
        ],
      },
    },
    instagram: {
      does: {
        ar: 'يقرأ رسائل إنستغرام المباشرة (DM) ويجيب العملاء عن الأسعار والتوفر.',
        fr: 'Centralise vos DM Instagram et prépare des réponses basées sur le stock.',
        en: 'Centralizes Instagram DMs and drafts catalog-grounded replies.',
      },
      needs: {
        ar: 'حساب إنستغرام احترافي مرتبط بصفحة فيسبوك + Meta Page Token.',
        fr: 'Compte Instagram Pro lié à une Page Facebook + Token Meta.',
        en: 'Instagram Professional Account linked to a Facebook Page + Meta Token.',
      },
      steps: {
        ar: [
          'تأكد من تحويل حساب إنستغرام إلى حساب أعمال (Business/Creator).',
          'اربطه بصفحتك على فيسبوك وانسخ معرف الصفحة ورمز الوصول.',
          'اضغط التحقق لاختبار القناة قبل التفعيل.',
        ],
        fr: [
          'Passez votre Instagram en compte Professionnel lié à une Page Facebook.',
          'Récupérez l’ID de page et le token officiel Meta.',
          'Testez la connexion avant activation.',
        ],
        en: [
          'Ensure your Instagram account is a Business account linked to a Facebook Page.',
          'Copy the Page / IG Account ID and Meta Access Token.',
          'Verify the live connection before enabling replies.',
        ],
      },
    },
    messenger: {
      does: {
        ar: 'يربط رسائل صفحة فيسبوك مباشرة بصندوق الردود الموحد وطلبات المتجر.',
        fr: 'Connecte vos messages Page Facebook à la boîte unifiée.',
        en: 'Connects Facebook Page Messenger chats to your unified inbox.',
      },
      needs: {
        ar: 'معرف صفحة فيسبوك (Page ID) + Page Access Token.',
        fr: 'ID de Page Facebook + Page Access Token.',
        en: 'Facebook Page ID + official Page Access Token.',
      },
      steps: {
        ar: [
          'اختر صفحتك في Meta Developers Messenger Settings.',
          'أنشئ Page Access Token وانسخ Page ID.',
          'أدخلهما هنا لإجراء اختبار الاتصال.',
        ],
        fr: [
          'Dans Meta Developers > Messenger, générez un Page Access Token.',
          'Copiez l’ID de la Page Facebook.',
          'Validez la connexion en direct ci-dessous.',
        ],
        en: [
          'In Meta Developers > Messenger Settings, generate a Page Access Token.',
          'Copy your Facebook Page ID.',
          'Enter both below to run a live connection test.',
        ],
      },
    },
  };

  const isActivated = Boolean(workspace.business.aiActivatedAt || workspace.academyProgress.aiActivated);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {labels.title}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">{labels.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('integrations')}
          >
            {t.common.showMeHow}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Sparkles className="w-4 h-4" />}
            onClick={() => onNavigate('products')}
          >
            {labels.nextCatalog}
          </Button>
        </div>
      </div>

      {/* Section 1: Zero-Configuration AI Readiness */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF0E8] dark:bg-[#FF7A36]/15 text-[#FF7A36] flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                {labels.aiSectionTitle}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5 max-w-2xl">
                {labels.aiSectionDesc}
              </p>
            </div>
          </div>
          <StatusLabel
            label={
              isActivated
                ? language === 'ar'
                  ? 'مفعّل وجاهز'
                  : 'Activated'
                : aiStatus?.aiAvailable
                ? language === 'ar'
                  ? 'الخدمة متاحة للتفعيل'
                  : 'Service Ready'
                : language === 'ar'
                ? 'جاهز للفحص'
                : 'Ready to Check'
            }
            tone={isActivated || aiStatus?.aiAvailable ? 'success' : 'warning'}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
              <span>{language === 'ar' ? 'بدون مفاتيح API' : 'Zero API Keys Needed'}</span>
            </div>
            <p className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'بيانات الاعتماد مشفرة ومعزولة في خادم المنصة.'
                : 'Credentials stay encrypted on the OrderPilot backend.'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#FF7A36]" />
              <span>{language === 'ar' ? 'تبديل مجاني تلقائي' : 'Automatic Free Fallback'}</span>
            </div>
            <p className="text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'تبديل تلقائي بين المزودين المجانيين بدون ترقية مدفوعة أبداً.'
                : 'Switches across free providers automatically with zero paid billing.'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
            <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
              {language === 'ar' ? 'الحصة اليومية لمتجرك' : 'Store Daily Allowance'}
            </div>
            <div dir="ltr" className="font-mono-num text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {aiStatus ? `${aiStatus.businessDailyUsed} / ${aiStatus.businessDailyLimit}` : '—'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            size="md"
            variant="primary"
            icon={<Sparkles className="w-4 h-4" />}
            onClick={() => onNavigate('ai_employee')}
          >
            {labels.activateNowBtn}
          </Button>
          <Button
            size="md"
            variant="outline"
            loading={checkingAi}
            onClick={refreshAiStatus}
          >
            {labels.recheckBtn}
          </Button>
        </div>
      </Card>

      {/* Section 2: Guided Channel Connection Assistant */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#ECFDF3] dark:bg-[#16A36A]/15 text-[#16A36A] flex items-center justify-center shrink-0">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
              {labels.channelSectionTitle}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
              {labels.channelSectionDesc}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {workspace.integrations.map((intg) => {
            const isMessenger = intg.channel === 'messenger';
            const isComingSoon = !isMessenger;
            const guide = channelGuides[intg.channel];
            return (
              <div
                key={intg.channel}
                className={`p-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] flex flex-col justify-between space-y-3 ${
                  isComingSoon ? 'opacity-85' : ''
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-bold">{t.channels[intg.channel]}</div>
                    <StatusLabel
                      label={
                        isComingSoon
                          ? language === 'ar'
                            ? 'قريباً'
                            : language === 'fr'
                            ? 'Bientôt'
                            : 'Coming Soon'
                          : intg.status === 'connected'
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
                          : intg.status === 'connected'
                          ? 'success'
                          : intg.status === 'demo'
                          ? 'warning'
                          : intg.status === 'error'
                          ? 'danger'
                          : 'neutral'
                      }
                    />
                  </div>
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                    <strong className="text-[#172033] dark:text-[#F8FAFC]">{labels.whatItDoes}</strong>{' '}
                    {guide.does[language]}
                  </div>
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                    {isComingSoon ? (
                      language === 'ar'
                        ? 'هذه القناة قيد التجهيز — الإصدار الأول يدعم Facebook Messenger مباشرة.'
                        : 'Coming soon — V1 supports Facebook Messenger live first.'
                    ) : (
                      <>
                        <strong className="text-[#172033] dark:text-[#F8FAFC]">{labels.whatYouNeed}</strong>{' '}
                        {guide.needs[language]}
                      </>
                    )}
                  </div>
                  {!isComingSoon && intg.lastError && (
                    <div className="text-[11px] text-[#E5484D]">{intg.lastError}</div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                  {isMessenger ? (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        icon={<Link2 className="w-3.5 h-3.5" />}
                        onClick={() => {
                          setSelectedChannel(intg.channel);
                          setPageOrPhoneId(intg.pageOrPhoneId || '');
                          setAccessToken('');
                        }}
                      >
                        {labels.connectBtn}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={channelBusy === intg.channel}
                        onClick={() => handleTestChannel(intg)}
                      >
                        {labels.testBtn}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" disabled icon={<Link2 className="w-3.5 h-3.5" />}>
                      {language === 'ar' ? 'قريباً · Coming Soon' : 'Coming Soon'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Guided Channel Modal */}
      <Modal
        open={Boolean(selectedChannel)}
        onClose={() => setSelectedChannel(null)}
        title={selectedChannel ? `${labels.connectBtn} — ${t.channels[selectedChannel]}` : ''}
      >
        {selectedChannel && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1.5">
              <div className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'خطوات سريعة:' : 'Quick Steps:'}
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[#667085] dark:text-[#A8B3C7]">
                {channelGuides[selectedChannel].steps[language].map((st, idx) => (
                  <li key={idx}>{st}</li>
                ))}
              </ol>
            </div>
            <InputField
              label={selectedChannel === 'whatsapp' ? 'WhatsApp Phone Number ID' : 'Meta Page / IG Account ID'}
              value={pageOrPhoneId}
              onChange={(e) => setPageOrPhoneId(e.target.value)}
            />
            <InputField
              label="Meta Access Token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSelectedChannel(null)}>
                {t.common.cancel}
              </Button>
              <Button
                variant="primary"
                disabled={!pageOrPhoneId.trim() || !accessToken.trim()}
                onClick={() => setConfirmChannelOpen(true)}
              >
                {language === 'ar' ? 'التحقق والربط' : 'Verify & Connect'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Safety Confirmation Modal for External Channel Connection */}
      <Modal
        open={confirmChannelOpen}
        onClose={() => setConfirmChannelOpen(false)}
        title={language === 'ar' ? 'تأكيد ربط القناة الخارجية' : 'Confirm External Channel Connection'}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'هل تريد المتابعة للتحقق من بيانات Meta API الرسمية وربط هذه القناة بمتجرك؟'
              : 'Proceed to verify official Meta API credentials and connect this channel to your store?'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmChannelOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" onClick={executeConnectChannel}>
              {language === 'ar' ? 'تأكيد واختبار الاتصال' : 'Confirm & Verify'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
