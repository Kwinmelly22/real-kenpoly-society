import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Heart,
  Image as ImageIcon,
  Mic,
  Send,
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
import { formatDuration } from '../utils/time';
import { formatVideoDuration, inspectVideoFile } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { VoiceNotePlayer } from './ChatMedia';
import {
  CommentActionRow,
  CommentInlineEditor,
  buildThreadedComments,
} from './CommentControls';
import { FullscreenMediaModal, PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

const MAX_COMMENT_PHOTOS = 5;

interface TikTokCommentsSheetProps {
  post: Post | null;
  token: string;
  currentUserId?: string;
  onClose: () => void;
  onCommentAdded: (postId: string, comment: PostComment, commentsCount: number) => void;
  onCommentMutated?: (postId: string, comments: PostComment[], commentsCount: number) => void;
  onOpenProfile: (userId: string) => void;
  getStatusRing?: (userId: string) => 'none' | 'unviewed' | 'viewed';
  onOpenStatus?: (userId: string) => void;
}

export function TikTokCommentsSheet({
  post,
  token,
  currentUserId,
  onClose,
  onCommentAdded,
  onCommentMutated,
  onOpenProfile,
  getStatusRing,
  onOpenStatus,
}: TikTokCommentsSheetProps) {
  const [commentText, setCommentText] = useState('');
  const [commentPhotos, setCommentPhotos] = useState<File[]>([]);
  const [commentPhotoPreviews, setCommentPhotoPreviews] = useState<string[]>([]);
  const [commentVideo, setCommentVideo] = useState<File | null>(null);
  const [commentVideoPreview, setCommentVideoPreview] = useState<string | null>(null);
  const [commentVideoDuration, setCommentVideoDuration] = useState<number | null>(null);
  const [replyingTo, setReplyingTo] = useState<PostComment | null>(null);
  const [localComments, setLocalComments] = useState<PostComment[]>(post?.comments ?? []);
  const [localCommentsCount, setLocalCommentsCount] = useState<number>(post?.commentsCount ?? 0);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likingCommentIds, setLikingCommentIds] = useState<Record<string, boolean>>({});
  const [commentHeartPopId, setCommentHeartPopId] = useState<string | null>(null);
  const [commenting, setCommenting] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [micRetry, setMicRetry] = useState<{ label: string; guidance: string } | null>(null);

  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const cancelRecordRef = useRef(false);

  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const lastTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });
  const urlsRef = useRef<string[]>([]);
  const busyRef = useRef(false);

  useEffect(() => {
    const urls = [...commentPhotoPreviews];
    if (commentVideoPreview) urls.push(commentVideoPreview);
    urlsRef.current = urls;
  }, [commentPhotoPreviews, commentVideoPreview]);

  useEffect(() => {
    return () => {
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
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
    if (!post) return;
    setLocalComments(post.comments);
    setLocalCommentsCount(post.commentsCount);
  }, [post?.id, post?.comments, post?.commentsCount]);

  useEffect(() => {
    if (!post) return;
    setCommentText('');
    setReplyingTo(null);
    setEditingCommentId(null);
    setCommentError('');
    setMicRetry(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [post?.id, onClose]);

  if (!post) return null;

  function clearAttachments() {
    commentPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
    if (commentVideoPreview) URL.revokeObjectURL(commentVideoPreview);
    setCommentPhotos([]);
    setCommentPhotoPreviews([]);
    setCommentVideo(null);
    setCommentVideoPreview(null);
    setCommentVideoDuration(null);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  function handleSelectPhotos(e: ChangeEvent<HTMLInputElement>) {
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
    const urls = picked.map((f) => URL.createObjectURL(f));
    setCommentPhotos((prev) => [...prev, ...picked]);
    setCommentPhotoPreviews((prev) => [...prev, ...urls]);
  }

  async function handleSelectVideo(e: ChangeEvent<HTMLInputElement>) {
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

  function removePhoto(index: number) {
    const removed = commentPhotoPreviews[index];
    if (removed) URL.revokeObjectURL(removed);
    setCommentPhotos((prev) => prev.filter((_, i) => i !== index));
    setCommentPhotoPreviews((prev) => prev.filter((_, i) => i !== index));
    setCommentError('');
  }

  async function submitVoiceComment(blob: Blob, durationSecs: number, ext: string) {
    if (!post || busyRef.current) return;
    busyRef.current = true;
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
      clearAttachments();
      onCommentAdded(post.id, data.comment as PostComment, data.commentsCount as number);
    } catch {
      setCommentError('Network error. Could not send voice note.');
    } finally {
      busyRef.current = false;
      setCommenting(false);
    }
  }

  async function startVoiceRecording() {
    setCommentError('');
    setMicRetry(null);
    if (typeof MediaRecorder === 'undefined') {
      setCommentError('Voice recording is not supported in this browser.');
      return;
    }

    const perm = await requestMicrophonePermission();
    if (!perm.ok) {
      setCommentError(perm.message);
      setMicRetry({ label: perm.retryLabel, guidance: perm.guidance });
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
      setMicRetry({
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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!post) return;
    const trimmed = commentText.trim();
    if ((!trimmed && commentPhotos.length === 0 && !commentVideo) || commenting || busyRef.current) {
      return;
    }

    busyRef.current = true;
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
          compressed.forEach((f) => formData.append('media', f));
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
      setReplyingTo(null);
      clearAttachments();
      const added = data.comment as PostComment;
      const nextCount = typeof data.commentsCount === 'number' ? data.commentsCount : localCommentsCount + 1;
      setLocalComments((prev) => [...prev, added]);
      setLocalCommentsCount(nextCount);
      onCommentAdded(post.id, added, nextCount);
    } catch {
      setCommentError('Network error. Please try again.');
    } finally {
      busyRef.current = false;
      setCommenting(false);
    }
  }

  function startReplyToComment(comment: PostComment) {
    setEditingCommentId(null);
    setReplyingTo(comment);
    const mention = comment.author.nickname ? `@${comment.author.nickname} ` : '';
    setCommentText((prev) => (mention && !prev.startsWith(mention) ? mention : prev || mention));
    window.setTimeout(() => {
      commentInputRef.current?.focus();
    }, 30);
  }

  function syncCommentsChange(nextComments: PostComment[], nextCount: number) {
    if (!post) return;
    setLocalComments(nextComments);
    setLocalCommentsCount(nextCount);
    onCommentMutated?.(post.id, nextComments, nextCount);
  }

  async function handleToggleCommentLike(comment: PostComment, forceLikeOnly = false) {
    if (!post || likingCommentIds[comment.id]) return;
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
    if (lastTapRef.current.id === comment.id && now - lastTapRef.current.time < 280) {
      lastTapRef.current = { id: '', time: 0 };
      void handleToggleCommentLike(comment, true);
      return;
    }
    lastTapRef.current = { id: comment.id, time: now };
  }

  async function handleSaveCommentEdit(commentId: string, nextContent: string) {
    if (!post || savingCommentId) return;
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
      const updated = localComments.map((c) =>
        c.id === commentId ? { ...c, content: nextContent, editedAt: nextEditedAt } : c,
      );
      syncCommentsChange(updated, localCommentsCount);
      setEditingCommentId(null);
    } catch {
      setCommentError('Network error. Could not update comment.');
    } finally {
      setSavingCommentId(null);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!post || deletingCommentId) return;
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
    } catch {
      setCommentError('Network error. Could not delete comment.');
    } finally {
      setDeletingCommentId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Comments"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] max-h-[78dvh] h-[68dvh] bg-white dark:bg-[#14121B] text-zinc-900 dark:text-white rounded-t-3xl flex flex-col overflow-hidden shadow-2xl border-t border-zinc-200/80 dark:border-[#2C2342]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle & header */}
        <div className="shrink-0 pt-2.5 pb-2 px-4 border-b border-zinc-200/80 dark:border-[#262332]">
          <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-600 mx-auto mb-2.5" />
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tabular-nums">
              {localCommentsCount === 0
                ? 'Comments'
                : `${localCommentsCount} ${localCommentsCount === 1 ? 'Comment' : 'Comments'}`}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close comments"
              className="w-9 h-9 rounded-full hover:bg-zinc-100 dark:hover:bg-[#231B36] flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {/* Comments list */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {localComments.length === 0 ? (
            <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-6">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                No comments yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                Be the first Kenpoly student to drop a comment.
              </p>
            </div>
          ) : (
            <ul className="space-y-4">
              {buildThreadedComments(localComments, (c) => c.replyTo?.id).map(({ comment, depth }) => {
                const cMedia = comment.mediaUrls ?? [];
                const isVoice = comment.mediaType === 'voice';
                const isVideo = comment.mediaType === 'video';
                const ring = getStatusRing ? getStatusRing(comment.author.id) : 'none';
                const isMyComment = Boolean(currentUserId && comment.userId === currentUserId);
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
                      size="sm"
                      statusRing={ring}
                      onClick={() => {
                        if (ring !== 'none' && onOpenStatus) {
                          onOpenStatus(comment.author.id);
                        } else {
                          onClose();
                          onOpenProfile(comment.author.id);
                        }
                      }}
                    />
                    <div
                      className="relative min-w-0 flex-1 space-y-1"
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

                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenProfile(comment.author.id);
                          }}
                          className="text-xs font-bold text-zinc-900 dark:text-white hover:underline cursor-pointer"
                        >
                          {comment.author.fullName}
                        </button>
                        <span className="text-[11px] font-medium text-[#7C3AED] dark:text-[#A855F7]">
                          @{comment.author.nickname}
                        </span>
                      </div>

                      {comment.replyTo && depth === 0 && (
                        <div className="pl-2.5 border-l-2 border-[#7C3AED] text-[11px] text-zinc-600 dark:text-zinc-300 bg-[#F5F3FF] dark:bg-[#1C162B] rounded-r-lg py-1 pr-2">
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
                        comment.content && (
                          <p className="text-sm text-zinc-800 dark:text-zinc-100 leading-snug break-words select-text">
                            {comment.content}
                          </p>
                        )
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
        </div>

        {/* Bottom Composer */}
        <div className="shrink-0 border-t border-zinc-200/80 dark:border-[#262332] bg-white dark:bg-[#14121B] px-3 pt-2 pb-safe">
          {commentError && (
            <div className="mb-2 space-y-1">
              <p role="alert" className="text-xs font-semibold text-[#7C3AED] dark:text-[#A855F7]">
                {commentError}
              </p>
              {micRetry && (
                <button
                  type="button"
                  onClick={() => void startVoiceRecording()}
                  className="min-h-[32px] px-3 rounded-lg bg-[#7C3AED] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Mic size={13} />
                  <span>{micRetry.label}</span>
                </button>
              )}
            </div>
          )}

          {replyingTo && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#1C162B] px-3 py-1.5 text-xs">
              <div className="min-w-0">
                <span className="font-bold text-[#7C3AED] dark:text-[#A855F7]">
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
                className="w-7 h-7 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {commentPhotoPreviews.length > 0 && (
            <div className="mb-2 flex items-center gap-2 overflow-x-auto pb-1">
              {commentPhotoPreviews.map((url, idx) => (
                <div key={url} className="relative w-12 h-12 shrink-0">
                  <img
                    src={url}
                    alt={`Attachment ${idx + 1}`}
                    className="w-12 h-12 rounded-lg object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                  />
                  <button
                    type="button"
                    onClick={() => removePhoto(idx)}
                    aria-label="Remove photo"
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black text-white flex items-center justify-center cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {commentVideoPreview && (
            <div className="mb-2 relative max-w-[180px] rounded-xl overflow-hidden bg-black border border-[#DDD6FE] dark:border-[#34294D]">
              <PostVideoPlayer src={commentVideoPreview} compact />
              <button
                type="button"
                onClick={clearAttachments}
                aria-label="Remove video"
                className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/90 text-black flex items-center justify-center cursor-pointer z-10"
              >
                <X size={12} />
              </button>
              {commentVideoDuration !== null && (
                <p className="px-2 py-0.5 text-[10px] font-semibold text-white bg-black/70 tabular-nums">
                  {formatVideoDuration(commentVideoDuration)}
                </p>
              )}
            </div>
          )}

          <input
            ref={photoInputRef}
            type="file"
            multiple
            accept="image/*,.heic,.heif"
            onChange={handleSelectPhotos}
            className="hidden"
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            onChange={handleSelectVideo}
            className="hidden"
          />

          <div className="pb-2.5">
            {recordingVoice ? (
              <div className="p-2 rounded-xl bg-[#F5F3FF] dark:bg-[#191426] border border-[#DDD6FE] dark:border-[#34294D] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={cancelVoiceRecording}
                  className="min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#231B36] text-xs font-semibold text-zinc-800 dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#A855F7] animate-pulse" />
                  <span>Recording {formatDuration(recordingSeconds)}</span>
                </div>
                <button
                  type="button"
                  onClick={stopAndSendVoiceRecording}
                  disabled={commenting}
                  className="min-h-[38px] px-3.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Send size={13} />
                  <span>Send</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
                {!commentVideo && (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={commenting || commentPhotos.length >= MAX_COMMENT_PHOTOS}
                    aria-label="Add photos"
                    className="w-9 h-10 rounded-xl text-[#7C3AED] dark:text-[#A855F7] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ImageIcon size={18} />
                  </button>
                )}
                {commentPhotos.length === 0 && (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={commenting}
                    aria-label="Add video"
                    className="w-9 h-10 rounded-xl text-[#7C3AED] dark:text-[#A855F7] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Video size={18} />
                  </button>
                )}
                <input
                  ref={commentInputRef}
                  type="text"
                  maxLength={500}
                  value={commentText}
                  onChange={(e) => {
                    setCommentText(e.target.value);
                    setCommentError('');
                  }}
                  placeholder={
                    replyingTo
                      ? `Reply to @${replyingTo.author.nickname}...`
                      : 'Add a comment...'
                  }
                  className="flex-1 min-w-0 min-h-[42px] rounded-full border border-zinc-200 dark:border-[#2E2A3B] bg-[#F4F4F6] dark:bg-[#1C1926] px-4 text-base text-zinc-900 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                />
                {!commentText.trim() && commentPhotos.length === 0 && !commentVideo ? (
                  <button
                    type="button"
                    onClick={() => void startVoiceRecording()}
                    disabled={commenting}
                    aria-label="Record voice note"
                    className="w-10 h-10 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Mic size={18} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={commenting}
                    aria-label="Post comment"
                    className="w-10 h-10 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Send size={17} />
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </div>

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </div>
  );
}
