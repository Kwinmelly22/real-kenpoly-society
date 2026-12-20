import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  Bookmark,
  CircleDot,
  Crown,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  MessageCircle,
  RefreshCw,
  Repeat2,
  Settings as SettingsIcon,
  Trash2,
  Video,
} from 'lucide-react';
import { uploadFileToSupabaseStorage } from '../lib/supabase';
import type { Post, PostComment, User, UserProfile, UserStatusGroup } from '../types';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  isJsonResponse,
  loadCachedProfile,
  loadSyncProfileStats,
  saveCachedProfile,
  saveSyncProfileStats,
  updateCachedPostInFeed,
} from '../utils/network';
import { Avatar } from './Avatar';
import { CreatePostModal } from './CreatePostModal';
import { FollowButton, MutualUnfollowMenu } from './FollowButton';
import { FollowListModal } from './FollowListModal';
import type { PhotoTarget } from './PhotoViewerModal';
import { PostCard } from './PostCard';

interface ProfilePageProps {
  profileUserId: string;
  currentUser: User;
  token: string;
  canGoBack: boolean;
  refreshKey?: number;
  statusSyncKey?: number;
  hasActiveStatus?: boolean;
  parentStatusGroup?: UserStatusGroup | null;
  onStatusGroupLoaded?: (userId: string, group: UserStatusGroup | null) => void;
  onOpenStatus?: (userId: string, group?: UserStatusGroup | null) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenChat: (user: {
    id: string;
    fullName: string;
    nickname: string;
    department: string;
    level: string;
    profilePhoto: string | null;
    isOwner: boolean;
  }) => void;
  onOpenProfile: (userId: string) => void;
  onOpenPhoto: (target: PhotoTarget) => void;
  onShareToast: (msg: string) => void;
  onBookmarkUpdated?: (postId: string, bookmarked: boolean, bookmarksCount: number) => void;
  onRepostUpdated?: (
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) => void;
}

function readLocalVideoDurationSeconds(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.playsInline = true;
    let settled = false;

    const finish = (err: Error | null, duration = 0) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      URL.revokeObjectURL(objectUrl);
      if (err) reject(err);
      else resolve(duration);
    };

    const timer = window.setTimeout(() => {
      finish(new Error('Could not read video duration. Please try another MP4, WebM, or MOV video.'));
    }, 6000);

    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (dur <= 0) {
        finish(new Error('Could not read video length. Please try another video.'));
        return;
      }
      finish(null, dur);
    };

    probe.onerror = () => {
      finish(new Error('Could not read video file. Please select a valid MP4, WebM, or MOV video.'));
    };

    probe.src = objectUrl;
  });
}

