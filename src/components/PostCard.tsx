import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BadgeCheck,
  Bookmark,
  Copy,
  Edit3,
  Flag,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  Mic,
  MoreVertical,
  Pin,
  Repeat2,
  Send,
  Share2,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { Post, PostComment } from '../types';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import {
  getPreferredAudioRecordingMime,
  requestMicrophonePermission,
} from '../utils/mediaPermissions';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatDuration, formatRelativeTime } from '../utils/time';
import { formatVideoDuration, inspectVideoFile } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { VoiceNotePlayer } from './ChatMedia';
import {
  CommentActionRow,
  CommentInlineEditor,
  buildThreadedComments,
} from './CommentControls';
import { FullscreenMediaModal, PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';
import {
  MentionSuggestions,
  MentionText,
  applyMentionSelection,
  findActiveMention,
  type ActiveMentionMatch,
} from './MentionText';
import { PostShareSheet } from './PostShareSheet';

const MAX_COMMENT_PHOTOS = 5;

interface PostCardProps {
  post: Post;
  token: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  onLikeUpdated: (postId: string, liked: boolean, likesCount: number) => void;
  onCommentAdded: (postId: string, comment: PostComment, commentsCount: number) => void;
  onCommentMutated?: (postId: string, comments: PostComment[], commentsCount: number) => void;
  onShareUpdated?: (postId: string, sharesCount: number) => void;
  onRepostUpdated?: (
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) => void;
  onBookmarkUpdated?: (postId: string, bookmarked: boolean, bookmarksCount: number) => void;
  onPostUpdated: (updatedPost: Post) => void;
  onPostDeleted: (postId: string) => void;
  onPostPinned?: (postId: string, isPinned: boolean) => void;
  allowPin?: boolean;
  onRequestEdit?: (post: Post) => void;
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
  onCommentMutated,
  onShareUpdated,
  onRepostUpdated,
  onBookmarkUpdated,
  onPostUpdated,
  onPostDeleted,
  onPostPinned,
  allowPin = false,
  onRequestEdit,
  onShareToast,
  onOpenProfile,
}: PostCardProps) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentPhotos, setCommentPhotos] = useState<File[]>([]);
  const [commentPhotoPreviews, setCommentPhotoPreviews] = useState<string[]>([]);
  const [commentVideo, setCommentVideo] = useState<File | null>(null);
  const [commentVideoPreview, setCommentVideoPreview] = useState<string | null>(null);
  const [commentVideoDuration, setCommentVideoDuration] = useState<number | null>(null);
  const [replyingTo, setReplyingTo] = useState<PostComment | null>(null);
  const [localComments, setLocalComments] = useState<PostComment[]>(post.comments);
  const [localCommentsCount, setLocalCommentsCount] = useState<number>(post.commentsCount);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likingCommentIds, setLikingCommentIds] = useState<Record<string, boolean>>({});
  const [commentHeartPopId, setCommentHeartPopId] = useState<string | null>(null);
  const [liking, setLiking] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [commentMicRetry, setCommentMicRetry] = useState<{
    label: string;
    guidance: string;
  } | null>(null);

  // Voice note recording inside comments
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const cancelRecordRef = useRef(false);

  // Fullscreen photo viewer
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Three-dots menu, fallback inline edit, pin, report, and delete state
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingInline, setEditingInline] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [activeMention, setActiveMention] = useState<ActiveMentionMatch | null>(null);
  const [heartBursts, setHeartBursts] = useState<Array<{ id: number; x: number; y: number }>>([]);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const commentPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const commentVideoInputRef = useRef<HTMLInputElement | null>(null);
  const commentUrlsRef = useRef<string[]>([]);
  const likeBusyRef = useRef(false);
  const commentBusyRef = useRef(false);
  const lastTapRef = useRef<number>(0);
  const burstIdRef = useRef<number>(0);
  const mediaContainerRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const inlineCommentInputRef = useRef<HTMLInputElement | null>(null);
  const commentLastTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });

  const isPostOwner = post.userId === currentUserId;
  const canEditOrDelete = isPostOwner;

  useEffect(() => {
    setEditCaption(post.caption);
  }, [post.caption]);

  useEffect(() => {
    setLocalComments(post.comments);
    setLocalCommentsCount(post.commentsCount);
  }, [post.comments, post.commentsCount]);

  useEffect(() => {
    const urls = [...commentPhotoPreviews];
    if (commentVideoPreview) urls.push(commentVideoPreview);
    commentUrlsRef.current = urls;
  }, [commentPhotoPreviews, commentVideoPreview]);

  useEffect(() => {
    return () => {
      commentUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelRecordRef.current = true;
        recorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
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

    if (commentVideo) {
      setCommentError('Cannot attach photo and video together.');
      return;
    }

    if (commentPhotos.length + picked.length > MAX_COMMENT_PHOTOS) {
      setCommentError('You can only attach up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!isAcceptableImageFile(file)) {
        setCommentError('Please select valid JPG, PNG, WebP, GIF, or HEIC images.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setCommentError('Each photo must be under 15MB.');
        return;
      }
    }

    const addedUrls = picked.map((f) => URL.createObjectURL(f));
    setCommentPhotos((prev) => [...prev, ...picked]);
    setCommentPhotoPreviews((prev) => [...prev, ...addedUrls]);
  }

  async function handleSelectCommentVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setCommentError('');

    if (commentPhotos.length > 0) {
      setCommentError('Cannot attach photo and video together.');
      return;
    }

    const check = await inspectVideoFile(picked[0]);
    if (check.ok === false) {
      setCommentError(check.error);
      return;
    }

    if (commentVideoPreview) URL.revokeObjectURL(commentVideoPreview);
    setCommentVideo(picked[0]);
    setCommentVideoPreview(check.objectUrl);
    setCommentVideoDuration(check.durationSeconds);
  }

  function removeCommentPhoto(index: number) {
    const removed = commentPhotoPreviews[index];
    if (removed) URL.revokeObjectURL(removed);
    setCommentPhotos((prev) => prev.filter((_, i) => i !== index));
    setCommentPhotoPreviews((prev) => prev.filter((_, i) => i !== index));
    setCommentError('');
  }

  function clearCommentAttachments() {
    commentPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
    if (commentVideoPreview) URL.revokeObjectURL(commentVideoPreview);
    setCommentPhotos([]);
    setCommentPhotoPreviews([]);
    setCommentVideo(null);
    setCommentVideoPreview(null);
    setCommentVideoDuration(null);
    if (commentPhotoInputRef.current) commentPhotoInputRef.current.value = '';
    if (commentVideoInputRef.current) commentVideoInputRef.current.value = '';
  }

  async function submitVoiceComment(blob: Blob, durationSecs: number, ext: string) {
    if (commentBusyRef.current) return;
    commentBusyRef.current = true;
    setCommenting(true);
    setCommentError('');
    try {
      const formData = new FormData();
      formData.append('content', commentText.trim());
      formData.append('mediaType', 'voice');
      formData.append('durationSeconds', String(durationSecs));
      if (replyingTo) {
        formData.append('replyToCommentId', replyingTo.id);
      }
      formData.append('media', blob, `comment-voice${ext}`);

      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/comments`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        setCommentError(typeof data.error === 'string' ? data.error : 'Could not post voice note.');
        return;
      }
      setCommentText('');
      setReplyingTo(null);
      clearCommentAttachments();
      onCommentAdded(post.id, data.comment as PostComment, data.commentsCount as number);
    } catch {
      setCommentError('Network error. Could not send voice note.');
    } finally {
      commentBusyRef.current = false;
      setCommenting(false);
    }
  }

  async function startVoiceRecording() {
    setCommentError('');
    setCommentMicRetry(null);
    if (typeof MediaRecorder === 'undefined') {
      setCommentError('Voice recording is not supported in this browser.');
      return;
    }

    const perm = await requestMicrophonePermission();
    if (!perm.ok) {
      setCommentError(perm.message);
      setCommentMicRetry({ label: perm.retryLabel, guidance: perm.guidance });
      return;
    }

    const stream = perm.stream;
    streamRef.current = stream;

    try {
      const chosenMime = getPreferredAudioRecordingMime();
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecordRef.current = false;
      recordStartRef.current = Date.now();
      setRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecordingVoice(false);

        if (cancelRecordRef.current) {
          audioChunksRef.current = [];
          return;
        }

        const elapsed = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const mime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mime });
        audioChunksRef.current = [];

        if (blob.size === 0) {
          setCommentError('Voice note was empty. Try again.');
          return;
        }

        const ext = mime.includes('ogg') ? '.ogg' : mime.includes('mp4') ? '.m4a' : '.webm';
        await submitVoiceComment(blob, elapsed, ext);
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setRecordingVoice(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.round((Date.now() - recordStartRef.current) / 1000));
      }, 500);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCommentError('Could not start microphone recording. Tap Allow Microphone to try again.');
      setCommentMicRetry({
        label: 'Allow Microphone',
        guidance: 'Allow microphone in browser settings and tap Allow Microphone.',
      });
    }
  }

  function stopAndSendVoiceRecording() {
    if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
    cancelRecordRef.current = false;
    recorderRef.current.stop();
  }

  function cancelVoiceRecording() {
    if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
    cancelRecordRef.current = true;
    recorderRef.current.stop();
  }

  async function handleToggleLike() {
    if (likeBusyRef.current) return;
    likeBusyRef.current = true;
    const prevLiked = post.likedByMe;
    const prevCount = post.likesCount;
    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

    // Instant optimistic UI update
    onLikeUpdated(post.id, nextLiked, nextCount);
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
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        onLikeUpdated(post.id, data.liked, data.likesCount);
      } else {
        onLikeUpdated(post.id, prevLiked, prevCount);
        onShareToast('Could not update like. Tap to retry.');
      }
    } catch {
      onLikeUpdated(post.id, prevLiked, prevCount);
      onShareToast('Could not update like. Check network.');
    } finally {
      likeBusyRef.current = false;
      setLiking(false);
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (
      (!trimmed && commentPhotos.length === 0 && !commentVideo) ||
      commenting ||
      commentBusyRef.current
    ) {
      return;
    }

    commentBusyRef.current = true;
    setCommenting(true);
    setCommentError('');
    try {
      let res: Response;
      if (commentPhotos.length > 0 || commentVideo) {
        const formData = new FormData();
        formData.append('content', trimmed);
        if (replyingTo) {
          formData.append('replyToCommentId', replyingTo.id);
        }
        if (commentVideo) {
          formData.append('mediaType', 'video');
          if (commentVideoDuration !== null) {
            formData.append('durationSeconds', String(commentVideoDuration));
          }
          formData.append('media', commentVideo);
        } else {
          formData.append('mediaType', 'photo');
          const compressed = await compressImageFiles(commentPhotos, { maxDimension: 1080 });
          compressed.forEach((file) => formData.append('media', file));
        }
        res = await fetchWithTimeout(
          `/api/posts/${encodeURIComponent(post.id)}/comments`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          },
          DEFAULT_FETCH_TIMEOUT_MS,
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
            body: JSON.stringify({
              content: trimmed,
              replyToCommentId: replyingTo?.id,
            }),
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        setCommentError(typeof data.error === 'string' ? data.error : 'Could not post comment.');
        return;
      }
      setCommentText('');
      setActiveMention(null);
      setReplyingTo(null);
      clearCommentAttachments();
      const added = data.comment as PostComment;
      const nextCount = typeof data.commentsCount === 'number' ? data.commentsCount : localCommentsCount + 1;
      setLocalComments((prev) => [...prev, added]);
      setLocalCommentsCount(nextCount);
      onCommentAdded(post.id, added, nextCount);
    } catch {
      setCommentError('Network error. Please try again.');
    } finally {
      commentBusyRef.current = false;
      setCommenting(false);
    }
  }

  function startReplyToComment(comment: PostComment) {
    setEditingCommentId(null);
    setReplyingTo(comment);
    const mention = comment.author.nickname ? `@${comment.author.nickname} ` : '';
    setCommentText((prev) => {
      if (mention && !prev.startsWith(mention)) {
        return mention;
      }
      return prev || mention;
    });
    setActiveMention(null);
    window.setTimeout(() => {
      commentInputRef.current?.focus();
    }, 30);
  }

  function updateMentionFromInput(value: string, cursorPos: number | null) {
    setCommentText(value);
    setCommentError('');
    setActiveMention(findActiveMention(value, cursorPos));
  }

  function handleSelectMention(nickname: string, focusInline: boolean) {
    if (!activeMention) return;
    const nextText = applyMentionSelection(commentText, activeMention, nickname);
    setCommentText(nextText);
    setActiveMention(null);
    window.setTimeout(() => {
      const target = focusInline ? inlineCommentInputRef.current : commentInputRef.current;
      target?.focus();
    }, 10);
  }

  const knownCommentUsers = new Map<string, string>();
  if (post.author.nickname) {
    knownCommentUsers.set(post.author.nickname.trim().toLowerCase(), post.author.id);
  }
  for (const c of localComments) {
    if (c.author.nickname) {
      knownCommentUsers.set(c.author.nickname.trim().toLowerCase(), c.author.id);
    }
  }

  function syncCommentsChange(nextComments: PostComment[], nextCount: number) {
    setLocalComments(nextComments);
    setLocalCommentsCount(nextCount);
    onCommentMutated?.(post.id, nextComments, nextCount);
  }

  async function handleToggleCommentLike(comment: PostComment, forceLikeOnly = false) {
    if (likingCommentIds[comment.id]) return;
    const prevLiked = Boolean(comment.likedByMe);
    const prevCount = comment.likesCount ?? 0;
    if (forceLikeOnly && prevLiked) {
      setCommentHeartPopId(comment.id);
      window.setTimeout(() => setCommentHeartPopId((cur) => (cur === comment.id ? null : cur)), 500);
      return;
    }

    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    if (forceLikeOnly) {
      setCommentHeartPopId(comment.id);
      window.setTimeout(() => setCommentHeartPopId((cur) => (cur === comment.id ? null : cur)), 500);
    }

    const optimistic = localComments.map((c) =>
      c.id === comment.id ? { ...c, likedByMe: nextLiked, likesCount: nextCount } : c,
    );
    syncCommentsChange(optimistic, localCommentsCount);
    setLikingCommentIds((prev) => ({ ...prev, [comment.id]: true }));

    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/comments/${encodeURIComponent(comment.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        const reconciled = optimistic.map((c) =>
          c.id === comment.id
            ? { ...c, likedByMe: data.liked as boolean, likesCount: data.likesCount as number }
            : c,
        );
        syncCommentsChange(reconciled, localCommentsCount);
      } else {
        const reverted = localComments.map((c) =>
          c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
        );
        syncCommentsChange(reverted, localCommentsCount);
      }
    } catch {
      const reverted = localComments.map((c) =>
        c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
      );
      syncCommentsChange(reverted, localCommentsCount);
    } finally {
      setLikingCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  }

  function handleCommentTouchEnd(comment: PostComment) {
    const now = Date.now();
    if (
      commentLastTapRef.current.id === comment.id &&
      now - commentLastTapRef.current.time < 280
    ) {
      commentLastTapRef.current = { id: '', time: 0 };
      void handleToggleCommentLike(comment, true);
      return;
    }
    commentLastTapRef.current = { id: comment.id, time: now };
  }

  async function handleSaveCommentEdit(commentId: string, nextContent: string) {
    if (savingCommentId) return;
    setSavingCommentId(commentId);
    setCommentError('');
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content: nextContent }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommentError(typeof data.error === 'string' ? data.error : 'Could not update comment.');
        return;
      }
      const nextEditedAt = typeof data.editedAt === 'number' ? data.editedAt : Date.now();
      const updatedList = localComments.map((c) =>
        c.id === commentId ? { ...c, content: nextContent, editedAt: nextEditedAt } : c,
      );
      syncCommentsChange(updatedList, localCommentsCount);
      setEditingCommentId(null);
      onShareToast('Comment updated.');
    } catch {
      setCommentError('Network error. Could not update comment.');
    } finally {
      setSavingCommentId(null);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (deletingCommentId) return;
    setDeletingCommentId(commentId);
    setCommentError('');
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommentError(typeof data.error === 'string' ? data.error : 'Could not delete comment.');
        return;
      }
      const nextList = localComments.filter((c) => c.id !== commentId);
      const nextCount =
        typeof data.commentsCount === 'number' ? data.commentsCount : Math.max(0, localCommentsCount - 1);
      syncCommentsChange(nextList, nextCount);
      if (replyingTo?.id === commentId) setReplyingTo(null);
      if (editingCommentId === commentId) setEditingCommentId(null);
      onShareToast('Comment deleted.');
    } catch {
      setCommentError('Network error. Could not delete comment.');
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function handleSaveInlineEdit(e: FormEvent) {
    e.preventDefault();
    if (!canEditOrDelete || editBusy) return;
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
      setEditingInline(false);
      onPostUpdated(
        (data.post as Post) ?? {
          ...post,
          caption: typeof data.caption === 'string' ? data.caption : trimmed,
          editedAt: Date.now(),
        },
      );
      onShareToast('Post updated.');
    } catch {
      setEditError('Network error. Please try again.');
    } finally {
      setEditBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!canEditOrDelete || deleteBusy) return;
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

  async function handleTogglePin() {
    if (!isPostOwner || pinBusy) return;
    setMenuOpen(false);
    setPinBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}/pin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.isPinned === 'boolean') {
        onPostPinned?.(post.id, data.isPinned);
        onShareToast(data.isPinned ? 'Post pinned to top.' : 'Post unpinned.');
      } else {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not pin post.');
      }
    } catch {
      onShareToast('Network error. Could not update pin.');
    } finally {
      setPinBusy(false);
    }
  }

  async function handleReportPost() {
    if (reportBusy) return;
    setMenuOpen(false);
    setReportBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(post.id)}/report`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        onShareToast(typeof data.message === 'string' ? data.message : 'Post reported.');
      } else {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not report post.');
      }
    } catch {
      onShareToast('Could not report post.');
    } finally {
      setReportBusy(false);
    }
  }

  async function handleCopyLink() {
    setMenuOpen(false);
    const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        onShareToast('Post link copied.');
        return;
      }
    } catch {
      // Fallback below
    }
    onShareToast(link);
  }

  function triggerHeartBurst(clientX: number, clientY: number) {
    const rect = mediaContainerRef.current?.getBoundingClientRect();
    const x = rect ? Math.max(20, Math.min(rect.width - 20, clientX - rect.left)) : 160;
    const y = rect ? Math.max(20, Math.min(rect.height - 20, clientY - rect.top)) : 160;
    const id = ++burstIdRef.current;
    setHeartBursts((prev) => [...prev.slice(-4), { id, x, y }]);
    window.setTimeout(() => {
      setHeartBursts((prev) => prev.filter((item) => item.id !== id));
    }, 880);
  }

  function handleDoubleTapLike(clientX: number, clientY: number) {
    triggerHeartBurst(clientX, clientY);
    if (!post.likedByMe) {
      void handleToggleLike();
    }
  }

  function handleMediaPointerTap(clientX: number, clientY: number) {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      handleDoubleTapLike(clientX, clientY);
      return;
    }
    lastTapRef.current = now;
  }

  async function handleToggleBookmark() {
    if (bookmarkBusy) return;
    const prevSaved = Boolean(post.bookmarkedByMe);
    const prevCount = post.bookmarksCount ?? 0;
    const nextSaved = !prevSaved;
    const nextCount = nextSaved ? prevCount + 1 : Math.max(0, prevCount - 1);
    onBookmarkUpdated?.(post.id, nextSaved, nextCount);
    setBookmarkBusy(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/bookmark`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.bookmarked === 'boolean') {
        onBookmarkUpdated?.(
          post.id,
          data.bookmarked,
          typeof data.bookmarksCount === 'number' ? data.bookmarksCount : nextCount,
        );
        onShareToast(data.bookmarked ? 'Saved to bookmarks.' : 'Removed from bookmarks.');
      } else {
        onBookmarkUpdated?.(post.id, prevSaved, prevCount);
      }
    } catch {
      onBookmarkUpdated?.(post.id, prevSaved, prevCount);
    } finally {
      setBookmarkBusy(false);
    }
  }

  function handleShare() {
    setShareSheetOpen(true);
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
    <article className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-visible">
      {post.isPinned && (
        <div className="px-4 pt-2.5 pb-0 flex items-center gap-1.5 text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
          <Pin size={12} />
          <span>Pinned Post</span>
        </div>
      )}

      {post.repostedBy && (
        <button
          type="button"
          onClick={() => onOpenProfile(post.repostedBy!.id)}
          className="w-full px-4 pt-2.5 pb-0 flex items-center gap-1.5 text-[11px] font-bold text-[#7C3AED] dark:text-[#C4B5FD] hover:underline text-left cursor-pointer"
        >
          <Repeat2 size={13} strokeWidth={2.4} className="shrink-0" />
          <span className="truncate">
            Reposted by {post.repostedBy.id === currentUserId ? 'you' : post.repostedBy.fullName}
          </span>
        </button>
      )}

      {/* Post Header */}
      <div className="flex items-center justify-between gap-3 px-3.5 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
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
              {post.author.artistVerified && (
                <BadgeCheck
                  size={15}
                  aria-label="Verified Artist"
                  className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0"
                />
              )}
              {post.author.artistSkill && (
                <button
                  type="button"
                  onClick={() => onOpenProfile(post.author.id)}
                  className="px-1.5 py-0.5 rounded bg-[#F5F3FF] dark:bg-[#231B36] text-[10px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 cursor-pointer"
                >
                  {post.author.artistSkill}
                </button>
              )}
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
              {post.editedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[11px] font-medium text-[#6D28D9] dark:text-[#C4B5FD] shrink-0">
                    Edited
                  </span>
                </>
              )}
              {post.isSponsored && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="px-2 py-0.5 rounded-full bg-[#7C3AED] text-white text-[10px] font-bold tracking-wide shrink-0">
                    Sponsored
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Three-Dots Menu on EVERY post */}
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Post options"
            aria-expanded={menuOpen}
            className="w-10 h-10 flex items-center justify-center rounded-full text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-[#231B36] transition-colors cursor-pointer"
          >
            <MoreVertical size={18} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-10 z-30 w-44 bg-white dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] rounded-xl shadow-lg py-1 overflow-hidden"
            >
              {canEditOrDelete && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      if (onRequestEdit) {
                        onRequestEdit(post);
                      } else {
                        setEditCaption(post.caption);
                        setEditError('');
                        setEditingInline(true);
                      }
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                  >
                    <Edit3 size={14} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                    <span>Edit Post</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmDeleteOpen(true);
                    }}
                    className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/20 cursor-pointer"
                  >
                    <Trash2 size={14} />
                    <span>Delete Post</span>
                  </button>
                </>
              )}

              {isPostOwner && allowPin && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleTogglePin}
                  disabled={pinBusy}
                  className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                >
                  <Pin size={14} />
                  <span>{post.isPinned ? 'Unpin Post' : 'Pin Post'}</span>
                </button>
              )}

              {!isPostOwner && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleReportPost}
                  disabled={reportBusy}
                  className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
                >
                  <Flag size={14} className="text-amber-600" />
                  <span>Report</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={handleCopyLink}
                className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] cursor-pointer"
              >
                <Copy size={14} className="text-zinc-500 dark:text-zinc-400" />
                <span>Copy Link</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Fallback Inline Caption Editor (when onRequestEdit is not provided) */}
      {editingInline && canEditOrDelete && (
        <form
          onSubmit={handleSaveInlineEdit}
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
                setEditingInline(false);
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
              {editBusy ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {/* Post Media / Text Body (Instagram 4:5 Ratio + Double-Tap Purple Heart) */}
      {(photoUrls.length > 0 || (post.type === 'video' && post.mediaUrl)) && (
        <div
          ref={mediaContainerRef}
          onDoubleClick={(e) => handleDoubleTapLike(e.clientX, e.clientY)}
          onTouchEnd={(e) => {
            const touch = e.changedTouches?.[0];
            if (touch) handleMediaPointerTap(touch.clientX, touch.clientY);
          }}
          className="relative border-y border-zinc-100 dark:border-[#221F2D] bg-black overflow-hidden"
        >
          {photoUrls.length > 0 ? (
            <SwipeablePhotoGallery
              images={photoUrls}
              altPrefix={post.caption || `Post by ${post.author.fullName}`}
              aspectClass="aspect-[4/5] max-h-[580px]"
              onOpenFullscreen={(idx) => {
                setViewerImages(photoUrls);
                setViewerIndex(idx);
              }}
            />
          ) : (
            post.type === 'video' &&
            post.mediaUrl && (
              <PostVideoPlayer
                src={post.mediaUrl}
                aspectClass="aspect-[4/5] w-full max-h-[580px]"
              />
            )
          )}

          {/* Animated Double-Tap Purple Heart Burst */}
          {heartBursts.map((burst) => (
            <span
              key={burst.id}
              aria-hidden="true"
              style={{ left: burst.x, top: burst.y }}
              className="fyp-heart-burst pointer-events-none absolute z-30"
            >
              <Heart
                size={96}
                className="fill-[#A855F7] text-[#A855F7] drop-shadow-[0_6px_24px_rgba(168,85,247,0.65)]"
              />
            </span>
          ))}
        </div>
      )}

      {post.type === 'text' && !editingInline && (
        <div
          ref={mediaContainerRef}
          onDoubleClick={(e) => handleDoubleTapLike(e.clientX, e.clientY)}
          className="relative px-5 py-7 bg-gradient-to-br from-[#FAF8FF] via-white to-[#F3EFFA] dark:from-[#1B152A] dark:via-[#14121B] dark:to-[#1F1733] border-y border-zinc-100 dark:border-[#221F2D]"
        >
          <p className="text-[16px] leading-relaxed text-zinc-900 dark:text-[#F4F4F7] whitespace-pre-wrap break-words">
            {post.caption}
          </p>
          {heartBursts.map((burst) => (
            <span
              key={burst.id}
              aria-hidden="true"
              style={{ left: burst.x, top: burst.y }}
              className="fyp-heart-burst pointer-events-none absolute z-30"
            >
              <Heart
                size={84}
                className="fill-[#A855F7] text-[#A855F7] drop-shadow-[0_6px_20px_rgba(168,85,247,0.55)]"
              />
            </span>
          ))}
        </div>
      )}

      {/* Instagram Horizontal Action Bar: Like, Comment, Share ... Bookmark on right */}
      <div className="px-2.5 pt-1.5 pb-0.5 flex items-center justify-between">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleToggleLike}
            disabled={liking}
            aria-label={post.likedByMe ? 'Unlike post' : 'Like post'}
            aria-pressed={post.likedByMe}
            className="min-w-[42px] min-h-[42px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-transform active:scale-90 cursor-pointer"
          >
            <Heart
              size={24}
              strokeWidth={post.likedByMe ? 0 : 2}
              className={
                post.likedByMe
                  ? 'fill-[#A855F7] text-[#A855F7]'
                  : 'text-zinc-800 dark:text-zinc-200'
              }
            />
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((prev) => !prev)}
            aria-label="Open comments"
            aria-expanded={commentsOpen}
            className="min-w-[42px] min-h-[42px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-colors cursor-pointer"
          >
            <MessageCircle size={23} strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={handleShare}
            aria-label="Share post"
            className="min-w-[42px] min-h-[42px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-colors cursor-pointer"
          >
            <Share2 size={22} strokeWidth={2} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleToggleBookmark()}
          disabled={bookmarkBusy}
          aria-label={post.bookmarkedByMe ? 'Remove bookmark' : 'Save post'}
          aria-pressed={Boolean(post.bookmarkedByMe)}
          className="ml-auto min-w-[42px] min-h-[42px] px-2 flex items-center justify-center rounded-xl text-zinc-800 dark:text-zinc-200 hover:bg-[#F5F3FF] dark:hover:bg-[#211C30] transition-transform active:scale-90 cursor-pointer"
        >
          <Bookmark
            size={23}
            strokeWidth={post.bookmarkedByMe ? 0 : 2}
            className={
              post.bookmarkedByMe
                ? 'fill-[#A855F7] text-[#A855F7]'
                : 'text-zinc-800 dark:text-zinc-200'
            }
          />
        </button>
      </div>

      {/* Likes, Reposts & Shares Count */}
      <div className="px-4 pb-1 flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-sm font-bold text-zinc-900 dark:text-white tabular-nums">
        <span>
          {post.likesCount.toLocaleString()} {post.likesCount === 1 ? 'like' : 'likes'}
        </span>
        {(post.repostsCount ?? 0) > 0 && (
          <span
            className={`text-xs font-semibold inline-flex items-center gap-1 ${
              post.repostedByMe
                ? 'text-[#7C3AED] dark:text-[#A855F7]'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            · <Repeat2 size={12} /> {post.repostsCount}{' '}
            {post.repostsCount === 1 ? 'repost' : 'reposts'}
          </span>
        )}
        {(post.sharesCount ?? 0) > 0 && (
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            · {post.sharesCount} {post.sharesCount === 1 ? 'share' : 'shares'}
          </span>
        )}
      </div>

      {/* Caption for photo/video posts: bold username + caption */}
      {post.type !== 'text' && post.caption && !editingInline && (
        <div className="px-4 pb-1.5 text-sm text-zinc-900 dark:text-zinc-100 leading-relaxed">
          <button
            type="button"
            onClick={() => onOpenProfile(post.author.id)}
            className="font-bold text-zinc-900 dark:text-white hover:text-[#7C3AED] hover:underline mr-1.5 cursor-pointer"
          >
            @{post.author.nickname}
          </button>
          <span className="whitespace-pre-wrap break-words">{post.caption}</span>
        </div>
      )}

      {/* View all comments trigger */}
      {!commentsOpen && localCommentsCount > 0 && (
        <button
          type="button"
          onClick={() => setCommentsOpen(true)}
          className="px-4 pb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#7C3AED] dark:hover:text-[#A855F7] cursor-pointer block"
        >
          View {localCommentsCount === 1 ? '1 comment' : `all ${localCommentsCount} comments`}
        </button>
      )}

      {/* Inline always-visible Add comment box when comments drawer is closed */}
      {!commentsOpen && (
        <div className="border-t border-zinc-100 dark:border-[#221F2D]">
          {activeMention && (
            <div className="px-3.5 pt-2">
              <MentionSuggestions
                query={activeMention.query}
                token={token}
                onSelect={(u) => handleSelectMention(u.nickname, true)}
              />
            </div>
          )}
          <form
            onSubmit={(e) => {
              void handleAddComment(e);
              setCommentsOpen(true);
            }}
            className="px-3.5 pb-3 pt-1 flex items-center gap-2"
          >
            <input
              ref={inlineCommentInputRef}
              type="text"
              maxLength={500}
              value={commentText}
              onChange={(e) => updateMentionFromInput(e.target.value, e.target.selectionStart)}
              onClick={(e) =>
                setActiveMention(findActiveMention(commentText, e.currentTarget.selectionStart))
              }
              placeholder="Add a comment..."
              className="flex-1 min-w-0 min-h-[38px] bg-transparent text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={commenting || !commentText.trim()}
              className="text-xs font-bold text-[#7C3AED] dark:text-[#A855F7] hover:text-[#6D28D9] disabled:opacity-40 px-2 py-1 cursor-pointer shrink-0"
            >
              {commenting ? 'Posting...' : 'Post'}
            </button>
          </form>
        </div>
      )}

      {/* Expandable Comments Section */}
      {commentsOpen && (
        <div className="border-t border-zinc-100 dark:border-[#221F2D] px-4 py-3 bg-zinc-50/70 dark:bg-[#110F18] space-y-3">
          {localComments.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No comments yet. Start the conversation.
            </p>
          ) : (
            <ul className="space-y-3">
              {buildThreadedComments(localComments, (c) => c.replyTo?.id).map(({ comment, depth }) => {
                const cMedia = comment.mediaUrls ?? [];
                const isVoice = comment.mediaType === 'voice';
                const isVideo = comment.mediaType === 'video';
                const isMyComment = comment.userId === currentUserId;
                const isEditingThis = editingCommentId === comment.id;
                const showPop = commentHeartPopId === comment.id;
                return (
                  <li
                    key={comment.id}
                    className={`flex items-start gap-2.5 ${
                      depth === 1 ? 'ml-7 pl-2.5 border-l-2 border-[#DDD6FE] dark:border-[#34294D]' : ''
                    }`}
                  >
                    <Avatar
                      src={comment.author.profilePhoto}
                      alt={comment.author.fullName}
                      size="xs"
                      onClick={() => onOpenProfile(comment.author.id)}
                    />
                    <div
                      className="relative min-w-0 flex-1 space-y-1.5"
                      onDoubleClick={() => void handleToggleCommentLike(comment, true)}
                      onTouchEnd={() => handleCommentTouchEnd(comment)}
                    >
                      {showPop && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute right-2 top-0 z-10 animate-bounce"
                        >
                          <Heart size={18} className="fill-[#A855F7] text-[#A855F7]" />
                        </span>
                      )}

                      {comment.replyTo && depth === 0 && (
                        <div className="pl-2.5 border-l-2 border-[#7C3AED] dark:border-[#A855F7] text-[11px] text-zinc-600 dark:text-zinc-300 bg-white/80 dark:bg-[#1C162B] rounded-r-lg py-1 pr-2">
                          <span className="font-bold text-[#7C3AED] dark:text-[#A855F7]">
                            @{comment.replyTo.authorNickname}
                          </span>{' '}
                          <span className="line-clamp-1">{comment.replyTo.content}</span>
                        </div>
                      )}

                      {isEditingThis && isMyComment ? (
                        <CommentInlineEditor
                          initialValue={comment.content}
                          maxLength={500}
                          saving={savingCommentId === comment.id}
                          onSave={(next) => void handleSaveCommentEdit(comment.id, next)}
                          onCancel={() => setEditingCommentId(null)}
                        />
                      ) : (
                        <p className="text-xs text-zinc-900 dark:text-zinc-100 leading-snug break-words select-text">
                          <button
                            type="button"
                            onClick={() => onOpenProfile(comment.author.id)}
                            className="font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:underline mr-1.5 cursor-pointer"
                          >
                            {comment.author.fullName} (@{comment.author.nickname})
                          </button>
                          <MentionText
                            text={comment.content}
                            token={token}
                            knownUsers={knownCommentUsers}
                            onOpenProfile={onOpenProfile}
                            onNotFound={(username) =>
                              onShareToast(`Could not find @${username}.`)
                            }
                          />
                        </p>
                      )}

                      {isVoice && cMedia[0] && (
                        <div className="max-w-xs rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#181326] px-2.5 py-1.5">
                          <VoiceNotePlayer
                            src={cMedia[0]}
                            durationSeconds={comment.durationSeconds ?? undefined}
                            isMine={false}
                          />
                        </div>
                      )}

                      {isVideo && cMedia[0] && (
                        <div className="max-w-xs rounded-xl overflow-hidden border border-zinc-200 dark:border-[#262332] bg-black">
                          <PostVideoPlayer src={cMedia[0]} compact />
                        </div>
                      )}

                      {!isVoice && !isVideo && cMedia.length > 0 && (
                        <div className="max-w-xs rounded-xl overflow-hidden border border-zinc-200 dark:border-[#262332]">
                          <SwipeablePhotoGallery
                            images={cMedia}
                            altPrefix={`Comment photo by @${comment.author.nickname}`}
                            compact
                            onOpenFullscreen={(idx) => {
                              setViewerImages(cMedia);
                              setViewerIndex(idx);
                            }}
                          />
                        </div>
                      )}

                      <CommentActionRow
                        createdAt={comment.createdAt}
                        editedAt={comment.editedAt}
                        likesCount={comment.likesCount ?? 0}
                        likedByMe={Boolean(comment.likedByMe)}
                        isMine={isMyComment}
                        likeBusy={Boolean(likingCommentIds[comment.id])}
                        deleteBusy={deletingCommentId === comment.id}
                        onToggleLike={() => void handleToggleCommentLike(comment)}
                        onReply={() => startReplyToComment(comment)}
                        onEdit={() => {
                          setReplyingTo(null);
                          setEditingCommentId(comment.id);
                        }}
                        onDelete={() => void handleDeleteComment(comment.id)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {commentError && (
            <div className="space-y-1.5">
              <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
                {commentError}
              </p>
              {commentMicRetry && (
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => void startVoiceRecording()}
                    className="min-h-[34px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mic size={13} />
                    <span>{commentMicRetry.label}</span>
                  </button>
                  <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                    {commentMicRetry.guidance}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Replying To Banner */}
          {replyingTo && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#191426] px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
                  Replying to @{replyingTo.author.nickname}
                </span>
                <p className="text-zinc-600 dark:text-zinc-300 truncate">
                  {replyingTo.content || 'Media comment'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                aria-label="Cancel reply"
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X size={14} />
              </button>
            </div>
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
                  onClick={clearCommentAttachments}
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

          {/* Comment Video Selected Preview */}
          {commentVideoPreview && (
            <div className="relative max-w-xs rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D] bg-black">
              <PostVideoPlayer src={commentVideoPreview} compact />
              <button
                type="button"
                onClick={clearCommentAttachments}
                aria-label="Remove video attachment"
                className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-white/90 text-[#111111] flex items-center justify-center cursor-pointer z-10"
              >
                <X size={14} />
              </button>
              {commentVideoDuration !== null && (
                <p className="px-2 py-1 text-[11px] font-semibold text-white bg-black/70 tabular-nums">
                  {formatVideoDuration(commentVideoDuration)}
                </p>
              )}
            </div>
          )}

          <input
            ref={commentPhotoInputRef}
            type="file"
            multiple
            accept="image/*,.heic,.heif"
            aria-label="Attach photos to comment"
            onChange={handleSelectCommentPhotos}
            className="hidden"
          />
          <input
            ref={commentVideoInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            aria-label="Attach video to comment"
            onChange={handleSelectCommentVideo}
            className="hidden"
          />

          {recordingVoice ? (
            <div className="p-2.5 rounded-xl bg-white dark:bg-[#191426] border border-[#DDD6FE] dark:border-[#34294D] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={cancelVoiceRecording}
                className="min-h-[38px] px-3 rounded-lg border border-zinc-200 dark:border-[#34294D] text-xs font-semibold text-red-600 cursor-pointer"
              >
                Cancel
              </button>
              <div className="flex items-center gap-2 text-xs font-bold text-[#111111] dark:text-white tabular-nums">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
                <span>Recording {formatDuration(recordingSeconds)}</span>
              </div>
              <button
                type="button"
                onClick={stopAndSendVoiceRecording}
                disabled={commenting}
                className="min-h-[38px] px-3.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Send size={13} />
                <span>Send</span>
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {activeMention && (
                <MentionSuggestions
                  query={activeMention.query}
                  token={token}
                  onSelect={(u) => handleSelectMention(u.nickname, false)}
                />
              )}
              <form onSubmit={handleAddComment} className="flex items-center gap-1.5 pt-1">
                {!commentVideo && (
                  <button
                    type="button"
                    onClick={() => commentPhotoInputRef.current?.click()}
                    disabled={commenting || commentPhotos.length >= MAX_COMMENT_PHOTOS}
                    aria-label="Add photos to comment"
                    title="Attach photos"
                    className="min-w-[38px] min-h-[44px] rounded-xl text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#1E1633] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ImageIcon size={18} />
                  </button>
                )}
                {commentPhotos.length === 0 && (
                  <button
                    type="button"
                    onClick={() => commentVideoInputRef.current?.click()}
                    disabled={commenting || Boolean(commentVideo)}
                    aria-label="Add video to comment"
                    title="Attach video (1s-30s)"
                    className="min-w-[38px] min-h-[44px] rounded-xl text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#1E1633] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Video size={18} />
                  </button>
                )}
                {commentPhotos.length === 0 && !commentVideo && (
                  <button
                    type="button"
                    onClick={startVoiceRecording}
                    disabled={commenting}
                    aria-label="Record voice comment"
                    title="Record voice note"
                    className="min-w-[38px] min-h-[44px] rounded-xl text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#1E1633] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Mic size={18} />
                  </button>
                )}
                <input
                  ref={commentInputRef}
                  type="text"
                  maxLength={500}
                  placeholder={replyingTo ? `Reply to @${replyingTo.author.nickname}...` : 'Write a comment...'}
                  value={commentText}
                  onChange={(e) => updateMentionFromInput(e.target.value, e.target.selectionStart)}
                  onClick={(e) =>
                    setActiveMention(findActiveMention(commentText, e.currentTarget.selectionStart))
                  }
                  onKeyUp={(e) => {
                    if (e.key === 'Escape') {
                      setActiveMention(null);
                    }
                  }}
                  className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-white dark:bg-[#181522] px-3 py-2 text-base text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                />
                <button
                  type="submit"
                  disabled={
                    commenting ||
                    (!commentText.trim() && commentPhotos.length === 0 && !commentVideo)
                  }
                  aria-label="Send comment"
                  className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-45 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <Send size={17} />
                </button>
              </form>
            </div>
          )}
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
              Are you sure you want to delete this post?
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
                {deleteBusy ? 'Deleting...' : 'Yes'}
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

      <PostShareSheet
        post={shareSheetOpen ? post : null}
        currentUserId={currentUserId}
        token={token}
        onClose={() => setShareSheetOpen(false)}
        onShareCountUpdated={(pid, count) => onShareUpdated?.(pid, count)}
        onRepostUpdated={(pid, reposted, repostsCount, repostedAt) =>
          onRepostUpdated?.(pid, reposted, repostsCount, repostedAt)
        }
        onToast={onShareToast}
      />
    </article>
  );
}
