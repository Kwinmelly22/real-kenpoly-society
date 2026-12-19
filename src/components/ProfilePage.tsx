import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  Crown,
  MessageCircle,
  RefreshCw,
  Settings as SettingsIcon,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type { Post, PostComment, User, UserProfile } from '../types';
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
import { FollowListModal } from './FollowListModal';
import type { PhotoTarget } from './PhotoViewerModal';
import { PostCard } from './PostCard';

interface ProfilePageProps {
  profileUserId: string;
  currentUser: User;
  token: string;
  canGoBack: boolean;
  refreshKey?: number;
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
}

export function ProfilePage({
  profileUserId,
  currentUser,
  token,
  canGoBack,
  refreshKey = 0,
  onBack,
  onOpenSettings,
  onOpenChat,
  onOpenProfile,
  onOpenPhoto,
  onShareToast,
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [followBusy, setFollowBusy] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [followModalMode, setFollowModalMode] = useState<'followers' | 'following' | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);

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
  }, [profileUserId, token, isOwnProfile]);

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

  useEffect(() => {
    void loadProfile();
  }, [loadProfile, refreshKey]);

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
            followersCount: data.followersCount,
          };
          void saveCachedProfile(profileUserId, next, posts, hasMorePosts);
          return next;
        });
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
  }

  function handleCommentMutated(postId: string, comments: PostComment[], commentsCount: number) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === postId ? { ...p, comments, commentsCount } : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
  }

  function handlePostUpdated(updatedPost: Post) {
    setPosts((prev) => {
      const next = prev.map((p) => (p.id === updatedPost.id ? updatedPost : p));
      if (profile) {
        void saveCachedProfile(profileUserId, profile, next, hasMorePosts);
      }
      return next;
    });
    onShareToast('Post updated.');
  }

  function handlePostDeleted(postId: string) {
    const nextPosts = posts.filter((p) => p.id !== postId);
    setPosts(nextPosts);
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

      <section className="bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden">
        {/* Clean Purple & White Top Controls Bar (no cover banner) */}
        <div className="px-4 pt-3 flex items-center justify-between">
          {canGoBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#231B36] transition-colors cursor-pointer"
            >
              <ArrowLeft size={22} />
            </button>
          ) : (
            <div />
          )}

          {isOwnProfile && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-full text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#231B36] transition-colors cursor-pointer"
            >
              <SettingsIcon size={24} />
            </button>
          )}
        </div>

        {/* Profile Details in Exact Required Order */}
        <div className="px-5 pt-2 pb-6 text-center">
          {/* 1. Profile photo - full circle, centered, not cut */}
          <div className="flex justify-center mb-4">
            <Avatar
              src={profile.profilePhoto}
              alt={profile.fullName}
              size="2xl"
              onClick={() =>
                onOpenPhoto({
                  id: profile.id,
                  fullName: profile.fullName,
                  nickname: profile.nickname,
                  profilePhoto: profile.profilePhoto,
                })
              }
            />
          </div>

          {/* 2. Full Name + Verified / Artist Skill */}
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white leading-tight break-words">
              {profile.fullName}
            </h1>
            {profile.artistVerified && (
              <BadgeCheck
                size={20}
                aria-label="Verified Artist"
                className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0"
              />
            )}
          </div>

          {profile.artistSkill && (
            <div className="mt-1.5 flex justify-center">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
                {profile.artistSkill}
              </span>
            </div>
          )}

          {/* 3. Nickname - directly under Full Name */}
          <p className="mt-1 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
            @{profile.nickname}
          </p>

          {/* 4. Department and Level */}
          <p className="mt-1.5 text-sm font-medium text-zinc-600 dark:text-zinc-300">
            {profile.department} - {profile.level}
          </p>

          {/* 5. Bio */}
          {profile.isOwner ? (
            <div className="mt-3 inline-flex items-center justify-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
              <Crown size={16} className="text-[#4C1D95] dark:text-[#C4B5FD] shrink-0" />
              <span>{profile.bio}</span>
            </div>
          ) : profile.bio ? (
            <p className="mt-3 text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap break-words leading-relaxed max-w-md mx-auto">
              {profile.bio}
            </p>
          ) : null}

          {/* 6. Posts - Followers - Following counts, 3 equal sections */}
          <div className="mt-5 grid grid-cols-3 border-y border-zinc-100 dark:border-[#221F2D] py-3 text-center">
            <div className="flex flex-col items-center justify-center">
              {statsLoaded ? (
                <p className="text-lg font-bold tabular-nums text-zinc-900 dark:text-white">
                  {profile.postsCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              )}
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Posts</p>
            </div>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('followers')}
              className="min-h-[44px] flex flex-col items-center justify-center rounded-xl hover:bg-zinc-50 dark:hover:bg-[#1F192E] transition-colors cursor-pointer"
            >
              {statsLoaded ? (
                <p className="text-lg font-bold tabular-nums text-zinc-900 dark:text-white">
                  {profile.followersCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              )}
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Followers</p>
            </button>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('following')}
              className="min-h-[44px] flex flex-col items-center justify-center rounded-xl hover:bg-zinc-50 dark:hover:bg-[#1F192E] transition-colors cursor-pointer"
            >
              {statsLoaded ? (
                <p className="text-lg font-bold tabular-nums text-zinc-900 dark:text-white">
                  {profile.followingCount}
                </p>
              ) : (
                <div className="w-8 h-5 my-1 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              )}
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Following</p>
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
                  {/* 1. Follow / Following */}
                  <button
                    type="button"
                    onClick={handleToggleFollow}
                    disabled={followBusy}
                    className={`min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      profile.isFollowing
                        ? 'bg-zinc-100 dark:bg-[#231B36] border border-zinc-200 dark:border-[#3E2F63] text-[#4C1D95] dark:text-[#C4B5FD]'
                        : 'bg-[#4C1D95] hover:bg-[#3B0764] text-white shadow-xs'
                    }`}
                  >
                    {profile.isFollowing ? <UserCheck size={16} /> : <UserPlus size={16} />}
                    <span>{profile.isFollowing ? 'Following' : 'Follow'}</span>
                  </button>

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
                    className="min-h-[46px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-white dark:bg-[#1B1529] hover:bg-zinc-50 dark:hover:bg-[#251D38] text-zinc-800 dark:text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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

      {/* Posts by this user */}
      {!profile.isBlockedByMe && (
        <div className="space-y-4">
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
                onPostUpdated={handlePostUpdated}
                onPostDeleted={handlePostDeleted}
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
        token={token}
        onClose={() => setFollowModalMode(null)}
        onOpenProfile={onOpenProfile}
      />

      <CreatePostModal
        isOpen={Boolean(editingPost)}
        token={token}
        editingPost={editingPost}
        onClose={() => setEditingPost(null)}
        onCreated={() => {}}
        onUpdated={handlePostUpdated}
      />
    </div>
  );
}
