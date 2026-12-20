import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  Check,
  CornerUpLeft,
  Edit3,
  Mic,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  Plus,
  Send,
  Settings,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { CallMessageMeta } from '../types';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import {
  getPreferredAudioRecordingMime,
  requestMicrophonePermission,
  type MediaPermissionRetryLabel,
} from '../utils/mediaPermissions';
import { formatDuration } from '../utils/time';
import { formatVideoDuration, inspectVideoFile } from '../utils/videoUpload';
import { FullscreenMediaModal, PostVideoPlayer } from './MediaViewer';

const MAX_PHOTOS = 5;
const WAVEFORM_BARS = [
  32, 56, 44, 82, 68, 92, 52, 38, 74, 88, 60, 42, 78, 96, 64, 48, 84, 58, 40, 72, 90, 50, 62, 36,
];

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

  function seekToBar(index: number) {
    const audio = audioRef.current;
    if (!audio || effectiveDuration <= 0) return;
    const ratio = (index + 0.5) / WAVEFORM_BARS.length;
    audio.currentTime = Math.max(0, Math.min(effectiveDuration, ratio * effectiveDuration));
    setCurrentTime(audio.currentTime);
  }

  const effectiveDuration =
    duration > 0 ? duration : typeof durationSeconds === 'number' ? durationSeconds : 0;
  const progress =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
  const activeBarsCount = Math.round(progress * WAVEFORM_BARS.length);

  return (
    <div className="flex items-center gap-2.5 min-w-[205px] sm:min-w-[240px] py-0.5">
      <audio ref={audioRef} src={src} preload="metadata" className="hidden" />
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          isMine
            ? 'bg-white text-[#6D28D9] hover:bg-[#F5F3FF]'
            : 'bg-[#6D28D9] text-white hover:bg-[#5B21B6]'
        }`}
      >
        {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0 space-y-1.5">
        <div
          className="flex items-center gap-[3px] h-7 cursor-pointer"
          role="slider"
          aria-label="Voice note waveform progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
        >
          {WAVEFORM_BARS.map((heightPct, idx) => {
            const isFilled = idx < activeBarsCount;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => seekToBar(idx)}
                aria-label={`Seek to ${Math.round(((idx + 1) / WAVEFORM_BARS.length) * 100)}%`}
                className={`flex-1 rounded-full transition-colors cursor-pointer ${
                  isMine
                    ? isFilled
                      ? 'bg-white'
                      : 'bg-white/35 hover:bg-white/55'
                    : isFilled
                      ? 'bg-[#6D28D9] dark:bg-[#A78BFA]'
                      : 'bg-[#DDD6FE] dark:bg-[#3F335E] hover:bg-[#C4B5FD]'
                }`}
                style={{ height: `${Math.max(24, heightPct)}%` }}
              />
            );
          })}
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
  durationSeconds?: number;
}

interface ChatComposerProps {
  placeholder: string;
  disabled?: boolean;
  onTypingChange?: (isTyping: boolean) => void;
  onSendText: (text: string) => Promise<void> | void;
  onSendMedia: (params: {
    type: 'voice' | 'photo' | 'video';
    files: Array<File | Blob>;
    filenames: string[];
    caption?: string;
    durationSeconds?: number;
    onProgress?: (percent: number) => void;
  }) => Promise<void> | void;
}

const DEFAULT_RECORDING_BARS = [25, 45, 32, 60, 48, 72, 38, 56, 42, 64, 34, 52, 46, 30];

export function ChatComposer({
  placeholder,
  disabled = false,
  onTypingChange,
  onSendText,
  onSendMedia,
}: ChatComposerProps) {
  const [draft, setDraft] = useState('');
  const [caption, setCaption] = useState('');
  const [pendingMedia, setPendingMedia] = useState<PendingAttachment | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [waveformLevels, setWaveformLevels] = useState<number[]>(DEFAULT_RECORDING_BARS);
  const [busyMedia, setBusyMedia] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [micRetryInfo, setMicRetryInfo] = useState<{
    retryLabel: MediaPermissionRetryLabel;
    guidance: string;
  } | null>(null);
  const [settingsGuideOpen, setSettingsGuideOpen] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recordStartRef = useRef<number>(0);
  const cancelRecordingRef = useRef(false);
  const pendingUrlsRef = useRef<string[]>([]);
  const sendingTextRef = useRef(false);
  const typingStopTimerRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const isTypingEmittedRef = useRef(false);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;

  const stopTypingSignal = () => {
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (isTypingEmittedRef.current) {
      isTypingEmittedRef.current = false;
      lastTypingEmitRef.current = 0;
      onTypingChangeRef.current?.(false);
    }
  };

  const notifyTypingActivity = (nextValue: string) => {
    if (!nextValue.trim() || disabled) {
      stopTypingSignal();
      return;
    }
    const now = Date.now();
    if (!isTypingEmittedRef.current || now - lastTypingEmitRef.current >= 1200) {
      isTypingEmittedRef.current = true;
      lastTypingEmitRef.current = now;
      onTypingChangeRef.current?.(true);
    }
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      isTypingEmittedRef.current = false;
      lastTypingEmitRef.current = 0;
      onTypingChangeRef.current?.(false);
    }, 3000);
  };

  useEffect(() => {
    pendingUrlsRef.current = pendingMedia?.previewUrls ?? [];
  }, [pendingMedia]);

  function stopWaveformMonitor() {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setWaveformLevels(DEFAULT_RECORDING_BARS);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (animFrameRef.current !== null) {
        window.cancelAnimationFrame(animFrameRef.current);
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelRecordingRef.current = true;
        recorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      pendingUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (isTypingEmittedRef.current) {
        isTypingEmittedRef.current = false;
        onTypingChangeRef.current?.(false);
      }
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
    setPermissionDenied(false);
    setMicRetryInfo(null);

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
      if (!isAcceptableImageFile(file)) {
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

  async function handleSelectVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setMediaError('');
    setPermissionDenied(false);

    if (pendingMedia?.type === 'photo') {
      setMediaError('You cannot post photo and video together.');
      return;
    }

    if (picked.length > 1 || pendingMedia?.type === 'video') {
      setMediaError('You can only post 1 video.');
      return;
    }

    const file = picked[0];
    const check = await inspectVideoFile(file);
    if (check.ok === false) {
      setMediaError(check.error);
      return;
    }

    setPendingMedia({
      type: 'video',
      files: [file],
      previewUrls: [check.objectUrl],
      durationSeconds: check.durationSeconds,
    });
  }

  async function handleSendPendingMedia() {
    if (!pendingMedia || busyMedia || disabled) return;
    setBusyMedia(true);
    setUploadProgress(0);
    setMediaError('');
    const current = pendingMedia;
    const currentCaption = caption.trim();
    setPendingMedia(null);
    setCaption('');
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (videoInputRef.current) videoInputRef.current.value = '';

    try {
      const filesToSend =
        current.type === 'photo'
          ? await compressImageFiles(current.files, { maxDimension: 1080, maxBytes: 480 * 1024 })
          : current.files;

      await onSendMedia({
        type: current.type,
        files: filesToSend,
        filenames: filesToSend.map((f) => f.name),
        caption: currentCaption,
        durationSeconds: current.durationSeconds,
        onProgress: (pct) => setUploadProgress(pct),
      });
    } catch {
      setMediaError('Could not send media.');
    } finally {
      current.previewUrls.forEach((url) => URL.revokeObjectURL(url));
      setBusyMedia(false);
      setUploadProgress(null);
    }
  }

  function startWaveformMonitor(stream: MediaStream) {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(buffer);
        const bars: number[] = [];
        const step = Math.max(1, Math.floor(buffer.length / DEFAULT_RECORDING_BARS.length));
        for (let i = 0; i < DEFAULT_RECORDING_BARS.length; i++) {
          const val = buffer[(i * step) % buffer.length] || 0;
          bars.push(Math.max(20, Math.min(100, Math.round((val / 255) * 95) + 18)));
        }
        setWaveformLevels(bars);
        animFrameRef.current = window.requestAnimationFrame(tick);
      };
      animFrameRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Fallback animated pulse bars remain visible during recording
    }
  }

  async function startRecording() {
    setMediaError('');
    setPermissionDenied(false);
    setMicRetryInfo(null);

    if (typeof MediaRecorder === 'undefined') {
      setMediaError('Voice recording is not supported in this browser.');
      return;
    }

    const perm = await requestMicrophonePermission();
    if (!perm.ok) {
      setPermissionDenied(perm.isPermissionDenied);
      setMediaError(perm.message);
      setMicRetryInfo({ retryLabel: perm.retryLabel, guidance: perm.guidance });
      return;
    }

    const stream = perm.stream;
    setSettingsGuideOpen(false);
    streamRef.current = stream;

    try {
      const chosenMime = getPreferredAudioRecordingMime();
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
        stopWaveformMonitor();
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
            : mime.includes('wav')
              ? '.wav'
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
      startWaveformMonitor(stream);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.round((Date.now() - recordStartRef.current) / 1000));
      }, 500);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setMediaError('Could not start voice recording. Tap Allow Microphone to try again.');
      setMicRetryInfo({
        retryLabel: 'Allow Microphone',
        guidance: 'Allow microphone permission in browser settings and tap Allow Microphone.',
      });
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
    if (!trimmed || disabled || sendingTextRef.current) return;
    sendingTextRef.current = true;
    setMediaError('');
    setPermissionDenied(false);
    setDraft('');
    stopTypingSignal();
    try {
      await onSendText(trimmed);
    } finally {
      sendingTextRef.current = false;
    }
  }

  const hasPhotos = pendingMedia?.type === 'photo';
  const hasVideo = pendingMedia?.type === 'video';
  const photoCount = hasPhotos ? pendingMedia.files.length : 0;

  return (
    <div className="border-t border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221]">
      {mediaError && (
        <div className="px-3 pt-2.5 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <p
              role="alert"
              className={`text-xs font-semibold ${
                permissionDenied
                  ? 'text-[#5B21B6] dark:text-[#C4B5FD]'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {mediaError}
            </p>
            <button
              type="button"
              onClick={() => {
                setMediaError('');
                setPermissionDenied(false);
                setMicRetryInfo(null);
              }}
              aria-label="Dismiss error"
              className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] shrink-0 cursor-pointer"
            >
              Close
            </button>
          </div>
          {micRetryInfo && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void startRecording()}
                className="min-h-[34px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Mic size={13} />
                <span>{micRetryInfo.retryLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsGuideOpen(true)}
                className="min-h-[34px] px-2.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                How to enable
              </button>
            </div>
          )}
        </div>
      )}

      {/* Selected Photo(s) or Video Preview Bar */}
      {pendingMedia && (
        <div className="p-3 border-b border-[#F3EEFF] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
              {hasPhotos
                ? `Selected photos (${photoCount}/${MAX_PHOTOS})`
                : `Video (${formatVideoDuration(pendingMedia.durationSeconds)} · Max 0:30)`}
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
            <div className="max-w-[240px]">
              <PostVideoPlayer
                src={pendingMedia.previewUrls[0]}
                compact
                roundedClass="rounded-xl"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={500}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption (optional)..."
              className="flex-1 min-w-0 min-h-[38px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] px-3 py-1.5 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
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

      {busyMedia && uploadProgress !== null && (
        <div className="px-3 py-2 border-b border-zinc-100 dark:border-[#2C2342] bg-[#F5F2FB] dark:bg-[#1B1529] space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
            <span>Uploading media...</span>
            <span>{uploadProgress}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-[#4C1D95] transition-all duration-150"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Hidden Gallery Inputs */}
      <input
        ref={photoInputRef}
        type="file"
        multiple
        accept="image/*,.heic,.heif"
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
        <div className="p-3 flex items-center justify-between gap-2.5 bg-[#FAF8FF] dark:bg-[#1E1633]">
          <button
            type="button"
            onClick={cancelRecording}
            aria-label="Cancel voice recording"
            className="min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-red-600 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Trash2 size={16} />
            <span>Cancel</span>
          </button>

          <div className="flex-1 min-w-0 flex items-center gap-2.5 justify-center">
            <span
              className="w-3 h-3 rounded-full bg-red-600 animate-pulse shrink-0"
              aria-hidden="true"
            />
            <span className="text-sm font-bold text-[#111111] dark:text-white tabular-nums shrink-0">
              {formatDuration(recordingSeconds)}
            </span>
            <div className="flex items-center gap-[3px] h-7 flex-1 max-w-[140px]" aria-hidden="true">
              {waveformLevels.map((lvl, idx) => (
                <span
                  key={idx}
                  className="flex-1 rounded-full bg-[#6D28D9] dark:bg-[#A78BFA] transition-all duration-100"
                  style={{ height: `${lvl}%` }}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={stopAndSendRecording}
            aria-label="Send voice note"
            className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Send size={15} />
            <span>Send</span>
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmitText} className="p-2.5 sm:p-3 flex items-center gap-1.5 sm:gap-2">
          {/* Photo button */}
          {!hasVideo && (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={disabled || busyMedia || photoCount >= MAX_PHOTOS}
              aria-label="Send photo"
              title="Send 1 to 5 photos"
              className="min-w-[40px] min-h-[44px] rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Camera size={20} />
            </button>
          )}

          {/* Video button */}
          {!hasPhotos && (
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              disabled={disabled || busyMedia || hasVideo}
              aria-label="Send video"
              title="Send 1 video"
              className="min-w-[40px] min-h-[44px] rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-45 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Video size={20} />
            </button>
          )}

          {/* Big, Visible, Purple Microphone Button beside Photo and Video icons (Always Visible) */}
          <button
            type="button"
            onClick={startRecording}
            disabled={disabled || busyMedia}
            aria-label="Record voice note"
            title="Record voice note"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white shadow-xs flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Mic size={22} />
          </button>

          <input
            type="text"
            maxLength={1000}
            value={draft}
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              notifyTypingActivity(next);
            }}
            placeholder={placeholder}
            disabled={disabled || busyMedia}
            className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 py-2 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
          />

          <button
            type="submit"
            disabled={disabled || busyMedia || (!draft.trim() && !pendingMedia)}
            aria-label="Send message"
            className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Send size={18} />
          </button>
        </form>
      )}

      {/* Microphone Browser Settings Guidance Sheet */}
      {settingsGuideOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSettingsGuideOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                  <Settings size={20} />
                </div>
                <h3 className="font-display text-base font-bold text-[#111111] dark:text-white">
                  Allow Microphone Access
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsGuideOpen(false)}
                aria-label="Close"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-[#4B4458] dark:text-[#D0C7E2] leading-relaxed">
              <p>
                Your browser blocked microphone access for this site. Follow these steps to turn it on:
              </p>
              <ol className="list-decimal pl-4 space-y-1.5">
                <li>
                  Tap the <span className="font-semibold text-[#111111] dark:text-white">lock or tune icon</span> next to the website address bar.
                </li>
                <li>
                  Open <span className="font-semibold text-[#111111] dark:text-white">Permissions</span> or <span className="font-semibold text-[#111111] dark:text-white">Site settings</span>.
                </li>
                <li>
                  Set <span className="font-semibold text-[#111111] dark:text-white">Microphone</span> to <span className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">Allow</span>, then tap Try Microphone Again below.
                </li>
              </ol>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setSettingsGuideOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#4B4458] dark:text-[#D0C7E2] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={startRecording}
                className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Mic size={16} />
                <span>Try Microphone Again</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface MessageReplyBarProps {
  senderName: string;
  previewText: string;
  onCancel: () => void;
}

export function MessageReplyBar({ senderName, previewText, onCancel }: MessageReplyBarProps) {
  return (
    <div className="px-3.5 py-2 border-t border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] flex items-center justify-between gap-2">
      <div className="min-w-0 flex-1 pl-2.5 border-l-2 border-[#6D28D9] dark:border-[#A78BFA]">
        <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] truncate">
          Replying to {senderName}
        </p>
        <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
          {previewText || 'Media message'}
        </p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel reply"
        className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-white dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
      >
        <X size={16} />
      </button>
    </div>
  );
}

interface MessageEditBarProps {
  initialText: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (nextText: string) => Promise<void> | void;
}

export function MessageEditBar({
  initialText,
  busy,
  onCancel,
  onSave,
}: MessageEditBarProps) {
  const [text, setText] = useState(initialText);

  useEffect(() => {
    setText(initialText);
  }, [initialText]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    void onSave(trimmed);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] inline-flex items-center gap-1.5">
          <Edit3 size={13} />
          <span>Edit Message</span>
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
        >
          Cancel
        </button>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Edit message..."
          autoFocus
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] px-3.5 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Check size={15} />
          <span>{busy ? 'Saving...' : 'Save'}</span>
        </button>
      </div>
    </form>
  );
}

interface MessageActionModalProps {
  isOpen: boolean;
  previewText: string;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function MessageActionModal({
  isOpen,
  previewText,
  canEdit,
  canDelete,
  onClose,
  onReply,
  onEdit,
  onDelete,
}: MessageActionModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Message actions"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xs bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-2 shadow-2xl"
      >
        <p className="px-2 py-1 text-xs text-[#5B4B75] dark:text-[#B8AECB] truncate border-b border-[#F3EEFF] dark:border-[#2C2342]">
          {previewText || 'Media message'}
        </p>

        <button
          type="button"
          onClick={() => {
            onClose();
            onReply();
          }}
          className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-left text-sm font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <CornerUpLeft size={17} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
          <span>Reply</span>
        </button>

        {canEdit && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onEdit();
            }}
            className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-left text-sm font-semibold text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
          >
            <Edit3 size={17} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
            <span>Edit</span>
          </button>
        )}

        {canDelete && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onDelete();
            }}
            className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-left text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <Trash2 size={17} />
            <span>Delete</span>
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B4B75] dark:text-[#B8AECB] cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

interface MessageDeleteConfirmModalProps {
  isOpen: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MessageDeleteConfirmModal({
  isOpen,
  busy,
  onCancel,
  onConfirm,
}: MessageDeleteConfirmModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
        <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
          Delete Message?
        </h2>
        <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
          This message will be deleted for everyone.
        </p>
        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
          >
            {busy ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface CallMessageBubbleProps {
  content: string;
  durationSeconds?: number | null;
  callMeta?: CallMessageMeta | null;
  isMine: boolean;
  onCallBack?: (callType: 'audio' | 'video') => void;
}

export function CallMessageBubble({
  content,
  durationSeconds,
  callMeta,
  isMine,
  onCallBack,
}: CallMessageBubbleProps) {
  const inferredVideo =
    callMeta?.callType === 'video' || content.toLowerCase().includes('video');
  const callType: 'audio' | 'video' = inferredVideo ? 'video' : 'audio';
  const status = callMeta?.status
    ? callMeta.status
    : content.toLowerCase().includes('missed')
      ? 'missed'
      : content.toLowerCase().includes('declined')
        ? 'declined'
        : content.toLowerCase().includes('calling') || content.toLowerCase().includes('ongoing')
          ? 'calling'
          : 'ended';

  const isMissedOrDeclined = status === 'missed' || status === 'declined';
  const isAnswered = status === 'ended' || status === 'connected';
  const resolvedDuration =
    typeof callMeta?.durationSeconds === 'number' && callMeta.durationSeconds > 0
      ? callMeta.durationSeconds
      : typeof durationSeconds === 'number' && durationSeconds > 0
        ? durationSeconds
        : null;

  const callTypeLabel = callType === 'video' ? 'Video Call' : 'Audio Call';

  const titleText = isMissedOrDeclined
    ? `Missed ${callTypeLabel}`
    : status === 'ended' && resolvedDuration
      ? `${callTypeLabel} • ${formatDuration(resolvedDuration)}`
      : callTypeLabel;

  const subText =
    status === 'calling'
      ? 'Calling...'
      : status === 'connected'
        ? 'Ongoing call'
        : status === 'missed'
          ? isMine
            ? 'No answer'
            : 'Tap to call back'
          : status === 'declined'
            ? 'Declined'
            : resolvedDuration
              ? isMine
                ? 'Outgoing call'
                : 'Incoming call'
              : content || 'Ended';

  return (
    <div
      className={`flex items-center gap-3 rounded-xl px-2.5 py-2 min-w-[215px] ${
        isMine ? 'bg-white/15' : 'bg-[#F5F3FF] dark:bg-[#1E182D]'
      }`}
    >
      <div
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
          isMissedOrDeclined
            ? isMine
              ? 'bg-red-500 text-white'
              : 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400'
            : isAnswered
              ? isMine
                ? 'bg-[#7C3AED] text-white'
                : 'bg-[#EDE9FE] dark:bg-[#2A2A30] text-[#7C3AED] dark:text-[#A855F7]'
              : isMine
                ? 'bg-white/20 text-white'
                : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#6D28D9] dark:text-[#C4B5FD]'
        }`}
      >
        {isMissedOrDeclined ? (
          <PhoneMissed size={17} />
        ) : callType === 'video' ? (
          <Video size={17} />
        ) : isMine ? (
          <PhoneOutgoing size={17} />
        ) : (
          <PhoneIncoming size={17} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p
          className={`text-xs font-bold truncate ${
            isMissedOrDeclined && !isMine
              ? 'text-red-600 dark:text-red-400'
              : isMine
                ? 'text-white'
                : 'text-[#111111] dark:text-white'
          }`}
        >
          {titleText}
        </p>
        <p
          className={`text-[11px] truncate tabular-nums ${
            isMine ? 'text-white/85' : 'text-[#5B4B75] dark:text-[#B8AECB]'
          }`}
        >
          {subText}
        </p>
      </div>

      {onCallBack && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCallBack(callType);
          }}
          aria-label={`Call back (${callType})`}
          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
            isMine
              ? 'bg-white/20 hover:bg-white/30 text-white'
              : 'bg-[#6D28D9] hover:bg-[#5B21B6] text-white'
          }`}
        >
          {callType === 'video' ? <Video size={14} /> : <Phone size={14} />}
        </button>
      )}
    </div>
  );
}

