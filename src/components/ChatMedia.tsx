import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  Mic,
  Pause,
  Play,
  Plus,
  Send,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { formatDuration } from '../utils/time';
import { FullscreenMediaModal } from './MediaViewer';

const MAX_PHOTOS = 5;

interface VoiceNotePlayerProps {
  src: string;
  durationSeconds?: number | null;
  isMine: boolean;
}

export function VoiceNotePlayer({ src, durationSeconds, isMine }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(
    typeof durationSeconds === 'number' && durationSeconds > 0 ? durationSeconds : 0,
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
    };
    const handleEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const handlePause = () => {
      setPlaying(false);
    };
    const handlePlay = () => {
      setPlaying(true);
    };

    audio.addEventListener('loadedmetadata', handleLoaded);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('play', handlePlay);

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoaded);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('play', handlePlay);
    };
  }, [src]);

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }

  const effectiveDuration =
    duration > 0 ? duration : typeof durationSeconds === 'number' ? durationSeconds : 0;
  const progress =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-[190px] sm:min-w-[220px] py-0.5">
      <audio ref={audioRef} src={src} preload="metadata" className="hidden" />
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          isMine
            ? 'bg-white text-[#6D28D9] hover:bg-[#F5F3FF]'
            : 'bg-[#6D28D9] text-white hover:bg-[#5B21B6]'
        }`}
      >
        {playing ? <Pause size={17} /> : <Play size={17} className="ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0 space-y-1">
        <div
          className={`h-1.5 rounded-full overflow-hidden ${
            isMine ? 'bg-white/30' : 'bg-[#EDE9FE] dark:bg-[#3F3F46]'
          }`}
        >
          <div
            className={`h-full rounded-full transition-all ${
              isMine ? 'bg-white' : 'bg-[#6D28D9] dark:bg-[#A78BFA]'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div
          className={`flex items-center justify-between text-[11px] font-medium tabular-nums ${
            isMine ? 'text-[#EDE9FE]' : 'text-[#4B4458] dark:text-zinc-300'
          }`}
        >
          <span>Voice note</span>
          <span>{formatDuration(playing ? currentTime : effectiveDuration)}</span>
        </div>
      </div>
    </div>
  );
}

interface ChatImageModalProps {
  imageUrl?: string | null;
  images?: string[] | null;
  initialIndex?: number;
  onClose: () => void;
}

export function ChatImageModal({
  imageUrl,
  images,
  initialIndex = 0,
  onClose,
}: ChatImageModalProps) {
  const list = images && images.length > 0 ? images : imageUrl ? [imageUrl] : null;
  return <FullscreenMediaModal images={list} initialIndex={initialIndex} onClose={onClose} />;
}

interface PendingAttachment {
  type: 'photo' | 'video';
  files: File[];
  previewUrls: string[];
}

interface ChatComposerProps {
  placeholder: string;
  disabled?: boolean;
  onSendText: (text: string) => Promise<void> | void;
  onSendMedia: (params: {
    type: 'voice' | 'photo' | 'video';
    files: Array<File | Blob>;
    filenames: string[];
    caption?: string;
    durationSeconds?: number;
  }) => Promise<void> | void;
}