export function ProfilePage({
  profileUserId,
  currentUser,
  token,
  canGoBack,
  refreshKey = 0,
  statusSyncKey = 0,
  hasActiveStatus: _hasActiveStatusProp = false,
  parentStatusGroup = null,
  onStatusGroupLoaded,
  onOpenStatus,
  onBack,
  onOpenSettings,
  onOpenChat,
  onOpenProfile,
  onOpenPhoto,
  onShareToast,
  onBookmarkUpdated,
  onRepostUpdated,
}: ProfilePageProps) {
  const isOwnProfile = profileUserId === currentUser.id;
  const initialSyncStats = loadSyncProfileStats(profileUserId);
  const [profile, setProfile] = useState<UserProfile | null>(() =>
    isOwnProfile
      ? {
          id: currentUser.id,
          fullName: currentUser.fullName,
          nickname: currentUser.nickname,
          department: currentUser.department,
          level: currentUser.level,
          profilePhoto: currentUser.profilePhoto,
          isOwner: currentUser.isOwner,
          bio: currentUser.bio,
          postsCount: initialSyncStats?.postsCount ?? 0,
          followersCount: initialSyncStats?.followersCount ?? 0,
          followingCount: initialSyncStats?.followingCount ?? 0,
          isFollowing: false,
          isBlockedByMe: false,
          departmentMemberCount: 0,
          createdAt: currentUser.createdAt,
        }
      : null,
  );
  const [statsLoaded, setStatsLoaded] = useState<boolean>(() => Boolean(initialSyncStats));
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [activeProfileTab, setActiveProfileTab] = useState<'posts' | 'reposts' | 'saved'>('posts');
  const [repostedPosts, setRepostedPosts] = useState<Post[]>([]);
  const [repostsLoading, setRepostsLoading] = useState(false);
  const [repostsLoaded, setRepostsLoaded] = useState(false);
  const [repostsError, setRepostsError] = useState('');
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [savedError, setSavedError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [followBusy, setFollowBusy] = useState(false);
  const [mutualMenuOpen, setMutualMenuOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [followModalMode, setFollowModalMode] = useState<'followers' | 'following' | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [serverStatusGroup, setServerStatusGroup] = useState<UserStatusGroup | null>(null);
  const [serverStatusLoaded, setServerStatusLoaded] = useState(false);
  const [statusNowTs, setStatusNowTs] = useState(() => Date.now());
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState('');
  const coverVideoInputRef = useRef<HTMLInputElement | null>(null);
  const lastStatusSyncKeyRef = useRef(statusSyncKey);

  const handleCoverVideoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwnProfile || coverBusy) return;

    setCoverError('');
    if (!file.type.startsWith('video/')) {
      const msg = 'Please select a valid video file (MP4, WebM, MOV).';
      setCoverError(msg);
      onShareToast(msg);
      return;
    }
    if (file.size > 35 * 1024 * 1024) {
      const msg = 'Cover video file is too large. Max size is 35MB.';
      setCoverError(msg);
      onShareToast(msg);
      return;
    }

    setCoverBusy(true);
    try {
      const duration = await readLocalVideoDurationSeconds(file);
      if (duration > 5.5) {
        const msg = 'Cover video must be 5 seconds';
        setCoverError(msg);
        onShareToast(msg);
        return;
      }

      const ext = file.name.split('.').pop()?.toLowerCase();
      const safeExt = ext && ['mp4', 'webm', 'mov', 'm4v'].includes(ext) ? ext : 'mp4';
      const uploadedUrl = await uploadFileToSupabaseStorage('statuses', file, safeExt);

      const res = await fetchWithTimeout(
        '/api/profile/cover-video',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            coverVideoUrl: uploadedUrl,
            durationSeconds: duration,
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.coverVideoUrl) {
        const msg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : 'Could not save cover video. Please try again.';
        setCoverError(msg);
        onShareToast(msg);
        return;
      }

      const nextUrl = String(data.coverVideoUrl);
      setProfile((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, coverVideoUrl: nextUrl };
        void saveCachedProfile(profileUserId, updated, posts, hasMorePosts);
        return updated;
      });
      onShareToast('Cover video updated.');
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Could not upload cover video.';
      setCoverError(msg);
      onShareToast(msg);
    } finally {
      setCoverBusy(false);
    }
  };

  const handleRemoveCoverVideo = async () => {
    if (!isOwnProfile || coverBusy) return;
    setCoverBusy(true);
    setCoverError('');
    try {
      const res = await fetchWithTimeout(
        '/api/profile/cover-video',
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const msg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : 'Could not remove cover video.';
        setCoverError(msg);
        onShareToast(msg);
        return;
      }
      setProfile((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, coverVideoUrl: null };
        void saveCachedProfile(profileUserId, updated, posts, hasMorePosts);
        return updated;
      });
      onShareToast('Cover video removed.');
    } catch {
      onShareToast('Could not remove cover video.');
    } finally {
      setCoverBusy(false);
    }
  };

  const loadProfile = useCallback(async () => {
    let hasCachedProfile = false;
    const syncStats = loadSyncProfileStats(profileUserId);
    const cached = await loadCachedProfile(profileUserId).catch(() => null);
    if (cached?.profile) {
      hasCachedProfile = true;
      setProfile(cached.profile);
      setStatsLoaded(true);
      setPosts(cached.posts);
      setHasMorePosts(Boolean(cached.hasMorePosts));
      setLoading(false);
    } else {
      setStatsLoaded(Boolean(syncStats));
      if (!isOwnProfile) {
        setProfile((prev) => (prev?.id === profileUserId ? prev : null));
        setPosts([]);
      }
      setLoading(true);
    }

    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profileUserId)}?limit=10&offset=0`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!isJsonResponse(res)) {
        if (isOwnProfile) {
          setError('');
        } else if (!hasCachedProfile) {
          setProfile(null);
          setPosts([]);
          setError('Profile unavailable. Tap to retry.');
        }
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.profile) {
        if (!hasCachedProfile && !isOwnProfile) {
          setProfile(null);
          setPosts([]);
        }
        setError(
          typeof data.error === 'string' ? data.error : 'Profile unavailable. Tap to retry.',
        );
        return;
      }
      const nextProfile = data.profile as UserProfile;
      const nextPosts = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
      const more = Boolean(data.hasMorePosts);
      const rawGroup = (data.activeStatusGroup as UserStatusGroup | null) ?? null;
      const now = Date.now();
      const freshItems = rawGroup
        ? rawGroup.items.filter((item) => item.expiresAt > now)
        : [];
      const freshGroup =
        rawGroup && freshItems.length > 0
          ? { ...rawGroup, items: freshItems }
          : null;
      setStatusNowTs(now);
      setServerStatusGroup(freshGroup);
      setServerStatusLoaded(true);
      onStatusGroupLoaded?.(profileUserId, freshGroup);
      setProfile(nextProfile);
      setStatsLoaded(true);
      setPosts(nextPosts);
      setHasMorePosts(more);
      void saveCachedProfile(profileUserId, nextProfile, nextPosts, more);
    } catch (err) {
      if (!hasCachedProfile) {
        setError(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'No internet. Tap to retry when online.'
            : err instanceof Error
              ? `${err.message} Tap to retry.`
              : 'Network error. Could not load profile. Tap to retry.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [profileUserId, token, isOwnProfile, onStatusGroupLoaded]);

  const loadMorePosts = useCallback(async () => {
    if (loadingMorePosts || !hasMorePosts) return;
    setLoadingMorePosts(true);
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profileUserId)}?postsOnly=1&limit=10&offset=${posts.length}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const incoming = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...incoming.filter((p) => !seen.has(p.id))];
      });
      setHasMorePosts(Boolean(data.hasMorePosts));
    } catch {
      onShareToast('Could not load more posts. Tap to retry.');
    } finally {
      setLoadingMorePosts(false);
    }
  }, [hasMorePosts, loadingMorePosts, onShareToast, posts.length, profileUserId, token]);

  const loadRepostedPosts = useCallback(async () => {
    setRepostsLoading(true);
    setRepostsError('');
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profileUserId)}/reposts`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!isJsonResponse(res) || !res.ok) {
        setRepostsError('Could not load reposts. Tap to retry.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      const nextReposts = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
      setRepostedPosts(nextReposts);
      setRepostsLoaded(true);
    } catch {
      setRepostsError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'No internet. Tap to retry when online.'
          : 'Network error. Could not load reposts.',
      );
    } finally {
      setRepostsLoading(false);
    }
  }, [profileUserId, token]);

  const loadSavedPosts = useCallback(async () => {
    if (!isOwnProfile) return;
    setSavedLoading(true);
    setSavedError('');
    try {
      const res = await fetchWithTimeout(
        '/api/posts/saved',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!isJsonResponse(res) || !res.ok) {
        setSavedError('Could not load saved posts. Tap to retry.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      const nextSaved = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
      setSavedPosts(nextSaved);
      setSavedLoaded(true);
    } catch {
      setSavedError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'No internet. Tap to retry when online.'
          : 'Network error. Could not load saved posts.',
      );
    } finally {
      setSavedLoading(false);
    }
  }, [isOwnProfile, token]);

  useEffect(() => {
    setServerStatusGroup(null);
    setServerStatusLoaded(false);
    setStatusNowTs(Date.now());
    setActiveProfileTab('posts');
    setRepostedPosts([]);
    setRepostsLoaded(false);
    setRepostsError('');
    setSavedPosts([]);
    setSavedLoaded(false);
    setSavedError('');
  }, [profileUserId]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile, refreshKey]);

  useEffect(() => {
    if (activeProfileTab === 'reposts') {
      void loadRepostedPosts();
    }
  }, [activeProfileTab, refreshKey, loadRepostedPosts]);

  useEffect(() => {
    if (isOwnProfile && activeProfileTab === 'saved') {
      void loadSavedPosts();
    }
  }, [isOwnProfile, activeProfileTab, refreshKey, loadSavedPosts]);

  // Refresh active status directly from server when statuses are posted/deleted/reshared
  useEffect(() => {
    if (lastStatusSyncKeyRef.current === statusSyncKey) return;
    lastStatusSyncKeyRef.current = statusSyncKey;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/statuses/user/${encodeURIComponent(profileUserId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        const rawGroup = (data.statusGroup as UserStatusGroup | null) ?? null;
        const now = Date.now();
        const freshItems = rawGroup
          ? rawGroup.items.filter((item) => item.expiresAt > now)
          : [];
        const freshGroup =
          rawGroup && freshItems.length > 0
            ? { ...rawGroup, items: freshItems }
            : null;
        setStatusNowTs(now);
        setServerStatusGroup(freshGroup);
        setServerStatusLoaded(true);
        onStatusGroupLoaded?.(profileUserId, freshGroup);
      } catch {
        // Keep current state on transient network failure
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [statusSyncKey, profileUserId, token, onStatusGroupLoaded]);

  // Automatically remove status ring when the active status expires (24h TTL)
  useEffect(() => {
    if (!serverStatusGroup || serverStatusGroup.items.length === 0) return;
    const now = Date.now();
    const upcomingExpiries = serverStatusGroup.items
      .map((item) => item.expiresAt)
      .filter((exp) => exp > now);
    if (upcomingExpiries.length === 0) {
      setStatusNowTs(now);
      return;
    }
    const nextExpiry = Math.min(...upcomingExpiries);
    const delay = nextExpiry - now + 250;
    if (delay > 2_147_483_000) return; // Safe setTimeout bound
    const timer = window.setTimeout(() => {
      setStatusNowTs(Date.now());
    }, Math.max(250, delay));
    return () => window.clearTimeout(timer);
  }, [serverStatusGroup, statusNowTs]);

  const parentViewedById = new Map<string, boolean>();
  for (const item of parentStatusGroup?.items ?? []) {
    if (item.viewedByMe) parentViewedById.set(item.id, true);
  }
  const activeStatusItems = (serverStatusGroup?.items ?? [])
    .filter((item) => item.expiresAt > statusNowTs)
    .map((item) =>
      parentViewedById.get(item.id) ? { ...item, viewedByMe: true } : item,
    );
  const effectiveStatusGroup: UserStatusGroup | null =
    serverStatusLoaded && serverStatusGroup && activeStatusItems.length > 0
      ? {
          ...serverStatusGroup,
          items: activeStatusItems,
          hasUnviewed: activeStatusItems.some((item) => !item.viewedByMe),
        }
      : null;
  const effectiveHasActiveStatus = Boolean(effectiveStatusGroup);
  const profileStatusRing: 'none' | 'unviewed' | 'viewed' = !effectiveHasActiveStatus
    ? 'none'
    : activeStatusItems.some((item) => !item.viewedByMe)
      ? 'unviewed'
      : 'viewed';
  void _hasActiveStatusProp;

  async function handleToggleFollow() {
    if (!profile || followBusy || isOwnProfile) return;
    setFollowBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profile.id)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean' && typeof data.followersCount === 'number') {
        setProfile((prev) => {
          if (!prev) return null;
          const next = {
            ...prev,
            isFollowing: data.following,
            isFollowedBy:
              typeof data.isFollowedBy === 'boolean' ? data.isFollowedBy : prev.isFollowedBy,
            followersCount: data.followersCount,
          };
          void saveCachedProfile(profileUserId, next, posts, hasMorePosts);
          saveSyncProfileStats(profileUserId, {
            followersCount: next.followersCount,
            followingCount: next.followingCount,
            postsCount: next.postsCount,
          });
          return next;
        });
        setMutualMenuOpen(false);
      }
    } catch {
      onShareToast('Could not update follow status.');
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleConfirmBlock() {
    if (!profile || blockBusy || isOwnProfile) return;
    setBlockBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profile.id)}/block`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (res.ok) {
        setConfirmBlockOpen(false);
        onShareToast(`Blocked @${profile.nickname}.`);
        await loadProfile();
      }
    } catch {
      onShareToast('Could not block user.');
    } finally {
      setBlockBusy(false);
    }
  }

  async function handleUnblock() {
    if (!profile || blockBusy) return;
    setBlockBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(profile.id)}/block`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (res.ok) {
        onShareToast(`Unblocked @${profile.nickname}.`);
        await loadProfile();
      }
    } catch {
      onShareToast('Could not unblock user.');
    } finally {
      setBlockBusy(false);
    }
  }

  function handleLikeUpdated(postId: string, liked: boolean, likesCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p)),
    );
    setSavedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p)),
    );
    void updateCachedPostInFeed(currentUser.id, postId, (p) => ({
      ...p,
      likedByMe: liked,
      likesCount,
    }));
  }

  function handleCommentAdded(postId: string, comment: PostComment, commentsCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) =>
        p.id === postId ? { ...p, commentsCount, comments: [...p.comments, comment] } : p,
      );
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, commentsCount, comments: [...p.comments, comment] } : p,
      ),
    );
    setSavedPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, commentsCount, comments: [...p.comments, comment] } : p,
      ),
    );
  }

  function handleCommentMutated(postId: string, comments: PostComment[], commentsCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === postId ? { ...p, comments, commentsCount } : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, comments, commentsCount } : p)),
    );
    setSavedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, comments, commentsCount } : p)),
    );
  }

  function handleShareUpdated(postId: string, sharesCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === postId ? { ...p, sharesCount } : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, sharesCount } : p)));
    setSavedPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, sharesCount } : p)));
    void updateCachedPostInFeed(currentUser.id, postId, (p) => ({ ...p, sharesCount }));
  }

  function handleRepostUpdated(
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) {
    setPosts((prev) => {
      const next = prev.map((p) =>
        p.id === postId ? { ...p, repostedByMe: reposted, repostsCount } : p,
      );
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setSavedPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, repostedByMe: reposted, repostsCount } : p)),
    );
    setRepostedPosts((prev) => {
      if (isOwnProfile && !reposted) {
        return prev.filter((p) => p.id !== postId);
      }
      if (prev.some((p) => p.id === postId)) {
        return prev.map((p) =>
          p.id === postId ? { ...p, repostedByMe: reposted, repostsCount } : p,
        );
      }
      if (isOwnProfile && reposted && repostsLoaded) {
        const match =
          posts.find((p) => p.id === postId) ?? savedPosts.find((p) => p.id === postId);
        if (match) {
          return [
            {
              ...match,
              repostedByMe: true,
              repostsCount,
              feedEntryId: `repost-${currentUser.id}-${match.id}`,
              repostedBy: {
                id: currentUser.id,
                fullName: currentUser.fullName,
                nickname: currentUser.nickname,
                profilePhoto: currentUser.profilePhoto,
                repostedAt: repostedAt ?? Date.now(),
              },
            },
            ...prev,
          ];
        }
      }
      return prev;
    });
    void updateCachedPostInFeed(currentUser.id, postId, (p) => ({
      ...p,
      repostedByMe: reposted,
      repostsCount,
    }));
    onRepostUpdated?.(postId, reposted, repostsCount, repostedAt);
  }

  function handleBookmarkUpdated(postId: string, bookmarked: boolean, bookmarksCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) =>
        p.id === postId ? { ...p, bookmarkedByMe: bookmarked, bookmarksCount } : p,
      );
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, bookmarkedByMe: bookmarked, bookmarksCount } : p,
      ),
    );
    if (isOwnProfile) {
      setSavedPosts((prev) => {
        if (!bookmarked) {
          return prev.filter((p) => p.id !== postId);
        }
        if (prev.some((p) => p.id === postId)) {
          return prev.map((p) =>
            p.id === postId ? { ...p, bookmarkedByMe: true, bookmarksCount } : p,
          );
        }
        const match =
          posts.find((p) => p.id === postId) ?? repostedPosts.find((p) => p.id === postId);
        if (match && savedLoaded) {
          return [{ ...match, bookmarkedByMe: true, bookmarksCount }, ...prev];
        }
        return prev;
      });
    }
    void updateCachedPostInFeed(currentUser.id, postId, (p) => ({
      ...p,
      bookmarkedByMe: bookmarked,
      bookmarksCount,
    }));
    onBookmarkUpdated?.(postId, bookmarked, bookmarksCount);
  }

  function handlePostUpdated(updatedPost: Post) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === updatedPost.id ? updatedPost : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    setRepostedPosts((prev) =>
      prev.map((p) =>
        p.id === updatedPost.id
          ? { ...updatedPost, repostedBy: p.repostedBy, feedEntryId: p.feedEntryId }
          : p,
      ),
    );
    setSavedPosts((prev) => prev.map((p) => (p.id === updatedPost.id ? updatedPost : p)));
    onShareToast('Post updated.');
  }

  function handlePostDeleted(postId: string) {
    const nextPosts = posts.filter((p) => p.id !== postId);
    setPosts(nextPosts);
    setRepostedPosts((prev) => prev.filter((p) => p.id !== postId));
    setSavedPosts((prev) => prev.filter((p) => p.id !== postId));
    setProfile((prev) => {
      if (!prev) return null;
      const nextProfile = { ...prev, postsCount: Math.max(0, prev.postsCount - 1) };
      saveSyncProfileStats(profileUserId, {
        postsCount: nextProfile.postsCount,
        followersCount: nextProfile.followersCount,
        followingCount: nextProfile.followingCount,
      });
      void saveCachedProfile(profileUserId, nextProfile, nextPosts, hasMorePosts);
      return nextProfile;
    });
  }

  function handlePostPinned(postId: string, isPinned: boolean) {
    setPosts((prev) => {
      const now = Date.now();
      const updated = prev.map((p) =>
        p.id === postId ? { ...p, isPinned, pinnedAt: isPinned ? now : null } : p,
      );
      const sorted = [...updated].sort((a, b) => {
        const aPin = a.isPinned ? 1 : 0;
        const bPin = b.isPinned ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        if (aPin && bPin) return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
        return b.createdAt - a.createdAt;
      });
      if (profile) {
        void saveCachedProfile(profileUserId, profile, sorted, hasMorePosts);
      }
      return sorted;
    });
  }

  if (loading && !profile) {
    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] px-5 pt-8 pb-6 flex flex-col items-center space-y-3">
          <div className="w-24 h-24 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-5 w-44 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-3.5 w-28 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-3.5 w-40 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="w-full grid grid-cols-3 gap-4 pt-4 border-t border-zinc-100 dark:border-[#221F2D]">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="flex flex-col items-center gap-1.5">
                <div className="h-5 w-8 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-3 w-12 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-4 space-y-3">
          <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-32 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center space-y-4">
        <div className="flex justify-center">
          <Avatar src={null} alt="Kenpoly User" size="xl" />
        </div>
        <p className="text-sm font-semibold text-[#111111] dark:text-white">
          {error || 'Profile unavailable.'}
        </p>
        <div className="flex items-center justify-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => loadProfile()}
            className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw size={15} />
            <span>Retry</span>
          </button>
          {canGoBack && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#4C1D95] dark:text-[#C4B5FD] text-sm font-semibold cursor-pointer"
            >
              Go Back
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="bg-white dark:bg-[#14121B] sm:rounded-2xl border border-zinc-200/85 dark:border-[#262332] px-4 py-3 flex items-center justify-between gap-3"
        >
          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{error}</p>
          <button
            type="button"
            onClick={() => loadProfile()}
            className="min-h-[36px] px-3.5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw size={13} />
            <span>Retry</span>
          </button>
        </div>
      )}

      <section className="relative bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden">
        {/* Optional 5-second looping video cover behind profile header */}
        {profile.coverVideoUrl && (
          <>
            <video
              key={profile.coverVideoUrl}
              src={profile.coverVideoUrl}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/65 to-black/85 pointer-events-none"
            />
          </>
        )}

        {/* Hidden input for cover video upload (own profile) */}
        {isOwnProfile && (
          <input
            ref={coverVideoInputRef}
            type="file"
            accept="video/*"
            onChange={(e) => void handleCoverVideoSelect(e)}
            className="sr-only"
            aria-label="Upload cover video"
          />
        )}

        {/* Top Controls Bar */}
        <div className="relative z-10 px-4 pt-3 flex items-center justify-between gap-2">
          {canGoBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                profile.coverVideoUrl
                  ? 'bg-black/35 text-white hover:bg-black/55 backdrop-blur-xs'
                  : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#231B36]'
              }`}
            >
              <ArrowLeft size={22} />
            </button>
          ) : (
            <div />
          )}

          {isOwnProfile && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={coverBusy}
                onClick={() => coverVideoInputRef.current?.click()}
                aria-label="Change cover video"
                className={`min-h-[38px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                  profile.coverVideoUrl
                    ? 'bg-black/45 hover:bg-black/65 text-white border border-white/25 backdrop-blur-xs'
                    : 'bg-[#F5F3FF] hover:bg-[#EDE9FE] dark:bg-[#231B36] dark:hover:bg-[#2F2447] text-[#6D28D9] dark:text-[#C4B5FD] border border-[#DDD6FE] dark:border-[#34294D]'
                }`}
              >
                {coverBusy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Video size={14} />
                )}
                <span>{profile.coverVideoUrl ? 'Change Cover' : 'Cover Video'}</span>
              </button>
              {profile.coverVideoUrl && (
                <button
                  type="button"
                  disabled={coverBusy}
                  onClick={() => void handleRemoveCoverVideo()}
                  aria-label="Remove cover video"
                  title="Remove cover video"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-full bg-black/45 hover:bg-black/65 text-white border border-white/25 backdrop-blur-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="Settings"
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  profile.coverVideoUrl
                    ? 'bg-black/35 text-white hover:bg-black/55 backdrop-blur-xs'
                    : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#231B36]'
                }`}
              >
                <SettingsIcon size={22} />
              </button>
            </div>
          )}
        </div>

        {/* Cover video error feedback */}
        {isOwnProfile && coverError && (
          <div className="relative z-10 px-5 pt-2">
            <p
              role="alert"
              className="mx-auto max-w-sm rounded-xl bg-red-600/90 text-white text-xs font-semibold px-3 py-2 text-center shadow-sm"
            >
              {coverError}
            </p>
          </div>
        )}

        {/* Profile Details in Exact Required Order */}
        <div className="relative z-10 px-5 pt-2 pb-6 text-center">
          {/* 1. Profile photo - full circle, centered, with purple gradient status ring when active */}
          <div className="flex justify-center mb-4">
            <Avatar
              src={profile.profilePhoto}
              alt={profile.fullName}
              size="2xl"
              statusRing={profileStatusRing}
              onClick={() => setPhotoMenuOpen(true)}
            />
          </div>

          {/* 2. Full Name + Verified / Artist Skill */}
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <h1
              className={`font-display text-2xl font-bold leading-tight break-words ${
                profile.coverVideoUrl
                  ? 'text-white drop-shadow-sm'
                  : 'text-zinc-900 dark:text-white'
              }`}
            >
              {profile.fullName}
            </h1>
            {profile.artistVerified && (
              <BadgeCheck
                size={20}
                aria-label="Verified Artist"
                className={
                  profile.coverVideoUrl
                    ? 'text-[#C4B5FD] shrink-0'
                    : 'text-[#6D28D9] dark:text-[#C4B5FD] shrink-0'
                }
              />
            )}
          </div>

          {profile.artistSkill && (
            <div className="mt-1.5 flex justify-center">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold border ${
                  profile.coverVideoUrl
                    ? 'bg-black/45 border-white/25 text-[#E9D5FF] backdrop-blur-xs'
                    : 'bg-[#F5F3FF] dark:bg-[#231B36] border-[#DDD6FE] dark:border-[#34294D] text-[#6D28D9] dark:text-[#C4B5FD]'
                }`}
              >
                {profile.artistSkill}
              </span>
            </div>
          )}

          {/* 3. Nickname - directly under Full Name */}
          <p
            className={`mt-1 text-sm font-semibold ${
              profile.coverVideoUrl
                ? 'text-[#DDD6FE]'
                : 'text-[#5B21B6] dark:text-[#C4B5FD]'
            }`}
          >
            @{profile.nickname}
          </p>

          {/* 4. Department and Level */}
          <p
            className={`mt-1.5 text-sm font-medium ${
              profile.coverVideoUrl
                ? 'text-white/90'
                : 'text-zinc-600 dark:text-zinc-300'
            }`}
          >
            {profile.department} - {profile.level}
          </p>

          {/* 5. Bio */}
          {profile.isOwner ? (
            <div
              className={`mt-3 inline-flex items-center justify-center gap-2 text-sm font-semibold ${
                profile.coverVideoUrl ? 'text-white' : 'text-zinc-900 dark:text-white'
              }`}
            >
              <Crown
                size={16}
                className={
                  profile.coverVideoUrl
                    ? 'text-[#C4B5FD] shrink-0'
                    : 'text-[#4C1D95] dark:text-[#C4B5FD] shrink-0'
                }
              />
              <span>{profile.bio}</span>
            </div>
          ) : profile.bio ? (
            <p
              className={`mt-3 text-sm whitespace-pre-wrap break-words leading-relaxed max-w-md mx-auto ${
                profile.coverVideoUrl
                  ? 'text-white/95'
                  : 'text-zinc-800 dark:text-zinc-200'
              }`}
            >
              {profile.bio}
            </p>
          ) : null}

          {/* 6. Posts - Followers - Following counts, 3 equal sections */}
          <div
            className={`mt-5 grid grid-cols-3 border-y py-3 text-center ${
              profile.coverVideoUrl
                ? 'border-white/25'
                : 'border-zinc-100 dark:border-[#221F2D]'
            }`}
          >
            <div className="flex flex-col items-center justify-center">
              {statsLoaded ? (
                <p
                  className={`text-lg font-bold tabular-nums ${
                    profile.coverVideoUrl ? 'text-white' : 'text-zinc-900 dark:text-white'
                  }`}
                >
                  {profile.postsCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200/70 dark:bg-[#241D35] animate-pulse" />
              )}
              <p
                className={`text-xs font-medium ${
                  profile.coverVideoUrl
                    ? 'text-white/80'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                Posts
              </p>
            </div>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('followers')}
              className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl transition-colors cursor-pointer ${
                profile.coverVideoUrl
                  ? 'hover:bg-white/10'
                  : 'hover:bg-zinc-50 dark:hover:bg-[#1F192E]'
              }`}
            >
              {statsLoaded ? (
                <p
                  className={`text-lg font-bold tabular-nums ${
                    profile.coverVideoUrl ? 'text-white' : 'text-zinc-900 dark:text-white'
                  }`}
                >
                  {profile.followersCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200/70 dark:bg-[#241D35] animate-pulse" />
              )}
              <p
                className={`text-xs font-medium ${
                  profile.coverVideoUrl
                    ? 'text-white/80'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                Followers
              </p>
            </button>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('following')}
              className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl transition-colors cursor-pointer ${
                profile.coverVideoUrl
                  ? 'hover:bg-white/10'
                  : 'hover:bg-zinc-50 dark:hover:bg-[#1F192E]'
              }`}
            >
              {statsLoaded ? (
                <p
                  className={`text-lg font-bold tabular-nums ${
                    profile.coverVideoUrl ? 'text-white' : 'text-zinc-900 dark:text-white'
                  }`}
                >
                  {profile.followingCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200/70 dark:bg-[#241D35] animate-pulse" />
              )}
              <p
                className={`text-xs font-medium ${
                  profile.coverVideoUrl
                    ? 'text-white/80'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                Following
              </p>
            </button>
          </div>

          {/* 7. Buttons for other users only (no Edit Profile button on Profile page) */}
          {!isOwnProfile && (
            <div className="mt-4 text-left">
              {profile.isBlockedByMe ? (
                <div className="rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#F7F7F9] dark:bg-[#1D172B] p-4 flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                    You blocked @{profile.nickname}.
                  </p>
                  <button
                    type="button"
                    onClick={handleUnblock}
                    disabled={blockBusy}
                    className="min-h-[44px] px-4 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold cursor-pointer"
                  >
                    Unblock
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {/* 1. Follow / Follow Back / Following / Mutual */}
                  <FollowButton
                    isFollowing={Boolean(profile.isFollowing)}
                    isFollowedBy={Boolean(profile.isFollowedBy)}
                    busy={followBusy}
                    onCoverVideo={Boolean(profile.coverVideoUrl)}
                    onClick={() => {
                      if (profile.isFollowing && profile.isFollowedBy) {
                        setMutualMenuOpen(true);
                      } else {
                        void handleToggleFollow();
                      }
                    }}
                  />

                  {/* 2. Message */}
                  <button
                    type="button"
                    onClick={() =>
                      onOpenChat({
                        id: profile.id,
                        fullName: profile.fullName,
                        nickname: profile.nickname,
                        department: profile.department,
                        level: profile.level,
                        profilePhoto: profile.profilePhoto,
                        isOwner: profile.isOwner,
                      })
                    }
                    className="min-h-[46px] rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <MessageCircle size={16} />
                    <span>Message</span>
                  </button>

                  {/* 3. Block */}
                  <button
                    type="button"
                    onClick={() => setConfirmBlockOpen(true)}
                    className={`min-h-[46px] rounded-xl border text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      profile.coverVideoUrl
                        ? 'border-white/30 bg-black/35 hover:bg-black/55 text-white backdrop-blur-xs'
                        : 'border-zinc-200 dark:border-[#2E2A3B] bg-white dark:bg-[#1B1529] hover:bg-zinc-50 dark:hover:bg-[#251D38] text-zinc-800 dark:text-white'
                    }`}
                  >
                    <Ban size={16} />
                    <span>Block</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Profile tabs: Posts | Reposts (public) | Saved (own profile only) */}
      {!profile.isBlockedByMe && (
        <div className="space-y-4">
          <div
            role="tablist"
            aria-label="Profile sections"
            className="mx-3 sm:mx-0 flex items-center border-b border-zinc-200 dark:border-[#262332] bg-white dark:bg-[#14121B] sm:rounded-t-2xl overflow-hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeProfileTab === 'posts'}
              onClick={() => setActiveProfileTab('posts')}
              className={`flex-1 min-h-[46px] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                activeProfileTab === 'posts'
                  ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                  : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <LayoutGrid size={16} />
              <span>Posts</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeProfileTab === 'reposts'}
              onClick={() => setActiveProfileTab('reposts')}
              className={`flex-1 min-h-[46px] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                activeProfileTab === 'reposts'
                  ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                  : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <Repeat2 size={16} />
              <span>Reposts</span>
            </button>
            {isOwnProfile && (
              <button
                type="button"
                role="tab"
                aria-selected={activeProfileTab === 'saved'}
                onClick={() => setActiveProfileTab('saved')}
                className={`flex-1 min-h-[46px] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                  activeProfileTab === 'saved'
                    ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                    : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                <Bookmark size={16} />
                <span>Saved</span>
              </button>
            )}
          </div>

          {activeProfileTab === 'reposts' ? (
            repostsLoading && repostedPosts.length === 0 ? (
              <div className="space-y-4">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-4 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                        <div className="h-3 w-20 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                      </div>
                    </div>
                    <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-28 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                ))}
              </div>
            ) : repostsError && repostedPosts.length === 0 ? (
              <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-6 text-center space-y-3">
                <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  {repostsError}
                </p>
                <button
                  type="button"
                  onClick={() => void loadRepostedPosts()}
                  className="min-h-[40px] px-5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={14} />
                  <span>Retry</span>
                </button>
              </div>
            ) : repostedPosts.length === 0 ? (
              <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card p-8 text-center space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-[#F3EFFA] dark:bg-[#231B36] text-[#7C3AED] dark:text-[#A855F7] flex items-center justify-center mx-auto">
                  <Repeat2 size={20} />
                </div>
                <p className="text-sm font-bold text-zinc-900 dark:text-white">
                  No reposts yet
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-xs mx-auto">
                  {isOwnProfile
                    ? 'Tap Share then Repost on any post to show it here.'
                    : `${profile.fullName} hasn't reposted anything yet.`}
                </p>
              </div>
            ) : (
              repostedPosts.map((post) => (
                <PostCard
                  key={post.feedEntryId || `repost-${profileUserId}-${post.id}`}
                  post={post}
                  token={token}
                  currentUserId={currentUser.id}
                  currentUserIsOwner={currentUser.isOwner}
                  onLikeUpdated={handleLikeUpdated}
                  onCommentAdded={handleCommentAdded}
                  onCommentMutated={handleCommentMutated}
                  onShareUpdated={handleShareUpdated}
                  onRepostUpdated={handleRepostUpdated}
                  onBookmarkUpdated={handleBookmarkUpdated}
                  onPostUpdated={handlePostUpdated}
                  onPostDeleted={handlePostDeleted}
                  allowPin={false}
                  onRequestEdit={(p) => setEditingPost(p)}
                  onShareToast={onShareToast}
                  onOpenProfile={onOpenProfile}
                />
              ))
            )
          ) : isOwnProfile && activeProfileTab === 'saved' ? (
            savedLoading && savedPosts.length === 0 ? (
              <div className="space-y-4">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-4 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                        <div className="h-3 w-20 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                      </div>
                    </div>
                    <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-28 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                ))}
              </div>
            ) : savedError && savedPosts.length === 0 ? (
              <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-6 text-center space-y-3">
                <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  {savedError}
                </p>
                <button
                  type="button"
                  onClick={() => void loadSavedPosts()}
                  className="min-h-[40px] px-5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={14} />
                  <span>Retry</span>
                </button>
              </div>
            ) : savedPosts.length === 0 ? (
              <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card p-8 text-center space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-[#F3EFFA] dark:bg-[#231B36] text-[#7C3AED] dark:text-[#A855F7] flex items-center justify-center mx-auto">
                  <Bookmark size={20} />
                </div>
                <p className="text-sm font-bold text-zinc-900 dark:text-white">
                  No saved posts yet
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-xs mx-auto">
                  Tap the bookmark icon on any post to save it here.
                </p>
              </div>
            ) : (
              savedPosts.map((post) => (
                <PostCard
                  key={`saved-${post.id}`}
                  post={post}
                  token={token}
                  currentUserId={currentUser.id}
                  currentUserIsOwner={currentUser.isOwner}
                  onLikeUpdated={handleLikeUpdated}
                  onCommentAdded={handleCommentAdded}
                  onCommentMutated={handleCommentMutated}
                  onShareUpdated={handleShareUpdated}
                  onRepostUpdated={handleRepostUpdated}
                  onBookmarkUpdated={handleBookmarkUpdated}
                  onPostUpdated={handlePostUpdated}
                  onPostDeleted={handlePostDeleted}
                  allowPin={false}
                  onRequestEdit={(p) => setEditingPost(p)}
                  onShareToast={onShareToast}
                  onOpenProfile={onOpenProfile}
                />
              ))
            )
          ) : (
            <>
              {loading && posts.length === 0 ? (
                <div className="space-y-4">
                  {[0, 1].map((idx) => (
                    <div
                      key={idx}
                      className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-4 space-y-3"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                          <div className="h-3 w-20 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                        </div>
                      </div>
                      <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                      <div className="h-28 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : !loading && !error && posts.length === 0 ? (
                <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card p-8 text-center">
                  <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    No posts yet.
                  </p>
                </div>
              ) : (
                posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    token={token}
                    currentUserId={currentUser.id}
                    currentUserIsOwner={currentUser.isOwner}
                    onLikeUpdated={handleLikeUpdated}
                    onCommentAdded={handleCommentAdded}
                    onCommentMutated={handleCommentMutated}
                    onShareUpdated={handleShareUpdated}
                    onRepostUpdated={handleRepostUpdated}
                    onBookmarkUpdated={handleBookmarkUpdated}
                    onPostUpdated={handlePostUpdated}
                    onPostDeleted={handlePostDeleted}
                    allowPin={isOwnProfile}
                    onPostPinned={isOwnProfile ? handlePostPinned : undefined}
                    onRequestEdit={(p) => setEditingPost(p)}
                    onShareToast={onShareToast}
                    onOpenProfile={onOpenProfile}
                  />
                ))
              )}
              {hasMorePosts && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    disabled={loadingMorePosts}
                    onClick={() => void loadMorePosts()}
                    className="min-h-[44px] px-6 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#14121B] text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMorePosts ? 'Loading posts...' : 'Load more posts'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Block confirmation modal */}
      {confirmBlockOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#14121B] rounded-3xl border border-zinc-200 dark:border-[#262332] p-6 space-y-4 shadow-2xl">
            <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
              Block @{profile.nickname}?
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              They will not be able to see your profile, posts, or message you. You can unblock them anytime in Settings.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmBlockOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] text-sm font-semibold text-zinc-800 dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBlock}
                disabled={blockBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                {blockBusy ? 'Blocking...' : 'Block'}
              </button>
            </div>
          </div>
        </div>
      )}

      <FollowListModal
        mode={followModalMode}
        userId={profile.id}
        currentUserId={currentUser.id}
        token={token}
        onClose={() => setFollowModalMode(null)}
        onOpenProfile={onOpenProfile}
        onMyFollowingCountChange={(nextCount) => {
          if (!isOwnProfile) return;
          setProfile((prev) => {
            if (!prev) return null;
            const next = { ...prev, followingCount: nextCount };
            void saveCachedProfile(profileUserId, next, posts, hasMorePosts);
            saveSyncProfileStats(profileUserId, {
              followersCount: next.followersCount,
              followingCount: next.followingCount,
              postsCount: next.postsCount,
            });
            return next;
          });
        }}
      />

      <MutualUnfollowMenu
        open={mutualMenuOpen}
        nickname={profile.nickname}
        busy={followBusy}
        onCancel={() => setMutualMenuOpen(false)}
        onConfirmUnfollow={() => void handleToggleFollow()}
      />

      <CreatePostModal
        isOpen={Boolean(editingPost)}
        token={token}
        editingPost={editingPost}
        onClose={() => setEditingPost(null)}
        onCreated={() => {}}
        onUpdated={handlePostUpdated}
      />

      {/* Profile Photo Action Sheet: View Status / View Profile Photo */}
      {photoMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Profile photo options"
          onClick={() => setPhotoMenuOpen(false)}
        >
          <div
            className="w-full sm:max-w-sm bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-3xl border-t sm:border border-zinc-200 dark:border-[#262332] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-2.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto mb-2 sm:hidden" />
            <p className="font-display text-base font-bold text-zinc-900 dark:text-white px-1 pb-1">
              {profile.fullName}
            </p>
            {effectiveHasActiveStatus && effectiveStatusGroup && onOpenStatus && (
              <button
                type="button"
                onClick={() => {
                  setPhotoMenuOpen(false);
                  onOpenStatus(profile.id, effectiveStatusGroup);
                }}
                className="w-full min-h-[52px] px-4 rounded-2xl bg-[#F5F3FF] hover:bg-[#EDE9FE] dark:bg-[#231B36] dark:hover:bg-[#2F2447] text-[#6D28D9] dark:text-[#C4B5FD] text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
              >
                <CircleDot size={20} className="text-[#A855F7] shrink-0" />
                <span>View Status</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPhotoMenuOpen(false);
                onOpenPhoto({
                  id: profile.id,
                  fullName: profile.fullName,
                  nickname: profile.nickname,
                  profilePhoto: profile.profilePhoto,
                });
              }}
              className="w-full min-h-[52px] px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#1E1A2A] dark:hover:bg-[#292338] text-zinc-900 dark:text-white text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
            >
              <ImageIcon size={20} className="text-[#7C3AED] dark:text-[#A855F7] shrink-0" />
              <span>View Photo</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
