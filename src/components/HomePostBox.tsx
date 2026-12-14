import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Image as ImageIcon, Send, Video, X } from 'lucide-react';
import type { Post, User } from '../types';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

const MAX_PHOTOS = 5;

interface HomePostBoxProps {
  currentUser: User;
  token: string;
  onOpenProfile: (userId: string) => void;
  onPostCreated: (post: Post) => void;
}

export function HomePostBox({
  currentUser,
  token,
  onOpenProfile,
  onPostCreated,
}: HomePostBoxProps) {
  const [caption, setCaption] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const urlsCleanupRef = useRef<string[]>([]);
  const submittingRef = useRef(false);

  useEffect(() => {
    const all = [...photoPreviewUrls];
    if (videoPreviewUrl) all.push(videoPreviewUrl);
    urlsCleanupRef.current = all;
  }, [photoPreviewUrls, videoPreviewUrl]);

  useEffect(() => {
    return () => {
      urlsCleanupRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const hasMedia = photoFiles.length > 0 || Boolean(videoFile);
  const isExpanded = expanded || caption.trim().length > 0 || hasMedia;

  function clearAllMedia() {
    photoPreviewUrls.forEach((u) => URL.revokeObjectURL(u));
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setPhotoFiles([]);
    setPhotoPreviewUrls([]);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  function handlePhotoPick(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setError('');
    setExpanded(true);

    if (videoFile) {
      setError('You cannot attach photo and video together. Remove video first.');
      return;
    }

    if (photoFiles.length + picked.length > MAX_PHOTOS) {
      setError('You can only attach up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!isAcceptableImageFile(file)) {
        setError('Please select valid JPG, PNG, WebP, GIF, or HEIC images.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError('Each photo must be under 15MB.');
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

  async function handleVideoPick(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setError('');
    setExpanded(true);

    if (photoFiles.length > 0) {
      setError('You cannot attach photo and video together. Remove photos first.');
      return;
    }

    if (picked.length > 1 || videoFile) {
      setError('You can only attach 1 video per post.');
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
      setError('You cannot attach photo and video together.');
      return;
    }

    const postType: 'text' | 'photo' | 'video' =
      photoFiles.length > 0 ? 'photo' : videoFile ? 'video' : 'text';

    if (postType === 'text' && !caption.trim()) {
      setExpanded(true);
      setError('Write something or attach a photo/video to post.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadProgress(0);
    try {
      const formData = new FormData();
      formData.append('type', postType);
      formData.append('caption', caption.trim());

      if (postType === 'photo') {
        const compressed = await compressImageFiles(photoFiles, { maxDimension: 1080 });
        compressed.forEach((f) => formData.append('media', f));
      } else if (postType === 'video' && videoFile) {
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

      clearAllMedia();
      setCaption('');
      setExpanded(false);
      onPostCreated(data.post);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  const canSubmit = !submitting && (caption.trim().length > 0 || hasMedia);

  return (
    <section
      aria-label="Create a post"
      className="bg-white dark:bg-[#14121B] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card px-4 py-3.5"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {/* Top Row: User Profile Picture + Expanding Text Box */}
        <div className="flex items-start gap-3">
          <div className="pt-0.5 shrink-0">
            <Avatar
              src={currentUser.profilePhoto}
              alt={currentUser.fullName}
              size="md"
              onClick={() => onOpenProfile(currentUser.id)}
            />
          </div>
          <div className="flex-1 min-w-0">
            <textarea
              value={caption}
              onFocus={() => setExpanded(true)}
              onBlur={() => {
                if (!caption.trim() && !hasMedia) {
                  setExpanded(false);
                }
              }}
              onChange={(e) => {
                setCaption(e.target.value);
                if (error) setError('');
              }}
              placeholder="What's happening in Kenpoly?"
              rows={isExpanded ? 3 : 1}
              maxLength={1000}
              disabled={submitting}
              aria-label="What's happening in Kenpoly?"
              className={`w-full rounded-xl bg-[#F4F4F6] dark:bg-[#1C1926] border border-zinc-200/80 dark:border-[#2E2A3B] px-3.5 py-2.5 text-base text-[#111111] dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:border-[#5B21B6] focus:bg-white dark:focus:bg-[#1E1A2B] transition-all resize-none ${
                isExpanded ? 'min-h-[84px]' : 'min-h-[44px]'
              }`}
            />
            {isExpanded && (
              <div className="mt-1 flex items-center justify-end">
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  {caption.length}/1000
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Selected Photos Preview */}
        {photoPreviewUrls.length > 0 && (
          <div className="space-y-2">
            <SwipeablePhotoGallery images={photoPreviewUrls} altPrefix="Selected post photo" compact />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {photoFiles.length}/{MAX_PHOTOS} photo{photoFiles.length > 1 ? 's' : ''} attached
              </span>
              <button
                type="button"
                onClick={clearAllMedia}
                disabled={submitting}
                className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
              >
                Remove all
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {photoPreviewUrls.map((url, idx) => (
                <div
                  key={url}
                  className="relative w-14 h-14 rounded-lg overflow-hidden border border-zinc-200 dark:border-[#2E2A3B]"
                >
                  <img src={url} alt={`Photo ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removePhotoAt(idx)}
                    disabled={submitting}
                    aria-label={`Remove photo ${idx + 1}`}
                    className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Selected Video Preview */}
        {videoPreviewUrl && (
          <div className="space-y-2">
            <div className="relative">
              <PostVideoPlayer src={videoPreviewUrl} compact />
              <button
                type="button"
                onClick={removeVideo}
                disabled={submitting}
                aria-label="Remove video"
                className="absolute top-2.5 right-2.5 min-w-[36px] min-h-[36px] rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer z-10"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Video attached
              {videoDurationSeconds !== null
                ? ` · Duration ${formatVideoDuration(videoDurationSeconds)} (Max 0:30)`
                : ' · Max 0:30'}
            </p>
          </div>
        )}

        {/* Hidden Pickers */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          onChange={handlePhotoPick}
          className="sr-only"
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          onChange={handleVideoPick}
          className="sr-only"
        />

        {/* Upload Progress */}
        {uploadProgress !== null && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD]">
              <span>
                {videoDurationSeconds !== null
                  ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                  : 'Uploading post'}
              </span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-[#2A253A] overflow-hidden">
              <div
                className="h-full bg-[#4C1D95] dark:bg-[#7C3AED] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Validation / Error */}
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {/* Bottom Action Row: 3 options in one row [Photo] [Video] [Post Button] */}
        <div className="grid grid-cols-3 gap-2 pt-0.5">
          <button
            type="button"
            disabled={submitting || Boolean(videoFile)}
            onClick={() => photoInputRef.current?.click()}
            className="min-h-[44px] rounded-xl bg-[#F4F4F6] dark:bg-[#1C1926] hover:bg-zinc-200/80 dark:hover:bg-[#242032] border border-zinc-200/80 dark:border-[#2E2A3B] text-xs sm:text-sm font-semibold text-zinc-800 dark:text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <ImageIcon size={17} className="text-[#4C1D95] dark:text-[#C4B5FD] shrink-0" />
            <span>Photo{photoFiles.length > 0 ? ` (${photoFiles.length})` : ''}</span>
          </button>

          <button
            type="button"
            disabled={submitting || photoFiles.length > 0}
            onClick={() => videoInputRef.current?.click()}
            className="min-h-[44px] rounded-xl bg-[#F4F4F6] dark:bg-[#1C1926] hover:bg-zinc-200/80 dark:hover:bg-[#242032] border border-zinc-200/80 dark:border-[#2E2A3B] text-xs sm:text-sm font-semibold text-zinc-800 dark:text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Video size={17} className="text-[#4C1D95] dark:text-[#C4B5FD] shrink-0" />
            <span>Video</span>
          </button>

          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-[44px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:bg-[#4C1D95]/50 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Send size={15} className="shrink-0" />
            <span>{submitting ? 'Posting...' : 'Post'}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
