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
  Bookmark,
  Calendar,
  Camera,
  Check,
  Crown,
  Flame,
  Heart,
  MapPin,
  MessageCircle,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { ARTIST_PRICE_RANGES, ARTIST_SKILLS, BORI_LOCATIONS } from '../constants/kenpoly';
import type {
  ArtistAccountSummary,
  ArtistOnboardingState,
  ArtistPost,
  ArtistPostComment,
  User,
  UserSummary,
} from '../types';
import { compressImageFiles } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { Avatar } from './Avatar';
import {
  FullscreenMediaModal,
  PostVideoPlayer,
  SwipeablePhotoGallery,
} from './MediaViewer';

interface ArtistMeetPageProps {
  token: string;
  currentUser: User;
  initialArtistId?: string | null;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onShareToast: (msg: string) => void;
}

const OTHER_SKILL_VALUE = '__other__';

export function ArtistMeetPage({
  token,
  currentUser,
  initialArtistId = null,
  onBack,
  onOpenProfile,
  onOpenChat,
  onShareToast,
}: ArtistMeetPageProps) {
  const [onboarding, setOnboarding] = useState<ArtistOnboardingState | null>(null);
  const [posts, setPosts] = useState<ArtistPost[]>([]);
  const [artists, setArtists] = useState<ArtistAccountSummary[]>([]);
  const [availableSkills, setAvailableSkills] = useState<string[]>([...ARTIST_SKILLS]);
  const [totalPosts, setTotalPosts] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Tabs & filters
  const [activeTab, setActiveTab] = useState<'feed' | 'artists' | 'saved'>('feed');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedSkill, setSelectedSkill] = useState<string>('All');
  const [selectedPriceRange, setSelectedPriceRange] = useState<string>('all');
  const [filterArtistUserId, setFilterArtistUserId] = useState<string>(initialArtistId ?? '');

  // Onboarding / Manage Skills modal
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false);
  const [obStep, setObStep] = useState<'role' | 'artist_details'>('role');
  const [obRole, setObRole] = useState<'artist' | 'non_artist'>('artist');
  const [obSkillChoice, setObSkillChoice] = useState<string>(ARTIST_SKILLS[0]);
  const [obCustomSkill, setObCustomSkill] = useState('');
  const [obSkillSearch, setObSkillSearch] = useState('');
  const [obExtraSkills, setObExtraSkills] = useState<string[]>([]);
  const [obExtraInput, setObExtraInput] = useState('');
  const [obStageName, setObStageName] = useState(currentUser.fullName);
  const [obLocation, setObLocation] = useState<string>(BORI_LOCATIONS[1]);
  const [obSaving, setObSaving] = useState(false);
  const [obError, setObError] = useState('');

  // Composer modal
  const [composerOpen, setComposerOpen] = useState(false);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [postMediaType, setPostMediaType] = useState<'photo' | 'video'>('photo');
  const [postTitle, setPostTitle] = useState('');
  const [postSkill, setPostSkill] = useState('');
  const [postCustomSkill, setPostCustomSkill] = useState('');
  const [postPriceNgn, setPostPriceNgn] = useState('');
  const [postPriceLabel, setPostPriceLabel] = useState('');
  const [postLocation, setPostLocation] = useState<string>(BORI_LOCATIONS[1]);
  const [postDescription, setPostDescription] = useState('');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [composerSaving, setComposerSaving] = useState(false);
  const [composerError, setComposerError] = useState('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  // Post interactions & comments
  const [openCommentsPostId, setOpenCommentsPostId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentSendingId, setCommentSendingId] = useState<string | null>(null);
  const [likeBusyIds, setLikeBusyIds] = useState<Record<string, boolean>>({});
  const [saveBusyIds, setSaveBusyIds] = useState<Record<string, boolean>>({});
  const [boostBusyId, setBoostBusyId] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [deleteTargetPost, setDeleteTargetPost] = useState<ArtistPost | null>(null);
  const [deletingPost, setDeletingPost] = useState(false);
  const [noticeBanner, setNoticeBanner] = useState<string>('');

  // Fullscreen image viewer
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Booking modal
  const [bookTarget, setBookTarget] = useState<{
    artistUserId: string;
    artistSummary: UserSummary;
    stageName: string;
    primarySkill: string;
    postId?: string;
    postTitle?: string;
  } | null>(null);
  const [bookName, setBookName] = useState(currentUser.fullName);
  const [bookDate, setBookDate] = useState('');
  const [bookService, setBookService] = useState('');
  const [bookNote, setBookNote] = useState('');
  const [bookSubmitting, setBookSubmitting] = useState(false);
  const [bookError, setBookError] = useState('');
  const [bookSentArtist, setBookSentArtist] = useState<UserSummary | null>(null);

  useEffect(() => {
    setFilterArtistUserId(initialArtistId ?? '');
  }, [initialArtistId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      photoPreviews.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [photoPreviews]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const buildFeedUrl = useCallback(
    (offset: number) => {
      const params = new URLSearchParams();
      params.set('limit', '10');
      params.set('offset', String(offset));
      if (selectedSkill && selectedSkill !== 'All') params.set('skill', selectedSkill);
      if (selectedPriceRange && selectedPriceRange !== 'all') {
        params.set('priceRange', selectedPriceRange);
      }
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (activeTab === 'saved') params.set('savedOnly', '1');
      if (filterArtistUserId) params.set('artistUserId', filterArtistUserId);
      return `/api/artist-meet/feed?${params.toString()}`;
    },
    [selectedSkill, selectedPriceRange, debouncedQuery, activeTab, filterArtistUserId],
  );

  const loadFeed = useCallback(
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
              : 'Could not load Artist Meet. Tap to retry.',
          );
          return;
        }
        const nextOb = (data.onboarding as ArtistOnboardingState | null) ?? null;
        setOnboarding(nextOb);
        setPosts(Array.isArray(data.posts) ? (data.posts as ArtistPost[]) : []);
        setHasMore(Boolean(data.hasMore));
        setTotalPosts(Number(data.total || 0));
        if (Array.isArray(data.artists)) {
          setArtists(data.artists as ArtistAccountSummary[]);
        }
        if (Array.isArray(data.availableSkills) && data.availableSkills.length > 0) {
          setAvailableSkills(data.availableSkills as string[]);
        }
      } catch {
        setLoadError(
          navigator.onLine ? 'Could not load Artist Meet. Tap to retry.' : 'No internet connection. Tap to retry.',
        );
      } finally {
        setLoading(false);
      }
    },
    [buildFeedUrl, token],
  );

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  const loadMorePosts = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchWithTimeout(
        buildFeedUrl(posts.length),
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast('Could not load more artist posts. Tap to retry.');
        return;
      }
      const incoming = Array.isArray(data.posts) ? (data.posts as ArtistPost[]) : [];
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const item of incoming) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setHasMore(Boolean(data.hasMore));
    } catch {
      onShareToast('Network timeout. Tap to retry.');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, buildFeedUrl, posts.length, token, onShareToast]);

  const filteredOnboardingSkills = useMemo(() => {
    const q = obSkillSearch.trim().toLowerCase();
    if (!q) return ARTIST_SKILLS;
    return ARTIST_SKILLS.filter((s) => s.toLowerCase().includes(q));
  }, [obSkillSearch]);

  function openManageSkillsModal() {
    setObError('');
    if (onboarding?.role === 'artist') {
      const prim = onboarding.primarySkill || ARTIST_SKILLS[0];
      const inList = (ARTIST_SKILLS as readonly string[]).includes(prim);
      setObRole('artist');
      setObStep('artist_details');
      setObSkillChoice(inList ? prim : OTHER_SKILL_VALUE);
      setObCustomSkill(inList ? '' : prim);
      setObExtraSkills(onboarding.extraSkills || []);
      setObStageName(onboarding.stageName || currentUser.fullName);
      setObLocation(onboarding.location || BORI_LOCATIONS[1]);
    } else {
      setObRole('non_artist');
      setObStep('role');
      setObSkillChoice(ARTIST_SKILLS[0]);
      setObCustomSkill('');
      setObExtraSkills([]);
      setObStageName(currentUser.fullName);
      setObLocation(BORI_LOCATIONS[1]);
    }
    setOnboardingModalOpen(true);
  }

  async function submitOnboarding(roleOverride?: 'artist' | 'non_artist') {
    if (obSaving) return;
    const role = roleOverride ?? obRole;
    const resolvedPrimarySkill =
      role === 'artist'
        ? obSkillChoice === OTHER_SKILL_VALUE
          ? obCustomSkill.trim()
          : obSkillChoice
        : '';

    if (role === 'artist' && resolvedPrimarySkill.length < 2) {
      setObError('Please choose your main art/skill or type your own.');
      return;
    }

    setObSaving(true);
    setObError('');
    try {
      const res = await fetchWithTimeout(
        '/api/artist-meet/onboarding',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            role,
            primarySkill: resolvedPrimarySkill,
            extraSkills: obExtraSkills,
            stageName: obStageName.trim() || currentUser.fullName,
            location: obLocation.trim() || BORI_LOCATIONS[1],
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setObError(typeof data.error === 'string' ? data.error : 'Could not save choice.');
        return;
      }
      if (data.onboarding) {
        setOnboarding(data.onboarding as ArtistOnboardingState);
      }
      setOnboardingModalOpen(false);
      onShareToast(
        role === 'artist'
          ? `Welcome to Artist Meet as ${resolvedPrimarySkill}!`
          : 'Welcome! You can browse, like, comment, and book artists.',
      );
      await loadFeed(true);
    } catch {
      setObError('Network timeout. Please try again.');
    } finally {
      setObSaving(false);
    }
  }

  function addExtraSkillChip() {
    const trimmed = obExtraInput.trim().slice(0, 60);
    if (trimmed.length < 2) return;
    const prim = obSkillChoice === OTHER_SKILL_VALUE ? obCustomSkill.trim() : obSkillChoice;
    if (trimmed.toLowerCase() === prim.toLowerCase()) {
      setObExtraInput('');
      return;
    }
    if (!obExtraSkills.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      setObExtraSkills((prev) => [...prev, trimmed].slice(0, 10));
    }
    setObExtraInput('');
  }

  function openComposer() {
    if (!onboarding || onboarding.role !== 'artist') {
      openManageSkillsModal();
      return;
    }
    if (onboarding.isDisabled) {
      setNoticeBanner('Your Artist Meet posting access is currently turned off by Admin.');
      onShareToast('Artist Meet posting access is turned off.');
      return;
    }
    if (onboarding.monthlyPostCount >= onboarding.freeMonthlyLimit) {
      setUpgradePromptOpen(true);
      return;
    }

    setComposerError('');
    setPostMediaType('photo');
    setPostTitle('');
    setPostSkill(onboarding.primarySkill || ARTIST_SKILLS[0]);
    setPostCustomSkill('');
    setPostPriceNgn('');
    setPostPriceLabel('');
    setPostLocation(onboarding.location || BORI_LOCATIONS[1]);
    setPostDescription('');
    photoPreviews.forEach((u) => URL.revokeObjectURL(u));
    setPhotoFiles([]);
    setPhotoPreviews([]);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDuration(0);
    setUploadPercent(0);
    setComposerOpen(true);
  }

  async function handlePhotosSelected(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const combined = [...photoFiles, ...files].slice(0, 5);
    if (photoFiles.length + files.length > 5) {
      setComposerError('You can upload up to 5 photos per work post.');
    } else {
      setComposerError('');
    }
    const compressed = await compressImageFiles(combined, { maxDimension: 1080 });
    photoPreviews.forEach((u) => URL.revokeObjectURL(u));
    setPhotoFiles(compressed);
    setPhotoPreviews(compressed.map((f) => URL.createObjectURL(f)));
  }

  async function handleVideoSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setComposerError('');
    const result = await inspectVideoFile(file);
    if (result.ok === false) {
      setComposerError(result.error);
      return;
    }
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(result.objectUrl);
    setVideoDuration(result.durationSeconds);
  }

  async function handleSubmitWorkPost(e: FormEvent) {
    e.preventDefault();
    if (composerSaving) return;

    const resolvedSkill =
      postSkill === OTHER_SKILL_VALUE
        ? postCustomSkill.trim()
        : postSkill || onboarding?.primarySkill || '';
    if (postTitle.trim().length < 2) {
      setComposerError('Enter a work title (at least 2 characters).');
      return;
    }
    if (!resolvedSkill) {
      setComposerError('Select or enter your art/skill for this post.');
      return;
    }
    if (postDescription.trim().length < 3) {
      setComposerError('Describe your work (at least 3 characters).');
      return;
    }
    if (postMediaType === 'photo' && photoFiles.length === 0) {
      setComposerError('Please add 1 to 5 photos of your work.');
      return;
    }
    if (postMediaType === 'video' && !videoFile) {
      setComposerError('Please select a short video (1s to 30s).');
      return;
    }

    setComposerSaving(true);
    setComposerError('');
    setUploadPercent(10);

    try {
      const fd = new FormData();
      fd.set('type', postMediaType);
      fd.set('title', postTitle.trim());
      fd.set('skill', resolvedSkill);
      const numericPrice = Number(postPriceNgn.replace(/[^0-9]/g, '')) || 0;
      fd.set('priceNgn', String(numericPrice));
      fd.set(
        'priceLabel',
        postPriceLabel.trim() ||
          (numericPrice > 0 ? `From ₦${numericPrice.toLocaleString('en-NG')}` : 'Price on request'),
      );
      fd.set('location', postLocation.trim() || BORI_LOCATIONS[1]);
      fd.set('description', postDescription.trim());

      if (postMediaType === 'photo') {
        for (const f of photoFiles) {
          fd.append('media', f);
        }
      } else if (videoFile) {
        fd.set('videoDurationSeconds', String(videoDuration || 5));
        fd.append('media', videoFile);
      }

      const res = await uploadFormDataWithProgress<{
        post?: ArtistPost;
        onboarding?: ArtistOnboardingState;
        error?: string;
        upgradeRequired?: boolean;
      }>({
        url: '/api/artist-meet/posts',
        token,
        formData: fd,
        method: 'POST',
        onProgress: setUploadPercent,
      });

      if (!res.ok) {
        if (res.data?.upgradeRequired) {
          setComposerOpen(false);
          setUpgradePromptOpen(true);
          return;
        }
        setComposerError(
          typeof res.data?.error === 'string' ? res.data.error : 'Could not publish work post.',
        );
        return;
      }

      if (res.data.post) {
        setPosts((prev) => [res.data.post!, ...prev]);
        setTotalPosts((c) => c + 1);
      }
      if (res.data.onboarding) {
        setOnboarding(res.data.onboarding);
      }
      setComposerOpen(false);
      setActiveTab('feed');
      onShareToast('Your Artist Work post is live!');
      await loadFeed(true);
    } catch {
      setComposerError('Upload failed. Please check your connection and retry.');
    } finally {
      setComposerSaving(false);
    }
  }

  async function handleToggleLike(post: ArtistPost) {
    if (likeBusyIds[post.id]) return;
    setLikeBusyIds((prev) => ({ ...prev, [post.id]: true }));
    const prevLiked = post.likedByMe;
    const prevCount = post.likesCount;
    const nextLiked = !prevLiked;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              likedByMe: nextLiked,
              likesCount: Math.max(0, prevCount + (nextLiked ? 1 : -1)),
            }
          : p,
      ),
    );
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/posts/${encodeURIComponent(post.id)}/like`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.likedByMe === 'boolean') {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id
              ? { ...p, likedByMe: data.likedByMe, likesCount: Number(data.likesCount ?? p.likesCount) }
              : p,
          ),
        );
      } else {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
          ),
        );
      }
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, likedByMe: prevLiked, likesCount: prevCount } : p,
        ),
      );
      onShareToast('Could not update like. Check network.');
    } finally {
      setLikeBusyIds((prev) => ({ ...prev, [post.id]: false }));
    }
  }

  async function handleToggleSave(post: ArtistPost) {
    if (saveBusyIds[post.id]) return;
    setSaveBusyIds((prev) => ({ ...prev, [post.id]: true }));
    const nextSaved = !post.savedByMe;
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, savedByMe: nextSaved } : p)),
    );
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/posts/${encodeURIComponent(post.id)}/save`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.savedByMe === 'boolean') {
        if (activeTab === 'saved' && !data.savedByMe) {
          setPosts((prev) => prev.filter((p) => p.id !== post.id));
        } else {
          setPosts((prev) =>
            prev.map((p) => (p.id === post.id ? { ...p, savedByMe: data.savedByMe } : p)),
          );
        }
        onShareToast(data.savedByMe ? 'Saved to your Artist Meet list.' : 'Removed from Saved.');
      }
    } catch {
      onShareToast('Could not update saved state.');
    } finally {
      setSaveBusyIds((prev) => ({ ...prev, [post.id]: false }));
    }
  }

  async function handleAddComment(postId: string, e: FormEvent) {
    e.preventDefault();
    const text = (commentDrafts[postId] || '').trim();
    if (!text || commentSendingId === postId) return;
    setCommentSendingId(postId);
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/posts/${encodeURIComponent(postId)}/comment`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content: text }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not post comment.');
        return;
      }
      const newComment = data.comment as ArtistPostComment;
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments: [...(p.comments || []), newComment],
                commentsCount: Number(data.commentsCount ?? p.commentsCount + 1),
              }
            : p,
        ),
      );
    } catch {
      onShareToast('Could not post comment.');
    } finally {
      setCommentSendingId(null);
    }
  }

  async function handleSharePost(post: ArtistPost) {
    const shareText = `${post.title} (${post.skill} · ${post.priceLabel}) by ${post.author.fullName} on Kenpoly Artist Meet`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: post.title,
          text: shareText,
          url: window.location.href,
        });
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText} — ${window.location.href}`);
      onShareToast('Artist post link copied!');
    } catch {
      onShareToast('Share ready.');
    }
  }

  async function handleBoostPost(post: ArtistPost) {
    if (boostBusyId) return;
    setBoostBusyId(post.id);
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/posts/${encodeURIComponent(post.id)}/boost`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not request Boost.');
        return;
      }
      const msg =
        typeof data.message === 'string'
          ? data.message
          : 'Payment coming soon. Contact Admin to activate.';
      setNoticeBanner(msg);
      onShareToast(msg);
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, boostStatus: 'pending' } : p)),
      );
    } catch {
      onShareToast('Could not request Boost. Tap to retry.');
    } finally {
      setBoostBusyId(null);
    }
  }

  async function handleVerifyRequest() {
    if (verifyBusy) return;
    setVerifyBusy(true);
    try {
      const res = await fetchWithTimeout(
        '/api/artist-meet/verify-request',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ note: 'Verified Artist application from Artist Meet' }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Verification request failed.');
        return;
      }
      const msg =
        typeof data.message === 'string'
          ? data.message
          : 'Payment coming soon. Contact Admin to activate.';
      setNoticeBanner(msg);
      onShareToast(msg);
      setOnboarding((prev) => (prev ? { ...prev, verificationStatus: 'pending' } : prev));
    } catch {
      onShareToast('Verification request failed.');
    } finally {
      setVerifyBusy(false);
    }
  }

  async function confirmDeletePost() {
    if (!deleteTargetPost || deletingPost) return;
    const targetId = deleteTargetPost.id;
    setDeletingPost(true);
    try {
      const res = await fetchWithTimeout(
        `/api/artist-meet/posts/${encodeURIComponent(targetId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not delete post.');
        return;
      }
      setPosts((prev) => prev.filter((p) => p.id !== targetId));
      setTotalPosts((c) => Math.max(0, c - 1));
      if (data.onboarding) setOnboarding(data.onboarding as ArtistOnboardingState);
      setDeleteTargetPost(null);
      onShareToast('Artist work post deleted.');
    } catch {
      onShareToast('Could not delete post.');
    } finally {
      setDeletingPost(false);
    }
  }

  function openBookModal(params: {
    artistUserId: string;
    artistSummary: UserSummary;
    stageName: string;
    primarySkill: string;
    postId?: string;
    postTitle?: string;
  }) {
    setBookTarget(params);
    setBookName(currentUser.fullName);
    setBookDate('');
    setBookService(params.postTitle || params.primarySkill || '');
    setBookNote('');
    setBookError('');
    setBookSentArtist(null);
  }

  async function handleSubmitBooking(e: FormEvent) {
    e.preventDefault();
    if (!bookTarget || bookSubmitting) return;
    if (!bookName.trim()) {
      setBookError('Please enter your name.');
      return;
    }
    if (!bookDate.trim()) {
      setBookError('Please select or enter your booking date.');
      return;
    }
    if (!bookService.trim()) {
      setBookError('Please enter the service you want to book.');
      return;
    }

    setBookSubmitting(true);
    setBookError('');
    try {
      const res = await fetchWithTimeout(
        '/api/artist-meet/book',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            artistUserId: bookTarget.artistUserId,
            postId: bookTarget.postId || '',
            customerName: bookName.trim(),
            eventDate: bookDate.trim(),
            service: bookService.trim(),
            note: bookNote.trim(),
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBookError(typeof data.error === 'string' ? data.error : 'Could not send booking.');
        return;
      }
      setBookSentArtist(bookTarget.artistSummary);
      onShareToast('Booking request sent directly to the Artist via DM!');
    } catch {
      setBookError('Network timeout. Please try again.');
    } finally {
      setBookSubmitting(false);
    }
  }

  const artistSkillOptionsForComposer = useMemo(() => {
    const mine: string[] = [];
    if (onboarding?.primarySkill) mine.push(onboarding.primarySkill);
    for (const ex of onboarding?.extraSkills || []) {
      if (ex && !mine.includes(ex)) mine.push(ex);
    }
    const merged = Array.from(new Set([...mine, ...ARTIST_SKILLS]));
    return merged;
  }, [onboarding]);

  const showOnboardingGate = !loading && !loadError && onboarding && onboarding.role === null;

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate flex items-center gap-1.5">
              <span>Artist Meet</span>
              <Sparkles size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
            </h1>
            <p className="text-[11px] font-medium text-[#4B4458] dark:text-[#B8AECB] truncate">
              Discover, book & showcase creative campus talents
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onboarding?.role === 'artist' && (
            <button
              type="button"
              onClick={openComposer}
              className="min-h-[40px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={15} />
              <span>Post Work</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadFeed(false)}
            aria-label="Refresh Artist Meet"
            className="min-w-[40px] min-h-[40px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {/* First-Entry Onboarding Gate */}
      {showOnboardingGate ? (
        <div className="p-5 sm:p-6 space-y-5">
          <div className="rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                <Palette size={20} />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Are you an Artist or Non-Artist?
                </h2>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                  Choose how you want to join Kenpoly Artist Meet.
                </p>
              </div>
            </div>

            {obStep === 'role' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setObRole('artist');
                    setObStep('artist_details');
                    setObError('');
                  }}
                  className="text-left p-4 rounded-2xl border-2 border-[#6D28D9] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors space-y-1.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
                      I am an Artist
                    </span>
                    <Sparkles size={18} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                  </div>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                    Choose your skill, post up to 3 free works per month, get booked by students,
                    and apply for Verified Artist.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={obSaving}
                  onClick={() => void submitOnboarding('non_artist')}
                  className="text-left p-4 rounded-2xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors space-y-1.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold text-[#111111] dark:text-white">
                      Non-Artist / Fan / Customer
                    </span>
                    <Users size={18} className="text-[#5B21B6] dark:text-[#C4B5FD]" />
                  </div>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                    Browse creative works, like & save favorites, comment, and book campus artists
                    directly via DM.
                  </p>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#6D28D9] dark:text-[#C4B5FD]">
                    Choose ONE Main Art / Skill
                  </p>
                  <button
                    type="button"
                    onClick={() => setObStep('role')}
                    className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:underline cursor-pointer"
                  >
                    Back
                  </button>
                </div>

                {/* Quick search inside 40 skills */}
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4B4458]"
                  />
                  <input
                    type="text"
                    value={obSkillSearch}
                    onChange={(e) => setObSkillSearch(e.target.value)}
                    placeholder="Search 40 skills (e.g. Makeup, Barber, DJ...)"
                    className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 pr-1">
                  {filteredOnboardingSkills.map((skill) => {
                    const selected = obSkillChoice === skill;
                    return (
                      <button
                        key={skill}
                        type="button"
                        onClick={() => setObSkillChoice(skill)}
                        className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-semibold text-left border transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                          selected
                            ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                            : 'bg-white dark:bg-[#161221] text-[#111111] dark:text-white border-[#EDE9FE] dark:border-[#2C2342] hover:bg-[#F5F3FF]'
                        }`}
                      >
                        <span className="truncate">{skill}</span>
                        {selected && <Check size={13} className="shrink-0" />}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setObSkillChoice(OTHER_SKILL_VALUE)}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-bold text-left border transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                      obSkillChoice === OTHER_SKILL_VALUE
                        ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                        : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] border-[#DDD6FE] dark:border-[#34294D]'
                    }`}
                  >
                    <span className="truncate">Other - Type Your Own</span>
                    {obSkillChoice === OTHER_SKILL_VALUE && <Check size={13} className="shrink-0" />}
                  </button>
                </div>

                {obSkillChoice === OTHER_SKILL_VALUE && (
                  <div>
                    <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                      Type Your Main Skill
                    </label>
                    <input
                      type="text"
                      value={obCustomSkill}
                      onChange={(e) => setObCustomSkill(e.target.value)}
                      maxLength={60}
                      placeholder="e.g. Resin Artist, Tattoo Apprentice..."
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                      Stage / Brand Name
                    </label>
                    <input
                      type="text"
                      value={obStageName}
                      onChange={(e) => setObStageName(e.target.value)}
                      maxLength={80}
                      placeholder="e.g. Glam By Chioma"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                      Campus / Bori Location
                    </label>
                    <input
                      type="text"
                      value={obLocation}
                      onChange={(e) => setObLocation(e.target.value)}
                      maxLength={120}
                      placeholder="e.g. Kenpoly Gate, Bori"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                    />
                  </div>
                </div>

                {obError && (
                  <p role="alert" className="text-xs font-bold text-red-600">
                    {obError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={obSaving}
                  onClick={() => void submitOnboarding('artist')}
                  className="w-full min-h-[48px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                >
                  {obSaving ? 'Saving Profile...' : 'Continue as Artist'}
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Status Strip for Onboarded User */}
          {onboarding && onboarding.role !== null && (
            <div className="px-4 py-3 bg-[#FAF8FF] dark:bg-[#1B1529] border-b border-[#EDE9FE] dark:border-[#2C2342] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                {onboarding.role === 'artist' ? (
                  <>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#6D28D9] text-white text-xs font-bold">
                      <Palette size={13} />
                      <span>{onboarding.primarySkill || 'Artist'}</span>
                    </span>
                    {onboarding.extraSkills.map((sk) => (
                      <span
                        key={sk}
                        className="px-2 py-0.5 rounded-md bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-[11px] font-semibold"
                      >
                        {sk}
                      </span>
                    ))}
                    {onboarding.isVerified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-bold">
                        <BadgeCheck size={13} />
                        <span>Verified Artist</span>
                      </span>
                    )}
                    <span className="text-[11px] font-semibold text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                      {onboarding.monthlyPostCount}/{onboarding.freeMonthlyLimit} free posts this
                      month
                    </span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold">
                    <UserCheck size={13} />
                    <span>Non-Artist / Fan / Customer</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onboarding.role === 'artist' && !onboarding.isVerified && (
                  <button
                    type="button"
                    disabled={verifyBusy || onboarding.verificationStatus === 'pending'}
                    onClick={() => void handleVerifyRequest()}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <BadgeCheck size={14} />
                    <span>
                      {onboarding.verificationStatus === 'pending'
                        ? 'Verification Pending'
                        : verifyBusy
                          ? 'Submitting...'
                          : 'Apply for Verified Artist'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={openManageSkillsModal}
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#111111] dark:text-white text-xs font-semibold cursor-pointer"
                >
                  {onboarding.role === 'artist' ? 'Manage Skills / Role' : 'Switch to Artist'}
                </button>
              </div>
            </div>
          )}

          {/* Notice Banner (Boost / Verification / Limit) */}
          {noticeBanner && (
            <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                {noticeBanner}
              </p>
              <button
                type="button"
                onClick={() => setNoticeBanner('')}
                aria-label="Dismiss notice"
                className="text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer shrink-0"
              >
                <X size={15} />
              </button>
            </div>
          )}

          {/* Tabs */}
          <div className="flex border-b border-[#EDE9FE] dark:border-[#2C2342] px-2">
            {(
              [
                {
                  id: 'feed',
                  label: loading && totalPosts === 0 ? 'Work Feed' : `Work Feed (${totalPosts})`,
                },
                {
                  id: 'artists',
                  label: loading && artists.length === 0 ? 'Artists' : `Artists (${artists.length})`,
                },
                { id: 'saved', label: 'Saved' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex-1 min-h-[44px] text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? 'border-[#6D28D9] text-[#6D28D9] dark:text-[#C4B5FD]'
                    : 'border-transparent text-[#4B4458] dark:text-[#B8AECB]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Search & Filters */}
          <div className="p-3 sm:p-4 border-b border-[#EDE9FE] dark:border-[#2C2342] space-y-2.5 bg-[#FAF8FF]/60 dark:bg-[#161221]">
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4B4458]"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search artist name or skill (e.g. Makeup, DJ, Barber)..."
                className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label="Filter by skill"
                value={selectedSkill}
                onChange={(e) => setSelectedSkill(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              >
                <option value="All">All Skills ({availableSkills.length})</option>
                {availableSkills.map((sk) => (
                  <option key={sk} value={sk}>
                    {sk}
                  </option>
                ))}
              </select>

              {activeTab !== 'artists' && (
                <select
                  aria-label="Filter by price range"
                  value={selectedPriceRange}
                  onChange={(e) => setSelectedPriceRange(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                >
                  {ARTIST_PRICE_RANGES.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {filterArtistUserId && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#EDE9FE] dark:bg-[#2E2347]">
                <span className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                  Showing work from selected artist
                </span>
                <button
                  type="button"
                  onClick={() => setFilterArtistUserId('')}
                  className="text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] underline cursor-pointer"
                >
                  Show All
                </button>
              </div>
            )}
          </div>

          {/* Content Area */}
          {loading ? (
            <div className="p-4 space-y-3" aria-label="Loading Artist Meet">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3 animate-pulse"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3.5 w-36 rounded bg-zinc-200 dark:bg-[#241D35]" />
                      <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-[#241D35]" />
                    </div>
                  </div>
                  <div className="h-44 w-full rounded-xl bg-zinc-200 dark:bg-[#241D35]" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="py-12 px-6 text-center space-y-3">
              <p role="alert" className="text-sm font-bold text-red-600">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => void loadFeed(false)}
                className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold cursor-pointer"
              >
                Tap to retry
              </button>
            </div>
          ) : activeTab === 'artists' ? (
            <div className="p-4 space-y-3">
              {artists.length === 0 ? (
                <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-8 text-center">
                  <p className="text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                    No artists match your filter yet.
                  </p>
                </div>
              ) : (
                artists.map((artist) => {
                  const isSelf = artist.userId === currentUser.id;
                  return (
                    <div
                      key={artist.userId}
                      className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(artist.userId)}
                          className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                        >
                          <Avatar
                            src={artist.user.profilePhoto}
                            alt={artist.user.fullName}
                            size="md"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#111111] dark:text-white flex items-center gap-1 truncate">
                              <span className="truncate">
                                {artist.stageName || artist.user.fullName}
                              </span>
                              {artist.isVerified && (
                                <BadgeCheck
                                  size={15}
                                  className="text-blue-600 shrink-0"
                                  aria-label="Verified Artist"
                                />
                              )}
                            </p>
                            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                              @{artist.user.nickname} · {artist.user.department} -{' '}
                              {artist.user.level}
                            </p>
                          </div>
                        </button>

                        <span className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums shrink-0">
                          {artist.postsCount} {artist.postsCount === 1 ? 'work' : 'works'}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {artist.primarySkill && (
                          <span className="px-2.5 py-1 rounded-lg bg-[#6D28D9] text-white text-[11px] font-bold">
                            {artist.primarySkill}
                          </span>
                        )}
                        {artist.extraSkills.map((sk) => (
                          <span
                            key={sk}
                            className="px-2 py-1 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-[11px] font-semibold"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFilterArtistUserId(artist.userId);
                            setActiveTab('feed');
                          }}
                          className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold cursor-pointer"
                        >
                          View Work
                        </button>
                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                openBookModal({
                                  artistUserId: artist.userId,
                                  artistSummary: artist.user,
                                  stageName: artist.stageName || artist.user.fullName,
                                  primarySkill: artist.primarySkill || 'Artist Service',
                                })
                              }
                              className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Calendar size={14} />
                              <span>Book Artist</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChat(artist.user)}
                              className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#111111] dark:text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageCircle size={14} />
                              <span>Message</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* Work Feed & Saved Tabs */
            <div className="p-3 sm:p-4 space-y-4">
              {posts.length === 0 ? (
                <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-8 text-center space-y-2">
                  <p className="text-sm font-bold text-[#111111] dark:text-white">
                    {activeTab === 'saved'
                      ? 'No saved artist works yet.'
                      : 'No artist work posts match your filter yet.'}
                  </p>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                    {onboarding?.role === 'artist'
                      ? 'Be the first in this skill — tap Post Work above!'
                      : 'Try clearing filters or browsing all campus skills.'}
                  </p>
                </div>
              ) : (
                posts.map((post) => {
                  const isOwn = post.userId === currentUser.id;
                  const canDelete = isOwn || currentUser.isOwner;
                  const commentsOpen = openCommentsPostId === post.id;

                  return (
                    <article
                      key={post.id}
                      className={`rounded-2xl border ${
                        post.isFeatured
                          ? 'border-[#6D28D9] ring-1 ring-[#6D28D9]/25'
                          : 'border-[#EDE9FE] dark:border-[#2C2342]'
                      } bg-[#FAF8FF] dark:bg-[#1B1529] overflow-hidden`}
                    >
                      {/* Featured Banner */}
                      {post.isFeatured && (
                        <div className="px-4 py-1.5 bg-[#6D28D9] text-white text-[11px] font-bold flex items-center justify-between">
                          <span className="inline-flex items-center gap-1">
                            <Flame size={13} />
                            <span>Featured Artist Work</span>
                          </span>
                          <span>Sponsored 24h</span>
                        </div>
                      )}

                      {/* Author Header */}
                      <div className="p-3.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(post.userId)}
                          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                        >
                          <Avatar
                            src={post.author.profilePhoto}
                            alt={post.author.fullName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#111111] dark:text-white flex items-center gap-1 truncate">
                              <span className="truncate hover:underline">
                                {post.author.fullName}
                              </span>
                              {(post.author.artistVerified || post.author.isOwner) && (
                                <BadgeCheck
                                  size={15}
                                  className="text-blue-600 shrink-0"
                                  aria-label="Verified"
                                />
                              )}
                              {post.author.isOwner && (
                                <Crown
                                  size={13}
                                  className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0"
                                />
                              )}
                            </p>
                            <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                              @{post.author.nickname} · {formatRelativeTime(post.createdAt)}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2.5 py-1 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-[11px] font-bold">
                            {post.skill}
                          </span>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTargetPost(post)}
                              aria-label="Delete work post"
                              className="min-w-[36px] min-h-[36px] rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Media */}
                      {post.mediaType === 'photo' && post.mediaUrls.length > 0 ? (
                        <SwipeablePhotoGallery
                          images={post.mediaUrls}
                          altPrefix={post.title}
                          onOpenFullscreen={(idx) => {
                            setViewerImages(post.mediaUrls);
                            setViewerIndex(idx);
                          }}
                        />
                      ) : post.mediaType === 'video' && post.mediaUrls[0] ? (
                        <PostVideoPlayer src={post.mediaUrls[0]} />
                      ) : null}

                      {/* Details */}
                      <div className="p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <h2 className="font-display text-base font-bold text-[#111111] dark:text-white leading-snug">
                            {post.title}
                          </h2>
                          <span className="px-2.5 py-1 rounded-lg bg-[#6D28D9] text-white text-xs font-extrabold tabular-nums shrink-0">
                            {post.priceLabel}
                          </span>
                        </div>

                        <p className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center gap-1">
                          <MapPin size={13} />
                          <span>{post.location}</span>
                        </p>

                        <p className="text-sm text-[#111111] dark:text-white whitespace-pre-wrap break-words">
                          {post.description}
                        </p>

                        {/* Action Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleToggleLike(post)}
                              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                                post.likedByMe
                                  ? 'text-red-600 bg-red-50 dark:bg-red-950/30'
                                  : 'text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                              }`}
                            >
                              <Heart
                                size={15}
                                className={post.likedByMe ? 'fill-current' : ''}
                              />
                              <span className="tabular-nums">{post.likesCount}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setOpenCommentsPostId((cur) => (cur === post.id ? null : post.id))
                              }
                              className="min-h-[38px] px-2.5 rounded-lg text-xs font-bold text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageCircle size={15} />
                              <span className="tabular-nums">{post.commentsCount}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleToggleSave(post)}
                              aria-label="Save post"
                              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                                post.savedByMe
                                  ? 'text-[#6D28D9] dark:text-[#C4B5FD] bg-[#EDE9FE] dark:bg-[#2E2347]'
                                  : 'text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                              }`}
                            >
                              <Bookmark
                                size={15}
                                className={post.savedByMe ? 'fill-current' : ''}
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleSharePost(post)}
                              aria-label="Share post"
                              className="min-h-[38px] px-2.5 rounded-lg text-xs font-bold text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Share2 size={15} />
                            </button>
                          </div>

                          <div className="flex items-center gap-2">
                            {isOwn ? (
                              <button
                                type="button"
                                disabled={boostBusyId === post.id || post.boostStatus === 'pending' || post.isFeatured}
                                onClick={() => void handleBoostPost(post)}
                                className="min-h-[38px] px-3 rounded-xl border border-[#6D28D9] text-[#6D28D9] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                <Flame size={14} />
                                <span>
                                  {post.isFeatured
                                    ? 'Featured Active'
                                    : post.boostStatus === 'pending'
                                      ? 'Boost Pending'
                                      : 'Boost Post'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openBookModal({
                                    artistUserId: post.userId,
                                    artistSummary: post.author,
                                    stageName: post.author.fullName,
                                    primarySkill: post.skill,
                                    postId: post.id,
                                    postTitle: post.title,
                                  })
                                }
                                className="min-h-[38px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Calendar size={14} />
                                <span>Book Artist</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Comments Drawer */}
                        {commentsOpen && (
                          <div className="pt-2.5 border-t border-[#EDE9FE] dark:border-[#2C2342] space-y-2.5">
                            {(post.comments || []).length === 0 ? (
                              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                                No comments yet. Ask about pricing or availability!
                              </p>
                            ) : (
                              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                {post.comments.map((cm) => (
                                  <div
                                    key={cm.id}
                                    className="flex items-start gap-2 rounded-xl bg-white dark:bg-[#161221] p-2.5 border border-[#EDE9FE] dark:border-[#2C2342]"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onOpenProfile(cm.userId)}
                                      className="shrink-0 cursor-pointer"
                                    >
                                      <Avatar
                                        src={cm.author.profilePhoto}
                                        alt={cm.author.fullName}
                                        size="xs"
                                      />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                      <button
                                        type="button"
                                        onClick={() => onOpenProfile(cm.userId)}
                                        className="text-xs font-bold text-[#111111] dark:text-white hover:underline cursor-pointer"
                                      >
                                        {cm.author.fullName}
                                      </button>
                                      <p className="text-xs text-[#111111] dark:text-white break-words">
                                        {cm.content}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            <form
                              onSubmit={(e) => void handleAddComment(post.id, e)}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                value={commentDrafts[post.id] || ''}
                                onChange={(e) =>
                                  setCommentDrafts((prev) => ({
                                    ...prev,
                                    [post.id]: e.target.value,
                                  }))
                                }
                                maxLength={500}
                                placeholder="Write a comment..."
                                className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                              />
                              <button
                                type="submit"
                                disabled={
                                  commentSendingId === post.id ||
                                  !(commentDrafts[post.id] || '').trim()
                                }
                                aria-label="Send comment"
                                className="min-w-[44px] min-h-[42px] rounded-xl bg-[#6D28D9] disabled:opacity-50 text-white flex items-center justify-center cursor-pointer shrink-0"
                              >
                                <Send size={16} />
                              </button>
                            </form>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })
              )}

              {hasMore && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMorePosts()}
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold cursor-pointer"
                >
                  {loadingMore ? 'Loading more...' : 'Load More Works'}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Manage Skills / Role Modal */}
      {onboardingModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage Artist Skills and Role"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Artist Meet Profile & Skills
              </h2>
              <button
                type="button"
                onClick={() => setOnboardingModalOpen(false)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setObRole('artist')}
                className={`flex-1 min-h-[42px] rounded-xl text-xs font-bold border cursor-pointer ${
                  obRole === 'artist'
                    ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                    : 'border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                }`}
              >
                Artist
              </button>
              <button
                type="button"
                onClick={() => setObRole('non_artist')}
                className={`flex-1 min-h-[42px] rounded-xl text-xs font-bold border cursor-pointer ${
                  obRole === 'non_artist'
                    ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                    : 'border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                }`}
              >
                Non-Artist / Fan / Customer
              </button>
            </div>

            {obRole === 'artist' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Main Art / Skill (Select One)
                  </label>
                  <select
                    value={obSkillChoice}
                    onChange={(e) => setObSkillChoice(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  >
                    {ARTIST_SKILLS.map((sk) => (
                      <option key={sk} value={sk}>
                        {sk}
                      </option>
                    ))}
                    <option value={OTHER_SKILL_VALUE}>Other - Type Your Own</option>
                  </select>
                </div>

                {obSkillChoice === OTHER_SKILL_VALUE && (
                  <input
                    type="text"
                    value={obCustomSkill}
                    onChange={(e) => setObCustomSkill(e.target.value)}
                    maxLength={60}
                    placeholder="Type your custom main skill..."
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                )}

                {/* Add Extra Skills */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#111111] dark:text-white">
                    Add Extra Skills (Optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={obExtraInput}
                      onChange={(e) => setObExtraInput(e.target.value)}
                      maxLength={60}
                      placeholder="e.g. Video Editor, Lash Tech..."
                      className="flex-1 min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={addExtraSkillChip}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  {obExtraSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {obExtraSkills.map((sk) => (
                        <span
                          key={sk}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EDE9FE] dark:bg-[#2E2347] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-semibold"
                        >
                          <span>{sk}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setObExtraSkills((prev) => prev.filter((item) => item !== sk))
                            }
                            aria-label={`Remove ${sk}`}
                            className="cursor-pointer"
                          >
                            <X size={13} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                      Stage / Brand Name
                    </label>
                    <input
                      type="text"
                      value={obStageName}
                      onChange={(e) => setObStageName(e.target.value)}
                      maxLength={80}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                      Location
                    </label>
                    <input
                      type="text"
                      value={obLocation}
                      onChange={(e) => setObLocation(e.target.value)}
                      maxLength={120}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {obError && (
              <p role="alert" className="text-xs font-bold text-red-600">
                {obError}
              </p>
            )}

            <button
              type="button"
              disabled={obSaving}
              onClick={() => void submitOnboarding()}
              className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              {obSaving ? 'Saving...' : 'Save Role & Skills'}
            </button>
          </div>
        </div>
      )}

      {/* Post Artist Work Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Post Artist Work"
        >
          <form
            onSubmit={(e) => void handleSubmitWorkPost(e)}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Post Artist Work
                </h2>
                {onboarding && (
                  <p className="text-[11px] font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
                    {onboarding.monthlyPostCount}/{onboarding.freeMonthlyLimit} free posts used this
                    month
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Close composer"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Photo or Video Switch */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPostMediaType('photo')}
                className={`flex-1 min-h-[42px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 border cursor-pointer ${
                  postMediaType === 'photo'
                    ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                    : 'border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                }`}
              >
                <Camera size={15} />
                <span>Photos (1–5)</span>
              </button>
              <button
                type="button"
                onClick={() => setPostMediaType('video')}
                className={`flex-1 min-h-[42px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 border cursor-pointer ${
                  postMediaType === 'video'
                    ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                    : 'border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white'
                }`}
              >
                <Video size={15} />
                <span>Short Video (1–30s)</span>
              </button>
            </div>

            {postMediaType === 'photo' ? (
              <div className="space-y-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => void handlePhotosSelected(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="w-full min-h-[44px] rounded-xl border-2 border-dashed border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {photoFiles.length > 0
                    ? `${photoFiles.length}/5 photos selected · Tap to add more`
                    : 'Tap to upload 1–5 photos of your work'}
                </button>
                {photoPreviews.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {photoPreviews.map((src, idx) => (
                      <div key={src} className="relative rounded-xl overflow-hidden h-24 bg-black/5">
                        <img src={src} alt={`Work ${idx + 1}`} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(src);
                            setPhotoFiles((prev) => prev.filter((_, i) => i !== idx));
                            setPhotoPreviews((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          aria-label="Remove photo"
                          className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  onChange={(e) => void handleVideoSelected(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full min-h-[44px] rounded-xl border-2 border-dashed border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {videoFile
                    ? `${videoFile.name} (${formatVideoDuration(videoDuration)})`
                    : 'Tap to select 1 short video (1s to 30s)'}
                </button>
                {videoPreviewUrl && (
                  <video
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    className="w-full max-h-48 rounded-xl bg-black"
                  />
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Work Title
              </label>
              <input
                type="text"
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                maxLength={100}
                placeholder="e.g. Soft Bridal Glam Makeup"
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Skill Category
                </label>
                <select
                  value={postSkill}
                  onChange={(e) => setPostSkill(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                >
                  {artistSkillOptionsForComposer.map((sk) => (
                    <option key={sk} value={sk}>
                      {sk}
                    </option>
                  ))}
                  <option value={OTHER_SKILL_VALUE}>Other - Type Your Own</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Price (₦)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={postPriceNgn}
                  onChange={(e) => setPostPriceNgn(e.target.value)}
                  placeholder="e.g. 10000"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>
            </div>

            {postSkill === OTHER_SKILL_VALUE && (
              <input
                type="text"
                value={postCustomSkill}
                onChange={(e) => setPostCustomSkill(e.target.value)}
                maxLength={60}
                placeholder="Type custom skill..."
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Price Label (Optional)
                </label>
                <input
                  type="text"
                  value={postPriceLabel}
                  onChange={(e) => setPostPriceLabel(e.target.value)}
                  maxLength={50}
                  placeholder="e.g. From ₦10,000"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Location
                </label>
                <input
                  type="text"
                  value={postLocation}
                  onChange={(e) => setPostLocation(e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Kenpoly Gate"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Description
              </label>
              <textarea
                rows={3}
                value={postDescription}
                onChange={(e) => setPostDescription(e.target.value)}
                maxLength={1500}
                placeholder="Describe what is included, turnaround time, or booking availability..."
                className="w-full p-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
              />
            </div>

            {composerSaving && (
              <div className="space-y-1">
                <progress
                  value={uploadPercent}
                  max={100}
                  aria-label="Upload progress"
                  className="w-full h-2 rounded-full overflow-hidden accent-[#6D28D9]"
                />
                <p className="text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] text-right tabular-nums">
                  Uploading {uploadPercent}%
                </p>
              </div>
            )}

            {composerError && (
              <p role="alert" className="text-xs font-bold text-red-600">
                {composerError}
              </p>
            )}

            <button
              type="submit"
              disabled={composerSaving}
              className="w-full min-h-[48px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              {composerSaving ? 'Publishing Work...' : 'Publish Work Post'}
            </button>
          </form>
        </div>
      )}

      {/* Upgrade to Post More Modal */}
      {upgradePromptOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Free monthly limit reached"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-3 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#EDE9FE] dark:bg-[#2E2347] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center mx-auto">
              <Sparkles size={22} />
            </div>
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Upgrade to post more
            </h2>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              You have used your {onboarding?.freeMonthlyLimit ?? 3} free Artist Meet posts for
              this month. Payment coming soon. Contact Admin to activate extra post slots or Boost.
            </p>
            <button
              type="button"
              onClick={() => setUpgradePromptOpen(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#6D28D9] text-white text-sm font-bold cursor-pointer"
            >
              Okay
            </button>
          </div>
        </div>
      )}

      {/* Delete Work Confirmation Modal */}
      {deleteTargetPost && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete work post confirmation"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
              Are you sure you want to delete this post?
            </h2>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              &ldquo;{deleteTargetPost.title}&rdquo; and its media will be removed permanently.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deletingPost}
                onClick={() => setDeleteTargetPost(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingPost}
                onClick={() => void confirmDeletePost()}
                className="flex-1 min-h-[42px] rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
              >
                {deletingPost ? 'Deleting...' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Book Artist Modal */}
      {bookTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Book Artist"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#161221] rounded-t-2xl sm:rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
                  Book {bookTarget.stageName}
                </h2>
                <p className="text-xs text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                  {bookTarget.primarySkill} · Sends directly to Artist DM
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookTarget(null)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#4B4458] dark:text-[#B8AECB] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {bookSentArtist ? (
              <div className="space-y-4 py-2 text-center">
                <div className="w-12 h-12 rounded-2xl bg-green-100 text-green-700 flex items-center justify-center mx-auto">
                  <Check size={24} />
                </div>
                <p className="text-sm font-bold text-[#111111] dark:text-white">
                  Booking details sent to {bookSentArtist.fullName}&apos;s DM!
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = bookSentArtist;
                      setBookTarget(null);
                      onOpenChat(target);
                    }}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] text-white text-xs font-bold cursor-pointer"
                  >
                    Open DM Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookTarget(null)}
                    className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-bold text-[#111111] dark:text-white cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitBooking(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Your Name
                  </label>
                  <input
                    type="text"
                    value={bookName}
                    onChange={(e) => setBookName(e.target.value)}
                    maxLength={100}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={bookDate}
                    onChange={(e) => setBookDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Service
                  </label>
                  <input
                    type="text"
                    value={bookService}
                    onChange={(e) => setBookService(e.target.value)}
                    maxLength={140}
                    placeholder="e.g. Makeup for Matriculation"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                    Extra Details (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={bookNote}
                    onChange={(e) => setBookNote(e.target.value)}
                    maxLength={500}
                    placeholder="Location, time, or budget..."
                    className="w-full p-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-base text-[#111111] dark:text-white"
                  />
                </div>

                {bookError && (
                  <p role="alert" className="text-xs font-bold text-red-600">
                    {bookError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={bookSubmitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                >
                  {bookSubmitting ? 'Sending Booking...' : 'Send Booking via DM'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </section>
  );
}
