import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, RefreshCw, User as UserIcon, X } from 'lucide-react';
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectionVersionRef = useRef(0);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);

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

      {/* Zoomed Full Photo */}
      <div className="flex-1 flex flex-col items-center justify-center my-4 max-w-2xl w-full mx-auto">
        {activePhotoSrc && !previewBroken ? (
          <img
            src={activePhotoSrc}
            alt={target.fullName}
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
            className="max-w-full max-h-[64vh] w-auto h-auto rounded-2xl object-contain border border-white/20 shadow-2xl bg-[#161221]"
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
