import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Ban,
  Bug,
  Check,
  ChevronRight,
  Copy,
  Crown,
  Database,
  Eye,
  EyeOff,
  ImagePlus,
  Info,
  Lightbulb,
  LogOut,
  Mail,
  MessageSquarePlus,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import { SUPABASE_FULL_SETUP_SQL, uploadFileToSupabaseStorageWithProgress } from '../lib/supabase';
import type { ThemeMode } from '../types';
import { compressImageFile, isAcceptableImageFile } from '../utils/imageCompress';
import type { LegalPageType } from './SiteFooter';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  getCachedSupabaseHealthSync,
  loadCachedSupabaseHealth,
  saveCachedSupabaseHealth,
} from '../utils/network';

interface SettingsPageProps {
  theme: ThemeMode;
  token: string;
  isOwner?: boolean;
  onBack: () => void;
  onOpenEditProfile: () => void;
  onToggleTheme: (nextTheme: ThemeMode) => void;
  onOpenBlockedUsers: () => void;
  onOpenOwnerDashboard?: () => void;
  onOpenLegalPage: (page: LegalPageType) => void;
  onLogOut: () => void;
  onAccountDeleted: () => void;
}

export function SettingsPage({
  theme,
  token,
  isOwner = false,
  onBack,
  onOpenEditProfile,
  onToggleTheme,
  onOpenBlockedUsers,
  onOpenOwnerDashboard,
  onOpenLegalPage,
  onLogOut,
  onAccountDeleted,
}: SettingsPageProps) {
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);

  // Supabase cloud sync health state (loaded from cache; only checks when user taps Refresh)
  const initialCachedSbHealth = getCachedSupabaseHealthSync();
  const [sbHealth, setSbHealth] = useState<{
    hasChecked: boolean;
    checking: boolean;
    connected: boolean;
    missingTables: string[];
    missingBuckets: string[];
    error?: string;
  }>(() =>
    initialCachedSbHealth
      ? {
          hasChecked: true,
          checking: false,
          connected: initialCachedSbHealth.connected,
          missingTables: initialCachedSbHealth.missingTables,
          missingBuckets: initialCachedSbHealth.missingBuckets,
        }
      : {
          hasChecked: false,
          checking: false,
          connected: false,
          missingTables: [],
          missingBuckets: [],
        },
  );
  const [copiedFullSql, setCopiedFullSql] = useState(false);

  // Delete account 2-step state: 'idle' -> 'pin' -> 'final'
  const [deleteStep, setDeleteStep] = useState<'idle' | 'pin' | 'final'>('idle');
  const [deletePin, setDeletePin] = useState('');
  const [showDeletePin, setShowDeletePin] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Suggest an Update / Report a Bug modal state
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestCategory, setSuggestCategory] = useState<'bug' | 'feature'>('feature');
  const [suggestMessage, setSuggestMessage] = useState('');
  const [suggestScreenshotUrl, setSuggestScreenshotUrl] = useState<string | null>(null);
  const [suggestScreenshotFile, setSuggestScreenshotFile] = useState<File | null>(null);
  const [suggestUploadProgress, setSuggestUploadProgress] = useState<number | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const [suggestDone, setSuggestDone] = useState(false);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate cached Supabase Connected status from IndexedDB without triggering a network check
  useEffect(() => {
    let active = true;
    void loadCachedSupabaseHealth().then((cached) => {
      if (!active || !cached) return;
      setSbHealth((prev) => {
        if (prev.checking) return prev;
        return {
          hasChecked: true,
          checking: false,
          connected: cached.connected,
          missingTables: cached.missingTables,
          missingBuckets: cached.missingBuckets,
        };
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const checkSupabaseHealth = useCallback(async () => {
    const priorCached = getCachedSupabaseHealthSync() ?? (await loadCachedSupabaseHealth());
    const wasConnected =
      Boolean(
        priorCached &&
          priorCached.connected &&
          priorCached.missingTables.length === 0 &&
          priorCached.missingBuckets.length === 0,
      ) ||
      Boolean(
        sbHealth.connected &&
          sbHealth.missingTables.length === 0 &&
          sbHealth.missingBuckets.length === 0,
      );

    setSbHealth((prev) => ({ ...prev, checking: true, error: undefined }));
    try {
      const res = await fetchWithTimeout(
        '/api/supabase/health',
        { headers: { Authorization: `Bearer ${token}` } },
        30000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (wasConnected) {
          setSbHealth({
            hasChecked: true,
            checking: false,
            connected: true,
            missingTables: [],
            missingBuckets: [],
          });
          return;
        }
        setSbHealth({
          hasChecked: true,
          checking: false,
          connected: false,
          missingTables: [],
          missingBuckets: [],
          error: typeof data.error === 'string' ? data.error : 'Could not reach Supabase.',
        });
        return;
      }

      const connected = Boolean(data.connected);
      const missingTables = Array.isArray(data.missingTables) ? (data.missingTables as string[]) : [];
      const missingBuckets = Array.isArray(data.missingBuckets) ? (data.missingBuckets as string[]) : [];

      if (!connected && missingTables.length === 0 && missingBuckets.length === 0 && wasConnected) {
        setSbHealth({
          hasChecked: true,
          checking: false,
          connected: true,
          missingTables: [],
          missingBuckets: [],
        });
        return;
      }

      setSbHealth({
        hasChecked: true,
        checking: false,
        connected,
        missingTables,
        missingBuckets,
      });

      if (connected && missingTables.length === 0 && missingBuckets.length === 0) {
        void saveCachedSupabaseHealth({
          connected: true,
          missingTables: [],
          missingBuckets: [],
        });
      }
    } catch (err) {
      if (wasConnected) {
        setSbHealth({
          hasChecked: true,
          checking: false,
          connected: true,
          missingTables: [],
          missingBuckets: [],
        });
        return;
      }
      setSbHealth({
        hasChecked: true,
        checking: false,
        connected: false,
        missingTables: [],
        missingBuckets: [],
        error: err instanceof Error ? err.message : 'Supabase check timed out.',
      });
    }
  }, [token, sbHealth.connected, sbHealth.missingTables.length, sbHealth.missingBuckets.length]);

  useEffect(() => {
    if (
      !initialCachedSbHealth ||
      !initialCachedSbHealth.connected ||
      initialCachedSbHealth.missingTables.length > 0 ||
      initialCachedSbHealth.missingBuckets.length > 0
    ) {
      void checkSupabaseHealth();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCopyFullSql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_FULL_SETUP_SQL);
      setCopiedFullSql(true);
      window.setTimeout(() => setCopiedFullSql(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleVerifyDeletePin(e: FormEvent) {
    e.preventDefault();
    setDeleteError('');
    if (!/^\d{6,12}$/.test(deletePin)) {
      setDeleteError('Please enter your PIN (min 6 digits).');
      return;
    }

    setDeleteBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/profile/verify-pin',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ pin: deletePin }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(typeof data.error === 'string' ? data.error : 'Wrong PIN. Please try again.');
        return;
      }
      setDeleteStep('final');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleConfirmDeleteAccount() {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      const res = await fetchWithTimeout(
        '/api/profile',
        {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ pin: deletePin }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(typeof data.error === 'string' ? data.error : 'Could not delete account.');
        setDeleteStep('pin');
        return;
      }
      setDeleteStep('idle');
      onAccountDeleted();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Network error. Please try again.');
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

  async function uploadSuggestScreenshot(file: File) {
    setSuggestError('');
    setSuggestUploadProgress(5);
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1080,
        maxBytes: 480 * 1024,
      });
      const url = await uploadFileToSupabaseStorageWithProgress(
        'posts',
        compressed,
        (percent) => setSuggestUploadProgress(percent),
      );
      if (!url) {
        setSuggestUploadProgress(null);
        setSuggestError('Upload failed, tap to retry.');
        return;
      }
      setSuggestScreenshotUrl(url);
      setSuggestUploadProgress(null);
    } catch {
      setSuggestUploadProgress(null);
      setSuggestError('Upload failed, tap to retry.');
    }
  }

  async function handleScreenshotSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isAcceptableImageFile(file)) {
      setSuggestError('Please select a JPG, PNG, GIF, WebP, or HEIC photo.');
      return;
    }
    setSuggestScreenshotFile(file);
    await uploadSuggestScreenshot(file);
  }

  async function handleSubmitSuggestion(e: FormEvent) {
    e.preventDefault();
    const trimmed = suggestMessage.trim();
    if (trimmed.length < 3) {
      setSuggestError('Please describe what is wrong or what feature you want added.');
      return;
    }
    setSuggestBusy(true);
    setSuggestError('');
    try {
      const res = await fetchWithTimeout(
        '/api/suggestions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            category: suggestCategory,
            message: trimmed,
            screenshotUrl: suggestScreenshotUrl,
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSuggestError(typeof data.error === 'string' ? data.error : 'Could not send suggestion.');
        return;
      }
      setSuggestDone(true);
    } catch {
      setSuggestError('Could not send right now. Please tap to retry.');
    } finally {
      setSuggestBusy(false);
    }
  }

  const needsSqlSetup =
    sbHealth.hasChecked &&
    !sbHealth.checking &&
    (sbHealth.missingTables.length > 0 || sbHealth.missingBuckets.length > 0);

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

      {/* Settings List */}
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

        {/* Owner Dashboard — Visible ONLY to Owner */}
        {isOwner && onOpenOwnerDashboard && (
          <button
            type="button"
            onClick={onOpenOwnerDashboard}
            className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] dark:hover:bg-[#251D38] transition-colors cursor-pointer text-left"
          >
            <div className="flex items-center gap-3">
              <Crown size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <div>
                <span className="block text-sm font-bold text-[#111111] dark:text-white">
                  Owner Dashboard
                </span>
                <span className="block text-[11px] text-[#6D28D9] dark:text-[#C4B5FD]">
                  Live stats & Boost Approvals
                </span>
              </div>
            </div>
            <ChevronRight size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
          </button>
        )}

        {/* Suggest an Update / Report a Bug */}
        <button
          type="button"
          onClick={() => {
            setSuggestCategory('feature');
            setSuggestMessage('');
            setSuggestScreenshotUrl(null);
            setSuggestScreenshotFile(null);
            setSuggestUploadProgress(null);
            setSuggestError('');
            setSuggestDone(false);
            setSuggestOpen(true);
          }}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <MessageSquarePlus size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <div>
              <span className="block text-sm font-semibold text-[#111111] dark:text-white">
                Suggest an Update / Report a Bug
              </span>
              <span className="block text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                Share ideas or report any issue
              </span>
            </div>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        {/* Community & Legal Links (About Us, Contact Us, Privacy Policy) */}
        <button
          type="button"
          onClick={() => onOpenLegalPage('about')}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <Info size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">About Us</span>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        <button
          type="button"
          onClick={() => onOpenLegalPage('contact')}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <Mail size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">Contact Us</span>
          </div>
          <ChevronRight size={18} className="text-[#5B4B75] dark:text-[#B8AECB]" />
        </button>

        <button
          type="button"
          onClick={() => onOpenLegalPage('privacy')}
          className="w-full min-h-[60px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-3">
            <ShieldCheck size={20} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white">
              Privacy Policy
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

        {/* Supabase Cloud Sync status */}
        <div className="px-5 py-4 space-y-2.5 bg-[#FAF8FF]/60 dark:bg-[#1A1528]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Database size={18} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111111] dark:text-white">
                  Supabase Cloud Sync
                </p>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                  {sbHealth.checking
                    ? 'Checking cloud tables & buckets...'
                    : sbHealth.connected && !needsSqlSetup
                      ? 'Connected — posts, profile & statuses synced'
                      : !sbHealth.hasChecked
                        ? 'Tap refresh to check cloud connection'
                        : sbHealth.error
                          ? sbHealth.error
                          : !sbHealth.connected &&
                              sbHealth.missingTables.length === 0 &&
                              sbHealth.missingBuckets.length === 0
                            ? 'Could not reach Supabase right now.'
                            : `Missing setup: ${[
                                ...sbHealth.missingTables,
                                ...sbHealth.missingBuckets.map((b) => `bucket:${b}`),
                              ].join(', ')}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => checkSupabaseHealth()}
              disabled={sbHealth.checking}
              aria-label="Refresh Supabase status"
              className="min-w-[40px] min-h-[40px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
            >
              <RefreshCw size={15} className={sbHealth.checking ? 'animate-spin' : ''} />
            </button>
          </div>

          {needsSqlSetup && (
            <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#14121B] p-3 flex items-center justify-between gap-3">
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                Run full SQL once in Supabase SQL Editor to activate cloud buckets & tables.
              </p>
              <button
                type="button"
                onClick={handleCopyFullSql}
                className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedFullSql ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedFullSql ? 'Copied' : 'Copy Full SQL'}</span>
              </button>
            </div>
          )}
        </div>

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
              Enter your PIN to continue.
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
                maxLength={12}
                required
                placeholder="Enter PIN (min 6 digits)"
                value={deletePin}
                onChange={(e) => {
                  setDeletePin(e.target.value.replace(/\D/g, '').slice(0, 12));
                  setDeleteError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-base text-[#111111] dark:text-white tracking-widest placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-red-600"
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
      {/* Suggest an Update / Report a Bug Modal */}
      {suggestOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Suggest an Update or Report a Bug"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 sm:p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Suggest an Update / Report a Bug
              </h2>
              <button
                type="button"
                onClick={() => setSuggestOpen(false)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {suggestDone ? (
              <div className="space-y-4 py-3 text-center">
                <div className="w-12 h-12 rounded-full bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center mx-auto">
                  <Check size={24} />
                </div>
                <p className="text-sm font-semibold text-[#111111] dark:text-white leading-relaxed">
                  Thank you! We have received your suggestion. We are working on it.
                </p>
                <button
                  type="button"
                  onClick={() => setSuggestOpen(false)}
                  className="w-full min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitSuggestion} className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSuggestCategory('bug')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      suggestCategory === 'bug'
                        ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                        : 'bg-[#FAF8FF] dark:bg-[#1B1529] border-[#DDD6FE] dark:border-[#34294D] text-[#4B4458] dark:text-[#B8AECB]'
                    }`}
                  >
                    <Bug size={15} />
                    <span>What is wrong?</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSuggestCategory('feature')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      suggestCategory === 'feature'
                        ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                        : 'bg-[#FAF8FF] dark:bg-[#1B1529] border-[#DDD6FE] dark:border-[#34294D] text-[#4B4458] dark:text-[#B8AECB]'
                    }`}
                  >
                    <Lightbulb size={15} />
                    <span>Add feature</span>
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="suggest-textarea"
                    className="block text-xs font-bold text-[#4B4458] dark:text-[#B8AECB] mb-1.5"
                  >
                    {suggestCategory === 'bug'
                      ? 'What is wrong?'
                      : 'What do you want us to add?'}
                  </label>
                  <textarea
                    id="suggest-textarea"
                    rows={4}
                    required
                    maxLength={2000}
                    value={suggestMessage}
                    onChange={(e) => {
                      setSuggestMessage(e.target.value);
                      setSuggestError('');
                    }}
                    placeholder={
                      suggestCategory === 'bug'
                        ? 'Tell us where the bug happened...'
                        : 'Tell us what feature or update you want...'
                    }
                    className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white placeholder:text-[#6B5F7A] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                  />
                </div>

                {/* Optional Screenshot Upload */}
                <div className="space-y-2">
                  <input
                    ref={screenshotInputRef}
                    type="file"
                    accept="image/*,.heic,.heif"
                    onChange={handleScreenshotSelected}
                    className="hidden"
                  />
                  {!suggestScreenshotUrl ? (
                    <button
                      type="button"
                      disabled={suggestUploadProgress !== null}
                      onClick={() => screenshotInputRef.current?.click()}
                      className="w-full min-h-[44px] rounded-xl border border-dashed border-[#C4B5FD] dark:border-[#3D2E63] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 py-2 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ImagePlus size={16} />
                      <span>
                        {suggestUploadProgress !== null
                          ? `Uploading screenshot... ${suggestUploadProgress}%`
                          : 'Attach screenshot (optional)'}
                      </span>
                    </button>
                  ) : (
                    <div className="relative rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D]">
                      <img
                        src={suggestScreenshotUrl}
                        alt="Attached screenshot"
                        className="w-full max-h-48 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSuggestScreenshotUrl(null);
                          setSuggestScreenshotFile(null);
                        }}
                        aria-label="Remove screenshot"
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>

                {suggestError && (
                  <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300">
                      {suggestError}
                    </p>
                    {suggestScreenshotFile && !suggestScreenshotUrl && (
                      <button
                        type="button"
                        onClick={() => void uploadSuggestScreenshot(suggestScreenshotFile)}
                        className="text-xs font-bold text-red-700 dark:text-red-300 underline shrink-0 cursor-pointer"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSuggestOpen(false)}
                    className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={suggestBusy || suggestUploadProgress !== null}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                  >
                    {suggestBusy ? 'Sending...' : 'Send'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
