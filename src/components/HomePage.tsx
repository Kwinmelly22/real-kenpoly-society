import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import {
  Bell,
  Compass,
  Home as HomeIcon,
  LogOut,
  MapPin,
  MessageCircle,
  PlusSquare,
  RefreshCw,
  Search,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { Post, PostComment, ThemeMode, User, UserSummary } from '../types';
import { Avatar } from './Avatar';
import { BlockedUsersPage } from './BlockedUsersPage';
import { BoriMapPage } from './BoriMapPage';
import { BrandMark } from './BrandMark';
import { ChatPage } from './ChatPage';
import { CreatePostModal } from './CreatePostModal';
import { DepartmentGroupChatPage } from './DepartmentGroupChatPage';
import { DepartmentGroupInfoPage } from './DepartmentGroupInfoPage';
import { EditProfilePage } from './EditProfilePage';
import { ExplorePage } from './ExplorePage';
import { NotificationsPage } from './NotificationsPage';
import { PhotoViewerModal, type PhotoTarget } from './PhotoViewerModal';
import { PostCard } from './PostCard';
import { PostDetailPage } from './PostDetailPage';
import { ProfilePage } from './ProfilePage';
import { SchoolUpdatesPage } from './SchoolUpdatesPage';
import { SettingsPage } from './SettingsPage';

type NavTab = 'home' | 'explore' | 'map' | 'profile';

type SubView =
  | { type: 'profile'; userId: string }
  | { type: 'settings' }
  | { type: 'edit-profile' }
  | { type: 'blocked-users' }
  | { type: 'chat'; partner: UserSummary | null }
  | { type: 'department-group-chat' }
  | { type: 'department-group-info' }
  | { type: 'school-updates' }
  | { type: 'notifications' }
  | { type: 'post'; postId: string }
  | null;

interface HomePageProps {
  user: User;
  token: string;
  theme: ThemeMode;
  onToggleTheme: (nextTheme: ThemeMode) => void;
  onUserUpdated: (updated: User) => void;
  onSignOut: () => void;
  onAccountDeleted: () => void;
}

export function HomePage({
  user,
  token,
  theme,
  onToggleTheme,
  onUserUpdated,
  onSignOut,
  onAccountDeleted,
}: HomePageProps) {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [subViewStack, setSubViewStack] = useState<Exclude<SubView, null>[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [photoTarget, setPhotoTarget] = useState<PhotoTarget | null>(null);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  // Home Search Bar state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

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

  const fetchUnreadCounts = useCallback(async () => {
    try {
      const [notifRes, msgRes] = await Promise.all([
        fetch('/api/notifications/unread-count', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/messages/unread-count', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (notifRes.status === 401 || msgRes.status === 401) {
        onSignOut();
        return;
      }

      const notifData = await notifRes.json().catch(() => ({ count: 0 }));
      if (typeof notifData.count === 'number') {
        setUnreadNotifications(notifData.count);
      }

      const msgData = await msgRes.json().catch(() => ({ count: 0 }));
      if (typeof msgData.count === 'number') {
        setUnreadMessages(msgData.count);
      }
    } catch {
      // Ignore transient network errors during background poll
    }
  }, [token, onSignOut]);

  useEffect(() => {
    fetchUnreadCounts();
    const interval = window.setInterval(fetchUnreadCounts, 8000);
    return () => window.clearInterval(interval);
  }, [fetchUnreadCounts]);

  const fetchFeed = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setFeedError('');

      try {
        const res = await fetch('/api/posts', {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (res.status === 401) {
          onSignOut();
          return;
        }

        const data = await res.json().catch(() => ({ posts: [] }));
        setPosts(Array.isArray(data.posts) ? (data.posts as Post[]) : []);
        fetchUnreadCounts();
      } catch {
        setFeedError('Could not load campus feed. Pull down to refresh.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, onSignOut, fetchUnreadCounts],
  );

  useEffect(() => {
    fetchFeed(false);
  }, [fetchFeed]);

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
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(trimmed)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          onSignOut();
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
  }, [searchQuery, token, onSignOut]);

  function selectTab(tab: NavTab) {
    setActiveTab(tab);
    setSubViewStack([]);
  }

  function pushSubView(view: Exclude<SubView, null>) {
    setSubViewStack((prev) => [...prev, view]);
  }

  function openMessagesPage() {
    if (currentSubView?.type === 'chat' && currentSubView.partner === null) return;
    setSubViewStack([{ type: 'chat', partner: null }]);
  }

  function openNotificationsPage() {
    if (currentSubView?.type === 'notifications') return;
    setSubViewStack([{ type: 'notifications' }]);
  }

  function popSubView() {
    setSubViewStack((prev) => prev.slice(0, -1));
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
    setPosts((prev) => [newPost, ...prev]);
    selectTab('home');
  }

  function handleLikeUpdated(postId: string, liked: boolean, likesCount: number) {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p)),
    );
  }

  function handleCommentAdded(postId: string, comment: PostComment, commentsCount: number) {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, commentsCount, comments: [...p.comments, comment] }
          : p,
      ),
    );
  }

  function handleProfileOrPhotoUpdated(updatedUser: User) {
    onUserUpdated(updatedUser);
    setProfileRefreshKey((k) => k + 1);
    fetchFeed(true);
  }

  function handlePostUpdated(postId: string, caption: string) {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, caption } : p)));
    setProfileRefreshKey((k) => k + 1);
  }

  function handlePostDeleted(postId: string) {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setProfileRefreshKey((k) => k + 1);
  }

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
            onOpenChat={(partner) => pushSubView({ type: 'chat', partner })}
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
            onBack={popSubView}
            onOpenEditProfile={() => pushSubView({ type: 'edit-profile' })}
            onToggleTheme={onToggleTheme}
            onOpenBlockedUsers={() => pushSubView({ type: 'blocked-users' })}
            onLogOut={onSignOut}
            onAccountDeleted={onAccountDeleted}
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
            canGoBack
            onBack={popSubView}
            onOpenProfile={openUserProfile}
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

      if (currentSubView.type === 'notifications') {
        return (
          <NotificationsPage
            token={token}
            onBack={popSubView}
            onNotificationsCleared={() => setUnreadNotifications(0)}
            onOpenProfile={openUserProfile}
            onOpenPost={(postId) => pushSubView({ type: 'post', postId })}
            onOpenChat={(partner) => pushSubView({ type: 'chat', partner })}
            onOpenGroupChat={() => pushSubView({ type: 'department-group-chat' })}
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
          onOpenChat={(partner) => pushSubView({ type: 'chat', partner })}
          onOpenProfile={openUserProfile}
          onOpenPhoto={setPhotoTarget}
          onShareToast={showToast}
        />
      );
    }

    if (activeTab === 'explore') {
      return (
        <ExplorePage
          token={token}
          onOpenGroupChat={() => pushSubView({ type: 'department-group-chat' })}
          onOpenSchoolUpdates={() => pushSubView({ type: 'school-updates' })}
        />
      );
    }

    if (activeTab === 'map') {
      return <BoriMapPage />;
    }

    // Home Tab
    const hasSearchQuery = searchQuery.trim().length > 0;

    return (
      <div className="space-y-4">
        {/* Pull-to-refresh visual indicator */}
        {(pullDistance > 8 || refreshing) && (
          <div
            className="flex items-center justify-center gap-2 text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] transition-all"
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

        {/* Top Search Bar */}
        <section
          aria-label="Search users"
          className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-4 py-3 space-y-3"
        >
          <div className="relative">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Full Name, Nickname, or Department..."
              aria-label="Search Kenpoly users"
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] pl-10 pr-10 py-2 text-sm text-[#111111] dark:text-white placeholder:text-[#6B5F7A] dark:placeholder:text-[#9D92B3] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                <X size={17} />
              </button>
            )}
          </div>

          {hasSearchQuery && (
            <div className="border-t border-[#F3EEFF] dark:border-[#2C2342] pt-2">
              {searching ? (
                <p className="py-3 text-center text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  Searching...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="py-3 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No user found.
                </p>
              ) : (
                <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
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
                        <p className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                          {result.fullName}
                        </p>
                        <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                          @{result.nickname}
                        </p>
                        <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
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

        {/* Quick Create Post Bar */}
        <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Avatar
              src={user.profilePhoto}
              alt={user.fullName}
              size="md"
              onClick={() => openUserProfile(user.id)}
            />
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="flex-1 min-h-[44px] text-left rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] border border-[#EDE9FE] dark:border-[#34294D] px-3.5 text-sm text-[#4B4458] dark:text-[#B8AECB] truncate transition-colors cursor-pointer"
            >
              Share a text, photo, or video post...
            </button>
          </div>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
          >
            <PlusSquare size={17} />
            <span>Post</span>
          </button>
        </section>

        {feedError && (
          <div
            role="alert"
            className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#DDD6FE] dark:border-[#2C2342] p-4 flex items-center justify-between gap-3"
          >
            <p className="text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD]">{feedError}</p>
            <button
              type="button"
              onClick={() => fetchFeed(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Posts Feed */}
        {loading ? (
          <div className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center">
            <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
              Loading campus feed...
            </p>
          </div>
        ) : posts.length === 0 ? (
          <div className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-6 py-14 text-center">
            <p className="font-display text-base font-semibold text-[#111111] dark:text-white">
              No posts yet. Be the first to post.
            </p>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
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
                onShareToast={showToast}
                onOpenProfile={openUserProfile}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-white dark:bg-[#0D0B14] text-[#111111] dark:text-white transition-colors"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Unified Sticky Top Header (Top-right order: Messages icon, Notification bell icon, Profile photo) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#161221]/95 backdrop-blur-md border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <div className="max-w-6xl mx-auto h-full px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => selectTab('home')}
            className="cursor-pointer text-left shrink-0"
          >
            <BrandMark compact />
          </button>

          {/* Top-right exact order: Messages icon, Notification bell icon, Profile photo */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={openMessagesPage}
              aria-label={unreadMessages > 0 ? `Messages, ${unreadMessages} unread` : 'Messages'}
              className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                currentSubView?.type === 'chat'
                  ? 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD]'
                  : 'text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
              }`}
            >
              <MessageCircle size={23} strokeWidth={2} />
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
                  ? 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD]'
                  : 'text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
              }`}
            >
              <Bell size={23} strokeWidth={2} />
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
        <aside className="hidden lg:flex flex-col justify-between sticky top-14 h-[calc(100vh-56px)] py-6 border-r border-[#EDE9FE] dark:border-[#2C2342] pr-5 bg-white dark:bg-[#0D0B14]">
          <div className="space-y-6">
            <nav aria-label="Primary navigation" className="space-y-1.5">
              {/* 1. Home */}
              <button
                type="button"
                onClick={() => selectTab('home')}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'home' && !currentSubView
                    ? 'bg-[#6D28D9] text-white'
                    : 'text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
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
                  currentSubView?.type === 'school-updates'
                    ? 'bg-[#6D28D9] text-white'
                    : 'text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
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
                    ? 'bg-[#6D28D9] text-white'
                    : 'text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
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
                    ? 'bg-[#6D28D9] text-white'
                    : 'text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                }`}
              >
                <UserIcon size={20} />
                <span>Profile</span>
              </button>
            </nav>

            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <PlusSquare size={18} />
              <span>Post</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => pushSubView({ type: 'settings' })}
            className="w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors cursor-pointer"
          >
            <LogOut size={18} />
            <span>Settings</span>
          </button>
        </aside>

        {/* Center Main Content */}
        <main className="w-full max-w-[560px] mx-auto pb-24 lg:pb-10 lg:py-6">
          {renderMainContent()}
        </main>

        {/* Desktop Right Account Panel */}
        <aside className="hidden xl:block py-6">
          <div className="sticky top-20 bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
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
                <p className="font-display text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                  {user.fullName}
                </p>
                <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                  @{user.nickname}
                </p>
              </button>
            </div>
            <div className="pt-3 border-t border-[#F3EEFF] dark:border-[#2C2342] text-xs text-[#4B4458] dark:text-[#B8AECB] space-y-1">
              <p className="font-medium text-[#111111] dark:text-white">{user.department}</p>
              <p>{user.level}</p>
            </div>
            <button
              type="button"
              onClick={() => fetchFeed(true)}
              disabled={refreshing}
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile / Tablet Fixed Bottom Navigation Bar (ONLY 4 BUTTONS: Home, Explore, Bori Map, Profile) */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#161221]/95 backdrop-blur-md border-t border-[#EDE9FE] dark:border-[#2C2342] pb-safe"
      >
        <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
          {/* 1. Home */}
          <button
            type="button"
            onClick={() => selectTab('home')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'home' && !currentSubView
                ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                : 'text-[#4B4458] dark:text-[#B8AECB]'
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
              currentSubView?.type === 'school-updates'
                ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                : 'text-[#4B4458] dark:text-[#B8AECB]'
            }`}
          >
            <Compass
              size={21}
              strokeWidth={
                (activeTab === 'explore' && !currentSubView) ||
                currentSubView?.type === 'department-group-chat' ||
                currentSubView?.type === 'department-group-info' ||
                currentSubView?.type === 'school-updates'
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
                ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                : 'text-[#4B4458] dark:text-[#B8AECB]'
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
                ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                : 'text-[#4B4458] dark:text-[#B8AECB]'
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
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg whitespace-nowrap"
        >
          {toastMessage}
        </div>
      )}

      {/* Create Post Modal */}
      <CreatePostModal
        isOpen={composerOpen}
        token={token}
        onClose={() => setComposerOpen(false)}
        onCreated={handlePostCreated}
      />

      {/* Full Photo Zoom Modal (Profile Page only) */}
      <PhotoViewerModal
        target={photoTarget}
        currentUserId={user.id}
        token={token}
        onClose={() => setPhotoTarget(null)}
        onPhotoUpdated={handleProfileOrPhotoUpdated}
      />
    </div>
  );
}
