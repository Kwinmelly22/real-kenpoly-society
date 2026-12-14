import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, RefreshCw, User as UserIcon, X } from 'lucide-react';
import { uploadFileToSupabaseStorageWithProgress } from '../lib/supabase';
import type { User } from '../types';
import { compressImageFile, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';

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
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedFile(null);
    setError('');
    setSaving(false);
    setUploadProgress(null);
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
    try {
      const file = e.target.files?.[0];
      if (!file) return;
      setError('');

      if (!isAcceptableImageFile(file)) {
        setError('Please select a JPG, PNG, WebP, GIF, or HEIC image.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError('Photo must be under 15MB.');
        return;
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
      setUploadProgress(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
        setError('Please allow Photo access in Settings to change your profile photo.');
      } else {
        setError('Could not access selected photo. Please try again.');
      }
    }
  }

  async function handleSavePhoto() {
    if (!selectedFile || !isOwnerOfPhoto || saving) return;
    setSaving(true);
    setError('');
    setUploadProgress(5);

    try {
      const compressedAvatar = await compressImageFile(selectedFile, {
        maxDimension: 1080,
        maxBytes: 480 * 1024,
      });

      const uploadedUrl = await uploadFileToSupabaseStorageWithProgress(
        'avatars',
        compressedAvatar,
        (pct) => setUploadProgress(pct),
      );

      const formData = new FormData();
      formData.append('profilePhotoUrl', uploadedUrl);

      const res = await fetchWithTimeout(
        '/api/profile/photo',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        setError('Upload failed, tap to retry');
        return;
      }

      onPhotoUpdated(data.user as User);
      onClose();
    } catch {
      setError('Upload failed, tap to retry');
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  }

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
          aria-label="Close"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
        >
          <X size={22} />
        </button>
      </div>

      {/* Zoomed Full Photo */}
      <div className="flex-1 flex flex-col items-center justify-center my-4 max-w-2xl w-full mx-auto">
        {activePhotoSrc ? (
          <img
            src={activePhotoSrc}
            alt={target.fullName}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[68vh] w-auto h-auto rounded-2xl object-contain border border-white/20 shadow-2xl bg-[#161221]"
          />
        ) : (
          <div className="w-72 h-72 sm:w-80 sm:h-80 rounded-full bg-[#2E1065] border-2 border-[#6D28D9] text-[#EDE9FE] flex flex-col items-center justify-center gap-3 shadow-2xl">
            <UserIcon size={96} strokeWidth={1.6} />
            <span className="text-sm font-medium text-[#DDD6FE]">No profile photo uploaded</span>
          </div>
        )}

        {uploadProgress !== null && (
          <div className="mt-4 w-full max-w-xs space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#DDD6FE] tabular-nums">
              <span>Uploading...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full bg-[#A855F7] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <button
            type="button"
            onClick={selectedFile ? handleSavePhoto : undefined}
            role="alert"
            className="mt-4 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-[#5B21B6] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {selectedFile && <RefreshCw size={13} />}
            <span>{error}</span>
          </button>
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
              accept="image/*,.heic,.heif"
              onChange={handleFileChange}
              className="sr-only"
            />

            {selectedFile ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setError('');
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-white/15 hover:bg-white/25 text-white text-sm font-semibold cursor-pointer"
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
                      ? uploadProgress !== null
                        ? `Uploading... ${uploadProgress}%`
                        : 'Saving...'
                      : error
                        ? 'Retry Upload'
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

