import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  Bookmark,
  Copy,
  ExternalLink,
  Eye,
  Heart,
  MessageCircle,
  MoreVertical,
  Repeat2,
  Send,
  Share2,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { ActiveAdvert, AdvertComment } from '../types';
import { resolveSafeAdvertLink } from '../utils/adverts';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal, PostVideoPlayer } from './MediaViewer';

interface SponsoredAdvertCardProps {
  advert: ActiveAdvert;
  token: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  onOpenProfile: (userId: string) => void;
  onShareToast: (message: string) => void;
  onAdvertUpdated?: (updated: ActiveAdvert) => void;
}

function formatCompactCount(count: number): string {
  const safe = Math.max(0, Math.floor(count || 0));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (safe >= 10_000) return `${Math.round(safe / 1_000)}K`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(safe);
}

export function SponsoredAdvertCard({
  advert,
  token,
  currentUserId,
  currentUserIsOwner,
  onOpenProfile,
  onShareToast,
  onAdvertUpdated,
}: SponsoredAdvertCardProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);

  const [liked, setLiked] = useState(advert.likedByMe);
  const [likesCount, setLikesCount] = useState(advert.likesCount);
  const [comments, setComments] = useState<AdvertComment[]>(advert.comments ?? []);
  const [commentsCount, setCommentsCount] = useState(advert.commentsCount ?? 0);
  const [sharesCount, setSharesCount] = useState(advert.sharesCount ?? 0);
  const [reposted, setReposted] = useState(advert.repostedByMe ?? false);
  const [repostsCount, setRepostsCount] = useState(advert.repostsCount ?? 0);
  const [bookmarked, setBookmarked] = useState(advert.bookmarkedByMe ?? false);
  const [bookmarksCount, setBookmarksCount] = useState(advert.bookmarksCount ?? 0);
  const [viewsCount, setViewsCount] = useState(advert.viewsCount ?? 0);

  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likeBusy, setLikeBusy] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [repostBusy, setRepostBusy] = useState(false);
  const [heartBursts, setHeartBursts] = useState<Array<{ id: number; x: number; y: number }>>([]);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const shareMenuRef = useRef<HTMLDivElement | null>(null);
  const mediaContainerRef = useRef<HTMLDivElement | null>(null);
  const burstIdRef = useRef(0);
  const viewRecordedRef = useRef<string | null>(null);
  const lastTapRef = useRef<number>(0);

  const safeLink = resolveSafeAdvertLink(advert.contactLink);
  const advertiserName = advert.author?.fullName || advert.brandName;
  const advertiserPhoto = advert.author?.profilePhoto ?? null;

  // Keep local state in sync when parent refreshes
  useEffect(() => {
    setLiked(advert.likedByMe);
    setLikesCount(advert.likesCount);
    setComments(advert.comments ?? []);
    setCommentsCount(advert.commentsCount ?? 0);
    setSharesCount(advert.sharesCount ?? 0);
    setReposted(advert.repostedByMe ?? false);
    setRepostsCount(advert.repostsCount ?? 0);
    setBookmarked(advert.bookmarkedByMe ?? false);
    setBookmarksCount(advert.bookmarksCount ?? 0);
    setViewsCount(advert.viewsCount ?? 0);
  }, [advert]);

  // Record view once per advert session
  useEffect(() => {
    if (viewRecordedRef.current === advert.id) return;
    viewRecordedRef.current = advert.id;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/adverts/${encodeURIComponent(advert.id)}/view`,
          {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && typeof data.viewsCount === 'number') {
          setViewsCount(data.viewsCount);
        }
      } catch {
        // Ignore view tracking error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [advert.id, token]);

  // Close dropdown menus on outside click
  useEffect(() => {
    if (!menuOpen && !shareMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (shareMenuOpen && shareMenuRef.current && !shareMenuRef.current.contains(e.target as Node)) {
        setShareMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen, shareMenuOpen]);

  function emitPatch(patch: Partial<ActiveAdvert>) {
    onAdvertUpdated?.({
      ...advert,
      likedByMe: liked,
      likesCount,
      comments,
      commentsCount,
      sharesCount,
      repostedByMe: reposted,
      repostsCount,
      bookmarkedByMe: bookmarked,
      bookmarksCount,
      viewsCount,
      ...patch,
    });
  }

  async function handleToggleLike() {
    if (likeBusy) return;
    const prevLiked = liked;
    const prevCount = likesCount;
    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

    setLiked(nextLiked);
    setLikesCount(nextCount);
    setLikeBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        setLiked(data.liked);
        setLikesCount(data.likesCount);
        emitPatch({ likedByMe: data.liked, likesCount: data.likesCount });
      } else {
        setLiked(prevLiked);
        setLikesCount(prevCount);
        onShareToast('Could not update like. Try again.');
      }
    } catch {
      setLiked(prevLiked);
      setLikesCount(prevCount);
      onShareToast('Network error. Could not update like.');
    } finally {
      setLikeBusy(false);
    }
  }

  function triggerHeartBurst(clientX: number, clientY: number) {
    const rect = mediaContainerRef.current?.getBoundingClientRect();
    const x = rect ? clientX - rect.left : 150;
    const y = rect ? clientY - rect.top : 150;
    const id = ++burstIdRef.current;
    setHeartBursts((prev) => [...prev, { id, x, y }]);
    window.setTimeout(() => {
      setHeartBursts((prev) => prev.filter((b) => b.id !== id));
    }, 800);
    if (!liked) {
      void handleToggleLike();
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || commentBusy) return;
    setCommentBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/comments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content: trimmed }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not post comment.');
        return;
      }
      const nextComments = [...comments, data.comment as AdvertComment];
      const nextCount = typeof data.commentsCount === 'number' ? data.commentsCount : nextComments.length;
      setComments(nextComments);
      setCommentsCount(nextCount);
      setCommentText('');
      emitPatch({ comments: nextComments, commentsCount: nextCount });
    } catch {
      onShareToast('Network error. Could not post comment.');
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (deletingCommentId) return;
    setDeletingCommentId(commentId);
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast('Could not delete comment.');
        return;
      }
      const nextComments = Array.isArray(data.comments)
        ? (data.comments as AdvertComment[])
        : comments.filter((c) => c.id !== commentId);
      const nextCount = typeof data.commentsCount === 'number' ? data.commentsCount : nextComments.length;
      setComments(nextComments);
      setCommentsCount(nextCount);
      emitPatch({ comments: nextComments, commentsCount: nextCount });
    } catch {
      onShareToast('Network error. Could not delete comment.');
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function handleToggleBookmark() {
    if (bookmarkBusy) return;
    const prev = bookmarked;
    const prevCount = bookmarksCount;
    setBookmarked(!prev);
    setBookmarksCount(!prev ? prevCount + 1 : Math.max(0, prevCount - 1));
    setBookmarkBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/bookmark`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.bookmarked === 'boolean') {
        setBookmarked(data.bookmarked);
        setBookmarksCount(typeof data.bookmarksCount === 'number' ? data.bookmarksCount : prevCount);
        emitPatch({
          bookmarkedByMe: data.bookmarked,
          bookmarksCount: typeof data.bookmarksCount === 'number' ? data.bookmarksCount : prevCount,
        });
        onShareToast(data.bookmarked ? 'Saved advert.' : 'Removed from saved.');
      } else {
        setBookmarked(prev);
        setBookmarksCount(prevCount);
      }
    } catch {
      setBookmarked(prev);
      setBookmarksCount(prevCount);
    } finally {
      setBookmarkBusy(false);
    }
  }

  async function handleToggleRepost() {
    if (repostBusy) return;
    setShareMenuOpen(false);
    const prev = reposted;
    const prevCount = repostsCount;
    setReposted(!prev);
    setRepostsCount(!prev ? prevCount + 1 : Math.max(0, prevCount - 1));
    setRepostBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/repost`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.reposted === 'boolean') {
        setReposted(data.reposted);
        setRepostsCount(typeof data.repostsCount === 'number' ? data.repostsCount : prevCount);
        emitPatch({
          repostedByMe: data.reposted,
          repostsCount: typeof data.repostsCount === 'number' ? data.repostsCount : prevCount,
        });
        onShareToast(data.reposted ? 'Reposted advert.' : 'Removed repost.');
      } else {
        setReposted(prev);
        setRepostsCount(prevCount);
      }
    } catch {
      setReposted(prev);
      setRepostsCount(prevCount);
    } finally {
      setRepostBusy(false);
    }
  }

  async function incrementShareCount() {
    try {
      const res = await fetchWithTimeout(
        `/api/adverts/${encodeURIComponent(advert.id)}/share`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.sharesCount === 'number') {
        setSharesCount(data.sharesCount);
        emitPatch({ sharesCount: data.sharesCount });
      }
    } catch {
      // Non-blocking
    }
  }

  async function handleCopyAdvertLink() {
    setMenuOpen(false);
    setShareMenuOpen(false);
    const linkToCopy = safeLink?.href || window.location.href;
    try {
      await navigator.clipboard.writeText(linkToCopy);
      onShareToast('Link copied.');
      await incrementShareCount();
    } catch {
      onShareToast('Could not copy link.');
    }
  }

  async function handleNativeShare() {
    setShareMenuOpen(false);
    const shareUrl = safeLink?.href || window.location.href;
    const shareText = `${advert.brandName} — ${advert.description}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: advert.brandName,
          text: shareText,
          url: shareUrl,
        });
        await incrementShareCount();
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      onShareToast('Link copied.');
      await incrementShareCount();
    } catch {
      // User cancelled share dialog — do not count as a share
    }
  }

  return (
    <>
      <article className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200 dark:border-[#262332] overflow-hidden">
        {/* Top Post Header — REAL Advertiser Photo + Name + SPONSORED / ADVERT + Badge + 3-dots */}
        <div className="px-3.5 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              src={advertiserPhoto}
              alt={advertiserName}
              size="md"
              onClick={() => onOpenProfile(advert.userId)}
            />
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onOpenProfile(advert.userId)}
                className="flex items-center gap-1 text-left max-w-full cursor-pointer group"
              >
                <span className="text-sm font-bold text-zinc-900 dark:text-white truncate group-hover:underline">
                  {advertiserName}
                </span>
                {advert.author?.isOwner && (
                  <BadgeCheck size={14} className="text-[#7C3AED] shrink-0" />
                )}
              </button>
              <p className="text-[10px] font-extrabold text-[#7C3AED] dark:text-[#C4B5FD] uppercase tracking-wider leading-tight">
                SPONSORED / ADVERT
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="px-2.5 py-1 rounded-full bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#6D28D9] dark:text-[#C4B5FD] text-[10px] font-bold capitalize">
              {advert.advertType}
            </span>

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="Advert options"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-300 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] cursor-pointer"
              >
                <MoreVertical size={18} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-10 z-30 w-48 bg-white dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] rounded-xl shadow-lg py-1 overflow-hidden"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setDetailOpen(true);
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <ExternalLink size={14} className="text-[#7C3AED]" />
                    <span>View Advert Details</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenProfile(advert.userId);
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <UserIcon size={14} className="text-[#7C3AED]" />
                    <span>View Advertiser Profile</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleCopyAdvertLink()}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Copy size={14} className="text-zinc-500 dark:text-zinc-400" />
                    <span>Copy Link</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Media Body — Matches PostCard + Tap opens Advert Details + Double-tap likes */}
        <div
          ref={mediaContainerRef}
          onDoubleClick={(e) => triggerHeartBurst(e.clientX, e.clientY)}
          onTouchEnd={(e) => {
            const touch = e.changedTouches?.[0];
            if (!touch) return;
            const now = Date.now();
            if (now - lastTapRef.current < 280) {
              triggerHeartBurst(touch.clientX, touch.clientY);
              lastTapRef.current = 0;
            } else {
              lastTapRef.current = now;
            }
          }}
          className="relative border-y border-zinc-100 dark:border-[#221F2D] bg-black overflow-hidden"
        >
          {advert.bannerMediaType === 'video' ? (
            <PostVideoPlayer
              src={advert.bannerUrl}
              aspectClass="aspect-[4/5] w-full max-h-[580px]"
            />
          ) : (
            <button
              type="button"
              onClick={() => setDetailOpen(true)}
              className="w-full block cursor-pointer"
              aria-label={`Open advert details for ${advert.brandName}`}
            >
              <img
                src={advert.bannerUrl}
                alt={advert.description || `${advertiserName} advert`}
                className="w-full aspect-[4/5] max-h-[580px] object-cover"
              />
            </button>
          )}

          {/* Animated Double-Tap Purple Heart Burst */}
          {heartBursts.map((burst) => (
            <span
              key={burst.id}
              aria-hidden="true"
              style={{ left: burst.x, top: burst.y }}
              className="fyp-heart-burst pointer-events-none absolute z-30"
            >
              <Heart
                size={96}
                className="fill-[#A855F7] text-[#A855F7] drop-shadow-[0_6px_24px_rgba(168,85,247,0.65)]"
              />
            </span>
          ))}
        </div>

        {/* Action Row — Exact PostCard Style: Like, Comment, Share/Repost, Views ... Bookmark */}
        <div className="px-2.5 pt-1.5 pb-1 flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 flex-wrap">
            {/* Heart Like */}
            <button
              type="button"
              onClick={() => void handleToggleLike()}
              disabled={likeBusy}
              aria-label={liked ? 'Unlike advert' : 'Like advert'}
              aria-pressed={liked}
              className="min-h-[40px] px-2 flex items-center gap-1 rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-transform active:scale-90 cursor-pointer"
            >
              <Heart
                size={22}
                strokeWidth={liked ? 0 : 2}
                className={
                  liked ? 'fill-[#A855F7] text-[#A855F7]' : 'text-zinc-800 dark:text-zinc-200'
                }
              />
              {likesCount > 0 && (
                <span className="text-xs font-bold tabular-nums">
                  {formatCompactCount(likesCount)}
                </span>
              )}
            </button>

            {/* Comment */}
            <button
              type="button"
              onClick={() => setCommentsOpen((prev) => !prev)}
              aria-label="Open advert comments"
              aria-expanded={commentsOpen}
              className="min-h-[40px] px-2 flex items-center gap-1 rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-colors cursor-pointer"
            >
              <MessageCircle size={21} strokeWidth={2} />
              {commentsCount > 0 && (
                <span className="text-xs font-bold tabular-nums">
                  {formatCompactCount(commentsCount)}
                </span>
              )}
            </button>

            {/* Share / Repost Menu */}
            <div className="relative" ref={shareMenuRef}>
              <button
                type="button"
                onClick={() => setShareMenuOpen((prev) => !prev)}
                aria-label="Share advert"
                className="min-h-[40px] px-2 flex items-center gap-1 rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-colors cursor-pointer"
              >
                <Share2 size={20} strokeWidth={2} />
                {sharesCount + repostsCount > 0 && (
                  <span className="text-xs font-bold tabular-nums">
                    {formatCompactCount(sharesCount + repostsCount)}
                  </span>
                )}
              </button>

              {shareMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 bottom-11 z-30 w-44 bg-white dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] rounded-xl shadow-lg py-1 overflow-hidden"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={repostBusy}
                    onClick={() => void handleToggleRepost()}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2 text-left text-xs font-bold text-[#7C3AED] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Repeat2 size={15} />
                    <span>{reposted ? 'Unrepost' : 'Repost'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleCopyAdvertLink()}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Copy size={14} />
                    <span>Copy Link</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleNativeShare()}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Share2 size={14} />
                    <span>Share Options</span>
                  </button>
                </div>
              )}
            </div>

            {/* Views Count */}
            <div
              className="min-h-[40px] px-2 flex items-center gap-1 text-zinc-500 dark:text-zinc-400"
              aria-label={`${viewsCount} views`}
            >
              <Eye size={18} strokeWidth={2} />
              <span className="text-xs font-semibold tabular-nums">
                {viewsCount.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Save / Bookmark */}
          <button
            type="button"
            onClick={() => void handleToggleBookmark()}
            disabled={bookmarkBusy}
            aria-label={bookmarked ? 'Remove bookmark' : 'Save advert'}
            aria-pressed={bookmarked}
            className="min-w-[40px] min-h-[40px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-transform active:scale-90 cursor-pointer shrink-0"
          >
            <Bookmark
              size={22}
              strokeWidth={bookmarked ? 0 : 2}
              className={
                bookmarked
                  ? 'fill-[#A855F7] text-[#A855F7]'
                  : 'text-zinc-800 dark:text-zinc-200'
              }
            />
          </button>
        </div>

        {/* Caption + View Button */}
        <div className="px-4 pb-3 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm text-zinc-900 dark:text-zinc-100 leading-snug break-words">
              <button
                type="button"
                onClick={() => onOpenProfile(advert.userId)}
                className="font-bold mr-1.5 hover:underline cursor-pointer"
              >
                {advertiserName}
              </button>
              <span className="whitespace-pre-wrap">{advert.description}</span>
            </p>
            {commentsCount > 0 && !commentsOpen && (
              <button
                type="button"
                onClick={() => setCommentsOpen(true)}
                className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 hover:text-[#7C3AED] cursor-pointer"
              >
                View all {commentsCount} {commentsCount === 1 ? 'comment' : 'comments'}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDetailOpen(true)}
            className="min-h-[36px] px-3.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
          >
            <span>View</span>
            {safeLink && <ExternalLink size={12} />}
          </button>
        </div>

        {/* Inline Comments Section */}
        {commentsOpen && (
          <div className="border-t border-zinc-100 dark:border-[#221F2D] bg-[#FAF8FF] dark:bg-[#191424] px-4 py-3 space-y-3">
            {comments.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No comments yet. Be the first to comment!
              </p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {comments.map((c) => {
                  const canDelete =
                    c.userId === currentUserId ||
                    advert.userId === currentUserId ||
                    currentUserIsOwner;
                  return (
                    <div key={c.id} className="flex items-start gap-2">
                      <Avatar
                        src={c.author?.profilePhoto ?? null}
                        alt={c.author?.fullName || 'User'}
                        size="xs"
                        onClick={() => onOpenProfile(c.userId)}
                      />
                      <div className="min-w-0 flex-1 bg-white dark:bg-[#14121B] border border-[#EDE9FE] dark:border-[#2C2342] rounded-xl px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenProfile(c.userId)}
                            className="text-xs font-bold text-[#111111] dark:text-white truncate hover:underline cursor-pointer"
                          >
                            {c.author?.fullName || 'Student'}
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] text-zinc-400 tabular-nums">
                              {formatRelativeTime(c.createdAt)}
                            </span>
                            {canDelete && (
                              <button
                                type="button"
                                disabled={deletingCommentId === c.id}
                                onClick={() => void handleDeleteComment(c.id)}
                                aria-label="Delete comment"
                                className="text-zinc-400 hover:text-red-600 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-[#2E263D] dark:text-zinc-200 mt-0.5 break-words whitespace-pre-wrap">
                          {c.content}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={(e) => void handleAddComment(e)} className="flex items-center gap-2">
              <input
                type="text"
                maxLength={1000}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 h-10 px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#14121B] text-xs sm:text-sm text-[#111111] dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              />
              <button
                type="submit"
                disabled={commentBusy || !commentText.trim()}
                aria-label="Post comment"
                className="min-w-[40px] h-10 px-3 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white flex items-center justify-center cursor-pointer"
              >
                <Send size={15} />
              </button>
            </form>
          </div>
        )}
      </article>

      {/* In-App Advert Detail Modal */}
      {detailOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDetailOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 bg-white dark:bg-[#161221] border-b border-[#EDE9FE] dark:border-[#2C2342]">
              <button
                type="button"
                onClick={() => {
                  setDetailOpen(false);
                  onOpenProfile(advert.userId);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              >
                <Avatar src={advertiserPhoto} alt={advertiserName} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                    {advertiserName}
                  </p>
                  <p className="text-[10px] font-bold text-[#7C3AED] dark:text-[#C4B5FD] uppercase tracking-wider">
                    Sponsored / Advert · {advert.brandName}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                aria-label="Close advert details"
                className="w-9 h-9 rounded-full hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] flex items-center justify-center text-[#111111] dark:text-white cursor-pointer shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            {advert.bannerMediaType === 'video' ? (
              <video
                src={advert.bannerUrl}
                controls
                playsInline
                className="w-full max-h-80 object-contain bg-black"
              />
            ) : (
              <button
                type="button"
                onClick={() => setZoomOpen(true)}
                className="w-full block bg-zinc-100 dark:bg-zinc-900 cursor-pointer"
              >
                <img
                  src={advert.bannerUrl}
                  alt={advert.brandName}
                  className="w-full max-h-80 object-contain mx-auto"
                />
              </button>
            )}

            <div className="p-4 space-y-3">
              <p className="text-sm text-[#111111] dark:text-zinc-100 whitespace-pre-wrap break-words leading-relaxed">
                {advert.description}
              </p>

              <div className="flex flex-col gap-2">
                {safeLink && (
                  <a
                    href={safeLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[46px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{safeLink.label}</span>
                    <ExternalLink size={15} />
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setDetailOpen(false);
                    onOpenProfile(advert.userId);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#231B36] text-[#7C3AED] dark:text-[#C4B5FD] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserIcon size={15} />
                  <span>View {advertiserName}&apos;s Profile</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {zoomOpen && advert.bannerMediaType === 'image' && (
        <FullscreenMediaModal
          images={[advert.bannerUrl]}
          initialIndex={0}
          onClose={() => setZoomOpen(false)}
        />
      )}
    </>
  );
}
