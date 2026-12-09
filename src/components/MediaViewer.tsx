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

interface SwipeablePhotoGalleryProps {
  images: string[];
  altPrefix?: string;
  compact?: boolean;
  roundedClass?: string;
  onOpenFullscreen?: (index: number) => void;
}

export function SwipeablePhotoGallery({
  images,
  altPrefix = 'Post photo',
  compact = false,
  roundedClass = '',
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
                  <img
                    src={src}
                    alt={`${altPrefix}${count > 1 ? ` (${idx + 1} of ${count})` : ''}`}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    onError={() => setFailedIndices((prev) => ({ ...prev, [idx]: true }))}
                    className={`w-full object-cover block ${
                      compact ? 'max-h-56 sm:max-h-64' : 'max-h-[520px]'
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
}

export function PostVideoPlayer({
  src,
  compact = false,
  roundedClass = '',
}: PostVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onLoaded = () => {
      if (Number.isFinite(video.duration)) {
        setDuration(video.duration);
      }
    };
    const onTimeUpdate = () => setCurrentTime(video.currentTime);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => setPlaying(false);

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
    };
  }, [src]);

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch(() => setPlaying(false));
    } else {
      video.pause();
    }
  }

  function toggleMute(e: ReactMouseEvent) {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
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
  }

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      className={`relative bg-[#0D0B14] overflow-hidden select-none ${roundedClass}`}
      onClick={togglePlay}
    >
      <video
        ref={videoRef}
        src={src}
        playsInline
        preload="metadata"
        className={`w-full block cursor-pointer ${compact ? 'max-h-60' : 'max-h-[520px]'}`}
      />

      {/* Center Play Overlay Button when paused */}
      {!playing && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          aria-label="Play video"
          className="absolute inset-0 flex items-center justify-center bg-black/25 cursor-pointer"
        >
          <span className="w-14 h-14 rounded-full bg-[#6D28D9]/95 hover:bg-[#5B21B6] text-white flex items-center justify-center shadow-lg transition-transform active:scale-95">
            <Play size={26} className="ml-0.5 fill-white" />
          </span>
        </button>
      )}

      {/* Bottom Controls + Visible Progress Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="px-3 py-2 bg-gradient-to-t from-black/85 via-black/60 to-transparent flex items-center gap-2.5"
      >
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          {playing ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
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
          <div className="h-1.5 w-full rounded-full bg-white/30 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#A78BFA] transition-all duration-100"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <span className="text-[11px] font-semibold text-white/90 tabular-nums shrink-0">
          {formatDuration(currentTime)} / {formatDuration(duration)}
        </span>

        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute video' : 'Mute video'}
          className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      </div>
    </div>
  );
}
