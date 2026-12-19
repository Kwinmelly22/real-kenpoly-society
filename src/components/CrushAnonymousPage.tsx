import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  EyeOff,
  Flag,
  Heart,
  HeartHandshake,
  ImagePlus,
  MessageCircle,
  Send,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import {
  SUPABASE_CRUSH_ANONYMOUS_GRANT_SQL,
  SUPABASE_CRUSH_ANONYMOUS_SETUP_SQL,
  verifyCrushAndAnonymousSupabase,
  type SupabaseCrushAnonymousStatus,
} from '../lib/supabase';
import type {
  AnonymousPost,
  AnonymousReactionEmoji,
  CrushComment,
  CrushPost,
  User,
} from '../types';
import { formatRelativeTime } from '../utils/time';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';
import {
  CommentActionRow,
  CommentInlineEditor,
  buildThreadedComments,
} from './CommentControls';
import { FullscreenMediaModal, SwipeablePhotoGallery } from './MediaViewer';

interface CrushAnonymousPageProps {
  token: string;
  currentUser: User;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onShareToast?: (msg: string) => void;
}

type ActiveTab = 'crush' | 'anonymous';

const WHATSAPP_EMOJIS: AnonymousReactionEmoji[] = ['❤️', '😂', '😮', '😢', '🔥', '👀'];
const MAX_CRUSH_PHOTOS = 5;

