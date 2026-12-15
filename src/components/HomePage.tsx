import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import {
  Bell,
  Compass,
  Crown,
  Home as HomeIcon,
  MapPin,
  Megaphone,
  MessageCircle,
  PlusSquare,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  HomeAnnouncement,
  MarketplaceItem,
  Post,
  PostComment,
  ThemeMode,
  User,
  UserStatusGroup,
  UserSummary,
} from '../types';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  dismissAnnouncementForToday,
  fetchWithTimeout,
  isAnnouncementDismissedToday,
  loadCachedFeed,
  loadCachedStatuses,
  saveCachedFeed,
  saveCachedStatuses,
  updateCachedPostInFeed,
} from '../utils/network';
import { callEngine } from '../utils/callEngine';
import { startGlobalOnlinePresence } from '../utils/presence';
import { AddStatusModal } from './AddStatusModal';
import { ArtistMeetPage } from './ArtistMeetPage';
import { Avatar } from './Avatar';
import { BlockedUsersPage } from './BlockedUsersPage';
import { BoriMapPage } from './BoriMapPage';
import { BrandMark } from './BrandMark';
import { CallModal } from './CallModal';
import { ChatPage } from './ChatPage';
import { CreatePostModal } from './CreatePostModal';
import { CrushAnonymousPage } from './CrushAnonymousPage';
import { DepartmentGroupChatPage } from './DepartmentGroupChatPage';
import { DepartmentGroupInfoPage } from './DepartmentGroupInfoPage';
import { EditProfilePage } from './EditProfilePage';
import { EventsPage } from './EventsPage';
import { ExplorePage } from './ExplorePage';
import { HomePostBox } from './HomePostBox';
import { MarketplacePage } from './MarketplacePage';
import { ProgressiveImage, setFeedVideosSuspended } from './MediaViewer';
import { NotificationsPage } from './NotificationsPage';
import { OwnerDashboardPage } from './OwnerDashboardPage';
import { PhotoViewerModal, type PhotoTarget } from './PhotoViewerModal';
import { PostCard } from './PostCard';
import { PostDetailPage } from './PostDetailPage';
import { ProfilePage } from './ProfilePage';
import { RealGistPage } from './RealGistPage';
import { SchoolUpdatesPage } from './SchoolUpdatesPage';
import { SettingsPage } from './SettingsPage';
import { LegalInfoPage } from './LegalInfoPage';
import {
  SiteFooter,
  getLegalPageFromPath,
  getPathForLegalPage,
  type LegalPageType,
} from './SiteFooter';
import { StatusBar } from './StatusBar';
import { StatusViewerModal } from './StatusViewerModal';

type NavTab = 'home' | 'explore' | 'map' | 'profile';

type SubView =
  | { type: 'profile'; userId: string }
  | { type: 'settings' }
  | { type: 'edit-profile' }
  | { type: 'blocked-users' }
  | { type: 'chat'; partner: UserSummary | null; chatId?: string | null; marketItem?: MarketplaceItem | null }
  | { type: 'department-group-chat' }
  | { type: 'department-group-info' }
  | { type: 'school-updates' }
  | { type: 'events'; eventId?: string | null }
  | { type: 'marketplace'; itemId?: string | null }
  | { type: 'owner-dashboard' }
  | { type: 'real-gist' }
  | { type: 'crush-anonymous' }
  | { type: 'artist-meet'; artistId?: string | null }
  | { type: 'notifications' }
  | { type: 'post'; postId: string }
  | { type: 'legal'; page: LegalPageType }
  | null;

interface HomePageProps {
  user: User;
  token: string;
  theme: ThemeMode;
  onToggleTheme: (nextTheme: ThemeMode) => void;
  onUserUpdated: (updated: User) => void;
  onSignOut: () => void;
  onAccountDeleted: () => void;
  initialLegalPage?: LegalPageType | null;
}

