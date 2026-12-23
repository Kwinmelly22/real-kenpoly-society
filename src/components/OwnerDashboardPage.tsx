import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  BadgeCheck,
  Bug,
  Check,
  Crown,
  Eye,
  FileText,
  Flame,
  Lightbulb,
  Megaphone,
  MessageCircle,
  Mic,
  Palette,
  Power,
  RefreshCw,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { BOOST_PLANS, KENPOLY_DEPARTMENTS } from '../constants/kenpoly';
import type {
  HomeAnnouncement,
  OwnerDashboardStats,
  OwnerDepartmentRankItem,
  OwnerDirectoryUserItem,
  OwnerMarketDetailItem,
  OwnerOnlineUserItem,
  OwnerPostDetailItem,
  OwnerStatCardKey,
  OwnerVisitDetailItem,
  Post,
  UserSummary,
} from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal, ProgressiveImage } from './MediaViewer';

interface OwnerDashboardPageProps {
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onOpenMarketItem: (itemId: string) => void;
  onOpenAdvertRequests?: () => void;
  onShareToast: (msg: string) => void;
}

type OwnerDetailPayloadMap = {
  visits: OwnerVisitDetailItem[];
  online: OwnerOnlineUserItem[];
  totalUsers: OwnerDirectoryUserItem[];
  newUsers: OwnerDirectoryUserItem[];
  postsToday: OwnerPostDetailItem[];
  marketToday: OwnerMarketDetailItem[];
  activeDepartments: OwnerDepartmentRankItem[];
};

const CARD_MODAL_META: Record<OwnerStatCardKey, { title: string; subtitle: string }> = {
  visits: {
    title: 'Total Visits Today',
    subtitle: 'Students and visitors active today',
  },
  online: {
    title: 'Online Now',
    subtitle: 'Users currently active in the app',
  },
  totalUsers: {
    title: 'Total Users',
    subtitle: 'All registered campus accounts',
  },
  newUsers: {
    title: 'New Users Today',
    subtitle: 'Accounts registered today',
  },
  postsToday: {
    title: 'Total Posts Today',
    subtitle: 'Home feed posts shared today',
  },
  marketToday: {
    title: 'Market Items Today',
    subtitle: 'Marketplace listings posted today',
  },
  activeDepartments: {
    title: 'Most Active Departments',
    subtitle: 'Departments ranked by visits today',
  },
};

function formatClockTime(timestampMs: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '';
  try {
    return new Date(timestampMs).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatOnlineStatusLabel(lastSeenAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - lastSeenAt) / 1000));
  if (diffSec < 30) return 'Active now';
  const mins = Math.max(1, Math.round(diffSec / 60));
  return `${mins} ${mins === 1 ? 'min' : 'mins'} ago`;
}

