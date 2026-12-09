import { useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { User } from '../types';
import { BrandMark } from './BrandMark';

interface SignInPageProps {
  notice?: string;
  onSuccess: (token: string, user: User) => void;
  onGoToSignUp: () => void;
}

export function SignInPage({ notice, onSuccess, onGoToSignUp }: SignInPageProps) {
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const trimmedNick = nickname.trim();
    if (!trimmedNick || !pin) {
      setError('Wrong nickname or PIN. Try again.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: trimmedNick, pin }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.user) {
        setError(typeof data.error === 'string' ? data.error : 'Wrong nickname or PIN. Try again.');
        return;
      }

      onSuccess(data.token, data.user as User);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md mx-auto bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-sm p-6 sm:p-8">
        <div className="text-center mb-7">
          <div className="flex justify-center mb-3">
            <BrandMark />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#2E1065] dark:text-white tracking-tight">
            Real Kenpoly Society
          </h1>
          <p className="text-sm text-[#5B4B75] dark:text-[#B8AECB] mt-1">Welcome Back</p>
        </div>

        {notice && !error && (
          <div
            role="status"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {notice}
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

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Nickname */}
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
              className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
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
                maxLength={4}
                required
                autoComplete="current-password"
                placeholder="4-digit PIN"
                value={pin}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setPin(digitsOnly);
                  setError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-sm text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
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
      </div>
    </div>
  );
}
