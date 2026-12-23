import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ChevronUp,
  Eye,
  Heart,
  ImagePlus,
  Repeat2,
  Search,
  Send,
  Share2,
  Smile,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { StatusReplyPreview, StatusViewer, UserStatusGroup, UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { setFeedVideosSuspended } from './MediaViewer';

interface StatusViewerModalProps {
  groups: UserStatusGroup[];
  initialUserId: string;
  initialStatusId?: string | null;
  currentUserId: string;
  currentUserIsOwner: boolean;
  token: string;
  onClose: () => void;
  onStatusViewed: (statusId: string) => void;
  onStatusDeleted: (statusId: string) => void;
  onStatusLikeChanged?: (statusId: string, likedByMe: boolean, likesCount: number) => void;
  onOpenProfile: (userId: string) => void;
  onReplySentOpenChat?: (partner: UserSummary) => void;
  onStatusReshared?: () => void;
  onToast?: (msg: string) => void;
}

const PHOTO_DURATION_MS = 5000;
const FALLBACK_VIDEO_DURATION_MS = 15000;

const QUICK_EMOJIS = ['😂', '🔥', '❤️', '😍', '👏', '🙌', '💯', '😮'];

const CAMPUS_STICKERS: Array<{ id: string; emoji: string; label: string }> = [
  { id: 'stk-fire', emoji: '🔥', label: 'Fire Vibe' },
  { id: 'stk-laugh', emoji: '😂', label: 'Too Funny' },
  { id: 'stk-love', emoji: '💜', label: 'Pure Love' },
  { id: 'stk-star', emoji: '⭐', label: 'Iconic' },
  { id: 'stk-clap', emoji: '👏', label: 'Respect' },
  { id: 'stk-crown', emoji: '👑', label: 'Legend' },
];

function computeInitialIndices(
  groups: UserStatusGroup[],
  initialUserId: string,
  initialStatusId?: string | null,
) {
  const foundIdx = groups.findIndex((g) => g.user.id === initialUserId);
  if (foundIdx < 0) {
    return {
      groupIndex: -1,
      itemIndex: 0,
    };
  }
  const targetGroup = groups[foundIdx];
  if (initialStatusId && targetGroup) {
    const exactIdx = targetGroup.items.findIndex((item) => item.id === initialStatusId);
    if (exactIdx >= 0) {
      return {
        groupIndex: foundIdx,
        itemIndex: exactIdx,
      };
    }
  }
  const firstUnviewedIdx = targetGroup
    ? targetGroup.items.findIndex((item) => !item.viewedByMe)
    : -1;
  return {
    groupIndex: foundIdx,
    itemIndex: firstUnviewedIdx >= 0 ? firstUnviewedIdx : 0,
  };
}

function isPureEmojiMessage(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 12) return false;
  return !/[a-zA-Z0-9]/.test(trimmed);
}

