import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  Check,
  Crown,
  Eye,
  FileText,
  Flame,
  MessageCircle,
  ShoppingBag,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { BOOST_PLANS } from '../constants/kenpoly';
import type { OwnerDashboardStats, UserSummary } from '../types';
import { fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal } from './MediaViewer';

interface OwnerDashboardPageProps {
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onOpenMarketItem: (itemId: string) => void;
  onShareToast: (msg: string) => void;
}

export function OwnerDashboardPage({
  token,
  onBack,
  onOpenProfile,
  onOpenChat,
  onOpenMarketItem,
  onShareToast,
}: OwnerDashboardPageProps) {
  const [stats, setStats] = useState<OwnerDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [receiptViewerImages, setReceiptViewerImages] = useState<string[] | null>(null);

  const loadStats = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchWithTimeout(
          '/api/owner/stats',
          { headers: { Authorization: `Bearer ${token}` } },
          5000,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            setError(
              typeof data.error === 'string'
                ? data.error
                : 'Owner Dashboard access denied.',
            );
          }
          return;
        }
        setError('');
        setStats(data as OwnerDashboardStats);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Network error loading dashboard stats.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    loadStats(false);
    const interval = window.setInterval(() => {
      loadStats(true);
    }, 4000);
    return () => window.clearInterval(interval);
  }, [loadStats]);

  async function handleReviewBoost(requestId: string, action: 'approve' | 'reject') {
    if (reviewBusyId) return;
    setReviewBusyId(requestId);
    try {
      const res = await fetch(
        `/api/owner/boost-requests/${encodeURIComponent(requestId)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Review failed.');
        return;
      }
      onShareToast(
        action === 'approve'
          ? 'Boost approved! Market is now Sponsored.'
          : 'Boost rejected and seller notified.',
      );
      await loadStats(true);
    } finally {
      setReviewBusyId(null);
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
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
            <div className="flex items-center gap-1.5">
              <Crown size={18} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
              <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
                Owner Dashboard
              </h1>
            </div>
            <p className="text-[11px] font-semibold text-[#6D28D9] dark:text-[#C4B5FD] truncate">
              Real-time analytics & Boost Approvals
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <p className="py-12 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
          Loading Owner Dashboard...
        </p>
      ) : error || !stats ? (
        <div className="py-12 px-6 text-center space-y-3">
          <p role="alert" className="text-sm font-bold text-red-600">
            {error || 'Owner access required.'}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold cursor-pointer"
          >
            Go Back
          </button>
        </div>
      ) : (
        <div className="p-4 space-y-5">
          {/* Real-Time Metrics Grid */}
          <div className="grid grid-cols-2 gap-3">
            {/* Visits Today */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold">Total Visits Today</span>
                <Eye size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.visitsToday}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                {stats.visitsToday} {stats.visitsToday === 1 ? 'visit' : 'visits'} today
              </p>
            </div>

            {/* Online Now (with green live dot) */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse shrink-0"
                    aria-hidden="true"
                  />
                  <span>Online Now</span>
                </span>
                <Activity size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.onlineNow}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                {stats.onlineNow} Online Now
              </p>
            </div>

            {/* Total Users */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold">Total Users</span>
                <Users size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.totalUsers}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                Registered accounts
              </p>
            </div>

            {/* New Users Today */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold">New Users Today</span>
                <UserPlus size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.newUsersToday}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                Joined today
              </p>
            </div>

            {/* Total Posts Today */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold">Total Posts Today</span>
                <FileText size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.postsToday}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                Home feed posts
              </p>
            </div>

            {/* Marketplace Items Today */}
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold">Market Items Today</span>
                <ShoppingBag size={16} />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#111111] dark:text-white tabular-nums">
                {stats.marketplaceItemsToday}
              </p>
              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                Listings posted today
              </p>
            </div>
          </div>

          {/* Most Active Department */}
          <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
              <Award size={20} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                Most Active Department Today
              </p>
              {stats.mostActiveDepartment ? (
                <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                  {stats.mostActiveDepartment.department} - {stats.mostActiveDepartment.level} (
                  {stats.mostActiveDepartment.visits} visits)
                </p>
              ) : (
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No department visits recorded yet today.
                </p>
              )}
            </div>
          </div>

          {/* Boost Requests Section */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flame size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                  Boost Requests ({stats.boostRequests.length})
                </h2>
              </div>
            </div>

            {stats.boostRequests.length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-8 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No boost requests yet.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {stats.boostRequests.map((req) => {
                  const planMeta = BOOST_PLANS[req.plan];
                  return (
                    <div
                      key={req.id}
                      className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3"
                    >
                      {/* Seller Info + Date */}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(req.seller.id)}
                          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                        >
                          <Avatar
                            src={req.seller.profilePhoto}
                            alt={req.seller.fullName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111111] dark:text-white hover:underline truncate">
                              {req.seller.fullName} (@{req.seller.nickname})
                            </p>
                            <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                              {req.seller.department} - {req.seller.level} ·{' '}
                              {formatRelativeTime(req.createdAt)}
                            </p>
                          </div>
                        </button>

                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                            req.status === 'approved'
                              ? 'bg-[#6D28D9] text-white'
                              : req.status === 'rejected'
                                ? 'bg-red-600 text-white'
                                : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>

                      {/* Market Preview */}
                      <button
                        type="button"
                        onClick={() => onOpenMarketItem(req.item.id)}
                        className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] text-left cursor-pointer"
                      >
                        {req.item.mediaType === 'photo' && req.item.mediaUrls[0] ? (
                          <img
                            src={req.item.mediaUrls[0]}
                            alt={req.item.title}
                            className="w-14 h-14 rounded-lg object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                            <ShoppingBag size={18} />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {req.item.title}
                          </p>
                          <p className="text-xs font-extrabold text-[#6D28D9] dark:text-[#C4B5FD]">
                            {planMeta.label}
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            Item Price: ₦{req.item.priceNgn.toLocaleString('en-NG')} ·{' '}
                            {req.item.location}
                          </p>
                        </div>
                      </button>

                      {/* Receipt Details */}
                      <div className="space-y-2">
                        {req.receiptNote && (
                          <p className="text-xs text-[#111111] dark:text-white">
                            <span className="font-bold">Receipt Note:</span> {req.receiptNote}
                          </p>
                        )}
                        {req.receiptUrl && (
                          <button
                            type="button"
                            onClick={() => setReceiptViewerImages([req.receiptUrl!])}
                            className="inline-flex items-center gap-2 text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] cursor-pointer"
                          >
                            <img
                              src={req.receiptUrl}
                              alt="Transfer receipt"
                              className="w-16 h-16 rounded-xl object-cover border border-[#DDD6FE]"
                            />
                            <span className="underline">Tap to view full receipt</span>
                          </button>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 pt-1">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={reviewBusyId === req.id}
                              onClick={() => handleReviewBoost(req.id, 'approve')}
                              className="flex-1 min-h-[40px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Check size={15} />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={reviewBusyId === req.id}
                              onClick={() => handleReviewBoost(req.id, 'reject')}
                              className="flex-1 min-h-[40px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] disabled:opacity-50 text-red-600 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <X size={15} />
                              <span>Reject</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenChat(req.seller)}
                          className="min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageCircle size={14} />
                          <span>Chat Seller</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <FullscreenMediaModal
        images={receiptViewerImages}
        initialIndex={0}
        onClose={() => setReceiptViewerImages(null)}
      />
    </section>
  );
}
