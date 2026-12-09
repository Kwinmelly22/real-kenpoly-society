import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Ban,
  ChevronRight,
  Eye,
  EyeOff,
  LogOut,
  Moon,
  Sun,
  Trash2,
  UserCog,
} from 'lucide-react';
import type { ThemeMode } from '../types';

interface SettingsPageProps {
  theme: ThemeMode;
  token: string;
  onBack: () => void;
  onOpenEditProfile: () => void;
  onToggleTheme: (nextTheme: ThemeMode) => void;
  onOpenBlockedUsers: () => void;
  onLogOut: () => void;
  onAccountDeleted: () => void;
}

export function SettingsPage({
  theme,
  token,
  onBack,
  onOpenEditProfile,
  onToggleTheme,
  onOpenBlockedUsers,
  onLogOut,
  onAccountDeleted,
}: SettingsPageProps) {
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);

  // Delete account 2-step state: 'idle' -> 'pin' -> 'final'
  const [deleteStep, setDeleteStep] = useState<'idle' | 'pin' | 'final'>('idle');
  const [deletePin, setDeletePin] = useState('');
  const [showDeletePin, setShowDeletePin] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  async function handleVerifyDeletePin(e: FormEvent) {
    e.preventDefault();
    setDeleteError('');
    if (!/^\d{4}$/.test(deletePin)) {
      setDeleteError('Please enter your 4-digit PIN.');
      return;
    }

    setDeleteBusy(true);
    try {
      const res = await fetch('/api/profile/verify-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ pin: deletePin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(typeof data.error === 'string' ? data.error : 'Wrong PIN. Please try again.');
        return;
      }
      setDeleteStep('final');
    } catch {
      setDeleteError('Network error. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleConfirmDeleteAccount() {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      const res = await fetch('/api/profile', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ pin: deletePin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(typeof data.error === 'string' ? data.error : 'Could not delete account.');
        setDeleteStep('pin');
        return;
      }
      setDeleteStep('idle');
      onAccountDeleted();
    } catch {
      setDeleteError('Network error. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  }

  function closeDeleteFlow() {
    setDeleteStep('idle');
    setDeletePin('');
    setDeleteError('');
    setShowDeletePin(false);
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Profile"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">Settings</h1>
      </div>

      {/* Exact 5-item Settings List */}
      <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
        {/* 1. Edit Profile */}
        <button
          type="button"
          onClick={onOpenEditProfile}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <UserCog size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">
              Edit Profile
            </span>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        {/* 2. Light Mode / Dark Mode toggle */}
        <div className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {theme === 'dark' ? (
              <Moon size={20} className="text-[#C4B5FD]" />
            ) : (
              <Sun size={20} className="text-[#6D28D9]" />
            )}
            <div>
              <p className="text-sm font-semibold text-[#111111] dark:text-white">
                {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
              </p>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                Tap switch to change appearance
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label="Toggle Light Mode or Dark Mode"
            onClick={() => onToggleTheme(theme === 'dark' ? 'light' : 'dark')}
            className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors cursor-pointer p-1 ${
              theme === 'dark' ? 'bg-[#6D28D9]' : 'bg-[#DDD6FE]'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-xs transition-transform ${
                theme === 'dark' ? 'translate-x-6' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* 3. Blocked Users */}
        <button
          type="button"
          onClick={onOpenBlockedUsers}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <Ban size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">
              Blocked Users
            </span>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        {/* 4. Log Out */}
        <button
          type="button"
          onClick={() => setConfirmLogoutOpen(true)}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <LogOut size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">Log Out</span>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        {/* 5. Delete Account (at bottom, in red) */}
        <div className="p-5 pt-6">
          <button
            type="button"
            onClick={() => {
              setDeletePin('');
              setDeleteError('');
              setDeleteStep('pin');
            }}
            className="w-full min-h-[48px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Trash2 size={18} />
            <span>Delete Account</span>
          </button>
        </div>
      </div>

      {/* Log Out Confirm Modal */}
      {confirmLogoutOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Log Out
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              Are you sure you want to log out?
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLogoutOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmLogoutOpen(false);
                  onLogOut();
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold cursor-pointer"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Account Step 1: Enter PIN */}
      {deleteStep === 'pin' && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleVerifyDeletePin}
            className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl"
          >
            <h2 className="font-display text-lg font-bold text-red-600">Delete Account</h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              Enter your 4-digit PIN to continue.
            </p>

            {deleteError && (
              <p
                role="alert"
                className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300"
              >
                {deleteError}
              </p>
            )}

            <div className="relative">
              <input
                type={showDeletePin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                required
                placeholder="Enter 4-digit PIN"
                value={deletePin}
                onChange={(e) => {
                  setDeletePin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setDeleteError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-sm text-[#111111] dark:text-white tracking-widest placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-red-600"
              />
              <button
                type="button"
                onClick={() => setShowDeletePin((prev) => !prev)}
                aria-label={showDeletePin ? 'Hide PIN' : 'Show PIN'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD]"
              >
                {showDeletePin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={closeDeleteFlow}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deleteBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {deleteBusy ? 'Checking...' : 'Continue'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Account Step 2: Final Warning */}
      {deleteStep === 'final' && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-red-600">
              Permanently Delete Account
            </h2>
            <p className="text-sm text-[#111111] dark:text-white leading-relaxed">
              This will permanently delete your account, posts, photos, followers. Are you sure?
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={closeDeleteFlow}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                No
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAccount}
                disabled={deleteBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {deleteBusy ? 'Deleting...' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
