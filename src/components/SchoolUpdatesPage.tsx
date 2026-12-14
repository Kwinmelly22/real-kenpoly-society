import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Edit3,
  Image as ImageIcon,
  Lock,
  Megaphone,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import type {
  SchoolUpdatesAdmin,
  SchoolUpdatesChannel,
  SchoolUpdatesPost,
  SchoolUpdatesReactionType,
  UserSummary,
} from '../types';
import { compressImageFile, compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { Avatar } from './Avatar';
import {
  FullscreenMediaModal,
  PostVideoPlayer,
  ProgressiveImage,
  SwipeablePhotoGallery,
} from './MediaViewer';

const MAX_PHOTOS = 5;
const MAX_EXTRA_ADMINS = 6;

const REACTION_OPTIONS: Array<{
  key: SchoolUpdatesReactionType;
  label: string;
  emoji: string;
}> = [
  { key: 'like', label: 'Like', emoji: '👍' },
  { key: 'love', label: 'Love', emoji: '❤️' },
  { key: 'fire', label: 'Fire', emoji: '🔥' },
  { key: 'wow', label: 'Wow', emoji: '😮' },
];

interface SchoolUpdatesPageProps {
  currentUserId: string;
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onShareToast: (message: string) => void;
}

export function SchoolUpdatesPage({
  currentUserId,
  token,
  onBack,
  onOpenProfile,
  onShareToast,
}: SchoolUpdatesPageProps) {
  const [channel, setChannel] = useState<SchoolUpdatesChannel | null>(null);
  const [admins, setAdmins] = useState<SchoolUpdatesAdmin[]>([]);
  const [posts, setPosts] = useState<SchoolUpdatesPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<number | null>(null);
  const [error, setError] = useState('');

  // Follow channel
  const [followBusy, setFollowBusy] = useState(false);

  // App Owner channel description / photo editing
  const [editingDesc, setEditingDesc] = useState(false);
  const editingDescRef = useRef(false);
  const [descDraft, setDescDraft] = useState('');
  const [savingChannelInfo, setSavingChannelInfo] = useState(false);
  const channelPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Admin Composer state (only active when channel.isAdmin === true)
  const [postText, setPostText] = useState('');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [composerError, setComposerError] = useState('');
  const [posting, setPosting] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const cleanupUrlsRef = useRef<string[]>([]);

  // Reactions, 3-dot menu, Edit post & Delete post
  const [reactingId, setReactingId] = useState<string | null>(null);
  const [openMenuPostId, setOpenMenuPostId] = useState<string | null>(null);
  const [confirmDeletePost, setConfirmDeletePost] = useState<SchoolUpdatesPost | null>(null);
  const [deletingPost, setDeletingPost] = useState(false);

  // Edit School Update modal state (Owner & Admins ONLY)
  const [editingPost, setEditingPost] = useState<SchoolUpdatesPost | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editExistingPhotos, setEditExistingPhotos] = useState<string[]>([]);
  const [editExistingVideo, setEditExistingVideo] = useState<string | null>(null);
  const [editNewPhotos, setEditNewPhotos] = useState<File[]>([]);
  const [editNewPhotoPreviews, setEditNewPhotoPreviews] = useState<string[]>([]);
  const [editNewVideo, setEditNewVideo] = useState<File | null>(null);
  const [editNewVideoPreview, setEditNewVideoPreview] = useState<string | null>(null);
  const [editNewVideoDuration, setEditNewVideoDuration] = useState<number | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editProgress, setEditProgress] = useState<number | null>(null);
  const [editError, setEditError] = useState('');
  const editPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const editVideoInputRef = useRef<HTMLInputElement | null>(null);

  // Fullscreen photo viewer
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Manage Admins Modal (App Owner ONLY)
  const [adminsModalOpen, setAdminsModalOpen] = useState(false);
  const [adminSearchQuery, setAdminSearchQuery] = useState('');
  const [adminSearchResults, setAdminSearchResults] = useState<UserSummary[]>([]);
  const [searchingAdmins, setSearchingAdmins] = useState(false);
  const [adminActionBusyId, setAdminActionBusyId] = useState<string | null>(null);
  const [adminModalError, setAdminModalError] = useState('');

  useEffect(() => {
    const all = [...photoPreviewUrls];
    if (videoPreviewUrl) all.push(videoPreviewUrl);
    cleanupUrlsRef.current = all;
  }, [photoPreviewUrls, videoPreviewUrl]);

  useEffect(() => {
    return () => {
      cleanupUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  useEffect(() => {
    if (!openMenuPostId) return;
    function closeOnOutside() {
      setOpenMenuPostId(null);
    }
    window.addEventListener('click', closeOnOutside);
    return () => window.removeEventListener('click', closeOnOutside);
  }, [openMenuPostId]);

  useEffect(() => {
    editingDescRef.current = editingDesc;
  }, [editingDesc]);

  const loadChannel = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchWithTimeout(
          '/api/school-updates?limit=10',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.channel) {
          if (!silent) {
            setError(
              typeof data.error === 'string'
                ? `${data.error} Tap to retry.`
                : 'Could not load School Updates. Tap to retry.',
            );
          }
          return;
        }
        setError('');
        const nextChannel = data.channel as SchoolUpdatesChannel;
        setChannel(nextChannel);
        if (!editingDescRef.current) {
          setDescDraft(nextChannel.description);
        }
        setAdmins(Array.isArray(data.admins) ? (data.admins as SchoolUpdatesAdmin[]) : []);
        const incoming = Array.isArray(data.posts) ? (data.posts as SchoolUpdatesPost[]) : [];
        if (!silent) {
          setPosts(incoming);
          setHasMore(Boolean(data.hasMore));
          setOldestCursor(typeof data.oldestCursor === 'number' ? data.oldestCursor : null);
        } else {
          setPosts((prev) => {
            if (prev.length === 0) return incoming;
            if (incoming.length === 0) return [];
            const incomingCutoff = incoming[incoming.length - 1].createdAt;
            const incomingIds = new Set(incoming.map((p) => p.id));
            const olderKept = prev.filter(
              (p) => p.createdAt < incomingCutoff && !incomingIds.has(p.id),
            );
            return [...incoming, ...olderKept];
          });
        }
      } catch {
        if (!silent) {
          setError(
            navigator.onLine ? 'Could not load School Updates. Tap to retry.' : 'No internet connection. Tap to retry.',
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [token],
  );

  const loadOlderPosts = useCallback(async () => {
    if (loadingOlder || !hasMore || !oldestCursor) return;
    setLoadingOlder(true);
    try {
      const res = await fetchWithTimeout(
        `/api/school-updates?postsOnly=1&limit=10&before=${oldestCursor}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast('Could not load older updates. Tap to retry.');
        return;
      }
      const older = Array.isArray(data.posts) ? (data.posts as SchoolUpdatesPost[]) : [];
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const p of older) {
          if (!seen.has(p.id)) {
            seen.add(p.id);
            merged.push(p);
          }
        }
        return merged;
      });
      setHasMore(Boolean(data.hasMore));
      setOldestCursor(typeof data.oldestCursor === 'number' ? data.oldestCursor : null);
    } catch {
      onShareToast('Could not load older updates. Tap to retry.');
    } finally {
      setLoadingOlder(false);
    }
  }, [loadingOlder, hasMore, oldestCursor, token, onShareToast]);

  useEffect(() => {
    void loadChannel(false);
    const poll = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadChannel(true);
    }, 10000);
    return () => window.clearInterval(poll);
  }, [loadChannel]);

  // Search real users for Add Other Admins (App Owner ONLY)
  useEffect(() => {
    if (!adminsModalOpen || !channel?.isOwner) return;
    const trimmed = adminSearchQuery.trim();
    if (!trimmed) {
      setAdminSearchResults([]);
      setSearchingAdmins(false);
      return;
    }

    let cancelled = false;
    setSearchingAdmins(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/school-updates/admins/search?q=${encodeURIComponent(trimmed)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({ users: [] }));
        if (!cancelled) {
          setAdminSearchResults(Array.isArray(data.users) ? (data.users as UserSummary[]) : []);
        }
      } catch {
        if (!cancelled) setAdminSearchResults([]);
      } finally {
        if (!cancelled) setSearchingAdmins(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [adminsModalOpen, adminSearchQuery, channel?.isOwner, token]);

  async function handleToggleFollow() {
    if (!channel || followBusy) return;
    setFollowBusy(true);
    try {
      const res = await fetchWithTimeout('/api/school-updates/follow', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean' && typeof data.followersCount === 'number') {
        setChannel((prev) =>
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

  async function handleChannelPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || savingChannelInfo || !channel?.isOwner) return;

    setSavingChannelInfo(true);
    try {
      const compressedPhoto = await compressImageFile(file, { maxDimension: 640 });
      const formData = new FormData();
      formData.append('channelPhoto', compressedPhoto);
      const res = await fetchWithTimeout('/api/school-updates/channel', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setChannel((prev) =>
          prev ? { ...prev, channelPhoto: data.channelPhoto ?? prev.channelPhoto } : null,
        );
        onShareToast('Channel photo updated.');
      } else {
        onShareToast(
          typeof data.error === 'string' ? data.error : 'Could not update channel photo.',
        );
      }
    } finally {
      setSavingChannelInfo(false);
    }
  }

  async function handleSaveChannelDesc(e: FormEvent) {
    e.preventDefault();
    if (!channel?.isOwner || savingChannelInfo) return;
    setSavingChannelInfo(true);
    try {
      const res = await fetchWithTimeout('/api/school-updates/channel', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ description: descDraft.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.description === 'string') {
        setChannel((prev) => (prev ? { ...prev, description: data.description } : null));
        setEditingDesc(false);
        onShareToast('Channel description updated.');
      } else {
        onShareToast(
          typeof data.error === 'string' ? data.error : 'Could not update description.',
        );
      }
    } finally {
      setSavingChannelInfo(false);
    }
  }

  function clearComposerMedia() {
    photoPreviewUrls.forEach((u) => URL.revokeObjectURL(u));
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setPhotoFiles([]);
    setPhotoPreviewUrls([]);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    setUploadProgress(null);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  function handleSelectPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setComposerError('');

    if (videoFile) {
      setComposerError('You cannot post photo and video together.');
      return;
    }

    if (photoFiles.length + picked.length > MAX_PHOTOS) {
      setComposerError('You can only post up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!isAcceptableImageFile(file)) {
        setComposerError('Please select valid JPG, PNG, WebP, GIF, or HEIC images.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setComposerError('Each photo must be under 15MB.');
        return;
      }
    }

    const nextUrls = picked.map((f) => URL.createObjectURL(f));
    setPhotoFiles((prev) => [...prev, ...picked]);
    setPhotoPreviewUrls((prev) => [...prev, ...nextUrls]);
  }

  function removePhotoAt(index: number) {
    const removed = photoPreviewUrls[index];
    if (removed) URL.revokeObjectURL(removed);
    setPhotoFiles((prev) => prev.filter((_, i) => i !== index));
    setPhotoPreviewUrls((prev) => prev.filter((_, i) => i !== index));
    setComposerError('');
  }

  async function handleSelectVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setComposerError('');

    if (photoFiles.length > 0) {
      setComposerError('You cannot post photo and video together.');
      return;
    }

    if (picked.length > 1 || videoFile) {
      setComposerError('You can only post 1 video.');
      return;
    }

    const file = picked[0];
    const check = await inspectVideoFile(file);
    if (check.ok === false) {
      setComposerError(check.error);
      return;
    }

    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(check.objectUrl);
    setVideoDurationSeconds(check.durationSeconds);
  }

  async function handlePublishPost(e: FormEvent) {
    e.preventDefault();
    if (!channel?.isAdmin || posting) return;
    setComposerError('');

    if (photoFiles.length > 0 && videoFile) {
      setComposerError('You cannot post photo and video together.');
      return;
    }

    const trimmed = postText.trim();
    const postType: 'text' | 'photo' | 'video' =
      photoFiles.length > 0 ? 'photo' : videoFile ? 'video' : 'text';

    if (postType === 'text' && !trimmed) {
      setComposerError('Please write an update or select photos/video to post.');
      return;
    }

    setPosting(true);
    setUploadProgress(0);
    try {
      const formData = new FormData();
      formData.append('type', postType);
      formData.append('content', trimmed);

      if (postType === 'photo') {
        const compressed = await compressImageFiles(photoFiles, { maxDimension: 1080 });
        compressed.forEach((f) => formData.append('media', f));
      } else if (postType === 'video' && videoFile) {
        formData.append('media', videoFile);
        if (videoDurationSeconds !== null) {
          formData.append('videoDurationSeconds', String(videoDurationSeconds));
        }
      }

      const { ok, data } = await uploadFormDataWithProgress<{
        post?: SchoolUpdatesPost;
        error?: string;
      }>({
        url: '/api/school-updates/posts',
        token,
        formData,
        onProgress: (pct) => setUploadProgress(pct),
      });

      if (!ok || !data.post) {
        setComposerError(typeof data.error === 'string' ? data.error : 'Could not publish update.');
        return;
      }

      clearComposerMedia();
      setPostText('');
      // Prepend newest update at top
      setPosts((prev) => [data.post!, ...prev]);
      onShareToast('School update posted.');
    } catch {
      setComposerError('Network error. Could not post update.');
    } finally {
      setPosting(false);
      setUploadProgress(null);
    }
  }

  async function handleReact(postId: string, reaction: SchoolUpdatesReactionType) {
    if (reactingId === postId) return;
    const target = posts.find((p) => p.id === postId);
    if (!target) return;

    const prevSnapshot = {
      myReaction: target.myReaction,
      reactions: { ...target.reactions },
    };

    const nextCounts = { ...target.reactions };
    const oldMine = target.myReaction;
    let nextMine: SchoolUpdatesReactionType | null = reaction;
    if (oldMine === reaction) {
      nextMine = null;
      nextCounts[reaction] = Math.max(0, (nextCounts[reaction] || 1) - 1);
    } else {
      if (oldMine) {
        nextCounts[oldMine] = Math.max(0, (nextCounts[oldMine] || 1) - 1);
      }
      nextCounts[reaction] = (nextCounts[reaction] || 0) + 1;
    }

    // Optimistic update immediately
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, myReaction: nextMine, reactions: nextCounts } : p,
      ),
    );
    setReactingId(postId);

    try {
      const res = await fetchWithTimeout(`/api/school-updates/posts/${encodeURIComponent(postId)}/react`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reaction }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.reactions) {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === postId
              ? { ...p, myReaction: data.myReaction ?? null, reactions: data.reactions }
              : p,
          ),
        );
      } else {
        setPosts((prev) =>
          prev.map((p) => (p.id === postId ? { ...p, ...prevSnapshot } : p)),
        );
      }
    } catch {
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, ...prevSnapshot } : p)),
      );
    } finally {
      setReactingId(null);
    }
  }

  function openEditModal(post: SchoolUpdatesPost) {
    setEditError('');
    setEditProgress(null);
    editNewPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
    if (editNewVideoPreview) URL.revokeObjectURL(editNewVideoPreview);
    setEditNewPhotos([]);
    setEditNewPhotoPreviews([]);
    setEditNewVideo(null);
    setEditNewVideoPreview(null);
    setEditNewVideoDuration(null);

    setEditContent(post.content ?? '');
    if (post.type === 'photo') {
      const imgs =
        post.mediaUrls && post.mediaUrls.length > 0
          ? post.mediaUrls
          : post.mediaUrl
            ? [post.mediaUrl]
            : [];
      setEditExistingPhotos(imgs);
      setEditExistingVideo(null);
    } else if (post.type === 'video') {
      setEditExistingPhotos([]);
      setEditExistingVideo(post.mediaUrl ?? null);
    } else {
      setEditExistingPhotos([]);
      setEditExistingVideo(null);
    }
    setEditingPost(post);
  }

  function closeEditModal() {
    editNewPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
    if (editNewVideoPreview) URL.revokeObjectURL(editNewVideoPreview);
    setEditNewPhotos([]);
    setEditNewPhotoPreviews([]);
    setEditNewVideo(null);
    setEditNewVideoPreview(null);
    setEditNewVideoDuration(null);
    setEditExistingPhotos([]);
    setEditExistingVideo(null);
    setEditingPost(null);
    setEditError('');
    setEditProgress(null);
  }

  function handleSelectEditPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setEditError('');

    if (editExistingVideo || editNewVideo) {
      setEditError('You cannot post photo and video together.');
      return;
    }

    if (editExistingPhotos.length + editNewPhotos.length + picked.length > MAX_PHOTOS) {
      setEditError('You can only post up to 5 photos.');
      return;
    }

    for (const f of picked) {
      if (!isAcceptableImageFile(f)) {
        setEditError('Please select valid JPG, PNG, WebP, GIF, or HEIC images.');
        return;
      }
      if (f.size > 15 * 1024 * 1024) {
        setEditError('Each photo must be under 15MB.');
        return;
      }
    }

    const urls = picked.map((f) => URL.createObjectURL(f));
    setEditNewPhotos((prev) => [...prev, ...picked]);
    setEditNewPhotoPreviews((prev) => [...prev, ...urls]);
  }

  async function handleSelectEditVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setEditError('');

    if (editExistingPhotos.length + editNewPhotos.length > 0) {
      setEditError('You cannot post photo and video together.');
      return;
    }

    const check = await inspectVideoFile(picked[0]);
    if (check.ok === false) {
      setEditError(check.error);
      return;
    }

    if (editNewVideoPreview) URL.revokeObjectURL(editNewVideoPreview);
    setEditExistingVideo(null);
    setEditNewVideo(picked[0]);
    setEditNewVideoPreview(check.objectUrl);
    setEditNewVideoDuration(check.durationSeconds);
  }

  async function handleSaveEditedPost(e: FormEvent) {
    e.preventDefault();
    if (!editingPost || editSaving || !(channel?.isOwner || channel?.isAdmin)) return;
    setEditError('');

    const totalEditPhotos = editExistingPhotos.length + editNewPhotos.length;
    const hasEditVideo = Boolean(editNewVideo) || Boolean(editExistingVideo);
    const trimmed = editContent.trim();

    if (totalEditPhotos === 0 && !hasEditVideo && !trimmed) {
      setEditError('Please write an update or keep/add media.');
      return;
    }

    const effectiveType: 'text' | 'photo' | 'video' =
      totalEditPhotos > 0 ? 'photo' : hasEditVideo ? 'video' : 'text';

    setEditSaving(true);
    setEditProgress(0);
    try {
      const formData = new FormData();
      formData.append('type', effectiveType);
      formData.append('content', trimmed);

      const keptUrls =
        effectiveType === 'photo'
          ? editExistingPhotos
          : effectiveType === 'video' && !editNewVideo && editExistingVideo
            ? [editExistingVideo]
            : [];
      formData.append('existingMediaUrls', JSON.stringify(keptUrls));

      if (effectiveType === 'photo' && editNewPhotos.length > 0) {
        const compressed = await compressImageFiles(editNewPhotos, { maxDimension: 1080 });
        compressed.forEach((f) => formData.append('media', f));
      } else if (effectiveType === 'video' && editNewVideo) {
        formData.append('media', editNewVideo);
        if (editNewVideoDuration !== null) {
          formData.append('videoDurationSeconds', String(editNewVideoDuration));
        }
      }

      const { ok, data } = await uploadFormDataWithProgress<{
        post?: SchoolUpdatesPost;
        error?: string;
      }>({
        url: `/api/school-updates/posts/${encodeURIComponent(editingPost.id)}`,
        method: 'PATCH',
        token,
        formData,
        onProgress: (pct) => setEditProgress(pct),
      });

      if (!ok || !data.post) {
        setEditError(typeof data.error === 'string' ? data.error : 'Could not update post.');
        return;
      }

      setPosts((prev) => prev.map((p) => (p.id === data.post!.id ? data.post! : p)));
      closeEditModal();
      onShareToast('School update updated.');
    } catch {
      setEditError('Network error. Could not save update.');
    } finally {
      setEditSaving(false);
      setEditProgress(null);
    }
  }

  async function handleConfirmDeletePost() {
    if (!confirmDeletePost || deletingPost) return;
    setDeletingPost(true);
    try {
      const res = await fetchWithTimeout(
        `/api/school-updates/posts/${encodeURIComponent(confirmDeletePost.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.ok) {
        const deletedId = confirmDeletePost.id;
        setPosts((prev) => prev.filter((p) => p.id !== deletedId));
        setConfirmDeletePost(null);
        onShareToast('School update deleted.');
      } else {
        const data = await res.json().catch(() => ({}));
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not delete update.');
      }
    } finally {
      setDeletingPost(false);
    }
  }

  async function handleAddAdmin(userId: string) {
    if (!channel?.isOwner || adminActionBusyId) return;
    setAdminActionBusyId(userId);
    setAdminModalError('');
    try {
      const res = await fetchWithTimeout('/api/school-updates/admins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ userId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAdminModalError(typeof data.error === 'string' ? data.error : 'Could not add admin.');
        return;
      }
      if (Array.isArray(data.admins)) {
        setAdmins(data.admins as SchoolUpdatesAdmin[]);
      }
      setAdminSearchResults((prev) => prev.filter((u) => u.id !== userId));
      onShareToast('Admin added to School Updates.');
    } catch {
      setAdminModalError('Network error.');
    } finally {
      setAdminActionBusyId(null);
    }
  }

  async function handleRemoveAdmin(userId: string) {
    if (!channel?.isOwner || adminActionBusyId) return;
    setAdminActionBusyId(userId);
    setAdminModalError('');
    try {
      const res = await fetchWithTimeout(`/api/school-updates/admins/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAdminModalError(typeof data.error === 'string' ? data.error : 'Could not remove admin.');
        return;
      }
      if (Array.isArray(data.admins)) {
        setAdmins(data.admins as SchoolUpdatesAdmin[]);
      }
      onShareToast('Admin removed.');
    } catch {
      setAdminModalError('Network error.');
    } finally {
      setAdminActionBusyId(null);
    }
  }

  if (loading) {
    return (
      <section
        aria-label="Loading School Updates"
        className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-4 animate-pulse"
      >
        <div className="flex items-center gap-3 pb-3 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <div className="w-12 h-12 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-[#241D35]" />
            <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-[#241D35]" />
          </div>
        </div>
        {[0, 1].map((i) => (
          <div
            key={i}
            className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3"
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-zinc-200 dark:bg-[#241D35]" />
              <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35]" />
            </div>
            <div className="h-4 w-full rounded bg-zinc-200 dark:bg-[#241D35]" />
            <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-[#241D35]" />
          </div>
        ))}
      </section>
    );
  }

  if (error || !channel) {
    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center space-y-4">
        <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">
          {error || 'School Updates unavailable. Tap to retry.'}
        </p>
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void loadChannel(false)}
            className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={15} />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white text-sm font-semibold cursor-pointer"
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  const extraAdminCount = admins.filter((a) => !a.isMainOwner).length;
  const hasPhotos = photoFiles.length > 0;
  const hasVideo = Boolean(videoFile);

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] flex flex-col min-h-[calc(100vh-132px)] lg:min-h-[calc(100vh-110px)] overflow-hidden">
      {/* Top WhatsApp-Channel Style Header */}
      <div className="border-b border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] px-3 sm:px-4 py-3 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Explore"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>

            <div className="relative shrink-0">
              {channel.channelPhoto ? (
                <button
                  type="button"
                  onClick={() => {
                    setViewerImages([channel.channelPhoto!]);
                    setViewerIndex(0);
                  }}
                  className="w-12 h-12 rounded-full overflow-hidden border border-[#DDD6FE] dark:border-[#3E2F63] cursor-pointer block"
                >
                  <ProgressiveImage
                    src={channel.channelPhoto}
                    alt={channel.name}
                    eager
                    containerClassName="w-full h-full"
                    className="w-full h-full object-cover"
                  />
                </button>
              ) : (
                <div className="w-12 h-12 rounded-full bg-[#6D28D9] text-white flex items-center justify-center">
                  <Megaphone size={22} />
                </div>
              )}

              {channel.isOwner && (
                <>
                  <input
                    ref={channelPhotoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleChannelPhotoChange}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => channelPhotoInputRef.current?.click()}
                    disabled={savingChannelInfo}
                    aria-label="Change channel photo"
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#5B21B6] text-white border border-white dark:border-[#161221] flex items-center justify-center shadow-xs cursor-pointer"
                  >
                    <Camera size={12} />
                  </button>
                </>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-base sm:text-lg font-bold text-[#111111] dark:text-white truncate">
                  {channel.name}
                </h1>
                <ShieldCheck
                  size={16}
                  aria-label="Official Kenpoly Channel"
                  className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0"
                />
              </div>
              <p className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                {channel.followersCount} {channel.followersCount === 1 ? 'follower' : 'followers'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleFollow}
              disabled={followBusy}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                channel.isFollowing
                  ? 'bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#3E2F63] text-[#5B21B6] dark:text-[#C4B5FD]'
                  : 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white'
              }`}
            >
              {channel.isFollowing ? 'Following' : 'Follow'}
            </button>
          </div>
        </div>

        {/* Channel Description + App-Owner-Only Add Other Admins button */}
        <div className="px-1 space-y-2">
          {editingDesc && channel.isOwner ? (
            <form onSubmit={handleSaveChannelDesc} className="space-y-2">
              <textarea
                rows={2}
                maxLength={300}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDesc(false)}
                  className="min-h-[34px] px-3 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingChannelInfo}
                  className="min-h-[34px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Check size={13} />
                  <span>Save</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs text-[#4B4458] dark:text-[#D0C7E2] leading-relaxed">
                {channel.description}
              </p>
              {channel.isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    setDescDraft(channel.description);
                    setEditingDesc(true);
                  }}
                  aria-label="Edit channel description"
                  className="shrink-0 text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Edit3 size={12} />
                  <span>Edit</span>
                </button>
              )}
            </div>
          )}

          {/* App Owner ONLY: Add Other Admins button */}
          {channel.isOwner && (
            <div className="pt-1 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setAdminModalError('');
                  setAdminsModalOpen(true);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] hover:bg-[#EDE9FE] dark:hover:bg-[#2D2246] border border-[#DDD6FE] dark:border-[#3E2F63] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <UserPlus size={15} />
                <span>Add Other Admins</span>
              </button>
              <span className="text-[11px] font-semibold text-[#5B4B75] dark:text-[#B8AECB] tabular-nums">
                {admins.length} {admins.length === 1 ? 'Admin' : 'Admins'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Admin Active Post Bar (placed clean or bottom — let's keep WhatsApp-channel style bottom bar + clean feed) */}
      {/* Channel Feed — All School Updates posts, newest at top */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4 bg-[#FAF8FF] dark:bg-[#0D0B14]">
        {posts.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2 bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342]">
            <Megaphone size={32} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
            <p className="text-sm font-semibold text-[#111111] dark:text-white">
              No school updates yet.
            </p>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              {channel.isAdmin
                ? 'Post an official announcement, photo, or video below for all Kenpoly students.'
                : 'Official announcements from School Updates Admins will appear here.'}
            </p>
          </div>
        ) : (
          posts.map((post) => {
            const photoUrls =
              post.type === 'photo'
                ? post.mediaUrls && post.mediaUrls.length > 0
                  ? post.mediaUrls
                  : post.mediaUrl
                    ? [post.mediaUrl]
                    : []
                : [];
            const canManagePost = Boolean(channel.isOwner || channel.isAdmin);

            return (
              <article
                key={post.id}
                className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] overflow-visible shadow-xs"
              >
                {/* Admin Header */}
                <div className="px-4 py-3 flex items-center justify-between gap-2">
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
                          className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer text-left"
                        >
                          {post.author.fullName}
                        </button>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F5F3FF] dark:bg-[#231B36] text-[10px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0">
                          <ShieldCheck size={11} />
                          <span>Admin</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[#5B4B75] dark:text-[#B8AECB]">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(post.author.id)}
                          className="font-medium text-[#6D28D9] dark:text-[#C4B5FD] hover:underline truncate cursor-pointer"
                        >
                          @{post.author.nickname}
                        </button>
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
                      </div>
                    </div>
                  </div>

                  {canManagePost && (
                    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuPostId((prev) => (prev === post.id ? null : post.id))
                        }
                        aria-label="School update options"
                        aria-expanded={openMenuPostId === post.id}
                        className="min-w-[40px] min-h-[40px] rounded-full text-zinc-500 dark:text-zinc-400 hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <MoreVertical size={18} />
                      </button>

                      {openMenuPostId === post.id && (
                        <div
                          role="menu"
                          className="absolute right-0 top-10 z-30 w-40 bg-white dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] rounded-xl shadow-lg py-1 overflow-hidden"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuPostId(null);
                              openEditModal(post);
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
                              setOpenMenuPostId(null);
                              setConfirmDeletePost(post);
                            }}
                            className="w-full min-h-[42px] px-3.5 flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/20 cursor-pointer"
                          >
                            <Trash2 size={14} />
                            <span>Delete Post</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Photos or Video */}
                {photoUrls.length > 0 && (
                  <div className="border-y border-[#F3EEFF] dark:border-[#2C2342]">
                    <SwipeablePhotoGallery
                      images={photoUrls}
                      altPrefix={post.content || `School Update by ${post.author.fullName}`}
                      onOpenFullscreen={(idx) => {
                        setViewerImages(photoUrls);
                        setViewerIndex(idx);
                      }}
                    />
                  </div>
                )}

                {post.type === 'video' && post.mediaUrl && (
                  <div className="border-y border-[#F3EEFF] dark:border-[#2C2342]">
                    <PostVideoPlayer src={post.mediaUrl} />
                  </div>
                )}

                {/* Update Text */}
                {post.content && (
                  <div className="px-4 py-3 text-sm sm:text-[15px] leading-relaxed text-[#111111] dark:text-white whitespace-pre-wrap break-words">
                    {post.content}
                  </div>
                )}

                {/* Reactions Bar: Like, Love, Fire, Wow */}
                <div className="px-3 py-2.5 border-t border-[#F3EEFF] dark:border-[#2C2342] flex items-center gap-1.5 flex-wrap">
                  {REACTION_OPTIONS.map((opt) => {
                    const count = post.reactions[opt.key];
                    const active = post.myReaction === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleReact(post.id, opt.key)}
                        disabled={reactingId === post.id}
                        aria-label={`${opt.label} (${count})`}
                        aria-pressed={active}
                        className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#6D28D9] text-white shadow-xs'
                            : 'bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] dark:hover:bg-[#281E42] text-[#111111] dark:text-white border border-[#EDE9FE] dark:border-[#2C2342]'
                        }`}
                      >
                        <span aria-hidden="true">{opt.emoji}</span>
                        <span>{opt.label}</span>
                        <span className="tabular-nums font-bold">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })
        )}
        {hasMore && (
          <div className="pt-1 flex justify-center">
            <button
              type="button"
              onClick={() => void loadOlderPosts()}
              disabled={loadingOlder}
              className="min-h-[44px] px-6 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
            >
              {loadingOlder ? 'Loading older updates...' : 'Load older updates'}
            </button>
          </div>
        )}
      </div>

      {/* Bottom Bar: Active Admin Post Composer OR Locked Grey Box for Normal Users */}
      {channel.isAdmin ? (
        <div className="border-t border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-3 space-y-2.5">
          {composerError && (
            <div className="flex items-center justify-between gap-2 px-1">
              <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
                {composerError}
              </p>
              <button
                type="button"
                onClick={() => setComposerError('')}
                className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                Close
              </button>
            </div>
          )}

          {/* Selected Photos or Video Preview */}
          {hasPhotos && (
            <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
                  Selected photos ({photoFiles.length}/{MAX_PHOTOS})
                </span>
                <button
                  type="button"
                  onClick={clearComposerMedia}
                  className="text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {photoPreviewUrls.map((url, idx) => (
                  <div key={url} className="relative w-16 h-16 shrink-0">
                    <img
                      src={url}
                      alt={`Selected photo ${idx + 1}`}
                      className="w-16 h-16 rounded-xl object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                    />
                    <button
                      type="button"
                      onClick={() => removePhotoAt(idx)}
                      aria-label={`Remove photo ${idx + 1}`}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center shadow-xs cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
                {photoFiles.length < MAX_PHOTOS && (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="w-16 h-16 rounded-xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] text-[#6D28D9] dark:text-[#C4B5FD] flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer"
                  >
                    <Plus size={16} />
                    <span className="text-[10px] font-bold">Add</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {hasVideo && videoPreviewUrl && (
            <div className="relative rounded-xl overflow-hidden border border-[#EDE9FE] dark:border-[#2C2342] bg-[#0D0B14]">
              <PostVideoPlayer src={videoPreviewUrl} compact />
              <button
                type="button"
                onClick={clearComposerMedia}
                aria-label="Remove selected video"
                className="absolute top-2 right-2 w-8 h-8 rounded-full bg-white/90 text-[#111111] flex items-center justify-center cursor-pointer z-10"
              >
                <X size={16} />
              </button>
            </div>
          )}

          <input
            ref={photoInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label="Add photos to School Updates"
            onChange={handleSelectPhotos}
            className="hidden"
          />
          <input
            ref={videoInputRef}
            type="file"
            multiple
            accept="video/mp4,video/webm,video/quicktime"
            aria-label="Add video to School Updates"
            onChange={handleSelectVideo}
            className="hidden"
          />

          <form onSubmit={handlePublishPost} className="space-y-2">
            <textarea
              rows={2}
              maxLength={2000}
              value={postText}
              onChange={(e) => {
                setPostText(e.target.value);
                setComposerError('');
              }}
              placeholder="Write an official school update..."
              className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] resize-none"
            />
            {posting && uploadProgress !== null && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                  <span>
                    {videoFile && videoDurationSeconds
                      ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                      : 'Uploading update...'}
                  </span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-[#4C1D95] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {!hasVideo && (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={posting || photoFiles.length >= MAX_PHOTOS}
                    className="min-h-[40px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] hover:bg-[#EDE9FE] dark:hover:bg-[#2D2246] disabled:opacity-45 text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon size={16} />
                    <span>Photo{hasPhotos ? ` (${photoFiles.length}/5)` : ''}</span>
                  </button>
                )}
                {!hasPhotos && (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={posting || hasVideo}
                    className="min-h-[40px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] hover:bg-[#EDE9FE] dark:hover:bg-[#2D2246] disabled:opacity-45 text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Video size={16} />
                    <span>
                      {videoDurationSeconds
                        ? `Video (${formatVideoDuration(videoDurationSeconds)})`
                        : 'Video'}
                    </span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={posting || (!postText.trim() && !hasPhotos && !hasVideo)}
                className="min-h-[40px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send size={15} />
                <span>{posting ? 'Posting...' : 'Post'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        /* Normal Users: Locked grey bar (no messaging, no chat, no voice note) */
        <div className="border-t border-[#E5E7EB] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-3">
          <div className="w-full min-h-[46px] rounded-xl bg-[#E5E7EB] dark:bg-[#27272A] px-4 py-3 flex items-center justify-center gap-2 text-sm font-semibold text-[#4B5563] dark:text-zinc-300 select-none">
            <Lock size={16} className="shrink-0" />
            <span>Only Admins can post here.</span>
          </div>
        </div>
      )}

      {/* Add Other Admins Modal (App Owner ONLY) */}
      {adminsModalOpen && channel.isOwner && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage School Updates Admins"
          onClick={() => setAdminsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                  Add Other Admins
                </h2>
                <p className="text-xs text-[#5B4B75] dark:text-[#B8AECB] tabular-nums">
                  {extraAdminCount}/{MAX_EXTRA_ADMINS} additional admins added
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdminsModalOpen(false)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {adminModalError && (
                <p
                  role="alert"
                  className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300"
                >
                  {adminModalError}
                </p>
              )}

              {/* Search real users to add */}
              <div className="space-y-2.5">
                <label className="block text-xs font-bold uppercase tracking-wide text-[#5B21B6] dark:text-[#C4B5FD]">
                  Search Users to Add as Admin
                </label>
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
                  />
                  <input
                    type="search"
                    value={adminSearchQuery}
                    onChange={(e) => setAdminSearchQuery(e.target.value)}
                    placeholder="Search by name or @nickname..."
                    className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] pl-10 pr-10 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                  />
                  {adminSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setAdminSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                {adminSearchQuery.trim() && (
                  <div className="space-y-2">
                    {searchingAdmins ? (
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">Searching...</p>
                    ) : adminSearchResults.length === 0 ? (
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">No user found.</p>
                    ) : (
                      <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342] border border-[#EDE9FE] dark:border-[#2C2342] rounded-xl overflow-hidden">
                        {adminSearchResults.map((u) => (
                          <div key={u.id} className="p-2.5 flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Avatar
                                src={u.profilePhoto}
                                alt={u.fullName}
                                size="sm"
                                onClick={() => onOpenProfile(u.id)}
                              />
                              <button
                                type="button"
                                onClick={() => onOpenProfile(u.id)}
                                className="min-w-0 text-left cursor-pointer"
                              >
                                <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                                  {u.fullName}
                                </p>
                                <p className="text-[11px] font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                                  @{u.nickname}
                                </p>
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAddAdmin(u.id)}
                              disabled={
                                adminActionBusyId === u.id || extraAdminCount >= MAX_EXTRA_ADMINS
                              }
                              className="min-h-[36px] px-3 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              {adminActionBusyId === u.id ? 'Adding...' : 'Add'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Current Admins List */}
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-[#5B21B6] dark:text-[#C4B5FD]">
                  Current Admins ({admins.length})
                </p>
                <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342] border border-[#EDE9FE] dark:border-[#2C2342] rounded-xl overflow-hidden">
                  {admins.map((admin) => (
                    <div key={admin.id} className="p-3 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          src={admin.profilePhoto}
                          alt={admin.fullName}
                          size="sm"
                          onClick={() => onOpenProfile(admin.id)}
                        />
                        <button
                          type="button"
                          onClick={() => onOpenProfile(admin.id)}
                          className="min-w-0 text-left cursor-pointer"
                        >
                          <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                            {admin.fullName}
                          </p>
                          <p className="text-[11px] font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                            @{admin.nickname}
                          </p>
                        </button>
                      </div>

                      {admin.isMainOwner ? (
                        <span className="px-2.5 py-1 rounded-lg bg-[#F5F3FF] dark:bg-[#231B36] text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] shrink-0">
                          Main Admin
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRemoveAdmin(admin.id)}
                          disabled={adminActionBusyId === admin.id}
                          className="min-h-[34px] px-3 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold shrink-0 cursor-pointer"
                        >
                          {adminActionBusyId === admin.id ? 'Removing...' : 'Remove'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit School Update Modal (Owner & Admins ONLY) */}
      {editingPost && (channel.isOwner || channel.isAdmin) && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit School Update"
        >
          <div className="w-full sm:max-w-lg bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Edit School Update
              </h2>
              <button
                type="button"
                onClick={closeEditModal}
                aria-label="Close"
                className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveEditedPost} className="p-5 overflow-y-auto space-y-4">
              {editError && (
                <p
                  role="alert"
                  className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300"
                >
                  {editError}
                </p>
              )}

              <input
                ref={editPhotoInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleSelectEditPhotos}
                className="hidden"
              />
              <input
                ref={editVideoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={handleSelectEditVideo}
                className="hidden"
              />

              {/* Photos strip */}
              {(editExistingPhotos.length > 0 || editNewPhotoPreviews.length > 0) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
                    <span>
                      Photos ({editExistingPhotos.length + editNewPhotos.length}/{MAX_PHOTOS})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        editNewPhotoPreviews.forEach((u) => URL.revokeObjectURL(u));
                        setEditExistingPhotos([]);
                        setEditNewPhotos([]);
                        setEditNewPhotoPreviews([]);
                      }}
                      className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      Clear photos
                    </button>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {editExistingPhotos.map((url, idx) => (
                      <div key={`su-old-${idx}`} className="relative w-16 h-16 shrink-0">
                        <img
                          src={url}
                          alt={`Existing photo ${idx + 1}`}
                          className="w-16 h-16 rounded-xl object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditExistingPhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove photo ${idx + 1}`}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {editNewPhotoPreviews.map((url, idx) => (
                      <div key={`su-new-${url}`} className="relative w-16 h-16 shrink-0">
                        <img
                          src={url}
                          alt={`New photo ${idx + 1}`}
                          className="w-16 h-16 rounded-xl object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(url);
                            setEditNewPhotos((prev) => prev.filter((_, i) => i !== idx));
                            setEditNewPhotoPreviews((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          aria-label={`Remove new photo ${idx + 1}`}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {editExistingPhotos.length + editNewPhotos.length < MAX_PHOTOS && (
                      <button
                        type="button"
                        onClick={() => editPhotoInputRef.current?.click()}
                        className="w-16 h-16 rounded-xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] text-[#6D28D9] dark:text-[#C4B5FD] flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer"
                      >
                        <Plus size={16} />
                        <span className="text-[10px] font-bold">Add</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Video preview */}
              {(editNewVideoPreview || editExistingVideo) && (
                <div className="relative rounded-xl overflow-hidden border border-[#EDE9FE] dark:border-[#2C2342] bg-[#0D0B14]">
                  <PostVideoPlayer src={(editNewVideoPreview || editExistingVideo)!} compact />
                  <button
                    type="button"
                    onClick={() => {
                      if (editNewVideoPreview) URL.revokeObjectURL(editNewVideoPreview);
                      setEditExistingVideo(null);
                      setEditNewVideo(null);
                      setEditNewVideoPreview(null);
                      setEditNewVideoDuration(null);
                    }}
                    aria-label="Remove video"
                    className="absolute top-2 right-2 w-8 h-8 rounded-full bg-white/90 text-[#111111] flex items-center justify-center cursor-pointer z-10"
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Media add buttons when empty or adding */}
              <div className="flex items-center gap-2">
                {!(editExistingVideo || editNewVideo) &&
                  editExistingPhotos.length + editNewPhotos.length < MAX_PHOTOS && (
                    <button
                      type="button"
                      onClick={() => editPhotoInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImageIcon size={15} />
                      <span>Add Photos</span>
                    </button>
                  )}
                {editExistingPhotos.length + editNewPhotos.length === 0 &&
                  !(editExistingVideo || editNewVideo) && (
                    <button
                      type="button"
                      onClick={() => editVideoInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Video size={15} />
                      <span>Add Video (1s-30s)</span>
                    </button>
                  )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#111111] dark:text-white mb-1.5">
                  Update Text
                </label>
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={editContent}
                  onChange={(e) => {
                    setEditContent(e.target.value);
                    setEditError('');
                  }}
                  placeholder="Write an official school update..."
                  className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9] resize-none"
                />
              </div>

              {editSaving && editProgress !== null && (
                <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-[#4C1D95] transition-all duration-150"
                    style={{ width: `${editProgress}%` }}
                  />
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeEditModal}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete School Update Confirmation Modal */}
      {confirmDeletePost && (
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
                onClick={() => setConfirmDeletePost(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeletePost}
                disabled={deletingPost}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                {deletingPost ? 'Deleting...' : 'Yes'}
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
    </section>
  );
}
