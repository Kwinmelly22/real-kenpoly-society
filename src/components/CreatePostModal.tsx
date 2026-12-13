import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { FileText, Image as ImageIcon, Plus, Video, X } from 'lucide-react';
import type { Post } from '../types';
import { compressImageFiles } from '../utils/imageCompress';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

type PostTab = 'text' | 'photo' | 'video';
const MAX_PHOTOS = 5;

interface CreatePostModalProps {
  isOpen: boolean;
  token: string;
  onClose: () => void;
  onCreated: (post: Post) => void;
}

export function CreatePostModal({ isOpen, token, onClose, onCreated }: CreatePostModalProps) {
  const [tab, setTab] = useState<PostTab>('text');
  const [caption, setCaption] = useState('');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const urlsCleanupRef = useRef<string[]>([]);
  const submittingRef = useRef(false);

  useEffect(() => {
    const all: string[] = [...photoPreviewUrls];
    if (videoPreviewUrl) all.push(videoPreviewUrl);
    urlsCleanupRef.current = all;
  }, [photoPreviewUrls, videoPreviewUrl]);

  useEffect(() => {
    return () => {
      urlsCleanupRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  if (!isOpen) return null;

  function resetMedia() {
    photoPreviewUrls.forEach((u) => URL.revokeObjectURL(u));
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setPhotoFiles([]);
    setPhotoPreviewUrls([]);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    setUploadProgress(null);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  function switchTab(nextTab: PostTab) {
    if (nextTab === 'video' && photoFiles.length > 0) {
      setError('You cannot post photo and video together.');
      return;
    }
    if (nextTab === 'photo' && videoFile) {
      setError('You cannot post photo and video together.');
      return;
    }
    setTab(nextTab);
    setError('');
  }

  function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setError('');

    if (videoFile) {
      setError('You cannot post photo and video together.');
      return;
    }

    if (photoFiles.length + picked.length > MAX_PHOTOS) {
      setError('You can only post up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!file.type.startsWith('image/')) {
        setError('Please select valid image files only.');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setError('Each photo must be under 5MB.');
        return;
      }
    }

    const nextUrls = picked.map((f) => URL.createObjectURL(f));
    setPhotoFiles((prev) => [...prev, ...picked]);
    setPhotoPreviewUrls((prev) => [...prev, ...nextUrls]);
  }

  function removePhotoAt(index: number) {
    const removedUrl = photoPreviewUrls[index];
    if (removedUrl) URL.revokeObjectURL(removedUrl);
    setPhotoFiles((prev) => prev.filter((_, i) => i !== index));
    setPhotoPreviewUrls((prev) => prev.filter((_, i) => i !== index));
    setError('');
  }

  async function handleVideoChange(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setError('');

    if (photoFiles.length > 0) {
      setError('You cannot post photo and video together.');
      return;
    }

    if (picked.length > 1 || videoFile) {
      setError('You can only post 1 video.');
      return;
    }

    const file = picked[0];
    const check = await inspectVideoFile(file);
    if (check.ok === false) {
      setError(check.error);
      return;
    }

    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(check.objectUrl);
    setVideoDurationSeconds(check.durationSeconds);
  }

  function removeVideo() {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    if (videoInputRef.current) videoInputRef.current.value = '';
    setError('');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');

    if (photoFiles.length > 0 && videoFile) {
      setError('You cannot post photo and video together.');
      return;
    }

    if (tab === 'text' && !caption.trim()) {
      setError('Please write something to post.');
      return;
    }

    if (tab === 'photo' && photoFiles.length === 0) {
      setError('Please select 1 to 5 photos to post.');
      return;
    }

    if (tab === 'video' && !videoFile) {
      setError('Please select a video to post.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadProgress(0);
    try {
      const formData = new FormData();
      formData.append('type', tab);
      formData.append('caption', caption.trim());

      if (tab === 'photo') {
        const compressed = await compressImageFiles(photoFiles, { maxDimension: 1440 });
        compressed.forEach((f) => formData.append('media', f));
      } else if (tab === 'video' && videoFile) {
        formData.append('media', videoFile);
        if (videoDurationSeconds !== null) {
          formData.append('videoDurationSeconds', String(videoDurationSeconds));
        }
      }

      const { ok, data } = await uploadFormDataWithProgress<{
        post?: Post;
        error?: string;
      }>({
        url: '/api/posts',
        token,
        formData,
        onProgress: (pct) => setUploadProgress(pct),
      });

      if (!ok || !data.post) {
        setError(typeof data.error === 'string' ? data.error : 'Could not publish post.');
        return;
      }

      resetMedia();
      setCaption('');
      setTab('text');
      onCreated(data.post);
      onClose();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  const hideVideoTab = photoFiles.length > 0;
  const hidePhotoTab = Boolean(videoFile);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-post-title"
    >
      <div className="w-full sm:max-w-lg bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-[#2C2342] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 dark:border-[#2C2342]">
          <h2 id="create-post-title" className="font-display text-lg font-bold text-[#111111] dark:text-white">
            Create Post
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close post composer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-zinc-600 dark:text-[#C4B5FD] hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {/* Tabs: Hide Video if Photos selected; Hide Photo if Video selected */}
          <div
            className={`grid gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#1E1633] border border-zinc-200/80 dark:border-[#2C2342] ${
              hideVideoTab || hidePhotoTab ? 'grid-cols-2' : 'grid-cols-3'
            }`}
          >
            <button
              type="button"
              onClick={() => switchTab('text')}
              className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                tab === 'text'
                  ? 'bg-[#4C1D95] text-white shadow-xs'
                  : 'text-zinc-700 dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#2A2044]'
              }`}
            >
              <FileText size={16} />
              <span>Text</span>
            </button>

            {!hidePhotoTab && (
              <button
                type="button"
                onClick={() => switchTab('photo')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  tab === 'photo'
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-700 dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#2A2044]'
                }`}
              >
                <ImageIcon size={16} />
                <span>Photo{photoFiles.length > 0 ? ` (${photoFiles.length}/5)` : ''}</span>
              </button>
            )}

            {!hideVideoTab && (
              <button
                type="button"
                onClick={() => switchTab('video')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  tab === 'video'
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'text-zinc-700 dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#2A2044]'
                }`}
              >
                <Video size={16} />
                <span>Video{videoFile ? ' (1/1)' : ''}</span>
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm font-semibold text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {tab === 'photo' && (
            <div className="space-y-3">
              <input
                ref={photoInputRef}
                id="post-photo-input"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handlePhotoChange}
                className="sr-only"
              />

              {photoPreviewUrls.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
                      Selected photos: {photoFiles.length}/{MAX_PHOTOS}
                    </span>
                    <button
                      type="button"
                      onClick={resetMedia}
                      className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                    >
                      Clear all
                    </button>
                  </div>

                  {/* Swipeable preview */}
                  <div className="rounded-2xl overflow-hidden border border-[#EDE9FE] dark:border-[#2C2342]">
                    <SwipeablePhotoGallery
                      images={photoPreviewUrls}
                      altPrefix="Selected photo preview"
                      compact
                    />
                  </div>

                  {/* Thumbnail strip with remove X & add button */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {photoPreviewUrls.map((url, idx) => (
                      <div key={url} className="relative w-16 h-16 shrink-0">
                        <img
                          src={url}
                          alt={`Selected photo ${idx + 1}`}
                          className="w-16 h-16 rounded-xl object-cover border border-[#DDD6FE] dark:border-[#34294D]"
                        />
                        <button
                          type="button"
                          onClick={() => removePhotoAt(idx)}
                          aria-label={`Remove photo ${idx + 1}`}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center shadow-xs cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {photoFiles.length < MAX_PHOTOS && (
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        className="w-16 h-16 rounded-xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] text-[#6D28D9] dark:text-[#C4B5FD] flex flex-col items-center justify-center gap-0.5 shrink-0 hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
                      >
                        <Plus size={16} />
                        <span className="text-[10px] font-bold">Add</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <label
                  htmlFor="post-photo-input"
                  className="w-full min-h-[140px] flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] dark:hover:bg-[#271D42] text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer transition-colors px-4 py-6 text-center"
                >
                  <ImageIcon size={28} />
                  <span className="text-sm font-semibold">
                    Tap to select 1 to 5 photos (0/5)
                  </span>
                  <span className="text-xs text-[#5B4B75] dark:text-[#B8AECB]">
                    JPG, PNG, WebP, or GIF (max 5MB each)
                  </span>
                </label>
              )}
            </div>
          )}

          {tab === 'video' && (
            <div>
              <input
                ref={videoInputRef}
                id="post-video-input"
                type="file"
                multiple
                accept="video/mp4,video/webm,video/quicktime"
                onChange={handleVideoChange}
                className="sr-only"
              />
              {videoPreviewUrl ? (
                <div className="space-y-1.5">
                  <div className="relative rounded-2xl overflow-hidden border border-[#EDE9FE] dark:border-[#2C2342] bg-[#0D0B14]">
                    <PostVideoPlayer src={videoPreviewUrl} compact />
                    <button
                      type="button"
                      onClick={removeVideo}
                      aria-label="Remove selected video"
                      className="absolute top-2 right-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full bg-white/90 text-[#111111] shadow-sm hover:bg-white cursor-pointer z-10"
                    >
                      <X size={18} />
                    </button>
                  </div>
                  <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums">
                    Video duration: {formatVideoDuration(videoDurationSeconds)} · Max 0:30
                  </p>
                </div>
              ) : (
                <label
                  htmlFor="post-video-input"
                  className="w-full min-h-[140px] flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] bg-[#FAF8FF] dark:bg-[#1E1633] hover:bg-[#F5F3FF] dark:hover:bg-[#271D42] text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer transition-colors px-4 py-6 text-center"
                >
                  <Video size={28} />
                  <span className="text-sm font-semibold">Tap to select 1 video (1s – 30s)</span>
                  <span className="text-xs text-[#5B4B75] dark:text-[#B8AECB]">
                    MP4, WebM, or MOV (max 30 seconds · only 1 video per post)
                  </span>
                </label>
              )}
            </div>
          )}

          <div>
            <label htmlFor="post-caption-input" className="block text-sm font-semibold text-[#111111] dark:text-white mb-1.5">
              {tab === 'text' ? 'What is on your mind?' : 'Caption (Optional)'}
            </label>
            <textarea
              id="post-caption-input"
              rows={tab === 'text' ? 5 : 3}
              maxLength={2000}
              placeholder={
                tab === 'text'
                  ? 'Share campus news, thoughts, or updates with Kenpoly...'
                  : 'Write a caption...'
              }
              value={caption}
              onChange={(e) => {
                setCaption(e.target.value);
                setError('');
              }}
              className="w-full rounded-xl border border-zinc-200 dark:border-[#34294D] bg-[#FAFAFC] dark:bg-[#1B1529] px-3.5 py-2.5 text-base text-[#111111] dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#5B21B6] focus:border-transparent resize-none"
            />
          </div>

          {submitting && uploadProgress !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                <span>
                  {tab === 'video' && videoDurationSeconds
                    ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                    : 'Uploading post...'}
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

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-60 text-white font-semibold text-sm shadow-sm transition-colors cursor-pointer"
          >
            {submitting ? 'Publishing...' : 'Post'}
          </button>
        </form>
      </div>
    </div>
  );
}