export function OwnerDashboardPage({
  token,
  onBack,
  onOpenProfile,
  onOpenChat,
  onOpenMarketItem,
  onOpenAdvertRequests,
  onShareToast,
}: OwnerDashboardPageProps) {
  const [stats, setStats] = useState<OwnerDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [receiptViewerImages, setReceiptViewerImages] = useState<string[] | null>(null);
  const [announcementInput, setAnnouncementInput] = useState('');
  const [announcementBusy, setAnnouncementBusy] = useState(false);

  const [recentPosts, setRecentPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [sponsorBusyId, setSponsorBusyId] = useState<string | null>(null);
  const [sponsoredSearch, setSponsoredSearch] = useState('');

  const [selectedCard, setSelectedCard] = useState<OwnerStatCardKey | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailSearch, setDetailSearch] = useState('');
  const [detailDepartment, setDetailDepartment] = useState('All');
  const [detailData, setDetailData] = useState<Partial<OwnerDetailPayloadMap>>({});

  const loadStats = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchWithTimeout(
          '/api/owner/stats',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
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
        const nextStats = data as OwnerDashboardStats;
        setStats(nextStats);
        if (!silent) {
          setAnnouncementInput(nextStats.activeAnnouncement?.message || '');
        }
      } catch (err) {
        if (!silent) {
          setError('Could not load Owner Dashboard. Tap to retry.');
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
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadStats(true);
    }, 12000);
    return () => window.clearInterval(interval);
  }, [loadStats]);

  const loadCardDetail = useCallback(
    async (card: OwnerStatCardKey) => {
      setDetailLoading(true);
      setDetailError('');
      try {
        const res = await fetchWithTimeout(
          `/api/owner/stats/details?card=${encodeURIComponent(card)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setDetailError(
            typeof data.error === 'string' ? data.error : 'Could not load details.',
          );
          return;
        }
        const items = Array.isArray(data.items) ? data.items : [];
        setDetailData((prev) => ({ ...prev, [card]: items }));
      } catch {
        setDetailError('Network timeout. Tap to retry.');
      } finally {
        setDetailLoading(false);
      }
    },
    [token],
  );

  function handleOpenStatCard(card: OwnerStatCardKey) {
    setSelectedCard(card);
    setDetailSearch('');
    setDetailDepartment('All');
    setDetailError('');
    void loadCardDetail(card);
  }

  useEffect(() => {
    if (!selectedCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedCard(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCard]);

  const filteredVisits = useMemo(() => {
    const list = detailData.visits || [];
    const q = detailSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((v) =>
      `${v.fullName} ${v.nickname} ${v.department} ${v.level}`.toLowerCase().includes(q),
    );
  }, [detailData.visits, detailSearch]);

  const departmentFilterOptions = useMemo(() => {
    const fromUsers = (detailData.totalUsers || []).map((u) => u.department).filter(Boolean);
    return Array.from(new Set([...KENPOLY_DEPARTMENTS, ...fromUsers])).sort((a, b) =>
      a.localeCompare(b),
    );
  }, [detailData.totalUsers]);

  const filteredTotalUsers = useMemo(() => {
    const list = detailData.totalUsers || [];
    const q = detailSearch.trim().toLowerCase();
    return list.filter((u) => {
      if (detailDepartment !== 'All' && u.department !== detailDepartment) return false;
      if (!q) return true;
      return `${u.fullName} ${u.nickname} ${u.department} ${u.level}`.toLowerCase().includes(q);
    });
  }, [detailData.totalUsers, detailDepartment, detailSearch]);

  async function handleReviewBoost(requestId: string, action: 'approve' | 'reject') {
    if (reviewBusyId) return;
    setReviewBusyId(requestId);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/boost-requests/${encodeURIComponent(requestId)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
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
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleReviewArtistBoost(requestId: string, action: 'approve' | 'reject') {
    if (reviewBusyId) return;
    setReviewBusyId(`am_boost_${requestId}`);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/artist-meet/boost-requests/${encodeURIComponent(requestId)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not review request.');
        return;
      }
      onShareToast(
        action === 'approve'
          ? 'Artist work featured for 24 hours!'
          : 'Artist boost request rejected.',
      );
      await loadStats(true);
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleReviewArtistVerify(requestId: string, action: 'approve' | 'reject') {
    if (reviewBusyId) return;
    setReviewBusyId(`am_verify_${requestId}`);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/artist-meet/verify-requests/${encodeURIComponent(requestId)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Verification review failed.');
        return;
      }
      onShareToast(
        action === 'approve' ? 'Artist Verified checkmark granted!' : 'Verification request rejected.',
      );
      await loadStats(true);
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleModerateArtistPost(postId: string, action: 'approve' | 'delete') {
    if (reviewBusyId) return;
    setReviewBusyId(`am_post_${postId}`);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/artist-meet/posts/${encodeURIComponent(postId)}/moderate`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Moderation failed.');
        return;
      }
      onShareToast(action === 'delete' ? 'Artist post deleted.' : 'Artist post approved.');
      await loadStats(true);
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleToggleArtistAccount(userId: string, disabled: boolean) {
    if (reviewBusyId) return;
    setReviewBusyId(`am_artist_${userId}`);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/artist-meet/artists/${encodeURIComponent(userId)}/toggle`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ disabled }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Action failed.');
        return;
      }
      onShareToast(disabled ? 'Artist account turned off.' : 'Artist account enabled.');
      await loadStats(true);
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleReviewSinger(
    singerId: string,
    action: 'approve' | 'reject' | 'disable' | 'enable',
  ) {
    if (reviewBusyId) return;
    setReviewBusyId(`am_singer_${singerId}`);
    try {
      const res = await fetchWithTimeout(
        `/api/owner/artist-meet/singers/${encodeURIComponent(singerId)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ action }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Singer review failed.');
        return;
      }
      const toastMap: Record<typeof action, string> = {
        approve: 'Singer approved and is now live on Artist Meet!',
        reject: 'Singer application rejected.',
        disable: 'Singer hidden from Artist Meet.',
        enable: 'Singer restored on Artist Meet.',
      };
      onShareToast(toastMap[action]);
      await loadStats(true);
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setReviewBusyId(null);
    }
  }

  async function handleSaveAnnouncement() {
    const trimmed = announcementInput.trim();
    if (!trimmed || announcementBusy) return;
    setAnnouncementBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/announcement',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ message: trimmed }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not publish announcement.');
        return;
      }
      const nextAnn = (data.announcement as HomeAnnouncement) ?? null;
      setStats((prev) => (prev ? { ...prev, activeAnnouncement: nextAnn } : prev));
      onShareToast('Home announcement updated!');
    } catch {
      onShareToast('Network error. Please tap to retry.');
    } finally {
      setAnnouncementBusy(false);
    }
  }

  async function handleClearAnnouncement() {
    if (announcementBusy) return;
    setAnnouncementBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/announcement',
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        onShareToast('Could not clear announcement.');
        return;
      }
      setAnnouncementInput('');
      setStats((prev) => (prev ? { ...prev, activeAnnouncement: null } : prev));
      onShareToast('Home announcement cleared.');
    } catch {
      onShareToast('Network error. Please tap to retry.');
    } finally {
      setAnnouncementBusy(false);
    }
  }

  const loadRecentPostsForSponsor = useCallback(async () => {
    setPostsLoading(true);
    try {
      const res = await fetchWithTimeout(
        '/api/posts?limit=20',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.posts)) {
        setRecentPosts(data.posts as Post[]);
        setPostsLoaded(true);
      } else {
        onShareToast('Could not load recent posts.');
      }
    } catch {
      onShareToast('Network error. Tap to retry.');
    } finally {
      setPostsLoading(false);
    }
  }, [token, onShareToast]);

  async function handleToggleSponsoredPost(postId: string, nextSponsored: boolean) {
    if (sponsorBusyId) return;
    setSponsorBusyId(postId);
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(postId)}/sponsor`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ isSponsored: nextSponsored }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not update advert status.');
        return;
      }
      setRecentPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, isSponsored: nextSponsored } : p)),
      );
      onShareToast(
        nextSponsored
          ? 'Post approved as Sponsored advert.'
          : 'Sponsored label removed from post.',
      );
    } catch {
      onShareToast('Network error. Please tap to retry.');
    } finally {
      setSponsorBusyId(null);
    }
  }

  const filteredSponsorPosts = useMemo(() => {
    const q = sponsoredSearch.trim().toLowerCase();
    if (!q) return recentPosts;
    return recentPosts.filter((p) =>
      `${p.author.fullName} ${p.author.nickname} ${p.caption}`.toLowerCase().includes(q),
    );
  }, [recentPosts, sponsoredSearch]);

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
        <div className="p-4 space-y-4" aria-label="Loading Owner Dashboard">
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div
                key={idx}
                className="h-24 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse"
              />
            ))}
          </div>
          <div className="h-28 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
        </div>
      ) : error || !stats ? (
        <div className="py-12 px-6 text-center space-y-3">
          <p role="alert" className="text-sm font-bold text-red-600">
            {error || 'Owner access required. Tap to retry.'}
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => loadStats(false)}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={15} />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] text-sm font-semibold cursor-pointer"
            >
              Go Back
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-5">
          {/* Real-Time Metrics Grid (All Cards Tappable) */}
          <div className="grid grid-cols-2 gap-3">
            {/* Visits Today */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('visits')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>

            {/* Online Now (with purple live dot) */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('online')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
              <div className="flex items-center justify-between text-[#6D28D9] dark:text-[#C4B5FD]">
                <span className="text-xs font-bold inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-3 rounded-full bg-[#A855F7] border-2 border-white shrink-0"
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>

            {/* Total Users */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('totalUsers')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>

            {/* New Users Today */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('newUsers')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>

            {/* Total Posts Today */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('postsToday')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>

            {/* Marketplace Items Today */}
            <button
              type="button"
              onClick={() => handleOpenStatCard('marketToday')}
              className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] hover:border-[#6D28D9]/70 bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-1 active:scale-[0.97] transition-all duration-150 cursor-pointer"
            >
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
              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] pt-0.5">
                Tap to view &gt;
              </p>
            </button>
          </div>

          {/* Most Active Department (Tappable) */}
          <button
            type="button"
            onClick={() => handleOpenStatCard('activeDepartments')}
            className="w-full text-left rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] hover:border-[#6D28D9]/70 bg-[#F5F3FF] dark:bg-[#231B36] p-4 flex items-center justify-between gap-3 active:scale-[0.98] transition-all duration-150 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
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
            <span className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 whitespace-nowrap">
              Tap to view &gt;
            </span>
          </button>

          {/* Home Announcement Banner Manager */}
          <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Megaphone size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                  Home Announcement Banner
                </h2>
              </div>
              {stats.activeAnnouncement && (
                <span className="px-2 py-0.5 rounded bg-[#6D28D9] text-white text-[10px] font-bold uppercase">
                  Active
                </span>
              )}
            </div>
            <textarea
              rows={2}
              maxLength={400}
              value={announcementInput}
              onChange={(e) => setAnnouncementInput(e.target.value)}
              placeholder="Write a campus announcement to pin near the top of Home Feed..."
              className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] p-3 text-base text-[#111111] dark:text-white placeholder:text-[#6B5F7A] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={announcementBusy || announcementInput.trim().length === 0}
                onClick={() => void handleSaveAnnouncement()}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {announcementBusy ? 'Saving...' : 'Publish Announcement'}
              </button>
              {stats.activeAnnouncement && (
                <button
                  type="button"
                  disabled={announcementBusy}
                  onClick={() => void handleClearAnnouncement()}
                  className="min-h-[42px] px-4 rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 text-xs font-bold cursor-pointer"
                >
                  Clear Banner
                </button>
              )}
            </div>
          </div>

          {/* In-App Advert Requests & Settings */}
          {onOpenAdvertRequests && (
            <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#7C3AED] text-white p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <Megaphone size={19} />
                </span>
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-bold truncate">
                    Advert Requests
                  </h2>
                  <p className="text-[11px] text-white/90">
                    Review banner adverts, payment proofs, prices &amp; bank details.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAdvertRequests}
                className="min-h-[40px] px-4 rounded-xl bg-white text-[#6D28D9] hover:bg-[#F5F3FF] text-xs font-extrabold shrink-0 cursor-pointer"
              >
                Open
              </button>
            </div>
          )}

          {/* Sponsored Adverts Approval Manager */}
          <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Tag size={18} className="text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-[#111111] dark:text-white truncate">
                    Sponsored Posts
                  </h2>
                  <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                    Toggle a purple Sponsored label on regular student posts.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={postsLoading}
                onClick={() => void loadRecentPostsForSponsor()}
                className="min-h-[38px] px-3 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                {postsLoading ? 'Loading...' : postsLoaded ? 'Refresh' : 'Load Posts'}
              </button>
            </div>

            {postsLoaded && (
              <>
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B5F7A]"
                  />
                  <input
                    type="text"
                    value={sponsoredSearch}
                    onChange={(e) => setSponsoredSearch(e.target.value)}
                    placeholder="Filter by author or caption..."
                    className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-sm text-[#111111] dark:text-white placeholder:text-[#6B5F7A] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                  />
                </div>

                {filteredSponsorPosts.length === 0 ? (
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] text-center py-4">
                    No matching posts found.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                    {filteredSponsorPosts.map((post) => {
                      const busy = sponsorBusyId === post.id;
                      return (
                        <div
                          key={post.id}
                          className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-3 flex items-center justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              src={post.author.profilePhoto}
                              alt={post.author.fullName}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                                  {post.author.fullName}
                                </p>
                                {post.isSponsored && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-[#7C3AED] text-white text-[9px] font-bold shrink-0">
                                    Sponsored
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                                {post.caption || (post.type === 'video' ? 'Video post' : 'Photo post')}
                              </p>
                              <p className="text-[10px] text-[#6B5F7A]">
                                {formatRelativeTime(post.createdAt)}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleSponsoredPost(post.id, !post.isSponsored)}
                            className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-60 ${
                              post.isSponsored
                                ? 'border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD]'
                                : 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white'
                            }`}
                          >
                            {busy
                              ? 'Saving...'
                              : post.isSponsored
                                ? 'Remove Sponsored'
                                : 'Approve Sponsored'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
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
                          <ProgressiveImage
                            src={req.item.mediaUrls[0]}
                            alt={req.item.title}
                            containerClassName="w-14 h-14 rounded-lg shrink-0"
                            className="w-full h-full object-cover"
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
                            <ProgressiveImage
                              src={req.receiptUrl}
                              alt="Transfer receipt"
                              containerClassName="w-16 h-16 rounded-xl border border-[#DDD6FE] shrink-0"
                              className="w-full h-full object-cover"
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

          {/* Artist Meet (Singers Only) Applications & Approvals */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <Mic size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Artist Meet - Singer Applications ({(stats.singerApplications || []).length})
              </h2>
            </div>

            {(stats.singerApplications || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No singer applications yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(stats.singerApplications || []).map((singer) => (
                  <div
                    key={singer.userId}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(singer.userId)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <Avatar
                          src={singer.user.profilePhoto}
                          alt={singer.stageName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate hover:underline">
                            {singer.stageName} ({singer.user.fullName} · @{singer.user.nickname})
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {singer.genres.join(', ')} · {singer.vocalType} · {singer.location}
                          </p>
                        </div>
                      </button>

                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                          singer.approvalStatus === 'approved'
                            ? singer.isDisabled
                              ? 'bg-zinc-600 text-white'
                              : 'bg-[#7C3AED] text-white'
                            : singer.approvalStatus === 'rejected'
                              ? 'bg-red-600 text-white'
                              : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                        }`}
                      >
                        {singer.isDisabled ? 'disabled' : singer.approvalStatus}
                      </span>
                    </div>

                    <p className="text-xs text-[#111111] dark:text-zinc-200 break-words">
                      {singer.bio}
                    </p>

                    {singer.sampleSongUrl && (
                      <div className="rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] p-2 space-y-1">
                        <p className="text-[11px] font-bold text-[#5B21B6] dark:text-[#C4B5FD] truncate">
                          Sample Song: {singer.sampleSongTitle}
                        </p>
                        <audio controls preload="none" src={singer.sampleSongUrl} className="w-full h-9" />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {singer.approvalStatus !== 'approved' && (
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_singer_${singer.userId}`}
                          onClick={() => void handleReviewSinger(singer.userId, 'approve')}
                          className="flex-1 min-h-[38px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Check size={14} />
                          <span>Approve Singer</span>
                        </button>
                      )}

                      {singer.approvalStatus === 'pending' && (
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_singer_${singer.userId}`}
                          onClick={() => void handleReviewSinger(singer.userId, 'reject')}
                          className="flex-1 min-h-[38px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] disabled:opacity-50 text-red-600 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <X size={14} />
                          <span>Reject</span>
                        </button>
                      )}

                      {singer.approvalStatus === 'approved' && (
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_singer_${singer.userId}`}
                          onClick={() =>
                            void handleReviewSinger(
                              singer.userId,
                              singer.isDisabled ? 'enable' : 'disable',
                            )
                          }
                          className={`flex-1 min-h-[38px] rounded-xl text-xs font-bold cursor-pointer ${
                            singer.isDisabled
                              ? 'bg-[#6D28D9] text-white'
                              : 'border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600'
                          }`}
                        >
                          {singer.isDisabled ? 'Enable Singer' : 'Hide Singer'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Artist Meet Boost Requests */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <Flame size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Artist Boost Requests ({(stats.artistBoostRequests || []).length})
              </h2>
            </div>

            {(stats.artistBoostRequests || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No Artist Boost requests yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(stats.artistBoostRequests || []).map((req) => (
                  <div
                    key={req.id}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(req.artist.id)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <Avatar src={req.artist.profilePhoto} alt={req.artist.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate hover:underline">
                            {req.artist.fullName} (@{req.artist.nickname})
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {req.postTitle} · {req.postSkill} · {formatRelativeTime(req.createdAt)}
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

                    {req.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_boost_${req.id}`}
                          onClick={() => void handleReviewArtistBoost(req.id, 'approve')}
                          className="flex-1 min-h-[38px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Check size={14} />
                          <span>Approve 24h Featured</span>
                        </button>
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_boost_${req.id}`}
                          onClick={() => void handleReviewArtistBoost(req.id, 'reject')}
                          className="flex-1 min-h-[38px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <X size={14} />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Artist Verification Requests */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <BadgeCheck size={18} className="text-blue-600" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Verified Artist Applications ({(stats.artistVerificationRequests || []).length})
              </h2>
            </div>

            {(stats.artistVerificationRequests || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No Artist Verification applications yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(stats.artistVerificationRequests || []).map((req) => (
                  <div
                    key={req.id}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(req.artist.id)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <Avatar src={req.artist.profilePhoto} alt={req.artist.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate hover:underline">
                            {req.artist.fullName} (@{req.artist.nickname})
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            Skill: {req.skill} · {formatRelativeTime(req.createdAt)}
                          </p>
                        </div>
                      </button>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                          req.status === 'approved'
                            ? 'bg-blue-600 text-white'
                            : req.status === 'rejected'
                              ? 'bg-red-600 text-white'
                              : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>

                    {req.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_verify_${req.id}`}
                          onClick={() => void handleReviewArtistVerify(req.id, 'approve')}
                          className="flex-1 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Check size={14} />
                          <span>Verify Artist</span>
                        </button>
                        <button
                          type="button"
                          disabled={reviewBusyId === `am_verify_${req.id}`}
                          onClick={() => void handleReviewArtistVerify(req.id, 'reject')}
                          className="flex-1 min-h-[38px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <X size={14} />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Artist Meet Work Posts Moderation */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <Palette size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Artist Meet Posts ({(stats.artistPosts || []).length})
              </h2>
            </div>

            {(stats.artistPosts || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No Artist Meet work posts yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(stats.artistPosts || []).slice(0, 20).map((post) => (
                  <div
                    key={post.id}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {post.mediaType === 'photo' && post.mediaUrls[0] ? (
                        <ProgressiveImage
                          src={post.mediaUrls[0]}
                          alt={post.title}
                          containerClassName="w-12 h-12 rounded-lg shrink-0"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                          <Palette size={16} />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                          {post.title} ({post.priceLabel})
                        </p>
                        <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                          {post.author.fullName} · {post.skill} · {formatRelativeTime(post.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={reviewBusyId === `am_post_${post.id}`}
                        onClick={() => void handleModerateArtistPost(post.id, 'approve')}
                        aria-label="Approve post"
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check size={13} />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={reviewBusyId === `am_post_${post.id}`}
                        onClick={() => void handleModerateArtistPost(post.id, 'delete')}
                        aria-label="Delete post"
                        className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Artist Accounts Control (Turn Off / Enable) */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <Power size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Artist Accounts ({(stats.artistAccounts || []).length})
              </h2>
            </div>

            {(stats.artistAccounts || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No registered artists yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {(stats.artistAccounts || []).map((artist) => (
                  <div
                    key={artist.userId}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfile(artist.userId)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <Avatar src={artist.user.profilePhoto} alt={artist.user.fullName} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#111111] dark:text-white flex items-center gap-1 truncate hover:underline">
                          <span className="truncate">{artist.stageName || artist.user.fullName}</span>
                          {artist.isVerified && <BadgeCheck size={13} className="text-blue-600 shrink-0" />}
                        </p>
                        <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                          {artist.primarySkill || 'Artist'} · {artist.postsCount} posts
                          {artist.isDisabled ? ' · Turned Off' : ''}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={reviewBusyId === `am_artist_${artist.userId}`}
                      onClick={() => void handleToggleArtistAccount(artist.userId, !artist.isDisabled)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold cursor-pointer shrink-0 ${
                        artist.isDisabled
                          ? 'bg-[#6D28D9] text-white'
                          : 'border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600'
                      }`}
                    >
                      {artist.isDisabled ? 'Enable Artist' : 'Turn Off Artist'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* User Suggestions & Bug Reports (Owner Private Inbox) */}
          <div className="space-y-3 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
            <div className="flex items-center gap-2">
              <Lightbulb size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Suggestions & Bug Reports ({(stats.suggestions || []).length})
              </h2>
            </div>

            {(stats.suggestions || []).length === 0 ? (
              <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-6 text-center">
                <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No user suggestions or bug reports yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(stats.suggestions || []).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(item.user.id)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <Avatar src={item.user.profilePhoto} alt={item.user.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate hover:underline">
                            {item.user.fullName} (@{item.user.nickname})
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {item.user.department} - {item.user.level} ·{' '}
                            {formatRelativeTime(item.createdAt)}
                          </p>
                        </div>
                      </button>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1 shrink-0 ${
                          item.category === 'bug'
                            ? 'bg-red-600 text-white'
                            : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                        }`}
                      >
                        {item.category === 'bug' ? <Bug size={11} /> : <Lightbulb size={11} />}
                        <span>{item.category === 'bug' ? 'Bug' : 'Feature'}</span>
                      </span>
                    </div>

                    <p className="text-xs text-[#111111] dark:text-white whitespace-pre-wrap break-words leading-relaxed">
                      {item.message}
                    </p>

                    {item.screenshotUrl && (
                      <button
                        type="button"
                        onClick={() => setReceiptViewerImages([item.screenshotUrl!])}
                        className="inline-flex items-center gap-2 text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] cursor-pointer"
                      >
                        <ProgressiveImage
                          src={item.screenshotUrl}
                          alt="User report screenshot"
                          containerClassName="w-16 h-16 rounded-xl border border-[#DDD6FE] shrink-0"
                          className="w-full h-full object-cover"
                        />
                        <span className="underline">Tap to view screenshot</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* STAT CARD DETAIL BOTTOM SHEET MODAL (selectedCard)               */}
      {/* ================================================================= */}
      {selectedCard && (
        <div
          onClick={() => setSelectedCard(null)}
          role="dialog"
          aria-modal="true"
          aria-label={CARD_MODAL_META[selectedCard].title}
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden shadow-2xl"
          >
            {/* Mobile Sheet Drag Handle */}
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
              <span className="w-10 h-1 rounded-full bg-[#DDD6FE] dark:bg-[#34294D]" />
            </div>

            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529]">
              <div className="min-w-0">
                <h2 className="font-display text-base font-extrabold text-[#111111] dark:text-white truncate">
                  {CARD_MODAL_META[selectedCard].title}
                </h2>
                <p className="text-[11px] font-semibold text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                  {CARD_MODAL_META[selectedCard].subtitle}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadCardDetail(selectedCard)}
                  aria-label="Refresh list"
                  className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE] dark:hover:bg-[#231B36] cursor-pointer"
                >
                  <RefreshCw size={15} className={detailLoading ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCard(null)}
                  aria-label="Close"
                  className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#EDE9FE] dark:hover:bg-[#231B36] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Search / Department Filters for Visits & Total Users */}
            {(selectedCard === 'visits' || selectedCard === 'totalUsers') && (
              <div className="px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] space-y-2">
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6D28D9]/70 dark:text-[#C4B5FD]/70 pointer-events-none"
                  />
                  <input
                    type="search"
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    placeholder={
                      selectedCard === 'visits'
                        ? 'Search visitor name or department...'
                        : 'Search users by name, nickname, or department...'
                    }
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-sm text-[#111111] dark:text-white placeholder:text-[#6B6180]"
                  />
                </div>

                {selectedCard === 'totalUsers' && (
                  <select
                    value={detailDepartment}
                    onChange={(e) => setDetailDepartment(e.target.value)}
                    aria-label="Filter by department"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-bold text-[#111111] dark:text-white"
                  >
                    <option value="All">All Departments</option>
                    {departmentFilterOptions.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Modal Scrollable List Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {detailLoading && !detailData[selectedCard] ? (
                <div className="space-y-2.5" aria-label="Loading details">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-16 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse"
                    />
                  ))}
                </div>
              ) : detailError && !detailData[selectedCard] ? (
                <div className="py-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#4B4458] dark:text-[#B8AECB]">
                    {detailError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadCardDetail(selectedCard)}
                    className="min-h-[40px] px-5 rounded-xl bg-[#6D28D9] text-white text-xs font-bold cursor-pointer"
                  >
                    Tap to retry
                  </button>
                </div>
              ) : selectedCard === 'visits' ? (
                filteredVisits.length === 0 ? (
                  <p className="py-10 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                    {detailSearch.trim()
                      ? 'No visitors match that search.'
                      : 'No visits recorded today yet.'}
                  </p>
                ) : (
                  filteredVisits.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenProfile(v.userId);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar src={v.profilePhoto} alt={v.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {v.fullName}
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {v.department}
                            {v.level ? ` - ${v.level}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 text-right tabular-nums">
                        {formatClockTime(v.visitedAt) || formatRelativeTime(v.visitedAt)}
                      </span>
                    </button>
                  ))
                )
              ) : selectedCard === 'online' ? (
                (detailData.online || []).length === 0 ? (
                  <p className="py-10 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                    No users online right now.
                  </p>
                ) : (
                  (detailData.online || []).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenProfile(u.id);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full bg-[#A855F7] border-2 border-white shrink-0"
                          aria-hidden="true"
                        />
                        <Avatar src={u.profilePhoto} alt={u.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {u.fullName}
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {u.department}
                            {u.level ? ` - ${u.level}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-[#EDE9FE] text-[#7C3AED] dark:bg-[#2A2A30] dark:text-[#A855F7] text-[10px] font-bold shrink-0">
                        {formatOnlineStatusLabel(u.lastSeenAt)}
                      </span>
                    </button>
                  ))
                )
              ) : selectedCard === 'totalUsers' ? (
                filteredTotalUsers.length === 0 ? (
                  <p className="py-10 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                    No registered users match this filter.
                  </p>
                ) : (
                  filteredTotalUsers.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenProfile(u.id);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar src={u.profilePhoto} alt={u.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {u.fullName} (@{u.nickname})
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {u.department}
                            {u.level ? ` - ${u.level}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] text-[#5B21B6] dark:text-[#C4B5FD] font-semibold shrink-0">
                        {formatRelativeTime(u.createdAt)}
                      </span>
                    </button>
                  ))
                )
              ) : selectedCard === 'newUsers' ? (
                (detailData.newUsers || []).length === 0 ? (
                  <p className="py-10 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                    No new users joined today yet.
                  </p>
                ) : (
                  (detailData.newUsers || []).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenProfile(u.id);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar src={u.profilePhoto} alt={u.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {u.fullName}
                          </p>
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                            {u.department}
                            {u.level ? ` - ${u.level}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 tabular-nums">
                        {formatClockTime(u.createdAt) || formatRelativeTime(u.createdAt)}
                      </span>
                    </button>
                  ))
                )
              ) : selectedCard === 'postsToday' ? (
                (detailData.postsToday || []).length === 0 ? (
                  <p className="py-10 text-center text-sm font-bold text-[#4B4458] dark:text-[#B8AECB]">
                    No posts today yet
                  </p>
                ) : (
                  (detailData.postsToday || []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenProfile(p.userId);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 space-y-2 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar src={p.author.profilePhoto} alt={p.author.fullName} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                              {p.author.fullName}
                            </p>
                            <p className="text-[10px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                              {p.author.department}
                            </p>
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 tabular-nums">
                          {formatClockTime(p.createdAt) || formatRelativeTime(p.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        {p.mediaUrl && p.type === 'photo' && (
                          <ProgressiveImage
                            src={p.mediaUrl}
                            alt={p.previewText}
                            containerClassName="w-12 h-12 rounded-lg shrink-0"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <p className="text-xs text-[#111111] dark:text-zinc-200 line-clamp-2 break-words">
                          {p.previewText}
                        </p>
                      </div>
                    </button>
                  ))
                )
              ) : selectedCard === 'marketToday' ? (
                (detailData.marketToday || []).length === 0 ? (
                  <p className="py-10 text-center text-sm font-bold text-[#4B4458] dark:text-[#B8AECB]">
                    No market items today yet
                  </p>
                ) : (
                  (detailData.marketToday || []).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedCard(null);
                        onOpenMarketItem(item.id);
                      }}
                      className="w-full text-left rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] hover:border-[#6D28D9]/50 p-3 flex items-center gap-3 cursor-pointer"
                    >
                      {item.imageUrl && item.mediaType === 'photo' ? (
                        <ProgressiveImage
                          src={item.imageUrl}
                          alt={item.title}
                          containerClassName="w-14 h-14 rounded-xl shrink-0"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                          <ShoppingBag size={18} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-extrabold text-[#111111] dark:text-white truncate">
                          {item.title}
                        </p>
                        <p className="text-xs font-extrabold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                          ₦{item.priceNgn.toLocaleString('en-NG')}
                        </p>
                        <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                          Seller: {item.sellerName}
                        </p>
                      </div>
                    </button>
                  ))
                )
              ) : (detailData.activeDepartments || []).length === 0 ? (
                <p className="py-10 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No department visits recorded yet today.
                </p>
              ) : (
                (detailData.activeDepartments || []).map((dept, index) => (
                  <div
                    key={`${dept.department}-${dept.level}`}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-xl text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums ${
                          index === 0
                            ? 'bg-[#6D28D9] text-white'
                            : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                        }`}
                      >
                        #{index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#111111] dark:text-white truncate">
                          {dept.department}
                        </p>
                        {dept.level && (
                          <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                            {dept.level}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-extrabold shrink-0 tabular-nums">
                      {dept.visits} {dept.visits === 1 ? 'visit' : 'visits'}
                    </span>
                  </div>
                ))
              )}
            </div>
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
