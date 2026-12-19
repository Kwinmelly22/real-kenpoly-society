import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Clock, Image as ImageIcon, Type, Video, X } from 'lucide-react';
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

const TEXT_STATUS_THEMES = [
  { id: 'violet', label: 'Purple', from: '#7C3AED', to: '#4C1D95' },
  { id: 'bright', label: 'Bright Purple', from: '#A855F7', to: '#7C3AED' },
  { id: 'deep', label: 'Midnight', from: '#4C1D95', to: '#1E1B4B' },
  { id: 'royal', label: 'Royal', from: '#6D28D9', to: '#2E1065' },
] as const;

async function renderTextStatusToFile(
  text: string,
  fromColor: string,
  toColor: string,
): Promise<File> {
  const width = 720;
  const height = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas for text status.');
  }

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, fromColor);
  grad.addColorStop(1, toColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative purple glow circles
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(width * 0.85, height * 0.16, 170, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(width * 0.14, height * 0.84, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Text layout with word wrapping
  const trimmed = text.trim();
  const fontSize = trimmed.length > 140 ? 44 : trimmed.length > 80 ? 54 : 64;
  const lineHeight = fontSize * 1.28;
  const maxWidth = width - 112;

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);

  const totalHeight = lines.length * lineHeight;
  let y = height / 2 - totalHeight / 2 + lineHeight / 2;
  for (const line of lines) {
    ctx.fillText(line, width / 2, y);
    y += lineHeight;
  }

  // Subtle brand mark footer
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText('Real Kenpoly Society', width / 2, height - 88);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Could not export text status image.'));
      },
      'image/jpeg',
      0.9,
    );
  });

  return new File([blob], `status-text-${Date.now()}.jpg`, { type: 'image/jpeg' });
}

export function AddStatusModal({ isOpen, token, onClose, onCreated }: AddStatusModalProps) {
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaType, setMediaType] = useState<'photo' | 'video' | 'text' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [textContent, setTextContent] = useState('');
  const [themeIndex, setThemeIndex] = useState(0);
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

  const activeTheme = TEXT_STATUS_THEMES[themeIndex] ?? TEXT_STATUS_THEMES[0];

  function clearMedia() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setMediaFile(null);
    setMediaType(null);
    setPreviewUrl(null);
    setVideoDurationSeconds(null);
    setTextContent('');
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
    if (submitting || submittingRef.current) return;

    if (mediaType === 'text') {
      if (!textContent.trim()) {
        setError('Write something for your text status.');
        return;
      }
    } else if (!mediaFile) {
      setError('Choose a photo, video, or text status first.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadProgress(0);
    setError('');
    try {
      let uploadFile: File;
      let statusCaption = caption.trim();

      if (mediaType === 'text') {
        uploadFile = await renderTextStatusToFile(
          textContent.trim(),
          activeTheme.from,
          activeTheme.to,
        );
        statusCaption = textContent.trim();
      } else if (mediaType === 'photo' && mediaFile) {
        uploadFile = await compressImageFile(mediaFile, {
          maxDimension: 1080,
          maxBytes: 480 * 1024,
        });
      } else if (mediaFile) {
        uploadFile = mediaFile;
      } else {
        setError('Choose a photo, video, or text status first.');
        return;
      }

      const fd = new FormData();
      fd.append('media', uploadFile);
      if (mediaType === 'text') {
        fd.append('isTextStatus', '1');
      }
      if (mediaType === 'video' && videoDurationSeconds !== null) {
        fd.append('videoDurationSeconds', String(videoDurationSeconds));
      }
      if (statusCaption) {
        fd.append('caption', statusCaption);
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

  const canSubmit =
    !submitting &&
    (mediaType === 'text' ? textContent.trim().length > 0 : Boolean(mediaFile));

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

          {mediaType === 'text' ? (
            <div className="space-y-3">
              <div
                className="relative rounded-2xl overflow-hidden p-5 min-h-[240px] flex items-center justify-center shadow-inner"
                style={{
                  background: `linear-gradient(135deg, ${activeTheme.from}, ${activeTheme.to})`,
                }}
              >
                <button
                  type="button"
                  onClick={clearMedia}
                  aria-label="Back to status options"
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/35 hover:bg-black/55 text-white flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
                <textarea
                  rows={5}
                  maxLength={220}
                  value={textContent}
                  onChange={(e) => {
                    setTextContent(e.target.value);
                    setError('');
                  }}
                  placeholder="Type your campus status..."
                  autoFocus
                  className="w-full bg-transparent text-white placeholder:text-white/65 text-center font-display text-xl font-bold leading-snug resize-none focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {TEXT_STATUS_THEMES.map((theme, idx) => (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => setThemeIndex(idx)}
                      aria-label={`${theme.label} background`}
                      className={`w-8 h-8 rounded-full cursor-pointer transition-transform ${
                        themeIndex === idx ? 'ring-2 ring-offset-2 ring-[#7C3AED] scale-110' : ''
                      }`}
                      style={{
                        background: `linear-gradient(135deg, ${theme.from}, ${theme.to})`,
                      }}
                    />
                  ))}
                </div>
                <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {textContent.length}/220
                </span>
              </div>
            </div>
          ) : previewUrl && mediaType ? (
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
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.accept = 'image/*,.heic,.heif';
                    fileInputRef.current.click();
                  }
                }}
                className="min-h-[118px] rounded-2xl border border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] hover:bg-[#F3EFFA] dark:bg-[#1B1824] dark:hover:bg-[#231B36] flex flex-col items-center justify-center gap-2 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer px-2"
              >
                <span className="w-10 h-10 rounded-full bg-[#F3EFFA] dark:bg-[#281F3D] text-[#7C3AED] dark:text-[#A855F7] flex items-center justify-center">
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
                className="min-h-[118px] rounded-2xl border border-dashed border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] hover:bg-[#F3EFFA] dark:bg-[#1B1824] dark:hover:bg-[#231B36] flex flex-col items-center justify-center gap-2 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer px-2 text-center"
              >
                <span className="w-10 h-10 rounded-full bg-[#F3EFFA] dark:bg-[#281F3D] text-[#7C3AED] dark:text-[#A855F7] flex items-center justify-center">
                  <Video size={20} />
                </span>
                <span className="text-xs font-semibold leading-tight">Video (30s)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMediaType('text');
                }}
                className="min-h-[118px] rounded-2xl border border-dashed border-[#A855F7]/70 bg-[#FAF8FF] hover:bg-[#F3EFFA] dark:bg-[#1B1824] dark:hover:bg-[#231B36] flex flex-col items-center justify-center gap-2 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer px-2"
              >
                <span className="w-10 h-10 rounded-full bg-[#7C3AED] text-white flex items-center justify-center">
                  <Type size={20} />
                </span>
                <span className="text-xs font-semibold">Text</span>
              </button>
            </div>
          )}

          {mediaType !== 'text' && (
            <div>
              <input
                type="text"
                maxLength={300}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Add a caption (optional)..."
                className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-zinc-50 dark:bg-[#1B1824] px-3.5 py-2 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              />
            </div>
          )}

          {submitting && uploadProgress !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
                <span>
                  {mediaType === 'video' && videoDurationSeconds
                    ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                    : 'Sharing status...'}
                </span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-[#7C3AED] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD] bg-[#F5F3FF] dark:bg-[#211C30] rounded-xl px-3 py-2"
            >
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
              disabled={!canSubmit}
              className="flex-1 min-h-[44px] rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-45 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {submitting ? 'Sharing...' : 'Share Status'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

