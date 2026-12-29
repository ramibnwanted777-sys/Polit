import React, { useState } from 'react';
import {
  CheckCircle2,
  Globe,
  MessageSquareText,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import { getTranslations } from '../shared/i18n';
import {
  getFirebaseRuntimeDiagnostics,
  loginWithFirebaseEmail,
  registerWithFirebaseEmail,
  requestFirebasePasswordReset,
  resendFirebaseVerificationEmail,
} from '../services/firebaseClient';
import {
  isSupabaseConfigured,
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
  resendEmailConfirmation,
} from '../services/supabaseClient';
import { OrderPilotLogo } from './Logo';
import { Button, Card, InputField } from './ui/Primitives';

interface AuthScreenProps {
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onGoogleSignIn: () => Promise<void>;
  onSupabaseGoogleSignIn?: () => Promise<void>;
  onAuthSuccess?: () => Promise<void>;
  authError: string | null;
  authLoading: boolean;
  unauthorizedDomainInfo?: { hostname: string; projectId: string } | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  language,
  theme,
  onChangeLanguage,
  onToggleTheme,
  onGoogleSignIn,
  onSupabaseGoogleSignIn,
  onAuthSuccess,
  authError,
  authLoading,
}) => {
  const t = getTranslations(language);
  const supabaseReady = isSupabaseConfigured();
  const firebaseDiag = getFirebaseRuntimeDiagnostics();
  const isAr = language === 'ar';
  const isFr = language === 'fr';

  const activeProvider: 'firebase' | 'supabase' =
    firebaseDiag.isConfigured || !supabaseReady ? 'firebase' : 'supabase';

  const [tab, setTab] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [agreedToPrivacy, setAgreedToPrivacy] = useState(false);

  const mapAuthErrorMessage = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err || 'Authentication failed');
    if (
      raw.includes('FIREBASE_PROJECT_MISMATCH') ||
      raw.includes('FIREBASE_CONFIG_MISSING') ||
      raw.includes('auth/unauthorized-domain')
    ) {
      return isAr
        ? 'خدمة تسجيل الدخول غير متاحة حالياً. يرجى المحاولة لاحقاً أو التواصل مع الدعم.'
        : isFr
        ? 'Le service de connexion est temporairement indisponible. Veuillez réessayer plus tard ou contacter le support.'
        : 'Sign-in service is temporarily unavailable. Please try again shortly or contact support.';
    }
    if (raw.includes('auth/email-already-in-use')) {
      return isAr
        ? 'هذا البريد الإلكتروني مسجل مسبقاً. يرجى تسجيل الدخول بدلاً من ذلك.'
        : isFr
        ? 'Cette adresse e-mail est déjà utilisée. Veuillez vous connecter.'
        : 'This email address is already registered. Please sign in instead.';
    }
    if (
      raw.includes('auth/invalid-credential') ||
      raw.includes('auth/wrong-password') ||
      raw.includes('auth/user-not-found') ||
      raw.toLowerCase().includes('invalid login credentials')
    ) {
      return isAr
        ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
        : isFr
        ? 'E-mail ou mot de passe incorrect.'
        : 'Invalid email or password. Please check your credentials.';
    }
    if (raw.includes('auth/weak-password')) {
      return isAr
        ? 'كلمة المرور ضعيفة جداً (يجب أن تكون 6 أحرف على الأقل).'
        : isFr
        ? 'Le mot de passe doit contenir au moins 6 caractères.'
        : 'Password is too weak. Use at least 6 characters.';
    }
    if (raw.includes('auth/too-many-requests')) {
      return isAr
        ? 'تم تجاوز عدد المحاولات المسموح به مؤقتاً. انتظر قليلاً ثم أعد المحاولة.'
        : isFr
        ? 'Trop de tentatives. Veuillez patienter un instant avant de réessayer.'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (raw.includes('auth/network-request-failed')) {
      return isAr
        ? 'تعذر الاتصال بخدمة تسجيل الدخول. تحقق من اتصالك بالإنترنت.'
        : isFr
        ? 'Erreur réseau lors de la connexion. Vérifiez votre accès internet.'
        : 'Network error connecting to sign-in service. Please check your internet connection.';
    }
    return isAr
      ? 'تعذر إتمام العملية. يرجى التحقق من البيانات والمحاولة مرة أخرى.'
      : isFr
      ? 'Impossible de finaliser la connexion. Veuillez vérifier vos informations.'
      : 'Unable to complete sign-in. Please verify your details and try again.';
  };

  const privacyAgreementMessage = isAr
    ? 'يرجى الموافقة على سياسة الخصوصية أولاً للمتابعة.'
    : isFr
    ? 'Veuillez accepter la politique de confidentialité pour continuer.'
    : 'Please agree to the Privacy Policy to continue.';

  const handleGoogleAuth = () => {
    setNotice(null);
    setErrorMessage(null);
    if (!agreedToPrivacy) {
      setErrorMessage(privacyAgreementMessage);
      return;
    }
    if (activeProvider === 'supabase' && onSupabaseGoogleSignIn) {
      void onSupabaseGoogleSignIn();
    } else {
      void onGoogleSignIn();
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setErrorMessage(null);

    if (tab !== 'forgot' && !agreedToPrivacy) {
      setErrorMessage(privacyAgreementMessage);
      return;
    }

    if (activeProvider === 'supabase') {
      if (!supabaseReady) {
        setErrorMessage(
          isAr
            ? 'خدمة تسجيل الدخول غير متاحة حالياً. يرجى المحاولة لاحقاً.'
            : 'Sign-in service is temporarily unavailable.'
        );
        return;
      }

      setLoading(true);
      try {
        if (tab === 'forgot') {
          const res = await requestPasswordReset(email);
          if (res.error) setErrorMessage(mapAuthErrorMessage(res.error));
          else
            setNotice(
              isAr
                ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.'
                : isFr
                ? 'Un lien de réinitialisation a été envoyé à votre adresse e-mail.'
                : 'A password reset link has been sent to your email.'
            );
        } else if (tab === 'register') {
          if (password.length < 6) {
            setErrorMessage(
              isAr
                ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.'
                : isFr
                ? 'Le mot de passe doit contenir au moins 6 caractères.'
                : 'Password must be at least 6 characters.'
            );
            return;
          }
          const res = await registerWithEmail({
            email,
            password,
            fullName,
            preferredLanguage: language,
          });
          if (res.error) {
            setErrorMessage(mapAuthErrorMessage(res.error));
          } else if (res.requiresEmailConfirmation) {
            setVerificationPending(true);
            setNotice(
              isAr
                ? 'تم إنشاء الحساب بنجاح! يرجى تأكيد بريدك الإلكتروني عبر الرابط المرسل قبل تسجيل الدخول.'
                : isFr
                ? 'Compte créé ! Veuillez confirmer votre e-mail via le lien envoyé avant de vous connecter.'
                : 'Account created! Please check your inbox and confirm your email before signing in.'
            );
          } else {
            setNotice(
              isAr
                ? 'تم إنشاء الحساب وتسجيل الدخول بنجاح!'
                : isFr
                ? 'Compte créé et connecté avec succès !'
                : 'Account registered and signed in!'
            );
            if (onAuthSuccess) await onAuthSuccess();
          }
        } else {
          const res = await loginWithEmail({ email, password });
          if (res.error) {
            if (res.error.toLowerCase().includes('email not confirmed')) {
              setVerificationPending(true);
              setErrorMessage(
                isAr
                  ? 'يرجى تأكيد بريدك الإلكتروني أولاً عبر الرابط المرسل إلى صندوق الوارد.'
                  : isFr
                  ? 'Veuillez confirmer votre adresse e-mail avant de vous connecter.'
                  : 'Please confirm your email address using the link sent to your inbox.'
              );
            } else {
              setErrorMessage(mapAuthErrorMessage(res.error));
            }
          } else if (onAuthSuccess) {
            await onAuthSuccess();
          }
        }
      } catch (err) {
        setErrorMessage(mapAuthErrorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      if (tab === 'forgot') {
        await requestFirebasePasswordReset(email);
        setNotice(
          isAr
            ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.'
            : isFr
            ? 'Un e-mail de réinitialisation du mot de passe vient d’être envoyé.'
            : 'Password reset email sent. Please check your inbox.'
        );
      } else if (tab === 'register') {
        if (password.length < 6) {
          setErrorMessage(
            isAr
              ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.'
              : isFr
              ? 'Le mot de passe doit contenir au moins 6 caractères.'
              : 'Password must be at least 6 characters.'
          );
          return;
        }
        const { verificationEmailSent } = await registerWithFirebaseEmail({
          email,
          password,
          fullName,
        });
        if (verificationEmailSent) {
          setVerificationPending(true);
        }
        setNotice(
          isAr
            ? 'تم إنشاء حساب متجرك بنجاح وإرسال رسالة تأكيد البريد الإلكتروني.'
            : isFr
            ? 'Votre compte boutique a été créé et un e-mail de vérification vous a été envoyé.'
            : 'Your store account has been created and a verification email has been sent.'
        );
        if (onAuthSuccess) {
          await onAuthSuccess();
        }
      } else {
        await loginWithFirebaseEmail({ email, password });
        if (onAuthSuccess) {
          await onAuthSuccess();
        }
      }
    } catch (err) {
      setErrorMessage(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      if (activeProvider === 'supabase') {
        if (!email) return;
        const res = await resendEmailConfirmation(email);
        if (res.error) setErrorMessage(mapAuthErrorMessage(res.error));
        else
          setNotice(
            isAr
              ? 'تمت إعادة إرسال رابط التأكيد إلى بريدك الإلكتروني.'
              : isFr
              ? 'Le lien de confirmation a été renvoyé à votre adresse e-mail.'
              : 'Verification link resent to your email.'
          );
      } else {
        await resendFirebaseVerificationEmail();
        setNotice(
          isAr
            ? 'تمت إعادة إرسال رسالة تأكيد البريد الإلكتروني.'
            : isFr
            ? 'E-mail de vérification renvoyé.'
            : 'Verification email resent.'
        );
      }
    } catch (err) {
      setErrorMessage(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const featureOneTitle = isAr
    ? 'ردود تلقائية ذكية على مسنجر'
    : isFr
    ? 'Réponses IA instantanées sur Messenger'
    : 'Instant Messenger Auto-Replies';
  const featureOneDesc = isAr
    ? 'يرد المساعد الذكي على أسئلة الأسعار، المخزون، والتوصيل باللهجة الجزائرية والعربية والفرنسية على مدار الساعة.'
    : isFr
    ? 'Répondez automatiquement 24h/24 aux questions prix, stock et livraison en arabe, darija et français.'
    : 'Answer customer pricing, stock, and delivery questions 24/7 across Arabic, Darija, French, and English.';

  const featureTwoTitle = isAr
    ? 'تأكيد الطلبات وحماية متجرك'
    : isFr
    ? 'Commandes vérifiées et contrôle total'
    : 'Verified Orders & Store Control';
  const featureTwoDesc = isAr
    ? 'تجميع بيانات الطلبية تلقائياً مع مراجعتك وموافقتك قبل الشحن وحفظ كامل لبيانات متجرك.'
    : isFr
    ? 'Collecte automatique des détails de commande avec votre validation humaine avant expédition.'
    : 'Capture customer order details automatically with merchant review before dispatch and secure store isolation.';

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
                    ? 'bg-white dark:bg-[#0B1220] text-[#121A2D] dark:text-white shadow-xs'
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
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-[#E5E7EB] dark:border-[#263247] flex items-center justify-center text-[#121A2D] dark:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Split Grid */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#214FD8]/10 text-xs font-semibold text-[#214FD8]">
            <span>OrderPilot AI</span>
            <span>•</span>
            <span>{isAr ? 'مساعد التجارة الإلكترونية' : isFr ? 'Assistant E-commerce IA' : 'AI Commerce Workspace'}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold text-[#121A2D] dark:text-[#F8FAFC] leading-tight [text-wrap:balance]">
            {t.auth.title}
          </h1>
          <p className="text-base text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {t.auth.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <Card padding="sm">
              <div className="text-sm font-semibold text-[#121A2D] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <MessageSquareText className="w-4 h-4 text-[#214FD8] shrink-0" />
                <span>{featureOneTitle}</span>
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1.5 leading-relaxed">
                {featureOneDesc}
              </p>
            </Card>

            <Card padding="sm">
              <div className="text-sm font-semibold text-[#121A2D] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#00C48C] shrink-0" />
                <span>{featureTwoTitle}</span>
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1.5 leading-relaxed">
                {featureTwoDesc}
              </p>
            </Card>
          </div>
        </div>

        <div className="lg:col-span-6">
          <Card padding="lg" className="max-w-md mx-auto w-full">
            {/* Auth Tab Switcher */}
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
                    setErrorMessage(null);
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-white dark:bg-[#111C2E] text-[#121A2D] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#667085] dark:text-[#A8B3C7]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Privacy Policy Agreement */}
            <div className="mb-4 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] p-3 flex items-start gap-2.5">
              <input
                id="auth-privacy-agree"
                type="checkbox"
                checked={agreedToPrivacy}
                onChange={(e) => setAgreedToPrivacy(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#214FD8] focus:ring-[#214FD8] cursor-pointer"
              />
              <label htmlFor="auth-privacy-agree" className="text-xs text-[#344054] dark:text-[#CBD5E1] leading-relaxed cursor-pointer">
                {isAr ? 'أوافق على ' : isFr ? 'J’accepte ' : 'I agree to the '}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-[#214FD8] font-semibold underline"
                >
                  {isAr ? 'سياسة الخصوصية' : isFr ? 'la politique de confidentialité' : 'Privacy Policy'}
                </a>
                {isAr ? ' و' : isFr ? ' et les ' : ' and the '}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-[#214FD8] font-semibold underline"
                >
                  {isAr ? 'شروط الاستخدام' : isFr ? 'conditions d’utilisation' : 'Terms of Use'}
                </a>
                {isAr ? ' قبل إنشاء الحساب أو تسجيل الدخول.' : isFr ? ' avant de créer un compte ou de vous connecter.' : ' before creating an account or signing in.'}
              </label>
            </div>

            {/* Google Quick Auth */}
            <div className="space-y-2 mb-4">
              <Button
                variant="secondary"
                size="md"
                className="w-full"
                loading={authLoading}
                onClick={handleGoogleAuth}
              >
                {t.auth.signInGoogle}
              </Button>
              <p className="text-[11px] text-center text-[#667085] dark:text-[#A8B3C7]">
                {t.auth.googleNotice}
              </p>
            </div>

            <div className="relative my-4 text-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#E5E7EB] dark:border-[#263247]" />
              </div>
              <span className="relative px-3 bg-white dark:bg-[#111C2E] text-[11px] uppercase tracking-wider text-[#667085] dark:text-[#A8B3C7]">
                {isAr
                  ? 'أو عبر البريد الإلكتروني'
                  : isFr
                  ? 'Ou avec votre e-mail'
                  : 'Or with Email & Password'}
              </span>
            </div>

            {/* Email / Password Form */}
            <form onSubmit={handleFormSubmit} className="space-y-3.5">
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

              <Button type="submit" variant="primary" className="w-full" loading={loading}>
                {tab === 'login'
                  ? t.auth.submitSignIn
                  : tab === 'register'
                  ? t.auth.submitRegister
                  : t.auth.submitReset}
              </Button>
            </form>

            {verificationPending && (
              <div className="mt-3 text-center">
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={loading}
                  className="text-xs text-[#214FD8] hover:underline font-semibold cursor-pointer"
                >
                  {isAr
                    ? 'إعادة إرسال رابط التأكيد'
                    : isFr
                    ? 'Renvoyer l’e-mail de confirmation'
                    : 'Resend verification email'}
                </button>
              </div>
            )}

            {/* Success and Error Banners */}
            {notice && (
              <div className="mt-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            {(errorMessage || authError) && (
              <div className="mt-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                {errorMessage || authError}
              </div>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
};
