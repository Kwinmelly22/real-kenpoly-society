import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, User as UserIcon, X } from 'lucide-react';
import type { User } from '../types';
import { compressImageFile } from '../utils/imageCompress';
import { fetchWithTimeout } from '../utils/network';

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedFile(null);
    setError('');
    setSaving(false);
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
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    if (!file.type.startsWith('image/')) {
      setError('Please select a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Photo must be under 5MB.');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  async function handleSavePhoto() {
    if (!selectedFile || !isOwnerOfPhoto || saving) return;
    setSaving(true);
    setError('');

    try {
      const compressedAvatar = await compressImageFile(selectedFile, { maxDimension: 640 });
      const formData = new FormData();
      formData.append('profilePhoto', compressedAvatar);

      const res = await fetchWithTimeout(
        '/api/profile/photo',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        },
        10000,
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        setError(typeof data.error === 'string' ? data.error : 'Failed to save profile photo.');
        return;
      }

      onPhotoUpdated(data.user as User);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setSaving(false);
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

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-[#5B21B6]"
          >
            {error}
          </p>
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
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleFileChange}
              className="sr-only"
            />

            {selectedFile ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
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
                  <span>{saving ? 'Saving...' : 'Save Photo'}</span>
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
