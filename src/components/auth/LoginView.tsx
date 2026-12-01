import React, { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Eye, EyeOff, Lock, Phone, ShieldCheck, Users } from 'lucide-react';
import { apiFetch, setInMemoryToken } from '../../lib/api-client.ts';
import { firebaseAuth, googleAuthProvider } from '../../lib/firebase.ts';
import { ROLE_LABELS, TRANSLATIONS } from '../../lib/i18n.ts';
import { DemoAccountHint, LanguageCode, UserProfileDTO } from '../../types/app.ts';
import { PWAInstallButton } from '../navigation/PWAInstallButton.tsx';

interface LoginViewProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  onAuthenticated: (user: UserProfileDTO) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  language,
  onLanguageChange,
  onAuthenticated,
}) => {
  const t = TRANSLATIONS[language];
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountHint[]>([]);
  const [demoPasswordHint, setDemoPasswordHint] = useState('');
  const [showDemoList, setShowDemoList] = useState(true);

  useEffect(() => {
    apiFetch<{ accounts: DemoAccountHint[]; demoPasswordHint: string }>('/api/auth/demo-directory')
      .then((data) => {
        setDemoAccounts(data.accounts || []);
        setDemoPasswordHint(data.demoPasswordHint || '');
      })
      .catch(() => {
        // Non-blocking if directory is unavailable
      });
  }, []);

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiFetch<{ token: string; user: UserProfileDTO }>('/api/auth/login', {
        method: 'POST',
        body: { phoneNumber, password },
      });
      if (!result?.token || !result?.user) {
        throw new Error('Sign-in response was incomplete. Please try again.');
      }
      setInMemoryToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(firebaseAuth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const result = await apiFetch<{ token: string; user: UserProfileDTO }>(
        '/api/auth/firebase-login',
        {
          method: 'POST',
          body: { idToken },
        }
      );
      if (!result?.token || !result?.user) {
        throw new Error('Sign-in response was incomplete. Please try again.');
      }
      setInMemoryToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectDemoAccount = (account: DemoAccountHint) => {
    setPhoneNumber(account.phoneNumber);
    setPassword(demoPasswordHint);
    onLanguageChange(account.preferredLanguage);
    setError(null);
  };

  return (
    <div className="min-h-[100dvh] bg-[#FAF6F7] text-slate-900">
      <header className="sticky top-0 z-20 npp-brand-gradient border-b border-rose-950/30 text-white shadow-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2.5 min-w-0 sm:gap-3">
            <img
              src="/npp-logo.png"
              alt="NPP Sri Lanka"
              className="h-8 w-8 rounded-lg object-cover ring-1 ring-white/25 shadow-xs shrink-0 sm:h-9 sm:w-9"
            />
            <div className="min-w-0">
              <span className="block font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
                {t.appName}
              </span>
              <span className="hidden text-[11px] font-medium text-rose-300 sm:block truncate">
                NPP Sri Lanka
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div
              role="group"
              aria-label="Language"
              className="flex items-center rounded-lg bg-rose-950/35 p-0.5 ring-1 ring-white/15 sm:p-1"
            >
              {(['en', 'ta', 'si'] as LanguageCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onLanguageChange(code)}
                  className={`min-h-[34px] rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:min-h-[36px] sm:px-2.5 ${
                    language === code
                      ? 'bg-white text-rose-900 shadow-xs'
                      : 'text-rose-100 hover:text-white'
                  }`}
                >
                  <span className="sm:hidden">
                    {code === 'en' ? 'EN' : code === 'ta' ? 'தமிழ்' : 'සිං'}
                  </span>
                  <span className="hidden sm:inline">
                    {code === 'en' ? 'English' : code === 'ta' ? 'தமிழ்' : 'සිංහල'}
                  </span>
                </button>
              ))}
            </div>
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-3 py-5 sm:gap-8 sm:px-6 sm:py-8 lg:grid-cols-12 lg:py-12">
        {/* Left: Simple Phone Number + Password Sign-In */}
        <section className="lg:col-span-5">
          <div className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:p-8">
            <div className="mb-5 sm:mb-6">
              <div className="flex items-start gap-3.5">
                <img
                  src="/npp-logo.png"
                  alt="NPP Sri Lanka"
                  className="h-11 w-11 rounded-xl object-cover shadow-xs ring-1 ring-rose-200 shrink-0 sm:h-12 sm:w-12"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-rose-800">{t.appSubtitle}</p>
                  <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                    {t.signIn}
                  </h1>
                </div>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">{t.noPublicReg}</p>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleCredentialsSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="phone-input"
                  className="mb-1.5 block text-sm font-medium text-slate-800"
                >
                  {t.phoneLabel}
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="phone-input"
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder={t.phonePlaceholder}
                    className="min-h-[48px] w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-700/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password-input"
                  className="mb-1.5 block text-sm font-medium text-slate-800"
                >
                  {t.passwordLabel}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="password-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="min-h-[48px] w-full rounded-lg border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-700/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-lg bg-rose-800 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-900 disabled:opacity-60"
              >
                {submitting ? '...' : t.signIn}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs text-slate-500">{t.login.orDivider}</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4 text-slate-500" />
              {t.googleSignIn}
            </button>
          </div>
        </section>

        {/* Right: Clearly Labelled Development Demo Directory */}
        <section className="lg:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{t.demoAccountsTitle}</h2>
                <p className="mt-0.5 text-sm text-slate-600">{t.demoAccountsNote}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowDemoList((prev) => !prev)}
                className="min-h-[40px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {showDemoList ? t.login.hide : t.login.show}
              </button>
            </div>

            {showDemoList && (
              <div className="mt-4 divide-y divide-slate-100">
                {demoAccounts.map((acc) => (
                  <button
                    key={acc.phoneNumber}
                    type="button"
                    onClick={() => selectDemoAccount(acc)}
                    className="flex min-h-[56px] w-full flex-col gap-1 py-3 text-left transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between sm:px-2"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{acc.fullName}</div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        <span>{ROLE_LABELS[acc.roleCode][language]}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{acc.description}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-xs text-slate-600 tabular-nums">
                      <span>{acc.phoneNumber}</span>
                      <span className="font-sans font-medium text-rose-800">{t.login.useAccount}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-5 border-t border-slate-100 pt-4 text-xs leading-relaxed text-slate-500">
              <div className="flex items-center gap-2 font-medium text-slate-700">
                <Users className="h-4 w-4 text-slate-500" />
                <span>{t.login.governanceHeading}</span>
              </div>
              <p className="mt-1">{t.login.governanceBody}</p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