export function ChatComposer({
  placeholder,
  disabled = false,
  onSendText,
  onSendMedia,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [caption, setCaption] = useState('');
  const [pendingMedia, setPendingMedia] = useState<PendingAttachment | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [busyMedia, setBusyMedia] = useState(false);
  const [mediaError, setMediaError] = useState('');

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const cancelRecordingRef = useRef(false);
  const pendingUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    pendingUrlsRef.current = pendingMedia?.previewUrls ?? [];
  }, [pendingMedia]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelRecordingRef.current = true;
        recorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      pendingUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  function clearPendingMedia() {
    if (pendingMedia) {
      pendingMedia.previewUrls.forEach((url) => URL.revokeObjectURL(url));
    }
    setPendingMedia(null);
    setCaption('');
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  function handleSelectPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setMediaError('');

    if (pendingMedia?.type === 'video') {
      setMediaError('You cannot post photo and video together.');
      return;
    }

    const existingFiles = pendingMedia?.type === 'photo' ? pendingMedia.files : [];
    const existingUrls = pendingMedia?.type === 'photo' ? pendingMedia.previewUrls : [];

    if (existingFiles.length + picked.length > MAX_PHOTOS) {
      setMediaError('You can only post up to 5 photos.');
      return;
    }

    for (const file of picked) {
      if (!file.type.startsWith('image/')) {
        setMediaError('Please select valid image files only.');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setMediaError('Each photo must be under 5 MB.');
        return;
      }
    }

    const addedUrls = picked.map((f) => URL.createObjectURL(f));
    setPendingMedia({
      type: 'photo',
      files: [...existingFiles, ...picked],
      previewUrls: [...existingUrls, ...addedUrls],
    });
  }

  function removePhotoAt(index: number) {
    if (!pendingMedia || pendingMedia.type !== 'photo') return;
    const removedUrl = pendingMedia.previewUrls[index];
    if (removedUrl) URL.revokeObjectURL(removedUrl);
    const nextFiles = pendingMedia.files.filter((_, i) => i !== index);
    const nextUrls = pendingMedia.previewUrls.filter((_, i) => i !== index);
    if (nextFiles.length === 0) {
      clearPendingMedia();
    } else {
      setPendingMedia({ type: 'photo', files: nextFiles, previewUrls: nextUrls });
    }
    setMediaError('');
  }

  function handleSelectVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setMediaError('');

    if (pendingMedia?.type === 'photo') {
      setMediaError('You cannot post photo and video together.');
      return;
    }

    if (picked.length > 1 || pendingMedia?.type === 'video') {
      setMediaError('You can only post 1 video.');
      return;
    }

    const file = picked[0];
    if (!file.type.startsWith('video/')) {
      setMediaError('Please select a valid video file.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setMediaError('Video must be under 25 MB.');
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setPendingMedia({
      type: 'video',
      files: [file],
      previewUrls: [previewUrl],
    });
  }

  async function handleSendPendingMedia() {
    if (!pendingMedia || busyMedia || disabled) return;
    setBusyMedia(true);
    setMediaError('');
    const current = pendingMedia;
    const currentCaption = caption.trim();
    // Detach state without revoking immediately so optimistic message can use previewUrls until uploaded
    setPendingMedia(null);
    setCaption('');
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';

    try {
      await onSendMedia({
        type: current.type,
        files: current.files,
        filenames: current.files.map((f) => f.name),
        caption: currentCaption,
      });
    } catch {
      setMediaError('Could not send media.');
    } finally {
      current.previewUrls.forEach((url) => URL.revokeObjectURL(url));
      setBusyMedia(false);
    }
  }

  async function startRecording() {
    setMediaError('');
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMediaError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      cancelRecordingRef.current = false;
      recordStartRef.current = Date.now();
      setRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);

        if (cancelRecordingRef.current) {
          chunksRef.current = [];
          return;
        }

        const elapsed = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const mime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];

        if (blob.size === 0) {
          setMediaError('Voice recording was empty. Please try again.');
          return;
        }

        const ext = mime.includes('ogg')
          ? '.ogg'
          : mime.includes('mp4')
            ? '.m4a'
            : '.webm';

        setBusyMedia(true);
        try {
          await onSendMedia({
            type: 'voice',
            files: [blob],
            filenames: [`voice-note${ext}`],
            durationSeconds: elapsed,
          });
        } catch {
          setMediaError('Could not send voice note.');
        } finally {
          setBusyMedia(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.round((Date.now() - recordStartRef.current) / 1000));
      }, 500);
    } catch {
      setMediaError('Microphone permission denied or unavailable.');
    }
  }

  function stopAndSendRecording() {
    if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
    cancelRecordingRef.current = false;
    recorderRef.current.stop();
  }

  function cancelRecording() {
    if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
    cancelRecordingRef.current = true;
    recorderRef.current.stop();
  }

  async function handleSubmitText(e: FormEvent) {
    e.preventDefault();
    if (pendingMedia) {
      await handleSendPendingMedia();
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed || disabled) return;
    setMediaError('');
    setDraft('');
    await onSendText(trimmed);
  }

  const hasPhotos = pendingMedia?.type === 'photo';
  const hasVideo = pendingMedia?.type === 'video';
  const photoCount = hasPhotos ? pendingMedia.files.length : 0;

  return (
    <div className="border-t border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221]">
      {mediaError && (
        <div className="px-3 pt-2 flex items-center justify-between gap-2">
          <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
            {mediaError}
          </p>
          <button
            type="button"
            onClick={() => setMediaError('')}
            aria-label="Dismiss error"
            className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
          >
            Close
          </button>
        </div>
      )}

      {/* Selected Photo(s) or Video Preview Bar */}
      {pendingMedia && (
        <div className="p-3 border-b border-[#F3EEFF] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
              {hasPhotos
                ? `Selected photos (${photoCount}/${MAX_PHOTOS})`
                : 'Video ready to send (1/1)'}
            </p>
            <button
              type="button"
              onClick={clearPendingMedia}
              aria-label="Cancel attachment"
              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#4B4458] dark:text-[#B8AECB] hover:bg-white dark:hover:bg-[#231B36] cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>

          {hasPhotos ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {pendingMedia.previewUrls.map((url, idx) => (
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
              {photoCount < MAX_PHOTOS && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  aria-label="Add another photo"
                  className="w-16 h-16 rounded-xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] text-[#6D28D9] dark:text-[#C4B5FD] flex flex-col items-center justify-center gap-0.5 shrink-0 hover:bg-white dark:hover:bg-[#231B36] cursor-pointer"
                >
                  <Plus size={16} />
                  <span className="text-[10px] font-bold">Add</span>
                </button>
              )}
            </div>
          ) : (
            <video
              src={pendingMedia.previewUrls[0]}
              controls
              className="w-40 h-24 rounded-xl bg-black object-cover"
            />
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={500}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption (optional)..."
              className="flex-1 min-h-[38px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] px-3 py-1.5 text-xs text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            <button
              type="button"
              onClick={handleSendPendingMedia}
              disabled={busyMedia || disabled}
              className="min-h-[38px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Send size={15} />
              <span>{busyMedia ? 'Sending...' : 'Send'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Hidden Gallery Inputs (Photos allow multiple 1-5; Video allows picking so >1 shows clear error) */}
      <input
        ref={photoInputRef}
        type="file"
        multiple
        accept="image/*"
        aria-label="Choose photos from gallery"
        className="hidden"
        onChange={handleSelectPhotos}
      />
      <input
        ref={videoInputRef}
        type="file"
        multiple
        accept="video/mp4,video/webm,video/quicktime,video/*"
        aria-label="Choose video from gallery"
        className="hidden"
        onChange={handleSelectVideo}
      />

      {/* Voice Note Recording Bar OR Normal Composer */}
      {recording ? (
        <div className="p-3 flex items-center justify-between gap-2 bg-[#FAF8FF] dark:bg-[#1E1633]">
          <button
            type="button"
            onClick={cancelRecording}
            aria-label="Cancel voice recording"
            className="min-w-[44px] min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-red-600 flex items-center justify-center cursor-pointer"
          >
            <Trash2 size={18} />
          </button>

          <div className="flex-1 flex items-center justify-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#6D28D9] animate-pulse" />
            <span className="text-sm font-semibold text-[#111111] dark:text-white tabular-nums">
              Recording {formatDuration(recordingSeconds)}
            </span>
          </div>

          <button
            type="button"
            onClick={stopAndSendRecording}
            aria-label="Stop and send voice note"
            className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Square size={14} fill="currentColor" />
            <span>Send</span>
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmitText} className="p-2.5 sm:p-3 flex items-center gap-1.5 sm:gap-2">
          {/* Hide Photo button if a Video is selected */}
          {!hasVideo && (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={disabled || busyMedia || photoCount >= MAX_PHOTOS}
              aria-label="Send photo"
              title="Send 1 to 5 photos"
              className="min-w-[42px] min-h-[44px] rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Camera size={20} />
            </button>
          )}

          {/* Hide Video button if Photos are selected */}
          {!hasPhotos && (
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              disabled={disabled || busyMedia || hasVideo}
              aria-label="Send video"
              title="Send 1 video"
              className="min-w-[42px] min-h-[44px] rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Video size={20} />
            </button>
          )}

          <input
            type="text"
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            disabled={disabled || busyMedia}
            className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 py-2 text-sm text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          />

          {draft.trim() || pendingMedia ? (
            <button
              type="submit"
              disabled={disabled || busyMedia}
              aria-label="Send message"
              className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Send size={18} />
            </button>
          ) : (
            <button
              type="button"
              onClick={startRecording}
              disabled={disabled || busyMedia}
              aria-label="Record voice note"
              title="Record voice note"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Mic size={19} />
            </button>
          )}
        </form>
      )}
    </div>
  );
}
