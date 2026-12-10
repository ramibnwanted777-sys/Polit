import React, { useState } from 'react';
import { Globe, Moon, Play, ShieldCheck, Sun } from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { OrderPilotLogo } from './Logo';
import { Button, Card, InputField } from './ui/Primitives';

interface AuthScreenProps {
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onGoogleSignIn: () => Promise<void>;
  onLaunchDemo: () => void;
  authError: string | null;
  authLoading: boolean;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onGoogleSignIn,
  onLaunchDemo,
  authError,
  authLoading,
}) => {
  const t = getTranslations(language);
  const [tab, setTab] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const handleEmailForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === 'forgot') {
      setNotice(
        language === 'ar'
          ? 'تتم استعادة الحساب والمصادقة مباشرة عبر حساب Google المرتبط بـ Firebase Auth. يمكنك استخدام زر المتابعة بحساب Google أو دخول الوضع التجريبي.'
          : language === 'fr'
          ? 'L’authentification est gérée via Google Sign-In (Firebase Auth). Utilisez le bouton Google ou lancez le Mode Démo.'
          : 'Account authentication is secured via Google Sign-In (Firebase Auth). Please use Continue with Google or launch Demo Mode.'
      );
      return;
    }
    setNotice(
      language === 'ar'
        ? 'تم تفعيل تسجيل الدخول الآمن عبر Google في Firebase Auth. اضغط على «المتابعة بحساب Google» لإنشاء متجرك السحابي أو جرّب الوضع التجريبي.'
        : language === 'fr'
        ? 'La connexion sécurisée est configurée via Google (Firebase Auth). Cliquez sur « Continuer avec Google » ou utilisez le Mode Démo.'
        : 'Secure cloud authentication uses Google Sign-In via Firebase Auth. Click "Continue with Google" to open your cloud workspace, or launch Demo Mode.'
    );
  };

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

      {/* Main Split Grid */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="text-xs font-semibold text-[#FF7A36] tracking-wide">
            OrderPilot AI · Instagram · WhatsApp · Messenger
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#172033] dark:text-[#F8FAFC] leading-tight [text-wrap:balance]">
            {t.auth.title}
          </h1>
          <p className="text-base text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {t.auth.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <Card padding="sm">
              <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'ذكاء اصطناعي مجاني أولاً'
                  : language === 'fr'
                  ? 'Moteur IA Gratuit en Priorité'
                  : 'Free-First AI Provider Engine'}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
                {language === 'ar'
                  ? 'يدعم OpenRouter المجاني و Gemini Free Tier و Groq و Ollama بدون ترقية مدفوعة تلقائياً.'
                  : language === 'fr'
                  ? 'OpenRouter gratuit, Gemini Free Tier, Groq et Ollama local sans passage payant silencieux.'
                  : 'OpenRouter :free, Gemini Free Tier, Groq, and local Ollama with zero silent paid fallback.'}
              </p>
            </Card>
            <Card padding="sm">
              <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar'
                  ? 'اعتماد بشري إلزامي للطلبات'
                  : language === 'fr'
                  ? 'Validation Humaine Obligatoire'
                  : 'Human Approval Control'}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
                {language === 'ar'
                  ? 'يستخرج الذكاء الاصطناعي مسودة الطلب ويبقى الاعتماد والإرسال للتوصيل بيد المالك فقط.'
                  : language === 'fr'
                  ? 'L’IA prépare les brouillons, mais seul le propriétaire approuve et expédie.'
                  : 'AI prepares order drafts from chat; only the store owner approves and submits delivery.'}
              </p>
            </Card>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button
              size="lg"
              variant="primary"
              className="w-full sm:w-auto"
              icon={<Play className="w-4 h-4" />}
              onClick={onLaunchDemo}
            >
              {t.auth.launchDemo}
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="w-full sm:w-auto"
              loading={authLoading}
              icon={<ShieldCheck className="w-4 h-4 text-[#16A36A]" />}
              onClick={onGoogleSignIn}
            >
              {t.auth.signInGoogle}
            </Button>
          </div>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">{t.auth.demoNote}</p>
        </div>

        <div className="lg:col-span-6">
          <Card padding="lg" className="max-w-md mx-auto w-full">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F1F5F9] dark:bg-[#0B1220] mb-5">
              {(
                [
                  { id: 'login', label: t.auth.emailTab },
                  { id: 'register', label: t.auth.registerTab },
                  { id: 'forgot', label: t.auth.forgotTab },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setNotice(null);
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-white dark:bg-[#111C2E] text-[#172033] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#667085] dark:text-[#A8B3C7]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="space-y-3 mb-5">
              <Button
                variant="secondary"
                size="lg"
                className="w-full"
                loading={authLoading}
                onClick={onGoogleSignIn}
              >
                {t.auth.signInGoogle}
              </Button>
              <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] text-center">
                {t.auth.googleNotice}
              </p>
            </div>

            <div className="relative my-4 border-t border-[#E5E7EB] dark:border-[#263247]" />

            <form onSubmit={handleEmailForm} className="space-y-3.5">
              {tab === 'register' && (
                <InputField
                  label={t.auth.nameLabel}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Rami Benali"
                  required
                />
              )}
              <InputField
                label={t.auth.emailLabel}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@store.dz"
                required
              />
              {tab !== 'forgot' && (
                <InputField
                  label={t.auth.passwordLabel}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              )}
              <Button type="submit" variant="outline" className="w-full">
                {tab === 'login'
                  ? t.auth.submitSignIn
                  : tab === 'register'
                  ? t.auth.submitRegister
                  : t.auth.submitReset}
              </Button>
            </form>

            {notice && (
              <div className="mt-4 p-3 rounded-xl bg-[#FFF0E8] dark:bg-[#FF7A36]/15 text-xs text-[#172033] dark:text-[#F8FAFC] border border-[#FF7A36]/30">
                {notice}
              </div>
            )}
            {authError && (
              <div className="mt-4 p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 text-xs text-[#E5484D] border border-[#E5484D]/30">
                {authError}
              </div>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
};
