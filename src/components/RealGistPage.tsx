import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Flame,
  Heart,
  MessageCircle,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { RealGistComment, RealGistPost, User } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import {
  CommentActionRow,
  CommentInlineEditor,
  buildThreadedComments,
} from './CommentControls';

interface RealGistPageProps {
  token: string;
  currentUser: User;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
}

export function RealGistPage({
  token,
  currentUser,
  onBack,
  onOpenProfile,
}: RealGistPageProps) {
  const [posts, setPosts] = useState<RealGistPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Text-only composer
  const [content, setContent] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');

  // Open comments + drafts per post
  const [openCommentsByPost, setOpenCommentsByPost] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentBusyId, setCommentBusyId] = useState<string | null>(null);
  const [replyTargetByPost, setReplyTargetByPost] = useState<Record<string, RealGistComment | null>>({});
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likingCommentIds, setLikingCommentIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const commentInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const commentTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/real-gist?limit=10',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ? `${data.error} Tap to retry.` : 'Could not load Real Gist. Tap to retry.');
        return;
      }
      setPosts(Array.isArray(data.posts) ? (data.posts as RealGistPost[]) : []);
      setHasMore(Boolean(data.hasMore));
      setOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
    } catch {
      setError(navigator.onLine ? 'Could not load Real Gist. Tap to retry.' : 'No internet connection. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  async function loadMorePosts() {
    if (loadingMore || !hasMore || !oldestCursor) return;
    setLoadingMore(true);
    try {
      const res = await fetchWithTimeout(
        `/api/real-gist?limit=10&before=${encodeURIComponent(oldestCursor)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const incoming = Array.isArray(data.posts) ? (data.posts as RealGistPost[]) : [];
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const unique = incoming.filter((p) => !seen.has(p.id));
        return [...prev, ...unique];
      });
      setHasMore(Boolean(data.hasMore));
      setOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
    } catch {
      // Ignore transient pagination errors
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  async function handleCreatePost(e: FormEvent) {
    e.preventDefault();
    if (posting) return;
    const trimmed = content.trim();
    if (!trimmed) return;

    setPosting(true);
    setPostError('');
    try {
      const res = await fetchWithTimeout('/api/real-gist', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.post) {
        setPostError(data.error || 'Could not post gist.');
        return;
      }
      setPosts((prev) => [data.post as RealGistPost, ...prev]);
      setContent('');
    } catch {
      setPostError('Could not connect to publish gist.');
    } finally {
      setPosting(false);
    }
  }

  async function handleToggleLike(postId: string) {
    const target = posts.find((p) => p.id === postId);
    if (!target) return;
    const prevLiked = target.likedByMe;
    const prevCount = target.likesCount;
    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, likedByMe: nextLiked, likesCount: nextCount } : p,
      ),
    );

    try {
      const res = await fetchWithTimeout(`/api/real-gist/${encodeURIComponent(postId)}/like`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
          ),
        );
        return;
      }
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                likedByMe: Boolean(data.liked),
                likesCount: typeof data.likesCount === 'number' ? data.likesCount : p.likesCount,
              }
            : p,
        ),
      );
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
        ),
      );
    }
  }

  async function handleAddComment(e: FormEvent, postId: string) {
    e.preventDefault();
    const draft = (commentDrafts[postId] || '').trim();
    if (!draft || commentBusyId === postId) return;

    const replyTarget = replyTargetByPost[postId] || null;
    setCommentBusyId(postId);
    try {
      const res = await fetchWithTimeout(`/api/real-gist/${encodeURIComponent(postId)}/comments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: draft,
          replyToId: replyTarget?.id ?? null,
          replyToNickname: replyTarget?.author.nickname ?? null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) return;

      const added = data.comment as RealGistComment;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: [...p.comments, added],
                commentsCount:
                  typeof data.commentsCount === 'number'
                    ? data.commentsCount
                    : p.comments.length + 1,
              }
            : p,
        ),
      );
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setReplyTargetByPost((prev) => ({ ...prev, [postId]: null }));
    } finally {
      setCommentBusyId(null);
    }
  }

  function startReplyToComment(postId: string, comment: RealGistComment) {
    setEditingCommentId(null);
    setReplyTargetByPost((prev) => ({ ...prev, [postId]: comment }));
    const mention = comment.author.nickname ? `@${comment.author.nickname} ` : '';
    setCommentDrafts((prev) => {
      const curr = prev[postId] || '';
      return {
        ...prev,
        [postId]: mention && !curr.startsWith(mention) ? mention : curr || mention,
      };
    });
    window.setTimeout(() => {
      commentInputRefs.current[postId]?.focus();
    }, 30);
  }

  async function handleToggleCommentLike(
    postId: string,
    comment: RealGistComment,
    forceLikeOnly = false,
  ) {
    if (likingCommentIds[comment.id]) return;
    const prevLiked = Boolean(comment.likedByMe);
    const prevCount = comment.likesCount ?? 0;
    if (forceLikeOnly && prevLiked) return;

    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: p.comments.map((c) =>
                c.id === comment.id ? { ...c, likedByMe: nextLiked, likesCount: nextCount } : c,
              ),
            }
          : p,
      ),
    );
    setLikingCommentIds((prev) => ({ ...prev, [comment.id]: true }));
    try {
      const res = await fetchWithTimeout(
        `/api/real-gist/${encodeURIComponent(postId)}/comments/${encodeURIComponent(comment.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId
              ? {
                  ...p,
                  comments: p.comments.map((c) =>
                    c.id === comment.id
                      ? { ...c, likedByMe: data.liked as boolean, likesCount: data.likesCount as number }
                      : c,
                  ),
                }
              : p,
          ),
        );
      } else {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId
              ? {
                  ...p,
                  comments: p.comments.map((c) =>
                    c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
                  ),
                }
              : p,
          ),
        );
      }
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.map((c) =>
                  c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
                ),
              }
            : p,
        ),
      );
    } finally {
      setLikingCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  }

  function handleCommentTouchEnd(postId: string, comment: RealGistComment) {
    const now = Date.now();
    if (commentTapRef.current.id === comment.id && now - commentTapRef.current.time < 280) {
      commentTapRef.current = { id: '', time: 0 };
      void handleToggleCommentLike(postId, comment, true);
      return;
    }
    commentTapRef.current = { id: comment.id, time: now };
  }

  async function handleSaveCommentEdit(postId: string, commentId: string, nextContent: string) {
    if (savingCommentId) return;
    setSavingCommentId(commentId);
    try {
      const res = await fetchWithTimeout(
        `/api/real-gist/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: nextContent }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const editedAt = typeof data.editedAt === 'number' ? data.editedAt : Date.now();
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.map((c) =>
                  c.id === commentId ? { ...c, content: nextContent, editedAt } : c,
                ),
              }
            : p,
        ),
      );
      setEditingCommentId(null);
    } finally {
      setSavingCommentId(null);
    }
  }

  async function handleDeleteComment(postId: string, commentId: string) {
    if (deletingCommentId) return;
    setDeletingCommentId(commentId);
    try {
      const res = await fetchWithTimeout(
        `/api/real-gist/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: p.comments.filter((c) => c.id !== commentId),
                commentsCount:
                  typeof data.commentsCount === 'number'
                    ? data.commentsCount
                    : Math.max(0, p.comments.length - 1),
              }
            : p,
        ),
      );
      if (editingCommentId === commentId) setEditingCommentId(null);
      if (replyTargetByPost[postId]?.id === commentId) {
        setReplyTargetByPost((prev) => ({ ...prev, [postId]: null }));
      }
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function handleDeletePost(postId: string) {
    try {
      const res = await fetchWithTimeout(`/api/real-gist/${encodeURIComponent(postId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setConfirmDeleteId(null);
    } catch {
      // Ignore transient errors
    }
  }

  return (
    <div className="space-y-3 px-3 sm:px-0 pt-2 pb-4">
      {/* Header */}
      <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Explore"
          className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
          <Flame size={20} />
        </div>
        <div className="min-w-0">
          <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
            Real Gist
          </h1>
          <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
            Open campus conversations for all Kenpoly students
          </p>
        </div>
      </section>

      {/* Text-only Post Composer (Open for everyone) */}
      <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4">
        <form onSubmit={handleCreatePost} className="space-y-3">
          <div className="flex items-start gap-3">
            <Avatar
              src={currentUser.profilePhoto}
              alt={currentUser.fullName}
              size="md"
              onClick={() => onOpenProfile(currentUser.id)}
            />
            <textarea
              rows={3}
              maxLength={2000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Share real gist around Kenpoly (text only)..."
              className="flex-1 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
          </div>

          {postError && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {postError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] tabular-nums">
              {content.length}/2000
            </span>
            <button
              type="submit"
              disabled={!content.trim() || posting}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Send size={15} />
              <span>{posting ? 'Posting...' : 'Post Gist'}</span>
            </button>
          </div>
        </form>
      </section>

      {error && (
        <div
          role="alert"
          className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center justify-between gap-3"
        >
          <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
          <button
            type="button"
            onClick={loadPosts}
            className="min-h-[38px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Feed (newest at top) */}
      {loading ? (
        <div className="space-y-3" aria-label="Loading Real Gist">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-3.5 w-36 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-[#241D35]" />
                </div>
              </div>
              <div className="space-y-2">
                <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35]" />
                <div className="h-3.5 w-3/4 rounded bg-zinc-200 dark:bg-[#241D35]" />
              </div>
            </div>
          ))}
        </div>
      ) : !error && posts.length === 0 ? (
        <div className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] px-6 py-12 text-center space-y-2">
          <Flame size={34} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
          <p className="font-display text-sm font-bold text-[#111111] dark:text-white">
            No gist yet. Post the first gist.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => {
            const isOwnerOfPost = post.userId === currentUser.id;
            const commentsOpen = Boolean(openCommentsByPost[post.id]);

            return (
              <article
                key={post.id}
                className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3"
              >
                {/* Author Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Avatar
                      src={post.author.profilePhoto}
                      alt={post.author.fullName}
                      size="md"
                      onClick={() => onOpenProfile(post.author.id)}
                    />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(post.author.id)}
                        className="text-left block cursor-pointer"
                      >
                        <p className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                          {post.author.fullName}
                        </p>
                        <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                          @{post.author.nickname}
                        </p>
                      </button>
                      <p className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] mt-0.5">
                        {post.author.department} - {post.author.level} ·{' '}
                        <time>{formatRelativeTime(post.createdAt)}</time>
                      </p>
                    </div>
                  </div>

                  {/* Strict Owner-only Delete (No Edit anywhere) */}
                  {isOwnerOfPost && (
                    <div className="shrink-0">
                      {confirmDeleteId === post.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-semibold text-[#4B4458] dark:text-[#D0C7E2] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePost(post.id)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(post.id)}
                          aria-label="Delete your gist post"
                          className="min-w-[44px] min-h-[44px] -mt-1 -mr-1 flex items-center justify-center rounded-xl text-[#5B4B75] dark:text-[#B8AECB] hover:text-red-600 hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
                        >
                          <Trash2 size={17} />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Gist Text */}
                <p className="text-sm text-[#111111] dark:text-white leading-relaxed whitespace-pre-wrap break-words">
                  {post.content}
                </p>

                {/* ONLY Like and Comment */}
                <div className="flex items-center gap-2 pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342]">
                  <button
                    type="button"
                    onClick={() => handleToggleLike(post.id)}
                    aria-label={post.likedByMe ? 'Unlike gist' : 'Like gist'}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      post.likedByMe
                        ? 'bg-[#6D28D9] text-white'
                        : 'bg-[#FAF8FF] dark:bg-[#1B1529] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                    }`}
                  >
                    <Heart size={16} fill={post.likedByMe ? 'currentColor' : 'none'} />
                    <span className="tabular-nums">{post.likesCount}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setOpenCommentsByPost((prev) => ({
                        ...prev,
                        [post.id]: !prev[post.id],
                      }))
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <MessageCircle size={16} />
                    <span className="tabular-nums">
                      {post.commentsCount} {post.commentsCount === 1 ? 'Comment' : 'Comments'}
                    </span>
                  </button>
                </div>

                {/* Text-only Comments Drawer (newest at bottom) */}
                {commentsOpen && (
                  <div className="pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342] space-y-2.5">
                    {post.comments.length === 0 ? (
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                        No comments yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {buildThreadedComments(post.comments, (c) => c.replyToId).map(({ comment: c, depth }) => {
                          const isMyComment = c.userId === currentUser.id;
                          return (
                            <div
                              key={c.id}
                              className={`flex items-start gap-2 ${
                                depth === 1 ? 'ml-7 pl-2.5 border-l-2 border-[#DDD6FE] dark:border-[#34294D]' : ''
                              }`}
                            >
                              <Avatar
                                src={c.author.profilePhoto}
                                alt={c.author.fullName}
                                size="sm"
                                onClick={() => onOpenProfile(c.author.id)}
                              />
                              <div
                                className="flex-1 min-w-0 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] px-3 py-2 space-y-1"
                                onDoubleClick={() => void handleToggleCommentLike(post.id, c, true)}
                                onTouchEnd={() => handleCommentTouchEnd(post.id, c)}
                              >
                                <button
                                  type="button"
                                  onClick={() => onOpenProfile(c.author.id)}
                                  className="text-xs font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer block text-left"
                                >
                                  {c.author.fullName}{' '}
                                  <span className="font-medium text-[#7C3AED] dark:text-[#C4B5FD]">
                                    @{c.author.nickname}
                                  </span>
                                </button>
                                {editingCommentId === c.id && isMyComment ? (
                                  <CommentInlineEditor
                                    initialValue={c.content}
                                    maxLength={1000}
                                    saving={savingCommentId === c.id}
                                    onSave={(next) => void handleSaveCommentEdit(post.id, c.id, next)}
                                    onCancel={() => setEditingCommentId(null)}
                                  />
                                ) : (
                                  <p className="text-xs text-[#111111] dark:text-white whitespace-pre-wrap break-words select-text">
                                    {c.content}
                                  </p>
                                )}
                                <CommentActionRow
                                  createdAt={c.createdAt}
                                  editedAt={c.editedAt}
                                  likesCount={c.likesCount ?? 0}
                                  likedByMe={Boolean(c.likedByMe)}
                                  isMine={isMyComment}
                                  likeBusy={Boolean(likingCommentIds[c.id])}
                                  deleteBusy={deletingCommentId === c.id}
                                  onToggleLike={() => void handleToggleCommentLike(post.id, c)}
                                  onReply={() => startReplyToComment(post.id, c)}
                                  onEdit={() => setEditingCommentId(c.id)}
                                  onDelete={() => void handleDeleteComment(post.id, c.id)}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {replyTargetByPost[post.id] && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#1C162B] px-3 py-1.5 text-xs">
                        <span className="font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
                          Replying to @{replyTargetByPost[post.id]?.author.nickname}
                        </span>
                        <button
                          type="button"
                          onClick={() => setReplyTargetByPost((prev) => ({ ...prev, [post.id]: null }))}
                          aria-label="Cancel reply"
                          className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => handleAddComment(e, post.id)}
                      className="flex items-center gap-2"
                    >
                      <input
                        ref={(el) => {
                          commentInputRefs.current[post.id] = el;
                        }}
                        type="text"
                        maxLength={1000}
                        value={commentDrafts[post.id] || ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({
                            ...prev,
                            [post.id]: e.target.value,
                          }))
                        }
                        placeholder={
                          replyTargetByPost[post.id]
                            ? `Reply to @${replyTargetByPost[post.id]?.author.nickname}...`
                            : 'Write a comment...'
                        }
                        className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                      />
                      <button
                        type="submit"
                        disabled={!(commentDrafts[post.id] || '').trim() || commentBusyId === post.id}
                        aria-label="Send gist comment"
                        className="min-w-[44px] min-h-[44px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-45 text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Send size={16} />
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}

          {hasMore && (
            <div className="pt-1 flex justify-center">
              <button
                type="button"
                onClick={loadMorePosts}
                disabled={loadingMore}
                className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-50 cursor-pointer"
              >
                {loadingMore ? 'Loading...' : 'Load older gist'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
