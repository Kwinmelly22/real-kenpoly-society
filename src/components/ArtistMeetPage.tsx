import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  Crown,
  Headphones,
  Loader2,
  MapPin,
  MessageCircle,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  BORI_LOCATIONS,
  SINGER_GENRES,
  SINGER_VOCAL_TYPES,
} from '../constants/kenpoly';
import type { SingerProfile, SingerSong, User, UserSummary } from '../types';
import {
  getPreferredAudioRecordingMime,
  requestMicrophonePermission,
} from '../utils/mediaPermissions';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatVideoDuration, inspectVideoFile, uploadFormDataWithProgress } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { PostVideoPlayer } from './MediaViewer';

interface ArtistMeetPageProps {
  token: string;
  currentUser: User;
  initialArtistId?: string | null;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onShareToast: (msg: string) => void;
}

const PREVIEW_MAX_SECONDS = 30;
const FILTER_TABS = ['All Singers', ...SINGER_GENRES] as const;

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function ArtistMeetPage({
  token,
  currentUser,
  initialArtistId = null,
  onBack,
  onOpenProfile,
  onOpenChat,
  onShareToast,
}: ArtistMeetPageProps) {
  const [singers, setSingers] = useState<SingerProfile[]>([]);
  const [mySingerProfile, setMySingerProfile] = useState<SingerProfile | null>(null);
  const [totalSingers, setTotalSingers] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Search & Genre filters
  const [selectedGenre, setSelectedGenre] = useState<string>('All Singers');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Shared 30s Preview Audio Player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingTrackKey, setPlayingTrackKey] = useState<string | null>(null);
  const [playingAudioUrl, setPlayingAudioUrl] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(PREVIEW_MAX_SECONDS);
  const [audioLoadingKey, setAudioLoadingKey] = useState<string | null>(null);

  // Selected Singer Profile Modal
  const [selectedSinger, setSelectedSinger] = useState<SingerProfile | null>(null);
  const [followBusyIds, setFollowBusyIds] = useState<Record<string, boolean>>({});
  const [collabToggleBusy, setCollabToggleBusy] = useState(false);

  // Join as a Singer Modal
  const [joinOpen, setJoinOpen] = useState(false);
  const [stageName, setStageName] = useState(currentUser.fullName);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [vocalType, setVocalType] = useState<string>(SINGER_VOCAL_TYPES[0]);
  const [location, setLocation] = useState<string>('Port Harcourt');
  const [bio, setBio] = useState('');
  const [sampleTitle, setSampleTitle] = useState('');
  const [availableForCollab, setAvailableForCollab] = useState(true);
  const [sampleAudioFile, setSampleAudioFile] = useState<File | null>(null);
  const [samplePreviewUrl, setSamplePreviewUrl] = useState<string | null>(null);
  const [joinSubmitting, setJoinSubmitting] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [voiceMicRetry, setVoiceMicRetry] = useState<{
    label: string;
    guidance: string;
  } | null>(null);
  const sampleFileInputRef = useRef<HTMLInputElement | null>(null);

  // Voice Note Recorder for Join Modal
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Add Song / Singing Video Modal (for Approved Singers)
  const [addMediaOpen, setAddMediaOpen] = useState(false);
  const [addMediaKind, setAddMediaKind] = useState<'song' | 'video'>('song');
  const [addMediaTitle, setAddMediaTitle] = useState('');
  const [addMediaFile, setAddMediaFile] = useState<File | null>(null);
  const [addMediaDuration, setAddMediaDuration] = useState<number>(0);
  const [addMediaPercent, setAddMediaPercent] = useState(0);
  const [addMediaSaving, setAddMediaSaving] = useState(false);
  const [addMediaError, setAddMediaError] = useState('');
  const [deletingMediaId, setDeletingMediaId] = useState<string | null>(null);
  const addMediaInputRef = useRef<HTMLInputElement | null>(null);

  // Collab Request Modal
  const [collabTarget, setCollabTarget] = useState<SingerProfile | null>(null);
  const [collabSongIdea, setCollabSongIdea] = useState('');
  const [collabMessage, setCollabMessage] = useState('');
  const [collabSubmitting, setCollabSubmitting] = useState(false);
  const [collabError, setCollabError] = useState('');
  const [collabSentUser, setCollabSentUser] = useState<UserSummary | null>(null);

  // Debounce search input
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Cleanup preview audio + object URLs + microphone stream on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
      }
      if (recorderStreamRef.current) {
        recorderStreamRef.current.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (samplePreviewUrl) {
        URL.revokeObjectURL(samplePreviewUrl);
      }
    };
  }, [samplePreviewUrl]);

  const stopAudioPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingTrackKey(null);
    setPlayingAudioUrl(null);
    setAudioCurrentTime(0);
    setAudioLoadingKey(null);
  }, []);

  const togglePlayTrack = useCallback(
    (trackKey: string, audioUrl: string, limitTo30Sec = true) => {
      if (!audioUrl) return;
      const el = audioRef.current;
      if (!el) return;

      if (playingTrackKey === trackKey && playingAudioUrl === audioUrl) {
        if (!el.paused) {
          el.pause();
          setPlayingTrackKey(null);
        } else {
          void el.play().catch(() => {
            onShareToast('Tap play again to listen to this voice sample.');
          });
          setPlayingTrackKey(trackKey);
        }
        return;
      }

      setAudioLoadingKey(trackKey);
      setPlayingTrackKey(trackKey);
      setPlayingAudioUrl(audioUrl);
      setAudioCurrentTime(0);
      setAudioDuration(PREVIEW_MAX_SECONDS);

      el.pause();
      el.src = audioUrl;
      el.currentTime = 0;
      el.dataset.previewLimit = limitTo30Sec ? String(PREVIEW_MAX_SECONDS) : '0';

      el.play()
        .then(() => {
          setAudioLoadingKey(null);
        })
        .catch(() => {
          setAudioLoadingKey(null);
          setPlayingTrackKey(null);
          onShareToast('Could not play audio sample.');
        });
    },
    [onShareToast, playingAudioUrl, playingTrackKey],
  );

  const buildFeedUrl = useCallback(
    (offset: number, genreOverride?: string, queryOverride?: string) => {
      const params = new URLSearchParams();
      params.set('limit', '10');
      params.set('offset', String(offset));
      const genre = genreOverride ?? selectedGenre;
      const q = queryOverride ?? debouncedQuery;
      if (genre && genre !== 'All Singers') {
        params.set('genre', genre);
      }
      if (q) {
        params.set('q', q);
      }
      return `/api/artist-meet/singers?${params.toString()}`;
    },
    [debouncedQuery, selectedGenre],
  );

  const loadSingers = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError('');
      try {
        const res = await fetchWithTimeout(
          buildFeedUrl(0),
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setLoadError(
            typeof data.error === 'string'
              ? data.error
              : 'Could not load singers right now.',
          );
          return;
        }
        const loadedList = Array.isArray(data.singers) ? (data.singers as SingerProfile[]) : [];
        setSingers(loadedList);
        setMySingerProfile((data.mySingerProfile as SingerProfile | null) ?? null);
        setHasMore(Boolean(data.hasMore));
        setTotalSingers(Number(data.total || 0));

        // Keep open modal synced with fresh data
        setSelectedSinger((prev) => {
          if (!prev) return null;
          return loadedList.find((s) => s.userId === prev.userId) ?? prev;
        });
      } catch {
        setLoadError('Network timeout. Tap Retry.');
      } finally {
        setLoading(false);
      }
    },
    [buildFeedUrl, token],
  );

  useEffect(() => {
    void loadSingers(false);
  }, [loadSingers]);

  // Open specific singer profile if navigated from notification
  useEffect(() => {
    if (!initialArtistId) return;
    const matched = singers.find((s) => s.userId === initialArtistId);
    if (matched) {
      setSelectedSinger(matched);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/artist-meet/singers?singerId=${encodeURIComponent(initialArtistId)}&limit=1`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && Array.isArray(data.singers) && data.singers[0]) {
          setSelectedSinger(data.singers[0] as SingerProfile);
        }
      } catch {
        // Ignore if not an approved singer
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialArtistId, singers, token]);

  async function handleLoadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchWithTimeout(
        buildFeedUrl(singers.length),
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.singers)) {
        const extra = data.singers as SingerProfile[];
        setSingers((prev) => {
          const seen = new Set(prev.map((s) => s.userId));
          return [...prev, ...extra.filter((s) => !seen.has(s.userId))];
        });
        setHasMore(Boolean(data.hasMore));
      }
    } catch {
      onShareToast('Could not load more singers. Tap to retry.');
    } finally {
      setLoadingMore(false);
    }
  }

  // Instant client-side filtering on top of loaded singers so tapping a genre or typing shows instant results
  const visibleSingers = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return singers.filter((s) => {
      if (selectedGenre !== 'All Singers') {
        const matches = s.genres.some((g) => g.toLowerCase() === selectedGenre.toLowerCase());
        if (!matches) return false;
      }
      if (q) {
        const hay = [
          s.stageName,
          s.user.fullName,
          s.user.nickname,
          ...s.genres,
          s.vocalType,
          s.location,
          s.bio,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [searchInput, selectedGenre, singers]);

  // Open Join as a Singer Modal
  function openJoinModal() {
    setJoinError('');
    if (mySingerProfile) {
      setStageName(mySingerProfile.stageName || currentUser.fullName);
      setSelectedGenres(mySingerProfile.genres || []);
      setVocalType(mySingerProfile.vocalType || SINGER_VOCAL_TYPES[0]);
      setLocation(mySingerProfile.location || 'Port Harcourt');
      setBio(mySingerProfile.bio || '');
      setSampleTitle(mySingerProfile.sampleSongTitle || '');
      setAvailableForCollab(mySingerProfile.availableForCollab);
    } else {
      setStageName(currentUser.fullName);
      setSelectedGenres([]);
      setVocalType(SINGER_VOCAL_TYPES[0]);
      setLocation('Port Harcourt');
      setBio('');
      setSampleTitle('');
      setAvailableForCollab(true);
    }
    setSampleAudioFile(null);
    if (samplePreviewUrl) {
      URL.revokeObjectURL(samplePreviewUrl);
      setSamplePreviewUrl(null);
    }
    setJoinOpen(true);
  }

  function toggleJoinGenre(genre: string) {
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre],
    );
  }

  function handleSelectSampleAudio(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setJoinError('Sample song must be under 20MB.');
      return;
    }
    if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    setSampleAudioFile(file);
    setSamplePreviewUrl(URL.createObjectURL(file));
    if (!sampleTitle.trim()) {
      setSampleTitle(file.name.replace(/\.[^/.]+$/, '').slice(0, 60));
    }
    setJoinError('');
  }

  async function startVoiceRecording() {
    setJoinError('');
    setVoiceMicRetry(null);
    if (typeof MediaRecorder === 'undefined') {
      setJoinError('Voice recording is unavailable. Please upload an audio file instead.');
      return;
    }

    stopAudioPlayback();
    const perm = await requestMicrophonePermission();
    if (!perm.ok) {
      setJoinError(perm.message);
      setVoiceMicRetry({ label: perm.retryLabel, guidance: perm.guidance });
      return;
    }

    const stream = perm.stream;
    recorderStreamRef.current = stream;

    try {
      const mimeType = getPreferredAudioRecordingMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorderChunksRef.current = [];
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recorderChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalType = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalType.includes('mp4') ? 'm4a' : finalType.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recorderChunksRef.current, { type: finalType });
        if (blob.size > 0) {
          const recordedFile = new File([blob], `voice-sample-${Date.now()}.${ext}`, {
            type: finalType,
          });
          setSampleAudioFile(recordedFile);
          setSamplePreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(recordedFile);
          });
          if (!sampleTitle.trim()) {
            setSampleTitle('My Voice Note Sample');
          }
        }
        if (recorderStreamRef.current) {
          recorderStreamRef.current.getTracks().forEach((tr) => tr.stop());
          recorderStreamRef.current = null;
        }
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setIsRecording(false);
      };

      recorder.start();
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((prev) => {
          const next = prev + 1;
          if (next >= PREVIEW_MAX_SECONDS) {
            recorder.stop();
          }
          return next;
        });
      }, 1000);
    } catch {
      stream.getTracks().forEach((tr) => tr.stop());
      recorderStreamRef.current = null;
      setJoinError('Could not start voice recording. Tap Allow Microphone to try again.');
      setVoiceMicRetry({
        label: 'Allow Microphone',
        guidance: 'Allow microphone permission in browser settings and tap Allow Microphone.',
      });
    }
  }

  function stopVoiceRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }

  async function handleSubmitJoin(e: FormEvent) {
    e.preventDefault();
    if (joinSubmitting) return;
    setJoinError('');

    if (stageName.trim().length < 2) {
      setJoinError('Please enter your Stage Name (at least 2 characters).');
      return;
    }
    if (selectedGenres.length === 0) {
      setJoinError('Please select at least one singing genre.');
      return;
    }
    if (!location.trim()) {
      setJoinError('Please enter your location.');
      return;
    }
    if (bio.trim().length < 3) {
      setJoinError('Please write a short bio about what you sing.');
      return;
    }
    if (!sampleAudioFile) {
      setJoinError('Please upload or record a sample song / voice note to prove you sing.');
      return;
    }

    setJoinSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('stageName', stageName.trim());
      fd.append('genres', JSON.stringify(selectedGenres));
      fd.append('vocalType', vocalType);
      fd.append('location', location.trim());
      fd.append('bio', bio.trim());
      fd.append('sampleSongTitle', sampleTitle.trim() || `${stageName.trim()} - Voice Sample`);
      fd.append('availableForCollab', String(availableForCollab));
      fd.append('sampleAudio', sampleAudioFile);

      const res = await fetchWithTimeout(
        '/api/artist-meet/singers/apply',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
        45_000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJoinError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not submit singer application.',
        );
        return;
      }

      if (data.singer) {
        setMySingerProfile(data.singer as SingerProfile);
      }
      setJoinOpen(false);
      onShareToast('Application submitted! Waiting for Admin approval.');
      await loadSingers(true);
    } catch {
      setJoinError('Network timeout while uploading your sample song. Please try again.');
    } finally {
      setJoinSubmitting(false);
    }
  }

  async function handleFollowToggle(singer: SingerProfile) {
    if (singer.userId === currentUser.id) return;
    if (followBusyIds[singer.userId]) return;

    const prevFollow = singer.isFollowing;
    const prevCount = singer.followersCount;
    const nextFollow = !prevFollow;
    const nextCount = Math.max(0, prevCount + (nextFollow ? 1 : -1));

    setFollowBusyIds((m) => ({ ...m, [singer.userId]: true }));
    setSingers((prev) =>
      prev.map((s) =>
        s.userId === singer.userId
          ? { ...s, isFollowing: nextFollow, followersCount: nextCount }
          : s,
      ),
    );
    setSelectedSinger((prev) =>
      prev && prev.userId === singer.userId
        ? { ...prev, isFollowing: nextFollow, followersCount: nextCount }
        : prev,
    );

    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/singers/${encodeURIComponent(singer.userId)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error('failed');
      }
      setSingers((prev) =>
        prev.map((s) =>
          s.userId === singer.userId
            ? {
                ...s,
                isFollowing: Boolean(data.isFollowing),
                followersCount: Number(data.followersCount ?? nextCount),
              }
            : s,
        ),
      );
      setSelectedSinger((prev) =>
        prev && prev.userId === singer.userId
          ? {
              ...prev,
              isFollowing: Boolean(data.isFollowing),
              followersCount: Number(data.followersCount ?? nextCount),
            }
          : prev,
      );
    } catch {
      setSingers((prev) =>
        prev.map((s) =>
          s.userId === singer.userId
            ? { ...s, isFollowing: prevFollow, followersCount: prevCount }
            : s,
        ),
      );
      setSelectedSinger((prev) =>
        prev && prev.userId === singer.userId
          ? { ...prev, isFollowing: prevFollow, followersCount: prevCount }
          : prev,
      );
      onShareToast('Could not update follow status.');
    } finally {
      setFollowBusyIds((m) => {
        const next = { ...m };
        delete next[singer.userId];
        return next;
      });
    }
  }

  async function handleToggleMyCollabAvailability() {
    if (!mySingerProfile || collabToggleBusy) return;
    const nextVal = !mySingerProfile.availableForCollab;
    setCollabToggleBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/artist-meet/singers/me',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ availableForCollab: nextVal }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.singer) {
        const updated = data.singer as SingerProfile;
        setMySingerProfile(updated);
        setSingers((prev) =>
          prev.map((s) => (s.userId === updated.userId ? updated : s)),
        );
        setSelectedSinger((prev) =>
          prev && prev.userId === updated.userId ? updated : prev,
        );
        onShareToast(
          nextVal
            ? 'You are now listed as Available for Collab.'
            : 'Collab status set to Not Available.',
        );
      }
    } catch {
      onShareToast('Could not update collab availability.');
    } finally {
      setCollabToggleBusy(false);
    }
  }

  function openAddMediaModal(kind: 'song' | 'video') {
    setAddMediaKind(kind);
    setAddMediaTitle('');
    setAddMediaFile(null);
    setAddMediaDuration(0);
    setAddMediaPercent(0);
    setAddMediaError('');
    setAddMediaOpen(true);
  }

  async function handleSelectAddMediaFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAddMediaError('');

    if (addMediaKind === 'video') {
      try {
        const info = await inspectVideoFile(file);
        if (!info.ok) {
          setAddMediaError(info.error);
          return;
        }
        URL.revokeObjectURL(info.objectUrl);
        if (info.durationSeconds > 30.05) {
          setAddMediaError(
            `Singing video must be 30 seconds or less (selected is ${formatVideoDuration(info.durationSeconds)}).`,
          );
          return;
        }
        setAddMediaFile(file);
        setAddMediaDuration(info.durationSeconds);
      } catch (err) {
        setAddMediaError(err instanceof Error ? err.message : 'Invalid video file.');
      }
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setAddMediaError('Song file must be under 20MB.');
      return;
    }
    setAddMediaFile(file);
    if (!addMediaTitle.trim()) {
      setAddMediaTitle(file.name.replace(/\.[^/.]+$/, '').slice(0, 60));
    }
  }

  async function handleSubmitAddMedia(e: FormEvent) {
    e.preventDefault();
    if (addMediaSaving) return;
    setAddMediaError('');
    if (addMediaTitle.trim().length < 2) {
      setAddMediaError('Please enter a title (at least 2 characters).');
      return;
    }
    if (!addMediaFile) {
      setAddMediaError(
        addMediaKind === 'video' ? 'Please choose a singing video.' : 'Please choose a song file.',
      );
      return;
    }

    setAddMediaSaving(true);
    setAddMediaPercent(0);
    try {
      const fd = new FormData();
      fd.append('mediaKind', addMediaKind);
      fd.append('title', addMediaTitle.trim());
      if (addMediaDuration > 0) {
        fd.append('durationSeconds', String(addMediaDuration));
      }
      fd.append('media', addMediaFile);

      const { ok, status, data } = await uploadFormDataWithProgress({
        url: '/api/artist-meet/singers/me/songs',
        token,
        formData: fd,
        onProgress: setAddMediaPercent,
      });
      if (!ok || status >= 400) {
        setAddMediaError(
          typeof data.error === 'string' ? data.error : 'Upload failed.',
        );
        return;
      }

      setAddMediaOpen(false);
      onShareToast(addMediaKind === 'video' ? 'Singing video added!' : 'Song added to your profile!');
      await loadSingers(true);
    } catch {
      setAddMediaError('Network timeout during upload.');
    } finally {
      setAddMediaSaving(false);
    }
  }

  async function handleDeleteMyMedia(mediaId: string) {
    if (deletingMediaId) return;
    setDeletingMediaId(mediaId);
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/singers/me/songs/${encodeURIComponent(mediaId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not delete.');
        return;
      }
      onShareToast('Removed from your singer profile.');
      await loadSingers(true);
    } catch {
      onShareToast('Could not remove item.');
    } finally {
      setDeletingMediaId(null);
    }
  }

  function openCollabModal(singer: SingerProfile) {
    if (singer.userId === currentUser.id) {
      onShareToast('This is your own Singer profile.');
      return;
    }
    setCollabTarget(singer);
    setCollabSongIdea('');
    setCollabMessage('');
    setCollabError('');
    setCollabSentUser(null);
  }

  async function handleSubmitCollab(e: FormEvent) {
    e.preventDefault();
    if (!collabTarget || collabSubmitting) return;
    setCollabError('');

    if (collabSongIdea.trim().length < 2 && collabMessage.trim().length < 3) {
      setCollabError('Please enter your collab idea or message.');
      return;
    }

    setCollabSubmitting(true);
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/singers/${encodeURIComponent(collabTarget.userId)}/collab`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            songIdea: collabSongIdea.trim(),
            message: collabMessage.trim(),
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCollabError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not send collab request.',
        );
        return;
      }

      setCollabSentUser(collabTarget.user);
      onShareToast(`Collab request sent to ${collabTarget.stageName}!`);
    } catch {
      setCollabError('Network timeout. Please try again.');
    } finally {
      setCollabSubmitting(false);
    }
  }

  function renderSongRow(
    trackKey: string,
    song: SingerSong,
    canDelete: boolean,
  ) {
    const isPlaying = playingTrackKey === trackKey;
    const isLoadingAudio = audioLoadingKey === trackKey;
    const elapsed = isPlaying ? Math.min(audioCurrentTime, PREVIEW_MAX_SECONDS) : 0;
    const maxSec = Math.min(audioDuration || PREVIEW_MAX_SECONDS, PREVIEW_MAX_SECONDS);
    const pct = isPlaying ? Math.min(100, Math.round((elapsed / Math.max(1, maxSec)) * 100)) : 0;

    return (
      <div
        key={song.id}
        onClick={(e) => e.stopPropagation()}
        className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-2.5 space-y-2"
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => togglePlayTrack(trackKey, song.audioUrl, true)}
            aria-label={isPlaying ? `Pause ${song.title}` : `Play ${song.title}`}
            className="w-10 h-10 rounded-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white flex items-center justify-center shrink-0 shadow-xs cursor-pointer"
          >
            {isLoadingAudio ? (
              <Loader2 size={16} className="animate-spin" />
            ) : isPlaying ? (
              <Pause size={16} />
            ) : (
              <Play size={16} className="ml-0.5" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
              {song.title}
            </p>
            <p className="text-[11px] text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums">
              {isPlaying
                ? `${formatTimer(elapsed)} / ${formatTimer(maxSec)} (30s preview)`
                : song.isSample
                  ? '30s voice sample'
                  : '30s song preview'}
            </p>
          </div>

          {canDelete && !song.isSample && (
            <button
              type="button"
              disabled={deletingMediaId === song.id}
              onClick={() => void handleDeleteMyMedia(song.id)}
              aria-label="Delete song"
              className="min-w-[34px] min-h-[34px] rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center cursor-pointer"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>

        <div className="w-full h-1.5 rounded-full bg-[#EDE9FE] dark:bg-[#2C2342] overflow-hidden">
          <div
            className="h-full bg-[#6D28D9] transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Artist Meet - Singers Only"
      className="min-h-screen bg-[#FAF8FF] dark:bg-[#0E0B16] pb-16 max-w-full box-border overflow-x-hidden"
    >
      {/* Hidden Shared HTML5 Audio Player for 30s Song/Voice Previews */}
      <audio
        ref={audioRef}
        preload="none"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setAudioDuration(Math.min(el.duration, PREVIEW_MAX_SECONDS));
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setAudioCurrentTime(el.currentTime);
          const limit = Number(el.dataset.previewLimit || PREVIEW_MAX_SECONDS);
          if (limit > 0 && el.currentTime >= limit) {
            el.pause();
            el.currentTime = 0;
            setPlayingTrackKey(null);
            setAudioCurrentTime(0);
          }
        }}
        onEnded={() => {
          setPlayingTrackKey(null);
          setAudioCurrentTime(0);
        }}
        onPause={() => {
          if (audioRef.current && audioRef.current.ended) {
            setPlayingTrackKey(null);
          }
        }}
      />

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#161221]/95 backdrop-blur-md border-b border-[#EDE9FE] dark:border-[#2C2342] px-3 py-3 space-y-2.5 max-w-full box-border">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                stopAudioPlayback();
                onBack();
              }}
              aria-label="Back to Explore"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#111111] dark:text-white hover:bg-[#F5F2FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-extrabold text-[#111111] dark:text-white truncate">
                Artist Meet - Singers Only
              </h1>
              <p className="text-[11px] sm:text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                Meet singers, listen to their voice, connect and collaborate
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadSingers(false)}
              aria-label="Refresh singers"
              className="min-w-[38px] min-h-[38px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center cursor-pointer"
            >
              <RefreshCw size={15} />
            </button>

            {mySingerProfile?.approvalStatus === 'approved' && !mySingerProfile.isDisabled ? (
              <button
                type="button"
                onClick={() => setSelectedSinger(mySingerProfile)}
                className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Mic size={14} />
                <span>My Profile</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openJoinModal}
                className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus size={14} />
                <span>Join as a Singer</span>
              </button>
            )}
          </div>
        </div>

        {/* Search bar: Name, stage name, or genre */}
        <div className="relative">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6D28D9]/70 dark:text-[#C4B5FD]/70 pointer-events-none"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name, stage name, or genre"
            aria-label="Search by name, stage name, or genre"
            className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-base text-[#111111] dark:text-white placeholder:text-[#6B6180] dark:placeholder:text-[#9D92B6]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Horizontal Scrollable Genre Filters */}
        <div
          role="tablist"
          aria-label="Singer genre filters"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
        >
          {FILTER_TABS.map((genre) => {
            const active = selectedGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedGenre(genre)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#6D28D9] text-white shadow-xs'
                    : 'bg-[#F5F2FF] dark:bg-[#1E182D] text-[#4B4458] dark:text-[#C4B5FD] border border-[#DDD6FE] dark:border-[#34294D]'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-3 pt-3 space-y-3 box-border">
        {/* Applicant Status Banner (Pending / Rejected / Approved Self Bar) */}
        {mySingerProfile && mySingerProfile.approvalStatus === 'pending' && (
          <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#5B21B6] dark:text-[#C4B5FD] uppercase tracking-wide">
                  Application Pending Admin Approval
                </p>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] mt-0.5">
                  Admin is reviewing your sample voice ({mySingerProfile.stageName} ·{' '}
                  {mySingerProfile.genres.join(', ')}). Once approved, you will appear publicly here.
                </p>
              </div>
              <button
                type="button"
                onClick={openJoinModal}
                className="min-h-[32px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-bold text-[#5B21B6] dark:text-[#C4B5FD] shrink-0 cursor-pointer"
              >
                Edit
              </button>
            </div>
            {mySingerProfile.songs[0] &&
              renderSongRow(`my-pending-${mySingerProfile.userId}`, mySingerProfile.songs[0], false)}
          </div>
        )}

        {mySingerProfile && mySingerProfile.approvalStatus === 'rejected' && (
          <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-red-700 dark:text-red-300">
                Singer Application Not Approved
              </p>
              <p className="text-xs text-red-600 dark:text-red-300/90 mt-0.5">
                {mySingerProfile.rejectionReason || 'Please upload a clearer singing voice sample and apply again.'}
              </p>
            </div>
            <button
              type="button"
              onClick={openJoinModal}
              className="min-h-[36px] px-3 rounded-xl bg-red-600 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              Re-apply
            </button>
          </div>
        )}

        {mySingerProfile && mySingerProfile.approvalStatus === 'approved' && (
          <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                <Mic size={16} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                  Approved Singer: {mySingerProfile.stageName}
                </p>
                <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                  Collab: {mySingerProfile.availableForCollab ? 'Yes' : 'No'} ·{' '}
                  {mySingerProfile.songsCount} {mySingerProfile.songsCount === 1 ? 'song' : 'songs'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openAddMediaModal('song')}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} />
                <span>Add Song</span>
              </button>
              <button
                type="button"
                onClick={() => openAddMediaModal('video')}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Video size={13} />
                <span>Add Video</span>
              </button>
            </div>
          </div>
        )}

        {/* Loading Skeletons */}
        {loading && singers.length === 0 ? (
          <div className="space-y-3" aria-label="Loading singers">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-4 space-y-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-2xl bg-zinc-200 dark:bg-[#261E38] animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-[#261E38] animate-pulse" />
                    <div className="h-3 w-28 rounded bg-zinc-200 dark:bg-[#261E38] animate-pulse" />
                  </div>
                </div>
                <div className="h-12 w-full rounded-xl bg-zinc-200 dark:bg-[#261E38] animate-pulse" />
              </div>
            ))}
          </div>
        ) : loadError && singers.length === 0 ? (
          <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-[#4B4458] dark:text-[#B8AECB]">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void loadSingers(false)}
              className="min-h-[40px] px-5 rounded-xl bg-[#6D28D9] text-white text-xs font-bold cursor-pointer"
            >
              Tap to retry
            </button>
          </div>
        ) : visibleSingers.length === 0 ? (
          <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-7 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[#EDE9FE] dark:bg-[#2E2347] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center mx-auto">
              <Music size={22} />
            </div>
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                {searchInput.trim() || selectedGenre !== 'All Singers'
                  ? 'No singers match this filter yet'
                  : 'No approved singers yet'}
              </h2>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] max-w-sm mx-auto">
                Artist Meet is now exclusively for singers. Tap &ldquo;Join as a Singer&rdquo; and upload a sample song or voice note to be featured here.
              </p>
            </div>
            {!mySingerProfile && (
              <button
                type="button"
                onClick={openJoinModal}
                className="min-h-[42px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={15} />
                <span>Join as a Singer</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD] px-1">
              {selectedGenre === 'All Singers'
                ? `${totalSingers || visibleSingers.length} Approved ${(totalSingers || visibleSingers.length) === 1 ? 'Singer' : 'Singers'}`
                : `${visibleSingers.length} ${selectedGenre} ${visibleSingers.length === 1 ? 'Singer' : 'Singers'}`}
            </p>

            {/* Singer Cards */}
            <div className="space-y-3">
              {visibleSingers.map((singer) => {
                const isMe = singer.userId === currentUser.id;
                const primaryGenre = singer.genres[0] || 'Singer';
                const sampleSong: SingerSong = singer.songs[0] || {
                  id: `sample-${singer.userId}`,
                  title: singer.sampleSongTitle || 'Voice Sample',
                  audioUrl: singer.sampleSongUrl,
                  durationSeconds: 30,
                  isSample: true,
                  createdAt: singer.createdAt,
                };
                const cardTrackKey = `card-${singer.userId}`;
                const isCardPlaying = playingTrackKey === cardTrackKey;

                return (
                  <article
                    key={singer.userId}
                    onClick={() => setSelectedSinger(singer)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedSinger(singer);
                      }
                    }}
                    className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] hover:border-[#6D28D9]/50 p-4 space-y-3 transition-colors cursor-pointer max-w-full box-border"
                  >
                    {/* Header: Photo, Stage Name + Real Name, Genre Badge, Vocal Type, Location */}
                    <div className="flex items-start gap-3">
                      <Avatar
                        src={singer.user.profilePhoto}
                        alt={singer.stageName}
                        size="lg"
                      />

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <h2 className="font-display text-base font-extrabold text-[#111111] dark:text-white truncate flex items-center gap-1">
                              <span className="truncate">{singer.stageName}</span>
                              {singer.user.isOwner && (
                                <Crown size={14} className="text-[#6D28D9] shrink-0" />
                              )}
                              {singer.user.artistVerified && (
                                <BadgeCheck size={14} className="text-blue-600 shrink-0" />
                              )}
                            </h2>
                            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                              {singer.user.fullName} · @{singer.user.nickname}
                            </p>
                          </div>

                          <span
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                              singer.availableForCollab
                                ? 'bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300'
                                : 'bg-zinc-100 text-zinc-600 dark:bg-[#231B36] dark:text-[#B8AECB]'
                            }`}
                          >
                            {singer.availableForCollab ? 'Collab: Yes' : 'Collab: No'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="px-2 py-0.5 rounded-md bg-[#6D28D9] text-white text-[11px] font-bold">
                            {primaryGenre} Singer
                          </span>
                          {singer.genres.slice(1).map((g) => (
                            <span
                              key={g}
                              className="px-2 py-0.5 rounded-md bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-[11px] font-bold"
                            >
                              {g}
                            </span>
                          ))}
                          <span className="px-2 py-0.5 rounded-md bg-[#FAF8FF] dark:bg-[#1E182D] border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white text-[11px] font-bold inline-flex items-center gap-1">
                            <Mic size={11} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                            <span>{singer.vocalType}</span>
                          </span>
                          <span className="text-[11px] font-medium text-[#4B4458] dark:text-[#B8AECB] inline-flex items-center gap-1 truncate">
                            <MapPin size={11} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
                            <span className="truncate">{singer.location}</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Short Bio */}
                    <p className="text-xs text-[#111111] dark:text-zinc-200 leading-relaxed line-clamp-2 break-words">
                      {singer.bio}
                    </p>

                    {/* Sample Song / Voice Note 30s Preview Player */}
                    {renderSongRow(cardTrackKey, sampleSong, false)}

                    {/* Stats + Action Buttons */}
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#4B4458] dark:text-[#B8AECB] px-0.5">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Users size={13} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                        <span>
                          {singer.followersCount} {singer.followersCount === 1 ? 'Follower' : 'Followers'}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Music size={13} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                        <span>
                          {singer.songsCount} {singer.songsCount === 1 ? 'Song' : 'Songs'}
                        </span>
                      </span>
                    </div>

                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="grid grid-cols-4 gap-1.5 pt-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => togglePlayTrack(cardTrackKey, sampleSong.audioUrl, true)}
                        className={`min-h-[38px] px-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                          isCardPlaying
                            ? 'bg-[#5B21B6] text-white'
                            : 'bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD]'
                        }`}
                      >
                        <Headphones size={13} />
                        <span>{isCardPlaying ? 'Pause' : 'Listen'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isMe || Boolean(followBusyIds[singer.userId])}
                        onClick={() => void handleFollowToggle(singer)}
                        className={`min-h-[38px] px-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                          singer.isFollowing
                            ? 'bg-[#6D28D9] text-white'
                            : 'border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                        }`}
                      >
                        {singer.isFollowing ? <UserCheck size={13} /> : <UserPlus size={13} />}
                        <span>{singer.isFollowing ? 'Following' : 'Follow'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isMe}
                        onClick={() => onOpenChat(singer.user)}
                        className="min-h-[38px] px-2 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <MessageCircle size={13} />
                        <span>Message</span>
                      </button>

                      <button
                        type="button"
                        disabled={isMe || !singer.availableForCollab}
                        onClick={() => openCollabModal(singer)}
                        className="min-h-[38px] px-2 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Mic size={13} />
                        <span>Collab</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                {loadingMore ? 'Loading more singers...' : 'Load More Singers'}
              </button>
            )}
          </>
        )}
      </div>

      {/* =================================================================== */}
      {/* SINGER PROFILE MODAL (When User Taps Any Singer)                    */}
      {/* =================================================================== */}
      {selectedSinger && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${selectedSinger.stageName} singer profile`}
        >
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 box-border">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar
                  src={selectedSinger.user.profilePhoto}
                  alt={selectedSinger.stageName}
                  size="xl"
                />
                <div className="min-w-0 space-y-1">
                  <h2 className="font-display text-lg font-extrabold text-[#111111] dark:text-white truncate flex items-center gap-1.5">
                    <span className="truncate">{selectedSinger.stageName}</span>
                    {selectedSinger.user.isOwner && (
                      <Crown size={15} className="text-[#6D28D9] shrink-0" />
                    )}
                  </h2>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                    {selectedSinger.user.fullName} · @{selectedSinger.user.nickname}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedSinger.genres.map((g) => (
                      <span
                        key={g}
                        className="px-2 py-0.5 rounded-md bg-[#6D28D9] text-white text-[11px] font-bold"
                      >
                        {g} Singer
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedSinger(null)}
                aria-label="Close singer profile"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] shrink-0 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Key Info Strip: Vocal Range, Location, Available for Collab */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342] p-2.5">
                <p className="text-[10px] font-bold uppercase text-[#6D28D9] dark:text-[#C4B5FD]">
                  Vocal Range / Type
                </p>
                <p className="text-xs font-extrabold text-[#111111] dark:text-white mt-0.5">
                  {selectedSinger.vocalType}
                </p>
              </div>
              <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342] p-2.5">
                <p className="text-[10px] font-bold uppercase text-[#6D28D9] dark:text-[#C4B5FD]">
                  Location
                </p>
                <p className="text-xs font-extrabold text-[#111111] dark:text-white mt-0.5 truncate">
                  {selectedSinger.location}
                </p>
              </div>
              <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342] p-2.5">
                <p className="text-[10px] font-bold uppercase text-[#6D28D9] dark:text-[#C4B5FD]">
                  Available for Collab
                </p>
                {selectedSinger.userId === currentUser.id ? (
                  <button
                    type="button"
                    disabled={collabToggleBusy}
                    onClick={() => void handleToggleMyCollabAvailability()}
                    className={`mt-0.5 px-2 py-0.5 rounded text-xs font-extrabold cursor-pointer ${
                      selectedSinger.availableForCollab
                        ? 'bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300'
                        : 'bg-zinc-200 text-zinc-700 dark:bg-[#2C2342] dark:text-zinc-300'
                    }`}
                  >
                    {selectedSinger.availableForCollab ? 'Yes (Tap to toggle)' : 'No (Tap to toggle)'}
                  </button>
                ) : (
                  <p
                    className={`text-xs font-extrabold mt-0.5 ${
                      selectedSinger.availableForCollab
                        ? 'text-green-700 dark:text-green-300'
                        : 'text-[#4B4458] dark:text-[#B8AECB]'
                    }`}
                  >
                    {selectedSinger.availableForCollab ? 'Yes' : 'No'}
                  </p>
                )}
              </div>
            </div>

            {/* About / Bio */}
            <div className="space-y-1">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                About
              </h3>
              <p className="text-sm text-[#111111] dark:text-zinc-200 whitespace-pre-wrap break-words leading-relaxed">
                {selectedSinger.bio}
              </p>
            </div>

            {/* Action Buttons: Follow, Message, Request Collab */}
            <div className="flex flex-wrap items-center gap-2">
              {selectedSinger.userId !== currentUser.id ? (
                <>
                  <button
                    type="button"
                    disabled={Boolean(followBusyIds[selectedSinger.userId])}
                    onClick={() => void handleFollowToggle(selectedSinger)}
                    className={`flex-1 min-h-[42px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      selectedSinger.isFollowing
                        ? 'bg-[#6D28D9] text-white'
                        : 'border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                    }`}
                  >
                    {selectedSinger.isFollowing ? <UserCheck size={15} /> : <UserPlus size={15} />}
                    <span>
                      {selectedSinger.isFollowing ? 'Following' : 'Follow'} ({selectedSinger.followersCount})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const targetUser = selectedSinger.user;
                      setSelectedSinger(null);
                      onOpenChat(targetUser);
                    }}
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle size={15} />
                    <span>Message</span>
                  </button>

                  <button
                    type="button"
                    disabled={!selectedSinger.availableForCollab}
                    onClick={() => openCollabModal(selectedSinger)}
                    className="w-full sm:w-auto flex-1 min-h-[42px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Mic size={15} />
                    <span>
                      {selectedSinger.availableForCollab ? 'Request Collab' : 'Not Available for Collab'}
                    </span>
                  </button>
                </>
              ) : (
                <div className="w-full flex gap-2">
                  <button
                    type="button"
                    onClick={() => openAddMediaModal('song')}
                    className="flex-1 min-h-[42px] rounded-xl bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>Upload Song</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddMediaModal('video')}
                    className="flex-1 min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Video size={15} />
                    <span>Upload Singing Video</span>
                  </button>
                </div>
              )}
            </div>

            {/* Songs List */}
            <div className="space-y-2 pt-1 border-t border-[#EDE9FE] dark:border-[#2C2342]">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                Songs & Voice Samples ({selectedSinger.songs.length})
              </h3>
              <div className="space-y-2">
                {selectedSinger.songs.map((song) =>
                  renderSongRow(
                    `profile-${selectedSinger.userId}-${song.id}`,
                    song,
                    selectedSinger.userId === currentUser.id,
                  ),
                )}
              </div>
            </div>

            {/* Videos of them singing (if any) */}
            {selectedSinger.videos && selectedSinger.videos.length > 0 && (
              <div className="space-y-2 pt-1 border-t border-[#EDE9FE] dark:border-[#2C2342]">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                  Singing Videos ({selectedSinger.videos.length})
                </h3>
                <div className="space-y-3">
                  {selectedSinger.videos.map((vid) => (
                    <div
                      key={vid.id}
                      className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                          {vid.title}
                        </p>
                        {selectedSinger.userId === currentUser.id && (
                          <button
                            type="button"
                            disabled={deletingMediaId === vid.id}
                            onClick={() => void handleDeleteMyMedia(vid.id)}
                            className="text-xs font-bold text-red-600 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <PostVideoPlayer src={vid.videoUrl} />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const uid = selectedSinger.userId;
                setSelectedSinger(null);
                onOpenProfile(uid);
              }}
              className="w-full min-h-[40px] rounded-xl bg-[#F5F2FF] dark:bg-[#231B36] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
            >
              Open Full Campus Profile
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* JOIN AS A SINGER MODAL                                              */}
      {/* =================================================================== */}
      {joinOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Join as a Singer"
        >
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 box-border">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#111111] dark:text-white">
                  Join as a Singer
                </h2>
                <p className="text-xs text-[#5B21B6] dark:text-[#C4B5FD]">
                  Singers Only · Admin approval required before going live
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isRecording) stopVoiceRecording();
                  setJoinOpen(false);
                }}
                aria-label="Close Join as a Singer"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="rounded-xl bg-[#F5F2FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] p-3 text-xs text-[#4B4458] dark:text-[#C4B5FD]">
              Artist Meet is strictly for singers. Painters, dancers, designers, and other non-singers cannot join here. You must upload or record a sample song / voice note to prove you sing.
            </div>

            <form onSubmit={(e) => void handleSubmitJoin(e)} className="space-y-3.5">
              {/* 1. Stage Name */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Stage Name
                </label>
                <input
                  type="text"
                  value={stageName}
                  onChange={(e) => setStageName(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Lil Praise, Starboy Ken"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>

              {/* 2. Genre (Multi-select) */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1.5">
                  Genre (Select one or more)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SINGER_GENRES.map((genre) => {
                    const checked = selectedGenres.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => toggleJoinGenre(genre)}
                        className={`min-h-[36px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#6D28D9] text-white'
                            : 'bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#DDD6FE] dark:border-[#34294D] text-[#4B4458] dark:text-[#C4B5FD]'
                        }`}
                      >
                        {checked && <Check size={12} />}
                        <span>{genre}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Vocal Type */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Vocal Type
                </label>
                <select
                  value={vocalType}
                  onChange={(e) => setVocalType(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                >
                  {SINGER_VOCAL_TYPES.map((vt) => (
                    <option key={vt} value={vt}>
                      {vt}
                    </option>
                  ))}
                </select>
              </div>

              {/* 4. Location */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Location
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Port Harcourt, Kenpoly Gate"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {['Port Harcourt', BORI_LOCATIONS[1], BORI_LOCATIONS[5]].map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => setLocation(loc)}
                      className="px-2 py-1 rounded-lg bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342] text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                    >
                      {loc}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5. Short Bio */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Short Bio
                </label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={500}
                  placeholder="e.g. I sing Afrobeats and Gospel acoustic covers around campus..."
                  className="w-full p-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>

              {/* 6. Upload Sample Song / Voice Note (REQUIRED) */}
              <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-2.5">
                <div>
                  <p className="text-xs font-extrabold text-[#111111] dark:text-white">
                    Sample Song or Voice Note (Required)
                  </p>
                  <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                    Upload an audio track or record up to 30 seconds of you singing.
                  </p>
                </div>

                <input
                  type="text"
                  value={sampleTitle}
                  onChange={(e) => setSampleTitle(e.target.value)}
                  maxLength={80}
                  placeholder="Sample song title (optional)"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white"
                />

                <input
                  ref={sampleFileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleSelectSampleAudio}
                  className="hidden"
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => sampleFileInputRef.current?.click()}
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload size={15} />
                    <span>Upload Audio</span>
                  </button>

                  {isRecording ? (
                    <button
                      type="button"
                      onClick={stopVoiceRecording}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-red-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Square size={14} />
                      <span>Stop ({formatTimer(recordSeconds)} / 0:30)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startVoiceRecording()}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#EDE9FE] dark:bg-[#2E2347] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Mic size={15} />
                      <span>Record Voice</span>
                    </button>
                  )}
                </div>

                {sampleAudioFile && samplePreviewUrl && (
                  <div className="rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-green-700 dark:text-green-300 truncate">
                        Attached: {sampleAudioFile.name}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSampleAudioFile(null);
                          if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
                          setSamplePreviewUrl(null);
                        }}
                        className="text-xs font-bold text-red-600 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                    <audio controls src={samplePreviewUrl} className="w-full h-9" />
                  </div>
                )}
              </div>

              {/* 7. Available for Collab? Yes / No */}
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1.5">
                  Available for Collab?
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAvailableForCollab(true)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold cursor-pointer ${
                      availableForCollab
                        ? 'bg-[#6D28D9] text-white'
                        : 'border border-[#DDD6FE] dark:border-[#34294D] text-[#4B4458] dark:text-[#C4B5FD]'
                    }`}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setAvailableForCollab(false)}
                    className={`min-h-[42px] rounded-xl text-xs font-bold cursor-pointer ${
                      !availableForCollab
                        ? 'bg-[#6D28D9] text-white'
                        : 'border border-[#DDD6FE] dark:border-[#34294D] text-[#4B4458] dark:text-[#C4B5FD]'
                    }`}
                  >
                    No
                  </button>
                </div>
              </div>

              {joinError && (
                <div className="space-y-1.5">
                  <p role="alert" className="text-xs font-bold text-red-600">
                    {joinError}
                  </p>
                  {voiceMicRetry && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => void startVoiceRecording()}
                        className="min-h-[36px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mic size={13} />
                        <span>{voiceMicRetry.label}</span>
                      </button>
                      <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB]">
                        {voiceMicRetry.guidance}
                      </p>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={joinSubmitting || isRecording}
                className="w-full min-h-[48px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
              >
                {joinSubmitting ? 'Uploading & Submitting...' : 'Submit Singer Application'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* UPLOAD ADDITIONAL SONG OR SINGING VIDEO MODAL (Approved Singers)    */}
      {/* =================================================================== */}
      {addMediaOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Upload song or singing video"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-extrabold text-[#111111] dark:text-white">
                {addMediaKind === 'video' ? 'Upload Singing Video (Max 30s)' : 'Upload Song'}
              </h2>
              <button
                type="button"
                onClick={() => setAddMediaOpen(false)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitAddMedia(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Title
                </label>
                <input
                  type="text"
                  value={addMediaTitle}
                  onChange={(e) => setAddMediaTitle(e.target.value)}
                  maxLength={80}
                  placeholder={addMediaKind === 'video' ? 'e.g. Live Acoustic Freestyle' : 'e.g. Campus Anthem'}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>

              <input
                ref={addMediaInputRef}
                type="file"
                accept={addMediaKind === 'video' ? 'video/*' : 'audio/*'}
                onChange={(e) => void handleSelectAddMediaFile(e)}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => addMediaInputRef.current?.click()}
                className="w-full min-h-[48px] px-3 rounded-xl border border-dashed border-[#6D28D9] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload size={16} />
                <span>
                  {addMediaFile
                    ? `Selected: ${addMediaFile.name}`
                    : addMediaKind === 'video'
                      ? 'Choose Singing Video (MP4/MOV, max 30s)'
                      : 'Choose Song File (MP3/M4A/WAV)'}
                </span>
              </button>

              {addMediaSaving && (
                <div className="space-y-1">
                  <progress
                    value={addMediaPercent}
                    max={100}
                    className="w-full h-2 rounded-full overflow-hidden accent-[#6D28D9]"
                  />
                  <p className="text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] text-right tabular-nums">
                    Uploading {addMediaPercent}%
                  </p>
                </div>
              )}

              {addMediaError && (
                <p role="alert" className="text-xs font-bold text-red-600">
                  {addMediaError}
                </p>
              )}

              <button
                type="submit"
                disabled={addMediaSaving}
                className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
              >
                {addMediaSaving ? 'Uploading...' : 'Publish to Singer Profile'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* REQUEST COLLAB MODAL                                                */}
      {/* =================================================================== */}
      {collabTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request Collab"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-extrabold text-[#111111] dark:text-white truncate">
                  Collab with {collabTarget.stageName}
                </h2>
                <p className="text-xs text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                  {collabTarget.genres.join(', ')} · Sends directly to DM
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollabTarget(null)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {collabSentUser ? (
              <div className="space-y-4 py-2 text-center">
                <div className="w-12 h-12 rounded-2xl bg-green-100 text-green-700 flex items-center justify-center mx-auto">
                  <Check size={24} />
                </div>
                <p className="text-sm font-bold text-[#111111] dark:text-white">
                  Collab request sent to {collabSentUser.fullName}&apos;s DM!
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const partner = collabSentUser;
                      setCollabTarget(null);
                      setSelectedSinger(null);
                      onOpenChat(partner);
                    }}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] text-white text-xs font-bold cursor-pointer"
                  >
                    Open DM Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollabTarget(null)}
                    className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#111111] dark:text-white cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitCollab(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Song / Collab Idea
                  </label>
                  <input
                    type="text"
                    value={collabSongIdea}
                    onChange={(e) => setCollabSongIdea(e.target.value)}
                    maxLength={140}
                    placeholder="e.g. Afrobeats chorus feature or Gospel duet"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Message / Details
                  </label>
                  <textarea
                    rows={3}
                    value={collabMessage}
                    onChange={(e) => setCollabMessage(e.target.value)}
                    maxLength={500}
                    placeholder="Share your vocal style, studio plan, or schedule..."
                    className="w-full p-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                {collabError && (
                  <p role="alert" className="text-xs font-bold text-red-600">
                    {collabError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={collabSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                >
                  {collabSubmitting ? 'Sending Collab Request...' : 'Send Collab Request'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
