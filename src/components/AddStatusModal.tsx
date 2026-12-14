import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Clock, Image as ImageIcon, Video, X } from 'lucide-react';
import type { UserStatusItem } from '../types';
import { compressImageFile, isAcceptableImageFile } from '../utils/imageCompress';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { setFeedVideosSuspended } from './MediaViewer';

interface AddStatusModalProps {
  isOpen: boolean;
  token: string;
  onClose: () => void;
  onCreated: () => void;
}

export function AddStatusModal({ isOpen, token, onClose, onCreated }: AddStatusModalProps) {
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaType, setMediaType] = useState<'photo' | 'video' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [caption, setCaption] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewCleanupRef = useRef<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    setFeedVideosSuspended(isOpen);
    return () => {
      if (isOpen) {
        setFeedVideosSuspended(false);
      }
    };
  }, [isOpen]);

  useEffect(() => {
    previewCleanupRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (previewCleanupRef.current) {
        URL.revokeObjectURL(previewCleanupRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  function clearMedia() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setMediaFile(null);
    setMediaType(null);
    setPreviewUrl(null);
    setVideoDurationSeconds(null);
    setUploadProgress(null);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleClose() {
    if (submitting) return;
    clearMedia();
    setCaption('');
    onClose();
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');

    const isPhoto = isAcceptableImageFile(file);
    const isVideo = file.type.startsWith('video/');

    if (!isPhoto && !isVideo) {
      setError('Select a photo (JPG, PNG, WebP, HEIC) or short video (MP4, WebM, MOV).');
      return;
    }

    if (isPhoto && file.size > 15 * 1024 * 1024) {
      setError('Photo must be under 15MB.');
      return;
    }

    if (isVideo) {
      const check = await inspectVideoFile(file);
      if (check.ok === false) {
        setError(check.error);
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setMediaFile(file);
      setMediaType('video');
      setPreviewUrl(check.objectUrl);
      setVideoDurationSeconds(check.durationSeconds);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setMediaFile(file);
    setMediaType('photo');
    setPreviewUrl(objectUrl);
    setVideoDurationSeconds(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!mediaFile || submitting || submittingRef.current) {
      if (!mediaFile) setError('Choose a photo or short video first.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadProgress(0);
    setError('');
    try {
      const uploadFile =
        mediaType === 'photo'
          ? await compressImageFile(mediaFile, { maxDimension: 1080, maxBytes: 480 * 1024 })
          : mediaFile;

      const fd = new FormData();
      fd.append('media', uploadFile);
      if (mediaType === 'video' && videoDurationSeconds !== null) {
        fd.append('videoDurationSeconds', String(videoDurationSeconds));
      }
      if (caption.trim()) {
        fd.append('caption', caption.trim());
      }

      const { ok, data } = await uploadFormDataWithProgress<{
        status?: UserStatusItem;
        error?: string;
      }>({
        url: '/api/statuses',
        token,
        formData: fd,
        onProgress: (pct) => setUploadProgress(pct),
      });

      if (!ok || !data.status) {
        setError(typeof data.error === 'string' ? data.error : 'Could not post status.');
        return;
      }

      clearMedia();
      setCaption('');
      onCreated();
      onClose();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add Status"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-[#262332] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-100 dark:border-[#262332] flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              Add Status
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 inline-flex items-center gap-1">
              <Clock size={11} />
              <span>Disappears automatically after 24 hours</span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Add Status"
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif,video/mp4,video/webm,video/quicktime"
            onChange={handleFileChange}
            className="hidden"
          />

          {previewUrl && mediaType ? (
            <div className="relative rounded-2xl overflow-hidden bg-black border border-zinc-200 dark:border-[#262332]">
              {mediaType === 'photo' ? (
                <img
                  src={previewUrl}
                  alt="Status preview"
                  className="w-full max-h-80 object-contain mx-auto"
                />
              ) : (
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  muted
                  className="w-full max-h-80 object-contain mx-auto"
                />
              )}
              {mediaType === 'video' && (
                <div className="px-3 py-1.5 bg-zinc-900/90 text-white text-xs font-semibold flex items-center justify-between tabular-nums">
                  <span>Duration: {formatVideoDuration(videoDurationSeconds)}</span>
                  <span className="text-zinc-300">Max 0:30</span>
                </div>
              )}
              <button
                type="button"
                onClick={clearMedia}
                aria-label="Remove media"
                className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.accept = 'image/*,.heic,.heif';
                    fileInputRef.current.click();
                  }
                }}
                className="min-h-[120px] rounded-2xl border border-dashed border-zinc-300 dark:border-[#34294D] bg-zinc-50 hover:bg-[#F5F2FB] dark:bg-[#1B1824] dark:hover:bg-[#231B36] flex flex-col items-center justify-center gap-2 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
              >
                <span className="w-10 h-10 rounded-full bg-[#F3EFFA] dark:bg-[#281F3D] text-[#4C1D95] dark:text-[#C4B5FD] flex items-center justify-center">
                  <ImageIcon size={20} />
                </span>
                <span className="text-xs font-semibold">Photo</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.accept = 'video/mp4,video/webm,video/quicktime';
                    fileInputRef.current.click();
                  }
                }}
                className="min-h-[120px] rounded-2xl border border-dashed border-zinc-300 dark:border-[#34294D] bg-zinc-50 hover:bg-[#F5F2FB] dark:bg-[#1B1824] dark:hover:bg-[#231B36] flex flex-col items-center justify-center gap-2 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
              >
                <span className="w-10 h-10 rounded-full bg-[#F3EFFA] dark:bg-[#281F3D] text-[#4C1D95] dark:text-[#C4B5FD] flex items-center justify-center">
                  <Video size={20} />
                </span>
                <span className="text-xs font-semibold">Short Video (max 30s)</span>
              </button>
            </div>
          )}

          <div>
            <input
              type="text"
              maxLength={300}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption (optional)..."
              className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-zinc-50 dark:bg-[#1B1824] px-3.5 py-2 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
            />
          </div>

          {submitting && uploadProgress !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                <span>
                  {mediaType === 'video' && videoDurationSeconds
                    ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                    : 'Uploading status...'}
                </span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-[#4C1D95] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-[#1E1A2A] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!mediaFile || submitting}
              className="flex-1 min-h-[44px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-45 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {submitting ? 'Sharing...' : 'Share Status'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