export function HomePage({
  user,
  token,
  theme,
  onToggleTheme,
  onUserUpdated,
  onSignOut,
  onAccountDeleted,
  initialLegalPage = null,
}: HomePageProps) {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [subViewStack, setSubViewStack] = useState<Exclude<SubView, null>[]>(() =>
    initialLegalPage ? [{ type: 'legal', page: initialLegalPage }] : [],
  );
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [sponsoredMarkets, setSponsoredMarkets] = useState<MarketplaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showingSavedBanner, setShowingSavedBanner] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [announcement, setAnnouncement] = useState<HomeAnnouncement | null>(null);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [toastMessage, setToastMessage] = useState('');
  const [photoTarget, setPhotoTarget] = useState<PhotoTarget | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  // Home Search Bar state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  // Instagram-style 24h Status state
  const [myStatusGroup, setMyStatusGroup] = useState<UserStatusGroup | null>(null);
  const [statusGroups, setStatusGroups] = useState<UserStatusGroup[]>([]);
  const [statusesLoading, setStatusesLoading] = useState(true);
  const [addStatusOpen, setAddStatusOpen] = useState(false);
  const [statusViewerState, setStatusViewerState] = useState<{
    userId: string;
    nonce: number;
  } | null>(null);

  // Pull-to-refresh state
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  const currentSubView: SubView =
    subViewStack.length > 0 ? subViewStack[subViewStack.length - 1] : null;

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(''), 2500);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const fetchUnreadCounts = useCallback(
    async (optimisticUnreadMessages?: number, skipFetch = false) => {
      if (typeof optimisticUnreadMessages === 'number') {
        setUnreadMessages(Math.max(0, optimisticUnreadMessages));
      }
      if (skipFetch) return;
      try {
        const [notifRes, msgRes] = await Promise.all([
          fetchWithTimeout(
            '/api/notifications/unread-count',
            { headers: { Authorization: `Bearer ${token}` } },
            DEFAULT_FETCH_TIMEOUT_MS,
          ),
          fetchWithTimeout(
            '/api/messages/unread-count',
            { headers: { Authorization: `Bearer ${token}` } },
            DEFAULT_FETCH_TIMEOUT_MS,
          ),
        ]);

        if (notifRes.ok) {
          const notifData = await notifRes.json().catch(() => ({ count: 0 }));
          if (typeof notifData.count === 'number') {
            setUnreadNotifications(notifData.count);
          }
        }

        if (msgRes.ok) {
          const msgData = await msgRes.json().catch(() => ({ count: 0 }));
          if (typeof msgData.count === 'number') {
            setUnreadMessages(msgData.count);
          }
        }
      } catch {
        // Ignore transient network errors during background poll
      }
    },
    [token],
  );

  useEffect(() => {
    // Only poll unread counts while on top-level tabs and visible
    if (currentSubView !== null) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void fetchUnreadCounts();
    }, 30000);
    return () => window.clearInterval(interval);
  }, [fetchUnreadCounts, currentSubView]);

  // Real-time visit tracking (deferred so feed loads first), 60s heartbeat, and leave on unload
  useEffect(() => {
    const visitTimer = window.setTimeout(() => {
      fetchWithTimeout(
        '/api/analytics/visit',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      ).catch(() => {});
    }, 1500);

    const hb = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      fetchWithTimeout(
        '/api/analytics/heartbeat',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      ).catch(() => {});
    }, 60000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchWithTimeout(
          '/api/analytics/heartbeat',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => {});
      }
    };

    const handleLeave = () => {
      try {
        fetchWithTimeout(
          '/api/analytics/leave',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => {});
      } catch {
        // Ignore leave beacon failure
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleLeave);
    window.addEventListener('beforeunload', handleLeave);

    return () => {
      window.clearTimeout(visitTimer);
      window.clearInterval(hb);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleLeave);
      window.removeEventListener('beforeunload', handleLeave);
    };
  }, [token]);

  // Global online presence tracking & incoming call listener (DM + Departmental Group Calls)
  useEffect(() => {
    const stopPresence = startGlobalOnlinePresence(user.id);
    const stopCalls = callEngine.initForUser(user, token);
    return () => {
      stopPresence();
      stopCalls();
    };
  }, [
    token,
    user.id,
    user.fullName,
    user.nickname,
    user.department,
    user.level,
    user.departmentUnlocked,
    user.profilePhoto,
    user.isOwner,
  ]);

  const fetchStatuses = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(
        '/api/statuses',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const myGrp = (data.myGroup as UserStatusGroup | null) ?? null;
      const grps = Array.isArray(data.groups) ? (data.groups as UserStatusGroup[]) : [];
      setMyStatusGroup(myGrp);
      setStatusGroups(grps);
      void saveCachedStatuses(user.id, myGrp, grps);
    } catch {
      // Keep existing/cached statuses on transient network issue / timeout
    } finally {
      setStatusesLoading(false);
    }
  }, [token, user.id]);

  const fetchFeed = useCallback(
    async (isRefresh = false) => {
      let hasCachedData = posts.length > 0;
      if (!isRefresh) {
        const [cachedFeed, cachedStatuses] = await Promise.all([
          loadCachedFeed(user.id),
          loadCachedStatuses<UserStatusGroup>(user.id),
        ]);
        if (cachedStatuses) {
          setMyStatusGroup(cachedStatuses.myGroup);
          setStatusGroups(cachedStatuses.groups);
          setStatusesLoading(false);
        }
        if (cachedFeed && cachedFeed.posts.length > 0) {
          hasCachedData = true;
          setPosts(cachedFeed.posts);
          setHasMorePosts(cachedFeed.hasMore);
          setNextCursor(cachedFeed.nextCursor);
          setLoading(false);
          if (cachedFeed.isStale) {
            setShowingSavedBanner(true);
          }
        } else {
          setLoading(true);
        }
      } else {
        setRefreshing(true);
      }
      setFeedError('');

      // Load statuses, unread counts, announcement, and sponsored markets independently so nothing blocks posts
      void fetchStatuses();
      void fetchUnreadCounts();
      fetchWithTimeout(
        '/api/announcement',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      )
        .then((annRes) => (annRes.ok ? annRes.json() : null))
        .then((annData) => {
          if (annData && annData.announcement) {
            const ann = annData.announcement as HomeAnnouncement;
            setAnnouncement(ann);
            setAnnouncementDismissed(isAnnouncementDismissedToday(ann.id));
          } else if (annData) {
            setAnnouncement(null);
          }
        })
        .catch(() => {});

      fetchWithTimeout(
        '/api/marketplace?sponsoredOnly=1&limit=10',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      )
        .then((spRes) => (spRes.ok ? spRes.json() : null))
        .then((spData) => {
          if (spData) {
            setSponsoredMarkets(
              Array.isArray(spData.items) ? (spData.items as MarketplaceItem[]) : [],
            );
          }
        })
        .catch(() => {});

      let slowTimer = 0;
      if (hasCachedData) {
        slowTimer = window.setTimeout(() => {
          setShowingSavedBanner(true);
        }, 4000);
      }

      try {
        const res = await fetchWithTimeout(
          '/api/posts?limit=10',
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );

        if (!res.ok) {
          if (hasCachedData) {
            setShowingSavedBanner(true);
          } else {
            setFeedError(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'No internet. Tap to retry when online.'
                : 'Could not load campus feed. Tap to retry.',
            );
          }
          return;
        }

        const data = await res.json().catch(() => ({ posts: [] }));
        const freshPosts = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
        const more = Boolean(data.hasMore);
        const cursor = typeof data.nextCursor === 'number' ? data.nextCursor : null;
        setPosts(freshPosts);
        setHasMorePosts(more);
        setNextCursor(cursor);
        setShowingSavedBanner(false);
        setFeedError('');
        void saveCachedFeed(user.id, freshPosts, more, cursor);
      } catch {
        if (hasCachedData) {
          setShowingSavedBanner(true);
        } else {
          setFeedError(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'No internet. Check your connection and tap to retry.'
              : 'Network took too long. Tap to retry.',
          );
        }
      } finally {
        window.clearTimeout(slowTimer);
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, user.id, fetchStatuses, fetchUnreadCounts],
  );

  const loadMoreFeedPosts = useCallback(async () => {
    if (loadingMorePosts || !hasMorePosts || !nextCursor) return;
    setLoadingMorePosts(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts?limit=10&before=${encodeURIComponent(String(nextCursor))}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        showToast('Could not load more posts. Try again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      const olderPosts = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
      const more = Boolean(data.hasMore);
      const cursor = typeof data.nextCursor === 'number' ? data.nextCursor : null;
      setPosts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const uniqueOlder = olderPosts.filter((p) => !existingIds.has(p.id));
        return [...prev, ...uniqueOlder];
      });
      setHasMorePosts(more);
      setNextCursor(cursor);
    } catch {
      showToast('Could not load more posts. Try again.');
    } finally {
      setLoadingMorePosts(false);
    }
  }, [loadingMorePosts, hasMorePosts, nextCursor, token, showToast]);

  useEffect(() => {
    void fetchFeed(false);
  }, [fetchFeed]);

  // Automatically recover when internet reconnects
  useEffect(() => {
    const handleOnline = () => {
      void fetchFeed(true);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [fetchFeed]);

  // Auto-load next 10 posts when scrolling near the bottom of Home Feed
  useEffect(() => {
    if (activeTab !== 'home' || currentSubView !== null || !hasMorePosts || loading) return;
    const el = loadMoreSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreFeedPosts();
        }
      },
      { rootMargin: '250px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeTab, currentSubView, hasMorePosts, loading, loadMoreFeedPosts]);

  // Pause feed videos immediately when modals open
  useEffect(() => {
    setFeedVideosSuspended(composerOpen || Boolean(photoTarget) || Boolean(statusViewerState));
  }, [composerOpen, photoTarget, statusViewerState]);

  // Real user search by Full Name, Nickname, Department
  useEffect(() => {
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
          {
            headers: { Authorization: `Bearer ${token}` },
          },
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
  }, [searchQuery, token]);

  const openLegalPage = useCallback((page: LegalPageType, replace = false) => {
    const targetPath = getPathForLegalPage(page);
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState(null, '', targetPath);
      } else {
        window.history.pushState(null, '', targetPath);
      }
    }
    setSubViewStack((prev) => {
      const top = prev[prev.length - 1];
      if (top?.type === 'legal') {
        if (top.page === page) return prev;
        return [...prev.slice(0, -1), { type: 'legal', page }];
      }
      return [...prev, { type: 'legal', page }];
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const legalFromUrl = getLegalPageFromPath(window.location.pathname);
      if (legalFromUrl) {
        setSubViewStack((prev) => {
          const top = prev[prev.length - 1];
          if (top?.type === 'legal') {
            if (top.page === legalFromUrl) return prev;
            return [...prev.slice(0, -1), { type: 'legal', page: legalFromUrl }];
          }
          return [...prev, { type: 'legal', page: legalFromUrl }];
        });
      } else {
        setSubViewStack((prev) => prev.filter((item) => item.type !== 'legal'));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function resetLegalUrlIfNeeded() {
    if (getLegalPageFromPath(window.location.pathname) !== null) {
      window.history.pushState(null, '', '/');
    }
  }

  function selectTab(tab: NavTab) {
    resetLegalUrlIfNeeded();
    setActiveTab(tab);
    setSubViewStack([]);
    void fetchUnreadCounts();
  }

  function pushSubView(view: Exclude<SubView, null>) {
    if (view.type !== 'legal') {
      resetLegalUrlIfNeeded();
    }
    setSubViewStack((prev) => [...prev, view]);
  }

  function openMessagesPage() {
    if (currentSubView?.type === 'chat' && currentSubView.partner === null) return;
    resetLegalUrlIfNeeded();
    setSubViewStack([{ type: 'chat', partner: null }]);
  }

  async function openDirectChat(partner: UserSummary, marketItem?: MarketplaceItem | null) {
    if (!partner?.id) return;
    const pair = [user.id, partner.id].sort();
    let chatId = `${pair[0]}__${pair[1]}`;
    let resolvedPartner = partner;
    try {
      const res = await fetchWithTimeout(
        `/api/messages/room/${encodeURIComponent(partner.id)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (typeof data.chatRoomId === 'string' && data.chatRoomId) {
          chatId = data.chatRoomId;
        }
        if (data.partner) {
          resolvedPartner = data.partner as UserSummary;
        }
      }
    } catch {
      // Fall back to deterministic room ID so chat still opens cleanly
    }
    pushSubView({
      type: 'chat',
      partner: resolvedPartner,
      chatId,
      marketItem: marketItem ?? null,
    });
  }

  function openNotificationsPage() {
    if (currentSubView?.type === 'notifications') return;
    resetLegalUrlIfNeeded();
    setSubViewStack([{ type: 'notifications' }]);
  }

  function popSubView() {
    setSubViewStack((prev) => {
      const leaving = prev[prev.length - 1];
      const next = prev.slice(0, -1);
      const nextTop = next[next.length - 1];
      if (nextTop?.type === 'legal') {
        const targetPath = getPathForLegalPage(nextTop.page);
        if (window.location.pathname !== targetPath) {
          window.history.replaceState(null, '', targetPath);
        }
      } else if (getLegalPageFromPath(window.location.pathname) !== null) {
        window.history.pushState(null, '', '/');
      }
      if (leaving?.type === 'chat') {
        void fetchUnreadCounts();
      }
      return next;
    });
  }

  function openUserProfile(targetUserId: string) {
    if (targetUserId === user.id && subViewStack.length === 0 && activeTab === 'profile') {
      return;
    }
    pushSubView({ type: 'profile', userId: targetUserId });
  }

  function handleTouchStart(e: TouchEvent) {
    if (activeTab !== 'home' || currentSubView !== null) return;
    if (window.scrollY <= 2) {
      touchStartYRef.current = e.touches[0].clientY;
    } else {
      touchStartYRef.current = null;
    }
  }

  function handleTouchMove(e: TouchEvent) {
    if (touchStartYRef.current === null || refreshing) return;
    const delta = e.touches[0].clientY - touchStartYRef.current;
    if (delta > 0 && window.scrollY <= 2) {
      setPullDistance(Math.min(84, delta * 0.5));
    } else {
      setPullDistance(0);
    }
  }

  function handleTouchEnd() {
    if (pullDistance >= 56 && !refreshing) {
      fetchFeed(true);
    }
    touchStartYRef.current = null;
    setPullDistance(0);
  }

  function handlePostCreated(newPost: Post) {
    setPosts((prev) => {
      const next = [newPost, ...prev];
      void saveCachedFeed(user.id, next, hasMorePosts, nextCursor);
      return next;
    });
    selectTab('home');
  }

  function handleLikeUpdated(postId: string, liked: boolean, likesCount: number) {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p)),
    );
    void updateCachedPostInFeed(user.id, postId, (p) => ({
      ...p,
      likedByMe: liked,
      likesCount,
    }));
  }

  function handleCommentAdded(postId: string, comment: PostComment, commentsCount: number) {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, commentsCount, comments: [...p.comments, comment] }
          : p,
      ),
    );
    void updateCachedPostInFeed(user.id, postId, (p) => ({
      ...p,
      commentsCount,
      comments: [...p.comments, comment],
    }));
  }

  function handleProfileOrPhotoUpdated(updatedUser: User) {
    onUserUpdated(updatedUser);
    setProfileRefreshKey((k) => k + 1);
    fetchFeed(true);
  }

  function handlePostUpdated(updatedPost: Post) {
    setPosts((prev) => prev.map((p) => (p.id === updatedPost.id ? updatedPost : p)));
    void updateCachedPostInFeed(user.id, updatedPost.id, () => updatedPost);
    setProfileRefreshKey((k) => k + 1);
    showToast('Post updated.');
  }

  function handlePostPinned(postId: string, isPinned: boolean) {
    setPosts((prev) => {
      const now = Date.now();
      const updated = prev.map((p) =>
        p.id === postId ? { ...p, isPinned, pinnedAt: isPinned ? now : null } : p,
      );
      return [...updated].sort((a, b) => {
        const aPin = a.isPinned ? 1 : 0;
        const bPin = b.isPinned ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        if (aPin && bPin) return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
        return b.createdAt - a.createdAt;
      });
    });
  }

  function handlePostDeleted(postId: string) {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setProfileRefreshKey((k) => k + 1);
  }

  const handleStatusViewed = useCallback((statusId: string) => {
    setStatusGroups((prev) =>
      prev.map((grp) => {
        if (!grp.items.some((it) => it.id === statusId)) return grp;
        const nextItems = grp.items.map((it) =>
          it.id === statusId ? { ...it, viewedByMe: true } : it,
        );
        return {
          ...grp,
          items: nextItems,
          hasUnviewed: nextItems.some((it) => !it.viewedByMe),
        };
      }),
    );
  }, []);

  const handleStatusDeleted = useCallback((statusId: string) => {
    setMyStatusGroup((prev) => {
      if (!prev) return null;
      const nextItems = prev.items.filter((it) => it.id !== statusId);
      return nextItems.length > 0 ? { ...prev, items: nextItems } : null;
    });
    setStatusGroups((prev) =>
      prev
        .map((grp) => {
          const nextItems = grp.items.filter((it) => it.id !== statusId);
          return {
            ...grp,
            items: nextItems,
            hasUnviewed: nextItems.some((it) => !it.viewedByMe),
          };
        })
        .filter((grp) => grp.items.length > 0),
    );
  }, []);

  function renderMainContent() {
    if (currentSubView) {
      if (currentSubView.type === 'profile') {
        return (
          <ProfilePage
            profileUserId={currentSubView.userId}
            currentUser={user}
            token={token}
            canGoBack
            refreshKey={profileRefreshKey}
            onBack={popSubView}
            onOpenSettings={() => pushSubView({ type: 'settings' })}
            onOpenChat={(partner) => void openDirectChat(partner)}
            onOpenProfile={openUserProfile}
            onOpenPhoto={setPhotoTarget}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'settings') {
        return (
          <SettingsPage
            theme={theme}
            token={token}
            isOwner={user.isOwner}
            onBack={popSubView}
            onOpenEditProfile={() => pushSubView({ type: 'edit-profile' })}
            onToggleTheme={onToggleTheme}
            onOpenBlockedUsers={() => pushSubView({ type: 'blocked-users' })}
            onOpenOwnerDashboard={() => pushSubView({ type: 'owner-dashboard' })}
            onOpenLegalPage={(page) => openLegalPage(page)}
            onLogOut={onSignOut}
            onAccountDeleted={onAccountDeleted}
          />
        );
      }

      if (currentSubView.type === 'legal') {
        return (
          <LegalInfoPage
            page={currentSubView.page}
            onBack={popSubView}
            onSelectPage={(page) => openLegalPage(page, true)}
          />
        );
      }

      if (currentSubView.type === 'edit-profile') {
        return (
          <EditProfilePage
            user={user}
            token={token}
            onBack={popSubView}
            onSaved={handleProfileOrPhotoUpdated}
          />
        );
      }

      if (currentSubView.type === 'blocked-users') {
        return (
          <BlockedUsersPage
            token={token}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onUnblocked={(nick) => {
              showToast(`Unblocked @${nick}.`);
              fetchFeed(true);
            }}
          />
        );
      }

      if (currentSubView.type === 'chat') {
        return (
          <ChatPage
            currentUser={user}
            token={token}
            initialPartner={currentSubView.partner}
            initialChatId={currentSubView.chatId ?? null}
            initialMarketItem={currentSubView.marketItem ?? null}
            canGoBack
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenMarketItem={(itemId) => pushSubView({ type: 'marketplace', itemId })}
            onUnreadMessagesChanged={fetchUnreadCounts}
          />
        );
      }

      if (currentSubView.type === 'department-group-chat') {
        return (
          <DepartmentGroupChatPage
            currentUser={user}
            token={token}
            onBack={popSubView}
            onOpenGroupInfo={() => pushSubView({ type: 'department-group-info' })}
            onOpenProfile={openUserProfile}
          />
        );
      }

      if (currentSubView.type === 'department-group-info') {
        return (
          <DepartmentGroupInfoPage
            currentUser={user}
            token={token}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onExitedGroup={(updatedUser) => {
              onUserUpdated(updatedUser);
              setSubViewStack([]);
              setActiveTab('explore');
              showToast('You exited your departmental group.');
            }}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'school-updates') {
        return (
          <SchoolUpdatesPage
            currentUserId={user.id}
            token={token}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'events') {
        return (
          <EventsPage
            token={token}
            currentUserId={user.id}
            currentUserIsOwner={user.isOwner}
            initialEventId={currentSubView.eventId ?? null}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'marketplace') {
        return (
          <MarketplacePage
            token={token}
            currentUser={user}
            initialItemId={currentSubView.itemId ?? null}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenChat={(partner, marketItem) => void openDirectChat(partner, marketItem ?? null)}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'owner-dashboard' && user.isOwner) {
        return (
          <OwnerDashboardPage
            token={token}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenChat={(partner) => void openDirectChat(partner)}
            onOpenMarketItem={(itemId) => pushSubView({ type: 'marketplace', itemId })}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'real-gist') {
        return (
          <RealGistPage
            token={token}
            currentUser={user}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
          />
        );
      }

      if (currentSubView.type === 'crush-anonymous') {
        return (
          <CrushAnonymousPage
            token={token}
            currentUser={user}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'artist-meet') {
        return (
          <ArtistMeetPage
            token={token}
            currentUser={user}
            initialArtistId={currentSubView.artistId ?? null}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenChat={(partner) => void openDirectChat(partner)}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'notifications') {
        return (
          <NotificationsPage
            token={token}
            onBack={popSubView}
            onNotificationsCleared={() => setUnreadNotifications(0)}
            onOpenProfile={openUserProfile}
            onOpenPost={(postId) => pushSubView({ type: 'post', postId })}
            onOpenChat={(partner) => void openDirectChat(partner)}
            onOpenGroupChat={() => pushSubView({ type: 'department-group-chat' })}
            onOpenSchoolUpdates={() => pushSubView({ type: 'school-updates' })}
            onOpenEvent={(eventId) => pushSubView({ type: 'events', eventId })}
            onOpenMarketplaceItem={(itemId) => pushSubView({ type: 'marketplace', itemId })}
            onOpenRealGist={() => pushSubView({ type: 'real-gist' })}
            onOpenCrushAnonymous={() => pushSubView({ type: 'crush-anonymous' })}
            onOpenArtistMeet={(artistId) =>
              pushSubView({ type: 'artist-meet', artistId: artistId ?? null })
            }
          />
        );
      }

      if (currentSubView.type === 'post') {
        return (
          <PostDetailPage
            postId={currentSubView.postId}
            token={token}
            currentUserId={user.id}
            currentUserIsOwner={user.isOwner}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onPostUpdated={handlePostUpdated}
            onPostDeleted={handlePostDeleted}
            onShareToast={showToast}
          />
        );
      }
    }

    if (activeTab === 'profile') {
      return (
        <ProfilePage
          profileUserId={user.id}
          currentUser={user}
          token={token}
          canGoBack={false}
          refreshKey={profileRefreshKey}
          onBack={() => selectTab('home')}
          onOpenSettings={() => pushSubView({ type: 'settings' })}
          onOpenChat={(partner) => void openDirectChat(partner)}
          onOpenProfile={openUserProfile}
          onOpenPhoto={setPhotoTarget}
          onShareToast={showToast}
        />
      );
    }

    if (activeTab === 'explore') {
      return (
        <ExplorePage
          currentUserId={user.id}
          currentUser={user}
          token={token}
          onOpenGroupChat={() => pushSubView({ type: 'department-group-chat' })}
          onOpenSchoolUpdates={() => pushSubView({ type: 'school-updates' })}
          onOpenEvents={() => pushSubView({ type: 'events', eventId: null })}
          onOpenMarketplace={(itemId) =>
            pushSubView({ type: 'marketplace', itemId: itemId ?? null })
          }
          onOpenRealGist={() => pushSubView({ type: 'real-gist' })}
          onOpenCrushAnonymous={() => pushSubView({ type: 'crush-anonymous' })}
          onOpenArtistMeet={() => pushSubView({ type: 'artist-meet', artistId: null })}
        />
      );
    }

    if (activeTab === 'map') {
      return (
        <BoriMapPage
          token={token}
          onOpenMarketItem={(itemId) => pushSubView({ type: 'marketplace', itemId })}
          onOpenProfile={openUserProfile}
        />
      );
    }

    // Home Tab
    const hasSearchQuery = searchQuery.trim().length > 0;

    return (
      <div className="space-y-3.5">
        {/* Pull-to-refresh visual indicator */}
        {(pullDistance > 8 || refreshing) && (
          <div
            className="flex items-center justify-center gap-2 text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] transition-all"
            style={{ height: refreshing ? 40 : pullDistance }}
          >
            <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
            <span>
              {refreshing
                ? 'Refreshing feed...'
                : pullDistance >= 56
                  ? 'Release to refresh'
                  : 'Pull to refresh'}
            </span>
          </div>
        )}

        {/* Advertise Here Banner - Top of Homepage */}
        <a
          href="https://wa.me/2349135374809?text=I%20want%20to%20advertise%20on%20Real%20Kenpoly%20Society"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2.5 bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-[#DDD6FE] dark:border-[#2C2342] surface-card px-4 py-2.5 hover:bg-[#FAF8FF] dark:hover:bg-[#1B1628] transition-colors"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#5B21B6] text-white flex items-center justify-center shrink-0">
              <Megaphone size={14} />
            </span>
            <span className="text-xs sm:text-sm font-bold text-[#4C1D95] dark:text-[#DDD6FE] leading-snug">
              Advertise Here - ₦2k per week - Click to DM
            </span>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-[#5B21B6] text-white text-[11px] font-bold shrink-0">
            DM
          </span>
        </a>

        {/* Owner Home Announcement Banner (dismissible for the day) */}
        {announcement && !announcementDismissed && (
          <div
            role="region"
            aria-label="Campus Announcement"
            className="flex items-start justify-between gap-3 bg-[#F5F3FF] dark:bg-[#1E1730] border-y sm:border sm:rounded-2xl border-[#C4B5FD] dark:border-[#3D2E63] px-4 py-3"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                Campus Announcement
              </p>
              <p className="text-sm font-semibold text-zinc-900 dark:text-white whitespace-pre-wrap break-words leading-snug">
                {announcement.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAnnouncementDismissed(true);
                dismissAnnouncementForToday(announcement.id);
              }}
              aria-label="Dismiss announcement"
              className="min-w-[36px] min-h-[36px] -mr-1 -mt-1 flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-white/70 dark:hover:bg-[#2A2142] cursor-pointer shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Top Search Bar */}
        <section
          aria-label="Search users"
          className="bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card px-4 py-3 space-y-3"
        >
          <div className="relative">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Full Name, Nickname, or Department..."
              aria-label="Search Kenpoly users"
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#F4F4F6] dark:bg-[#1C1926] pl-10 pr-10 py-2 text-base text-zinc-900 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#5B21B6] focus:bg-white dark:focus:bg-[#181522] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 cursor-pointer"
              >
                <X size={17} />
              </button>
            )}
          </div>

          {hasSearchQuery && (
            <div className="border-t border-zinc-100 dark:border-[#221F2D] pt-2">
              {searching ? (
                <p className="py-3 text-center text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Searching...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="py-3 text-center text-sm font-medium text-zinc-500 dark:text-zinc-400">
                  No user found.
                </p>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-[#221F2D]">
                  {searchResults.map((result) => (
                    <div key={result.id} className="flex items-center gap-3 py-2.5">
                      <Avatar
                        src={result.profilePhoto}
                        alt={result.fullName}
                        size="md"
                        onClick={() => openUserProfile(result.id)}
                      />
                      <button
                        type="button"
                        onClick={() => openUserProfile(result.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <p className="text-sm font-semibold text-zinc-900 dark:text-white hover:underline truncate">
                          {result.fullName}
                        </p>
                        <p className="text-xs font-medium text-[#5B21B6] dark:text-[#C4B5FD] truncate">
                          @{result.nickname}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                          {result.department} - {result.level}
                        </p>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Instagram-style Horizontal Status Row directly under Search Bar */}
        <StatusBar
          currentUser={user}
          myGroup={myStatusGroup}
          groups={statusGroups}
          loading={statusesLoading}
          onAddStatus={() => setAddStatusOpen(true)}
          onOpenGroup={(targetUserId) =>
            setStatusViewerState((prev) => ({
              userId: targetUserId,
              nonce: (prev?.nonce ?? 0) + 1,
            }))
          }
        />

        {/* Post Box directly under Status */}
        <HomePostBox
          currentUser={user}
          token={token}
          onOpenProfile={openUserProfile}
          onPostCreated={handlePostCreated}
        />

        {/* Actively Sponsored Marketplace Items at TOP of Home Feed */}
        {sponsoredMarkets.length > 0 && (
          <section
            aria-label="Sponsored Markets"
            className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#4C1D95] dark:text-[#C4B5FD]">
                <Sparkles size={14} />
                <span>Sponsored Market</span>
              </span>
              <button
                type="button"
                onClick={() => pushSubView({ type: 'marketplace', itemId: null })}
                className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:underline cursor-pointer"
              >
                Open Marketplace
              </button>
            </div>
            <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-0.5">
              {sponsoredMarkets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => pushSubView({ type: 'marketplace', itemId: item.id })}
                  className="w-48 shrink-0 rounded-xl border border-zinc-200 dark:border-[#2C283B] bg-[#FAFAFC] dark:bg-[#1A1724] overflow-hidden text-left cursor-pointer hover:border-[#5B21B6] transition-colors"
                >
                  <div className="relative h-28 bg-zinc-900">
                    {item.mediaType === 'photo' && item.mediaUrls[0] ? (
                      <ProgressiveImage
                        src={item.mediaUrls[0]}
                        alt={item.title}
                        containerClassName="w-full h-full"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-white">
                        <ShoppingBag size={24} />
                      </div>
                    )}
                    <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-[#4C1D95]/90 backdrop-blur-xs text-white text-[10px] font-semibold">
                      Sponsored
                    </span>
                  </div>
                  <div className="p-2.5 space-y-0.5">
                    <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                      {item.title}
                    </p>
                    <p className="text-sm font-bold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                      ₦{item.priceNgn.toLocaleString('en-NG')}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {item.location}
                      {item.boostEndsLabel ? ` · ${item.boostEndsLabel}` : ''}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {showingSavedBanner && posts.length > 0 && (
          <div className="bg-white dark:bg-[#14121B] sm:rounded-2xl border border-[#DDD6FE] dark:border-[#2C2342] px-4 py-2.5 flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-[#5B21B6] dark:text-[#C4B5FD]">
              Slow network, showing saved posts...
            </p>
            <button
              type="button"
              onClick={() => void fetchFeed(true)}
              className="text-xs font-bold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline shrink-0 cursor-pointer"
            >
              Refresh
            </button>
          </div>
        )}

        {feedError && posts.length === 0 && (
          <div
            role="alert"
            className="bg-white dark:bg-[#14121B] sm:rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-4 flex items-center justify-between gap-3"
          >
            <p className="text-sm font-medium text-[#4C1D95] dark:text-[#C4B5FD]">{feedError}</p>
            <button
              type="button"
              onClick={() => fetchFeed(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Posts Feed */}
        {loading && posts.length === 0 ? (
          <div className="space-y-4">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] p-4 space-y-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-36 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  <div className="h-3.5 w-4/5 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                </div>
                <div className="h-40 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            ))}
          </div>
        ) : posts.length === 0 && feedError ? (
          <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card px-6 py-12 text-center space-y-3">
            <p className="font-display text-base font-semibold text-zinc-900 dark:text-white">
              Tap to retry
            </p>
            <button
              type="button"
              onClick={() => fetchFeed(false)}
              className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw size={16} />
              <span>Retry</span>
            </button>
          </div>
        ) : !loading && !feedError && posts.length === 0 ? (
          <div className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card px-6 py-14 text-center">
            <p className="font-display text-base font-semibold text-zinc-900 dark:text-white">
              No posts yet. Be the first to post.
            </p>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <PlusSquare size={17} />
              <span>Create First Post</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                token={token}
                currentUserId={user.id}
                currentUserIsOwner={user.isOwner}
                onLikeUpdated={handleLikeUpdated}
                onCommentAdded={handleCommentAdded}
                onPostUpdated={handlePostUpdated}
                onPostDeleted={handlePostDeleted}
                onPostPinned={handlePostPinned}
                onRequestEdit={(p) => setEditingPost(p)}
                onShareToast={showToast}
                onOpenProfile={openUserProfile}
              />
            ))}

            {hasMorePosts && (
              <div ref={loadMoreSentinelRef} className="py-2 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMoreFeedPosts()}
                  disabled={loadingMorePosts}
                  className="min-h-[44px] px-5 rounded-xl bg-white dark:bg-[#14121B] border border-[#DDD6FE] dark:border-[#2E2544] text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#FAF8FF] dark:hover:bg-[#1B1628] disabled:opacity-60 cursor-pointer"
                >
                  {loadingMorePosts ? 'Loading more posts...' : 'Load more posts'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const viewerGroups = [
    ...(myStatusGroup ? [myStatusGroup] : []),
    ...statusGroups,
  ];

  return (
    <div
      className="min-h-screen bg-[#F6F6F8] dark:bg-[#0B0A0F] text-zinc-900 dark:text-[#F8F8FA] transition-colors"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Unified Sticky Top Header (Top-right order: Messages icon, Notification bell icon, Profile photo) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#14121B]/95 backdrop-blur-md border-b border-zinc-200/85 dark:border-[#262332]">
        <div className="max-w-6xl mx-auto h-full px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => selectTab('home')}
            className="cursor-pointer text-left shrink-0"
          >
            <BrandMark compact />
          </button>

          {/* Top-right exact order: (Owner Dashboard if Owner), Messages icon, Notification bell icon, Profile photo */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {user.isOwner && (
              <button
                type="button"
                onClick={() => pushSubView({ type: 'owner-dashboard' })}
                aria-label="Owner Dashboard"
                className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  currentSubView?.type === 'owner-dashboard'
                    ? 'bg-[#4C1D95] text-white'
                    : 'bg-zinc-100 dark:bg-[#211C30] text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-zinc-200/75'
                }`}
              >
                <Crown size={15} />
                <span className="hidden sm:inline">Owner Dashboard</span>
              </button>
            )}

            <button
              type="button"
              onClick={openMessagesPage}
              aria-label={unreadMessages > 0 ? `Messages, ${unreadMessages} unread` : 'Messages'}
              className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                currentSubView?.type === 'chat'
                  ? 'bg-[#F3EFFA] dark:bg-[#231B36] text-[#4C1D95] dark:text-[#C4B5FD]'
                  : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30]'
              }`}
            >
              <MessageCircle size={22} strokeWidth={2} />
              {unreadMessages > 0 && (
                <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
                  {unreadMessages > 99 ? '99+' : unreadMessages}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={openNotificationsPage}
              aria-label={
                unreadNotifications > 0
                  ? `Notifications, ${unreadNotifications} unread`
                  : 'Notifications'
              }
              className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                currentSubView?.type === 'notifications'
                  ? 'bg-[#F3EFFA] dark:bg-[#231B36] text-[#4C1D95] dark:text-[#C4B5FD]'
                  : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30]'
              }`}
            >
              <Bell size={22} strokeWidth={2} />
              {unreadNotifications > 0 && (
                <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                </span>
              )}
            </button>

            <div className="min-w-[44px] min-h-[44px] flex items-center justify-center">
              <Avatar
                src={user.profilePhoto}
                alt={user.fullName}
                size="sm"
                onClick={() => selectTab('profile')}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Main Responsive Container */}
      <div className="max-w-6xl mx-auto lg:grid lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,560px)_280px] lg:gap-8 lg:px-6">
        {/* Desktop Left Navigation Rail (4 primary items matching bottom nav) */}
        <aside className="hidden lg:flex flex-col justify-between sticky top-14 h-[calc(100vh-56px)] py-6 border-r border-zinc-200/80 dark:border-[#262332] pr-5 bg-[#F6F6F8] dark:bg-[#0B0A0F]">
          <div className="space-y-6">
            <nav aria-label="Primary navigation" className="space-y-1.5">
              {/* 1. Home */}
              <button
                type="button"
                onClick={() => selectTab('home')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'home' && !currentSubView
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-white dark:hover:bg-[#1B1726]'
                }`}
              >
                <HomeIcon size={20} />
                <span>Home</span>
              </button>

              {/* 2. Explore */}
              <button
                type="button"
                onClick={() => selectTab('explore')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  (activeTab === 'explore' && !currentSubView) ||
                  currentSubView?.type === 'department-group-chat' ||
                  currentSubView?.type === 'department-group-info' ||
                  currentSubView?.type === 'school-updates' ||
                  currentSubView?.type === 'events' ||
                  currentSubView?.type === 'marketplace' ||
                  currentSubView?.type === 'real-gist' ||
                  currentSubView?.type === 'crush-anonymous'
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-white dark:hover:bg-[#1B1726]'
                }`}
              >
                <Compass size={20} />
                <span>Explore</span>
              </button>

              {/* 3. Bori Map */}
              <button
                type="button"
                onClick={() => selectTab('map')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'map' && !currentSubView
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-white dark:hover:bg-[#1B1726]'
                }`}
              >
                <MapPin size={20} />
                <span>Bori Map</span>
              </button>

              {/* 4. Profile */}
              <button
                type="button"
                onClick={() => selectTab('profile')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'profile' && !currentSubView
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-white dark:hover:bg-[#1B1726]'
                }`}
              >
                <UserIcon size={20} />
                <span>Profile</span>
              </button>
            </nav>

            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <PlusSquare size={18} />
              <span>Post</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => pushSubView({ type: 'settings' })}
            className="w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-white dark:hover:bg-[#1B1726] transition-colors cursor-pointer"
          >
            <SettingsIcon size={18} />
            <span>Settings</span>
          </button>
        </aside>

        {/* Center Main Content */}
        <main className="w-full max-w-[560px] mx-auto pb-24 lg:pb-10 lg:py-6">
          {renderMainContent()}
          <SiteFooter
            activePage={currentSubView?.type === 'legal' ? currentSubView.page : null}
            onOpenLegalPage={(page) => openLegalPage(page)}
          />
        </main>

        {/* Desktop Right Account Panel */}
        <aside className="hidden xl:block py-6">
          <div className="sticky top-20 bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-5 space-y-4">
            <div className="flex items-center gap-3">
              <Avatar
                src={user.profilePhoto}
                alt={user.fullName}
                size="lg"
                onClick={() => selectTab('profile')}
              />
              <button
                type="button"
                onClick={() => selectTab('profile')}
                className="min-w-0 text-left cursor-pointer"
              >
                <p className="font-display text-sm font-bold text-zinc-900 dark:text-white hover:underline truncate">
                  {user.fullName}
                </p>
                <p className="text-xs font-medium text-[#5B21B6] dark:text-[#C4B5FD] truncate">
                  @{user.nickname}
                </p>
              </button>
            </div>
            <div className="pt-3 border-t border-zinc-100 dark:border-[#221F2D] text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
              <p className="font-medium text-zinc-900 dark:text-white">{user.department}</p>
              <p>{user.level}</p>
            </div>
            <button
              type="button"
              onClick={() => fetchFeed(true)}
              disabled={refreshing}
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#F6F6F8] dark:bg-[#1B1824] hover:bg-zinc-200/70 dark:hover:bg-[#231E30] text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
            {user.isOwner && (
              <button
                type="button"
                onClick={() => pushSubView({ type: 'owner-dashboard' })}
                className="w-full min-h-[44px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                <Crown size={15} />
                <span>Owner Dashboard</span>
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile / Tablet Fixed Bottom Navigation Bar (ONLY 4 BUTTONS: Home, Explore, Bori Map, Profile) */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#14121B]/95 backdrop-blur-md border-t border-zinc-200/85 dark:border-[#262332] pb-safe"
      >
        <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
          {/* 1. Home */}
          <button
            type="button"
            onClick={() => selectTab('home')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'home' && !currentSubView
                ? 'text-[#4C1D95] dark:text-[#C4B5FD]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <HomeIcon size={21} strokeWidth={activeTab === 'home' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">Home</span>
          </button>

          {/* 2. Explore */}
          <button
            type="button"
            onClick={() => selectTab('explore')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              (activeTab === 'explore' && !currentSubView) ||
              currentSubView?.type === 'department-group-chat' ||
              currentSubView?.type === 'department-group-info' ||
              currentSubView?.type === 'school-updates' ||
              currentSubView?.type === 'events' ||
              currentSubView?.type === 'marketplace' ||
              currentSubView?.type === 'real-gist' ||
              currentSubView?.type === 'crush-anonymous'
                ? 'text-[#4C1D95] dark:text-[#C4B5FD]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Compass
              size={21}
              strokeWidth={
                (activeTab === 'explore' && !currentSubView) ||
                currentSubView?.type === 'department-group-chat' ||
                currentSubView?.type === 'department-group-info' ||
                currentSubView?.type === 'school-updates' ||
                currentSubView?.type === 'events' ||
                currentSubView?.type === 'marketplace' ||
                currentSubView?.type === 'real-gist' ||
                currentSubView?.type === 'crush-anonymous'
                  ? 2.4
                  : 1.9
              }
            />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">Explore</span>
          </button>

          {/* 3. Bori Map */}
          <button
            type="button"
            onClick={() => selectTab('map')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'map' && !currentSubView
                ? 'text-[#4C1D95] dark:text-[#C4B5FD]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <MapPin size={21} strokeWidth={activeTab === 'map' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">Bori Map</span>
          </button>

          {/* 4. Profile */}
          <button
            type="button"
            onClick={() => selectTab('profile')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'profile' && !currentSubView
                ? 'text-[#4C1D95] dark:text-[#C4B5FD]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <UserIcon size={21} strokeWidth={activeTab === 'profile' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">Profile</span>
          </button>
        </div>
      </nav>

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-2rem)] bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg text-center"
        >
          {toastMessage}
        </div>
      )}

      {/* Create / Edit Post Modal */}
      <CreatePostModal
        isOpen={composerOpen || Boolean(editingPost)}
        token={token}
        editingPost={editingPost}
        onClose={() => {
          setComposerOpen(false);
          setEditingPost(null);
        }}
        onCreated={handlePostCreated}
        onUpdated={handlePostUpdated}
      />

      {/* Add 24h Status Modal */}
      <AddStatusModal
        isOpen={addStatusOpen}
        token={token}
        onClose={() => setAddStatusOpen(false)}
        onCreated={() => {
          fetchStatuses();
          showToast('Status shared for 24 hours.');
        }}
      />

      {/* Full-Screen Instagram-Style Status Viewer — cleanly unmounts & destroys on close */}
      {statusViewerState && viewerGroups.length > 0 && (
        <StatusViewerModal
          key={`${statusViewerState.userId}-${statusViewerState.nonce}`}
          groups={viewerGroups}
          initialUserId={statusViewerState.userId}
          currentUserId={user.id}
          currentUserIsOwner={user.isOwner}
          token={token}
          onClose={() => setStatusViewerState(null)}
          onStatusViewed={handleStatusViewed}
          onStatusDeleted={handleStatusDeleted}
          onOpenProfile={openUserProfile}
        />
      )}

      {/* Full Photo Zoom Modal (Profile Page only) */}
      <PhotoViewerModal
        target={photoTarget}
        currentUserId={user.id}
        token={token}
        onClose={() => setPhotoTarget(null)}
        onPhotoUpdated={handleProfileOrPhotoUpdated}
      />

      {/* Global Audio / Video Call Overlay (1-on-1 DM & Departmental Group Calls) */}
      <CallModal currentUser={user} />
    </div>
  );
}
