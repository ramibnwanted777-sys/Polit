import React from 'react';
import {
  CheckCircle2,
  CreditCard,
  Globe,
  MessageSquare,
  Moon,
  ShieldCheck,
  ShoppingBag,
  Sun,
} from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { OrderPilotLogo } from './Logo';
import { Button, Card } from './ui/Primitives';

interface AuthScreenProps {
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onGoogleSignIn: () => Promise<void>;
  authError: string | null;
  authLoading: boolean;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onGoogleSignIn,
  authError,
  authLoading,
}) => {
  const t = getTranslations(language);

  const features = [
    {
      icon: <MessageSquare className="w-4 h-4 text-[#FF7A36]" />,
      title:
        language === 'ar'
          ? 'ربط مباشر لقنوات متجرك'
          : language === 'fr'
          ? 'Connexion directe des canaux Meta'
          : 'Direct Store Channel Integration',
      desc:
        language === 'ar'
          ? 'أعدّ مفاتيح Meta و Facebook و Webhooks لكل متجر واستقبل رسائل العملاء لحظياً في صندوق موحد.'
          : language === 'fr'
          ? 'Configurez vos identifiants Meta et webhooks par boutique et centralisez vos conversations en direct.'
          : 'Configure per-store Meta credentials and webhooks to receive and reply to Messenger, WhatsApp, and Instagram chats live.',
    },
    {
      icon: <ShoppingBag className="w-4 h-4 text-[#16A36A]" />,
      title:
        language === 'ar'
          ? 'اعتماد بشري كامل للطلبات'
          : language === 'fr'
          ? 'Validation humaine des commandes'
          : 'Owner-Controlled Order Approval',
      desc:
        language === 'ar'
          ? 'يستخرج المساعد الذكي مسودات الطلبات بدقة من الكتالوج وتبقى الموافقة والشحن بيد مالك المتجر فقط.'
          : language === 'fr'
          ? 'L’IA prépare les brouillons d’après le catalogue réel ; seule la validation du propriétaire confirme l’expédition.'
          : 'AI drafts orders grounded in real catalog stock while store owners retain final approval control.',
    },
    {
      icon: <CreditCard className="w-4 h-4 text-[#3485E4]" />,
      title:
        language === 'ar'
          ? 'اشتراكات مرنة وتفعيل مُدار'
          : language === 'fr'
          ? 'Abonnements flexibles & validation rapide'
          : 'Structured SaaS Plans & Billing',
      desc:
        language === 'ar'
          ? 'اختر الباقة المناسبة لحجم متجرك وأرسل وصل التحويل لتفعيل اشتراكك وحدود الاستخدام فوراً.'
          : language === 'fr'
          ? 'Choisissez la formule adaptée à votre boutique et activez votre abonnement simplement.'
          : 'Select plans tailored to your store volume with clear monthly quotas and instant activation workflow.',
    },
  ];

  const signInHeading =
    language === 'ar'
      ? 'تسجيل الدخول إلى مساحة متجرك'
      : language === 'fr'
      ? 'Accédez à votre espace boutique'
      : 'Sign in to your store workspace';

  const signInSubheading =
    language === 'ar'
      ? 'استخدم حساب Google الخاص بك لإنشاء متجر جديد أو متابعة إدارة متاجرك الحالية بأمان.'
      : language === 'fr'
      ? 'Connectez-vous avec votre compte Google pour accéder à vos boutiques et conversations.'
      : 'Use your verified Google account to manage your store inbox, channels, products, and subscriptions.';

  const trustPoints =
    language === 'ar'
      ? [
          'عزل كامل لبيانات كل متجر وتشفير AES-256-GCM لمفاتيح Meta',
          'فحص مباشر لحالة Webhook والرد التلقائي من لوحة القنوات',
          'إدارة مركزية للباقات والحصص من لوحة الإدارة الرئيسية',
        ]
      : language === 'fr'
      ? [
          'Données isolées par boutique et chiffrement AES-256-GCM',
          'Diagnostic en direct des webhooks et réponses IA',
          'Gestion centralisée des offres et quotas SaaS',
        ]
      : [
          'Tenant-isolated store workspaces with AES-256-GCM credential vault',
          'Live per-store webhook and AI auto-reply health diagnostics',
          'Centralized plan pricing, billing proofs, and quota enforcement',
        ];

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#0B1220] flex flex-col">
      {/* Top Bar */}
      <header className="h-[64px] sm:h-[68px] px-3 sm:px-6 border-b border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] flex items-center justify-between gap-2 sm:gap-4">
        <OrderPilotLogo variant="sidebar" tone={theme === 'dark' ? 'dark' : 'light'} />
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center gap-0.5 sm:gap-1 bg-[#F1F5F9] dark:bg-[#1E293B] p-0.5 sm:p-1 rounded-xl">
            <Globe className="w-4 h-4 text-[#667085] dark:text-[#A8B3C7] mx-1.5 hidden sm:block" />
            {(['ar', 'fr', 'en'] as Language[]).map((lng) => (
              <button
                key={lng}
                type="button"
                onClick={() => onChangeLanguage(lng)}
                className={`px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  language === lng
                    ? 'bg-white dark:bg-[#0B1220] text-[#172033] dark:text-white shadow-xs'
                    : 'text-[#667085] dark:text-[#A8B3C7]'
                }`}
              >
                {lng.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={t.topbar.theme}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#172033] dark:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Split Layout */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="text-xs font-bold text-[#FF7A36] tracking-wide">
            OrderPilot AI · Messenger · WhatsApp · Instagram
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#172033] dark:text-[#F8FAFC] leading-tight [text-wrap:balance]">
            {t.auth.title}
          </h1>
          <p className="text-sm sm:text-base text-[#667085] dark:text-[#A8B3C7] leading-relaxed max-w-2xl">
            {t.auth.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
            {features.map((feat) => (
              <Card key={feat.title} padding="md" className="space-y-2">
                <div className="w-8 h-8 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center">
                  {feat.icon}
                </div>
                <div className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {feat.title}
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                  {feat.desc}
                </p>
              </Card>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5">
          <Card padding="lg" className="max-w-md mx-auto w-full space-y-6">
            <div className="space-y-2 text-center">
              <div className="flex justify-center pb-1">
                <OrderPilotLogo variant="full" tone={theme === 'dark' ? 'dark' : 'light'} />
              </div>
              <h2 className="text-lg font-bold text-[#172033] dark:text-[#F8FAFC]">
                {signInHeading}
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                {signInSubheading}
              </p>
            </div>

            <div className="space-y-3">
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                loading={authLoading}
                icon={<ShieldCheck className="w-4 h-4" />}
                onClick={onGoogleSignIn}
              >
                {t.auth.signInGoogle}
              </Button>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] text-center">
                {t.auth.googleNotice}
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 text-xs text-[#E5484D] border border-[#E5484D]/30"
              >
                {authError}
              </div>
            )}

            <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#263247] space-y-2.5">
              {trustPoints.map((pt) => (
                <div
                  key={pt}
                  className="flex items-start gap-2 text-xs text-[#667085] dark:text-[#A8B3C7]"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0 mt-0.5" />
                  <span>{pt}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
};
