import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  Flame,
  Globe,
  KeyRound,
  Moon,
  Play,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { Language, ThemeMode } from '../shared/types';
import { getTranslations } from '../shared/i18n';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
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
import { SupabaseSetupModal } from './SupabaseSetupModal';
import { FirebaseConfigModal } from './FirebaseConfigModal';

interface AuthScreenProps {
  language: Language;
  theme: ThemeMode;
  onChangeLanguage: (lang: Language) => void;
  onToggleTheme: () => void;
  onGoogleSignIn: () => Promise<void>;
  onSupabaseGoogleSignIn?: () => Promise<void>;
  onLaunchDemo: () => void;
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
  onLaunchDemo,
  onAuthSuccess,
  authError,
  authLoading,
  unauthorizedDomainInfo,
}) => {
  const t = getTranslations(language);
  const supabaseReady = isSupabaseConfigured();
  const firebaseDiag = getFirebaseRuntimeDiagnostics();
  const isAr = language === 'ar';

  // Explicit provider selection — NEVER silently switch between Firebase, Supabase, or Demo
  const [authProvider, setAuthProvider] = useState<'firebase' | 'supabase'>('firebase');
  const [tab, setTab] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [firebaseModalOpen, setFirebaseModalOpen] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const mapFirebaseAuthError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err || 'Authentication failed');
    if (raw.includes('FIREBASE_PROJECT_MISMATCH')) {
      return isAr
        ? `المشروع المضبوط حالياً هو "${firebaseDiag.activeProjectId}" بدلاً من "${EXPECTED_FIREBASE_PROJECT_ID}". يرجى تحديث إعدادات Web App لمشروع ${EXPECTED_FIREBASE_PROJECT_ID}.`
        : `Active Firebase config points to "${firebaseDiag.activeProjectId}" instead of "${EXPECTED_FIREBASE_PROJECT_ID}". Configure the real Web App keys for ${EXPECTED_FIREBASE_PROJECT_ID}.`;
    }
    if (raw.includes('FIREBASE_CONFIG_MISSING')) {
      return isAr
        ? `بيانات تطبيق الويب (apiKey / appId) لمشروع ${EXPECTED_FIREBASE_PROJECT_ID} غير مكتملة. اضغط «إعداد Firebase».`
        : `Firebase Web App keys (apiKey / appId) for ${EXPECTED_FIREBASE_PROJECT_ID} are missing. Click "Configure Firebase".`;
    }
    if (raw.includes('auth/unauthorized-domain')) {
      return isAr
        ? 'هذا النطاق غير مصرح به في إعدادات Firebase Auth للمشروع الحالي.'
        : 'This domain is not authorized in Firebase Auth settings for the current project.';
    }
    if (raw.includes('auth/email-already-in-use')) {
      return isAr
        ? 'هذا البريد الإلكتروني مسجل مسبقاً. يرجى تسجيل الدخول بدلاً من ذلك.'
        : 'This email address is already registered. Please sign in instead.';
    }
    if (
      raw.includes('auth/invalid-credential') ||
      raw.includes('auth/wrong-password') ||
      raw.includes('auth/user-not-found')
    ) {
      return isAr
        ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
        : 'Invalid email or password. Please verify your credentials.';
    }
    if (raw.includes('auth/weak-password')) {
      return isAr
        ? 'كلمة المرور ضعيفة جداً (يجب أن تكون 6 أحرف على الأقل).'
        : 'Password is too weak. Use at least 6 characters.';
    }
    if (raw.includes('auth/too-many-requests')) {
      return isAr
        ? 'تم تجاوز عدد المحاولات المسموح به مؤقتاً. انتظر قليلاً ثم أعد المحاولة.'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (raw.includes('auth/network-request-failed')) {
      return isAr
        ? 'تعذر الاتصال بخدمة Firebase Authentication. تحقق من اتصالك بالإنترنت.'
        : 'Network error connecting to Firebase Authentication.';
    }
    return raw;
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setErrorMessage(null);

    if (authProvider === 'supabase') {
      if (!supabaseReady) {
        setErrorMessage(
          isAr
            ? 'إعدادات Supabase غير مكتملة في ملف .env. اختر مزود Firebase أو أكمل إعدادات Supabase يدوياً.'
            : 'Supabase credentials are not configured in .env. Use Firebase Auth or configure Supabase manually.'
        );
        return;
      }

      setLoading(true);
      try {
        if (tab === 'forgot') {
          const res = await requestPasswordReset(email);
          if (res.error) setErrorMessage(res.error);
          else
            setNotice(
              isAr
                ? 'تم إرسال رابط إعادة تعيين كلمة المرور عبر Supabase إلى بريدك الإلكتروني.'
                : 'Password reset link has been sent to your email.'
            );
        } else if (tab === 'register') {
          if (password.length < 6) {
            setErrorMessage(
              isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' : 'Password must be at least 6 characters.'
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
            setErrorMessage(res.error);
          } else if (res.requiresEmailConfirmation) {
            setVerificationPending(true);
            setNotice(
              isAr
                ? 'تم إنشاء الحساب! يرجى تأكيد البريد الإلكتروني عبر الرابط المرسل قبل تسجيل الدخول.'
                : 'Account created! Please check your email inbox and click the verification link before logging in.'
            );
          } else {
            setNotice(isAr ? 'تم إنشاء الحساب وتسجيل الدخول بنجاح!' : 'Account registered and logged in!');
            if (onAuthSuccess) await onAuthSuccess();
          }
        } else {
          const res = await loginWithEmail({ email, password });
          if (res.error) {
            if (res.error.toLowerCase().includes('email not confirmed')) {
              setVerificationPending(true);
            }
            setErrorMessage(res.error);
          } else if (onAuthSuccess) {
            await onAuthSuccess();
          }
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    // Explicit Firebase Auth Path (no silent fallback to Supabase or Demo)
    setLoading(true);
    try {
      if (tab === 'forgot') {
        await requestFirebasePasswordReset(email);
        setNotice(
          isAr
            ? 'تم إرسال رابط إعادة تعيين كلمة المرور عبر Firebase Auth إلى بريدك الإلكتروني.'
            : 'Firebase password reset email sent. Check your inbox.'
        );
      } else if (tab === 'register') {
        if (password.length < 6) {
          setErrorMessage(
            isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' : 'Password must be at least 6 characters.'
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
            ? 'تم إنشاء الحساب في Firebase بنجاح وإرسال رسالة تأكيد البريد الإلكتروني.'
            : 'Firebase account created and email verification sent.'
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
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      if (authProvider === 'supabase') {
        if (!email) return;
        const res = await resendEmailConfirmation(email);
        if (res.error) setErrorMessage(res.error);
        else
          setNotice(
            isAr
              ? 'تمت إعادة إرسال رابط التأكيد إلى بريدك الإلكتروني.'
              : 'Verification link resent to your email.'
          );
      } else {
        await resendFirebaseVerificationEmail();
        setNotice(
          isAr
            ? 'تمت إعادة إرسال رابط تأكيد البريد عبر Firebase Auth.'
            : 'Firebase verification email resent.'
        );
      }
    } catch (err) {
      setErrorMessage(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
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
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FF7A36]/10 text-xs font-semibold text-[#FF7A36]">
            <span>OrderPilot AI</span>
            <span>•</span>
            <span>Firebase ({EXPECTED_FIREBASE_PROJECT_ID})</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold text-[#172033] dark:text-[#F8FAFC] leading-tight [text-wrap:balance]">
            {t.auth.title}
          </h1>
          <p className="text-base text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {t.auth.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <Card padding="sm">
              <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-[#FF7A36]" />
                <span>{isAr ? 'مصادقة Firebase صريحة' : 'Strict Firebase Auth'}</span>
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
                {isAr
                  ? `ربط مباشر وصريح بمشروع ${EXPECTED_FIREBASE_PROJECT_ID} مع التحقق من الرمز في الخادم الخلفي.`
                  : `Bound explicitly to ${EXPECTED_FIREBASE_PROJECT_ID} with backend token verification and zero silent fallbacks.`}
              </p>
            </Card>

            <Card padding="sm">
              <div className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#00C48C]" />
                <span>{isAr ? 'اعتماد يدوي للمتاجر' : 'Multi-Tenant Isolation'}</span>
              </div>
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
                {isAr
                  ? 'عزل كامل لبيانات المتاجر والرسائل مع دعم قواعد Firestore و Supabase RLS.'
                  : 'Strict per-store access control across Firestore rules, Meta OAuth, and Super Admin controls.'}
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
              icon={<KeyRound className="w-4 h-4 text-[#FF7A36]" />}
              onClick={() => setFirebaseModalOpen(true)}
            >
              {isAr ? `إعداد Firebase (${EXPECTED_FIREBASE_PROJECT_ID})` : 'Configure Firebase'}
            </Button>
            {supabaseReady && (
              <Button
                size="lg"
                variant="outline"
                className="w-full sm:w-auto"
                icon={<Database className="w-4 h-4 text-[#00C48C]" />}
                onClick={() => setSetupModalOpen(true)}
              >
                {isAr ? 'دليل إعداد Supabase' : 'Supabase Setup Guide'}
              </Button>
            )}
          </div>
        </div>

        <div className="lg:col-span-6">
          <Card padding="lg" className="max-w-md mx-auto w-full">
            {/* Firebase Project Status Diagnostic Banner */}
            {authProvider === 'firebase' && !firebaseDiag.isConfigured && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-[#E5484D]" />
                    <span>
                      {firebaseDiag.status === 'project_mismatch'
                        ? isAr
                          ? `تعارض مشروع Firebase: "${firebaseDiag.activeProjectId}"`
                          : `Firebase Project Mismatch: "${firebaseDiag.activeProjectId}"`
                        : isAr
                        ? `إعدادات Web App لمشروع ${EXPECTED_FIREBASE_PROJECT_ID} ناقصة`
                        : `Missing Web App keys for ${EXPECTED_FIREBASE_PROJECT_ID}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFirebaseModalOpen(true)}
                    className="px-2.5 py-1 bg-[#FF7A36] text-white rounded-lg text-[11px] font-bold shrink-0 cursor-pointer hover:opacity-90"
                  >
                    {isAr ? 'إعداد الآن' : 'Configure'}
                  </button>
                </div>
                <p className="text-[11px] opacity-90 leading-relaxed">
                  {isAr
                    ? `التطبيق مبرمج لاستخدام "${EXPECTED_FIREBASE_PROJECT_ID}" فقط. أدخل مفاتيح Web App الحقيقية الخاصة بك لتفعيل تسجيل الدخول.`
                    : `Auth calls are blocked from hitting "${firebaseDiag.activeProjectId || 'unknown'}" and require real Web App credentials for "${EXPECTED_FIREBASE_PROJECT_ID}".`}
                </p>
              </div>
            )}

            {/* Explicit Provider Toggle ONLY when Supabase is also configured */}
            {supabaseReady && (
              <div className="flex items-center justify-between gap-2 mb-4 p-1 rounded-xl bg-[#F1F5F9] dark:bg-[#0B1220] text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setAuthProvider('firebase');
                    setErrorMessage(null);
                    setNotice(null);
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    authProvider === 'firebase'
                      ? 'bg-white dark:bg-[#111C2E] text-[#172033] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#667085]'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 text-[#FF7A36]" />
                  <span>Firebase Auth</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthProvider('supabase');
                    setErrorMessage(null);
                    setNotice(null);
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    authProvider === 'supabase'
                      ? 'bg-white dark:bg-[#111C2E] text-[#172033] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#667085]'
                  }`}
                >
                  <Database className="w-3.5 h-3.5 text-[#00C48C]" />
                  <span>Supabase Auth</span>
                </button>
              </div>
            )}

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
                      ? 'bg-white dark:bg-[#111C2E] text-[#172033] dark:text-[#F8FAFC] shadow-xs'
                      : 'text-[#667085] dark:text-[#A8B3C7]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Google Quick Auth (Strictly bound to selected explicit provider) */}
            <div className="space-y-2 mb-4">
              <Button
                variant="secondary"
                size="md"
                className="w-full"
                loading={authLoading}
                onClick={
                  authProvider === 'supabase' && onSupabaseGoogleSignIn
                    ? onSupabaseGoogleSignIn
                    : onGoogleSignIn
                }
              >
                {authProvider === 'supabase'
                  ? isAr
                    ? 'المتابعة بحساب Google (Supabase)'
                    : 'Continue with Google (Supabase)'
                  : t.auth.signInGoogle}
              </Button>
            </div>

            <div className="relative my-4 text-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#E5E7EB] dark:border-[#263247]" />
              </div>
              <span className="relative px-3 bg-white dark:bg-[#111C2E] text-[11px] uppercase tracking-wider text-[#667085] dark:text-[#A8B3C7]">
                {isAr ? 'أو عبر البريد الإلكتروني' : 'Or with Email & Password'}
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
                  className="text-xs text-[#FF7A36] hover:underline font-semibold cursor-pointer"
                >
                  {isAr ? 'إعادة إرسال رابط التأكيد' : 'Resend verification email'}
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
              <div className="mt-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 space-y-2.5">
                <div>{errorMessage || authError}</div>
                {unauthorizedDomainInfo?.hostname && (
                  <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#0B1220]/70 border border-red-200 dark:border-red-900 space-y-2 text-[11px]">
                    <div className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                      {isAr
                        ? 'معلومات النطاق والمشروع:'
                        : 'Hostname & Firebase Project Info:'}
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#F1F5F9] dark:bg-[#1E293B] px-2.5 py-1.5 rounded-md font-mono text-[10px] text-[#172033] dark:text-[#F8FAFC]">
                      <span className="truncate" dir="ltr">
                        {unauthorizedDomainInfo.hostname}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(unauthorizedDomainInfo.hostname);
                          setCopiedDomain(true);
                          setTimeout(() => setCopiedDomain(false), 2000);
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-[#0B1220] text-[#FF7A36] font-sans font-semibold shrink-0 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedDomain ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <a
                        href={`https://console.firebase.google.com/project/${encodeURIComponent(
                          EXPECTED_FIREBASE_PROJECT_ID
                        )}/authentication/settings`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#FF7A36] hover:underline font-semibold"
                      >
                        <span>{isAr ? 'فتح إعدادات Firebase Auth' : 'Firebase Auth Settings'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <span className="opacity-40">•</span>
                      <button
                        type="button"
                        onClick={() => setFirebaseModalOpen(true)}
                        className="text-[#3485E4] hover:underline font-semibold cursor-pointer"
                      >
                        {isAr ? `ربط ${EXPECTED_FIREBASE_PROJECT_ID}` : `Configure ${EXPECTED_FIREBASE_PROJECT_ID}`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      </main>

      <FirebaseConfigModal
        isOpen={firebaseModalOpen}
        onClose={() => setFirebaseModalOpen(false)}
        language={language}
      />

      <SupabaseSetupModal
        isOpen={setupModalOpen}
        onClose={() => setSetupModalOpen(false)}
        language={language}
      />
    </div>
  );
};
