import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Megaphone,
  RefreshCw,
  Settings,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { AdvertConfig, AdvertRequest, AdvertStatus } from '../types';
import {
  formatAdvertNaira,
  formatAdvertRemaining,
  resolveSafeAdvertLink,
} from '../utils/adverts';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal } from './MediaViewer';

interface AdvertRequestsPageProps {
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onToast: (msg: string) => void;
}

type AdminTab = 'requests' | 'settings';
type StatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

export function AdvertRequestsPage({
  token,
  onBack,
  onOpenProfile,
  onToast,
}: AdvertRequestsPageProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('requests');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [adverts, setAdverts] = useState<AdvertRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [zoomImages, setZoomImages] = useState<string[] | null>(null);

  // Reject modal state
  const [rejectTarget, setRejectTarget] = useState<AdvertRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Editable config state
  const [price1, setPrice1] = useState('2000');
  const [price3, setPrice3] = useState('5000');
  const [price7, setPrice7] = useState('10000');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/admin/adverts',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not load advert requests.');
        return;
      }
      setAdverts(Array.isArray(data.adverts) ? (data.adverts as AdvertRequest[]) : []);
      const cfg = data.config as AdvertConfig | undefined;
      if (cfg) {
        setPrice1(String(cfg.prices?.['1'] ?? 2000));
        setPrice3(String(cfg.prices?.['3'] ?? 5000));
        setPrice7(String(cfg.prices?.['7'] ?? 10000));
        setBankName(cfg.bankName || '');
        setAccountNumber(cfg.accountNumber || '');
        setAccountName(cfg.accountName || '');
      }
    } catch {
      setError('Network error. Tap refresh to retry.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const pendingCount = useMemo(
    () => adverts.filter((a) => a.status === 'pending').length,
    [adverts],
  );

  const filteredAdverts = useMemo(() => {
    if (statusFilter === 'all') return adverts;
    return adverts.filter((a) => a.status === statusFilter);
  }, [adverts, statusFilter]);

  async function handleApprove(adv: AdvertRequest) {
    if (busyId) return;
    setBusyId(adv.id);
    try {
      const res = await fetchWithTimeout(
        `/api/admin/adverts/${encodeURIComponent(adv.id)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action: 'approve' }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(typeof data.error === 'string' ? data.error : 'Could not approve advert.');
        return;
      }
      if (data?.advert) {
        setAdverts((prev) =>
          prev.map((item) => (item.id === adv.id ? (data.advert as AdvertRequest) : item)),
        );
      }
      onToast('Advert approved and is now live!');
    } catch {
      onToast('Network error while approving advert.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReject() {
    if (!rejectTarget || busyId) return;
    const adv = rejectTarget;
    setBusyId(adv.id);
    try {
      const res = await fetchWithTimeout(
        `/api/admin/adverts/${encodeURIComponent(adv.id)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: 'reject',
            reason: rejectReason.trim(),
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(typeof data.error === 'string' ? data.error : 'Could not reject advert.');
        return;
      }
      if (data?.advert) {
        setAdverts((prev) =>
          prev.map((item) => (item.id === adv.id ? (data.advert as AdvertRequest) : item)),
        );
      }
      setRejectTarget(null);
      setRejectReason('');
      onToast('Advert rejected and user notified.');
    } catch {
      onToast('Network error while rejecting advert.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(adv: AdvertRequest) {
    if (busyId) return;
    setBusyId(adv.id);
    try {
      const res = await fetchWithTimeout(
        `/api/admin/adverts/${encodeURIComponent(adv.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        onToast('Could not delete advert.');
        return;
      }
      setAdverts((prev) => prev.filter((item) => item.id !== adv.id));
      onToast('Advert deleted.');
    } catch {
      onToast('Network error while deleting advert.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    const p1 = Number(price1);
    const p3 = Number(price3);
    const p7 = Number(price7);
    if (!Number.isFinite(p1) || p1 < 0 || !Number.isFinite(p3) || p3 < 0 || !Number.isFinite(p7) || p7 < 0) {
      onToast('Please enter valid prices.');
      return;
    }
    setSavingConfig(true);
    try {
      const res = await fetchWithTimeout(
        '/api/admin/adverts/config',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            prices: {
              '1': Math.round(p1),
              '3': Math.round(p3),
              '7': Math.round(p7),
            },
            bankName: bankName.trim(),
            accountNumber: accountNumber.trim(),
            accountName: accountName.trim(),
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(typeof data.error === 'string' ? data.error : 'Could not save settings.');
        return;
      }
      onToast('Advert settings saved.');
    } catch {
      onToast('Network error saving settings.');
    } finally {
      setSavingConfig(false);
    }
  }

  function renderStatusBadge(adv: AdvertRequest) {
    const now = Date.now();
    const isLive =
      adv.status === 'approved' && typeof adv.expiresAt === 'number' && adv.expiresAt > now;
    const statusStyles: Record<AdvertStatus, string> = {
      pending: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
      approved: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
      rejected: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
    };
    return (
      <span
        className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 shrink-0 ${statusStyles[adv.status]}`}
      >
        {adv.status === 'approved' ? (
          <CheckCircle2 size={10} />
        ) : adv.status === 'rejected' ? (
          <XCircle size={10} />
        ) : (
          <Clock size={10} />
        )}
        <span>
          {adv.status === 'approved'
            ? isLive
              ? 'Approved · Live'
              : 'Expired'
            : adv.status === 'rejected'
              ? 'Rejected'
              : 'Pending'}
        </span>
      </span>
    );
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
              Advert Requests
            </h1>
            <p className="text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
              Review submissions, prices &amp; payment details
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          aria-label="Refresh"
          className="min-w-[40px] min-h-[40px] rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-center text-[#7C3AED] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Main Tabs: Requests / Settings */}
      <div className="flex items-center border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={() => setActiveTab('requests')}
          className={`flex-1 py-3 text-xs font-bold border-b-2 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'requests'
              ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#C4B5FD]'
              : 'border-transparent text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <Megaphone size={14} />
          <span>Requests</span>
          {pendingCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C3AED] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
              {pendingCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`flex-1 py-3 text-xs font-bold border-b-2 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'settings'
              ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#C4B5FD]'
              : 'border-transparent text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <Settings size={14} />
          <span>Advert Settings</span>
        </button>
      </div>

      <div className="p-4">
        {activeTab === 'requests' ? (
          <div className="space-y-4">
            {/* Filter Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(['pending', 'approved', 'rejected', 'all'] as StatusFilter[]).map((key) => {
                const count =
                  key === 'all' ? adverts.length : adverts.filter((a) => a.status === key).length;
                const active = statusFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`min-h-[34px] px-3 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#7C3AED] text-white'
                        : 'bg-[#FAF8FF] dark:bg-[#1B1529] text-[#5B4B75] dark:text-[#C4B5FD] border border-[#EDE9FE] dark:border-[#2C2342]'
                    }`}
                  >
                    {key.charAt(0).toUpperCase() + key.slice(1)} ({count})
                  </button>
                );
              })}
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs font-semibold text-red-600 dark:text-red-400">
                {error}
              </div>
            )}

            {loading && adverts.length === 0 ? (
              <div className="space-y-3">
                {[0, 1].map((i) => (
                  <div
                    key={i}
                    className="h-44 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredAdverts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-8 text-center space-y-1.5">
                <Megaphone size={28} className="mx-auto text-[#7C3AED] dark:text-[#C4B5FD]" />
                <p className="text-sm font-bold text-[#111111] dark:text-white">
                  No {statusFilter === 'all' ? '' : `${statusFilter} `}advert requests
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Submitted adverts with payment screenshots will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredAdverts.map((adv) => {
                  const busy = busyId === adv.id;
                  const safeLink = resolveSafeAdvertLink(adv.contactLink);
                  const isLive =
                    adv.status === 'approved' &&
                    typeof adv.expiresAt === 'number' &&
                    adv.expiresAt > Date.now();
                  return (
                    <div
                      key={adv.id}
                      className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-3"
                    >
                      {/* Submitter header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            src={adv.user?.profilePhoto ?? null}
                            alt={adv.user?.fullName || 'User'}
                            size="sm"
                            onClick={() => adv.user && onOpenProfile(adv.user.id)}
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => adv.user && onOpenProfile(adv.user.id)}
                              className="text-xs font-bold text-[#111111] dark:text-white truncate block hover:underline cursor-pointer"
                            >
                              {adv.user?.fullName || 'Kenpoly Student'}
                            </button>
                            <p className="text-[10px] text-[#6B5F7A] tabular-nums">
                              @{adv.user?.nickname || 'student'} ·{' '}
                              {formatRelativeTime(adv.createdAt)}
                            </p>
                          </div>
                        </div>
                        {renderStatusBadge(adv)}
                      </div>

                      {/* Brand & Meta */}
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <p className="text-sm font-extrabold text-[#111111] dark:text-white">
                            {adv.brandName}
                          </p>
                          <span className="px-2 py-0.5 rounded-lg bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#6D28D9] dark:text-[#C4B5FD] text-[10px] font-bold capitalize">
                            {adv.advertType}
                          </span>
                          <span className="text-[11px] font-bold text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
                            {adv.durationDays === 1 ? '1 Day' : `${adv.durationDays} Days`} ·{' '}
                            {formatAdvertNaira(adv.priceNgn)}
                          </span>
                        </div>
                        <p className="text-xs text-[#4B4458] dark:text-[#D0C7E2] whitespace-pre-wrap break-words">
                          {adv.description}
                        </p>
                        {safeLink && (
                          <a
                            href={safeLink.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-bold text-[#7C3AED] dark:text-[#C4B5FD] hover:underline"
                          >
                            <ExternalLink size={12} />
                            <span>{adv.contactLink}</span>
                          </a>
                        )}
                        {isLive && adv.expiresAt && (
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {formatAdvertRemaining(adv.expiresAt)}
                          </p>
                        )}
                        {adv.status === 'rejected' && adv.rejectionReason && (
                          <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                            Rejection reason: {adv.rejectionReason}
                          </p>
                        )}
                      </div>

                      {/* Banner & Payment Screenshot Previews (tappable to zoom) */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <p className="text-[10px] font-bold text-[#5B4B75] dark:text-[#9D92B3] uppercase">
                            Banner Preview
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              adv.bannerMediaType === 'image' && setZoomImages([adv.bannerUrl])
                            }
                            className="w-full h-32 rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-zinc-200 dark:bg-zinc-900 cursor-pointer block"
                          >
                            {adv.bannerMediaType === 'video' ? (
                              <video
                                src={adv.bannerUrl}
                                controls
                                playsInline
                                className="w-full h-full object-contain bg-black"
                              />
                            ) : (
                              <img
                                src={adv.bannerUrl}
                                alt={`${adv.brandName} banner`}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </button>
                        </div>

                        <div className="space-y-1">
                          <p className="text-[10px] font-bold text-[#5B4B75] dark:text-[#9D92B3] uppercase">
                            Payment Proof (tap to zoom)
                          </p>
                          <button
                            type="button"
                            onClick={() => setZoomImages([adv.paymentScreenshotUrl])}
                            className="w-full h-32 rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-zinc-200 dark:bg-zinc-900 cursor-pointer block"
                          >
                            <img
                              src={adv.paymentScreenshotUrl}
                              alt="Payment screenshot"
                              className="w-full h-full object-cover"
                            />
                          </button>
                        </div>
                      </div>

                      {/* Admin Action Buttons */}
                      {adv.status === 'pending' ? (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApprove(adv)}
                            className="min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Check size={15} />
                            <span>{busy ? 'Working...' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRejectTarget(adv);
                              setRejectReason('');
                            }}
                            className="min-h-[42px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 text-red-600 dark:text-red-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <X size={15} />
                            <span>Reject</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(adv)}
                            className="min-h-[36px] px-3 rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 dark:text-red-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            <Trash2 size={13} />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Editable Advert Prices & Payment Account Settings */
          <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-5">
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3">
              <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
                Advert Prices (₦)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-p1"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    1 Day Price (₦)
                  </label>
                  <input
                    id="cfg-p1"
                    type="number"
                    min={0}
                    required
                    value={price1}
                    onChange={(e) => setPrice1(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm font-bold text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-p3"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    3 Days Price (₦)
                  </label>
                  <input
                    id="cfg-p3"
                    type="number"
                    min={0}
                    required
                    value={price3}
                    onChange={(e) => setPrice3(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm font-bold text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-p7"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    7 Days Price (₦)
                  </label>
                  <input
                    id="cfg-p7"
                    type="number"
                    min={0}
                    required
                    value={price7}
                    onChange={(e) => setPrice7(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm font-bold text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Building2 size={16} className="text-[#7C3AED] dark:text-[#C4B5FD]" />
                <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
                  Payment Account Details
                </h2>
              </div>
              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-bank"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    Bank Name
                  </label>
                  <input
                    id="cfg-bank"
                    type="text"
                    maxLength={100}
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. OPay, GTBank, Kuda"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-accnum"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    Account Number
                  </label>
                  <input
                    id="cfg-accnum"
                    type="text"
                    maxLength={40}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="Enter your 10-digit account number"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm text-[#111111] dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="cfg-accname"
                    className="block text-xs font-semibold text-[#5B4B75] dark:text-[#C4B5FD]"
                  >
                    Account Name
                  </label>
                  <input
                    id="cfg-accname"
                    type="text"
                    maxLength={120}
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    placeholder="Enter your full account name"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="w-full min-h-[46px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
            >
              {savingConfig ? 'Saving...' : 'Save Advert Settings'}
            </button>
          </form>
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !busyId && setRejectTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h3 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Reject Advert
              </h3>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                Rejecting <span className="font-bold">{rejectTarget.brandName}</span>. You can
                include an optional reason for the user.
              </p>
            </div>
            <textarea
              rows={3}
              maxLength={400}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason (optional), e.g. Payment screenshot unclear"
              className="w-full p-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-sm text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED] resize-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setRejectTarget(null)}
                className="min-h-[42px] rounded-xl border border-zinc-200 dark:border-[#2C2342] text-xs font-bold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void handleConfirmReject()}
                className="min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {busyId ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomImages && (
        <FullscreenMediaModal
          images={zoomImages}
          initialIndex={0}
          onClose={() => setZoomImages(null)}
        />
      )}
    </section>
  );
}
