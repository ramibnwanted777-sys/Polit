import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Globe, MailCheck, Moon, Play, RefreshCw, ShieldCheck, Sun } from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import { getTranslations } from '../shared/i18n';
import { getFirebaseRuntimeDiagnostics } from '../services/firebaseConfig';
import { OrderPilotLogo } from './Logo';
import { Button, Card, InputField } from './ui/Primitives';

interface AuthScreenProps {
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onGoogleSignIn: () => Promise<void>;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailRegister: (email: string, password: string, fullName: string) => Promise<void>;
  onPasswordReset: (email: string) => Promise<void>;
  unverifiedUserEmail?: string | null;
  onResendVerification?: () => Promise<void>;
  onCheckVerification?: () => Promise<void>;
  onCancelVerification?: () => Promise<void>;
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
  onEmailSignIn,
  onEmailRegister,
  onPasswordReset,
  unverifiedUserEmail,
  onResendVerification,
  onCheckVerification,
  onCancelVerification,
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
  const [localError, setLocalError] = useState<string | null>(null);

  const fbDiagnostics = getFirebaseRuntimeDiagnostics();

  const handleEmailForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setLocalError(null);

    if (!fbDiagnostics.configured) {
      setLocalError(
        language === 'ar'
          ? `إعدادات Firebase Web App غير مكتملة للبناء الحالي (${fbDiagnostics.projectId}). أضف المتغيرات العامة ${fbDiagnostics.missingFields.join(', ')} ثم أعد النشر، أو استخدم الوضع التجريبي.`
          : language === 'fr'
          ? `Configuration Firebase Web App incomplète pour ${fbDiagnostics.projectId} (${fbDiagnostics.missingFields.join(', ')} manquants).`
          : `Firebase Web App configuration is incomplete for ${fbDiagnostics.projectId} (missing: ${fbDiagnostics.missingFields.join(', ')}).`
      );
      return;
    }

    if (tab === 'forgot') {
      if (!email.trim()) return;
      try {
        await onPasswordReset(email.trim());
        setNotice(
          language === 'ar'
            ? `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${email.trim()}. تحقق من بريدك الإلكتروني (وصندوق الرسائل غير المرغوب فيها).`
            : language === 'fr'
            ? `Un lien de réinitialisation a été envoyé à ${email.trim()}.`
            : `Password reset link sent to ${email.trim()}. Please check your inbox.`
        );
      } catch {
        // Error surfaced via authError prop
      }
      return;
    }

    if (tab === 'register') {
      if (password.length < 6) {
        setLocalError(
          language === 'ar'
            ? 'كلمة المرور يجب أن تحتوي على 6 أحرف على الأقل.'
            : language === 'fr'
            ? 'Le mot de passe doit contenir au moins 6 caractères.'
            : 'Password must be at least 6 characters.'
        );
        return;
      }
      try {
        await onEmailRegister(email.trim(), password, fullName.trim());
      } catch {
        // Error surfaced via authError prop
      }
      return;
    }

    try {
      await onEmailSignIn(email.trim(), password);
    } catch {
      // Error surfaced via authError prop
    }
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
            OrderPilot AI · Messenger V1 Live · Instagram & WhatsApp Coming Soon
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
              onClick={() => void onGoogleSignIn()}
            >
              {t.auth.signInGoogle}
            </Button>
          </div>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">{t.auth.demoNote}</p>
        </div>

