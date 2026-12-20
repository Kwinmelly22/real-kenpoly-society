import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  BadgeCheck,
  Bell,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Disc3,
  Edit3,
  Flag,
  Heart,
  MessageCircle,
  MoreVertical,
  Music2,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Post, PostComment, User, UserStatusGroup, UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';
import { FollowButton, MutualUnfollowMenu, getFollowButtonLabel } from './FollowButton';
import { TikTokCommentsSheet } from './TikTokCommentsSheet';

export type FypTab = 'foryou' | 'following';

interface TikTokFeedProps {
  posts: Post[];
  fypTab: FypTab;
  onChangeFypTab: (tab: FypTab) => void;
  loading: boolean;
  refreshing: boolean;
  feedError: string;
  hasMorePosts: boolean;
  loadingMorePosts: boolean;
  onLoadMore: () => void;
  onRefresh: () => void;
  currentUser: User;
  token: string;
  statusGroups: UserStatusGroup[];
  myStatusGroup: UserStatusGroup | null;
  unreadMessages: number;
  unreadNotifications: number;
  suspended: boolean;
  onLikeUpdated: (postId: string, liked: boolean, likesCount: number) => void;
  onCommentAdded: (postId: string, comment: PostComment, commentsCount: number) => void;
  onCommentMutated?: (postId: string, comments: PostComment[], commentsCount: number) => void;
  onShareUpdated: (postId: string, sharesCount: number) => void;
  onBookmarkUpdated: (postId: string, bookmarked: boolean, bookmarksCount: number) => void;
  onFollowUpdated: (authorId: string, following: boolean) => void;
  onPostDeleted: (postId: string) => void;
  onPostPinned: (postId: string, isPinned: boolean) => void;
  onRequestEdit: (post: Post) => void;
  onOpenProfile: (userId: string) => void;
  onOpenStatus: (userId: string) => void;
  onAddStatus: () => void;
  onOpenMessages: () => void;
  onOpenNotifications: () => void;
  onOpenCreatePost: () => void;
  onShareToast: (message: string) => void;
}

