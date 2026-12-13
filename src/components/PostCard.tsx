import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Edit3,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  MoreVertical,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { Post, PostComment } from '../types';
import { compressImageFiles } from '../utils/imageCompress';
import { fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal, PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

const MAX_COMMENT_PHOTOS = 5;

interface PostCardProps {
  post: Post;
  token: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  onLikeUpdated: (postId: string, liked: boolean, likesCount: number) => void;
  onCommentAdded: (postId: string, comment: PostComment, commentsCount: number) => void;
  onPostUpdated: (postId: string, caption: string) => void;
  onPostDeleted: (postId: string) => void;
  onShareToast: (message: string) => void;
  onOpenProfile: (userId: string) => void;
}

export function PostCard({
  post,
  token,
  currentUserId,
  currentUserIsOwner,
  onLikeUpdated,
  onCommentAdded,
  onPostUpdated,
  onPostDeleted,
  onShareToast,
  onOpenProfile,
}: PostCardProps) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentPhotos, setCommentPhotos] = useState<File[]>([]);
  const [commentPhotoPreviews, setCommentPhotoPreviews] = useState<string[]>([]);
  const [liking, setLiking] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [commentError, setCommentError] = useState('');

  // Fullscreen photo viewer
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Three-dots menu, edit, and delete state
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const commentPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const commentUrlsRef = useRef<string[]>([]);
  const likeBusyRef = useRef(false);
  const commentBusyRef = useRef(false);

  const isPostOwner = post.userId === currentUserId;
  const canSeeMenu = isPostOwner || currentUserIsOwner;

  useEffect(() => {
    setEditCaption(post.caption);
  }, [post.caption]);

  useEffect(() => {
    commentUrlsRef.current = commentPhotoPreviews;
  }, [commentPhotoPreviews]);

  useEffect(() => {
    return () => {
      commentUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [menuOpen]);

  function handleSelectCommentPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setCommentError('');

    if (commentPhotos.length + picked.length > MAX_COMMENT_PHOTOS) {
      setCommentError('You can only post up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!file.type.startsWith('image/')) {
        setCommentError('Please select valid image files only.');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setCommentError('Each photo must be under 5MB.');
        return;
      }
    }

    const addedUrls = picked.map((f) => URL.createObjectURL(f));
    setCommentPhotos((prev) => [...prev, ...picked]);
    setCommentPhotoPreviews((prev) => [...prev, ...addedUrls]);
  }

  function removeCommentPhoto(index: number) {
    const removed = commentPhotoPreviews[index];
    if (removed) URL.revokeObjectURL(removed);
    setCommentPhotos((prev) => prev.filter((_, i) => i !== index));
    setCommentPhotoPreviews((prev) => prev.filter((_, i) => i !== index));
    setCommentError('');
  }

  function clearCommentPhotos() {
    commentPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
    setCommentPhotos([]);
    setCommentPhotoPreviews([]);
    if (commentPhotoInputRef.current) commentPhotoInputRef.current.value = '';
  }

  async function handleToggleLike() {
    if (liking || likeBusyRef.current) return;
    likeBusyRef.current = true;
    setLiking(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/like`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        5000,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        onLikeUpdated(post.id, data.liked, data.likesCount);
      }
    } catch {
      onShareToast('Could not update like. Check network.');
    } finally {
      likeBusyRef.current = false;
      setLiking(false);
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    const trimmed = commentText.trim();
    if ((!trimmed && commentPhotos.length === 0) || commenting || commentBusyRef.current) return;

    commentBusyRef.current = true;
    setCommenting(true);
    setCommentError('');
    try {
      let res: Response;
      if (commentPhotos.length > 0) {
        const compressed = await compressImageFiles(commentPhotos, { maxDimension: 1280 });
        const formData = new FormData();
        formData.append('content', trimmed);
        compressed.forEach((file) => formData.append('media', file));
        res = await fetchWithTimeout(
          `/api/posts/${encodeURIComponent(post.id)}/comments`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          },
          10000,
        );
      } else {
        res = await fetchWithTimeout(
          `/api/posts/${encodeURIComponent(post.id)}/comments`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ content: trimmed }),
          },
          5000,
        );
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        setCommentError(typeof data.error === 'string' ? data.error : 'Could not post comment.');
        return;
      }
      setCommentText('');
      clearCommentPhotos();
      onCommentAdded(post.id, data.comment as PostComment, data.commentsCount as number);
    } catch {
      setCommentError('Network error. Please try again.');
    } finally {
      commentBusyRef.current = false;
      setCommenting(false);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!isPostOwner || editBusy) return;
    const trimmed = editCaption.trim();
    if (post.type === 'text' && !trimmed) {
      setEditError('Text post cannot be empty.');
      return;
    }

    setEditBusy(true);
    setEditError('');
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ caption: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError(typeof data.error === 'string' ? data.error : 'Could not update post.');
        return;
      }
      setEditing(false);
      onPostUpdated(post.id, typeof data.caption === 'string' ? data.caption : trimmed);
      onShareToast('Post updated.');
    } catch {
      setEditError('Network error. Please try again.');
    } finally {
      setEditBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!canSeeMenu || deleteBusy) return;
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
        const data = await res.json().catch(() => ({}));
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not delete post.');
      }
    } catch {
      onShareToast('Network error. Could not delete post.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleShare() {
    const shareText = `${post.author.fullName} (@${post.author.nickname}) on Real Kenpoly Society${
      post.caption ? `: "${post.caption}"` : ''
    }`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Real Kenpoly Society',
          text: shareText,
          url: window.location.href,
        });
        return;
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareText);
        onShareToast('Post copied to clipboard.');
        return;
      }
      onShareToast('Ready to share.');
    } catch {
      // Ignore cancelled share sheet
    }
  }

  const photoUrls =
    post.type === 'photo'
      ? post.mediaUrls && post.mediaUrls.length > 0
        ? post.mediaUrls
        : post.mediaUrl
          ? [post.mediaUrl]
          : []
      : [];

  return (
    <article className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden">
      {/* Post Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            src={post.author.profilePhoto}
            alt={post.author.fullName}
            size="md"
            onClick={() => onOpenProfile(post.author.id)}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenProfile(post.author.id)}
                className="text-sm font-semibold text-zinc-900 dark:text-[#F8F8FA] hover:underline truncate cursor-pointer text-left"
              >
                {post.author.fullName}
              </button>
              <button
                type="button"
                onClick={() => onOpenProfile(post.author.id)}
                className="text-xs font-medium text-[#5B21B6] dark:text-[#C4B5FD] hover:underline truncate cursor-pointer"
              >
                @{post.author.nickname}
              </button>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 truncate">
              <span className="truncate">
                {post.author.department} - {post.author.level}
              </span>
              <span aria-hidden="true">·</span>
              <time className="shrink-0">{formatRelativeTime(post.createdAt)}</time>
            </div>
          </div>
        </div>

        {/* Tiny Three-Dots Menu (ONLY visible to Post Owner or App Owner) */}
        {canSeeMenu && (
          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Post options"
              aria-expanded={menuOpen}
              className="w-9 h-9 flex items-center justify-center rounded-full text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-[#231B36] transition-colors cursor-pointer"
            >
              <MoreVertical size={18} />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-10 z-20 w-40 bg-white dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] rounded-xl shadow-lg py-1 overflow-hidden"
              >
                {isPostOwner && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setEditCaption(post.caption);
                      setEditError('');
                      setEditing(true);
                    }}
                    className="w-full min-h-[40px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Edit3 size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                    <span>Edit Post</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmDeleteOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/20 cursor-pointer"
                >
                  <Trash2 size={14} />
                  <span>Delete Post</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inline Caption Editor (Post Owner Only) */}
      {editing && isPostOwner && (
        <form
          onSubmit={handleSaveEdit}
          className="px-4 py-3 bg-[#FAF8FF] dark:bg-[#1B1529] border-y border-[#EDE9FE] dark:border-[#2C2342] space-y-2"
        >
          <label className="block text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
            Edit Post
          </label>
          <textarea
            rows={3}
            maxLength={2000}
            value={editCaption}
            onChange={(e) => {
              setEditCaption(e.target.value);
              setEditError('');
            }}
            placeholder={post.type === 'text' ? 'Write your post...' : 'Edit caption...'}
            className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] px-3 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          />
          {editError && (
            <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
              {editError}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setEditError('');
              }}
              className="min-h-[38px] px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#111111] dark:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={editBusy}
              className="min-h-[38px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {editBusy ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {/* Post Media / Text Body */}
      {photoUrls.length > 0 && (
        <div className="border-y border-zinc-100 dark:border-[#221F2D]">
          <SwipeablePhotoGallery
            images={photoUrls}
            altPrefix={post.caption || `Post by ${post.author.fullName}`}
            onOpenFullscreen={(idx) => {
              setViewerImages(photoUrls);
              setViewerIndex(idx);
            }}
          />
        </div>
      )}

      {post.type === 'video' && post.mediaUrl && (
        <div className="border-y border-zinc-100 dark:border-[#221F2D]">
          <PostVideoPlayer src={post.mediaUrl} autoPlayOnView />
        </div>
      )}

      {post.type === 'text' && !editing && (
        <div className="px-4 py-3.5 bg-[#FAFAFC] dark:bg-[#191622] border-y border-zinc-100 dark:border-[#221F2D]">
          <p className="text-[15px] leading-relaxed text-zinc-900 dark:text-[#F4F4F7] whitespace-pre-wrap break-words">
            {post.caption}
          </p>
        </div>
      )}

      {/* Action Bar */}
      <div className="px-2 pt-1.5 pb-1 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleToggleLike}
            disabled={liking}
            aria-label={post.likedByMe ? 'Unlike post' : 'Like post'}
            aria-pressed={post.likedByMe}
            className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center gap-1.5 rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30] transition-colors cursor-pointer"
          >
            <Heart
              size={22}
              className={
                post.likedByMe
                  ? 'fill-[#5B21B6] text-[#5B21B6] dark:fill-[#A78BFA] dark:text-[#A78BFA]'
                  : 'text-zinc-800 dark:text-zinc-200'
              }
            />
            <span className="text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {post.likesCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((prev) => !prev)}
            aria-label="Toggle comments"
            aria-expanded={commentsOpen}
            className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center gap-1.5 rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30] transition-colors cursor-pointer"
          >
            <MessageCircle size={22} />
            <span className="text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {post.commentsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            aria-label="Share post"
            className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#211C30] transition-colors cursor-pointer"
          >
            <Share2 size={21} />
          </button>
        </div>
      </div>

      {/* Caption for photo/video posts */}
      {post.type !== 'text' && post.caption && !editing && (
        <div className="px-4 pb-2.5 text-sm text-zinc-900 dark:text-zinc-100 leading-relaxed">
          <button
            type="button"
            onClick={() => onOpenProfile(post.author.id)}
            className="font-semibold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline mr-1.5 cursor-pointer"
          >
            @{post.author.nickname}
          </button>
          <span className="whitespace-pre-wrap break-words">{post.caption}</span>
        </div>
      )}

      {/* Quick preview / trigger for comments */}
      {!commentsOpen && post.commentsCount > 0 && (
        <button
          type="button"
          onClick={() => setCommentsOpen(true)}
          className="px-4 pb-3 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#4C1D95] dark:hover:text-white cursor-pointer block"
        >
          View {post.commentsCount === 1 ? '1 comment' : `all ${post.commentsCount} comments`}
        </button>
      )}

      {/* Expandable Comments Section */}
      {commentsOpen && (
        <div className="border-t border-zinc-100 dark:border-[#221F2D] px-4 py-3 bg-zinc-50/70 dark:bg-[#110F18] space-y-3">
          {post.comments.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No comments yet. Start the conversation.
            </p>
          ) : (
            <ul className="space-y-3">
              {post.comments.map((comment) => {
                const cPhotos = comment.mediaUrls ?? [];
                return (
                  <li key={comment.id} className="flex items-start gap-2.5">
                    <Avatar
                      src={comment.author.profilePhoto}
                      alt={comment.author.fullName}
                      size="xs"
                      onClick={() => onOpenProfile(comment.author.id)}
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-xs text-zinc-900 dark:text-zinc-100 leading-snug break-words">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(comment.author.id)}
                          className="font-semibold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline mr-1.5 cursor-pointer"
                        >
                          @{comment.author.nickname}
                        </button>
                        {comment.content}
                      </p>

                      {cPhotos.length > 0 && (
                        <div className="max-w-xs rounded-xl overflow-hidden border border-zinc-200 dark:border-[#262332]">
                          <SwipeablePhotoGallery
                            images={cPhotos}
                            altPrefix={`Comment photo by @${comment.author.nickname}`}
                            compact
                            onOpenFullscreen={(idx) => {
                              setViewerImages(cPhotos);
                              setViewerIndex(idx);
                            }}
                          />
                        </div>
                      )}

                      <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                        {formatRelativeTime(comment.createdAt)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {commentError && (
            <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
              {commentError}
            </p>
          )}

          {/* Comment Photos Selected Preview */}
          {commentPhotoPreviews.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
                <span>
                  Photos ({commentPhotos.length}/{MAX_COMMENT_PHOTOS})
                </span>
                <button
                  type="button"
                  onClick={clearCommentPhotos}
                  className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                >
                  Remove all
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {commentPhotoPreviews.map((url, idx) => (
                  <div key={url} className="relative w-14 h-14 shrink-0">
                    <img
                      src={url}
                      alt={`Comment attachment ${idx + 1}`}
                      className="w-14 h-14 rounded-lg object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                    />
                    <button
                      type="button"
                      onClick={() => removeCommentPhoto(idx)}
                      aria-label={`Remove comment photo ${idx + 1}`}
                      className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center shadow-xs cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <input
            ref={commentPhotoInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label="Attach photos to comment"
            onChange={handleSelectCommentPhotos}
            className="hidden"
          />

          <form onSubmit={handleAddComment} className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => commentPhotoInputRef.current?.click()}
              disabled={commenting || commentPhotos.length >= MAX_COMMENT_PHOTOS}
              aria-label="Add photos to comment"
              title="Add 1 to 5 photos"
              className="min-w-[40px] min-h-[44px] rounded-xl text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#1E1633] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ImageIcon size={18} />
            </button>
            <input
              type="text"
              maxLength={500}
              placeholder="Write a comment..."
              value={commentText}
              onChange={(e) => {
                setCommentText(e.target.value);
                setCommentError('');
              }}
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-white dark:bg-[#181522] px-3 py-2 text-base text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
            />
            <button
              type="submit"
              disabled={commenting || (!commentText.trim() && commentPhotos.length === 0)}
              aria-label="Send comment"
              className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-45 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send size={17} />
            </button>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Delete Post?
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              This post will be permanently deleted.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleteBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                {deleteBusy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </article>
  );
}
