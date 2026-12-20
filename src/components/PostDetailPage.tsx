import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { Post, PostComment } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout, updateCachedPostInFeed } from '../utils/network';
import { CreatePostModal } from './CreatePostModal';
import { PostCard } from './PostCard';

interface PostDetailPageProps {
  postId: string;
  token: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onPostUpdated?: (updatedPost: Post) => void;
  onPostDeleted?: (postId: string) => void;
  onRepostUpdated?: (
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) => void;
  onShareToast: (msg: string) => void;
}

export function PostDetailPage({
  postId,
  token,
  currentUserId,
  currentUserIsOwner,
  onBack,
  onOpenProfile,
  onPostUpdated,
  onPostDeleted,
  onRepostUpdated,
  onShareToast,
}: PostDetailPageProps) {
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingPost, setEditingPost] = useState<Post | null>(null);

  const loadPost = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(postId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.post) {
        setPost(null);
        setError(typeof data.error === 'string' ? `${data.error} Tap to retry.` : 'Post unavailable. Tap to retry.');
        return;
      }
      setPost(data.post as Post);
    } catch {
      setError('Could not load post. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [postId, token]);

  useEffect(() => {
    loadPost();
  }, [loadPost]);

  function handleLikeUpdated(_pid: string, liked: boolean, likesCount: number) {
    setPost((prev) => (prev ? { ...prev, likedByMe: liked, likesCount } : null));
    updateCachedPostInFeed(currentUserId, _pid, (p) => ({ ...p, likedByMe: liked, likesCount }));
  }

  function handleCommentAdded(_pid: string, comment: PostComment, commentsCount: number) {
    setPost((prev) =>
      prev ? { ...prev, commentsCount, comments: [...prev.comments, comment] } : null,
    );
    updateCachedPostInFeed(currentUserId, _pid, (p) => ({
      ...p,
      commentsCount,
      comments: [...p.comments, comment],
    }));
  }

  function handleCommentMutated(_pid: string, comments: PostComment[], commentsCount: number) {
    setPost((prev) => (prev ? { ...prev, comments, commentsCount } : null));
    updateCachedPostInFeed(currentUserId, _pid, (p) => ({ ...p, comments, commentsCount }));
  }

  function handleShareUpdated(_pid: string, sharesCount: number) {
    setPost((prev) => (prev ? { ...prev, sharesCount } : null));
    updateCachedPostInFeed(currentUserId, _pid, (p) => ({ ...p, sharesCount }));
  }

  function handleRepostUpdated(
    pid: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) {
    setPost((prev) => (prev ? { ...prev, repostedByMe: reposted, repostsCount } : null));
    updateCachedPostInFeed(currentUserId, pid, (p) => ({
      ...p,
      repostedByMe: reposted,
      repostsCount,
    }));
    onRepostUpdated?.(pid, reposted, repostsCount, repostedAt);
  }

  function handleBookmarkUpdated(_pid: string, bookmarked: boolean, bookmarksCount: number) {
    setPost((prev) => (prev ? { ...prev, bookmarkedByMe: bookmarked, bookmarksCount } : null));
    updateCachedPostInFeed(currentUserId, _pid, (p) => ({
      ...p,
      bookmarkedByMe: bookmarked,
      bookmarksCount,
    }));
  }

  function handlePostUpdated(updatedPost: Post) {
    setPost(updatedPost);
    onPostUpdated?.(updatedPost);
  }

  function handlePostDeleted(pid: string) {
    onPostDeleted?.(pid);
    onBack();
  }

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">Post</h1>
      </div>

      {loading ? (
        <div
          aria-label="Loading post"
          className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-36 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              <div className="h-2.5 w-24 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
          </div>
          <div className="space-y-2">
            <div className="h-3 w-full rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            <div className="h-3 w-4/5 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          </div>
          <div className="h-52 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
        </div>
      ) : error || !post ? (
        <div className="bg-white dark:bg-[#161221] sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center space-y-4">
          <p role="alert" className="text-sm font-semibold text-[#111111] dark:text-white">
            {error || 'Post unavailable. Tap to retry.'}
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={loadPost}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
        <PostCard
          post={post}
          token={token}
          currentUserId={currentUserId}
          currentUserIsOwner={currentUserIsOwner}
          onLikeUpdated={handleLikeUpdated}
          onCommentAdded={handleCommentAdded}
          onCommentMutated={handleCommentMutated}
          onShareUpdated={handleShareUpdated}
          onRepostUpdated={handleRepostUpdated}
          onBookmarkUpdated={handleBookmarkUpdated}
          onPostUpdated={handlePostUpdated}
          onPostDeleted={handlePostDeleted}
          onRequestEdit={(p) => setEditingPost(p)}
          onShareToast={onShareToast}
          onOpenProfile={onOpenProfile}
        />
      )}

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