function formatCompactCount(count: number | undefined): string {
  const n = Math.max(0, Math.floor(count || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

interface HeartBurst {
  id: number;
  x: number;
  y: number;
}

interface TikTokSlideProps {
  post: Post;
  isActive: boolean;
  isNear: boolean;
  suspended: boolean;
  globalMuted: boolean;
  onToggleGlobalMute: () => void;
  currentUser: User;
  token: string;
  statusRing: 'none' | 'unviewed' | 'viewed';
  onLikeUpdated: (postId: string, liked: boolean, likesCount: number) => void;
  onShareUpdated: (postId: string, sharesCount: number) => void;
  onBookmarkUpdated: (postId: string, bookmarked: boolean, bookmarksCount: number) => void;
  onFollowUpdated: (authorId: string, following: boolean) => void;
  onOpenComments: (post: Post) => void;
  onOpenProfile: (userId: string) => void;
  onOpenStatus: (userId: string) => void;
  onRequestEdit: (post: Post) => void;
  onPostDeleted: (postId: string) => void;
  onPostPinned: (postId: string, isPinned: boolean) => void;
  onShareToast: (message: string) => void;
}

function TikTokSlide({
  post,
  isActive,
  isNear,
  suspended,
  globalMuted,
  onToggleGlobalMute,
  currentUser,
  token,
  statusRing,
  onLikeUpdated,
  onShareUpdated,
  onBookmarkUpdated,
  onFollowUpdated,
  onOpenComments,
  onOpenProfile,
  onOpenStatus,
  onRequestEdit,
  onPostDeleted,
  onPostPinned,
  onShareToast,
}: TikTokSlideProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [hearts, setHearts] = useState<HeartBurst[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [mutualMenuOpen, setMutualMenuOpen] = useState(false);
  const [followedByOverride, setFollowedByOverride] = useState<boolean | null>(null);
  const [likeBusy, setLikeBusy] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [photoDragOffset, setPhotoDragOffset] = useState(0);
  const [justFollowedTick, setJustFollowedTick] = useState(false);

  const isFollowedByAuthor = followedByOverride ?? Boolean(post.isFollowedByAuthor);
  const authorFollowLabel = getFollowButtonLabel(Boolean(post.isFollowingAuthor), isFollowedByAuthor);

  const lastTapRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const swipeStartXRef = useRef<number | null>(null);
  const swipeStartYRef = useRef<number | null>(null);
  const swipeMovedRef = useRef(false);

  const isSelf = post.userId === currentUser.id;
  const canEditOrDelete = isSelf;
  const photoUrls =
    post.type === 'photo'
      ? post.mediaUrls && post.mediaUrls.length > 0
        ? post.mediaUrls
        : post.mediaUrl
          ? [post.mediaUrl]
          : []
      : [];
  const safePhotoIndex = Math.min(photoIndex, Math.max(0, photoUrls.length - 1));

  // Autoplay strictly active video, pause when swiped away or suspended
  useEffect(() => {
    const video = videoRef.current;
    if (!video || post.type !== 'video') return;

    video.muted = globalMuted;

    if (!isActive) {
      setUserPaused(false);
      if (!video.paused) {
        video.pause();
      }
      setVideoPlaying(false);
      return;
    }

    if (suspended || userPaused) {
      if (!video.paused) {
        video.pause();
      }
      setVideoPlaying(false);
      return;
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setVideoPlaying(true);
        })
        .catch(() => {
          // If unmuted autoplay was blocked by browser policy, fall back to muted autoplay
          if (!video.muted) {
            video.muted = true;
            video
              .play()
              .then(() => setVideoPlaying(true))
              .catch(() => setVideoPlaying(false));
          } else {
            setVideoPlaying(false);
          }
        });
    }
  }, [isActive, suspended, userPaused, globalMuted, post.type, post.mediaUrl]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

  const spawnHeart = useCallback((clientX: number, clientY: number, rect: DOMRect) => {
    const id = Date.now() + Math.floor(Math.random() * 10000);
    const x = Math.min(Math.max(clientX - rect.left, 48), rect.width - 48);
    const y = Math.min(Math.max(clientY - rect.top, 80), rect.height - 100);
    setHearts((prev) => [...prev.slice(-4), { id, x, y }]);
    window.setTimeout(() => {
      setHearts((prev) => prev.filter((h) => h.id !== id));
    }, 900);
  }, []);

  const performLikeToggle = useCallback(
    async (forceLikeOnly = false) => {
      if (likeBusy) return;
      if (forceLikeOnly && post.likedByMe) return;

      const prevLiked = post.likedByMe;
      const prevCount = post.likesCount;
      const nextLiked = forceLikeOnly ? true : !prevLiked;
      const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

      onLikeUpdated(post.id, nextLiked, nextCount);
      setLikeBusy(true);
      try {
        const res = await fetchWithTimeout(
          `/api/posts/${encodeURIComponent(post.id)}/like`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
          onLikeUpdated(post.id, data.liked, data.likesCount);
        } else {
          onLikeUpdated(post.id, prevLiked, prevCount);
        }
      } catch {
        onLikeUpdated(post.id, prevLiked, prevCount);
      } finally {
        setLikeBusy(false);
      }
    },
    [likeBusy, onLikeUpdated, post.id, post.likedByMe, post.likesCount, token],
  );

  function handleSurfaceTap(e: ReactMouseEvent<HTMLDivElement>) {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    if (swipeMovedRef.current) {
      swipeMovedRef.current = false;
      return;
    }

    const now = Date.now();
    const rect = e.currentTarget.getBoundingClientRect();

    if (now - lastTapRef.current < 270) {
      // Double-tap -> big purple heart + like!
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = 0;
      spawnHeart(e.clientX, e.clientY, rect);
      void performLikeToggle(true);
      return;
    }

    lastTapRef.current = now;
    if (post.type === 'video') {
      singleTapTimerRef.current = window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused || video.ended) {
          setUserPaused(false);
          video.muted = globalMuted;
          video.play().then(() => setVideoPlaying(true)).catch(() => setVideoPlaying(false));
        } else {
          setUserPaused(true);
          video.pause();
          setVideoPlaying(false);
        }
        singleTapTimerRef.current = null;
      }, 260);
    }
  }

  async function handleFollowToggle() {
    if (isSelf || followBusy) return;
    const prevFollowing = Boolean(post.isFollowingAuthor);
    const nextFollowing = !prevFollowing;
    onFollowUpdated(post.author.id, nextFollowing);
    if (nextFollowing) {
      setJustFollowedTick(true);
      window.setTimeout(() => setJustFollowedTick(false), 1200);
    }
    setFollowBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(post.author.id)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean') {
        if (typeof data.isFollowedBy === 'boolean') {
          setFollowedByOverride(data.isFollowedBy);
        }
        onFollowUpdated(post.author.id, data.following);
        setMutualMenuOpen(false);
        onShareToast(
          data.following ? `Following @${post.author.nickname}` : `Unfollowed @${post.author.nickname}`,
        );
      } else {
        onFollowUpdated(post.author.id, prevFollowing);
        onShareToast('Could not update follow status.');
      }
    } catch {
      onFollowUpdated(post.author.id, prevFollowing);
      onShareToast('Network error. Could not follow.');
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleShare() {
    const shareText = `${post.author.fullName} (@${post.author.nickname}) on Real Kenpoly Society${
      post.caption ? `: "${post.caption}"` : ''
    }`;
    const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    let shared = false;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Real Kenpoly Society', text: shareText, url: link });
        shared = true;
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText} ${link}`);
        onShareToast('Post link copied.');
        shared = true;
      } else {
        onShareToast('Ready to share.');
        shared = true;
      }
    } catch {
      // User dismissed native share sheet
    }
    if (shared) {
      const nextCount = (post.sharesCount || 0) + 1;
      onShareUpdated(post.id, nextCount);
      void fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/share`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && typeof data.sharesCount === 'number') {
            onShareUpdated(post.id, data.sharesCount);
          }
        })
        .catch(() => {});
    }
  }

  async function handleBookmarkToggle() {
    if (bookmarkBusy) return;
    const prev = Boolean(post.bookmarkedByMe);
    const prevCount = post.bookmarksCount || 0;
    const next = !prev;
    const nextCount = next ? prevCount + 1 : Math.max(0, prevCount - 1);
    onBookmarkUpdated(post.id, next, nextCount);
    setBookmarkBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/bookmark`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.bookmarked === 'boolean' && typeof data.bookmarksCount === 'number') {
        onBookmarkUpdated(post.id, data.bookmarked, data.bookmarksCount);
        onShareToast(data.bookmarked ? 'Saved to bookmarks.' : 'Removed from bookmarks.');
      } else {
        onBookmarkUpdated(post.id, prev, prevCount);
      }
    } catch {
      onBookmarkUpdated(post.id, prev, prevCount);
    } finally {
      setBookmarkBusy(false);
    }
  }

  async function handleTogglePin() {
    setMenuOpen(false);
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}/pin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.isPinned === 'boolean') {
        onPostPinned(post.id, data.isPinned);
        onShareToast(data.isPinned ? 'Post pinned.' : 'Post unpinned.');
      }
    } catch {
      onShareToast('Could not update pin.');
    }
  }

  async function handleReport() {
    setMenuOpen(false);
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}/report`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        onShareToast('Post reported.');
      }
    } catch {
      onShareToast('Could not report post.');
    }
  }

  async function handleCopyLink() {
    setMenuOpen(false);
    const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        onShareToast('Link copied.');
        return;
      }
    } catch {
      // Fallback below
    }
    onShareToast(link);
  }

  async function handleConfirmDelete() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setConfirmDeleteOpen(false);
        onPostDeleted(post.id);
        onShareToast('Post deleted.');
      } else {
        onShareToast('Could not delete post.');
      }
    } catch {
      onShareToast('Network error. Could not delete post.');
    } finally {
      setDeleteBusy(false);
    }
  }

  function handleAvatarTap() {
    if (statusRing !== 'none') {
      onOpenStatus(post.author.id);
    } else {
      onOpenProfile(post.author.id);
    }
  }

  const isCaptionLong = (post.caption || '').length > 100 || (post.caption || '').includes('\n');
  const soundLabel =
    post.type === 'video'
      ? `Original sound - @${post.author.nickname}`
      : post.type === 'photo'
        ? `Campus moments - ${post.author.department}`
        : `Real Kenpoly Society - @${post.author.nickname}`;

  return (
    <article
      className="relative w-full h-full snap-start snap-always shrink-0 bg-black overflow-hidden select-none"
      onClick={handleSurfaceTap}
    >
      {/* MEDIA CANVAS */}
      {post.type === 'video' && post.mediaUrl ? (
        <div className="relative w-full h-full bg-black">
          <video
            ref={videoRef}
            src={isNear ? post.mediaUrl : undefined}
            playsInline
            loop
            muted={globalMuted}
            preload={isActive ? 'auto' : isNear ? 'metadata' : 'none'}
            onPlay={() => setVideoPlaying(true)}
            onPause={() => setVideoPlaying(false)}
            className="w-full h-full object-cover"
          />

          {/* Center play badge only when user paused */}
          {!videoPlaying && userPaused && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
              <span className="w-16 h-16 rounded-full bg-black/50 backdrop-blur-xs ring-1 ring-white/25 flex items-center justify-center text-white">
                <Play size={30} className="ml-1 fill-white" />
              </span>
            </div>
          )}

          {/* Mute/Unmute button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleGlobalMute();
            }}
            aria-label={globalMuted ? 'Unmute sound' : 'Mute sound'}
            className="absolute right-3 top-16 lg:top-20 z-20 w-9 h-9 rounded-full bg-black/45 backdrop-blur-xs border border-white/20 text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
          >
            {globalMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      ) : photoUrls.length > 0 ? (
        <div
          className="relative w-full h-full bg-black overflow-hidden touch-pan-y"
          onTouchStart={(e) => {
            if (photoUrls.length <= 1) return;
            swipeStartXRef.current = e.touches[0].clientX;
            swipeStartYRef.current = e.touches[0].clientY;
            swipeMovedRef.current = false;
          }}
          onTouchMove={(e) => {
            if (swipeStartXRef.current === null || swipeStartYRef.current === null || photoUrls.length <= 1) return;
            const dx = e.touches[0].clientX - swipeStartXRef.current;
            const dy = e.touches[0].clientY - swipeStartYRef.current;
            if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
              swipeMovedRef.current = true;
              setPhotoDragOffset(Math.max(-180, Math.min(180, dx)));
            }
          }}
          onTouchEnd={() => {
            if (swipeStartXRef.current === null) return;
            const dx = photoDragOffset;
            swipeStartXRef.current = null;
            swipeStartYRef.current = null;
            setPhotoDragOffset(0);
            if (swipeMovedRef.current && photoUrls.length > 1) {
              if (dx <= -45 && safePhotoIndex < photoUrls.length - 1) {
                setPhotoIndex(safePhotoIndex + 1);
              } else if (dx >= 45 && safePhotoIndex > 0) {
                setPhotoIndex(safePhotoIndex - 1);
              }
            }
          }}
        >
          <div
            className="flex w-full h-full transition-transform duration-200 ease-out"
            style={{
              transform: `translateX(calc(-${safePhotoIndex * 100}% + ${photoDragOffset}px))`,
            }}
          >
            {photoUrls.map((src, idx) => (
              <div key={`${src}-${idx}`} className="relative w-full h-full shrink-0 bg-black flex items-center justify-center overflow-hidden">
                {/* Ambient blurred backdrop so portrait & landscape photos fill edge-to-edge cleanly */}
                <img
                  src={isNear ? src : undefined}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none"
                />
                <img
                  src={isNear ? src : undefined}
                  alt={post.caption || `Photo by ${post.author.fullName}`}
                  draggable={false}
                  loading={isActive ? 'eager' : 'lazy'}
                  className="relative z-10 w-full h-full object-cover sm:object-contain pointer-events-none"
                />
              </div>
            ))}
          </div>

          {photoUrls.length > 1 && (
            <>
              <div className="absolute right-3 top-16 lg:top-20 z-20 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-xs text-white text-[11px] font-bold tabular-nums pointer-events-none">
                {safePhotoIndex + 1}/{photoUrls.length}
              </div>

              {safePhotoIndex > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPhotoIndex((i) => Math.max(0, i - 1));
                  }}
                  aria-label="Previous photo"
                  className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 text-white items-center justify-center cursor-pointer"
                >
                  <ChevronLeft size={20} />
                </button>
              )}

              {safePhotoIndex < photoUrls.length - 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPhotoIndex((i) => Math.min(photoUrls.length - 1, i + 1));
                  }}
                  aria-label="Next photo"
                  className="hidden sm:flex absolute right-16 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 text-white items-center justify-center cursor-pointer"
                >
                  <ChevronRight size={20} />
                </button>
              )}

              <div className="absolute inset-x-0 bottom-[calc(4.6rem+env(safe-area-inset-bottom,0px))] lg:bottom-3 z-20 flex items-center justify-center gap-1.5 pointer-events-none">
                {photoUrls.map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === safePhotoIndex ? 'w-5 bg-[#A855F7]' : 'w-1.5 bg-white/45'
                    }`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="relative w-full h-full bg-gradient-to-br from-[#0A0512] via-[#1B0D36] to-[#000000] flex items-center justify-center px-8 pr-20 pb-36 pt-24">
          <div className="max-w-md max-h-[60vh] overflow-y-auto no-scrollbar text-center">
            <p className="font-display text-2xl sm:text-3xl font-bold leading-snug text-white whitespace-pre-wrap break-words fyp-text-shadow">
              {post.caption}
            </p>
          </div>
        </div>
      )}

      {/* Top & bottom readability scrims */}
      <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/65 via-black/25 to-transparent pointer-events-none z-10" />
      <div className="absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/85 via-black/40 to-transparent pointer-events-none z-10" />

      {/* Double-tap purple heart bursts */}
      {hearts.map((h) => (
        <div
          key={h.id}
          style={{ left: h.x, top: h.y }}
          className="absolute z-30 pointer-events-none fyp-heart-burst"
        >
          <Heart
            size={96}
            className="fill-[#A855F7] text-[#A855F7] drop-shadow-[0_6px_22px_rgba(168,85,247,0.65)]"
          />
        </div>
      ))}

      {/* RIGHT-SIDE VERTICAL ACTION BAR */}
      <div
        className="absolute right-2.5 bottom-[calc(5.2rem+env(safe-area-inset-bottom,0px))] lg:bottom-8 z-20 flex flex-col items-center gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Profile Picture + Purple Status Ring + Follow (+) */}
        <div className="relative mb-1.5 flex flex-col items-center">
          <Avatar
            src={post.author.profilePhoto}
            alt={post.author.fullName}
            size="md"
            onClick={() => onOpenProfile(post.author.id)}
            className="ring-2 ring-white/90"
          />
          {!isSelf && (!post.isFollowingAuthor || justFollowedTick) && (
            <button
              type="button"
              onClick={() => void handleFollowToggle()}
              disabled={followBusy}
              aria-label={post.isFollowingAuthor ? 'Following' : `Follow ${post.author.fullName}`}
              className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-[#7C3AED] hover:bg-[#A855F7] border-2 border-black text-white flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-90"
            >
              {justFollowedTick ? <Check size={13} strokeWidth={3} /> : <Plus size={14} strokeWidth={3} />}
            </button>
          )}
        </div>

        {/* 2. Like Heart (PURPLE #A855F7 when liked!) */}
        <button
          type="button"
          onClick={() => void performLikeToggle(false)}
          disabled={likeBusy}
          aria-label={post.likedByMe ? 'Unlike post' : 'Like post'}
          aria-pressed={post.likedByMe}
          className="flex flex-col items-center gap-1 cursor-pointer active:scale-90 transition-transform"
        >
          <Heart
            size={30}
            strokeWidth={post.likedByMe ? 0 : 2.1}
            className={
              post.likedByMe
                ? 'fill-[#A855F7] text-[#A855F7] drop-shadow-[0_2px_10px_rgba(168,85,247,0.6)]'
                : 'text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]'
            }
          />
          <span
            className={`text-xs font-bold tabular-nums fyp-text-shadow ${
              post.likedByMe ? 'text-[#A855F7]' : 'text-white'
            }`}
          >
            {formatCompactCount(post.likesCount)}
          </span>
        </button>

        {/* 3. Comment Bubble */}
        <button
          type="button"
          onClick={() => onOpenComments(post)}
          aria-label="Open comments"
          className="flex flex-col items-center gap-1 cursor-pointer active:scale-90 transition-transform"
        >
          <MessageCircle
            size={28}
            strokeWidth={2.1}
            className="text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
          />
          <span className="text-xs font-bold tabular-nums text-white fyp-text-shadow">
            {formatCompactCount(post.commentsCount)}
          </span>
        </button>

        {/* 4. Share Arrow */}
        <button
          type="button"
          onClick={() => void handleShare()}
          aria-label="Share post"
          className="flex flex-col items-center gap-1 cursor-pointer active:scale-90 transition-transform"
        >
          <Share2
            size={27}
            strokeWidth={2.1}
            className="text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
          />
          <span className="text-xs font-bold tabular-nums text-white fyp-text-shadow">
            {formatCompactCount(post.sharesCount)}
          </span>
        </button>

        {/* 5. Reshare / Bookmark */}
        <button
          type="button"
          onClick={() => void handleBookmarkToggle()}
          disabled={bookmarkBusy}
          aria-label={post.bookmarkedByMe ? 'Remove bookmark' : 'Bookmark post'}
          aria-pressed={Boolean(post.bookmarkedByMe)}
          className="flex flex-col items-center gap-1 cursor-pointer active:scale-90 transition-transform"
        >
          <Bookmark
            size={27}
            strokeWidth={post.bookmarkedByMe ? 0 : 2.1}
            className={
              post.bookmarkedByMe
                ? 'fill-[#A855F7] text-[#A855F7] drop-shadow-[0_2px_10px_rgba(168,85,247,0.55)]'
                : 'text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]'
            }
          />
          <span
            className={`text-xs font-bold tabular-nums fyp-text-shadow ${
              post.bookmarkedByMe ? 'text-[#A855F7]' : 'text-white'
            }`}
          >
            {post.bookmarksCount ? formatCompactCount(post.bookmarksCount) : 'Save'}
          </span>
        </button>

        {/* 6. More options menu (Edit / Delete / Pin / Report / Copy Link) */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="More options"
            className="w-9 h-9 rounded-full bg-black/30 hover:bg-black/55 text-white flex items-center justify-center cursor-pointer"
          >
            <MoreVertical size={19} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-11 bottom-0 w-44 rounded-2xl bg-[#161221] border border-white/15 shadow-2xl overflow-hidden py-1 z-40"
            >
              {canEditOrDelete && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRequestEdit(post);
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
                  >
                    <Edit3 size={14} className="text-[#A855F7]" />
                    <span>Edit Post</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmDeleteOpen(true);
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
                  >
                    <Trash2 size={14} className="text-[#A855F7]" />
                    <span>Delete Post</span>
                  </button>
                </>
              )}
              {isSelf && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleTogglePin()}
                  className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
                >
                  <Pin size={14} className="text-[#A855F7]" />
                  <span>{post.isPinned ? 'Unpin Post' : 'Pin Post'}</span>
                </button>
              )}
              {!isSelf && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleReport()}
                  className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
                >
                  <Flag size={14} className="text-[#A855F7]" />
                  <span>Report</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleCopyLink()}
                className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-white hover:bg-white/10 cursor-pointer"
              >
                <Copy size={14} className="text-white/75" />
                <span>Copy Link</span>
              </button>
            </div>
          )}
        </div>

        {/* Spinning sound disc */}
        <div
          aria-hidden="true"
          className={`w-10 h-10 rounded-full bg-gradient-to-tr from-zinc-900 via-[#3B0764] to-zinc-800 border-[3px] border-zinc-700 flex items-center justify-center shadow-lg ${
            isActive && !suspended && (post.type !== 'video' || videoPlaying)
              ? 'fyp-disc-spin'
              : 'fyp-disc-spin fyp-disc-paused'
          }`}
        >
          <Disc3 size={18} className="text-[#A855F7]" />
        </div>
      </div>

      {/* BOTTOM-LEFT INFO OVERLAY */}
      <div
        className="absolute left-3.5 right-20 bottom-[calc(5.2rem+env(safe-area-inset-bottom,0px))] lg:bottom-8 z-20 space-y-2 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {post.isPinned && (
          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7C3AED] text-white text-[10px] font-bold">
            <Pin size={10} />
            <span>Pinned</span>
          </div>
        )}

        {/* Author row */}
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar
            src={post.author.profilePhoto}
            alt={post.author.fullName}
            size="sm"
            onClick={() => onOpenProfile(post.author.id)}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => onOpenProfile(post.author.id)}
                className="font-display text-sm font-bold text-white hover:underline truncate cursor-pointer fyp-text-shadow"
              >
                {post.author.fullName}
              </button>
              {post.author.artistVerified && (
                <BadgeCheck size={14} className="text-[#A855F7] shrink-0" />
              )}
              {!isSelf && (
                <button
                  type="button"
                  onClick={() => {
                    if (post.isFollowingAuthor && isFollowedByAuthor) {
                      setMutualMenuOpen(true);
                    } else {
                      void handleFollowToggle();
                    }
                  }}
                  disabled={followBusy}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                    authorFollowLabel === 'Mutual'
                      ? 'bg-[#7C3AED]/45 text-white border border-[#C4B5FD]/70'
                      : authorFollowLabel === 'Following'
                        ? 'bg-white/20 text-white border border-white/30'
                        : 'bg-[#7C3AED] hover:bg-[#A855F7] text-white'
                  }`}
                >
                  {authorFollowLabel}
                </button>
              )}
            </div>
            <p className="text-xs font-medium text-white/85 truncate fyp-text-shadow">
              @{post.author.nickname} · {post.author.department} - {post.author.level}
            </p>
          </div>
        </div>

        {/* Caption for photo/video posts */}
        {post.type !== 'text' && post.caption && (
          <button
            type="button"
            onClick={() => isCaptionLong && setCaptionExpanded((v) => !v)}
            className="text-left block w-full cursor-pointer"
          >
            <p
              className={`text-sm leading-snug text-white/95 whitespace-pre-wrap break-words fyp-text-shadow ${
                captionExpanded ? 'max-h-36 overflow-y-auto no-scrollbar' : 'line-clamp-2'
              }`}
            >
              {post.caption}
            </p>
          </button>
        )}

        {/* Music / Sound name */}
        <div className="flex items-center gap-1.5 text-xs font-medium text-white/90 fyp-text-shadow">
          <Music2 size={13} className="text-[#A855F7] shrink-0" />
          <span className="truncate">{soundLabel}</span>
        </div>
      </div>

      {/* Delete confirmation dialog */}
      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => !deleteBusy && setConfirmDeleteOpen(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#161221] text-zinc-900 dark:text-white p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-base font-bold">Delete this post?</h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-300">
              This will permanently remove your post and all its comments.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setConfirmDeleteOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-zinc-200 dark:border-[#34294D] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {deleteBusy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <MutualUnfollowMenu
        open={mutualMenuOpen}
        nickname={post.author.nickname}
        busy={followBusy}
        onCancel={() => setMutualMenuOpen(false)}
        onConfirmUnfollow={() => void handleFollowToggle()}
      />
    </article>
  );
}