export function StatusViewerModal({
  groups,
  initialUserId,
  initialStatusId = null,
  currentUserId,
  token,
  onClose,
  onStatusViewed,
  onStatusDeleted,
  onStatusLikeChanged,
  onOpenProfile,
  onReplySentOpenChat,
  onStatusReshared,
  onToast,
}: StatusViewerModalProps) {
  const initialPos = computeInitialIndices(groups, initialUserId, initialStatusId);
  const [activeGroupUserId, setActiveGroupUserId] = useState<string>(initialUserId);
  const [itemIndex, setItemIndex] = useState(initialPos.itemIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [videoDurationMs, setVideoDurationMs] = useState(FALLBACK_VIDEO_DURATION_MS);

  // Reply, Like, Sticker, Photo & Reshare state
  const [replyText, setReplyText] = useState('');
  const [replyFocused, setReplyFocused] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [likedMap, setLikedMap] = useState<Record<string, { liked: boolean; count: number }>>({});
  const [sentReactionMap, setSentReactionMap] = useState<Record<string, { emoji: string; label?: string }>>({});
  const [reshareSheetOpen, setReshareSheetOpen] = useState(false);
  const [resharing, setResharing] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardTargets, setForwardTargets] = useState<UserSummary[]>([]);
  const [forwardLoading, setForwardLoading] = useState(false);
  const [forwardSearchQuery, setForwardSearchQuery] = useState('');
  const [forwardSearchResults, setForwardSearchResults] = useState<UserSummary[]>([]);
  const [forwardSearching, setForwardSearching] = useState(false);

  // Creator-only Viewers sheet state
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<StatusViewer[]>([]);
  const [viewersTotal, setViewersTotal] = useState(0);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersLoadingMore, setViewersLoadingMore] = useState(false);
  const [viewersHasMore, setViewersHasMore] = useState(false);
  const [viewersError, setViewersError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const viewedSetRef = useRef<Set<string>>(new Set());
  const toggledLikesRef = useRef<Set<string>>(new Set());
  const serverViewsMapRef = useRef<Record<string, number>>({});
  const holdTimerRef = useRef<number | null>(null);
  const longPressSheetTimerRef = useRef<number | null>(null);
  const wasHeldRef = useRef(false);
  const closedRef = useRef(false);
  const progressRef = useRef(0);
  progressRef.current = progress;

  const stopAndResetVideo = useCallback(() => {
    const vid = videoRef.current;
    if (vid) {
      try {
        vid.pause();
        vid.currentTime = 0;
      } catch {
        // Ignore media reset error
      }
    }
  }, []);

  const handleClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (longPressSheetTimerRef.current) {
      window.clearTimeout(longPressSheetTimerRef.current);
      longPressSheetTimerRef.current = null;
    }
    stopAndResetVideo();
    setFeedVideosSuspended(false);
    onClose();
  }, [onClose, stopAndResetVideo]);

  useEffect(() => {
    setFeedVideosSuspended(true);
    return () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (longPressSheetTimerRef.current) window.clearTimeout(longPressSheetTimerRef.current);
      stopAndResetVideo();
      setFeedVideosSuspended(false);
    };
  }, [stopAndResetVideo]);

  const groupIndex = groups.findIndex((g) => g.user.id === activeGroupUserId);
  const currentGroup = groupIndex >= 0 ? groups[groupIndex] : null;
  const currentItem =
    currentGroup && currentGroup.items.length > 0
      ? currentGroup.items[Math.min(itemIndex, currentGroup.items.length - 1)]
      : null;

  const isStatusCreator = Boolean(currentItem && currentItem.userId === currentUserId);
  const effectivelyPaused =
    paused || showViewers || replyFocused || showPicker || reshareSheetOpen || forwardOpen || sendingReply;

  useEffect(() => {
    setShowViewers(false);
    setShowPicker(false);
    setReshareSheetOpen(false);
    setForwardOpen(false);
    setViewers([]);
    setViewersHasMore(false);
    setViewersError('');
    setDeleteError('');
    setReplyText('');
    if (currentItem) {
      const freshViews = serverViewsMapRef.current[currentItem.id];
      setViewersTotal(typeof freshViews === 'number' ? freshViews : currentItem.viewsCount);
    }
  }, [currentItem?.id]);

  // Always hydrate fresh per-viewer likes & owner view/like counts from the server
  useEffect(() => {
    const groupUserId = currentGroup?.user?.id;
    if (!groupUserId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/statuses/user/${encodeURIComponent(groupUserId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as {
          statusGroup?: UserStatusGroup | null;
        };
        if (cancelled) return;
        const items = data.statusGroup?.items;
        if (!Array.isArray(items) || items.length === 0) return;

        setLikedMap((prev) => {
          const next = { ...prev };
          for (const item of items) {
            if (!toggledLikesRef.current.has(item.id)) {
              next[item.id] = {
                liked: Boolean(item.likedByMe),
                count: typeof item.likesCount === 'number' ? item.likesCount : 0,
              };
            }
          }
          return next;
        });

        for (const item of items) {
          if (typeof item.viewsCount === 'number') {
            serverViewsMapRef.current[item.id] = item.viewsCount;
          }
        }

        if (groupUserId === currentUserId && currentItem) {
          const freshCurrent = items.find((i) => i.id === currentItem.id);
          if (freshCurrent && typeof freshCurrent.viewsCount === 'number') {
            setViewersTotal(freshCurrent.viewsCount);
          }
        }
      } catch {
        // Keep existing state on transient error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentGroup?.user?.id, currentUserId, token]);

  const goNext = useCallback(() => {
    stopAndResetVideo();
    setPaused(false);
    if (!currentGroup) {
      handleClose();
      return;
    }
    if (itemIndex + 1 < currentGroup.items.length) {
      setItemIndex((i) => i + 1);
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    if (groupIndex >= 0 && groupIndex + 1 < groups.length) {
      const nextGroup = groups[groupIndex + 1];
      setActiveGroupUserId(nextGroup.user.id);
      setItemIndex(0);
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    handleClose();
  }, [currentGroup, itemIndex, groupIndex, groups, handleClose, stopAndResetVideo]);

  const goPrev = useCallback(() => {
    stopAndResetVideo();
    setPaused(false);
    if (itemIndex > 0) {
      setItemIndex((i) => i - 1);
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setActiveGroupUserId(prevGroup.user.id);
      setItemIndex(Math.max(0, (prevGroup?.items.length ?? 1) - 1));
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    setProgress(0);
    if (videoRef.current) videoRef.current.currentTime = 0;
  }, [itemIndex, groupIndex, groups, stopAndResetVideo]);

  useEffect(() => {
    if (!currentItem) return;
    if (!viewedSetRef.current.has(currentItem.id)) {
      viewedSetRef.current.add(currentItem.id);
      onStatusViewed(currentItem.id);
      fetchWithTimeout(
        `/api/statuses/${encodeURIComponent(currentItem.id)}/view`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      ).catch(() => {});
    }
  }, [currentItem, token, onStatusViewed]);

  useEffect(() => {
    if (!currentItem || effectivelyPaused) return;
    if (currentItem.mediaType === 'photo') {
      const startedAt = performance.now() - (progressRef.current / 100) * PHOTO_DURATION_MS;
      let rafId = 0;
      const tick = (now: number) => {
        if (closedRef.current) return;
        const pct = Math.min(100, ((now - startedAt) / PHOTO_DURATION_MS) * 100);
        setProgress(pct);
        if (pct >= 100) {
          goNext();
          return;
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [currentItem, effectivelyPaused, goNext]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !currentItem || currentItem.mediaType !== 'video') return;
    vid.muted = muted;
    if (effectivelyPaused) {
      if (!vid.paused) vid.pause();
    } else {
      vid.play().catch(() => {
        if (!vid.muted) {
          vid.muted = true;
          setMuted(true);
          vid.play().catch(() => {});
        }
      });
    }
  }, [effectivelyPaused, muted, currentItem]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (forwardOpen) setForwardOpen(false);
        else if (reshareSheetOpen) setReshareSheetOpen(false);
        else if (showViewers) setShowViewers(false);
        else if (showPicker) setShowPicker(false);
        else handleClose();
      } else if (!effectivelyPaused && e.key === 'ArrowRight') {
        goNext();
      } else if (!effectivelyPaused && e.key === 'ArrowLeft') {
        goPrev();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClose, goNext, goPrev, showViewers, showPicker, reshareSheetOpen, forwardOpen, effectivelyPaused]);

  // Live search inside Forward to Chat picker
  useEffect(() => {
    if (!forwardOpen) return;
    const q = forwardSearchQuery.trim();
    if (!q) {
      setForwardSearchResults([]);
      setForwardSearching(false);
      return;
    }
    let cancelled = false;
    setForwardSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/users/search?q=${encodeURIComponent(q)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = (await res.json().catch(() => ({}))) as { users?: UserSummary[] };
        if (cancelled) return;
        const list = (Array.isArray(data.users) ? data.users : []).filter(
          (u) => u && u.id !== currentUserId,
        );
        setForwardSearchResults(list);
      } catch {
        if (!cancelled) setForwardSearchResults([]);
      } finally {
        if (!cancelled) setForwardSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [forwardOpen, forwardSearchQuery, token, currentUserId]);

  const loadViewers = useCallback(
    async (statusId: string, offset: number, append: boolean) => {
      if (append) setViewersLoadingMore(true);
      else setViewersLoading(true);
      setViewersError('');
      try {
        const res = await fetchWithTimeout(
          `/api/statuses/${encodeURIComponent(statusId)}/viewers?limit=20&offset=${offset}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = (await res.json().catch(() => ({}))) as {
          viewers?: StatusViewer[];
          totalViews?: number;
          totalLikes?: number;
          hasMore?: boolean;
          error?: string;
        };
        if (!res.ok) {
          setViewersError(data.error || 'Could not load viewers. Tap to retry.');
          return;
        }
        const incoming = Array.isArray(data.viewers) ? data.viewers : [];
        setViewers((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...incoming.filter((v) => !seen.has(v.id))];
        });
        if (typeof data.totalViews === 'number') {
          serverViewsMapRef.current[statusId] = data.totalViews;
          setViewersTotal(data.totalViews);
        }
        if (typeof data.totalLikes === 'number') {
          setLikedMap((prev) => ({
            ...prev,
            [statusId]: {
              liked: prev[statusId]?.liked ?? false,
              count: data.totalLikes!,
            },
          }));
        }
        setViewersHasMore(Boolean(data.hasMore));
      } catch {
        setViewersError(
          navigator.onLine ? 'Could not load viewers. Tap to retry.' : 'No internet connection.',
        );
      } finally {
        setViewersLoading(false);
        setViewersLoadingMore(false);
      }
    },
    [token],
  );

  if (!currentGroup || !currentItem) return null;

  const canDelete = currentItem.userId === currentUserId;
  const localLike = likedMap[currentItem.id];
  const isLiked = localLike ? localLike.liked : Boolean(currentItem.likedByMe);
  const likesCount = localLike ? localLike.count : currentItem.likesCount || 0;

  function drawMediaToThumbnailDataUrl(
    el: HTMLImageElement | HTMLVideoElement | null,
    naturalW: number,
    naturalH: number,
  ): string | null {
    if (!el || naturalW <= 0 || naturalH <= 0) return null;
    try {
      const maxDim = 120;
      const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
      const w = Math.max(1, Math.round(naturalW * scale));
      const h = Math.max(1, Math.round(naturalH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(el, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
      return dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length <= 120_000
        ? dataUrl
        : null;
    } catch {
      return null;
    }
  }

  function captureCurrentStatusThumbnailDataUrl(): string | null {
    if (!currentItem) return null;
    if (currentItem.mediaType === 'video') {
      const vid = videoRef.current;
      if (!vid || vid.readyState < 2) return null;
      return drawMediaToThumbnailDataUrl(vid, vid.videoWidth, vid.videoHeight);
    }
    const img = photoImgRef.current;
    if (!img || !img.complete) return null;
    return drawMediaToThumbnailDataUrl(img, img.naturalWidth, img.naturalHeight);
  }

  async function resolveStatusThumbnailDataUrl(): Promise<string | null> {
    const syncSnap = captureCurrentStatusThumbnailDataUrl();
    if (syncSnap) return syncSnap;
    if (!currentItem || currentItem.mediaType !== 'photo' || !currentItem.mediaUrl) return null;
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (val: string | null) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const timer = window.setTimeout(() => finish(null), 1500);
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          window.clearTimeout(timer);
          finish(drawMediaToThumbnailDataUrl(img, img.naturalWidth, img.naturalHeight));
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          finish(null);
        };
        img.src = currentItem.mediaUrl;
      } catch {
        window.clearTimeout(timer);
        finish(null);
      }
    });
  }

  function buildStatusReplyMeta(
    replyKind: StatusReplyPreview['replyKind'],
    stickerEmoji?: string | null,
    stickerLabel?: string | null,
    thumbnailDataUrl?: string | null,
  ): StatusReplyPreview {
    return {
      statusId: currentItem!.id,
      statusAuthorId: currentItem!.userId,
      statusAuthorName:
        currentGroup!.user.id === currentItem!.userId ? currentGroup!.user.fullName : 'Status',
      mediaType: currentItem!.mediaType,
      mediaUrl: currentItem!.mediaUrl,
      thumbnailDataUrl: thumbnailDataUrl ?? null,
      caption: currentItem!.caption,
      statusCreatedAt: currentItem!.createdAt,
      statusExpiresAt: currentItem!.expiresAt,
      isExpired: false,
      replyKind,
      stickerEmoji: stickerEmoji ?? null,
      stickerLabel: stickerLabel ?? null,
    };
  }

  async function sendStatusReplyPayload(
    targetPartner: UserSummary,
    payload: {
      text?: string;
      replyKind: StatusReplyPreview['replyKind'];
      stickerEmoji?: string;
      stickerLabel?: string;
      photoFile?: File;
      keepViewerOpen?: boolean;
      isForward?: boolean;
    },
  ) {
    if (sendingReply || !currentItem || !currentGroup) return;
    setSendingReply(true);
    try {
      const thumbnailDataUrl = await resolveStatusThumbnailDataUrl();
      const statusReply = buildStatusReplyMeta(
        payload.replyKind,
        payload.stickerEmoji,
        payload.stickerLabel,
        thumbnailDataUrl,
      );
      let res: Response;
      const endpoint = `/api/messages/${encodeURIComponent(targetPartner.id)}`;
      if (payload.photoFile) {
        const fd = new FormData();
        fd.append('type', 'photo');
        fd.append('content', payload.text?.trim() || '');
        fd.append('statusReply', JSON.stringify(statusReply));
        if (payload.isForward) fd.append('isForward', '1');
        fd.append('media', payload.photoFile);
        res = await fetchWithTimeout(
          endpoint,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: fd,
          },
          25000,
        );
      } else {
        res = await fetchWithTimeout(
          endpoint,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              type: 'text',
              content:
                payload.text ||
                (payload.stickerLabel
                  ? `${payload.stickerEmoji || ''} ${payload.stickerLabel}`.trim()
                  : payload.stickerEmoji || ''),
              statusReply,
              isForward: Boolean(payload.isForward),
            }),
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        onToast?.(errData.error || 'Could not send reply.');
        return;
      }

      if (payload.replyKind === 'sticker' || (payload.replyKind === 'emoji' && payload.keepViewerOpen)) {
        const reactionEmoji = payload.stickerEmoji || payload.text || '💜';
        setSentReactionMap((prev) => ({
          ...prev,
          [currentItem.id]: { emoji: reactionEmoji, label: payload.stickerLabel },
        }));
        setShowPicker(false);
        onToast?.(
          payload.stickerLabel
            ? `Sent ${payload.stickerLabel} reaction to ${targetPartner.fullName}`
            : `Sent reaction to ${targetPartner.fullName}`,
        );
        return;
      }

      if (payload.isForward) {
        setForwardOpen(false);
        setForwardSearchQuery('');
        onToast?.(`Forwarded to ${targetPartner.fullName}`);
        return;
      }

      setReplyText('');
      setShowPicker(false);
      onToast?.(`Replied to ${targetPartner.fullName}`);
      handleClose();
      onReplySentOpenChat?.(targetPartner);
    } catch {
      onToast?.('Network error sending reply.');
    } finally {
      setSendingReply(false);
    }
  }

  function handleSubmitReply(e: FormEvent) {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || !currentGroup) return;
    const replyKind: StatusReplyPreview['replyKind'] = isPureEmojiMessage(trimmed) ? 'emoji' : 'text';
    void sendStatusReplyPayload(currentGroup.user, { text: trimmed, replyKind });
  }

  function handlePhotoSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentGroup) return;
    void sendStatusReplyPayload(currentGroup.user, {
      text: replyText.trim(),
      replyKind: 'photo',
      photoFile: file,
    });
  }

  async function handleToggleLike(e: ReactMouseEvent) {
    e.stopPropagation();
    if (!currentItem) return;
    const prevLiked = isLiked;
    const prevCount = likesCount;
    const nextLiked = !prevLiked;
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));
    toggledLikesRef.current.add(currentItem.id);
    setLikedMap((prev) => ({
      ...prev,
      [currentItem.id]: { liked: nextLiked, count: nextCount },
    }));
    onStatusLikeChanged?.(currentItem.id, nextLiked, nextCount);
    try {
      const res = await fetchWithTimeout(
        `/api/statuses/${encodeURIComponent(currentItem.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = (await res.json().catch(() => ({}))) as {
        likedByMe?: boolean;
        likesCount?: number;
        error?: string;
      };
      if (res.ok && typeof data.likedByMe === 'boolean') {
        const finalCount = typeof data.likesCount === 'number' ? data.likesCount : nextCount;
        setLikedMap((prev) => ({
          ...prev,
          [currentItem.id]: { liked: data.likedByMe!, count: finalCount },
        }));
        onStatusLikeChanged?.(currentItem.id, data.likedByMe, finalCount);
      } else {
        setLikedMap((prev) => ({
          ...prev,
          [currentItem.id]: { liked: prevLiked, count: prevCount },
        }));
        onStatusLikeChanged?.(currentItem.id, prevLiked, prevCount);
        onToast?.(data.error || 'Could not update like.');
      }
    } catch {
      setLikedMap((prev) => ({
        ...prev,
        [currentItem.id]: { liked: prevLiked, count: prevCount },
      }));
      onStatusLikeChanged?.(currentItem.id, prevLiked, prevCount);
      onToast?.('Could not update like. Check connection.');
    }
  }

  async function handleReshareToMyStatus() {
    if (resharing || !currentItem) return;
    setResharing(true);
    try {
      const res = await fetchWithTimeout(
        '/api/statuses',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reshareStatusId: currentItem.id }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        onToast?.('Could not reshare status.');
        return;
      }
      setReshareSheetOpen(false);
      onStatusReshared?.();
      onToast?.('Reshared to My Status!');
    } catch {
      onToast?.('Network error resharing status.');
    } finally {
      setResharing(false);
    }
  }

  async function handleOpenForwardList() {
    setReshareSheetOpen(false);
    setForwardOpen(true);
    setForwardSearchQuery('');
    setForwardSearchResults([]);
    setForwardLoading(true);
    try {
      const [threadsRes, followingRes] = await Promise.all([
        fetchWithTimeout(
          '/api/messages/threads?limit=30&offset=0',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => null),
        fetchWithTimeout(
          `/api/users/${encodeURIComponent(currentUserId)}/following?limit=50&offset=0`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => null),
      ]);

      const threadsData = threadsRes
        ? ((await threadsRes.json().catch(() => ({}))) as {
            threads?: Array<{ user: UserSummary }>;
          })
        : {};
      const followingData = followingRes
        ? ((await followingRes.json().catch(() => ({}))) as {
            users?: UserSummary[];
          })
        : {};

      const merged = new Map<string, UserSummary>();
      for (const t of Array.isArray(threadsData.threads) ? threadsData.threads : []) {
        if (t?.user?.id && t.user.id !== currentUserId) {
          merged.set(t.user.id, t.user);
        }
      }
      for (const u of Array.isArray(followingData.users) ? followingData.users : []) {
        if (u?.id && u.id !== currentUserId && !merged.has(u.id)) {
          merged.set(u.id, u);
        }
      }
      setForwardTargets(Array.from(merged.values()));
    } catch {
      setForwardTargets([]);
    } finally {
      setForwardLoading(false);
    }
  }

  function handleOpenViewers(e: ReactMouseEvent) {
    e.stopPropagation();
    if (!currentItem || currentItem.userId !== currentUserId) return;
    setShowViewers(true);
    void loadViewers(currentItem.id, 0, false);
  }

  async function handleDeleteCurrent(e: ReactMouseEvent) {
    e.stopPropagation();
    if (!currentGroup || !currentItem || !canDelete || deleting) return;
    setDeleting(true);
    setPaused(true);
    setDeleteError('');
    try {
      const res = await fetchWithTimeout(
        `/api/statuses/${encodeURIComponent(currentItem.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (res.ok) {
        onStatusDeleted(currentItem.id);
        if (currentGroup.items.length <= 1 && groups.length <= 1) handleClose();
        else if (itemIndex + 1 < currentGroup.items.length) {
          setProgress(0);
          setPaused(false);
        } else {
          goNext();
          setPaused(false);
        }
      } else {
        setDeleteError('Could not delete status.');
        setPaused(false);
      }
    } catch {
      setDeleteError('Could not delete status. Check connection.');
      setPaused(false);
    } finally {
      setDeleting(false);
    }
  }

  function handlePointerDown() {
    if (showViewers || replyFocused || showPicker || reshareSheetOpen || forwardOpen || sendingReply) {
      return;
    }
    wasHeldRef.current = false;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    if (longPressSheetTimerRef.current) window.clearTimeout(longPressSheetTimerRef.current);
    if (paused) return;
    holdTimerRef.current = window.setTimeout(() => {
      wasHeldRef.current = true;
      setPaused(true);
    }, 180);
    if (!isStatusCreator) {
      longPressSheetTimerRef.current = window.setTimeout(() => {
        wasHeldRef.current = true;
        setPaused(false);
        setReshareSheetOpen(true);
      }, 650);
    }
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (longPressSheetTimerRef.current) {
      window.clearTimeout(longPressSheetTimerRef.current);
      longPressSheetTimerRef.current = null;
    }
    if (reshareSheetOpen || forwardOpen || showViewers || replyFocused || showPicker || sendingReply) {
      return;
    }
    if (wasHeldRef.current) {
      wasHeldRef.current = false;
      setPaused(false);
      return;
    }
    if (paused) {
      setPaused(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    if (clickX < rect.width * 0.2) goPrev();
    else if (clickX > rect.width * 0.8) goNext();
    else setPaused(true);
  }

  function handlePointerCancel() {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    if (longPressSheetTimerRef.current) window.clearTimeout(longPressSheetTimerRef.current);
    wasHeldRef.current = false;
    setPaused(false);
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className="fixed inset-0 z-50 bg-[#0B0B0F] flex flex-col items-center justify-center select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`${currentGroup.user.fullName}'s Status`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl h-full sm:h-[94vh] sm:rounded-3xl overflow-hidden bg-[#0B0B0F] flex flex-col border-0 sm:border sm:border-[#24242B]"
      >
        {/* Top Progress Bars + Author Header */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          className="absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-[#0B0B0F]/95 via-[#0B0B0F]/60 to-transparent pt-3 pb-6 px-3 sm:px-5 space-y-3"
        >
          {/* Progress Segments */}
          <div className="flex items-center gap-1.5 w-full">
            {currentGroup.items.map((item, idx) => {
              const fillPct =
                idx < itemIndex ? 100 : idx === itemIndex ? Math.min(100, Math.max(0, progress)) : 0;
              return (
                <div
                  key={item.id}
                  className="flex-1 h-[3px] rounded-full bg-white/25 overflow-hidden"
                >
                  <div className="h-full bg-[#A855F7] transition-none" style={{ width: `${fillPct}%` }} />
                </div>
              );
            })}
          </div>

          {/* Author Row with bright Purple Ring */}
          <div className="flex items-center justify-between gap-2.5 w-full">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const targetId = currentGroup.user.id;
                handleClose();
                onOpenProfile(targetId);
              }}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            >
              <Avatar
                src={currentGroup.user.profilePhoto}
                alt={currentGroup.user.fullName}
                size="sm"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-white truncate">
                    {currentGroup.user.fullName}
                  </span>
                  <span className="text-xs text-white/70 shrink-0 tabular-nums">
                    {formatRelativeTime(currentItem.createdAt)}
                  </span>
                </div>
                <p className="text-[11px] text-[#A855F7] truncate inline-flex items-center gap-1">
                  {currentItem.isReshared ? (
                    <>
                      <Repeat2 size={11} />
                      <span>
                        Reshared{currentItem.resharedFromName ? ` from ${currentItem.resharedFromName}` : ''}
                      </span>
                    </>
                  ) : (
                    <span>@{currentGroup.user.nickname}</span>
                  )}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {!isStatusCreator && currentItem.mediaType === 'video' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMuted((m) => !m);
                  }}
                  aria-label={muted ? 'Unmute status video' : 'Mute status video'}
                  className="min-w-[38px] min-h-[38px] rounded-full bg-[#1F1F23] hover:bg-[#2A2A30] text-white flex items-center justify-center cursor-pointer"
                >
                  {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  disabled={deleting}
                  aria-label="Delete status"
                  className="min-w-[38px] min-h-[38px] rounded-full bg-[#1F1F23] hover:bg-red-600/80 text-white flex items-center justify-center cursor-pointer"
                >
                  <Trash2 size={17} />
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleClose();
                }}
                aria-label="Close status viewer"
                className="min-w-[40px] min-h-[40px] rounded-full bg-[#1F1F23] hover:bg-[#2A2A30] text-white flex items-center justify-center cursor-pointer"
              >
                <X size={21} />
              </button>
            </div>
          </div>

          {deleteError && (
            <p className="rounded-lg bg-red-600/90 px-3 py-1.5 text-xs font-semibold text-white text-center">
              {deleteError}
            </p>
          )}
        </div>

        {/* Main Media Area (Tap left = Prev, Tap right = Next, Long-press = Reshare Sheet) */}
        <div
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!isStatusCreator) setReshareSheetOpen(true);
          }}
          className="flex-1 relative flex items-center justify-center overflow-hidden w-full cursor-pointer touch-manipulation bg-[#0B0B0F]"
        >
          {currentItem.mediaType === 'photo' ? (
            <img
              key={currentItem.id}
              ref={photoImgRef}
              src={currentItem.mediaUrl}
              alt={currentItem.caption || `${currentGroup.user.fullName}'s status`}
              draggable={false}
              className="w-full h-full object-contain"
            />
          ) : (
            <video
              key={currentItem.id}
              ref={videoRef}
              src={currentItem.mediaUrl}
              playsInline
              autoPlay
              muted={muted}
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) setVideoDurationMs(dur * 1000);
              }}
              onTimeUpdate={(e) => {
                const vid = e.currentTarget;
                const durMs =
                  Number.isFinite(vid.duration) && vid.duration > 0
                    ? vid.duration * 1000
                    : videoDurationMs;
                if (durMs > 0) setProgress(Math.min(100, ((vid.currentTime * 1000) / durMs) * 100));
              }}
              onEnded={goNext}
              className="w-full h-full object-contain"
            />
          )}

          {/* Viewer's sent emoji/sticker reaction indicator (VIEW B only) */}
          {!isStatusCreator && sentReactionMap[currentItem.id] && (
            <div className="absolute top-3 left-4 z-20 inline-flex items-center gap-1.5 rounded-full bg-black/65 border border-[#A855F7]/60 px-3 py-1 backdrop-blur-xs pointer-events-none">
              <span className="text-base leading-none">{sentReactionMap[currentItem.id].emoji}</span>
              {sentReactionMap[currentItem.id].label && (
                <span className="text-[11px] font-bold text-[#E9D5FF]">
                  {sentReactionMap[currentItem.id].label}
                </span>
              )}
            </div>
          )}

          {/* Caption Overlay — only show on photo/video statuses with a separate caption, NEVER duplicate text status */}
          {!currentItem.isTextStatus && currentItem.caption && (
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[#0B0B0F]/95 via-[#0B0B0F]/60 to-transparent px-5 pt-10 pb-4 text-center pointer-events-none">
              <p className="text-sm sm:text-base font-medium text-white leading-relaxed drop-shadow-sm">
                {currentItem.caption}
              </p>
            </div>
          )}
        </div>

        {/* Bottom Dock: WhatsApp-style Reply + Like + Sticker + Reshare */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          className="bg-[#0B0B0F] border-t border-[#1F1F23] px-3 pt-2.5 pb-3 pb-safe space-y-2.5 shrink-0 z-30"
        >
          {/* Action Quick Row: My Status = Viewed by only; Others = Like + Reshare */}
          <div className="flex items-center justify-between gap-2 px-1">
            {isStatusCreator ? (
              <div className="w-full flex items-center justify-center">
                <button
                  type="button"
                  onClick={handleOpenViewers}
                  className="min-h-[38px] px-4 rounded-xl bg-[#1F1F23] hover:bg-[#2A2A30] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronUp size={15} />
                  <Eye size={14} className="text-[#A855F7]" />
                  <span className="tabular-nums">Viewed by {viewersTotal}</span>
                  {likesCount > 0 && (
                    <span className="inline-flex items-center gap-1 pl-1.5 ml-1 border-l border-[#3A3A44] text-[#C4B5FD] tabular-nums">
                      <Heart size={13} className="fill-[#A855F7] text-[#A855F7]" />
                      <span>{likesCount}</span>
                    </span>
                  )}
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={(e) => void handleToggleLike(e)}
                  aria-label={isLiked ? 'Unlike status' : 'Like status'}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isLiked
                      ? 'bg-[#7C3AED]/25 border border-[#A855F7]/60 text-white'
                      : 'bg-[#1F1F23] text-zinc-200 hover:bg-[#2A2A30]'
                  }`}
                >
                  <Heart
                    size={16}
                    className={isLiked ? 'fill-[#A855F7] text-[#A855F7]' : 'text-zinc-200'}
                  />
                  {!isLiked && <span>Like</span>}
                </button>

                <button
                  type="button"
                  onClick={() => setReshareSheetOpen(true)}
                  className="min-h-[36px] px-3 rounded-xl bg-[#1F1F23] hover:bg-[#2A2A30] text-[#A855F7] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Repeat2 size={15} />
                  <span>Reshare</span>
                </button>
              </>
            )}
          </div>

          {/* Emoji & Sticker Quick Picker */}
          {showPicker && !isStatusCreator && (
            <div className="rounded-2xl bg-[#1F1F23] border border-[#2A2A30] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-1 overflow-x-auto no-scrollbar">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    disabled={sendingReply}
                      onClick={() =>
                        void sendStatusReplyPayload(currentGroup.user, {
                          text: em,
                          replyKind: 'emoji',
                          keepViewerOpen: true,
                        })
                      }
                      className="w-10 h-10 rounded-xl hover:bg-[#2A2A30] text-xl flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {CAMPUS_STICKERS.map((stk) => (
                    <button
                      key={stk.id}
                      type="button"
                      disabled={sendingReply}
                      onClick={() =>
                        void sendStatusReplyPayload(currentGroup.user, {
                          text: stk.emoji,
                          replyKind: 'sticker',
                          stickerEmoji: stk.emoji,
                          stickerLabel: stk.label,
                          keepViewerOpen: true,
                        })
                      }
                      className="rounded-xl bg-[#2A2A30] hover:bg-[#7C3AED] p-2.5 flex flex-col items-center gap-1 transition-colors cursor-pointer"
                    >
                      <span className="text-2xl">{stk.emoji}</span>
                      <span className="text-[10px] font-bold text-white/90 truncate">{stk.label}</span>
                    </button>
                  ))}
                </div>
              </div>
          )}

          {/* Reply Composer (Hidden on own status) */}
          {!isStatusCreator && (
            <form onSubmit={handleSubmitReply} className="flex items-center gap-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handlePhotoSelected}
              />
              <button
                type="button"
                onClick={() => setShowPicker((p) => !p)}
                aria-label="Emoji and stickers"
                className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                  showPicker ? 'bg-[#7C3AED] text-white' : 'bg-[#1F1F23] text-[#A855F7]'
                }`}
              >
                <Smile size={20} />
              </button>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                aria-label="Reply with photo"
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#1F1F23] text-[#A855F7] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ImagePlus size={19} />
              </button>

              <input
                type="text"
                value={replyText}
                onFocus={() => setReplyFocused(true)}
                onBlur={() => setReplyFocused(false)}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Reply to ${currentGroup.user.fullName}...`}
                className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-[#1F1F23] border border-[#2A2A30] text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#A855F7]"
              />

              <button
                type="button"
                onClick={(e) => void handleToggleLike(e)}
                aria-label="Like status"
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#1F1F23] text-[#A855F7] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Heart size={20} fill={isLiked ? '#A855F7' : 'none'} />
              </button>

              <button
                type="submit"
                disabled={sendingReply || !replyText.trim()}
                aria-label="Send reply"
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Send size={18} />
              </button>
            </form>
          )}
        </div>

        {/* Reshare Bottom Sheet (Only for other people's statuses) */}
        {reshareSheetOpen && !isStatusCreator && (
          <div
            onClick={() => setReshareSheetOpen(false)}
            className="absolute inset-0 z-40 bg-black/65 flex items-end"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-[#1F1F23] border-t border-[#2A2A30] rounded-t-3xl p-4 space-y-2"
            >
              <div className="w-10 h-1 rounded-full bg-zinc-600 mx-auto mb-2" />
              <button
                type="button"
                disabled={resharing}
                onClick={() => void handleReshareToMyStatus()}
                className="w-full min-h-[52px] px-4 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Repeat2 size={18} />
                <span>{resharing ? 'Resharing...' : 'Reshare to My Status'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleOpenForwardList()}
                className="w-full min-h-[52px] px-4 rounded-2xl bg-[#2A2A30] hover:bg-[#34343C] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Share2 size={18} className="text-[#A855F7]" />
                <span>Forward to Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setReshareSheetOpen(false)}
                className="w-full min-h-[44px] rounded-xl text-zinc-400 text-sm font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Forward to Chat Sheet (Recent Chats + Following + Live Search) */}
        {forwardOpen && (
          <div
            onClick={() => setForwardOpen(false)}
            className="absolute inset-0 z-40 bg-black/65 flex items-end"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-[#1F1F23] border-t border-[#2A2A30] rounded-t-3xl max-h-[75%] flex flex-col"
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#2A2A30]">
                <h2 className="text-sm font-bold text-white">Forward Status to Chat</h2>
                <button
                  type="button"
                  onClick={() => setForwardOpen(false)}
                  aria-label="Close forward sheet"
                  className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-zinc-300 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="px-3 pt-3 pb-2 border-b border-[#2A2A30]">
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
                  />
                  <input
                    type="search"
                    value={forwardSearchQuery}
                    onChange={(e) => setForwardSearchQuery(e.target.value)}
                    placeholder="Search people..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#2A2A30] border border-[#3A3A44] text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#A855F7]"
                  />
                </div>
              </div>
              <div className="overflow-y-auto p-3 space-y-1.5 flex-1">
                {forwardSearchQuery.trim() ? (
                  forwardSearching ? (
                    <p className="py-8 text-center text-xs text-zinc-400">Searching...</p>
                  ) : forwardSearchResults.length === 0 ? (
                    <p className="py-8 text-center text-xs text-zinc-400">No people found.</p>
                  ) : (
                    forwardSearchResults.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        disabled={sendingReply}
                        onClick={() =>
                          void sendStatusReplyPayload(target, {
                            text:
                              currentItem.caption || `Shared ${currentGroup.user.fullName}'s status`,
                            replyKind: 'text',
                            isForward: true,
                          })
                        }
                        className="w-full p-2.5 rounded-xl bg-[#2A2A30] hover:bg-[#7C3AED] disabled:opacity-50 flex items-center gap-3 text-left transition-colors cursor-pointer"
                      >
                        <Avatar src={target.profilePhoto} alt={target.fullName} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-white truncate">{target.fullName}</p>
                          <p className="text-xs text-zinc-300 truncate">@{target.nickname}</p>
                        </div>
                        <Send size={16} className="text-[#A855F7] shrink-0" />
                      </button>
                    ))
                  )
                ) : forwardLoading ? (
                  <p className="py-8 text-center text-xs text-zinc-400">Loading people...</p>
                ) : forwardTargets.length === 0 ? (
                  <p className="py-8 text-center text-xs text-zinc-400">
                    No chats or following yet. Use search above to find someone.
                  </p>
                ) : (
                  forwardTargets.map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      disabled={sendingReply}
                      onClick={() =>
                        void sendStatusReplyPayload(target, {
                          text:
                            currentItem.caption || `Shared ${currentGroup.user.fullName}'s status`,
                          replyKind: 'text',
                          isForward: true,
                        })
                      }
                      className="w-full p-2.5 rounded-xl bg-[#2A2A30] hover:bg-[#7C3AED] disabled:opacity-50 flex items-center gap-3 text-left transition-colors cursor-pointer"
                    >
                      <Avatar src={target.profilePhoto} alt={target.fullName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate">{target.fullName}</p>
                        <p className="text-xs text-zinc-300 truncate">@{target.nickname}</p>
                      </div>
                      <Send size={16} className="text-[#A855F7] shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Creator-only Viewers Bottom Sheet */}
        {showViewers && isStatusCreator && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-40 bg-[#1F1F23] rounded-t-3xl border-t border-[#2A2A30] max-h-[68%] flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#2A2A30]">
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <Eye size={17} className="text-[#A855F7]" />
                  <h2 className="font-display text-base font-bold text-white tabular-nums">
                    Viewed by {viewersTotal}
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#C4B5FD] bg-[#2A2A30] px-2.5 py-1 rounded-lg tabular-nums">
                  <Heart size={13} className="fill-[#A855F7] text-[#A855F7]" />
                  <span>Liked by {likesCount}</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowViewers(false)}
                aria-label="Close viewers list"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-zinc-300 hover:bg-[#2A2A30] cursor-pointer"
              >
                <X size={19} />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-[#2A2A30]">
              {viewersLoading ? (
                <p className="p-8 text-center text-sm text-zinc-400">Loading viewers...</p>
              ) : viewersError ? (
                <div className="p-6 text-center space-y-3">
                  <p className="text-sm text-zinc-300">{viewersError}</p>
                  <button
                    type="button"
                    onClick={() => void loadViewers(currentItem.id, 0, false)}
                    className="min-h-[40px] px-4 rounded-xl bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                  >
                    Tap to retry
                  </button>
                </div>
              ) : viewers.length === 0 ? (
                <p className="p-8 text-center text-sm text-zinc-400">No views yet</p>
              ) : (
                <>
                  {viewers.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => {
                        const targetUserId = entry.id;
                        setShowViewers(false);
                        handleClose();
                        onOpenProfile(targetUserId);
                      }}
                      className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#2A2A30] cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0 shrink-0 max-w-[52%]">
                        <Avatar src={entry.profilePhoto} alt={entry.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {entry.fullName}
                          </p>
                          <p className="text-xs text-zinc-400 truncate">
                            {formatRelativeTime(entry.viewedAt)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 min-w-0 max-w-[48%]">
                        {(entry.liked || entry.reshared) && (
                          <div className="flex items-center gap-2 shrink-0">
                            {entry.liked && (
                              <span
                                aria-label="Liked your status"
                                className="inline-flex items-center justify-center"
                              >
                                <Heart
                                  size={16}
                                  className="fill-[#A855F7] text-[#A855F7]"
                                />
                              </span>
                            )}
                            {entry.reshared && (
                              <span
                                aria-label="Reshared your status"
                                className="inline-flex items-center gap-1 rounded-md bg-[#7C3AED]/25 px-1.5 py-0.5 text-[11px] font-bold text-[#C4B5FD]"
                              >
                                <Repeat2 size={13} className="text-[#A855F7]" />
                                <span>Reshared</span>
                              </span>
                            )}
                          </div>
                        )}
                        {entry.replyText && (
                          <p
                            title={entry.replyText}
                            className="text-xs font-medium text-zinc-200 bg-[#2A2A30] rounded-lg px-2 py-1 max-w-full truncate"
                          >
                            {entry.replyKind === 'photo'
                              ? entry.replyText === 'Photo'
                                ? '📷 Photo'
                                : `📷 ${entry.replyText}`
                              : entry.replyText}
                          </p>
                        )}
                      </div>
                    </button>
                  ))}

                  {viewersHasMore && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        disabled={viewersLoadingMore}
                        onClick={() => void loadViewers(currentItem.id, viewers.length, true)}
                        className="min-h-[40px] px-4 rounded-xl border border-[#3A3A44] text-xs font-semibold text-[#A855F7] hover:bg-[#2A2A30] disabled:opacity-60 cursor-pointer"
                      >
                        {viewersLoadingMore ? 'Loading...' : 'Load more'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