        <div className="lg:col-span-6">
          <Card padding="lg" className="max-w-md mx-auto w-full">
            {unverifiedUserEmail ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5 text-[#FF7A36] font-bold text-base">
                  <MailCheck className="w-5 h-5 shrink-0" />
                  <span>
                    {language === 'ar'
                      ? 'يرجى تأكيد بريدك الإلكتروني للمتابعة'
                      : language === 'fr'
                      ? 'Vérifiez votre e-mail pour continuer'
                      : 'Verify your email to continue'}
                  </span>
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
                  {language === 'ar'
                    ? `تم إنشاء/تسجيل الحساب (${unverifiedUserEmail}). لحماية متجرك وتطبيق قواعد أمان Firestore، يرجى فتح رابط التفعيل المرسل لبريدك الإلكتروني ثم الضغط على «تحقق من التفعيل».`
                    : language === 'fr'
                    ? `Un lien de vérification a été envoyé à ${unverifiedUserEmail}. Cliquez sur le lien puis appuyez sur « Vérifier » pour accéder à votre espace.`
                    : `A verification link was sent to ${unverifiedUserEmail}. Click the link in your inbox, then press "Check Verification" to unlock your cloud workspace.`}
                </p>
                <div className="space-y-2.5">
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full"
                    loading={authLoading}
                    icon={<CheckCircle2 className="w-4 h-4" />}
                    onClick={() => void onCheckVerification?.()}
                  >
                    {language === 'ar'
                      ? 'لقد أكّدت البريد — متابعة'
                      : language === 'fr'
                      ? 'J’ai vérifié — Continuer'
                      : 'I Verified — Continue'}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    loading={authLoading}
                    icon={<RefreshCw className="w-4 h-4" />}
                    onClick={async () => {
                      await onResendVerification?.();
                      setNotice(
                        language === 'ar'
                          ? 'تم إعادة إرسال رسالة التأكيد إلى بريدك الإلكتروني.'
                          : 'Verification email resent.'
                      );
                    }}
                  >
                    {language === 'ar'
                      ? 'إعادة إرسال رابط التفعيل'
                      : language === 'fr'
                      ? 'Renvoyer le lien'
                      : 'Resend verification email'}
                  </Button>
                  <Button
                    variant="ghost"
                    className="w-full"
                    onClick={() => void onCancelVerification?.()}
                  >
                    {language === 'ar'
                      ? 'تسجيل الخروج / تغيير الحساب'
                      : language === 'fr'
                      ? 'Se déconnecter / Changer de compte'
                      : 'Sign out / Switch account'}
                  </Button>
                </div>
                {notice && (
                  <div className="p-3 rounded-xl bg-[#ECFDF3] dark:bg-[#0D2618] text-xs text-[#16A36A] border border-[#16A36A]/30">
                    {notice}
                  </div>
                )}
                {authError && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 text-xs text-[#E5484D] border border-[#E5484D]/30">
                    {authError}
                  </div>
                )}
              </div>
            ) : (
              <>
                {!fbDiagnostics.configured && (
                  <div className="mb-4 p-3 rounded-xl bg-[#FFF7ED] dark:bg-[#F5A623]/15 border border-[#F5A623]/40 text-xs text-[#92400E] dark:text-[#FCD34D] space-y-1">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        {language === 'ar'
                          ? `Firebase (${fbDiagnostics.projectId}) ينتظر مفاتيح Web App`
                          : `Firebase (${fbDiagnostics.projectId}) Web App keys required`}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed">
                      {language === 'ar'
                        ? `أضف المتغيرات العامة (${fbDiagnostics.missingFields.join(' , ')}) لبيئة البناء لتفعيل التسجيل الحقيقي، أو ادخل فوراً عبر الوضع التجريبي.`
                        : `Set public build variables (${fbDiagnostics.missingFields.join(', ')}) for authDomain ${fbDiagnostics.authDomain}, or use Demo Mode right now.`}
                    </p>
                  </div>
                )}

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
                        setLocalError(null);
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
                    onClick={() => void onGoogleSignIn()}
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
                  <Button type="submit" variant="outline" className="w-full" loading={authLoading}>
                    {tab === 'login'
                      ? t.auth.submitSignIn
                      : tab === 'register'
                      ? t.auth.submitRegister
                      : t.auth.submitReset}
                  </Button>
                </form>

                {notice && (
                  <div className="mt-4 p-3 rounded-xl bg-[#ECFDF3] dark:bg-[#0D2618] text-xs text-[#16A36A] border border-[#16A36A]/30">
                    {notice}
                  </div>
                )}
                {(localError || authError) && (
                  <div className="mt-4 p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 text-xs text-[#E5484D] border border-[#E5484D]/30">
                    {localError || authError}
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
};
