import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatDuration } from '../utils/time';

interface ProgressiveImageProps {
  src: string;
  alt: string;
  className?: string;
  containerClassName?: string;
  eager?: boolean;
  draggable?: boolean;
  onError?: () => void;
}

export function ProgressiveImage({
  src,
  alt,
  className = '',
  containerClassName = '',
  eager = false,
  draggable = false,
  onError,
}: ProgressiveImageProps) {
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
  }, [src]);

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-[#EFE9FE] via-[#E5DCFA] to-[#DDD6FE] dark:from-[#1B1628] dark:via-[#221B33] dark:to-[#161221] ${containerClassName}`}
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-[#E9D5FF]/70 via-[#F3E8FF]/60 to-[#DDD6FE]/70 dark:from-[#2A2042]/70 dark:via-[#1E1730]/60 dark:to-[#31244D]/70 blur-md scale-105 animate-pulse pointer-events-none"
        />
      )}
      <img
        src={src}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={draggable}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(true);
          onError?.();
        }}
        className={`transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
      />
    </div>
  );
}

interface SwipeablePhotoGalleryProps {
  images: string[];
  altPrefix?: string;
  compact?: boolean;
  roundedClass?: string;
  aspectClass?: string;
  onOpenFullscreen?: (index: number) => void;
}

export function SwipeablePhotoGallery({
  images,
  altPrefix = 'Post photo',
  compact = false,
  roundedClass = '',
  aspectClass = '',
  onOpenFullscreen,
}: SwipeablePhotoGalleryProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [failedIndices, setFailedIndices] = useState<Record<number, boolean>>({});
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const pointerActiveRef = useRef(false);

  const count = images.length;
  const safeIndex = Math.min(activeIndex, Math.max(0, count - 1));

  useEffect(() => {
    if (activeIndex >= count && count > 0) {
      setActiveIndex(count - 1);
    }
  }, [activeIndex, count]);

  if (count === 0) return null;

  function beginDrag(x: number, y: number) {
    startXRef.current = x;
    startYRef.current = y;
    movedRef.current = false;
  }

  function moveDrag(x: number, y: number) {
    if (startXRef.current === null || startYRef.current === null || count <= 1) return;
    const dx = x - startXRef.current;
    const dy = y - startYRef.current;
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
      movedRef.current = true;
      setDragOffset(Math.max(-160, Math.min(160, dx)));
    }
  }

  function finishDrag() {
    if (startXRef.current === null) return;
    const dx = dragOffset;
    startXRef.current = null;
    startYRef.current = null;
    setDragOffset(0);

    if (movedRef.current && count > 1) {
      if (dx <= -45 && safeIndex < count - 1) {
        setActiveIndex(safeIndex + 1);
      } else if (dx >= 45 && safeIndex > 0) {
        setActiveIndex(safeIndex - 1);
      }
    }
  }

  return (
    <div className={`relative select-none overflow-hidden ${roundedClass}`}>
      {/* Slides Track */}
      <div
        onTouchStart={(e) => beginDrag(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchMove={(e) => moveDrag(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchEnd={finishDrag}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') return;
          pointerActiveRef.current = true;
          beginDrag(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!pointerActiveRef.current || e.pointerType === 'touch') return;
          moveDrag(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (!pointerActiveRef.current || e.pointerType === 'touch') return;
          pointerActiveRef.current = false;
          finishDrag();
        }}
        onPointerCancel={() => {
          pointerActiveRef.current = false;
          finishDrag();
        }}
        className="w-full overflow-hidden touch-pan-y"
      >
        <div
          className="flex transition-transform duration-200 ease-out"
          style={{
            transform: `translateX(calc(-${safeIndex * 100}% + ${dragOffset}px))`,
          }}
        >
          {images.map((src, idx) => (
            <div key={`${src}-${idx}`} className="w-full shrink-0 flex items-center justify-center bg-[#FAF8FF] dark:bg-[#100D1A]">
              {failedIndices[idx] ? (
                <div className="py-12 px-4 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
                  Photo unavailable
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (movedRef.current) return;
                    onOpenFullscreen?.(idx);
                  }}
                  aria-label={`View photo ${idx + 1} of ${count}`}
                  className="w-full block cursor-pointer focus:outline-none"
                >
                  <ProgressiveImage
                    src={src}
                    alt={`${altPrefix}${count > 1 ? ` (${idx + 1} of ${count})` : ''}`}
                    draggable={false}
                    onError={() => setFailedIndices((prev) => ({ ...prev, [idx]: true }))}
                    containerClassName={`w-full ${aspectClass}`}
                    className={`w-full object-cover block ${
                      aspectClass
                        ? 'h-full'
                        : compact
                          ? 'max-h-56 sm:max-h-64'
                          : 'max-h-[520px]'
                    }`}
                  />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Top-Right Counter Badge (1/N) */}
      {count > 1 && (
        <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-black/65 text-white text-[11px] font-bold tabular-nums pointer-events-none">
          {safeIndex + 1}/{count}
        </div>
      )}

      {/* Prev / Next Arrows on Desktop or Multi-photo */}
      {count > 1 && safeIndex > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveIndex((i) => Math.max(0, i - 1));
          }}
          aria-label="Previous photo"
          className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <ChevronLeft size={18} />
        </button>
      )}
      {count > 1 && safeIndex < count - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveIndex((i) => Math.min(count - 1, i + 1));
          }}
          aria-label="Next photo"
          className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <ChevronRight size={18} />
        </button>
      )}

      {/* Indicator Dots */}
      {count > 1 && (
        <div
          className="flex items-center justify-center gap-1.5 py-2 bg-white/90 dark:bg-[#161221]/90"
          aria-label="Photo slide indicator"
        >
          {images.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIndex(idx);
              }}
              aria-label={`Go to photo ${idx + 1}`}
              aria-current={idx === safeIndex ? 'true' : undefined}
              className={`h-2 rounded-full transition-all cursor-pointer ${
                idx === safeIndex
                  ? 'w-5 bg-[#6D28D9] dark:bg-[#A78BFA]'
                  : 'w-2 bg-[#DDD6FE] dark:bg-[#3F3557]'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface FullscreenMediaModalProps {
  images: string[] | null;
  initialIndex?: number;
  onClose: () => void;
}

export function FullscreenMediaModal({
  images,
  initialIndex = 0,
  onClose,
}: FullscreenMediaModalProps) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });

  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const count = images?.length ?? 0;

  const resetZoom = useCallback(() => {
    setScale(1);
    setTranslate({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    setCurrentIndex(Math.min(Math.max(0, initialIndex), Math.max(0, count - 1)));
    resetZoom();
  }, [initialIndex, count, images, resetZoom]);

  useEffect(() => {
    if (!images || images.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && count > 1) {
        setCurrentIndex((i) => Math.min(count - 1, i + 1));
        resetZoom();
      } else if (e.key === 'ArrowLeft' && count > 1) {
        setCurrentIndex((i) => Math.max(0, i - 1));
        resetZoom();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [images, count, onClose, resetZoom]);

  if (!images || images.length === 0) return null;

  const safeIndex = Math.min(currentIndex, images.length - 1);
  const activeUrl = images[safeIndex];

  function getTouchDistance(t1: { clientX: number; clientY: number }, t2: { clientX: number; clientY: number }) {
    return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
  }

  function handleTouchStart(e: ReactTouchEvent) {
    if (e.touches.length === 2) {
      swipeStartRef.current = null;
      panStartRef.current = null;
      pinchStartDistRef.current = getTouchDistance(e.touches[0], e.touches[1]);
      pinchStartScaleRef.current = scale;
      return;
    }

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      if (scale > 1.05) {
        panStartRef.current = {
          x: touch.clientX,
          y: touch.clientY,
          tx: translate.x,
          ty: translate.y,
        };
      } else {
        swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
      }
    }
  }

  function handleTouchMove(e: ReactTouchEvent) {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const nextScale = Math.min(4, Math.max(1, pinchStartScaleRef.current * (dist / pinchStartDistRef.current)));
      setScale(nextScale);
      if (nextScale <= 1.02) {
        setTranslate({ x: 0, y: 0 });
      }
      return;
    }

    if (e.touches.length === 1 && panStartRef.current && scale > 1.05) {
      const touch = e.touches[0];
      const dx = touch.clientX - panStartRef.current.x;
      const dy = touch.clientY - panStartRef.current.y;
      setTranslate({
        x: Math.max(-220, Math.min(220, panStartRef.current.tx + dx)),
        y: Math.max(-220, Math.min(220, panStartRef.current.ty + dy)),
      });
    }
  }

  function handleTouchEnd(e: ReactTouchEvent) {
    if (pinchStartDistRef.current && e.touches.length < 2) {
      pinchStartDistRef.current = null;
      if (scale <= 1.05) {
        resetZoom();
      }
      return;
    }

    if (swipeStartRef.current && e.changedTouches.length === 1 && scale <= 1.05) {
      const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
      const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
      swipeStartRef.current = null;

      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) && count > 1) {
        if (dx < 0 && safeIndex < count - 1) {
          setCurrentIndex(safeIndex + 1);
          resetZoom();
        } else if (dx > 0 && safeIndex > 0) {
          setCurrentIndex(safeIndex - 1);
          resetZoom();
        }
        return;
      }

      // Double-tap zoom toggle
      const now = Date.now();
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && now - lastTapRef.current < 280) {
        if (scale > 1.05) {
          resetZoom();
        } else {
          setScale(2.2);
        }
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    }

    panStartRef.current = null;
  }

  function handlePointerDown(e: ReactPointerEvent) {
    if (e.pointerType === 'touch') return;
    if (scale > 1.05) {
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: translate.x,
        ty: translate.y,
      };
    } else {
      swipeStartRef.current = { x: e.clientX, y: e.clientY };
    }
  }

  function handlePointerMove(e: ReactPointerEvent) {
    if (e.pointerType === 'touch' || !panStartRef.current || scale <= 1.05) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setTranslate({
      x: Math.max(-220, Math.min(220, panStartRef.current.tx + dx)),
      y: Math.max(-220, Math.min(220, panStartRef.current.ty + dy)),
    });
  }

  function handlePointerUp(e: ReactPointerEvent) {
    if (e.pointerType === 'touch') return;
    if (swipeStartRef.current && scale <= 1.05 && count > 1) {
      const dx = e.clientX - swipeStartRef.current.x;
      const dy = e.clientY - swipeStartRef.current.y;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0 && safeIndex < count - 1) {
          setCurrentIndex(safeIndex + 1);
          resetZoom();
        } else if (dx > 0 && safeIndex > 0) {
          setCurrentIndex(safeIndex - 1);
          resetZoom();
        }
      }
    }
    swipeStartRef.current = null;
    panStartRef.current = null;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen photo viewer"
    >
      {/* Top Bar: Counter, Zoom Controls, Close X */}
      <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/80 to-transparent z-20">
        <div className="text-xs font-bold text-white tabular-nums">
          {count > 1 ? `${safeIndex + 1} / ${count}` : 'Photo'}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = Math.max(1, Number((scale - 0.5).toFixed(1)));
              setScale(next);
              if (next <= 1) setTranslate({ x: 0, y: 0 });
            }}
            disabled={scale <= 1}
            aria-label="Zoom out"
            className="min-w-[38px] min-h-[38px] rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer"
          >
            <ZoomOut size={17} />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            aria-label="Reset zoom"
            className="px-2.5 min-h-[38px] rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold tabular-nums cursor-pointer"
          >
            {scale.toFixed(1)}x
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(4, Number((s + 0.5).toFixed(1))))}
            disabled={scale >= 4}
            aria-label="Zoom in"
            className="min-w-[38px] min-h-[38px] rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer"
          >
            <ZoomIn size={17} />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo"
            className="ml-2 min-w-[44px] min-h-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X size={22} />
          </button>
        </div>
      </div>

      {/* Main Zoomable Image Canvas */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden touch-none px-2"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => {
          if (scale > 1.05) {
            resetZoom();
          } else {
            setScale(2.2);
          }
        }}
      >
        <img
          src={activeUrl}
          alt={`Photo ${safeIndex + 1} of ${count}`}
          draggable={false}
          style={{
            transform: `translate3d(${translate.x}px, ${translate.y}px, 0) scale(${scale})`,
          }}
          className="max-w-full max-h-[82vh] object-contain transition-transform duration-100 ease-out"
        />

        {count > 1 && safeIndex > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCurrentIndex((i) => Math.max(0, i - 1));
              resetZoom();
            }}
            aria-label="Previous photo"
            className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft size={24} />
          </button>
        )}

        {count > 1 && safeIndex < count - 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCurrentIndex((i) => Math.min(count - 1, i + 1));
              resetZoom();
            }}
            aria-label="Next photo"
            className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      {/* Bottom Indicator Dots + Pinch Tip */}
      <div className="py-4 flex flex-col items-center gap-2 bg-gradient-to-t from-black/80 to-transparent">
        {count > 1 && (
          <div className="flex items-center justify-center gap-2">
            {images.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setCurrentIndex(idx);
                  resetZoom();
                }}
                aria-label={`View photo ${idx + 1}`}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  idx === safeIndex ? 'w-6 bg-[#A78BFA]' : 'w-2 bg-white/40'
                }`}
              />
            ))}
          </div>
        )}
        <p className="text-[11px] text-white/70">
          Pinch or double-tap to zoom{count > 1 ? ' · Swipe to switch photos' : ''}
        </p>
      </div>
    </div>
  );
}

interface PostVideoPlayerProps {
  src: string;
  compact?: boolean;
  roundedClass?: string;
  aspectClass?: string;
  isUploading?: boolean;
  autoPlayOnView?: boolean;
}

interface FeedVideoEntry {
  id: symbol;
  container: HTMLDivElement;
  video: HTMLVideoElement;
  ratio: number;
  userPaused: boolean;
  isUploading: boolean;
  onSyncMuted: (muted: boolean) => void;
}

const feedVideoRegistry = new Map<symbol, FeedVideoEntry>();
let feedVideosSuspended = false;

export function pauseAllFeedVideos() {
  for (const entry of feedVideoRegistry.values()) {
    if (!entry.video.paused) {
      entry.video.pause();
    }
  }
}

export function setFeedVideosSuspended(suspended: boolean) {
  feedVideosSuspended = suspended;
  if (suspended) {
    pauseAllFeedVideos();
  } else {
    reconcileActiveFeedVideo();
  }
}

function getDistanceFromViewportCenter(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  const centerY = rect.top + rect.height / 2;
  return Math.abs(centerY - window.innerHeight / 2);
}

function reconcileActiveFeedVideo(preferredId?: symbol) {
  if (feedVideosSuspended || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
    pauseAllFeedVideos();
    return;
  }

  let winner: FeedVideoEntry | null = null;
  let bestScore = -1;

  for (const entry of feedVideoRegistry.values()) {
    // Immediately pause any video that scrolled away or isn't visible enough
    if (entry.ratio < 0.45 || entry.isUploading) {
      if (!entry.video.paused) {
        entry.video.pause();
      }
      if (entry.ratio < 0.1) {
        entry.userPaused = false;
      }
      continue;
    }

    if (entry.userPaused) {
      continue;
    }

    if (entry.ratio >= 0.55) {
      const centerBonus = Math.max(0, 1 - getDistanceFromViewportCenter(entry.container) / 1000) * 0.15;
      const prefBonus = preferredId === entry.id ? 0.25 : 0;
      const score = entry.ratio + centerBonus + prefBonus;
      if (score > bestScore) {
        bestScore = score;
        winner = entry;
      }
    }
  }

  for (const entry of feedVideoRegistry.values()) {
    if (!winner || entry.id !== winner.id) {
      if (!entry.video.paused) {
        entry.video.pause();
      }
    }
  }

  if (winner && winner.video.paused) {
    // Always start muted on autoplay per TikTok-style feed rules
    if (winner.video.currentTime < 0.05 && !winner.video.muted) {
      winner.video.muted = true;
      winner.onSyncMuted(true);
    }
    winner.video.play().catch(() => {
      // Browser autoplay policy blocked; Play button remains visible for tap
    });
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      pauseAllFeedVideos();
    } else {
      reconcileActiveFeedVideo();
    }
  });
}

function isCanvasMostlyBlack(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const sampleW = Math.min(width, 48);
    const sampleH = Math.min(height, 48);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let totalLum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      totalLum += 0.299 * r + 0.587 * g + 0.114 * b;
      count++;
    }
    return count > 0 ? totalLum / count < 6 : false;
  } catch {
    return false;
  }
}

export function PostVideoPlayer({
  src,
  compact = false,
  roundedClass = '',
  aspectClass = '',
  isUploading = false,
  autoPlayOnView = false,
}: PostVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const playerIdRef = useRef<symbol>(Symbol('feed-video'));
  const [playing, setPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [muted, setMuted] = useState(autoPlayOnView ? true : false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [nearViewport, setNearViewport] = useState(false);

  // Defer cover-frame probe until the video card actually enters/nears the viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '150px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

  // Reset state when src changes; extract a light metadata-only frame only when visible
  useEffect(() => {
    let cancelled = false;
    setThumbnailUrl(null);
    setHasStarted(false);
    setPlaying(false);
    setMuted(autoPlayOnView ? true : false);
    setCurrentTime(0);

    if (!src || isUploading || !nearViewport) {
      return () => {
        cancelled = true;
      };
    }

    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.preload = 'metadata';
    if (!src.startsWith('blob:') && !src.startsWith('data:')) {
      probe.crossOrigin = 'anonymous';
    }

    let triedFallbackSeek = false;
    let done = false;

    const cleanup = () => {
      probe.removeEventListener('loadedmetadata', handleMeta);
      probe.removeEventListener('seeked', handleSeeked);
      probe.removeEventListener('loadeddata', handleLoadedData);
      probe.removeEventListener('error', handleError);
      probe.pause();
      probe.removeAttribute('src');
      probe.load();
    };

    const captureFrame = (): string | null => {
      try {
        const vw = probe.videoWidth;
        const vh = probe.videoHeight;
        if (!vw || !vh) return null;
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(vw, vh));
        const cw = Math.max(1, Math.round(vw * scale));
        const ch = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(probe, 0, 0, cw, ch);

        if (isCanvasMostlyBlack(ctx, cw, ch) && !triedFallbackSeek) {
          return null;
        }
        return canvas.toDataURL('image/jpeg', 0.72);
      } catch {
        return null;
      }
    };

    const handleMeta = () => {
      if (cancelled || done) return;
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (dur > 0) {
        setDuration((prev) => (prev > 0 ? prev : dur));
      }
      const targetTime = dur > 0 ? Math.min(1, Math.max(0.12, dur * 0.25)) : 0.25;
      try {
        probe.currentTime = Math.min(targetTime, dur > 0.1 ? dur - 0.05 : targetTime);
      } catch {
        // Seek not ready yet
      }
    };

    const handleLoadedData = () => {
      if (cancelled || done) return;
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (dur > 0) {
        setDuration((prev) => (prev > 0 ? prev : dur));
      }
      if (probe.currentTime < 0.05 && dur > 0.2) {
        try {
          probe.currentTime = Math.min(1, Math.max(0.12, dur * 0.25));
          return;
        } catch {
          // Fall through
        }
      }
      const img = captureFrame();
      if (img) {
        done = true;
        setThumbnailUrl(img);
        cleanup();
      }
    };

    const handleSeeked = () => {
      if (cancelled || done) return;
      const img = captureFrame();
      if (img) {
        done = true;
        setThumbnailUrl(img);
        cleanup();
        return;
      }
      if (!triedFallbackSeek) {
        triedFallbackSeek = true;
        const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
        const alt = dur > 1.5 ? dur * 0.5 : 0.15;
        try {
          probe.currentTime = alt;
          return;
        } catch {
          // Finish without thumbnail
        }
      }
      done = true;
      cleanup();
    };

    const handleError = () => {
      if (cancelled || done) return;
      done = true;
      cleanup();
    };

    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled && !done) {
        done = true;
        cleanup();
      }
    }, 3500);

    probe.addEventListener('loadedmetadata', handleMeta);
    probe.addEventListener('loadeddata', handleLoadedData);
    probe.addEventListener('seeked', handleSeeked);
    probe.addEventListener('error', handleError);
    probe.src = src;

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      if (!done) {
        done = true;
        cleanup();
      }
    };
  }, [src, isUploading, autoPlayOnView, nearViewport]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (autoPlayOnView) {
      video.muted = true;
    }

    const onLoaded = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
    };
    const onTimeUpdate = () => setCurrentTime(video.currentTime);
    const onPlay = () => {
      setPlaying(true);
      setHasStarted(true);
      // Guarantee strictly ONE video plays at a time across the feed
      const pid = playerIdRef.current;
      for (const entry of feedVideoRegistry.values()) {
        if (entry.id !== pid && !entry.video.paused) {
          entry.video.pause();
        }
      }
    };
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
    };

    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('durationchange', onLoaded);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onEnded);

    return () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('durationchange', onLoaded);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onEnded);
      if (!video.paused) {
        video.pause();
      }
    };
  }, [src, autoPlayOnView]);

  // TikTok-style IntersectionObserver autoplay & immediate pause when scrolled away
  useEffect(() => {
    if (!autoPlayOnView) return;
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    const pid = playerIdRef.current;
    const entry: FeedVideoEntry = {
      id: pid,
      container,
      video,
      ratio: 0,
      userPaused: false,
      isUploading,
      onSyncMuted: (m) => setMuted(m),
    };
    feedVideoRegistry.set(pid, entry);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const item of entries) {
          entry.ratio = item.isIntersecting ? item.intersectionRatio : 0;
        }
        reconcileActiveFeedVideo();
      },
      { threshold: [0, 0.25, 0.45, 0.55, 0.75, 1.0] },
    );

    observer.observe(container);

    return () => {
      observer.disconnect();
      if (!video.paused) {
        video.pause();
      }
      feedVideoRegistry.delete(pid);
      reconcileActiveFeedVideo();
    };
  }, [autoPlayOnView, isUploading, src]);

  function startOrTogglePlay() {
    if (isUploading) return;
    const video = videoRef.current;
    if (!video) return;
    const entry = feedVideoRegistry.get(playerIdRef.current);

    if (video.paused || video.ended) {
      if (video.ended) {
        video.currentTime = 0;
      }
      if (entry) {
        entry.userPaused = false;
      }
      if (!hasStarted && !autoPlayOnView) {
        video.currentTime = 0;
        video.muted = false;
        setMuted(false);
      } else {
        video.muted = muted;
      }
      setHasStarted(true);
      pauseAllFeedVideos();
      video.play().catch(() => setPlaying(false));
    } else {
      if (entry) {
        entry.userPaused = true;
      }
      video.pause();
    }
  }

  function toggleMute(e: ReactMouseEvent) {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setMuted(nextMuted);
  }

  function handleSeek(e: ReactMouseEvent<HTMLDivElement>) {
    e.stopPropagation();
    const video = videoRef.current;
    const bar = progressBarRef.current;
    if (!video || !bar || duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    video.currentTime = ratio * duration;
    setCurrentTime(video.currentTime);
    setHasStarted(true);
  }

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const heightClass = compact ? 'h-48 sm:h-56' : 'h-72 sm:h-96';
  const showControls = hasStarted || autoPlayOnView;

  return (
    <div
      ref={containerRef}
      className={`relative bg-black overflow-hidden select-none ${aspectClass} ${roundedClass}`}
      onClick={startOrTogglePlay}
    >
      {/* Real Video Element - do not preload/download video bytes until user taps Play */}
      <video
        ref={videoRef}
        src={src}
        playsInline
        loop={autoPlayOnView}
        muted={muted}
        preload={hasStarted || autoPlayOnView ? 'auto' : 'none'}
        poster={thumbnailUrl ?? undefined}
        className={`w-full block cursor-pointer object-cover ${
          aspectClass
            ? 'h-full'
            : hasStarted
              ? compact
                ? 'max-h-60'
                : 'max-h-[540px]'
              : heightClass
        } ${!hasStarted && thumbnailUrl && !autoPlayOnView ? 'opacity-0 pointer-events-none' : ''}`}
      />

      {/* Extracted Cover Thumbnail before playback */}
      {!hasStarted && !playing && thumbnailUrl && !isUploading && (
        <img
          src={thumbnailUrl}
          alt="Video cover preview"
          loading="lazy"
          decoding="async"
          className={`absolute inset-0 w-full ${aspectClass ? 'h-full' : heightClass} object-cover pointer-events-none`}
        />
      )}

      {/* Subtle Dark Cover when idle or uploading */}
      {!hasStarted && !playing && !thumbnailUrl && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#14111D]/95 via-[#1F1830]/90 to-[#0B0A0F]/95 pointer-events-none">
          {isUploading && (
            <div className="mb-14 px-3 py-1 rounded-full bg-white/12 text-white text-[11px] font-semibold backdrop-blur-xs">
              Uploading...
            </div>
          )}
        </div>
      )}

      {/* Center Play Overlay Button ONLY when paused */}
      {!playing && !isUploading && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            startOrTogglePlay();
          }}
          aria-label="Play video"
          className="absolute inset-0 flex items-center justify-center bg-black/20 cursor-pointer z-10"
        >
          <span className="w-14 h-14 rounded-full bg-black/60 hover:bg-[#4C1D95]/90 backdrop-blur-sm ring-1 ring-white/25 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95">
            <Play size={26} className="ml-0.5 fill-white" />
          </span>
        </button>
      )}

      {/* Duration badge on bottom-right before play starts (non-autoplay only) */}
      {!hasStarted && !autoPlayOnView && !isUploading && (
        <span className="absolute bottom-2.5 right-2.5 z-10 px-2 py-0.5 rounded-md bg-black/75 text-white text-[11px] font-bold tabular-nums pointer-events-none">
          {formatDuration(duration)}
        </span>
      )}

      {/* Bottom Controls + Sound Button */}
      {showControls && !isUploading && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent flex items-center gap-2.5 z-20"
        >
          <button
            type="button"
            onClick={startOrTogglePlay}
            aria-label={playing ? 'Pause video' : 'Play video'}
            className="w-8 h-8 rounded-full bg-black/45 hover:bg-black/70 text-white ring-1 ring-white/15 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {playing ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
          </button>

          {/* Interactive Progress Bar */}
          <div
            ref={progressBarRef}
            onClick={handleSeek}
            role="slider"
            aria-label="Video progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            className="flex-1 py-2 cursor-pointer"
          >
            <div className="h-1 w-full rounded-full bg-white/30 overflow-hidden">
              <div
                className="h-full rounded-full bg-white transition-all duration-100"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>

          {duration > 0 && (
            <span className="text-[11px] font-medium text-white/90 tabular-nums shrink-0">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          )}

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 text-white ring-1 ring-white/20 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
        </div>
      )}
    </div>
  );
}
