import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { isValidPin } from '../constants/kenpoly';
import type { User } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { BrandMark } from './BrandMark';
import { SiteFooter, type LegalPageType } from './SiteFooter';

interface SignInPageProps {
  notice?: string;
  onSuccess: (token: string, user: User) => void;
  onGoToSignUp: () => void;
  onOpenLegalPage?: (page: LegalPageType) => void;
}

export function SignInPage({
  notice,
  onSuccess,
  onGoToSignUp,
  onOpenLegalPage,
}: SignInPageProps) {
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [localNotice, setLocalNotice] = useState(notice || '');
  const [submitting, setSubmitting] = useState(false);

  // Forgot PIN? Reset state (Nickname + PIN only, no email)
  const [resetMode, setResetMode] = useState(false);
  const [resetNickname, setResetNickname] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmNewPin, setShowConfirmNewPin] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    setLocalNotice(notice || '');
  }, [notice]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLocalNotice('');

    const trimmedNick = nickname.trim();
    if (!trimmedNick) {
      setError('Account no exist, please Create Account first');
      return;
    }

    if (!isValidPin(pin)) {
      setError('PIN must be at least 6 digits.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetchWithTimeout(
        '/api/auth/signin',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: trimmedNick, pin }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.user) {
        setError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not sign in. Please check your Nickname and PIN.',
        );
        return;
      }

      onSuccess(data.token as string, data.user as User);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetPinSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const trimmedNick = resetNickname.trim();
    if (!trimmedNick) {
      setError('Account no exist, please Create Account first');
      return;
    }
    if (!isValidPin(newPin)) {
      setError('New PIN must be at least 6 digits.');
      return;
    }
    if (newPin !== confirmNewPin) {
      setError('New PINs do not match.');
      return;
    }

    setResetBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/auth/reset-pin',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: trimmedNick, newPin }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not reset PIN.');
        return;
      }

      setNickname(typeof data.nickname === 'string' ? data.nickname : trimmedNick);
      setPin('');
      setNewPin('');
      setConfirmNewPin('');
      setResetMode(false);
      setLocalNotice('PIN updated. Sign in with your Nickname and PIN.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md mx-auto bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-sm p-6 sm:p-8">
        <div className="text-center mb-7">
          <div className="flex justify-center mb-3">
            <BrandMark />
          </div>
          <p className="text-sm text-[#5B4B75] dark:text-[#B8AECB] mt-1">
            {resetMode ? 'Reset Your PIN' : 'Welcome Back'}
          </p>
        </div>

        {localNotice && !error && !resetMode && (
          <div
            role="status"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {localNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {error}
          </div>
        )}

        {resetMode ? (
          <form onSubmit={handleResetPinSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="reset-nickname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Nickname
              </label>
              <input
                id="reset-nickname"
                type="text"
                required
                autoComplete="username"
                placeholder="Enter your nickname"
                value={resetNickname}
                onChange={(e) => {
                  setResetNickname(e.target.value);
                  setError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
              />
            </div>

            <div>
              <label htmlFor="reset-new-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                New PIN (min 6 digits)
              </label>
              <div className="relative">
                <input
                  id="reset-new-pin"
                  type={showNewPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="new-password"
                  placeholder="Min 6 digits"
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-base text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPin((prev) => !prev)}
                  aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {showNewPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="reset-confirm-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Confirm New PIN
              </label>
              <div className="relative">
                <input
                  id="reset-confirm-pin"
                  type={showConfirmNewPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter new PIN"
                  value={confirmNewPin}
                  onChange={(e) => {
                    setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-base text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmNewPin((prev) => !prev)}
                  aria-label={showConfirmNewPin ? 'Hide confirm PIN' : 'Show confirm PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {showConfirmNewPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={resetBusy}
              className="w-full min-h-[52px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-base transition-all active:scale-[0.99] cursor-pointer mt-2"
            >
              {resetBusy ? 'Updating PIN...' : 'Update PIN'}
            </button>

            <button
              type="button"
              onClick={() => {
                setResetMode(false);
                setError('');
              }}
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft size={16} />
              <span>Back to Sign In</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {/* Nickname ONLY (no email field) */}
            <div>
              <label htmlFor="signin-nickname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Nickname
              </label>
              <input
                id="signin-nickname"
                type="text"
                required
                autoComplete="username"
                placeholder="Enter your nickname"
                value={nickname}
                onChange={(e) => {
                  setNickname(e.target.value);
                  setError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
              />
            </div>

            {/* PIN */}
            <div>
              <label htmlFor="signin-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                PIN
              </label>
              <div className="relative">
                <input
                  id="signin-pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="current-password"
                  placeholder="Enter PIN (min 6 digits)"
                  value={pin}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 12);
                    setPin(digitsOnly);
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-base text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:text-[#2E1065] dark:hover:text-white"
                >
                  {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <div className="flex justify-end mt-1">
                <button
                  type="button"
                  onClick={() => {
                    setResetNickname(nickname.trim());
                    setNewPin('');
                    setConfirmNewPin('');
                    setError('');
                    setLocalNotice('');
                    setResetMode(true);
                  }}
                  className="min-h-[36px] px-1 text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] underline underline-offset-2 cursor-pointer"
                >
                  Forgot PIN? Reset
                </button>
              </div>
            </div>

            {/* Sign In button - purple, large */}
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[52px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-base transition-all active:scale-[0.99] cursor-pointer mt-2"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-[#5B4B75] dark:text-[#B8AECB]">
          New here?{' '}
          <button
            type="button"
            onClick={onGoToSignUp}
            className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] underline underline-offset-2 cursor-pointer py-2 px-1"
          >
            Create Account
          </button>
        </p>

        {onOpenLegalPage && <SiteFooter compact onOpenLegalPage={onOpenLegalPage} />}
      </div>
    </div>
  );
}
