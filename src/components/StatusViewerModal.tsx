import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { ChevronUp, Eye, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { StatusViewer, UserStatusGroup } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { setFeedVideosSuspended } from './MediaViewer';

interface StatusViewerModalProps {
  groups: UserStatusGroup[];
  initialUserId: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  token: string;
  onClose: () => void;
  onStatusViewed: (statusId: string) => void;
  onStatusDeleted: (statusId: string) => void;
  onOpenProfile: (userId: string) => void;
}

const PHOTO_DURATION_MS = 5000;
const FALLBACK_VIDEO_DURATION_MS = 15000;

function computeInitialIndices(groups: UserStatusGroup[], initialUserId: string) {
  const foundIdx = groups.findIndex((g) => g.user.id === initialUserId);
  const startGroupIdx = foundIdx >= 0 ? foundIdx : 0;
  const targetGroup = groups[startGroupIdx];
  const firstUnviewedIdx = targetGroup
    ? targetGroup.items.findIndex((item) => !item.viewedByMe)
    : -1;
  return {
    groupIndex: startGroupIdx,
    itemIndex: firstUnviewedIdx >= 0 ? firstUnviewedIdx : 0,
  };
}

export function StatusViewerModal({
  groups,
  initialUserId,
  currentUserId,
  token,
  onClose,
  onStatusViewed,
  onStatusDeleted,
  onOpenProfile,
}: StatusViewerModalProps) {
  const initialPos = computeInitialIndices(groups, initialUserId);
  const [groupIndex, setGroupIndex] = useState(initialPos.groupIndex);
  const [itemIndex, setItemIndex] = useState(initialPos.itemIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [videoDurationMs, setVideoDurationMs] = useState(FALLBACK_VIDEO_DURATION_MS);

  // Creator-only Viewers sheet state
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<StatusViewer[]>([]);
  const [viewersTotal, setViewersTotal] = useState(0);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersLoadingMore, setViewersLoadingMore] = useState(false);
  const [viewersHasMore, setViewersHasMore] = useState(false);
  const [viewersError, setViewersError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewedSetRef = useRef<Set<string>>(new Set());
  const holdTimerRef = useRef<number | null>(null);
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
    stopAndResetVideo();
    setFeedVideosSuspended(false);
    onClose();
  }, [onClose, stopAndResetVideo]);

  useEffect(() => {
    setFeedVideosSuspended(true);
    return () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      stopAndResetVideo();
      setFeedVideosSuspended(false);
    };
  }, [stopAndResetVideo]);

  const currentGroup = groups.length > 0 ? groups[Math.min(groupIndex, groups.length - 1)] : null;
  const currentItem =
    currentGroup && currentGroup.items.length > 0
      ? currentGroup.items[Math.min(itemIndex, currentGroup.items.length - 1)]
      : null;

  const isStatusCreator = Boolean(currentItem && currentItem.userId === currentUserId);
  const effectivelyPaused = paused || showViewers;

  // Reset viewer list when changing status slide
  useEffect(() => {
    setShowViewers(false);
    setViewers([]);
    setViewersHasMore(false);
    setViewersError('');
    setDeleteError('');
    if (currentItem) {
      setViewersTotal(currentItem.viewsCount);
    }
  }, [currentItem?.id]);

  const goNext = useCallback(() => {
    stopAndResetVideo();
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
    if (groupIndex + 1 < groups.length) {
      setGroupIndex((g) => g + 1);
      setItemIndex(0);
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    handleClose();
  }, [currentGroup, itemIndex, groupIndex, groups.length, handleClose, stopAndResetVideo]);

  const goPrev = useCallback(() => {
    stopAndResetVideo();
    if (itemIndex > 0) {
      setItemIndex((i) => i - 1);
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((g) => g - 1);
      setItemIndex(Math.max(0, (prevGroup?.items.length ?? 1) - 1));
      setProgress(0);
      setVideoDurationMs(FALLBACK_VIDEO_DURATION_MS);
      return;
    }
    setProgress(0);
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }
  }, [itemIndex, groupIndex, groups, stopAndResetVideo]);

  // Record view (creator is excluded both client-side and server-side)
  useEffect(() => {
    if (!currentItem) return;
    if (currentItem.userId !== currentUserId && !viewedSetRef.current.has(currentItem.id)) {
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
  }, [currentItem, currentUserId, token, onStatusViewed]);

  // Smooth progress timer for photos; video drives via timeupdate / ended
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

  // Sync video playback cleanly with pause/mute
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

  // Keyboard navigation
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (showViewers) {
          setShowViewers(false);
        } else {
          handleClose();
        }
      } else if (!showViewers && e.key === 'ArrowRight') {
        goNext();
      } else if (!showViewers && e.key === 'ArrowLeft') {
        goPrev();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClose, goNext, goPrev, showViewers]);

  const loadViewers = useCallback(
    async (statusId: string, offset: number, append: boolean) => {
      if (append) {
        setViewersLoadingMore(true);
      } else {
        setViewersLoading(true);
      }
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
          setViewersTotal(data.totalViews);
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

  // Strictly ONLY the status creator can delete their own status (no owner override)
  const canDelete = currentItem.userId === currentUserId;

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
        const deletedId = currentItem.id;
        onStatusDeleted(deletedId);
        if (currentGroup.items.length <= 1 && groups.length <= 1) {
          handleClose();
        } else if (itemIndex + 1 < currentGroup.items.length) {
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
    if (showViewers) return;
    wasHeldRef.current = false;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      wasHeldRef.current = true;
      setPaused(true);
    }, 180);
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (showViewers) return;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (wasHeldRef.current) {
      wasHeldRef.current = false;
      setPaused(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    if (clickX < rect.width * 0.34) {
      goPrev();
    } else {
      goNext();
    }
  }

  function handlePointerCancel() {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    wasHeldRef.current = false;
    setPaused(false);
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`${currentGroup.user.fullName}'s Status`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl h-full sm:h-[92vh] sm:rounded-3xl overflow-hidden bg-black flex flex-col"
      >
        {/* Top Progress Bars + Author Header */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          className="absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/80 via-black/45 to-transparent pt-3 pb-6 px-3 sm:px-5 space-y-3"
        >
          {/* Progress Segments */}
          <div className="flex items-center gap-1.5 w-full">
            {currentGroup.items.map((item, idx) => {
              const fillPct =
                idx < itemIndex ? 100 : idx === itemIndex ? Math.min(100, Math.max(0, progress)) : 0;
              return (
                <div
                  key={item.id}
                  className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden"
                >
                  <div
                    className="h-full bg-white transition-none"
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              );
            })}
          </div>

          {/* Author Row & Action Buttons */}
          <div className="flex items-center justify-between gap-3 w-full">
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
                  <span className="text-sm font-semibold text-white truncate">
                    {currentGroup.user.fullName}
                  </span>
                  <span className="text-xs text-white/70 shrink-0">
                    {formatRelativeTime(currentItem.createdAt)}
                  </span>
                </div>
                <p className="text-[11px] text-white/75 truncate">
                  @{currentGroup.user.nickname}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {isStatusCreator ? (
                <button
                  type="button"
                  onClick={handleOpenViewers}
                  aria-label={`Viewed by ${viewersTotal}`}
                  className="min-h-[38px] px-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 tabular-nums cursor-pointer"
                >
                  <Eye size={15} />
                  <span>{viewersTotal}</span>
                </button>
              ) : (
                <span
                  aria-label={`${currentItem.viewsCount} views`}
                  className="min-h-[34px] px-2.5 rounded-full bg-white/10 text-white/85 text-xs font-medium inline-flex items-center gap-1 tabular-nums"
                >
                  <Eye size={13} />
                  <span>{currentItem.viewsCount}</span>
                </span>
              )}

              {currentItem.mediaType === 'video' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMuted((m) => !m);
                  }}
                  aria-label={muted ? 'Unmute status video' : 'Mute status video'}
                  className="min-w-[38px] min-h-[38px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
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
                  className="min-w-[38px] min-h-[38px] rounded-full bg-white/15 hover:bg-red-600/80 text-white flex items-center justify-center cursor-pointer"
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
                className="min-w-[40px] min-h-[40px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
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

        {/* Main Media Area (Tap left = Back, Tap right = Next, Hold = Pause) */}
        <div
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          className="flex-1 relative flex items-center justify-center overflow-hidden w-full cursor-pointer touch-manipulation"
        >
          {currentItem.mediaType === 'photo' ? (
            <img
              key={currentItem.id}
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
                if (Number.isFinite(dur) && dur > 0) {
                  setVideoDurationMs(dur * 1000);
                }
              }}
              onTimeUpdate={(e) => {
                const vid = e.currentTarget;
                const durMs =
                  Number.isFinite(vid.duration) && vid.duration > 0
                    ? vid.duration * 1000
                    : videoDurationMs;
                if (durMs > 0) {
                  setProgress(Math.min(100, ((vid.currentTime * 1000) / durMs) * 100));
                }
              }}
              onEnded={goNext}
              className="w-full h-full object-contain"
            />
          )}

          {/* Caption Overlay */}
          {currentItem.caption && (
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-5 pt-10 pb-14 text-center pointer-events-none">
              <p className="text-sm sm:text-base font-medium text-white leading-relaxed drop-shadow-sm">
                {currentItem.caption}
              </p>
            </div>
          )}

          {/* Creator-only Bottom Pill to Open Viewers */}
          {isStatusCreator && !showViewers && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={handleOpenViewers}
              className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-30 min-h-[38px] px-4 rounded-full bg-black/65 hover:bg-black/80 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-xs cursor-pointer"
            >
              <ChevronUp size={15} />
              <Eye size={14} />
              <span className="tabular-nums">Viewed by {viewersTotal}</span>
            </button>
          )}
        </div>

        {/* Creator-only Viewers Bottom Sheet */}
        {showViewers && isStatusCreator && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-40 bg-white dark:bg-[#161221] rounded-t-3xl border-t border-[#EDE9FE] dark:border-[#2C2342] max-h-[68%] flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
              <div className="flex items-center gap-2">
                <Eye size={17} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                <h2 className="font-display text-base font-bold text-[#111111] dark:text-white tabular-nums">
                  Viewed by {viewersTotal}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowViewers(false)}
                aria-label="Close viewers list"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={19} />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-[#F3EEFF] dark:divide-[#262038]">
              {viewersLoading ? (
                <div className="p-4 space-y-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 animate-pulse">
                      <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35]" />
                        <div className="h-3 w-20 rounded bg-zinc-200 dark:bg-[#241D35]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : viewersError ? (
                <div className="p-6 text-center space-y-3">
                  <p className="text-sm text-[#5B4B75] dark:text-[#B8AECB]">{viewersError}</p>
                  <button
                    type="button"
                    onClick={() => void loadViewers(currentItem.id, 0, false)}
                    className="min-h-[40px] px-4 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
                  >
                    Tap to retry
                  </button>
                </div>
              ) : viewers.length === 0 ? (
                <p className="p-8 text-center text-sm text-[#5B4B75] dark:text-[#B8AECB]">
                  No views yet
                </p>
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
                      className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FAF8FF] dark:hover:bg-[#1E1633] cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          src={entry.profilePhoto}
                          alt={entry.fullName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">
                            {entry.fullName}
                          </p>
                          <p className="text-xs text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                            @{entry.nickname}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs text-[#6B5F7A] dark:text-[#B8AECB] shrink-0">
                        {formatRelativeTime(entry.viewedAt)}
                      </span>
                    </button>
                  ))}

                  {viewersHasMore && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        disabled={viewersLoadingMore}
                        onClick={() => void loadViewers(currentItem.id, viewers.length, true)}
                        className="min-h-[40px] px-4 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-60 cursor-pointer"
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

