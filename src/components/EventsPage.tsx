import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Clock,
  ImagePlus,
  MapPin,
  MessageCircle,
  Plus,
  Send,
  Share2,
  Shirt,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CampusEvent, EventComment, EventRsvpStatus } from '../types';
import { compressImageFile, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import {
  CommentActionRow,
  CommentInlineEditor,
  buildThreadedComments,
} from './CommentControls';
import { FullscreenMediaModal, ProgressiveImage } from './MediaViewer';

interface EventsPageProps {
  token: string;
  currentUserId: string;
  currentUserIsOwner: boolean;
  initialEventId?: string | null;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onShareToast: (message: string) => void;
}

type EventsTab = 'upcoming' | 'past';

function formatEventDateLabel(dateStr: string, timeStr: string): string {
  const parsed = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(parsed.getTime())) {
    return `${dateStr} · ${timeStr}`;
  }
  const datePart = parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timePart = parsed.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

export function EventsPage({
  token,
  currentUserId,
  currentUserIsOwner,
  initialEventId = null,
  onBack,
  onOpenProfile,
  onShareToast,
}: EventsPageProps) {
  const [tab, setTab] = useState<EventsTab>('upcoming');
  const [upcomingEvents, setUpcomingEvents] = useState<CampusEvent[]>([]);
  const [pastEvents, setPastEvents] = useState<CampusEvent[]>([]);
  const [hasMoreUpcoming, setHasMoreUpcoming] = useState(false);
  const [hasMorePast, setHasMorePast] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  // Selected event detail view
  const [selectedEvent, setSelectedEvent] = useState<CampusEvent | null>(null);
  const [eventComments, setEventComments] = useState<EventComment[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [replyingToComment, setReplyingToComment] = useState<EventComment | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [likingCommentIds, setLikingCommentIds] = useState<Record<string, boolean>>({});
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const commentTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState(false);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string[] | null>(null);

  // Create Event modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [location, setLocation] = useState('');
  const [dressCode, setDressCode] = useState('');
  const [description, setDescription] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/events?limit=10&upcomingOffset=0&pastOffset=0',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error ? `${data.error} Tap to retry.` : 'Could not load events. Tap to retry.',
        );
        return;
      }
      setUpcomingEvents(Array.isArray(data.upcoming) ? (data.upcoming as CampusEvent[]) : []);
      setPastEvents(Array.isArray(data.past) ? (data.past as CampusEvent[]) : []);
      setHasMoreUpcoming(Boolean(data.hasMoreUpcoming));
      setHasMorePast(Boolean(data.hasMorePast));
    } catch {
      setError('Could not load events. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadMoreEvents = useCallback(async () => {
    if (loadingMore) return;
    const isUpcoming = tab === 'upcoming';
    if (isUpcoming && !hasMoreUpcoming) return;
    if (!isUpcoming && !hasMorePast) return;
    setLoadingMore(true);
    try {
      const upcomingOffset = isUpcoming ? upcomingEvents.length : 0;
      const pastOffset = !isUpcoming ? pastEvents.length : 0;
      const res = await fetchWithTimeout(
        `/api/events?limit=10&upcomingOffset=${upcomingOffset}&pastOffset=${pastOffset}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast('Could not load more events. Tap to retry.');
        return;
      }
      if (isUpcoming) {
        const incoming = Array.isArray(data.upcoming) ? (data.upcoming as CampusEvent[]) : [];
        setUpcomingEvents((prev) => {
          const seen = new Set(prev.map((e) => e.id));
          return [...prev, ...incoming.filter((e) => !seen.has(e.id))];
        });
        setHasMoreUpcoming(Boolean(data.hasMoreUpcoming));
      } else {
        const incoming = Array.isArray(data.past) ? (data.past as CampusEvent[]) : [];
        setPastEvents((prev) => {
          const seen = new Set(prev.map((e) => e.id));
          return [...prev, ...incoming.filter((e) => !seen.has(e.id))];
        });
        setHasMorePast(Boolean(data.hasMorePast));
      }
    } catch {
      onShareToast('Could not load more events. Tap to retry.');
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore,
    tab,
    hasMoreUpcoming,
    hasMorePast,
    upcomingEvents.length,
    pastEvents.length,
    token,
    onShareToast,
  ]);

  const openEventDetail = useCallback(
    async (eventId: string, preview?: CampusEvent) => {
      if (preview) {
        setSelectedEvent(preview);
      }
      setConfirmDeleteEvent(false);
      setCommentError('');
      setLoadingDetail(true);
      try {
        const res = await fetchWithTimeout(
          `/api/events/${encodeURIComponent(eventId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.event) {
          setError(data.error || 'Event not found.');
          return;
        }
        setSelectedEvent(data.event as CampusEvent);
        setEventComments(Array.isArray(data.comments) ? (data.comments as EventComment[]) : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load event details.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [token],
  );

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (initialEventId) {
      openEventDetail(initialEventId);
    }
  }, [initialEventId, openEventDetail]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  function resetCreateForm() {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setTitle('');
    setEventDate('');
    setEventTime('');
    setLocation('');
    setDressCode('');
    setDescription('');
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setCreateError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleSelectPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCreateError('');

    if (!isAcceptableImageFile(file)) {
      setCreateError('Please choose a valid image file (JPG, PNG, WebP, or HEIC).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setCreateError('Event photo must be under 5 MB.');
      return;
    }

    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
  }

  async function handleCreateEvent(e: FormEvent) {
    e.preventDefault();
    if (creating) return;
    setCreateError('');

    const cleanTitle = title.trim();
    const cleanLocation = location.trim();
    const cleanDressCode = dressCode.trim();
    const cleanDesc = description.trim();

    if (!cleanTitle) {
      setCreateError('Event name is required.');
      return;
    }
    if (!photoFile) {
      setCreateError('Please upload an event photo or flyer.');
      return;
    }
    if (!eventDate || !eventTime) {
      setCreateError('Please select event date and time.');
      return;
    }
    if (!cleanLocation) {
      setCreateError('Location in Bori is required.');
      return;
    }
    if (!cleanDesc) {
      setCreateError('Event description is required.');
      return;
    }

    const parsedEventAt = new Date(`${eventDate}T${eventTime}:00`).getTime();
    if (!Number.isFinite(parsedEventAt)) {
      setCreateError('Invalid event date or time.');
      return;
    }

    setCreating(true);
    try {
      const compressedCover = await compressImageFile(photoFile, {
        maxDimension: 1080,
        maxBytes: 480 * 1024,
      });
      const formData = new FormData();
      formData.append('title', cleanTitle);
      formData.append('eventDate', eventDate);
      formData.append('eventTime', eventTime);
      formData.append('eventAt', String(parsedEventAt));
      formData.append('location', cleanLocation);
      formData.append('dressCode', cleanDressCode);
      formData.append('description', cleanDesc);
      formData.append('photo', compressedCover);

      const res = await fetchWithTimeout(
        '/api/events',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.event) {
        setCreateError(data.error || 'Could not create event.');
        return;
      }

      const created = data.event as CampusEvent;
      if (created.eventAt >= Date.now()) {
        setUpcomingEvents((prev) => [...prev, created].sort((a, b) => a.eventAt - b.eventAt));
        setTab('upcoming');
      } else {
        setPastEvents((prev) => [created, ...prev].sort((a, b) => b.eventAt - a.eventAt));
        setTab('past');
      }

      resetCreateForm();
      setCreateOpen(false);
      onShareToast('Event published.');
    } catch {
      setCreateError('Could not connect to create event.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRsvp(eventId: string, status: EventRsvpStatus) {
    try {
      const res = await fetchWithTimeout(`/api/events/${encodeURIComponent(eventId)}/rsvp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;

      const patchEvent = (ev: CampusEvent): CampusEvent =>
        ev.id === eventId
          ? {
              ...ev,
              myRsvp: data.myRsvp ?? null,
              goingCount: typeof data.goingCount === 'number' ? data.goingCount : ev.goingCount,
              interestedCount:
                typeof data.interestedCount === 'number'
                  ? data.interestedCount
                  : ev.interestedCount,
              notGoingCount:
                typeof data.notGoingCount === 'number' ? data.notGoingCount : ev.notGoingCount,
            }
          : ev;

      setUpcomingEvents((prev) => prev.map(patchEvent));
      setPastEvents((prev) => prev.map(patchEvent));
      setSelectedEvent((prev) => (prev ? patchEvent(prev) : null));
    } catch {
      // Ignore transient network errors
    }
  }

  async function handleSendComment(e: FormEvent) {
    e.preventDefault();
    if (!selectedEvent || sendingComment) return;
    const trimmed = commentText.trim();
    if (!trimmed) return;

    setSendingComment(true);
    setCommentError('');
    try {
      const res = await fetchWithTimeout(`/api/events/${encodeURIComponent(selectedEvent.id)}/comments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: trimmed,
          replyToId: replyingToComment?.id ?? null,
          replyToNickname: replyingToComment?.author.nickname ?? null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.comment) {
        setCommentError(data.error || 'Could not post comment.');
        return;
      }

      const added = data.comment as EventComment;
      const nextCount =
        typeof data.commentsCount === 'number' ? data.commentsCount : eventComments.length + 1;
      setEventComments((prev) => [...prev, added]);
      setCommentText('');
      setReplyingToComment(null);

      const patchCount = (ev: CampusEvent): CampusEvent =>
        ev.id === selectedEvent.id ? { ...ev, commentsCount: nextCount } : ev;
      setSelectedEvent((prev) => (prev ? patchCount(prev) : null));
      setUpcomingEvents((prev) => prev.map(patchCount));
      setPastEvents((prev) => prev.map(patchCount));
    } catch {
      setCommentError('Could not connect to post comment.');
    } finally {
      setSendingComment(false);
    }
  }

  function startReplyToEventComment(comment: EventComment) {
    setEditingCommentId(null);
    setReplyingToComment(comment);
    const mention = comment.author.nickname ? `@${comment.author.nickname} ` : '';
    setCommentText((prev) => (mention && !prev.startsWith(mention) ? mention : prev || mention));
    window.setTimeout(() => {
      commentInputRef.current?.focus();
    }, 30);
  }

  async function handleToggleEventCommentLike(comment: EventComment, forceLikeOnly = false) {
    if (!selectedEvent || likingCommentIds[comment.id]) return;
    const prevLiked = Boolean(comment.likedByMe);
    const prevCount = comment.likesCount ?? 0;
    if (forceLikeOnly && prevLiked) return;

    const nextLiked = !prevLiked;
    const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);
    setEventComments((prev) =>
      prev.map((c) =>
        c.id === comment.id ? { ...c, likedByMe: nextLiked, likesCount: nextCount } : c,
      ),
    );
    setLikingCommentIds((prev) => ({ ...prev, [comment.id]: true }));
    try {
      const res = await fetchWithTimeout(
        `/api/events/${encodeURIComponent(selectedEvent.id)}/comments/${encodeURIComponent(comment.id)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.liked === 'boolean' && typeof data.likesCount === 'number') {
        setEventComments((prev) =>
          prev.map((c) =>
            c.id === comment.id
              ? { ...c, likedByMe: data.liked as boolean, likesCount: data.likesCount as number }
              : c,
          ),
        );
      } else {
        setEventComments((prev) =>
          prev.map((c) =>
            c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
          ),
        );
      }
    } catch {
      setEventComments((prev) =>
        prev.map((c) =>
          c.id === comment.id ? { ...c, likedByMe: prevLiked, likesCount: prevCount } : c,
        ),
      );
    } finally {
      setLikingCommentIds((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  }

  function handleEventCommentTouchEnd(comment: EventComment) {
    const now = Date.now();
    if (commentTapRef.current.id === comment.id && now - commentTapRef.current.time < 280) {
      commentTapRef.current = { id: '', time: 0 };
      void handleToggleEventCommentLike(comment, true);
      return;
    }
    commentTapRef.current = { id: comment.id, time: now };
  }

  async function handleSaveEventCommentEdit(commentId: string, nextContent: string) {
    if (!selectedEvent || savingCommentId) return;
    setSavingCommentId(commentId);
    setCommentError('');
    try {
      const res = await fetchWithTimeout(
        `/api/events/${encodeURIComponent(selectedEvent.id)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: nextContent }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommentError(data.error || 'Could not update comment.');
        return;
      }
      const editedAt = typeof data.editedAt === 'number' ? data.editedAt : Date.now();
      setEventComments((prev) =>
        prev.map((c) => (c.id === commentId ? { ...c, content: nextContent, editedAt } : c)),
      );
      setEditingCommentId(null);
    } finally {
      setSavingCommentId(null);
    }
  }

  async function handleDeleteEventComment(commentId: string) {
    if (!selectedEvent || deletingCommentId) return;
    setDeletingCommentId(commentId);
    setCommentError('');
    try {
      const res = await fetchWithTimeout(
        `/api/events/${encodeURIComponent(selectedEvent.id)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCommentError(data.error || 'Could not delete comment.');
        return;
      }
      const nextCount =
        typeof data.commentsCount === 'number'
          ? data.commentsCount
          : Math.max(0, eventComments.length - 1);
      setEventComments((prev) => prev.filter((c) => c.id !== commentId));
      if (editingCommentId === commentId) setEditingCommentId(null);
      if (replyingToComment?.id === commentId) setReplyingToComment(null);
      const patchCount = (ev: CampusEvent): CampusEvent =>
        ev.id === selectedEvent.id ? { ...ev, commentsCount: nextCount } : ev;
      setSelectedEvent((prev) => (prev ? patchCount(prev) : null));
      setUpcomingEvents((prev) => prev.map(patchCount));
      setPastEvents((prev) => prev.map(patchCount));
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function handleDeleteEvent() {
    if (!selectedEvent || deletingEvent) return;
    setDeletingEvent(true);
    try {
      const res = await fetchWithTimeout(`/api/events/${encodeURIComponent(selectedEvent.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Could not delete event.');
        return;
      }
      const deletedId = selectedEvent.id;
      setUpcomingEvents((prev) => prev.filter((ev) => ev.id !== deletedId));
      setPastEvents((prev) => prev.filter((ev) => ev.id !== deletedId));
      setSelectedEvent(null);
      setConfirmDeleteEvent(false);
      onShareToast('Event deleted.');
    } finally {
      setDeletingEvent(false);
    }
  }

  async function handleShareEvent(ev: CampusEvent) {
    const shareText = `${ev.title} — ${formatEventDateLabel(ev.eventDate, ev.eventTime)} at ${ev.location} (Free Event on Real Kenpoly Society)`;
    const shareUrl = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: ev.title, text: shareText, url: shareUrl });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText} · ${shareUrl}`);
      onShareToast('Event details copied to clipboard.');
    } catch {
      onShareToast('Share ready: copy the page address.');
    }
  }

  // Full Event Detail View
  if (selectedEvent) {
    const canDelete = selectedEvent.organizerId === currentUserId;

    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <button
            type="button"
            onClick={() => {
              setSelectedEvent(null);
              setEventComments([]);
            }}
            aria-label="Back to Events"
            className="min-h-[44px] px-2 -ml-2 rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] inline-flex items-center gap-2 text-sm font-semibold cursor-pointer"
          >
            <ArrowLeft size={20} />
            <span>Events</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleShareEvent(selectedEvent)}
              aria-label="Share event"
              className="min-h-[44px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 size={15} />
              <span>Share</span>
            </button>

            {canDelete && !confirmDeleteEvent && (
              <button
                type="button"
                onClick={() => setConfirmDeleteEvent(true)}
                aria-label="Delete event"
                className="min-w-[44px] min-h-[44px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center cursor-pointer"
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
        </div>

        {confirmDeleteEvent && (
          <div className="px-4 py-3 bg-[#FAF8FF] dark:bg-[#1E1633] border-b border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#111111] dark:text-white">
              Delete this event permanently?
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDeleteEvent(false)}
                className="min-h-[38px] px-3 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#4B4458] dark:text-[#D0C7E2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteEvent}
                disabled={deletingEvent}
                className="min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
              >
                {deletingEvent ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        )}

        {/* Full Event Flyer Photo */}
        <button
          type="button"
          onClick={() => setZoomPhoto([selectedEvent.photoUrl])}
          className="block w-full bg-[#FAF8FF] dark:bg-[#110D1B] cursor-pointer"
        >
          <ProgressiveImage
            src={selectedEvent.photoUrl}
            alt={selectedEvent.title}
            eager
            containerClassName="w-full max-h-[420px]"
            className="w-full max-h-[420px] object-cover"
          />
        </button>

        {/* Event Info & Details */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-[#111111] dark:text-white leading-snug">
              {selectedEvent.title}
            </h1>
            <p className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
              Free Event · {formatEventDateLabel(selectedEvent.eventDate, selectedEvent.eventTime)}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 text-xs">
            <div className="flex items-start gap-2.5">
              <MapPin size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-[#111111] dark:text-white">Location</p>
                <p className="text-[#4B4458] dark:text-[#D0C7E2] mt-0.5">{selectedEvent.location}</p>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <Shirt size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-[#111111] dark:text-white">Dress Code</p>
                <p className="text-[#4B4458] dark:text-[#D0C7E2] mt-0.5">
                  {selectedEvent.dressCode || 'Casual / Open dress code'}
                </p>
              </div>
            </div>
          </div>

          {/* Organizer row (tappable to open organizer's profile) */}
          <div className="flex items-center justify-between gap-3 py-2 border-y border-[#F3EEFF] dark:border-[#2C2342]">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                src={selectedEvent.organizer.profilePhoto}
                alt={selectedEvent.organizer.fullName}
                size="md"
                onClick={() => onOpenProfile(selectedEvent.organizer.id)}
              />
              <button
                type="button"
                onClick={() => onOpenProfile(selectedEvent.organizer.id)}
                className="min-w-0 text-left cursor-pointer"
              >
                <p className="text-xs font-medium text-[#5B4B75] dark:text-[#9D92B3]">
                  Organized by
                </p>
                <p className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                  {selectedEvent.organizer.fullName}{' '}
                  <span className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD]">
                    @{selectedEvent.organizer.nickname}
                  </span>
                </p>
              </button>
            </div>
            <p className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums shrink-0">
              {selectedEvent.goingCount} Going · {selectedEvent.interestedCount} Interested
            </p>
          </div>

          {/* Full Description */}
          <p className="text-sm text-[#111111] dark:text-white leading-relaxed whitespace-pre-wrap break-words">
            {selectedEvent.description}
          </p>

          {/* RSVP Buttons */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: 'going', label: 'Going' },
                { key: 'interested', label: 'Interested' },
                { key: 'not_going', label: 'Not Going' },
              ] as const
            ).map((btn) => {
              const active = selectedEvent.myRsvp === btn.key;
              return (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => handleRsvp(selectedEvent.id, btn.key)}
                  className={`min-h-[44px] px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                      : 'bg-[#FAF8FF] dark:bg-[#1B1529] border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                  }`}
                >
                  {active && <Check size={14} />}
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Event Comments (Newest at Bottom) */}
        <div className="border-t border-[#EDE9FE] dark:border-[#2C2342] p-4 sm:p-5 space-y-3 bg-[#FAF8FF] dark:bg-[#130F1D]">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              Comments ({eventComments.length})
            </h2>
          </div>

          {loadingDetail ? (
            <div aria-label="Loading comments" className="space-y-2.5 py-2">
              {[0, 1].map((row) => (
                <div key={row} className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                  <div className="flex-1 rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-3 space-y-2">
                    <div className="h-3 w-32 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-3 w-4/5 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : eventComments.length === 0 ? (
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] py-2">
              No comments yet. Ask a question or share excitement about this event.
            </p>
          ) : (
            <div className="space-y-3">
              {buildThreadedComments(eventComments, (c) => c.replyToId).map(({ comment, depth }) => {
                const isMyComment = comment.userId === currentUserId;
                return (
                  <div
                    key={comment.id}
                    className={`flex items-start gap-2.5 ${
                      depth === 1 ? 'ml-7 pl-2.5 border-l-2 border-[#DDD6FE] dark:border-[#34294D]' : ''
                    }`}
                  >
                    <Avatar
                      src={comment.author.profilePhoto}
                      alt={comment.author.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(comment.author.id)}
                    />
                    <div
                      className="flex-1 min-w-0 bg-white dark:bg-[#161221] rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] px-3 py-2 space-y-1"
                      onDoubleClick={() => void handleToggleEventCommentLike(comment, true)}
                      onTouchEnd={() => handleEventCommentTouchEnd(comment)}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProfile(comment.author.id)}
                        className="text-xs font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer block text-left"
                      >
                        {comment.author.fullName}{' '}
                        <span className="font-medium text-[#7C3AED] dark:text-[#C4B5FD]">
                          @{comment.author.nickname}
                        </span>
                      </button>
                      {editingCommentId === comment.id && isMyComment ? (
                        <CommentInlineEditor
                          initialValue={comment.content}
                          maxLength={1000}
                          saving={savingCommentId === comment.id}
                          onSave={(next) => void handleSaveEventCommentEdit(comment.id, next)}
                          onCancel={() => setEditingCommentId(null)}
                        />
                      ) : (
                        <p className="text-xs text-[#111111] dark:text-white whitespace-pre-wrap break-words select-text">
                          {comment.content}
                        </p>
                      )}
                      <CommentActionRow
                        createdAt={comment.createdAt}
                        editedAt={comment.editedAt}
                        likesCount={comment.likesCount ?? 0}
                        likedByMe={Boolean(comment.likedByMe)}
                        isMine={isMyComment}
                        likeBusy={Boolean(likingCommentIds[comment.id])}
                        deleteBusy={deletingCommentId === comment.id}
                        onToggleLike={() => void handleToggleEventCommentLike(comment)}
                        onReply={() => startReplyToEventComment(comment)}
                        onEdit={() => setEditingCommentId(comment.id)}
                        onDelete={() => void handleDeleteEventComment(comment.id)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {commentError && (
            <p role="alert" className="text-xs font-medium text-[#7C3AED] dark:text-[#C4B5FD]">
              {commentError}
            </p>
          )}

          {replyingToComment && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#1C162B] px-3 py-1.5 text-xs">
              <span className="font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
                Replying to @{replyingToComment.author.nickname}
              </span>
              <button
                type="button"
                onClick={() => setReplyingToComment(null)}
                aria-label="Cancel reply"
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <form onSubmit={handleSendComment} className="flex items-center gap-2 pt-1">
            <input
              ref={commentInputRef}
              type="text"
              maxLength={1000}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={
                replyingToComment
                  ? `Reply to @${replyingToComment.author.nickname}...`
                  : 'Write a comment...'
              }
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] px-3.5 text-base text-[#111111] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
            <button
              type="submit"
              disabled={!commentText.trim() || sendingComment}
              aria-label="Post event comment"
              className="min-w-[44px] min-h-[44px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-45 text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Send size={17} />
            </button>
          </form>
        </div>

        <FullscreenMediaModal
          images={zoomPhoto}
          initialIndex={0}
          onClose={() => setZoomPhoto(null)}
        />
      </section>
    );
  }

  const displayedEvents = tab === 'upcoming' ? upcomingEvents : pastEvents;

  return (
    <div className="space-y-3 px-3 sm:px-0 pt-2 pb-4">
      {/* Header */}
      <section className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Explore"
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
                Events
              </h1>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                Free campus events around Bori
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setCreateOpen(true);
            }}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Plus size={16} />
            <span>Create Event</span>
          </button>
        </div>

        {/* 2 Tabs: Upcoming / Past */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342]">
          <button
            type="button"
            onClick={() => setTab('upcoming')}
            className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              tab === 'upcoming'
                ? 'bg-[#6D28D9] text-white'
                : 'text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
            }`}
          >
            Upcoming ({upcomingEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('past')}
            className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              tab === 'past'
                ? 'bg-[#6D28D9] text-white'
                : 'text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
            }`}
          >
            Past ({pastEvents.length})
          </button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center justify-between gap-3"
        >
          <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
          <button
            type="button"
            onClick={loadEvents}
            className="min-h-[38px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Events Feed */}
      {loading ? (
        <div aria-label="Loading events" className="space-y-3">
          {[0, 1].map((card) => (
            <div
              key={card}
              className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden"
            >
              <div className="w-full h-48 sm:h-56 bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              <div className="p-4 space-y-2.5">
                <div className="h-4 w-3/4 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-3 w-1/2 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-3 w-2/5 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : displayedEvents.length === 0 ? (
        <div className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] px-6 py-12 text-center space-y-3">
          <Calendar size={34} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
          <p className="font-display text-sm font-bold text-[#111111] dark:text-white">
            {tab === 'upcoming'
              ? 'No events yet. Be the first to create one.'
              : 'No past events yet.'}
          </p>
          {tab === 'upcoming' && (
            <button
              type="button"
              onClick={() => {
                resetCreateForm();
                setCreateOpen(true);
              }}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={16} />
              <span>Create Free Event</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {displayedEvents.map((ev) => (
            <article
              key={ev.id}
              onClick={() => openEventDetail(ev.id, ev)}
              className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden hover:border-[#C4B5FD] dark:hover:border-[#4C3978] transition-colors cursor-pointer"
            >
              <ProgressiveImage
                src={ev.photoUrl}
                alt={ev.title}
                containerClassName="w-full h-48 sm:h-56"
                className="w-full h-48 sm:h-56 object-cover"
              />

              <div className="p-4 space-y-3">
                <div className="space-y-1.5">
                  <h2 className="font-display text-base font-bold text-[#111111] dark:text-white leading-snug">
                    {ev.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD]">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={13} />
                      <span>{formatEventDateLabel(ev.eventDate, ev.eventTime)}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Free</span>
                  </div>

                  <p className="text-xs text-[#4B4458] dark:text-[#D0C7E2] inline-flex items-center gap-1.5">
                    <MapPin size={13} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
                    <span>{ev.location}</span>
                  </p>
                </div>

                {/* Organizer photo + name */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342]">
                  <div
                    className="flex items-center gap-2 min-w-0"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenProfile(ev.organizer.id);
                    }}
                  >
                    <Avatar
                      src={ev.organizer.profilePhoto}
                      alt={ev.organizer.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(ev.organizer.id)}
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProfile(ev.organizer.id);
                      }}
                      className="text-xs font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer"
                    >
                      {ev.organizer.fullName}
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums shrink-0">
                    <span>{ev.goingCount} Going</span>
                    <span aria-hidden="true">·</span>
                    <span>{ev.interestedCount} Interested</span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle size={13} />
                      <span>{ev.commentsCount}</span>
                    </span>
                  </div>
                </div>

                {/* RSVP Buttons */}
                <div
                  className="grid grid-cols-3 gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {(
                    [
                      { key: 'going', label: 'Going' },
                      { key: 'interested', label: 'Interested' },
                      { key: 'not_going', label: 'Not Going' },
                    ] as const
                  ).map((btn) => {
                    const active = ev.myRsvp === btn.key;
                    return (
                      <button
                        key={btn.key}
                        type="button"
                        onClick={() => handleRsvp(ev.id, btn.key)}
                        className={`min-h-[44px] px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#6D28D9] border-[#6D28D9] text-white'
                            : 'bg-[#FAF8FF] dark:bg-[#1B1529] border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36]'
                        }`}
                      >
                        {active && <Check size={13} />}
                        <span>{btn.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </article>
          ))}

          {(tab === 'upcoming' ? hasMoreUpcoming : hasMorePast) && (
            <div className="pt-1 flex justify-center">
              <button
                type="button"
                onClick={() => void loadMoreEvents()}
                disabled={loadingMore}
                className="min-h-[44px] px-6 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
              >
                {loadingMore ? 'Loading more...' : 'Load more events'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Create Free Event Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setCreateOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Create Free Event
                </h2>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] flex items-center gap-1">
                  <Sparkles size={13} className="text-[#6D28D9] dark:text-[#C4B5FD]" />
                  <span>Open for every student · No fee · Published right away</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {createError && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {createError}
              </p>
            )}

            <form onSubmit={handleCreateEvent} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                  Event Name
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Kenpoly Freshers Welcome Meet"
                  required
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                  Event Photo / Flyer
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="hidden"
                  onChange={handleSelectPhoto}
                />
                {photoPreviewUrl ? (
                  <div className="relative rounded-xl overflow-hidden border border-[#DDD6FE] dark:border-[#34294D]">
                    <img
                      src={photoPreviewUrl}
                      alt="Event flyer preview"
                      className="w-full h-44 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="absolute bottom-2.5 right-2.5 min-h-[38px] px-3 rounded-lg bg-[#111111]/80 text-white text-xs font-semibold cursor-pointer"
                    >
                      Change Photo
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[96px] rounded-xl border-2 border-dashed border-[#C4B5FD] dark:border-[#3E2F63] bg-[#FAF8FF] dark:bg-[#1B1529] text-[#5B21B6] dark:text-[#C4B5FD] flex flex-col items-center justify-center gap-1.5 text-xs font-semibold hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
                  >
                    <ImagePlus size={22} />
                    <span>Upload event photo or flyer</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                    Time
                  </label>
                  <input
                    type="time"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                  Location in Bori
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Kenpoly Auditorium, Bori"
                  required
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                  Dress Code (optional)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={dressCode}
                  onChange={(e) => setDressCode(e.target.value)}
                  placeholder="e.g. Purple & White / Casual"
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111111] dark:text-white mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Share full details about the event..."
                  required
                  className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
              >
                {creating ? 'Publishing Event...' : 'Publish Free Event'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
