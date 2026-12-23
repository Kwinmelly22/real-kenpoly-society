import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Compass,
  Crown,
  Home as HomeIcon,
  MapPin,
  Megaphone,
  MessageCircle,
  Plus,
  PlusSquare,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Tag,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  ActiveAdvert,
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
  fetchWithTimeout,
  loadCachedFeed,
  loadCachedStatuses,
  saveCachedFeed,
  saveCachedStatuses,
  updateCachedPostInFeed,
} from '../utils/network';
import { callEngine } from '../utils/callEngine';
import { startGlobalOnlinePresence } from '../utils/presence';
import { AddStatusModal } from './AddStatusModal';
import { AdvertisePage } from './AdvertisePage';
import { AdvertRequestsPage } from './AdvertRequestsPage';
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
import { MarketplacePage } from './MarketplacePage';
import { setFeedVideosSuspended } from './MediaViewer';
import { NotificationsPage } from './NotificationsPage';
import { OwnerDashboardPage } from './OwnerDashboardPage';
import { PhotoViewerModal, type PhotoTarget } from './PhotoViewerModal';
import { PostCard } from './PostCard';
import { PostDetailPage } from './PostDetailPage';
import { ProfilePage } from './ProfilePage';
import { RealGistPage } from './RealGistPage';
import { SchoolUpdatesPage } from './SchoolUpdatesPage';
import { SearchPage } from './SearchPage';
import { SettingsPage } from './SettingsPage';
import { LegalInfoPage } from './LegalInfoPage';
import {
  SiteFooter,
  getLegalPageFromPath,
  getPathForLegalPage,
  type LegalPageType,
} from './SiteFooter';
import { SponsoredAdvertCard } from './SponsoredAdvertCard';
import { StatusBar } from './StatusBar';
import { StatusViewerModal } from './StatusViewerModal';

