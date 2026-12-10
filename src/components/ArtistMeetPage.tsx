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
  Calendar,
  Camera,
  Check,
  Copy,
  Edit3,
  Inbox,
  MapPin,
  MessageCircle,
  Music,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ARTIST_CATEGORIES, BORI_LOCATIONS } from '../constants/kenpoly';
import { SUPABASE_ARTIST_MEET_SETUP_SQL } from '../lib/supabase';
import type { ArtistBooking, ArtistProfile, User, UserSummary } from '../types';
import { compressImageFiles } from '../utils/imageCompress';
import { fetchWithTimeout, loadCachedArtists, saveCachedArtists } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FullscreenMediaModal } from './MediaViewer';

interface ArtistMeetPageProps {
  token: string;
  currentUser: User;
  initialArtistId?: string | null;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onShareToast: (msg: string) => void;
}

const FILTER_CATEGORIES = ['All', ...ARTIST_CATEGORIES] as const;
const MAX_PORTFOLIO_PHOTOS = 6;

function getCategoryIcon(category: string) {
  if (category === 'Painting' || category === 'Fashion') {
    return <Palette size={18} />;
  }
  if (category === 'Photography') {
    return <Camera size={18} />;
  }
  return <Music size={18} />;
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
  const [artists, setArtists] = useState<ArtistProfile[]>([]);
  const [myArtistProfile, setMyArtistProfile] = useState<ArtistProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tablesMissingBanner, setTablesMissingBanner] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Views: list | detail | requests
  const [activeArtistId, setActiveArtistId] = useState<string | null>(initialArtistId);
  const [detailArtist, setDetailArtist] = useState<ArtistProfile | null>(null);
  const [detailBookings, setDetailBookings] = useState<ArtistBooking[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [requestsOpen, setRequestsOpen] = useState(false);
  const [incomingBookings, setIncomingBookings] = useState<ArtistBooking[]>([]);
  const [outgoingBookings, setOutgoingBookings] = useState<ArtistBooking[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);

  // Fullscreen portfolio viewer
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Become an Artist / Edit Artist Profile modal
  const [formOpen, setFormOpen] = useState(false);
  const [stageName, setStageName] = useState('');
  const [category, setCategory] = useState<string>(ARTIST_CATEGORIES[0]);
  const [locationInput, setLocationInput] = useState<string>(BORI_LOCATIONS[1]);
  const [bio, setBio] = useState('');
  const [existingUrls, setExistingUrls] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [newPreviews, setNewPreviews] = useState<string[]>([]);
  const [formError, setFormError] = useState('');
  const [formSaving, setFormSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formSavingRef = useRef(false);

  // Book / Collab modal
  const [bookTarget, setBookTarget] = useState<ArtistProfile | null>(null);
  const [bookingType, setBookingType] = useState<'book' | 'collab'>('book');
  const [eventDate, setEventDate] = useState('');
  const [budgetNote, setBudgetNote] = useState('');
  const [bookMessage, setBookMessage] = useState('');
  const [bookError, setBookError] = useState('');
  const [bookSubmitting, setBookSubmitting] = useState(false);
  const bookSubmittingRef = useRef(false);

  // Optimistic follow lock
  const followBusyIdsRef = useRef<Set<string>>(new Set());
  const [respondingBookingId, setRespondingBookingId] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setActiveArtistId(initialArtistId);
  }, [initialArtistId]);

  const loadArtists = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh) {
        const cached = await loadCachedArtists().catch(() => null);
        if (cached && cached.length > 0) {
          setArtists(cached);
          const mine = cached.find((a) => a.userId === currentUser.id) ?? null;
          if (mine) setMyArtistProfile(mine);
          setLoading(false);
        }
      }

      setLoadError('');
      try {
        const res = await fetchWithTimeout(
          `/api/artists${forceRefresh ? '?refresh=1' : ''}`,
          { headers: { Authorization: `Bearer ${token}` } },
          8000,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setLoadError(typeof data.error === 'string' ? data.error : 'Could not load artists.');
          return;
        }
        const list = Array.isArray(data.artists) ? (data.artists as ArtistProfile[]) : [];
        setArtists(list);
        setMyArtistProfile((data.myArtistProfile as ArtistProfile | null) ?? null);
        setTablesMissingBanner(Boolean(data.supabaseArtistTablesMissing));
        void saveCachedArtists(list);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Network error loading artists.');
      } finally {
        setLoading(false);
      }
    },
    [token, currentUser.id],
  );

  const loadArtistDetail = useCallback(
    async (artistId: string) => {
      setDetailLoading(true);
      setDetailError('');
      try {
        const res = await fetchWithTimeout(
          `/api/artists/${encodeURIComponent(artistId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          6000,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.artist) {
          setDetailArtist(null);
          setDetailError(typeof data.error === 'string' ? data.error : 'Artist profile not found.');
          return;
        }
        setDetailArtist(data.artist as ArtistProfile);
        setDetailBookings(Array.isArray(data.bookings) ? (data.bookings as ArtistBooking[]) : []);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Could not load artist profile.');
      } finally {
        setDetailLoading(false);
      }
    },
    [token],
  );

  const loadMyBookings = useCallback(async () => {
    setRequestsLoading(true);
    try {
      const res = await fetchWithTimeout(
        '/api/artists/bookings/mine',
        { headers: { Authorization: `Bearer ${token}` } },
        6000,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setIncomingBookings(Array.isArray(data.incoming) ? (data.incoming as ArtistBooking[]) : []);
        setOutgoingBookings(Array.isArray(data.outgoing) ? (data.outgoing as ArtistBooking[]) : []);
      }
    } catch {
      // Keep existing state on transient timeout
    } finally {
      setRequestsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadArtists(false);
  }, [loadArtists]);

  useEffect(() => {
    if (activeArtistId) {
      const cachedMatch = artists.find((a) => a.id === activeArtistId) ?? null;
      if (cachedMatch) setDetailArtist(cachedMatch);
      void loadArtistDetail(activeArtistId);
    } else {
      setDetailArtist(null);
      setDetailBookings([]);
    }
  }, [activeArtistId, loadArtistDetail]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (requestsOpen) {
      void loadMyBookings();
    }
  }, [requestsOpen, loadMyBookings]);

  const filteredArtists = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return artists.filter((a) => {
      if (selectedCategory !== 'All' && a.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        a.stageName.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        a.bio.toLowerCase().includes(q) ||
        a.user.fullName.toLowerCase().includes(q) ||
        a.user.nickname.toLowerCase().includes(q)
      );
    });
  }, [artists, selectedCategory, searchQuery]);

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_ARTIST_MEET_SETUP_SQL);
      setCopiedSql(true);
      onShareToast('Artist Meet SQL copied!');
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      onShareToast('Could not copy SQL.');
    }
  }

  function openBecomeOrEditArtistForm(editTarget?: ArtistProfile | null) {
    newPreviews.forEach((url) => URL.revokeObjectURL(url));
    if (editTarget) {
      setStageName(editTarget.stageName);
      setCategory(editTarget.category);
      setLocationInput(editTarget.location);
      setBio(editTarget.bio);
      setExistingUrls(editTarget.portfolioUrls);
    } else {
      setStageName('');
      setCategory(ARTIST_CATEGORIES[0]);
      setLocationInput('Kenpoly Campus, Bori');
      setBio('');
      setExistingUrls([]);
    }
    setNewFiles([]);
    setNewPreviews([]);
    setFormError('');
    setFormOpen(true);
  }

  function closeArtistForm() {
    newPreviews.forEach((url) => URL.revokeObjectURL(url));
    setNewFiles([]);
    setNewPreviews([]);
    setFormOpen(false);
    setFormError('');
  }

  async function handlePortfolioFilesSelected(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;

    const remainingSlots = MAX_PORTFOLIO_PHOTOS - existingUrls.length - newFiles.length;
    if (remainingSlots <= 0) {
      setFormError(`Maximum ${MAX_PORTFOLIO_PHOTOS} portfolio photos allowed.`);
      return;
    }

    const slice = picked.slice(0, remainingSlots);
    const compressed = await compressImageFiles(slice, { maxDimension: 1440, quality: 0.82 });
    const urls = compressed.map((f) => URL.createObjectURL(f));
    setNewFiles((prev) => [...prev, ...compressed]);
    setNewPreviews((prev) => [...prev, ...urls]);
    setFormError('');
  }

  function removeExistingPortfolioPhoto(idx: number) {
    setExistingUrls((prev) => prev.filter((_, i) => i !== idx));
  }

  function removeNewPortfolioPhoto(idx: number) {
    const urlToRevoke = newPreviews[idx];
    if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    setNewFiles((prev) => prev.filter((_, i) => i !== idx));
    setNewPreviews((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSubmitArtistProfile(e: FormEvent) {
    e.preventDefault();
    if (formSavingRef.current) return;

    const cleanStage = stageName.trim();
    const cleanLoc = locationInput.trim();
    const cleanBio = bio.trim();

    if (cleanStage.length < 2) {
      setFormError('Enter your stage name (at least 2 characters).');
      return;
    }
    if (cleanLoc.length < 2) {
      setFormError('Enter your location around campus / Bori.');
      return;
    }
    if (cleanBio.length < 5) {
      setFormError('Write a short artist bio (at least 5 characters).');
      return;
    }
    if (existingUrls.length + newFiles.length === 0) {
      setFormError('Upload at least 1 portfolio photo.');
      return;
    }

    formSavingRef.current = true;
    setFormSaving(true);
    setFormError('');

    try {
      const fd = new FormData();
      fd.append('stageName', cleanStage);
      fd.append('category', category);
      fd.append('location', cleanLoc);
      fd.append('bio', cleanBio);
      fd.append('existingPortfolioUrls', JSON.stringify(existingUrls));
      for (const file of newFiles) {
        fd.append('portfolio', file);
      }

      const res = await fetchWithTimeout(
        '/api/artists',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
        30000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.artist) {
        setFormError(typeof data.error === 'string' ? data.error : 'Could not save artist profile.');
        return;
      }

      const savedArtist = data.artist as ArtistProfile;
      setMyArtistProfile(savedArtist);
      setArtists((prev) => {
        const filtered = prev.filter((a) => a.id !== savedArtist.id);
        const next = [savedArtist, ...filtered];
        void saveCachedArtists(next);
        return next;
      });
      if (activeArtistId === savedArtist.id) {
        setDetailArtist(savedArtist);
      }
      if (data.supabaseArtistTablesMissing) {
        setTablesMissingBanner(true);
      }
      closeArtistForm();
      onShareToast(myArtistProfile ? 'Artist profile updated!' : 'Your Artist profile is live!');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error saving artist profile.');
    } finally {
      formSavingRef.current = false;
      setFormSaving(false);
    }
  }

  async function handleToggleFollow(artist: ArtistProfile) {
    if (artist.userId === currentUser.id) return;
    if (followBusyIdsRef.current.has(artist.id)) return;
    followBusyIdsRef.current.add(artist.id);

    const prevFollowing = artist.isFollowing;
    const prevCount = artist.followersCount;
    const nextFollowing = !prevFollowing;
    const nextCount = Math.max(0, prevCount + (nextFollowing ? 1 : -1));

    const applyUpdate = (following: boolean, followersCount: number) => {
      setArtists((prev) => {
        const next = prev.map((a) =>
          a.id === artist.id ? { ...a, isFollowing: following, followersCount } : a,
        );
        void saveCachedArtists(next);
        return next;
      });
      setDetailArtist((prev) =>
        prev && prev.id === artist.id ? { ...prev, isFollowing: following, followersCount } : prev,
      );
    };

    applyUpdate(nextFollowing, nextCount);

    try {
      const res = await fetchWithTimeout(
        `/api/artists/${encodeURIComponent(artist.id)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        6000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        applyUpdate(prevFollowing, prevCount);
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not update follow.');
        return;
      }
      applyUpdate(Boolean(data.isFollowing), Number(data.followersCount ?? nextCount));
    } catch {
      applyUpdate(prevFollowing, prevCount);
      onShareToast('Network error updating follow.');
    } finally {
      followBusyIdsRef.current.delete(artist.id);
    }
  }

  function openBookingModal(artist: ArtistProfile, defaultType: 'book' | 'collab' = 'book') {
    setBookTarget(artist);
    setBookingType(defaultType);
    setEventDate('');
    setBudgetNote('');
    setBookMessage('');
    setBookError('');
  }

  async function handleSubmitBooking(e: FormEvent) {
    e.preventDefault();
    if (!bookTarget || bookSubmittingRef.current) return;

    const cleanMessage = bookMessage.trim();
    if (cleanMessage.length < 3) {
      setBookError('Write a brief message about your event or collaboration.');
      return;
    }

    bookSubmittingRef.current = true;
    setBookSubmitting(true);
    setBookError('');

    try {
      const res = await fetchWithTimeout(
        `/api/artists/${encodeURIComponent(bookTarget.id)}/book`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            bookingType,
            eventDate: eventDate.trim(),
            budgetNote: budgetNote.trim(),
            message: cleanMessage,
          }),
        },
        8000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.booking) {
        setBookError(typeof data.error === 'string' ? data.error : 'Could not send request.');
        return;
      }

      const created = data.booking as ArtistBooking;
      const nextBookingsCount = Number(data.bookingsCount ?? bookTarget.bookingsCount + 1);

      setDetailBookings((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
      setDetailArtist((prev) =>
        prev && prev.id === bookTarget.id ? { ...prev, bookingsCount: nextBookingsCount } : prev,
      );
      setArtists((prev) =>
        prev.map((a) => (a.id === bookTarget.id ? { ...a, bookingsCount: nextBookingsCount } : a)),
      );
      setBookTarget(null);
      onShareToast(
        bookingType === 'collab'
          ? `Collab request sent to ${bookTarget.stageName}!`
          : `Booking request sent to ${bookTarget.stageName}!`,
      );
    } catch (err) {
      setBookError(err instanceof Error ? err.message : 'Network error sending request.');
    } finally {
      bookSubmittingRef.current = false;
      setBookSubmitting(false);
    }
  }

  async function handleRespondBooking(bookingId: string, status: 'accepted' | 'declined') {
    if (respondingBookingId) return;
    setRespondingBookingId(bookingId);
    try {
      const res = await fetchWithTimeout(
        `/api/artists/bookings/${encodeURIComponent(bookingId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status }),
        },
        6000,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not update request.');
        return;
      }
      setDetailBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status } : b)),
      );
      setIncomingBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status } : b)),
      );
      onShareToast(status === 'accepted' ? 'Booking accepted!' : 'Booking declined.');
    } catch {
      onShareToast('Network error updating request.');
    } finally {
      setRespondingBookingId(null);
    }
  }

  // ---------------------------------------------------------------------------
  // Artist Profile Detail View
  // ---------------------------------------------------------------------------
  if (activeArtistId) {
    const artist = detailArtist ?? artists.find((a) => a.id === activeArtistId) ?? null;
    const isMyProfile = Boolean(artist && artist.userId === currentUser.id);
    const coverImg = artist?.coverPhotoUrl || artist?.portfolioUrls[0] || artist?.user.profilePhoto || null;

    return (
      <section className="bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden mb-4">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-zinc-200/80 dark:border-[#262332]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveArtistId(null)}
              aria-label="Back to Artist Meet"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-900 dark:text-white hover:bg-[#F3EFFA] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base font-bold text-zinc-900 dark:text-white truncate">
                {artist ? artist.stageName : 'Artist Profile'}
              </h1>
              {artist && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {artist.category} · {artist.location}
                </p>
              )}
            </div>
          </div>

          {isMyProfile && artist && (
            <button
              type="button"
              onClick={() => openBecomeOrEditArtistForm(artist)}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] hover:bg-[#F3EFFA] dark:hover:bg-[#231B36] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 size={14} />
              <span>Edit Profile</span>
            </button>
          )}
        </div>

        {detailLoading && !artist ? (
          <div className="p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            Loading artist profile...
          </div>
        ) : !artist ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
              {detailError || 'Artist profile not found.'}
            </p>
            <button
              type="button"
              onClick={() => setActiveArtistId(null)}
              className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] text-white text-sm font-semibold cursor-pointer"
            >
              Back to Artists
            </button>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-[#221F2D]">
            {/* Hero Cover & Identity */}
            <div className="p-4 space-y-4">
              {coverImg && !brokenImages[`cover-${artist.id}`] ? (
                <button
                  type="button"
                  onClick={() => {
                    const imgs = artist.portfolioUrls.length > 0 ? artist.portfolioUrls : [coverImg];
                    setViewerImages(imgs);
                    setViewerIndex(0);
                  }}
                  className="block w-full h-52 sm:h-60 rounded-2xl overflow-hidden bg-zinc-900 cursor-pointer"
                >
                  <img
                    src={coverImg}
                    alt={artist.stageName}
                    referrerPolicy="no-referrer"
                    onError={() => setBrokenImages((prev) => ({ ...prev, [`cover-${artist.id}`]: true }))}
                    className="w-full h-full object-cover"
                  />
                </button>
              ) : (
                <div className="w-full h-40 rounded-2xl bg-gradient-to-br from-[#3B0764] via-[#4C1D95] to-[#6D28D9] text-white flex flex-col items-center justify-center gap-2">
                  {getCategoryIcon(artist.category)}
                  <span className="font-display text-lg font-bold">{artist.stageName}</span>
                </div>
              )}

              <div className="flex items-start gap-3.5">
                <Avatar
                  src={artist.user.profilePhoto || coverImg}
                  alt={artist.stageName}
                  size="lg"
                  onClick={() => onOpenProfile(artist.userId)}
                />
                <div className="flex-1 min-w-0">
                  <h2 className="font-display text-xl font-bold text-zinc-900 dark:text-white leading-tight">
                    {artist.stageName}
                  </h2>
                  <button
                    type="button"
                    onClick={() => onOpenProfile(artist.userId)}
                    className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:underline cursor-pointer mt-0.5"
                  >
                    {artist.user.fullName} · @{artist.user.nickname}
                  </button>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-zinc-700 dark:text-zinc-200">{artist.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={12} />
                      {artist.location}
                    </span>
                  </p>
                </div>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#FAFAFC] dark:bg-[#1A1724] border border-zinc-200/80 dark:border-[#2C283B] p-3 text-center">
                <div>
                  <p className="text-base font-bold text-zinc-900 dark:text-white tabular-nums">
                    {artist.followersCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Followers</p>
                </div>
                <div>
                  <p className="text-base font-bold text-zinc-900 dark:text-white tabular-nums">
                    {artist.portfolioUrls.length}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Works</p>
                </div>
                <div>
                  <p className="text-base font-bold text-zinc-900 dark:text-white tabular-nums">
                    {artist.bookingsCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Bookings</p>
                </div>
              </div>

              {/* Bio */}
              <p className="text-sm text-zinc-700 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {artist.bio}
              </p>

              {/* Action Buttons: Follow, Chat, Book / Collab */}
              {!isMyProfile ? (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleToggleFollow(artist)}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      artist.isFollowing
                        ? 'border border-[#DDD6FE] dark:border-[#34294D] bg-[#F3EFFA] dark:bg-[#231B36] text-[#4C1D95] dark:text-[#C4B5FD]'
                        : 'bg-[#4C1D95] hover:bg-[#3B0764] text-white shadow-xs'
                    }`}
                  >
                    {artist.isFollowing ? <UserCheck size={15} /> : <UserPlus size={15} />}
                    <span>{artist.isFollowing ? 'Following' : 'Follow'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenChat(artist.user)}
                    className="min-h-[44px] px-3 rounded-xl border border-zinc-200 dark:border-[#34294D] bg-white dark:bg-[#1B1726] hover:bg-zinc-50 dark:hover:bg-[#231B36] text-xs font-semibold text-zinc-900 dark:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <MessageCircle size={15} className="text-[#5B21B6] dark:text-[#C4B5FD]" />
                    <span>Chat</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openBookingModal(artist, 'book')}
                    className="min-h-[44px] px-3 rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    <Calendar size={15} />
                    <span>Book / Collab</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openBecomeOrEditArtistForm(artist)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 size={15} />
                    <span>Edit Artist Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProfile(artist.userId)}
                    className="min-h-[44px] px-4 rounded-xl border border-zinc-200 dark:border-[#34294D] text-xs font-semibold text-zinc-900 dark:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Users size={15} />
                    <span>Main Profile</span>
                  </button>
                </div>
              )}
            </div>

            {/* Portfolio Gallery */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
                  Portfolio
                </h3>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {artist.portfolioUrls.length} {artist.portfolioUrls.length === 1 ? 'photo' : 'photos'}
                </span>
              </div>

              {artist.portfolioUrls.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">
                  No portfolio photos uploaded yet.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {artist.portfolioUrls.map((url, idx) => (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => {
                        setViewerImages(artist.portfolioUrls);
                        setViewerIndex(idx);
                      }}
                      className="aspect-square rounded-xl overflow-hidden bg-zinc-100 dark:bg-[#1B1726] border border-zinc-200/70 dark:border-[#2C283B] cursor-pointer hover:opacity-95 transition-opacity"
                    >
                      {brokenImages[url] ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-zinc-400 text-xs">
                          <Camera size={20} />
                          <span>Photo</span>
                        </div>
                      ) : (
                        <img
                          src={url}
                          alt={`${artist.stageName} work ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenImages((prev) => ({ ...prev, [url]: true }))}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Bookings / Collab Requests (Incoming for artist, or sent by current user) */}
            {(isMyProfile || detailBookings.length > 0) && (
              <div className="p-4 space-y-3">
                <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
                  {isMyProfile ? 'Booking & Collab Requests' : 'Your Requests'}
                </h3>

                {detailBookings.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    No booking or collab requests yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {detailBookings.map((booking) => (
                      <div
                        key={booking.id}
                        className="rounded-xl border border-zinc-200/80 dark:border-[#2C283B] bg-[#FAFAFC] dark:bg-[#1A1724] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              src={booking.requester.profilePhoto}
                              alt={booking.requester.fullName}
                              size="sm"
                              onClick={() => onOpenProfile(booking.requesterId)}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                                {booking.requester.fullName}
                              </p>
                              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                {booking.bookingType === 'collab' ? 'Collab Request' : 'Booking Request'}
                                {' · '}
                                {formatRelativeTime(booking.createdAt)}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wide ${
                              booking.status === 'accepted'
                                ? 'text-[#4C1D95] dark:text-[#C4B5FD]'
                                : booking.status === 'declined'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            {booking.status}
                          </span>
                        </div>

                        {(booking.eventDate || booking.budgetNote) && (
                          <p className="text-xs text-zinc-600 dark:text-zinc-300">
                            {[
                              booking.eventDate ? `When: ${booking.eventDate}` : '',
                              booking.budgetNote ? `Offer: ${booking.budgetNote}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}

                        <p className="text-xs text-zinc-800 dark:text-zinc-100 whitespace-pre-wrap">
                          {booking.message}
                        </p>

                        {isMyProfile && booking.status === 'pending' && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={respondingBookingId === booking.id}
                              onClick={() => handleRespondBooking(booking.id, 'accepted')}
                              className="flex-1 min-h-[40px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={respondingBookingId === booking.id}
                              onClick={() => handleRespondBooking(booking.id, 'declined')}
                              className="flex-1 min-h-[40px] rounded-xl border border-zinc-300 dark:border-[#34294D] text-xs font-semibold text-zinc-700 dark:text-zinc-200 cursor-pointer"
                            >
                              Decline
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChat(booking.requester)}
                              className="min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                            >
                              Chat
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Shared Modals */}
        {renderModals()}
      </section>
    );
  }

  // ---------------------------------------------------------------------------
  // My Bookings & Collab Requests Inbox View
  // ---------------------------------------------------------------------------
  if (requestsOpen) {
    return (
      <section className="bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden mb-4">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-zinc-200/80 dark:border-[#262332]">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setRequestsOpen(false)}
              aria-label="Back to Artist Meet"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-900 dark:text-white hover:bg-[#F3EFFA] dark:hover:bg-[#231B36] cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
            <h1 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              Booking & Collab Requests
            </h1>
          </div>
          <button
            type="button"
            onClick={() => loadMyBookings()}
            aria-label="Refresh requests"
            className="min-w-[40px] min-h-[40px] rounded-xl border border-zinc-200 dark:border-[#34294D] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
          >
            <RefreshCw size={15} className={requestsLoading ? 'animate-spin' : ''} />
          </button>
        </div>

        <div className="p-4 space-y-5">
          {myArtistProfile && (
            <div className="space-y-2.5">
              <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
                Incoming Requests for {myArtistProfile.stageName}
              </h2>
              {requestsLoading && incomingBookings.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Loading requests...</p>
              ) : incomingBookings.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  No incoming booking or collab requests yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {incomingBookings.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-zinc-200/85 dark:border-[#2C283B] bg-[#FAFAFC] dark:bg-[#1A1724] p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            src={b.requester.profilePhoto}
                            alt={b.requester.fullName}
                            size="sm"
                            onClick={() => onOpenProfile(b.requesterId)}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                              {b.requester.fullName}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {b.bookingType === 'collab' ? 'Collab' : 'Booking'} · {formatRelativeTime(b.createdAt)}
                            </p>
                          </div>
                        </div>
                        <span className="text-[11px] font-bold uppercase text-[#4C1D95] dark:text-[#C4B5FD]">
                          {b.status}
                        </span>
                      </div>
                      {(b.eventDate || b.budgetNote) && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-300">
                          {[b.eventDate ? `When: ${b.eventDate}` : '', b.budgetNote ? `Offer: ${b.budgetNote}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      <p className="text-xs text-zinc-800 dark:text-zinc-100 whitespace-pre-wrap">
                        {b.message}
                      </p>
                      {b.status === 'pending' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={respondingBookingId === b.id}
                            onClick={() => handleRespondBooking(b.id, 'accepted')}
                            className="flex-1 min-h-[40px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold cursor-pointer"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={respondingBookingId === b.id}
                            onClick={() => handleRespondBooking(b.id, 'declined')}
                            className="flex-1 min-h-[40px] rounded-xl border border-zinc-300 dark:border-[#34294D] text-xs font-semibold text-zinc-700 dark:text-zinc-200 cursor-pointer"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenChat(b.requester)}
                            className="min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                          >
                            Chat
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2.5">
            <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
              Requests You Sent
            </h2>
            {requestsLoading && outgoingBookings.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Loading sent requests...</p>
            ) : outgoingBookings.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                You haven&apos;t sent any booking or collab requests yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {outgoingBookings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setRequestsOpen(false);
                      setActiveArtistId(b.artistId);
                    }}
                    className="w-full text-left rounded-xl border border-zinc-200/85 dark:border-[#2C283B] bg-[#FAFAFC] dark:bg-[#1A1724] hover:border-[#5B21B6] p-3.5 space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                        {b.artistStageName || 'Artist'} · {b.artistCategory || ''}
                      </p>
                      <span className="text-[11px] font-bold uppercase text-[#4C1D95] dark:text-[#C4B5FD]">
                        {b.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-700 dark:text-zinc-200 line-clamp-2">{b.message}</p>
                    <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                      {b.bookingType === 'collab' ? 'Collab' : 'Booking'} · {formatRelativeTime(b.createdAt)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  // ---------------------------------------------------------------------------
  // Artist Meet Main Directory View
  // ---------------------------------------------------------------------------
  function renderModals() {
    return (
      <>
        {/* Become an Artist / Edit Artist Profile Modal */}
        {formOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={closeArtistForm}
          >
            <form
              onSubmit={handleSubmitArtistProfile}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-[#262332] p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                    {myArtistProfile ? 'Edit Artist Profile' : 'Become an Artist'}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Showcase your talent and let Kenpoly students book or collab with you.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeArtistForm}
                  aria-label="Close"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300"
                >
                  {formError}
                </p>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Stage Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={stageName}
                  onChange={(e) => setStageName(e.target.value)}
                  placeholder="e.g. Lil Kenpoly, DJ Blaze, Tega Art"
                  className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3.5 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                  >
                    {ARTIST_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Location
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={locationInput}
                    onChange={(e) => setLocationInput(e.target.value)}
                    placeholder="e.g. Kenpoly Gate, Bori"
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3.5 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Artist Bio
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={1000}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell students about your craft, style, past campus performances, or collaboration interests..."
                  className="w-full rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                />
              </div>

              {/* Portfolio Photos Upload */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Portfolio Photos (up to {MAX_PORTFOLIO_PHOTOS})
                  </label>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {existingUrls.length + newFiles.length}/{MAX_PORTFOLIO_PHOTOS}
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handlePortfolioFilesSelected}
                />

                <div className="grid grid-cols-3 gap-2">
                  {existingUrls.map((url, idx) => (
                    <div
                      key={`existing-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-zinc-200 dark:border-[#2E2A3B]"
                    >
                      <img src={url} alt={`Portfolio ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeExistingPortfolioPhoto(idx)}
                        aria-label="Remove photo"
                        className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}

                  {newPreviews.map((url, idx) => (
                    <div
                      key={`new-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[#5B21B6]"
                    >
                      <img src={url} alt={`New portfolio ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeNewPortfolioPhoto(idx)}
                        aria-label="Remove photo"
                        className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}

                  {existingUrls.length + newFiles.length < MAX_PORTFOLIO_PHOTOS && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="aspect-square rounded-xl border-2 border-dashed border-[#DDD6FE] dark:border-[#34294D] hover:border-[#5B21B6] flex flex-col items-center justify-center gap-1 text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold cursor-pointer"
                    >
                      <Plus size={20} />
                      <span>Add Photo</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeArtistForm}
                  disabled={formSaving}
                  className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#34294D] text-sm font-semibold text-zinc-900 dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                >
                  {formSaving ? 'Saving...' : myArtistProfile ? 'Save Profile' : 'Publish Artist Profile'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Book / Collab Request Modal */}
        {bookTarget && (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setBookTarget(null)}
          >
            <form
              onSubmit={handleSubmitBooking}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-[#262332] p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                    Book / Collab with {bookTarget.stageName}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {bookTarget.category} · {bookTarget.location}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBookTarget(null)}
                  aria-label="Close"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {bookError && (
                <p
                  role="alert"
                  className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300"
                >
                  {bookError}
                </p>
              )}

              {/* Type selector */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-100 dark:bg-[#1C1926]">
                <button
                  type="button"
                  onClick={() => setBookingType('book')}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    bookingType === 'book'
                      ? 'bg-[#4C1D95] text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  Book for Event / Gig
                </button>
                <button
                  type="button"
                  onClick={() => setBookingType('collab')}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    bookingType === 'collab'
                      ? 'bg-[#4C1D95] text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  Creative Collab
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Date / Schedule
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    placeholder="e.g. Sat 15th, 4 PM"
                    className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Budget / Terms
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={budgetNote}
                    onChange={(e) => setBudgetNote(e.target.value)}
                    placeholder="e.g. ₦15,000 or Collab"
                    className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Request Details
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={1000}
                  value={bookMessage}
                  onChange={(e) => setBookMessage(e.target.value)}
                  placeholder={
                    bookingType === 'collab'
                      ? 'Share your idea for a song, shoot, show, or project...'
                      : 'Tell the artist about your event, venue, or booking request...'
                  }
                  className="w-full rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1C1926] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#5B21B6]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBookTarget(null)}
                  disabled={bookSubmitting}
                  className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#34294D] text-sm font-semibold text-zinc-900 dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bookSubmitting}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                >
                  {bookSubmitting ? 'Sending...' : 'Send Request'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Fullscreen Portfolio Viewer */}
        {viewerImages && (
          <FullscreenMediaModal
            images={viewerImages}
            initialIndex={viewerIndex}
            onClose={() => setViewerImages(null)}
          />
        )}
      </>
    );
  }

  return (
    <section className="space-y-3 px-3 sm:px-0 pt-2 pb-6">
      {/* Top Header Bar */}
      <div className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Explore"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-900 dark:text-white hover:bg-[#F3EFFA] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-zinc-900 dark:text-white truncate">
                Artist Meet
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                Kenpoly musicians, painters, DJs & creatives
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRequestsOpen(true)}
              aria-label="Booking and Collab Requests"
              className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-[#34294D] text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-[#F3EFFA] dark:hover:bg-[#231B36] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Inbox size={15} className="text-[#5B21B6] dark:text-[#C4B5FD]" />
              <span className="hidden sm:inline">Requests</span>
            </button>

            <button
              type="button"
              onClick={() => openBecomeOrEditArtistForm(myArtistProfile)}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap cursor-pointer"
            >
              <Sparkles size={14} />
              <span>{myArtistProfile ? 'Edit Artist' : 'Become an Artist'}</span>
            </button>
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative">
          <Search
            size={17}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 pointer-events-none"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search artists, stage name, category, or location..."
            aria-label="Search artists"
            className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-[#2E2A3B] bg-[#F4F4F6] dark:bg-[#1C1926] pl-10 pr-10 py-2 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#5B21B6] focus:bg-white dark:focus:bg-[#181522]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-500 cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* Category Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {FILTER_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#4C1D95] text-white shadow-xs'
                    : 'bg-[#F4F4F6] dark:bg-[#1C1926] text-zinc-700 dark:text-zinc-300 hover:bg-[#EDE9FE] dark:hover:bg-[#231B36]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* Optional Non-Blocking Supabase SQL Setup Notice if artist_* tables aren't created yet */}
      {tablesMissingBanner && (
        <div className="bg-white dark:bg-[#14121B] rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] p-3.5 flex items-center justify-between gap-3">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">
            Run Artist Meet SQL once in Supabase SQL Editor to sync artist_profiles, artist_follows &amp; artist_bookings.
          </p>
          <button
            type="button"
            onClick={handleCopySql}
            className="min-h-[38px] px-3 rounded-xl bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedSql ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedSql ? 'Copied' : 'Copy SQL'}</span>
          </button>
        </div>
      )}

      {/* Error + Retry Banner */}
      {loadError && artists.length === 0 && (
        <div className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] p-4 flex items-center justify-between gap-3">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">{loadError}</p>
          <button
            type="button"
            onClick={() => loadArtists(true)}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Artists List */}
      {loading && artists.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] p-3.5 space-y-3 animate-pulse"
            >
              <div className="h-36 rounded-xl bg-zinc-200 dark:bg-[#231B36]" />
              <div className="h-4 w-2/3 rounded bg-zinc-200 dark:bg-[#231B36]" />
              <div className="h-3 w-1/2 rounded bg-zinc-200 dark:bg-[#231B36]" />
            </div>
          ))}
        </div>
      ) : filteredArtists.length === 0 ? (
        <div className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-8 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3EFFA] dark:bg-[#231B36] text-[#4C1D95] dark:text-[#C4B5FD] flex items-center justify-center">
            <Music size={22} />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              {artists.length === 0 ? 'No artists yet' : 'No matching artists'}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {artists.length === 0
                ? 'Be the first Kenpoly creative to showcase your work on Artist Meet.'
                : 'Try another category or clear your search filter.'}
            </p>
          </div>
          {!myArtistProfile && (
            <button
              type="button"
              onClick={() => openBecomeOrEditArtistForm(null)}
              className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles size={14} />
              <span>Become an Artist</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {filteredArtists.map((artist) => {
            const cardPhoto = artist.coverPhotoUrl || artist.portfolioUrls[0] || artist.user.profilePhoto;
            const isMine = artist.userId === currentUser.id;
            return (
              <div
                key={artist.id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveArtistId(artist.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveArtistId(artist.id);
                  }
                }}
                className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card overflow-hidden flex flex-col hover:border-[#5B21B6] transition-colors cursor-pointer text-left"
              >
                {/* Artist Cover Photo */}
                <div className="relative h-40 bg-zinc-900 overflow-hidden">
                  {cardPhoto && !brokenImages[`card-${artist.id}`] ? (
                    <img
                      src={cardPhoto}
                      alt={artist.stageName}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenImages((prev) => ({ ...prev, [`card-${artist.id}`]: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#3B0764] via-[#4C1D95] to-[#6D28D9] text-white flex items-center justify-center">
                      {getCategoryIcon(artist.category)}
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-center gap-2">
                    <Avatar
                      src={artist.user.profilePhoto || cardPhoto}
                      alt={artist.stageName}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-sm font-bold text-white truncate">
                        {artist.stageName}
                      </p>
                      <p className="text-[11px] text-white/85 truncate">
                        @{artist.user.nickname}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Card Details */}
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#4C1D95] dark:text-[#C4B5FD]">
                        {artist.category}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 truncate max-w-[160px]">
                        <MapPin size={11} />
                        <span className="truncate">{artist.location}</span>
                      </span>
                    </p>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                      {artist.bio}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-[#221F2D]">
                    <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 tabular-nums">
                      {artist.followersCount} {artist.followersCount === 1 ? 'follower' : 'followers'}
                    </span>

                    {!isMine ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleFollow(artist);
                        }}
                        className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          artist.isFollowing
                            ? 'bg-[#F3EFFA] dark:bg-[#231B36] text-[#4C1D95] dark:text-[#C4B5FD] border border-[#DDD6FE] dark:border-[#34294D]'
                            : 'bg-[#4C1D95] hover:bg-[#3B0764] text-white'
                        }`}
                      >
                        {artist.isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                        <span>{artist.isFollowing ? 'Following' : 'Follow'}</span>
                      </button>
                    ) : (
                      <span className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                        Your Profile
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {renderModals()}
    </section>
  );
}
