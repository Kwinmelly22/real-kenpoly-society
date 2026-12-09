import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Ban, Crown, MessageCircle, Settings as SettingsIcon, UserCheck, UserPlus } from 'lucide-react';
import type { Post, PostComment, User, UserProfile } from '../types';
import { Avatar } from './Avatar';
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
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [followBusy, setFollowBusy] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [followModalMode, setFollowModalMode] = useState<'followers' | 'following' | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(profileUserId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.profile) {
        setProfile(null);
        setPosts([]);
        setError(typeof data.error === 'string' ? data.error : 'Profile unavailable.');
        return;
      }
      setProfile(data.profile as UserProfile);
      setPosts(Array.isArray(data.posts) ? (data.posts as Post[]) : []);
    } catch {
      setError('Network error. Could not load profile.');
    } finally {
      setLoading(false);
    }
  }, [profileUserId, token]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile, refreshKey]);

  const isOwnProfile = profileUserId === currentUser.id;

  async function handleToggleFollow() {
    if (!profile || followBusy || isOwnProfile) return;
    setFollowBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(profile.id)}/follow`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean' && typeof data.followersCount === 'number') {
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                isFollowing: data.following,
                followersCount: data.followersCount,
              }
            : null,
        );
      }
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleConfirmBlock() {
    if (!profile || blockBusy || isOwnProfile) return;
    setBlockBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(profile.id)}/block`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setConfirmBlockOpen(false);
        onShareToast(`Blocked @${profile.nickname}.`);
        await loadProfile();
      }
    } finally {
      setBlockBusy(false);
    }
  }

  async function handleUnblock() {
    if (!profile || blockBusy) return;
    setBlockBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(profile.id)}/block`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        onShareToast(`Unblocked @${profile.nickname}.`);
        await loadProfile();
      }
    } finally {
      setBlockBusy(false);
    }
  }

  function handleLikeUpdated(postId: string, liked: boolean, likesCount: number) {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, likedByMe: liked, likesCount } : p)),
    );
  }

  function handleCommentAdded(postId: string, comment: PostComment, commentsCount: number) {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, commentsCount, comments: [...p.comments, comment] } : p,
      ),
    );
  }

  function handlePostUpdated(postId: string, caption: string) {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, caption } : p)));
  }

  function handlePostDeleted(postId: string) {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setProfile((prev) =>
      prev ? { ...prev, postsCount: Math.max(0, prev.postsCount - 1) } : null,
    );
  }

  if (loading) {
    return (
      <div className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center">
        <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">Loading profile...</p>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center space-y-4">
        <p className="text-sm font-semibold text-[#111111] dark:text-white">
          {error || 'Profile unavailable.'}
        </p>
        {canGoBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold cursor-pointer"
          >
            Go Back
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        {/* Clean Purple & White Top Controls Bar (no cover banner) */}
        <div className="px-4 pt-3 flex items-center justify-between">
          {canGoBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors cursor-pointer"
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
              className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors cursor-pointer"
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

          {/* 2. Full Name */}
          <h1 className="font-display text-2xl font-bold text-[#111111] dark:text-white leading-tight break-words">
            {profile.fullName}
          </h1>

          {/* 3. Nickname - directly under Full Name */}
          <p className="mt-1 text-sm font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
            @{profile.nickname}
          </p>

          {/* 4. Department and Level */}
          <p className="mt-1.5 text-sm font-medium text-[#4B4458] dark:text-[#D0C7E2]">
            {profile.department} - {profile.level}
          </p>

          {/* 5. Bio */}
          {profile.isOwner ? (
            <div className="mt-3 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[#111111] dark:text-white">
              <Crown size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
              <span>{profile.bio}</span>
            </div>
          ) : profile.bio ? (
            <p className="mt-3 text-sm text-[#111111] dark:text-white whitespace-pre-wrap break-words leading-relaxed max-w-md mx-auto">
              {profile.bio}
            </p>
          ) : null}

          {/* 6. Posts - Followers - Following counts, 3 equal sections */}
          <div className="mt-5 grid grid-cols-3 border-y border-[#EDE9FE] dark:border-[#2C2342] py-3 text-center">
            <div className="flex flex-col items-center justify-center">
              <p className="text-lg font-bold tabular-nums text-[#111111] dark:text-white">
                {profile.postsCount}
              </p>
              <p className="text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">Posts</p>
            </div>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('followers')}
              className="min-h-[44px] flex flex-col items-center justify-center rounded-xl hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer"
            >
              <p className="text-lg font-bold tabular-nums text-[#111111] dark:text-white">
                {profile.followersCount}
              </p>
              <p className="text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">Followers</p>
            </button>

            <button
              type="button"
              onClick={() => !profile.isBlockedByMe && setFollowModalMode('following')}
              className="min-h-[44px] flex flex-col items-center justify-center rounded-xl hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors cursor-pointer"
            >
              <p className="text-lg font-bold tabular-nums text-[#111111] dark:text-white">
                {profile.followingCount}
              </p>
              <p className="text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">Following</p>
            </button>
          </div>

          {/* 7. Buttons for other users only (no Edit Profile button on Profile page) */}
          {!isOwnProfile && (
            <div className="mt-4 text-left">
              {profile.isBlockedByMe ? (
                <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1D172B] p-4 flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-[#111111] dark:text-white">
                    You blocked @{profile.nickname}.
                  </p>
                  <button
                    type="button"
                    onClick={handleUnblock}
                    disabled={blockBusy}
                    className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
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
                        ? 'bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#3E2F63] text-[#5B21B6] dark:text-[#C4B5FD]'
                        : 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white'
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
                    className="min-h-[46px] rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <MessageCircle size={16} />
                    <span>Message</span>
                  </button>

                  {/* 3. Block */}
                  <button
                    type="button"
                    onClick={() => setConfirmBlockOpen(true)}
                    className="min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] hover:bg-[#FAF8FF] dark:hover:bg-[#251D38] text-[#111111] dark:text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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
          {posts.length === 0 ? (
            <div className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center">
              <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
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
                onPostUpdated={handlePostUpdated}
                onPostDeleted={handlePostDeleted}
                onShareToast={onShareToast}
                onOpenProfile={onOpenProfile}
              />
            ))
          )}
        </div>
      )}

      {/* Block confirmation modal */}
      {confirmBlockOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Block @{profile.nickname}?
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              They will not be able to see your profile, posts, or message you. You can unblock them anytime in Settings.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmBlockOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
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
    </div>
  );
}