export function CrushAnonymousPage({
  token,
  currentUser,
  onBack,
  onOpenProfile,
  onShareToast,
}: CrushAnonymousPageProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('crush');

  // Crush state (Tab 1)
  const [crushPosts, setCrushPosts] = useState<CrushPost[]>([]);
  const [crushLoading, setCrushLoading] = useState(true);
  const [crushLoadingMore, setCrushLoadingMore] = useState(false);
  const [crushHasMore, setCrushHasMore] = useState(false);
  const [crushOldestCursor, setCrushOldestCursor] = useState<string | null>(null);
  const [crushError, setCrushError] = useState('');
  const [crushContent, setCrushContent] = useState('');
  const [crushPhotos, setCrushPhotos] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [crushPosting, setCrushPosting] = useState(false);
  const [crushPostError, setCrushPostError] = useState('');
  const [openCommentsByPost, setOpenCommentsByPost] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentBusyId, setCommentBusyId] = useState<string | null>(null);
  const [replyTargetByPost, setReplyTargetByPost] = useState<Record<string, CrushComment | null>>({});
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likingCommentIds, setLikingCommentIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    images: string[];
    index: number;
  } | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const commentInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const commentTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });

  // Anonymous state (Tab 2)
  const [anonPosts, setAnonPosts] = useState<AnonymousPost[]>([]);
  const [anonLoading, setAnonLoading] = useState(true);
  const [anonLoadingMore, setAnonLoadingMore] = useState(false);
  const [anonHasMore, setAnonHasMore] = useState(false);
  const [anonOldestCursor, setAnonOldestCursor] = useState<string | null>(null);
  const [anonError, setAnonError] = useState('');
  const [anonContent, setAnonContent] = useState('');
  const [anonPosting, setAnonPosting] = useState(false);
  const [anonPostError, setAnonPostError] = useState('');
  const [activeReactionPostId, setActiveReactionPostId] = useState<string | null>(null);
  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportBusyId, setReportBusyId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  // Real Supabase SELECT connection status (never guessed)
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseCrushAnonymousStatus | null>(null);
  const [showSqlPanel, setShowSqlPanel] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const checkSupabaseConnection = useCallback(async () => {
    const status = await verifyCrushAndAnonymousSupabase();
    setSupabaseStatus(status);
  }, []);

  const loadCrushPosts = useCallback(async () => {
    setCrushLoading(true);
    setCrushError('');
    try {
      const res = await fetchWithTimeout(
        '/api/crush-posts?limit=10',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCrushError(
          data.error
            ? `${data.error} Tap to retry.`
            : 'Could not load Crush posts. Tap to retry.',
        );
        return;
      }
      setCrushPosts(Array.isArray(data.posts) ? (data.posts as CrushPost[]) : []);
      setCrushHasMore(Boolean(data.hasMore));
      setCrushOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
      if (data.supabaseConnected === false && data.supabaseError) {
        setSupabaseStatus({
          connected: false,
          tableMissing: Boolean(data.supabaseSetupNeeded),
          permissionDenied: Boolean(data.supabasePermissionDenied),
          error: data.supabaseError as string,
        });
      }
    } catch {
      setCrushError(
        navigator.onLine ? 'Could not load Crush posts. Tap to retry.' : 'No internet connection. Tap to retry.',
      );
    } finally {
      setCrushLoading(false);
    }
  }, [token]);

  async function loadMoreCrushPosts() {
    if (crushLoadingMore || !crushHasMore || !crushOldestCursor) return;
    setCrushLoadingMore(true);
    try {
      const res = await fetchWithTimeout(
        `/api/crush-posts?limit=10&before=${encodeURIComponent(crushOldestCursor)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const incoming = Array.isArray(data.posts) ? (data.posts as CrushPost[]) : [];
      setCrushPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const unique = incoming.filter((p) => !seen.has(p.id));
        return [...prev, ...unique];
      });
      setCrushHasMore(Boolean(data.hasMore));
      setCrushOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
    } catch {
      // Ignore transient pagination errors
    } finally {
      setCrushLoadingMore(false);
    }
  }

  const loadAnonymousPosts = useCallback(async () => {
    setAnonLoading(true);
    setAnonError('');
    try {
      const res = await fetchWithTimeout(
        '/api/anonymous-posts?limit=10',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAnonError(
          data.error
            ? `${data.error} Tap to retry.`
            : 'Could not load Anonymous posts. Tap to retry.',
        );
        return;
      }
      setAnonPosts(Array.isArray(data.posts) ? (data.posts as AnonymousPost[]) : []);
      setAnonHasMore(Boolean(data.hasMore));
      setAnonOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
      if (data.supabaseConnected === false && data.supabaseError) {
        setSupabaseStatus({
          connected: false,
          tableMissing: Boolean(data.supabaseSetupNeeded),
          permissionDenied: Boolean(data.supabasePermissionDenied),
          error: data.supabaseError as string,
        });
      }
    } catch {
      setAnonError(
        navigator.onLine ? 'Could not load Anonymous posts. Tap to retry.' : 'No internet connection. Tap to retry.',
      );
    } finally {
      setAnonLoading(false);
    }
  }, [token]);

  async function loadMoreAnonymousPosts() {
    if (anonLoadingMore || !anonHasMore || !anonOldestCursor) return;
    setAnonLoadingMore(true);
    try {
      const res = await fetchWithTimeout(
        `/api/anonymous-posts?limit=10&before=${encodeURIComponent(anonOldestCursor)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const incoming = Array.isArray(data.posts) ? (data.posts as AnonymousPost[]) : [];
      setAnonPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const unique = incoming.filter((p) => !seen.has(p.id));
        return [...prev, ...unique];
      });
      setAnonHasMore(Boolean(data.hasMore));
      setAnonOldestCursor(data.oldestCursor != null ? String(data.oldestCursor) : null);
    } catch {
      // Ignore transient pagination errors
    } finally {
      setAnonLoadingMore(false);
    }
  }

  useEffect(() => {
    checkSupabaseConnection();
    loadCrushPosts();
    loadAnonymousPosts();
  }, [checkSupabaseConnection, loadCrushPosts, loadAnonymousPosts]);

  // Cleanup preview object URLs
  useEffect(() => {
    return () => {
      for (const item of crushPhotos) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, [crushPhotos]);

  // Dismiss WhatsApp-style reaction bar on outside click or Escape
  useEffect(() => {
    if (!activeReactionPostId) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setActiveReactionPostId(null);
    }
    function handleClickOutside() {
      setActiveReactionPostId(null);
    }
    window.addEventListener('keydown', handleKey);
    window.addEventListener('click', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('click', handleClickOutside);
    };
  }, [activeReactionPostId]);

  const activeSqlSnippet = supabaseStatus?.permissionDenied
    ? SUPABASE_CRUSH_ANONYMOUS_GRANT_SQL
    : SUPABASE_CRUSH_ANONYMOUS_SETUP_SQL;

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(activeSqlSnippet);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  function handleSelectCrushPhotos(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setCrushPostError('');

    const hasVideo = files.some((f) => f.type.startsWith('video/'));
    if (hasVideo) {
      setCrushPostError('Videos are not allowed in Crush. Post text and pictures only.');
      return;
    }

    const imageFiles = files.filter((f) => isAcceptableImageFile(f));
    if (imageFiles.length !== files.length) {
      setCrushPostError('Only pictures are allowed in Crush.');
      return;
    }

    if (crushPhotos.length + imageFiles.length > MAX_CRUSH_PHOTOS) {
      setCrushPostError(`You can only pick up to ${MAX_CRUSH_PHOTOS} photos.`);
      return;
    }

    const next = imageFiles.map((file) => ({
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setCrushPhotos((prev) => [...prev, ...next]);
  }

  function handleRemoveCrushPhoto(index: number) {
    setCrushPhotos((prev) => {
      const removed = prev[index];
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
    setCrushPostError('');
  }

  async function handleCreateCrushPost(e: FormEvent) {
    e.preventDefault();
    if (crushPosting) return;

    const trimmed = crushContent.trim();
    if (!trimmed && crushPhotos.length === 0) {
      setCrushPostError('Write something or add at least 1 picture to post.');
      return;
    }

    setCrushPosting(true);
    setCrushPostError('');
    try {
      const compressed = await compressImageFiles(
        crushPhotos.map((p) => p.file),
        { maxDimension: 1080 },
      );
      const fd = new FormData();
      fd.append('content', trimmed);
      for (const file of compressed) {
        fd.append('media', file);
      }

      const res = await fetchWithTimeout(
        '/api/crush-posts',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.post) {
        setCrushPostError(data.error || 'Could not publish Crush post.');
        return;
      }

      if (data.supabaseSaved) {
        setSupabaseStatus({
          connected: true,
          tableMissing: false,
          permissionDenied: false,
          error: null,
        });
      } else if (data.supabaseError) {
        setSupabaseStatus({
          connected: false,
          tableMissing: Boolean(data.supabaseSetupNeeded),
          permissionDenied: Boolean(data.supabasePermissionDenied),
          error: data.supabaseError as string,
        });
      }

      for (const item of crushPhotos) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setCrushPhotos([]);
      setCrushContent('');
      setCrushPosts((prev) => [data.post as CrushPost, ...prev]);
    } catch {
      setCrushPostError('Could not connect to publish Crush post.');
    } finally {
      setCrushPosting(false);
    }
  }

  async function handleToggleCrushLike(postId: string) {
    const target = crushPosts.find((p) => p.id === postId);
    if (!target) return;
    const prevLiked = target.likedByMe;
    const prevCount = target.likesCount;
    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

    setCrushPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, likedByMe: nextLiked, likesCount: nextCount } : p,
      ),
    );

    try {
      const res = await fetchWithTimeout(`/api/crush-posts/${encodeURIComponent(postId)}/like`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCrushPosts((prev) =>
          prev.map((p) =>
            p.id === postId ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
          ),
        );
        return;
      }
      setCrushPosts((prev) =>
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
      setCrushPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
        ),
      );
    }
  }

  async function handleAddCrushComment(e: FormEvent, postId: string) {
    e.preventDefault();
    const draft = (commentDrafts[postId] || '').trim();
    if (!draft || commentBusyId === postId) return;

    const replyTarget = replyTargetByPost[postId] || null;
    setCommentBusyId(postId);
    try {
      const res = await fetchWithTimeout(`/api/crush-posts/${encodeURIComponent(postId)}/comments`, {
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

      const added = data.comment as CrushComment;
      setCrushPosts((prev) =>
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

  function startReplyToCrushComment(postId: string, comment: CrushComment) {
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

  async function handleToggleCrushCommentLike(
    postId: string,
    comment: CrushComment,
    forceLikeOnly = false,
  ) {
    if (likingCommentIds[comment.id]) return;
    const prevLiked = Boolean(comment.likedByMe);
    const prevCount = comment.likesCount ?? 0;
    if (forceLikeOnly && prevLiked) return;

    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    setCrushPosts((prev) =>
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
        `/api/crush-posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(comment.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        setCrushPosts((prev) =>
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
        setCrushPosts((prev) =>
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
      setCrushPosts((prev) =>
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

  function handleCrushCommentTouchEnd(postId: string, comment: CrushComment) {
    const now = Date.now();
    if (commentTapRef.current.id === comment.id && now - commentTapRef.current.time < 280) {
      commentTapRef.current = { id: '', time: 0 };
      void handleToggleCrushCommentLike(postId, comment, true);
      return;
    }
    commentTapRef.current = { id: comment.id, time: now };
  }

  async function handleSaveCrushCommentEdit(postId: string, commentId: string, nextContent: string) {
    if (savingCommentId) return;
    setSavingCommentId(commentId);
    try {
      const res = await fetchWithTimeout(
        `/api/crush-posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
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
      setCrushPosts((prev) =>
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

  async function handleDeleteCrushComment(postId: string, commentId: string) {
    if (deletingCommentId) return;
    setDeletingCommentId(commentId);
    try {
      const res = await fetchWithTimeout(
        `/api/crush-posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      setCrushPosts((prev) =>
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

  async function handleDeleteCrushPost(postId: string) {
    try {
      const res = await fetchWithTimeout(`/api/crush-posts/${encodeURIComponent(postId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      setCrushPosts((prev) => prev.filter((p) => p.id !== postId));
      setConfirmDeleteId(null);
    } catch {
      // Ignore transient errors
    }
  }

  async function handleCreateAnonymousPost(e: FormEvent) {
    e.preventDefault();
    if (anonPosting) return;
    const trimmed = anonContent.trim();
    if (!trimmed) return;

    setAnonPosting(true);
    setAnonPostError('');
    try {
      const res = await fetchWithTimeout('/api/anonymous-posts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.post) {
        setAnonPostError(data.error || 'Could not submit anonymous post.');
        return;
      }
      if (data.supabaseSaved) {
        setSupabaseStatus({
          connected: true,
          tableMissing: false,
          permissionDenied: false,
          error: null,
        });
      } else if (data.supabaseError) {
        setSupabaseStatus({
          connected: false,
          tableMissing: Boolean(data.supabaseSetupNeeded),
          permissionDenied: Boolean(data.supabasePermissionDenied),
          error: data.supabaseError as string,
        });
      }
      setAnonPosts((prev) => [data.post as AnonymousPost, ...prev]);
      setAnonContent('');
    } catch {
      setAnonPostError('Could not connect to submit anonymous post.');
    } finally {
      setAnonPosting(false);
    }
  }

  async function handleAnonymousReact(postId: string, emoji: AnonymousReactionEmoji) {
    setActiveReactionPostId(null);
    const target = anonPosts.find((p) => p.id === postId);
    if (!target) return;

    const snapshot = {
      reactions: target.reactions,
      reactionCounts: target.reactionCounts,
      totalReactions: target.totalReactions,
      myReaction: target.myReaction,
    };

    const nextCounts: Partial<Record<AnonymousReactionEmoji, number>> = {
      ...(target.reactionCounts || {}),
    };
    if (!target.reactionCounts) {
      for (const em of target.reactions) {
        nextCounts[em] = 1;
      }
    }

    const oldMine = target.myReaction;
    let nextMine: AnonymousReactionEmoji | null = emoji;
    if (oldMine === emoji) {
      // Toggle off
      nextMine = null;
      const cur = nextCounts[emoji] ?? 1;
      if (cur <= 1) delete nextCounts[emoji];
      else nextCounts[emoji] = cur - 1;
    } else {
      if (oldMine) {
        const curOld = nextCounts[oldMine] ?? 1;
        if (curOld <= 1) delete nextCounts[oldMine];
        else nextCounts[oldMine] = curOld - 1;
      }
      nextCounts[emoji] = (nextCounts[emoji] ?? 0) + 1;
    }

    const nextReactions = (Object.keys(nextCounts) as AnonymousReactionEmoji[]).filter(
      (k) => (nextCounts[k] ?? 0) > 0,
    );
    const nextTotal = Object.values(nextCounts).reduce((acc, n) => acc + (n || 0), 0);

    setAnonPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              reactions: nextReactions,
              reactionCounts: nextCounts,
              totalReactions: nextTotal,
              myReaction: nextMine,
            }
          : p,
      ),
    );

    try {
      const res = await fetchWithTimeout(`/api/anonymous-posts/${encodeURIComponent(postId)}/react`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ emoji }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAnonPosts((prev) =>
          prev.map((p) => (p.id === postId ? { ...p, ...snapshot } : p)),
        );
        return;
      }
      setAnonPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                reactions: Array.isArray(data.reactions)
                  ? (data.reactions as AnonymousReactionEmoji[])
                  : p.reactions,
                reactionCounts:
                  data.reactionCounts && typeof data.reactionCounts === 'object'
                    ? (data.reactionCounts as Partial<Record<AnonymousReactionEmoji, number>>)
                    : p.reactionCounts,
                totalReactions:
                  typeof data.totalReactions === 'number' ? data.totalReactions : p.totalReactions,
                myReaction: (data.myReaction as AnonymousReactionEmoji | null) ?? null,
              }
            : p,
        ),
      );
    } catch {
      setAnonPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, ...snapshot } : p)),
      );
    }
  }

  async function handleAnonymousReport(postId: string) {
    if (reportBusyId === postId) return;
    setReportBusyId(postId);
    try {
      const res = await fetchWithTimeout(`/api/anonymous-posts/${encodeURIComponent(postId)}/report`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'Inappropriate content' }),
      });
      if (!res.ok) return;
      setAnonPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, reportedByMe: true } : p)),
      );
      setReportingPostId(null);
      onShareToast?.('Anonymous post reported.');
    } finally {
      setReportBusyId(null);
    }
  }

  function startLongPress(postId: string) {
    longPressTriggeredRef.current = false;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setActiveReactionPostId(postId);
    }, 400);
  }

  function cancelLongPress() {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  return (
    <div className="space-y-3 px-3 sm:px-0 pt-2 pb-4">
      {/* Header + 2 Top Tabs (Tab 1: Crush default, Tab 2: Anonymous) */}
      <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Explore"
            className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
            <HeartHandshake size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
              Crush + Anonymous
            </h1>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
              Campus crushes &amp; 100% anonymous confessions
            </p>
          </div>
        </div>

        {/* Two Top Tabs */}
        <div
          role="tablist"
          aria-label="Crush and Anonymous tabs"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'crush'}
            onClick={() => setActiveTab('crush')}
            className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'crush'
                ? 'bg-[#6D28D9] text-white shadow-xs'
                : 'text-[#4B4458] dark:text-[#B8AECB] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            Crush
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'anonymous'}
            onClick={() => setActiveTab('anonymous')}
            className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'anonymous'
                ? 'bg-[#6D28D9] text-white shadow-xs'
                : 'text-[#4B4458] dark:text-[#B8AECB] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            Anonymous
          </button>
        </div>

        {/* Owner-only Supabase Fix Helper (shown ONLY when real SELECT failed) */}
        {currentUser.isOwner &&
          supabaseStatus &&
          !supabaseStatus.connected &&
          (supabaseStatus.tableMissing || supabaseStatus.permissionDenied) && (
            <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                  {supabaseStatus.permissionDenied
                    ? 'Supabase tables exist, but permission needs GRANT ALL to anon.'
                    : 'Supabase tables not found (PGRST205/42P01).'}
                </p>
                <button
                  type="button"
                  onClick={() => setShowSqlPanel((v) => !v)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-[#6D28D9] text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  {showSqlPanel ? 'Hide SQL' : 'Fix SQL'}
                </button>
              </div>
              {showSqlPanel && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                      Run in Supabase SQL Editor:
                    </span>
                    <button
                      type="button"
                      onClick={handleCopySql}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#6D28D9] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedSql ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedSql ? 'Copied' : 'Copy SQL'}</span>
                    </button>
                  </div>
                  <pre className="text-[10px] leading-snug text-[#4B4458] dark:text-[#D0C7E2] overflow-x-auto whitespace-pre-wrap">
                    {activeSqlSnippet}
                  </pre>
                </div>
              )}
            </div>
          )}
      </section>

      {/* ================================================================= */}
      {/* TAB 1: CRUSH (Name, photo, department, level VISIBLE; Text + Pictures ONLY; Like + Comment) */}
      {/* ================================================================= */}
      {activeTab === 'crush' && (
        <div role="tabpanel" aria-label="Crush" className="space-y-3">
          {/* Crush Composer (Text + Pictures ONLY, NO video) */}
          <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4">
            <form onSubmit={handleCreateCrushPost} className="space-y-3">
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
                  value={crushContent}
                  onChange={(e) => {
                    setCrushContent(e.target.value);
                    setCrushPostError('');
                  }}
                  placeholder="Share your crush or admiration (text and pictures only, no video)..."
                  className="flex-1 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              {/* Selected Pictures Preview */}
              {crushPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {crushPhotos.map((item, idx) => (
                    <div
                      key={item.previewUrl}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529]"
                    >
                      <img
                        src={item.previewUrl}
                        alt={`Selected picture ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveCrushPhoto(idx)}
                        aria-label={`Remove picture ${idx + 1}`}
                        className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {crushPostError && (
                <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                  {crushPostError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*,.heic,.heif"
                    multiple
                    onChange={handleSelectCrushPhotos}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus size={16} />
                    <span>
                      Pictures{crushPhotos.length > 0 ? ` (${crushPhotos.length}/${MAX_CRUSH_PHOTOS})` : ''}
                    </span>
                  </button>
                  <span className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] tabular-nums">
                    {crushContent.length}/2000
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={(!crushContent.trim() && crushPhotos.length === 0) || crushPosting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send size={15} />
                  <span>{crushPosting ? 'Posting...' : 'Post Crush'}</span>
                </button>
              </div>
            </form>
          </section>

          {crushError && (
            <div
              role="alert"
              className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center justify-between gap-3"
            >
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{crushError}</p>
              <button
                type="button"
                onClick={loadCrushPosts}
                className="min-h-[38px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {crushLoading ? (
            <div className="space-y-3" aria-label="Loading Crush posts">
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
                    <div className="h-3.5 w-2/3 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  </div>
                </div>
              ))}
            </div>
          ) : !crushError && crushPosts.length === 0 ? (
            <div className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] px-6 py-12 text-center space-y-2">
              <HeartHandshake size={34} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
              <p className="font-display text-sm font-bold text-[#111111] dark:text-white">
                No crush posts yet. Be the first to post.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {crushPosts.map((post) => {
                const isOwnerOfPost = post.userId === currentUser.id;
                const commentsOpen = Boolean(openCommentsByPost[post.id]);

                return (
                  <article
                    key={post.id}
                    className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3"
                  >
                    {/* Author Header: Name, Photo, Department, Level VISIBLE */}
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
                                onClick={() => handleDeleteCrushPost(post.id)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(post.id)}
                              aria-label="Delete your crush post"
                              className="min-w-[44px] min-h-[44px] -mt-1 -mr-1 flex items-center justify-center rounded-xl text-[#5B4B75] dark:text-[#B8AECB] hover:text-red-600 hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
                            >
                              <Trash2 size={17} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {post.content && (
                      <p className="text-sm text-[#111111] dark:text-white leading-relaxed whitespace-pre-wrap break-words">
                        {post.content}
                      </p>
                    )}

                    {/* Pictures ONLY */}
                    {post.mediaUrls.length > 0 && (
                      <SwipeablePhotoGallery
                        images={post.mediaUrls}
                        altPrefix={`Crush photo by ${post.author.fullName}`}
                        roundedClass="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342]"
                        onOpenFullscreen={(index) =>
                          setLightboxState({ images: post.mediaUrls, index })
                        }
                      />
                    )}

                    {/* Like & Comment with counts */}
                    <div className="flex items-center gap-2 pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342]">
                      <button
                        type="button"
                        onClick={() => handleToggleCrushLike(post.id)}
                        aria-label={post.likedByMe ? 'Unlike crush post' : 'Like crush post'}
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

                    {/* Comments Drawer */}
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
                                    onDoubleClick={() => void handleToggleCrushCommentLike(post.id, c, true)}
                                    onTouchEnd={() => handleCrushCommentTouchEnd(post.id, c)}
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
                                        onSave={(next) => void handleSaveCrushCommentEdit(post.id, c.id, next)}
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
                                      onToggleLike={() => void handleToggleCrushCommentLike(post.id, c)}
                                      onReply={() => startReplyToCrushComment(post.id, c)}
                                      onEdit={() => setEditingCommentId(c.id)}
                                      onDelete={() => void handleDeleteCrushComment(post.id, c.id)}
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
                          onSubmit={(e) => handleAddCrushComment(e, post.id)}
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
                            disabled={
                              !(commentDrafts[post.id] || '').trim() || commentBusyId === post.id
                            }
                            aria-label="Send comment"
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

              {crushHasMore && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreCrushPosts}
                    disabled={crushLoadingMore}
                    className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-50 cursor-pointer"
                  >
                    {crushLoadingMore ? 'Loading...' : 'Load older posts'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: ANONYMOUS (Always Anonymous; Text ONLY; NO Like/Comment/Counts; WhatsApp-style Emoji React + Report ONLY) */}
      {/* ================================================================= */}
      {activeTab === 'anonymous' && (
        <div role="tabpanel" aria-label="Anonymous" className="space-y-3">
          {/* Anonymous Text-Only Composer */}
          <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4">
            <form onSubmit={handleCreateAnonymousPost} className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                <EyeOff size={15} />
                <span>Always Anonymous — name, photo &amp; department are hidden</span>
              </div>

              <textarea
                rows={3}
                maxLength={2000}
                value={anonContent}
                onChange={(e) => {
                  setAnonContent(e.target.value);
                  setAnonPostError('');
                }}
                placeholder="Write an anonymous confession or thought (text only)..."
                className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />

              {anonPostError && (
                <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                  {anonPostError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] tabular-nums">
                  {anonContent.length}/2000
                </span>
                <button
                  type="submit"
                  disabled={!anonContent.trim() || anonPosting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send size={15} />
                  <span>{anonPosting ? 'Posting...' : 'Post Anonymously'}</span>
                </button>
              </div>
            </form>
          </section>

          {anonError && (
            <div
              role="alert"
              className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center justify-between gap-3"
            >
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{anonError}</p>
              <button
                type="button"
                onClick={loadAnonymousPosts}
                className="min-h-[38px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {anonLoading ? (
            <div className="space-y-3" aria-label="Loading Anonymous posts">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3 animate-pulse"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
                    <div className="h-3.5 w-28 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-3.5 w-full rounded bg-zinc-200 dark:bg-[#241D35]" />
                    <div className="h-3.5 w-4/5 rounded bg-zinc-200 dark:bg-[#241D35]" />
                  </div>
                </div>
              ))}
            </div>
          ) : !anonError && anonPosts.length === 0 ? (
            <div className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] px-6 py-12 text-center space-y-2">
              <EyeOff size={34} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
              <p className="font-display text-sm font-bold text-[#111111] dark:text-white">
                No anonymous posts yet. Share the first anonymous thought.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {anonPosts.map((post) => {
                const pickerOpen = activeReactionPostId === post.id;
                const confirmReporting = reportingPostId === post.id;

                return (
                  <article
                    key={post.id}
                    onPointerDown={() => startLongPress(post.id)}
                    onPointerUp={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      setActiveReactionPostId((curr) => (curr === post.id ? null : post.id));
                    }}
                    className="relative bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3 select-none cursor-pointer transition-colors hover:border-[#DDD6FE] dark:hover:border-[#3A2E58]"
                  >
                    {/* Floating WhatsApp-Style Reaction Picker */}
                    {pickerOpen && (
                      <div
                        role="toolbar"
                        aria-label="Choose anonymous reaction"
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#3F3160] shadow-lg w-fit mx-auto"
                      >
                        {WHATSAPP_EMOJIS.map((emoji) => {
                          const isSelected = post.myReaction === emoji;
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => handleAnonymousReact(post.id, emoji)}
                              aria-label={`React with ${emoji}`}
                              className={`w-10 h-10 rounded-full text-xl flex items-center justify-center transition-transform active:scale-90 cursor-pointer ${
                                isSelected
                                  ? 'bg-[#EDE9FE] dark:bg-[#6D28D9]/40 ring-2 ring-[#6D28D9]'
                                  : 'hover:bg-[#F5F3FF] dark:hover:bg-[#2E2346]'
                              }`}
                            >
                              {emoji}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Strictly Anonymous Header: NO name, photo, or department */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                          <EyeOff size={15} />
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-[#5B4B75] dark:text-[#9D92B3]">
                          <span className="font-bold text-[#111111] dark:text-white">Anonymous</span>
                          <span aria-hidden="true">·</span>
                          <time>{formatRelativeTime(post.createdAt)}</time>
                        </div>
                      </div>

                      <span className="text-[11px] font-medium text-[#6D28D9] dark:text-[#C4B5FD] inline-flex items-center gap-1">
                        <SmilePlus size={13} />
                        <span>Tap to react</span>
                      </span>
                    </div>

                    {/* Text Only Body */}
                    <p className="text-sm text-[#111111] dark:text-white leading-relaxed whitespace-pre-wrap break-words select-text">
                      {post.content}
                    </p>

                    {/* Footer: ONLY Small Anonymous Emoji Icons (NO numbers!) + Report button ONLY */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between gap-2 pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342]"
                    >
                      <div className="flex items-center flex-wrap gap-1.5 min-h-[36px]">
                        {post.reactions.map((emoji) => {
                          const count =
                            post.reactionCounts?.[emoji] ?? (post.totalReactions ? 1 : 0);
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => handleAnonymousReact(post.id, emoji)}
                              aria-label={`Reaction ${emoji}${count > 0 ? ` (${count})` : ''}`}
                              className={`min-w-[38px] min-h-[34px] px-2.5 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer tabular-nums ${
                                post.myReaction === emoji
                                  ? 'bg-[#EDE9FE] dark:bg-[#6D28D9]/35 ring-1 ring-[#6D28D9] text-[#4C1D95] dark:text-white'
                                  : 'bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342] text-[#111111] dark:text-white'
                              }`}
                            >
                              <span className="text-sm">{emoji}</span>
                              {count > 0 && <span>{count}</span>}
                            </button>
                          );
                        })}
                        {(post.totalReactions ?? 0) > 0 && (
                          <span className="px-2 py-1 rounded-full bg-[#F5F3FF] dark:bg-[#231B36] text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
                            {post.totalReactions} total
                          </span>
                        )}
                      </div>

                      {confirmReporting ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setReportingPostId(null)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-semibold text-[#4B4458] dark:text-[#D0C7E2] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={reportBusyId === post.id}
                            onClick={() => handleAnonymousReport(post.id)}
                            className="min-h-[36px] px-3 rounded-lg bg-[#6D28D9] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            {reportBusyId === post.id ? 'Reporting...' : 'Confirm Report'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={post.reportedByMe}
                          onClick={() => setReportingPostId(post.id)}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                            post.reportedByMe
                              ? 'bg-[#FAF8FF] dark:bg-[#1B1529] text-[#8E7FA8] cursor-default'
                              : 'bg-[#FAF8FF] dark:bg-[#1B1529] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                          }`}
                        >
                          <Flag size={14} />
                          <span>{post.reportedByMe ? 'Reported' : 'Report'}</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}

              {anonHasMore && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreAnonymousPosts}
                    disabled={anonLoadingMore}
                    className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-50 cursor-pointer"
                  >
                    {anonLoadingMore ? 'Loading...' : 'Load older posts'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom Supabase Connection Indicator */}
      {supabaseStatus && (
        <p className="pt-1 pb-2 text-center text-[11px] font-medium text-[#5B4B75] dark:text-[#9D92B3] break-words">
          {supabaseStatus.connected
            ? 'Supabase: Connected'
            : `Supabase: Not Connected - ${supabaseStatus.error || 'Unknown error'}`}
        </p>
      )}

      {/* Fullscreen Photo Viewer for Crush Pictures */}
      <FullscreenMediaModal
        images={lightboxState ? lightboxState.images : null}
        initialIndex={lightboxState?.index ?? 0}
        onClose={() => setLightboxState(null)}
      />
    </div>
  );
}