type FeedTab = 'foryou' | 'following' | 'mutuals';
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
  | { type: 'advertise' }
  | { type: 'advert-requests' }
  | { type: 'real-gist' }
  | { type: 'crush-anonymous' }
  | { type: 'artist-meet'; artistId?: string | null }
  | { type: 'notifications' }
  | { type: 'search' }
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
  const [fypTab, setFypTab] = useState<FeedTab>('foryou');
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [toastMessage, setToastMessage] = useState('');
  const [photoTarget, setPhotoTarget] = useState<PhotoTarget | null>(null);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  // Following tab state
  const [followingPosts, setFollowingPosts] = useState<Post[]>([]);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [followingNextCursor, setFollowingNextCursor] = useState<number | null>(null);
  const [followingLoading, setFollowingLoading] = useState(false);
  const [followingLoadedOnce, setFollowingLoadedOnce] = useState(false);
  const [followingError, setFollowingError] = useState('');

  // Mutuals tab state
  const [mutualsPosts, setMutualsPosts] = useState<Post[]>([]);
  const [mutualsHasMore, setMutualsHasMore] = useState(false);
  const [mutualsNextCursor, setMutualsNextCursor] = useState<number | null>(null);
  const [mutualsLoading, setMutualsLoading] = useState(false);
  const [mutualsLoadedOnce, setMutualsLoadedOnce] = useState(false);
  const [mutualsError, setMutualsError] = useState('');

  // Home announcement banner
  const [homeAnnouncement, setHomeAnnouncement] = useState<HomeAnnouncement | null>(null);
  const [bannerDismissedId, setBannerDismissedId] = useState<string | null>(null);

  // Active in-app sponsored banner adverts
  const [activeAdverts, setActiveAdverts] = useState<ActiveAdvert[]>([]);
  const [advertRotationSeed, setAdvertRotationSeed] = useState(() => Math.floor(Math.random() * 1000));

  // 24h Status state
  const [myStatusGroup, setMyStatusGroup] = useState<UserStatusGroup | null>(null);
  const [statusGroups, setStatusGroups] = useState<UserStatusGroup[]>([]);
  const [statusSyncKey, setStatusSyncKey] = useState(0);
  const [addStatusOpen, setAddStatusOpen] = useState(false);
  const [statusViewerState, setStatusViewerState] = useState<{
    userId: string;
    initialStatusId?: string | null;
    nonce: number;
    overrideGroup?: UserStatusGroup | null;
  } | null>(null);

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
    }
  }, [token, user.id]);

  // Keep status rings fresh across users on focus, visibility change, and periodic background poll
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchStatuses();
      }
    };
    const interval = window.setInterval(refreshIfVisible, 20000);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [fetchStatuses]);

  const fetchAnnouncementBanner = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(
        '/api/announcement',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setHomeAnnouncement((data.announcement as HomeAnnouncement | null) ?? null);
    } catch {
      // Non-blocking banner
    }
  }, [token]);

  const fetchActiveAdverts = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(
        '/api/adverts/active',
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) return;
      const data = await res.json().catch(() => ({ adverts: [] }));
      const now = Date.now();
      const fresh = Array.isArray(data.adverts)
        ? (data.adverts as ActiveAdvert[]).filter(
            (ad) => typeof ad.expiresAt === 'number' && ad.expiresAt > now,
          )
        : [];
      setActiveAdverts(fresh);
    } catch {
      // Ignore transient advert fetch error
    }
  }, [token]);

  useEffect(() => {
    void fetchAnnouncementBanner();
    void fetchActiveAdverts();
  }, [fetchAnnouncementBanner, fetchActiveAdverts]);

  // Auto-remove expired adverts while the user stays on the Home page
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setActiveAdverts((prev) => {
        const next = prev.filter((ad) => ad.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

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
        }
        if (cachedFeed && cachedFeed.posts.length > 0) {
          hasCachedData = true;
          setPosts(cachedFeed.posts);
          setHasMorePosts(cachedFeed.hasMore);
          setNextCursor(cachedFeed.nextCursor);
          setLoading(false);
        } else {
          setLoading(true);
        }
      } else {
        setRefreshing(true);
      }
      setFeedError('');

      void fetchStatuses();
      void fetchUnreadCounts();
      void fetchActiveAdverts();
      if (isRefresh) {
        setAdvertRotationSeed((prev) => prev + 1);
      }

      try {
        const res = await fetchWithTimeout(
          '/api/posts?limit=10&tab=foryou',
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );

        if (!res.ok) {
          if (!hasCachedData) {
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
        setFeedError('');
        void saveCachedFeed(user.id, freshPosts, more, cursor);
      } catch {
        if (!hasCachedData) {
          setFeedError(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'No internet. Check your connection and tap to retry.'
              : 'Network took too long. Tap to retry.',
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, user.id, fetchStatuses, fetchUnreadCounts],
  );

  const fetchFollowingFeed = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else if (!followingLoadedOnce) {
        setFollowingLoading(true);
      }
      setFollowingError('');
      try {
        const res = await fetchWithTimeout(
          '/api/posts?limit=10&tab=following',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) {
          setFollowingError('Could not load Following feed. Tap to retry.');
          return;
        }
        const data = await res.json().catch(() => ({ posts: [] }));
        const fresh = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
        setFollowingPosts(fresh);
        setFollowingHasMore(Boolean(data.hasMore));
        setFollowingNextCursor(typeof data.nextCursor === 'number' ? data.nextCursor : null);
        setFollowingLoadedOnce(true);
      } catch {
        setFollowingError('Network error. Tap to retry.');
      } finally {
        setFollowingLoading(false);
        setRefreshing(false);
      }
    },
    [token, followingLoadedOnce],
  );

  const fetchMutualsFeed = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else if (!mutualsLoadedOnce) {
        setMutualsLoading(true);
      }
      setMutualsError('');
      try {
        const res = await fetchWithTimeout(
          '/api/posts?limit=10&tab=mutuals',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) {
          setMutualsError('Could not load Mutuals feed. Tap to retry.');
          return;
        }
        const data = await res.json().catch(() => ({ posts: [] }));
        const fresh = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
        setMutualsPosts(fresh);
        setMutualsHasMore(Boolean(data.hasMore));
        setMutualsNextCursor(typeof data.nextCursor === 'number' ? data.nextCursor : null);
        setMutualsLoadedOnce(true);
      } catch {
        setMutualsError('Network error. Tap to retry.');
      } finally {
        setMutualsLoading(false);
        setRefreshing(false);
      }
    },
    [token, mutualsLoadedOnce],
  );

  const loadMoreFeedPosts = useCallback(async () => {
    if (fypTab === 'following') {
      if (loadingMorePosts || !followingHasMore || !followingNextCursor) return;
      setLoadingMorePosts(true);
      try {
        const res = await fetchWithTimeout(
          `/api/posts?limit=10&tab=following&before=${encodeURIComponent(String(followingNextCursor))}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const older = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
        setFollowingPosts((prev) => {
          const ids = new Set(prev.map((p) => p.id));
          return [...prev, ...older.filter((p) => !ids.has(p.id))];
        });
        setFollowingHasMore(Boolean(data.hasMore));
        setFollowingNextCursor(typeof data.nextCursor === 'number' ? data.nextCursor : null);
      } catch {
        // Ignore transient pagination error
      } finally {
        setLoadingMorePosts(false);
      }
      return;
    }

    if (fypTab === 'mutuals') {
      if (loadingMorePosts || !mutualsHasMore || !mutualsNextCursor) return;
      setLoadingMorePosts(true);
      try {
        const res = await fetchWithTimeout(
          `/api/posts?limit=10&tab=mutuals&before=${encodeURIComponent(String(mutualsNextCursor))}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const older = Array.isArray(data.posts) ? (data.posts as Post[]) : [];
        setMutualsPosts((prev) => {
          const ids = new Set(prev.map((p) => p.id));
          return [...prev, ...older.filter((p) => !ids.has(p.id))];
        });
        setMutualsHasMore(Boolean(data.hasMore));
        setMutualsNextCursor(typeof data.nextCursor === 'number' ? data.nextCursor : null);
      } catch {
        // Ignore transient pagination error
      } finally {
        setLoadingMorePosts(false);
      }
      return;
    }

    if (loadingMorePosts || !hasMorePosts || !nextCursor) return;
    setLoadingMorePosts(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts?limit=10&tab=foryou&before=${encodeURIComponent(String(nextCursor))}`,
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
  }, [
    fypTab,
    loadingMorePosts,
    followingHasMore,
    followingNextCursor,
    mutualsHasMore,
    mutualsNextCursor,
    hasMorePosts,
    nextCursor,
    token,
    showToast,
  ]);

  useEffect(() => {
    void fetchFeed(false);
  }, [fetchFeed]);

  useEffect(() => {
    if (fypTab === 'following' && !followingLoadedOnce) {
      void fetchFollowingFeed(false);
    } else if (fypTab === 'mutuals' && !mutualsLoadedOnce) {
      void fetchMutualsFeed(false);
    }
  }, [fypTab, followingLoadedOnce, fetchFollowingFeed, mutualsLoadedOnce, fetchMutualsFeed]);

  // Automatically recover when internet reconnects
  useEffect(() => {
    const handleOnline = () => {
      void fetchFeed(true);
      if (fypTab === 'following') {
        void fetchFollowingFeed(true);
      } else if (fypTab === 'mutuals') {
        void fetchMutualsFeed(true);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [fetchFeed, fetchFollowingFeed, fetchMutualsFeed, fypTab]);

  // Pause feed videos immediately when modals open
  useEffect(() => {
    setFeedVideosSuspended(composerOpen || Boolean(photoTarget) || Boolean(statusViewerState));
  }, [composerOpen, photoTarget, statusViewerState]);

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
    if (tab === 'home' || tab === 'profile') {
      void fetchStatuses();
    }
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
    void fetchStatuses();
  }

  function openDirectChat(partner: UserSummary, marketItem?: MarketplaceItem | null) {
    if (!partner?.id) return;
    const pair = [user.id, partner.id].sort();
    const chatId = `${pair[0]}__${pair[1]}`;
    pushSubView({
      type: 'chat',
      partner,
      chatId,
      marketItem: marketItem ?? null,
    });
    void fetchStatuses();
    void fetchWithTimeout(
      `/api/messages/room/${encodeURIComponent(partner.id)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      DEFAULT_FETCH_TIMEOUT_MS,
    ).catch(() => {});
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

  function handlePostCreated(newPost: Post) {
    setPosts((prev) => {
      const next = [newPost, ...prev];
      void saveCachedFeed(user.id, next, hasMorePosts, nextCursor);
      return next;
    });
    setFypTab('foryou');
    selectTab('home');
  }

  function handleLikeUpdated(postId: string, liked: boolean, likesCount: number) {
    const updater = (p: Post) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p);
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
    void updateCachedPostInFeed(user.id, postId, (p) => ({
      ...p,
      likedByMe: liked,
      likesCount,
    }));
  }

  function handleCommentAdded(postId: string, comment: PostComment, commentsCount: number) {
    const updater = (p: Post) =>
      p.id === postId ? { ...p, commentsCount, comments: [...p.comments, comment] } : p;
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
    void updateCachedPostInFeed(user.id, postId, (p) => ({
      ...p,
      commentsCount,
      comments: [...p.comments, comment],
    }));
  }

  function handleCommentMutated(postId: string, comments: PostComment[], commentsCount: number) {
    const updater = (p: Post) => (p.id === postId ? { ...p, comments, commentsCount } : p);
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
    void updateCachedPostInFeed(user.id, postId, (p) => ({ ...p, comments, commentsCount }));
  }

  function handleShareUpdated(postId: string, sharesCount: number) {
    const updater = (p: Post) => (p.id === postId ? { ...p, sharesCount } : p);
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
  }

  function handleBookmarkUpdated(postId: string, bookmarked: boolean, bookmarksCount: number) {
    const updater = (p: Post) =>
      p.id === postId ? { ...p, bookmarkedByMe: bookmarked, bookmarksCount } : p;
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
  }

  function handleRepostUpdated(
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) {
    const sortFeed = (list: Post[], keepPinned: boolean) =>
      [...list].sort((a, b) => {
        if (keepPinned) {
          const aPin = a.isPinned ? 1 : 0;
          const bPin = b.isPinned ? 1 : 0;
          if (aPin !== bPin) return bPin - aPin;
          if (aPin === 1 && bPin === 1) return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
        }
        const aTime = a.repostedBy ? a.repostedBy.repostedAt : a.createdAt;
        const bTime = b.repostedBy ? b.repostedBy.repostedAt : b.createdAt;
        return bTime - aTime;
      });

    const updater = (p: Post): Post => {
      if (p.id !== postId) return p;
      if (reposted) {
        return {
          ...p,
          repostedByMe: true,
          repostsCount,
          feedEntryId: `repost-${user.id}-${p.id}`,
          repostedBy: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            profilePhoto: user.profilePhoto,
            repostedAt: repostedAt ?? Date.now(),
          },
        };
      }
      const nextRepostedBy = p.repostedBy?.id === user.id ? null : p.repostedBy;
      return {
        ...p,
        repostedByMe: false,
        repostsCount,
        feedEntryId: nextRepostedBy ? p.feedEntryId : p.id,
        repostedBy: nextRepostedBy,
      };
    };

    const inCurrentFeed = posts.some((p) => p.id === postId);
    setPosts((prev) => sortFeed(prev.map(updater), true));
    setFollowingPosts((prev) => sortFeed(prev.map(updater), false));
    setMutualsPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, repostedByMe: reposted, repostsCount } : p)),
    );
    void updateCachedPostInFeed(user.id, postId, (p) => ({
      ...p,
      repostedByMe: reposted,
      repostsCount,
    }));
    if (reposted && !inCurrentFeed) {
      void fetchFeed(true);
    }
  }

  function handleProfileOrPhotoUpdated(updatedUser: User) {
    onUserUpdated(updatedUser);
    setProfileRefreshKey((k) => k + 1);
    fetchFeed(true);
  }

  function handlePostUpdated(updatedPost: Post) {
    const updater = (p: Post) => (p.id === updatedPost.id ? updatedPost : p);
    setPosts((prev) => prev.map(updater));
    setFollowingPosts((prev) => prev.map(updater));
    setMutualsPosts((prev) => prev.map(updater));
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
    setFollowingPosts((prev) => prev.filter((p) => p.id !== postId));
    setMutualsPosts((prev) => prev.filter((p) => p.id !== postId));
    setProfileRefreshKey((k) => k + 1);
  }

  const handleStatusViewed = useCallback((statusId: string) => {
    setMyStatusGroup((prev) => {
      if (!prev || !prev.items.some((it) => it.id === statusId)) return prev;
      const nextItems = prev.items.map((it) =>
        it.id === statusId ? { ...it, viewedByMe: true } : it,
      );
      return {
        ...prev,
        items: nextItems,
        hasUnviewed: nextItems.some((it) => !it.viewedByMe),
      };
    });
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
    setStatusViewerState((prev) => {
      if (!prev?.overrideGroup || !prev.overrideGroup.items.some((it) => it.id === statusId)) {
        return prev;
      }
      const nextItems = prev.overrideGroup.items.map((it) =>
        it.id === statusId ? { ...it, viewedByMe: true } : it,
      );
      return {
        ...prev,
        overrideGroup: {
          ...prev.overrideGroup,
          items: nextItems,
          hasUnviewed: nextItems.some((it) => !it.viewedByMe),
        },
      };
    });
  }, []);

  const handleStatusLikeChanged = useCallback(
    (statusId: string, likedByMe: boolean, likesCount: number) => {
      setMyStatusGroup((prev) => {
        if (!prev || !prev.items.some((it) => it.id === statusId)) return prev;
        return {
          ...prev,
          items: prev.items.map((it) =>
            it.id === statusId ? { ...it, likedByMe, likesCount } : it,
          ),
        };
      });
      setStatusGroups((prev) =>
        prev.map((grp) => {
          if (!grp.items.some((it) => it.id === statusId)) return grp;
          return {
            ...grp,
            items: grp.items.map((it) =>
              it.id === statusId ? { ...it, likedByMe, likesCount } : it,
            ),
          };
        }),
      );
      setStatusViewerState((prev) => {
        if (!prev?.overrideGroup || !prev.overrideGroup.items.some((it) => it.id === statusId)) {
          return prev;
        }
        return {
          ...prev,
          overrideGroup: {
            ...prev.overrideGroup,
            items: prev.overrideGroup.items.map((it) =>
              it.id === statusId ? { ...it, likedByMe, likesCount } : it,
            ),
          },
        };
      });
    },
    [],
  );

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
    setStatusViewerState((prev) => {
      if (!prev?.overrideGroup) return prev;
      const nextItems = prev.overrideGroup.items.filter((it) => it.id !== statusId);
      return {
        ...prev,
        overrideGroup: nextItems.length > 0 ? { ...prev.overrideGroup, items: nextItems } : null,
      };
    });
    setStatusSyncKey((k) => k + 1);
  }, []);

  const upsertStatusGroupForUser = useCallback(
    (targetUserId: string, group: UserStatusGroup | null) => {
      const now = Date.now();
      const cleanItems = group ? group.items.filter((item) => item.expiresAt > now) : [];
      const cleanGroup =
        group && cleanItems.length > 0 ? { ...group, items: cleanItems } : null;

      if (targetUserId === user.id) {
        setMyStatusGroup(cleanGroup);
        return;
      }
      setStatusGroups((prev) => {
        const filtered = prev.filter((g) => g.user.id !== targetUserId);
        if (!cleanGroup) return filtered;
        return [cleanGroup, ...filtered].sort((a, b) => {
          if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
          return b.latestCreatedAt - a.latestCreatedAt;
        });
      });
    },
    [user.id],
  );

  const openStatusFromProfile = useCallback(
    (targetUserId: string, groupOverride?: UserStatusGroup | null) => {
      if (groupOverride) {
        upsertStatusGroupForUser(targetUserId, groupOverride);
        setStatusViewerState((prev) => ({
          userId: targetUserId,
          initialStatusId: null,
          nonce: (prev?.nonce ?? 0) + 1,
          overrideGroup: groupOverride,
        }));
        return;
      }

      const existing =
        targetUserId === user.id
          ? myStatusGroup
          : statusGroups.find((g) => g.user.id === targetUserId) ?? null;
      const now = Date.now();
      const existingActive = existing
        ? existing.items.filter((item) => item.expiresAt > now)
        : [];
      if (existing && existingActive.length > 0) {
        const cleanGroup: UserStatusGroup = {
          ...existing,
          items: existingActive,
          hasUnviewed: existingActive.some((item) => !item.viewedByMe),
        };
        setStatusViewerState((prev) => ({
          userId: targetUserId,
          initialStatusId: null,
          nonce: (prev?.nonce ?? 0) + 1,
          overrideGroup: cleanGroup,
        }));
        void fetchStatuses();
        return;
      }

      // Fetch directly so we never open the wrong user's status
      void (async () => {
        try {
          const res = await fetchWithTimeout(
            `/api/statuses/user/${encodeURIComponent(targetUserId)}`,
            { headers: { Authorization: `Bearer ${token}` } },
            DEFAULT_FETCH_TIMEOUT_MS,
          );
          if (!res.ok) {
            showToast('This status is no longer available');
            return;
          }
          const data = (await res.json().catch(() => ({}))) as {
            statusGroup?: UserStatusGroup | null;
          };
          const rawGroup = data.statusGroup ?? null;
          const freshNow = Date.now();
          const freshItems = rawGroup
            ? rawGroup.items.filter((item) => item.expiresAt > freshNow)
            : [];
          if (!rawGroup || freshItems.length === 0) {
            upsertStatusGroupForUser(targetUserId, null);
            showToast('This status is no longer available');
            return;
          }
          const freshGroup: UserStatusGroup = {
            ...rawGroup,
            items: freshItems,
            hasUnviewed: freshItems.some((item) => !item.viewedByMe),
          };
          upsertStatusGroupForUser(targetUserId, freshGroup);
          setStatusViewerState((prev) => ({
            userId: targetUserId,
            initialStatusId: null,
            nonce: (prev?.nonce ?? 0) + 1,
            overrideGroup: freshGroup,
          }));
        } catch {
          showToast('Could not open status. Check your connection.');
        }
      })();
    },
    [fetchStatuses, myStatusGroup, showToast, statusGroups, token, upsertStatusGroupForUser, user.id],
  );

  const openStatusReply = useCallback(
    async (statusAuthorId: string, statusId: string) => {
      try {
        const res = await fetchWithTimeout(
          `/api/statuses/user/${encodeURIComponent(statusAuthorId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok) {
          showToast('This status is no longer available');
          return;
        }
        const data = (await res.json().catch(() => ({}))) as {
          statusGroup?: UserStatusGroup | null;
        };
        const rawGroup = data.statusGroup ?? null;
        const now = Date.now();
        const freshItems = rawGroup
          ? rawGroup.items.filter((item) => item.expiresAt > now)
          : [];
        if (!rawGroup || !freshItems.some((item) => item.id === statusId)) {
          upsertStatusGroupForUser(
            statusAuthorId,
            rawGroup && freshItems.length > 0 ? { ...rawGroup, items: freshItems } : null,
          );
          showToast('This status is no longer available');
          return;
        }
        const freshGroup: UserStatusGroup = {
          ...rawGroup,
          items: freshItems,
          hasUnviewed: freshItems.some((item) => !item.viewedByMe),
        };
        upsertStatusGroupForUser(statusAuthorId, freshGroup);
        setStatusViewerState((prev) => ({
          userId: statusAuthorId,
          initialStatusId: statusId,
          nonce: (prev?.nonce ?? 0) + 1,
          overrideGroup: freshGroup,
        }));
      } catch {
        showToast('Could not open status. Check your connection.');
      }
    },
    [token, showToast, upsertStatusGroupForUser],
  );

  const hasActiveStatusForUser = useCallback(
    (targetUserId: string): boolean => {
      const now = Date.now();
      if (targetUserId === user.id) {
        return Boolean(myStatusGroup?.items.some((item) => item.expiresAt > now));
      }
      const grp = statusGroups.find((g) => g.user.id === targetUserId);
      if (!grp) return false;
      return grp.items.some((item) => item.expiresAt > now);
    },
    [myStatusGroup, statusGroups, user.id],
  );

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
            statusSyncKey={statusSyncKey}
            hasActiveStatus={hasActiveStatusForUser(currentSubView.userId)}
            parentStatusGroup={
              currentSubView.userId === user.id
                ? myStatusGroup
                : statusGroups.find((g) => g.user.id === currentSubView.userId) ?? null
            }
            onStatusGroupLoaded={upsertStatusGroupForUser}
            onOpenStatus={openStatusFromProfile}
            onBack={popSubView}
            onOpenSettings={() => pushSubView({ type: 'settings' })}
            onOpenChat={(partner) => void openDirectChat(partner)}
            onOpenProfile={openUserProfile}
            onOpenPhoto={setPhotoTarget}
            onShareToast={showToast}
            onBookmarkUpdated={handleBookmarkUpdated}
            onRepostUpdated={handleRepostUpdated}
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
            statusGroups={viewerGroups}
            onOpenStatus={(userId) => openStatusFromProfile(userId)}
            onOpenStatusReply={(authorId, statusId) => void openStatusReply(authorId, statusId)}
            canGoBack
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenMarketItem={(itemId) => pushSubView({ type: 'marketplace', itemId })}
            onUnreadMessagesChanged={fetchUnreadCounts}
            onToast={showToast}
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
            onOpenAdvertRequests={() => pushSubView({ type: 'advert-requests' })}
            onShareToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'advertise') {
        return (
          <AdvertisePage
            token={token}
            onBack={popSubView}
            onToast={showToast}
          />
        );
      }

      if (currentSubView.type === 'advert-requests' && user.isOwner) {
        return (
          <AdvertRequestsPage
            token={token}
            onBack={() => {
              void fetchActiveAdverts();
              popSubView();
            }}
            onOpenProfile={openUserProfile}
            onToast={showToast}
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
            onOpenAdvertise={() => pushSubView({ type: 'advertise' })}
            onOpenAdvertRequests={
              user.isOwner ? () => pushSubView({ type: 'advert-requests' }) : undefined
            }
          />
        );
      }

      if (currentSubView.type === 'search') {
        return (
          <SearchPage
            token={token}
            currentUserId={user.id}
            onBack={popSubView}
            onOpenProfile={openUserProfile}
            onOpenPost={(postId) => pushSubView({ type: 'post', postId })}
            onOpenStatus={(targetUserId) => openStatusFromProfile(targetUserId)}
            onOpenEvent={(eventId) => pushSubView({ type: 'events', eventId })}
            onOpenMarketplace={(itemId) => pushSubView({ type: 'marketplace', itemId })}
            onOpenRealGist={() => pushSubView({ type: 'real-gist' })}
            onOpenCrushAnonymous={() => pushSubView({ type: 'crush-anonymous' })}
            onOpenSchoolUpdates={() => pushSubView({ type: 'school-updates' })}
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
            onRepostUpdated={handleRepostUpdated}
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
          statusSyncKey={statusSyncKey}
          hasActiveStatus={hasActiveStatusForUser(user.id)}
          parentStatusGroup={myStatusGroup}
          onStatusGroupLoaded={upsertStatusGroupForUser}
          onOpenStatus={openStatusFromProfile}
          onBack={() => selectTab('home')}
          onOpenSettings={() => pushSubView({ type: 'settings' })}
          onOpenChat={(partner) => void openDirectChat(partner)}
          onOpenProfile={openUserProfile}
          onOpenPhoto={setPhotoTarget}
          onShareToast={showToast}
          onBookmarkUpdated={handleBookmarkUpdated}
          onRepostUpdated={handleRepostUpdated}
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

    // Home Tab — Instagram-Style White & Purple Campus Feed
    const activePosts =
      fypTab === 'mutuals' ? mutualsPosts : fypTab === 'following' ? followingPosts : posts;
    const activeLoading =
      fypTab === 'mutuals' ? mutualsLoading : fypTab === 'following' ? followingLoading : loading;
    const activeError =
      fypTab === 'mutuals' ? mutualsError : fypTab === 'following' ? followingError : feedError;
    const activeHasMore =
      fypTab === 'mutuals'
        ? mutualsHasMore
        : fypTab === 'following'
          ? followingHasMore
          : hasMorePosts;

    const showBanner = Boolean(homeAnnouncement && homeAnnouncement.id !== bannerDismissedId);

    return (
      <div className="space-y-3 sm:space-y-4 pb-6">
        {/* Top In-App Advert Button + Search Icon */}
        <div className="px-3 sm:px-0 pt-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => pushSubView({ type: 'advertise' })}
            className="min-h-[40px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Tag size={14} strokeWidth={2.4} />
            <span>Advert</span>
          </button>

          <button
            type="button"
            onClick={() => pushSubView({ type: 'search' })}
            aria-label="Search"
            className="min-w-[40px] min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] hover:bg-[#F3EFFA] dark:bg-[#1B152A] dark:hover:bg-[#231B36] text-[#7C3AED] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer"
          >
            <Search size={17} strokeWidth={2.4} />
            <span className="hidden sm:inline">Search</span>
          </button>
        </div>

        {/* Owner Dashboard Announcement Banner (Purple Banner at Top of Feed) */}
        {showBanner && homeAnnouncement && (
          <div className="mx-3 sm:mx-0 rounded-2xl bg-[#7C3AED] text-white px-4 py-3 flex items-start gap-2.5 shadow-sm">
            <span className="w-7 h-7 rounded-lg bg-white/20 text-white flex items-center justify-center shrink-0 mt-0.5">
              <Megaphone size={15} />
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-extrabold text-white/90 uppercase tracking-wider">
                Announcement
              </p>
              <p className="text-xs sm:text-sm font-semibold text-white leading-snug break-words">
                {homeAnnouncement.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBannerDismissedId(homeAnnouncement.id)}
              aria-label="Dismiss announcement"
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/15 shrink-0 cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Instagram-Style Status Row (Purple Rings, My Status first with + icon) */}
        <StatusBar
          currentUser={user}
          myGroup={myStatusGroup}
          groups={statusGroups}
          onAddStatus={() => setAddStatusOpen(true)}
          onOpenGroup={(targetUserId) => {
            const grp =
              targetUserId === user.id
                ? myStatusGroup
                : statusGroups.find((g) => g.user.id === targetUserId) ?? null;
            openStatusFromProfile(targetUserId, grp);
          }}
        />

        {/* Feed Tabs: For You / Following / Mutuals */}
        <div className="mx-3 sm:mx-0 flex items-center gap-2 border-b border-zinc-200 dark:border-[#262332]">
          <button
            type="button"
            onClick={() => setFypTab('foryou')}
            className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              fypTab === 'foryou'
                ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            For You
          </button>
          <button
            type="button"
            onClick={() => setFypTab('following')}
            className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              fypTab === 'following'
                ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Following
          </button>
          <button
            type="button"
            onClick={() => setFypTab('mutuals')}
            className={`flex-1 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              fypTab === 'mutuals'
                ? 'border-[#7C3AED] text-[#7C3AED] dark:text-[#A855F7]'
                : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Mutuals
          </button>
        </div>

        {/* Feed Posts — Vertical Scrolling Instagram Cards */}
        {activeError && (
          <div className="mx-3 sm:mx-0 rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B152A] p-4 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">{activeError}</p>
            <button
              type="button"
              onClick={() => {
                if (fypTab === 'mutuals') void fetchMutualsFeed(true);
                else if (fypTab === 'following') void fetchFollowingFeed(true);
                else void fetchFeed(true);
              }}
              className="min-h-[34px] px-3 rounded-xl bg-[#7C3AED] text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {activeLoading && activePosts.length === 0 ? (
          <div className="space-y-4">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200 dark:border-[#262332] overflow-hidden animate-pulse"
              >
                <div className="p-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35]" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3.5 w-36 rounded bg-zinc-200 dark:bg-[#241D35]" />
                    <div className="h-2.5 w-24 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  </div>
                </div>
                <div className="aspect-[4/5] max-h-[420px] w-full bg-zinc-200 dark:bg-[#241D35]" />
                <div className="p-3.5 space-y-2">
                  <div className="h-3.5 w-24 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  <div className="h-3 w-3/4 rounded bg-zinc-200 dark:bg-[#241D35]" />
                </div>
              </div>
            ))}
          </div>
        ) : activePosts.length === 0 ? (
          <div className="mx-3 sm:mx-0 rounded-2xl border border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#14121B] p-8 text-center space-y-3">
            <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
              {fypTab === 'mutuals'
                ? 'No mutuals yet'
                : fypTab === 'following'
                  ? 'No posts from people you follow yet'
                  : 'No campus posts yet'}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {fypTab === 'mutuals'
                ? 'No mutuals yet - follow people who follow you back to see their posts here.'
                : fypTab === 'following'
                  ? 'Follow fellow Kenpoly students to see their latest posts here.'
                  : 'Share a photo, short video, or update with Real Kenpoly Society.'}
            </p>
            <button
              type="button"
              onClick={() => (fypTab === 'foryou' ? setComposerOpen(true) : setFypTab('foryou'))}
              className="min-h-[40px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
            >
              {fypTab === 'foryou' ? 'Create First Post' : 'Browse For You'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {(() => {
              const now = Date.now();
              const liveAds =
                fypTab === 'foryou' ? activeAdverts.filter((ad) => ad.expiresAt > now) : [];
              const rotatedAds =
                liveAds.length > 0
                  ? liveAds.map(
                      (_, idx) => liveAds[(idx + advertRotationSeed) % liveAds.length],
                    )
                  : [];
              let adSlot = 0;

              return activePosts.map((post, idx) => {
                // Insert rotating sponsored banners between posts in For You feed:
                // After the 2nd post (or 1st if only 1 post), then every 3 posts
                const shouldShowAd =
                  rotatedAds.length > 0 &&
                  (activePosts.length === 1
                    ? idx === 0
                    : idx === 1 || (idx > 1 && (idx - 1) % 3 === 0));
                const advertToShow = shouldShowAd
                  ? rotatedAds[adSlot++ % rotatedAds.length]
                  : null;

                return (
                  <Fragment key={post.feedEntryId || post.id}>
                    <PostCard
                      post={post}
                      token={token}
                      currentUserId={user.id}
                      currentUserIsOwner={user.isOwner}
                      onLikeUpdated={handleLikeUpdated}
                      onCommentAdded={handleCommentAdded}
                      onCommentMutated={handleCommentMutated}
                      onShareUpdated={handleShareUpdated}
                      onRepostUpdated={handleRepostUpdated}
                      onBookmarkUpdated={handleBookmarkUpdated}
                      onPostUpdated={handlePostUpdated}
                      onPostDeleted={handlePostDeleted}
                      onRequestEdit={(p) => setEditingPost(p)}
                      onShareToast={showToast}
                      onOpenProfile={openUserProfile}
                    />
                    {advertToShow && (
                      <SponsoredAdvertCard
                        key={`ad-${advertToShow.id}-${idx}`}
                        advert={advertToShow}
                        token={token}
                        currentUserId={user.id}
                        currentUserIsOwner={user.isOwner}
                        onOpenProfile={openUserProfile}
                        onShareToast={showToast}
                        onAdvertUpdated={(updated) =>
                          setActiveAdverts((prev) =>
                            prev.map((a) => (a.id === updated.id ? updated : a)),
                          )
                        }
                      />
                    )}
                  </Fragment>
                );
              });
            })()}

            {activeHasMore && (
              <div className="px-3 sm:px-0 pt-1">
                <button
                  type="button"
                  onClick={() => void loadMoreFeedPosts()}
                  disabled={loadingMorePosts}
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] hover:bg-[#F3EFFA] dark:bg-[#1B152A] text-[#7C3AED] dark:text-[#C4B5FD] text-xs font-bold cursor-pointer disabled:opacity-50"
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

  const overrideGrp = statusViewerState?.overrideGroup ?? null;
  const baseViewerGroups = [
    ...(myStatusGroup ? [myStatusGroup] : []),
    ...statusGroups,
  ];
  const viewerGroups = overrideGrp
    ? [
        overrideGrp,
        ...baseViewerGroups.filter((g) => g.user.id !== overrideGrp.user.id),
      ]
    : baseViewerGroups;

  return (
    <div className="min-h-screen transition-colors bg-[#FFFFFF] dark:bg-[#0B0A0F] text-zinc-900 dark:text-[#F8F8FA]">
      {/* Unified Sticky White Top Header: Logo, Message icon, Notification bell */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#14121B]/95 backdrop-blur-md border-b border-zinc-200/85 dark:border-[#262332]">
        <div className="max-w-6xl mx-auto h-full px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => selectTab('home')}
              className="cursor-pointer text-left shrink-0"
            >
              <BrandMark compact />
            </button>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {user.isOwner && (
                <button
                  type="button"
                  onClick={() => pushSubView({ type: 'owner-dashboard' })}
                  aria-label="Owner Dashboard"
                  className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    currentSubView?.type === 'owner-dashboard'
                      ? 'bg-[#7C3AED] text-white'
                      : 'bg-zinc-100 dark:bg-[#211C30] text-[#7C3AED] dark:text-[#A855F7] hover:bg-zinc-200/75'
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
                    ? 'bg-[#F3EFFA] dark:bg-[#231B36] text-[#7C3AED] dark:text-[#A855F7]'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30]'
                }`}
              >
                <MessageCircle size={22} strokeWidth={2} />
                {unreadMessages > 0 && (
                  <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C3AED] text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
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
                    ? 'bg-[#F3EFFA] dark:bg-[#231B36] text-[#7C3AED] dark:text-[#A855F7]'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30]'
                }`}
              >
                <Bell size={22} strokeWidth={2} />
                {unreadNotifications > 0 && (
                  <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C3AED] text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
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
        {/* Desktop Left Navigation Rail */}
        <aside className="hidden lg:flex flex-col justify-between sticky top-14 h-[calc(100vh-56px)] py-6 border-r pr-5 border-zinc-200/80 dark:border-[#262332] bg-white dark:bg-[#0B0A0F]">
          <div className="space-y-6">
            <nav aria-label="Primary navigation" className="space-y-1.5">
              {/* 1. Home */}
              <button
                type="button"
                onClick={() => selectTab('home')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'home' && !currentSubView
                    ? 'bg-[#7C3AED] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-[#F3EFFA] dark:hover:bg-[#1B1726]'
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
                    ? 'bg-[#7C3AED] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-[#F3EFFA] dark:hover:bg-[#1B1726]'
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
                    ? 'bg-[#7C3AED] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-[#F3EFFA] dark:hover:bg-[#1B1726]'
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
                    ? 'bg-[#7C3AED] text-white shadow-xs'
                    : 'text-zinc-800 dark:text-zinc-200 hover:bg-[#F3EFFA] dark:hover:bg-[#1B1726]'
                }`}
              >
                <UserIcon size={20} />
                <span>Profile</span>
              </button>
            </nav>

            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <PlusSquare size={18} />
              <span>Post</span>
            </button>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => pushSubView({ type: 'settings' })}
              className="w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-[#F3EFFA] dark:hover:bg-[#1B1726] transition-colors cursor-pointer"
            >
              <SettingsIcon size={18} />
              <span>Settings</span>
            </button>
          </div>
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
          <div className="sticky top-20 rounded-2xl border surface-card p-5 space-y-4 bg-white dark:bg-[#14121B] border-zinc-200/85 dark:border-[#262332]">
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
                <p className="text-xs font-medium text-[#7C3AED] dark:text-[#A855F7] truncate">
                  @{user.nickname}
                </p>
              </button>
            </div>
            <div className="pt-3 border-t border-zinc-100 dark:border-[#221F2D] text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
              <p className="font-medium text-zinc-900 dark:text-white">
                {user.department}
              </p>
              <p>{user.level}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (fypTab === 'mutuals') void fetchMutualsFeed(true);
                else if (fypTab === 'following') void fetchFollowingFeed(true);
                else void fetchFeed(true);
              }}
              disabled={refreshing}
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAF8FF] dark:bg-[#1B1824] hover:bg-[#F3EFFA] dark:hover:bg-[#231E30] text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
            {user.isOwner && (
              <button
                type="button"
                onClick={() => pushSubView({ type: 'owner-dashboard' })}
                className="w-full min-h-[44px] rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                <Crown size={15} />
                <span>Owner Dashboard</span>
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile / Tablet Fixed Bottom Navigation Bar (5 buttons: Home, Explore, +, Bori Map, Profile) */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 backdrop-blur-md border-t pb-safe transition-colors bg-white/95 dark:bg-[#14121B]/95 border-zinc-200/85 dark:border-[#262332]"
      >
        <div className="grid grid-cols-5 h-16 max-w-lg mx-auto items-center">
          {/* 1. Home */}
          <button
            type="button"
            onClick={() => selectTab('home')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'home' && !currentSubView
                ? 'text-[#7C3AED] dark:text-[#A855F7]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <HomeIcon size={21} strokeWidth={activeTab === 'home' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Home</span>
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
                ? 'text-[#7C3AED] dark:text-[#A855F7]'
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
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Explore</span>
          </button>

          {/* 3. Centre + Post Button */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              aria-label="Create post"
              className="w-12 h-9 rounded-xl bg-[#7C3AED] hover:bg-[#A855F7] text-white flex items-center justify-center shadow-lg ring-2 ring-[#A855F7]/70 active:scale-95 transition-transform cursor-pointer"
            >
              <Plus size={22} strokeWidth={2.8} />
            </button>
          </div>

          {/* 4. Bori Map */}
          <button
            type="button"
            onClick={() => selectTab('map')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'map' && !currentSubView
                ? 'text-[#7C3AED] dark:text-[#A855F7]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <MapPin size={21} strokeWidth={activeTab === 'map' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Bori Map</span>
          </button>

          {/* 5. Profile */}
          <button
            type="button"
            onClick={() => selectTab('profile')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'profile' && !currentSubView
                ? 'text-[#7C3AED] dark:text-[#A855F7]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <UserIcon size={21} strokeWidth={activeTab === 'profile' && !currentSubView ? 2.4 : 1.9} />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Profile</span>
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
          void fetchStatuses();
          setStatusSyncKey((k) => k + 1);
          showToast('Status shared for 24 hours.');
        }}
      />

      {/* Full-Screen Instagram-Style Status Viewer — cleanly unmounts & destroys on close */}
      {statusViewerState && viewerGroups.length > 0 && (
        <StatusViewerModal
          key={`${statusViewerState.userId}-${statusViewerState.nonce}`}
          groups={viewerGroups}
          initialUserId={statusViewerState.userId}
          initialStatusId={statusViewerState.initialStatusId ?? null}
          currentUserId={user.id}
          currentUserIsOwner={user.isOwner}
          token={token}
          onClose={() => setStatusViewerState(null)}
          onStatusViewed={handleStatusViewed}
          onStatusDeleted={handleStatusDeleted}
          onStatusLikeChanged={handleStatusLikeChanged}
          onOpenProfile={openUserProfile}
          onReplySentOpenChat={(partner) => void openDirectChat(partner)}
          onStatusReshared={() => {
            void fetchStatuses();
            setStatusSyncKey((k) => k + 1);
          }}
          onToast={showToast}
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
