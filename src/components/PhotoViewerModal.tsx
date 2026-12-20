import { useEffect, useRef, useState, type ChangeEvent, type TouchEvent as ReactTouchEvent } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, User as UserIcon, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { User } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import {
  compressAndUploadProfilePhoto,
  createInstantPhotoPreview,
  tryConvertPreviewToJpegUrl,
  type ProfilePhotoStage,
} from '../utils/profilePhotoUpload';

export interface PhotoTarget {
  id: string;
  fullName: string;
  nickname: string;
  profilePhoto: string | null;
}

interface PhotoViewerModalProps {
  target: PhotoTarget | null;
  currentUserId: string;
  token: string;
  onClose: () => void;
  onPhotoUpdated: (updatedUser: User) => void;
}

export function PhotoViewerModal({
  target,
  currentUserId,
  token,
  onClose,
  onPhotoUpdated,
}: PhotoViewerModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBroken, setPreviewBroken] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadStage, setUploadStage] = useState<ProfilePhotoStage | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectionVersionRef = useRef(0);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialScale: number;
    panStartX: number;
    panStartY: number;
    originX: number;
    originY: number;
    mode: 'none' | 'pinch' | 'pan';
  }>({
    initialDistance: 0,
    initialScale: 1,
    panStartX: 0,
    panStartY: 0,
    originX: 0,
    originY: 0,
    mode: 'none',
  });
  const lastTapRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    selectionVersionRef.current += 1;
    savingRef.current = false;
    setSelectedFile(null);
    setPreviewBroken(false);
    setError('');
    setSaving(false);
    setUploadStage(null);
    setUploadProgress(null);
    setUploadedPhotoUrl(null);
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [target]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!target) return null;

  const isOwnerOfPhoto = target.id === currentUserId;
  const activePhotoSrc = previewUrl || target.profilePhoto;

  const getTouchDistance = (t1: { clientX: number; clientY: number }, t2: { clientX: number; clientY: number }) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchStateRef.current = {
        ...pinchStateRef.current,
        mode: 'pinch',
        initialDistance: getTouchDistance(e.touches[0], e.touches[1]),
        initialScale: zoomScale,
      };
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        if (zoomScale > 1.05) {
          setZoomScale(1);
          setPanOffset({ x: 0, y: 0 });
        } else {
          setZoomScale(2.2);
          setPanOffset({ x: 0, y: 0 });
        }
        return;
      }
      lastTapRef.current = now;
      if (zoomScale > 1.02) {
        pinchStateRef.current = {
          ...pinchStateRef.current,
          mode: 'pan',
          panStartX: e.touches[0].clientX,
          panStartY: e.touches[0].clientY,
          originX: panOffset.x,
          originY: panOffset.y,
        };
      }
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const st = pinchStateRef.current;
    if (st.mode === 'pinch' && e.touches.length === 2 && st.initialDistance > 0) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const nextScale = Math.min(4, Math.max(1, st.initialScale * (dist / st.initialDistance)));
      setZoomScale(nextScale);
      if (nextScale <= 1.02) {
        setPanOffset({ x: 0, y: 0 });
      }
      return;
    }
    if (st.mode === 'pan' && e.touches.length === 1 && zoomScale > 1.02) {
      const dx = e.touches[0].clientX - st.panStartX;
      const dy = e.touches[0].clientY - st.panStartY;
      const maxOffset = Math.min(260, (zoomScale - 1) * 180);
      setPanOffset({
        x: Math.max(-maxOffset, Math.min(maxOffset, st.originX + dx)),
        y: Math.max(-maxOffset, Math.min(maxOffset, st.originY + dy)),
      });
    }
  };

  const handleTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2 && pinchStateRef.current.mode === 'pinch') {
      pinchStateRef.current.mode = 'none';
      if (zoomScale <= 1.04) {
        setZoomScale(1);
        setPanOffset({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 0) {
      pinchStateRef.current.mode = 'none';
    }
  };

  const resetZoom = () => {
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
  };

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const pickVersion = ++selectionVersionRef.current;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    setUploadedPhotoUrl(null);
    setUploadStage(null);
    setUploadProgress(null);
    setPreviewBroken(false);
    setSelectedFile(file);

    const immediateUrl = createInstantPhotoPreview(file, (upgradedUrl) => {
      if (!mountedRef.current || selectionVersionRef.current !== pickVersion) {
        URL.revokeObjectURL(upgradedUrl);
        return;
      }
      setPreviewBroken(false);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return upgradedUrl;
      });
    });

    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return immediateUrl;
    });
  }

  async function handleSavePhoto() {
    if (!selectedFile || !isOwnerOfPhoto || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');

    try {
      let nextUrl = uploadedPhotoUrl;
      if (!nextUrl) {
        nextUrl = await compressAndUploadProfilePhoto(selectedFile, {
          userId: currentUserId,
          onStageChange: (stage) => {
            if (mountedRef.current) setUploadStage(stage);
          },
          onProgress: (pct) => {
            if (mountedRef.current) setUploadProgress(pct);
          },
        });
        if (!mountedRef.current) return;
        setUploadedPhotoUrl(nextUrl);
      }

      setUploadStage('saving');
      setUploadProgress(100);

      const res = await fetchWithTimeout(
        '/api/profile/photo',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ profilePhotoUrl: nextUrl }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        const realErr =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : `Database save failed (HTTP ${res.status}).`;
        if (mountedRef.current) setError(realErr);
        return;
      }

      if (!mountedRef.current) return;
      onPhotoUpdated(data.user as User);
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      const realMsg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Upload failed. Please try again.';
      setError(realMsg);
    } finally {
      savingRef.current = false;
      if (mountedRef.current) {
        setSaving(false);
        setUploadStage(null);
        setUploadProgress(null);
      }
    }
  }

  const stageLabel =
    uploadStage === 'compressing'
      ? 'Compressing photo...'
      : uploadStage === 'saving'
        ? 'Saving profile photo...'
        : 'Uploading photo...';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xs flex flex-col justify-between p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile photo of ${target.fullName}`}
    >
      {/* Top Bar with Close X */}
      <div className="flex items-center justify-between gap-3 max-w-2xl w-full mx-auto">
        <div className="min-w-0">
          <p className="font-display text-base font-bold text-white truncate">
            {target.fullName}
          </p>
          <p className="text-xs text-[#DDD6FE] truncate">@{target.nickname}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white transition-colors cursor-pointer"
        >
          <X size={22} />
        </button>
      </div>

      {/* Zoomed Full Photo with Mobile Pinch-to-Zoom */}
      <div
        className="flex-1 flex flex-col items-center justify-center my-4 max-w-2xl w-full mx-auto overflow-hidden touch-none"
        onTouchStart={activePhotoSrc && !previewBroken ? handleTouchStart : undefined}
        onTouchMove={activePhotoSrc && !previewBroken ? handleTouchMove : undefined}
        onTouchEnd={activePhotoSrc && !previewBroken ? handleTouchEnd : undefined}
        onTouchCancel={activePhotoSrc && !previewBroken ? handleTouchEnd : undefined}
      >
        {activePhotoSrc && !previewBroken ? (
          <img
            src={activePhotoSrc}
            alt={target.fullName}
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => {
              if (!previewUrl) return;
              const currentFile = selectedFile;
              const currentPick = selectionVersionRef.current;
              setPreviewBroken(true);
              if (currentFile) {
                void tryConvertPreviewToJpegUrl(currentFile).then((convertedUrl) => {
                  if (
                    convertedUrl &&
                    mountedRef.current &&
                    selectionVersionRef.current === currentPick
                  ) {
                    setPreviewBroken(false);
                    setPreviewUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev);
                      return convertedUrl;
                    });
                  }
                });
              }
            }}
            style={{
              transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomScale})`,
            }}
            className="max-w-full max-h-[64vh] w-auto h-auto rounded-2xl object-contain border border-white/20 shadow-2xl bg-[#161221] select-none transition-transform duration-75 will-change-transform"
          />
        ) : (
          <div className="w-72 h-72 sm:w-80 sm:h-80 rounded-full bg-[#2E1065] border-2 border-[#6D28D9] text-[#EDE9FE] flex flex-col items-center justify-center gap-3 shadow-2xl px-6 text-center">
            <UserIcon size={84} strokeWidth={1.6} />
            <span className="text-sm font-medium text-[#DDD6FE]">
              {selectedFile
                ? `${selectedFile.name || 'Photo'} selected — tap Save Photo to upload`
                : 'No profile photo uploaded'}
            </span>
          </div>
        )}

        {activePhotoSrc && !previewBroken && (
          <div className="mt-3 flex items-center gap-1.5 rounded-full bg-white/10 backdrop-blur-xs px-2 py-1">
            <button
              type="button"
              onClick={() => {
                const next = Math.max(1, Number((zoomScale - 0.5).toFixed(2)));
                setZoomScale(next);
                if (next <= 1.02) setPanOffset({ x: 0, y: 0 });
              }}
              aria-label="Zoom out"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/20 cursor-pointer"
            >
              <ZoomOut size={16} />
            </button>
            <span className="text-[11px] font-bold text-white/90 tabular-nums min-w-[36px] text-center">
              {Math.round(zoomScale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoomScale((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
              aria-label="Zoom in"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/20 cursor-pointer"
            >
              <ZoomIn size={16} />
            </button>
            {zoomScale > 1.02 && (
              <button
                type="button"
                onClick={resetZoom}
                aria-label="Reset zoom"
                className="w-8 h-8 rounded-full flex items-center justify-center text-white hover:bg-white/20 cursor-pointer"
              >
                <RotateCcw size={15} />
              </button>
            )}
          </div>
        )}

        {saving && uploadStage && (
          <div className="mt-4 w-full max-w-xs space-y-1.5" aria-live="polite">
            <div className="flex items-center justify-between text-xs font-semibold text-[#DDD6FE] tabular-nums">
              <span>{stageLabel}</span>
              <span>{uploadProgress !== null ? `${uploadProgress}%` : ''}</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
              {uploadProgress !== null ? (
                <div
                  className="h-full bg-[#A855F7] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              ) : (
                <div className="h-full w-1/2 bg-[#A855F7] animate-pulse rounded-full" />
              )}
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 max-w-md w-full rounded-xl bg-white px-4 py-3 text-xs text-[#3B0764] shadow-lg flex items-center justify-between gap-3"
          >
            <span className="font-medium leading-relaxed break-words">{error}</span>
            {selectedFile && !saving && (
              <button
                type="button"
                onClick={handleSavePhoto}
                className="shrink-0 min-h-[36px] px-3 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Owner-only Change Photo */}
      <div className="max-w-md w-full mx-auto space-y-3">
        {isOwnerOfPhoto && (
          <>
            <input
              ref={fileInputRef}
              id="viewer-change-photo-input"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
            />

            {selectedFile ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    selectionVersionRef.current += 1;
                    setSelectedFile(null);
                    setPreviewBroken(false);
                    setUploadedPhotoUrl(null);
                    setError('');
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSavePhoto}
                  disabled={saving}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check size={16} />
                  <span>
                    {saving
                      ? uploadStage === 'compressing'
                        ? 'Compressing...'
                        : uploadStage === 'saving'
                          ? 'Saving...'
                          : uploadProgress !== null
                            ? `Uploading... ${uploadProgress}%`
                            : 'Uploading...'
                      : error
                        ? 'Retry Save'
                        : 'Save Photo'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex justify-center">
                <label
                  htmlFor="viewer-change-photo-input"
                  className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera size={16} />
                  <span>Change Photo</span>
                </label>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