export function TikTokFeed({
  posts,
  fypTab,
  onChangeFypTab,
  loading,
  refreshing,
  feedError,
  hasMorePosts,
  loadingMorePosts,
  onLoadMore,
  onRefresh,
  currentUser,
  token,
  statusGroups,
  myStatusGroup,
  unreadMessages,
  unreadNotifications,
  suspended,
  onLikeUpdated,
  onCommentAdded,
  onCommentMutated,
  onShareUpdated,
  onBookmarkUpdated,
  onFollowUpdated,
  onPostDeleted,
  onPostPinned,
  onRequestEdit,
  onOpenProfile,
  onOpenStatus,
  onAddStatus,
  onOpenMessages,
  onOpenNotifications,
  onOpenCreatePost,
  onShareToast,
}: TikTokFeedProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [globalMuted, setGlobalMuted] = useState(true);
  const [commentsPostId, setCommentsPostId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFollowBusyMap, setSearchFollowBusyMap] = useState<Record<string, boolean>>({});
  const [searchMutualTarget, setSearchMutualTarget] = useState<UserSummary | null>(null);

  async function handleSearchFollowToggle(target: UserSummary) {
    if (searchFollowBusyMap[target.id] || target.id === currentUser.id) return;
    setSearchFollowBusyMap((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(target.id)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean') {
        setSearchResults((prev) =>
          prev.map((item) =>
            item.id === target.id
              ? {
                  ...item,
                  isFollowing: data.following,
                  isFollowedBy:
                    typeof data.isFollowedBy === 'boolean'
                      ? data.isFollowedBy
                      : item.isFollowedBy,
                }
              : item,
          ),
        );
        onFollowUpdated(target.id, data.following);
        setSearchMutualTarget((curr) => (curr && curr.id === target.id ? null : curr));
      }
    } catch {
      onShareToast('Could not update follow status.');
    } finally {
      setSearchFollowBusyMap((prev) => ({ ...prev, [target.id]: false }));
    }
  }

  const commentsPost = commentsPostId
    ? posts.find((p) => p.id === commentsPostId) ?? null
    : null;

  const getStatusRing = useCallback(
    (userId: string): 'none' | 'unviewed' | 'viewed' => {
      if (userId === currentUser.id) {
        if (myStatusGroup && myStatusGroup.items.length > 0) return 'unviewed';
        return 'none';
      }
      const grp = statusGroups.find((g) => g.user.id === userId);
      if (!grp || grp.items.length === 0) return 'none';
      return grp.hasUnviewed ? 'unviewed' : 'viewed';
    },
    [currentUser.id, myStatusGroup, statusGroups],
  );

  // Reset scroll position when switching For You / Following tabs
  useEffect(() => {
    setActiveIndex(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [fypTab]);

  // Track which vertical slide is visible using scroll listener (reliable on iOS + Android)
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    let rafId = 0;
    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const slideH = el.clientHeight || window.innerHeight || 1;
        const nextIdx = Math.round(el.scrollTop / slideH);
        const clamped = Math.max(0, Math.min(Math.max(0, posts.length - 1), nextIdx));
        setActiveIndex((prev) => (prev === clamped ? prev : clamped));

        if (hasMorePosts && !loadingMorePosts && clamped >= posts.length - 3) {
          onLoadMore();
        }
      });
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [posts.length, hasMorePosts, loadingMorePosts, onLoadMore]);

  // Search users inside Search overlay sheet
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/users/search?q=${encodeURIComponent(trimmed)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) {
          if (!cancelled) setSearchResults([]);
          return;
        }
        const data = await res.json().catch(() => ({ users: [] }));
        if (!cancelled) {
          setSearchResults(Array.isArray(data.users) ? (data.users as UserSummary[]) : []);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery, token]);

  const anySuspended = suspended || searchOpen;

  return (
    <div className="relative w-full h-[100dvh] lg:h-[calc(100dvh-2rem)] lg:rounded-3xl bg-black overflow-hidden lg:border lg:border-[#2C2342]">
      {/* TOP OVERLAY BAR: Left quick icons, Center "For You | Following", Right Search icon */}
      <div className="absolute inset-x-0 top-0 z-30 pt-3 pb-2 px-3 flex items-center justify-between gap-2 pointer-events-none">
        {/* Left compact Messages & Notifications triggers */}
        <div className="flex items-center gap-1 pointer-events-auto">
          <button
            type="button"
            onClick={onOpenMessages}
            aria-label={unreadMessages > 0 ? `Messages, ${unreadMessages} unread` : 'Messages'}
            className="relative w-9 h-9 rounded-full bg-black/35 hover:bg-black/60 backdrop-blur-xs text-white flex items-center justify-center cursor-pointer"
          >
            <MessageCircle size={19} />
            {unreadMessages > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#A855F7] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                {unreadMessages > 99 ? '99+' : unreadMessages}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label={
              unreadNotifications > 0
                ? `Notifications, ${unreadNotifications} unread`
                : 'Notifications'
            }
            className="relative w-9 h-9 rounded-full bg-black/35 hover:bg-black/60 backdrop-blur-xs text-white flex items-center justify-center cursor-pointer"
          >
            <Bell size={18} />
            {unreadNotifications > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#A855F7] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </button>
        </div>

        {/* Center Tabs: Following | For You */}
        <div
          role="tablist"
          aria-label="Home feed tabs"
          className="flex items-center gap-5 pointer-events-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={fypTab === 'following'}
            onClick={() => onChangeFypTab('following')}
            className={`relative py-1 text-[15px] tracking-tight cursor-pointer transition-all fyp-text-shadow ${
              fypTab === 'following'
                ? 'font-bold text-white'
                : 'font-semibold text-white/65 hover:text-white/90'
            }`}
          >
            Following
            {fypTab === 'following' && (
              <span className="absolute inset-x-1 -bottom-0.5 h-[3px] rounded-full bg-[#A855F7]" />
            )}
          </button>

          <span aria-hidden="true" className="h-3.5 w-px bg-white/30" />

          <button
            type="button"
            role="tab"
            aria-selected={fypTab === 'foryou'}
            onClick={() => onChangeFypTab('foryou')}
            className={`relative py-1 text-[15px] tracking-tight cursor-pointer transition-all fyp-text-shadow ${
              fypTab === 'foryou'
                ? 'font-bold text-white'
                : 'font-semibold text-white/65 hover:text-white/90'
            }`}
          >
            For You
            {fypTab === 'foryou' && (
              <span className="absolute inset-x-1 -bottom-0.5 h-[3px] rounded-full bg-[#A855F7]" />
            )}
          </button>
        </div>

        {/* Right Search Icon */}
        <div className="flex items-center gap-1 pointer-events-auto">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Refresh feed"
            className="hidden sm:flex w-9 h-9 rounded-full bg-black/35 hover:bg-black/60 backdrop-blur-xs text-white items-center justify-center cursor-pointer"
          >
            <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search students"
            className="w-9 h-9 rounded-full bg-black/35 hover:bg-black/60 backdrop-blur-xs text-white flex items-center justify-center cursor-pointer"
          >
            <Search size={19} />
          </button>
        </div>
      </div>

      {/* VERTICAL FULL-SCREEN SCROLL-SNAP FEED */}
      {loading && posts.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-black text-white px-6">
          <div className="w-10 h-10 rounded-full border-2 border-[#A855F7] border-t-transparent animate-spin" />
          <p className="text-sm font-semibold text-white/85">Loading Kenpoly FYP...</p>
        </div>
      ) : feedError && posts.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-4 bg-black text-white px-8 text-center">
          <p className="text-sm font-semibold text-white/90">{feedError}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[44px] px-6 rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw size={16} />
            <span>Retry</span>
          </button>
        </div>
      ) : posts.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-4 bg-gradient-to-b from-[#0D0618] via-black to-black text-white px-8 text-center">
          <div className="w-16 h-16 rounded-full bg-[#7C3AED]/20 border border-[#A855F7]/40 flex items-center justify-center text-[#A855F7]">
            <Music2 size={28} />
          </div>
          <div className="space-y-1 max-w-xs">
            <p className="font-display text-lg font-bold">
              {fypTab === 'following' ? 'No posts from Following yet' : 'No posts yet'}
            </p>
            <p className="text-xs text-white/70">
              {fypTab === 'following'
                ? 'Follow fellow Kenpoly students to see their videos and photos here.'
                : 'Be the first to share a campus video, photo, or update.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            {fypTab === 'following' ? (
              <button
                type="button"
                onClick={() => onChangeFypTab('foryou')}
                className="min-h-[44px] px-5 rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white text-sm font-bold cursor-pointer"
              >
                Explore For You
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenCreatePost}
                className="min-h-[44px] px-5 rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus size={17} />
                <span>Post Now</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={scrollerRef}
          className="w-full h-full overflow-y-scroll snap-y snap-mandatory no-scrollbar bg-black"
        >
          {posts.map((post, idx) => (
            <TikTokSlide
              key={post.id}
              post={post}
              isActive={idx === activeIndex}
              isNear={Math.abs(idx - activeIndex) <= 2}
              suspended={anySuspended}
              globalMuted={globalMuted}
              onToggleGlobalMute={() => setGlobalMuted((m) => !m)}
              currentUser={currentUser}
              token={token}
              statusRing={getStatusRing(post.author.id)}
              onLikeUpdated={onLikeUpdated}
              onShareUpdated={onShareUpdated}
              onBookmarkUpdated={onBookmarkUpdated}
              onFollowUpdated={onFollowUpdated}
              onOpenComments={(p) => setCommentsPostId(p.id)}
              onOpenProfile={onOpenProfile}
              onOpenStatus={onOpenStatus}
              onRequestEdit={onRequestEdit}
              onPostDeleted={onPostDeleted}
              onPostPinned={onPostPinned}
              onShareToast={onShareToast}
            />
          ))}

          {loadingMorePosts && (
            <div className="h-24 w-full flex items-center justify-center bg-black text-white/80 text-xs font-semibold gap-2">
              <div className="w-4 h-4 rounded-full border-2 border-[#A855F7] border-t-transparent animate-spin" />
              <span>Loading more...</span>
            </div>
          )}
        </div>
      )}

      {/* Comments Bottom Sheet */}
      <TikTokCommentsSheet
        post={commentsPost}
        token={token}
        currentUserId={currentUser.id}
        onClose={() => setCommentsPostId(null)}
        onCommentAdded={onCommentAdded}
        onCommentMutated={onCommentMutated}
        onOpenProfile={onOpenProfile}
        getStatusRing={getStatusRing}
        onOpenStatus={onOpenStatus}
      />

      {/* Search Students + Campus Status Overlay Sheet */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Search students"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-[540px] mx-auto bg-white dark:bg-[#14121B] text-zinc-900 dark:text-white rounded-b-3xl shadow-2xl overflow-hidden max-h-[85dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3.5 border-b border-zinc-200 dark:border-[#262332] flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  size={17}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
                />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search students, @nickname, department..."
                  className="w-full min-h-[44px] rounded-full bg-[#F4F4F6] dark:bg-[#1C1926] border border-zinc-200 dark:border-[#2E2A3B] pl-10 pr-9 text-base text-zinc-900 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-zinc-500 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="px-3 min-h-[44px] rounded-xl text-sm font-bold text-[#7C3AED] dark:text-[#A855F7] cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {searchQuery.trim().length === 0 ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Campus Status
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        onAddStatus();
                      }}
                      className="text-xs font-bold text-[#7C3AED] dark:text-[#A855F7] hover:underline cursor-pointer"
                    >
                      + Add Status
                    </button>
                  </div>
                  <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        if (myStatusGroup && myStatusGroup.items.length > 0) {
                          onOpenStatus(currentUser.id);
                        } else {
                          onAddStatus();
                        }
                      }}
                      className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer w-16"
                    >
                      <div className="relative">
                        <Avatar
                          src={currentUser.profilePhoto}
                          alt="My Status"
                          size="md"
                        />
                        <span className="absolute bottom-0 right-0 w-4 h-4 rounded-full bg-[#7C3AED] border-2 border-white dark:border-[#14121B] text-white flex items-center justify-center">
                          <Plus size={10} strokeWidth={3} />
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold truncate w-full text-center">
                        My Status
                      </span>
                    </button>

                    {statusGroups.map((grp) => (
                      <button
                        key={grp.user.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          onOpenStatus(grp.user.id);
                        }}
                        className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer w-16"
                      >
                        <Avatar
                          src={grp.user.profilePhoto}
                          alt={grp.user.fullName}
                          size="md"
                        />
                        <span className="text-[11px] font-semibold truncate w-full text-center">
                          {grp.user.fullName.split(' ')[0]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : searching ? (
                <p className="py-8 text-center text-xs font-medium text-zinc-500">Searching...</p>
              ) : searchResults.length === 0 ? (
                <p className="py-8 text-center text-sm font-medium text-zinc-500">No user found.</p>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-[#262332]">
                  {searchResults.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    const isFollowing = Boolean(u.isFollowing);
                    const isFollowedBy = Boolean(u.isFollowedBy);
                    return (
                      <div key={u.id} className="flex items-center gap-3 py-2.5">
                        <Avatar
                          src={u.profilePhoto}
                          alt={u.fullName}
                          size="md"
                          onClick={() => {
                            setSearchOpen(false);
                            onOpenProfile(u.id);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            onOpenProfile(u.id);
                          }}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                            {u.fullName}
                          </p>
                          <p className="text-xs font-semibold text-[#7C3AED] dark:text-[#A855F7] truncate">
                            @{u.nickname}
                          </p>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                            {u.department} - {u.level}
                          </p>
                        </button>
                        {!isSelf && (
                          <FollowButton
                            compact
                            isFollowing={isFollowing}
                            isFollowedBy={isFollowedBy}
                            busy={Boolean(searchFollowBusyMap[u.id])}
                            onClick={() => {
                              if (isFollowing && isFollowedBy) {
                                setSearchMutualTarget(u);
                              } else {
                                void handleSearchFollowToggle(u);
                              }
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <MutualUnfollowMenu
        open={Boolean(searchMutualTarget)}
        nickname={searchMutualTarget?.nickname || ''}
        busy={Boolean(searchMutualTarget && searchFollowBusyMap[searchMutualTarget.id])}
        onCancel={() => setSearchMutualTarget(null)}
        onConfirmUnfollow={() => {
          if (searchMutualTarget) void handleSearchFollowToggle(searchMutualTarget);
        }}
      />
    </div>
  );
}
