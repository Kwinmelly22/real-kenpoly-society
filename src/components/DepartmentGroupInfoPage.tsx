import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Camera,
  Check,
  Edit3,
  Image as ImageIcon,
  LogOut,
  RefreshCw,
  Search,
  Users,
  Video,
  X,
} from 'lucide-react';
import type {
  DepartmentGroupInfo,
  DepartmentGroupMember,
  DepartmentGroupSharedMedia,
  User,
  UserSummary,
} from '../types';
import { formatRelativeTime } from '../utils/time';
import { compressImageFile, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';
import { FullscreenMediaModal, PostVideoPlayer, ProgressiveImage } from './MediaViewer';

interface DepartmentGroupInfoPageProps {
  currentUser: User;
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onExitedGroup: (updatedUser: User) => void;
  onShareToast: (message: string) => void;
}

interface SearchMessageHit {
  id: string;
  type: string;
  content: string;
  mediaUrl: string | null;
  createdAt: number;
  senderId: string;
  senderName: string;
  senderNickname: string;
  senderPhoto: string | null;
}

export function DepartmentGroupInfoPage({
  currentUser,
  token,
  onBack,
  onOpenProfile,
  onExitedGroup,
  onShareToast,
}: DepartmentGroupInfoPageProps) {
  const [group, setGroup] = useState<DepartmentGroupInfo | null>(null);
  const [members, setMembers] = useState<DepartmentGroupMember[]>([]);
  const [hasMoreMembers, setHasMoreMembers] = useState(false);
  const [totalMembers, setTotalMembers] = useState(0);
  const [loadingMoreMembers, setLoadingMoreMembers] = useState(false);
  const [sharedMedia, setSharedMedia] = useState<DepartmentGroupSharedMedia[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Mute state
  const [muteBusy, setMuteBusy] = useState(false);

  // Search in group
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchMessages, setSearchMessages] = useState<SearchMessageHit[]>([]);
  const [searchMembers, setSearchMembers] = useState<UserSummary[]>([]);

  // Media gallery modal / preview
  const [mediaOpen, setMediaOpen] = useState(false);
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);

  // Description & Photo editing (App Owner only)
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [savingInfo, setSavingInfo] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Exit group confirmation
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [exiting, setExiting] = useState(false);

  const loadInfo = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchWithTimeout(
          '/api/department-group/info?membersLimit=20&membersOffset=0',
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.group) {
          if (!silent) {
            setError(
              typeof data.error === 'string'
                ? data.error
                : 'Could not load Group Info. Tap to retry.',
            );
          }
          return;
        }
        setError('');
        const nextGroup = data.group as DepartmentGroupInfo;
        setGroup(nextGroup);
        setDescDraft(nextGroup.description);
        const initialMembers = Array.isArray(data.members)
          ? (data.members as DepartmentGroupMember[]).filter(
              (m) => m.department === nextGroup.department && m.level === nextGroup.level,
            )
          : [];
        setMembers(initialMembers);
        setHasMoreMembers(Boolean(data.hasMoreMembers));
        setTotalMembers(
          typeof data.totalMembers === 'number' ? data.totalMembers : nextGroup.memberCount,
        );
        setSharedMedia(
          Array.isArray(data.sharedMedia)
            ? (data.sharedMedia as DepartmentGroupSharedMedia[])
            : [],
        );
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error
              ? `${err.message} Tap to retry.`
              : 'Network error. Could not load Group Info. Tap to retry.',
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [token],
  );

  const loadMoreMembers = useCallback(async () => {
    if (loadingMoreMembers || !hasMoreMembers || !group) return;
    setLoadingMoreMembers(true);
    try {
      const res = await fetchWithTimeout(
        `/api/department-group/members?limit=20&offset=${members.length}`,
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const incoming = Array.isArray(data.members)
        ? (data.members as DepartmentGroupMember[]).filter(
            (m) => m.department === group.department && m.level === group.level,
          )
        : [];
      setMembers((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))];
      });
      setHasMoreMembers(Boolean(data.hasMore));
      if (typeof data.total === 'number') {
        setTotalMembers(data.total);
      }
    } catch {
      onShareToast('Could not load more members. Please retry.');
    } finally {
      setLoadingMoreMembers(false);
    }
  }, [group, hasMoreMembers, loadingMoreMembers, members.length, onShareToast, token]);

  useEffect(() => {
    void loadInfo(false);
  }, [loadInfo]);

  // Search in group debounced query
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchMessages([]);
      setSearchMembers([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/department-group/search?q=${encodeURIComponent(trimmed)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          setSearchMessages(
            Array.isArray(data.messages) ? (data.messages as SearchMessageHit[]) : [],
          );
          setSearchMembers(
            Array.isArray(data.members) ? (data.members as UserSummary[]) : [],
          );
        }
      } catch {
        if (!cancelled) {
          setSearchMessages([]);
          setSearchMembers([]);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery, token]);

  async function handleToggleMute() {
    if (!group || muteBusy) return;
    setMuteBusy(true);
    const nextMuted = !group.notificationsMuted;
    try {
      const res = await fetchWithTimeout(
        '/api/department-group/mute',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ muted: nextMuted }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.notificationsMuted === 'boolean') {
        setGroup((prev) =>
          prev ? { ...prev, notificationsMuted: data.notificationsMuted } : null,
        );
        onShareToast(
          data.notificationsMuted
            ? 'Group notifications muted.'
            : 'Group notifications unmuted.',
        );
      }
    } finally {
      setMuteBusy(false);
    }
  }

  async function handleSaveDescription(e: FormEvent) {
    e.preventDefault();
    if (!group || savingInfo) return;
    setSavingInfo(true);
    try {
      const res = await fetchWithTimeout(
        '/api/department-group/info',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ description: descDraft.trim() }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.description === 'string') {
        setGroup((prev) => (prev ? { ...prev, description: data.description } : null));
        setEditingDesc(false);
        onShareToast('Group description updated.');
      } else {
        onShareToast(
          typeof data.error === 'string' ? data.error : 'Could not update description.',
        );
      }
    } catch (err) {
      onShareToast(
        err instanceof Error ? err.message : 'Could not update description.',
      );
    } finally {
      setSavingInfo(false);
    }
  }

  async function handleGroupPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || savingInfo) return;

    if (!isAcceptableImageFile(file)) {
      onShareToast('Please select a valid image file (JPG, PNG, WebP, GIF, or HEIC).');
      return;
    }

    setSavingInfo(true);
    try {
      const compressedIcon = await compressImageFile(file, { maxDimension: 1080, maxBytes: 480 * 1024 });
      const formData = new FormData();
      formData.append('groupPhoto', compressedIcon);
      const res = await fetchWithTimeout(
        '/api/department-group/info',
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setGroup((prev) =>
          prev ? { ...prev, groupPhoto: data.groupPhoto ?? prev.groupPhoto } : null,
        );
        onShareToast('Group photo updated.');
      } else {
        onShareToast(
          typeof data.error === 'string' ? data.error : 'Could not update group photo.',
        );
      }
    } catch (err) {
      onShareToast(
        err instanceof Error ? err.message : 'Could not update group photo.',
      );
    } finally {
      setSavingInfo(false);
    }
  }

  async function handleExitGroup() {
    if (exiting) return;
    setExiting(true);
    try {
      const res = await fetchWithTimeout(
        '/api/profile/exit-department',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.user) {
        setConfirmExitOpen(false);
        onExitedGroup(data.user as User);
      } else {
        onShareToast(
          typeof data.error === 'string' ? data.error : 'Could not exit group.',
        );
      }
    } catch {
      onShareToast('Network error. Could not exit group.');
    } finally {
      setExiting(false);
    }
  }

  if (loading) {
    return (
      <div aria-label="Loading group info" className="space-y-4">
        <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-5 py-6 flex flex-col items-center gap-3">
          <div className="w-24 h-24 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-5 w-48 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
          <div className="h-3.5 w-28 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
        </section>
        <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-3">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3 py-2">
              <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-36 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-2.5 w-24 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            </div>
          ))}
        </section>
      </div>
    );
  }

  if (error || !group) {
    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-8 text-center space-y-4">
        <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">
          {error || 'Group Info unavailable. Tap to retry.'}
        </p>
        <div className="flex items-center justify-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => void loadInfo(false)}
            className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={15} />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#4C1D95] dark:text-[#C4B5FD] text-sm font-semibold cursor-pointer"
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  const canManageGroup = currentUser.isOwner;
  const sharedPhotos = sharedMedia.filter((m) => m.type === 'photo').map((m) => m.mediaUrl);

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-4 py-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to group chat"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">
          Group Info
        </h1>
      </div>

      {/* Group Photo, Name, Member Count, Description */}
      <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] px-5 py-6 text-center space-y-3">
        <div className="relative inline-flex items-center justify-center">
          {group.groupPhoto ? (
            <button
              type="button"
              onClick={() => {
                setViewerImages([group.groupPhoto!]);
                setViewerIndex(0);
              }}
              className="w-24 h-24 rounded-full overflow-hidden border-2 border-[#DDD6FE] dark:border-[#3E2F63] cursor-pointer"
            >
              <ProgressiveImage
                src={group.groupPhoto}
                alt={group.name}
                className="w-full h-full object-cover"
              />
            </button>
          ) : (
            <div className="w-24 h-24 rounded-full bg-[#6D28D9] text-white flex items-center justify-center">
              <Users size={40} />
            </div>
          )}

          {canManageGroup && (
            <>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                onChange={handleGroupPhotoChange}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={savingInfo}
                aria-label="Change group photo"
                className="absolute bottom-0 right-0 w-9 h-9 rounded-full bg-[#5B21B6] hover:bg-[#4C1D95] text-white border-2 border-white dark:border-[#161221] flex items-center justify-center shadow-sm cursor-pointer"
              >
                <Camera size={16} />
              </button>
            </>
          )}
        </div>

        <div>
          <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">
            {group.name}
          </h2>
          <p className="mt-0.5 text-sm font-semibold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
            Group · {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
          </p>
        </div>

        {/* Group Description */}
        <div className="pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342] text-left">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#5B21B6] dark:text-[#C4B5FD]">
              Description
            </span>
            {canManageGroup && !editingDesc && (
              <button
                type="button"
                onClick={() => {
                  setDescDraft(group.description);
                  setEditingDesc(true);
                }}
                className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Edit3 size={13} />
                <span>Edit</span>
              </button>
            )}
          </div>

          {editingDesc ? (
            <form onSubmit={handleSaveDescription} className="space-y-2">
              <textarea
                rows={2}
                maxLength={300}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDesc(false)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingInfo}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Check size={14} />
                  <span>{savingInfo ? 'Saving...' : 'Save'}</span>
                </button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-[#4B4458] dark:text-[#D0C7E2] leading-relaxed">
              {group.description}
            </p>
          )}
        </div>
      </section>

      {/* Group Controls: Mute Notifications, Search in group, Media shared */}
      <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] divide-y divide-[#F3EEFF] dark:divide-[#2C2342] overflow-hidden">
        {/* Mute Notifications */}
        <button
          type="button"
          onClick={handleToggleMute}
          disabled={muteBusy}
          role="switch"
          aria-checked={group.notificationsMuted}
          className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1730] transition-colors text-left cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
              {group.notificationsMuted ? <BellOff size={20} /> : <Bell size={20} />}
            </div>
            <div>
              <p className="text-sm font-semibold text-[#111111] dark:text-white">
                Mute Notifications
              </p>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                {group.notificationsMuted ? 'Muted for this group' : 'Receive group alerts'}
              </p>
            </div>
          </div>
          <span
            className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
              group.notificationsMuted
                ? 'bg-[#6D28D9] justify-end'
                : 'bg-[#DDD6FE] dark:bg-[#34294D] justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-xs block" />
          </span>
        </button>

        {/* Search in Group */}
        <div>
          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              if (searchOpen) setSearchQuery('');
            }}
            className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1730] transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                <Search size={20} />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#111111] dark:text-white">
                  Search in group
                </p>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                  Find messages and members in {group.name}
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
              {searchOpen ? 'Close' : 'Search'}
            </span>
          </button>

          {searchOpen && (
            <div className="px-5 pb-4 pt-1 space-y-3 bg-[#FAF8FF] dark:bg-[#120E1C]">
              <div className="relative">
                <Search
                  size={16}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search messages or member names..."
                  className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-10 pr-10 py-2 text-base text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {searchQuery.trim() && (
                <div className="space-y-3">
                  {searching ? (
                    <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">Searching...</p>
                  ) : searchMembers.length === 0 && searchMessages.length === 0 ? (
                    <p className="text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">
                      No matching messages or members found.
                    </p>
                  ) : (
                    <>
                      {searchMembers.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-[#5B21B6] dark:text-[#C4B5FD]">
                            Members ({searchMembers.length})
                          </p>
                          <div className="space-y-1">
                            {searchMembers.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => onOpenProfile(m.id)}
                                className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] text-left cursor-pointer"
                              >
                                <Avatar src={m.profilePhoto} alt={m.fullName} size="sm" />
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                                    {m.fullName}
                                  </p>
                                  <p className="text-[11px] text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                                    @{m.nickname}
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {searchMessages.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-[#5B21B6] dark:text-[#C4B5FD]">
                            Messages ({searchMessages.length})
                          </p>
                          <div className="space-y-1.5 max-h-60 overflow-y-auto">
                            {searchMessages.map((msg) => (
                              <div
                                key={msg.id}
                                className="p-2.5 rounded-xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onOpenProfile(msg.senderId)}
                                    className="text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] hover:underline truncate text-left cursor-pointer"
                                  >
                                    {msg.senderName}
                                  </button>
                                  <span className="text-[10px] text-[#5B4B75] dark:text-[#9D92B3] shrink-0">
                                    {formatRelativeTime(msg.createdAt)}
                                  </span>
                                </div>
                                <p className="text-xs text-[#111111] dark:text-white break-words">
                                  {msg.content}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Media Shared */}
        <div>
          <button
            type="button"
            onClick={() => setMediaOpen((prev) => !prev)}
            className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1730] transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                <ImageIcon size={20} />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#111111] dark:text-white">
                  Media shared
                </p>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                  {sharedMedia.length} {sharedMedia.length === 1 ? 'item' : 'items'}
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
              {mediaOpen ? 'Hide' : 'View'}
            </span>
          </button>

          {mediaOpen && (
            <div className="px-5 pb-4 pt-2 bg-[#FAF8FF] dark:bg-[#120E1C]">
              {sharedMedia.length === 0 ? (
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                  No photos or videos shared in this group yet.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {sharedMedia.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.type === 'photo') {
                          const idx = Math.max(0, sharedPhotos.indexOf(item.mediaUrl));
                          setViewerImages(sharedPhotos);
                          setViewerIndex(idx);
                        } else {
                          setActiveVideoUrl(item.mediaUrl);
                        }
                      }}
                      className="relative aspect-square rounded-xl overflow-hidden bg-[#EDE9FE] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] cursor-pointer"
                    >
                      {item.type === 'photo' ? (
                        <ProgressiveImage
                          src={item.mediaUrl}
                          alt={item.content || 'Shared media'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#161221] text-white flex flex-col items-center justify-center gap-1 p-2">
                          <Video size={22} className="text-[#C4B5FD]" />
                          <span className="text-[10px] font-semibold">Video</span>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Group Members List */}
      <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#111111] dark:text-white tabular-nums">
            Members ({totalMembers || members.length})
          </h2>
        </div>

        {members.length === 0 ? (
          <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">No active members.</p>
        ) : (
          <>
            <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
              {members.map((member) => (
                <div key={member.id} className="py-3 flex items-center gap-3">
                  <div className="relative shrink-0">
                    <Avatar
                      src={member.profilePhoto}
                      alt={member.fullName}
                      size="md"
                      onClick={() => onOpenProfile(member.id)}
                    />
                    {member.isOnline && (
                      <span
                        title="Online"
                        className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-[#6D28D9] dark:bg-[#A78BFA] border-2 border-white dark:border-[#161221]"
                      />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenProfile(member.id)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <span className="block text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                      {member.fullName}
                    </span>
                    <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                      @{member.nickname}
                    </p>
                    <div className="flex items-center gap-1.5 text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                      <span className="truncate">
                        {member.department} - {member.level}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`shrink-0 font-semibold ${
                          member.isOnline
                            ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                            : 'text-[#6B5F7A] dark:text-[#9D92B3]'
                        }`}
                      >
                        {member.isOnline ? 'Online' : 'Offline'}
                      </span>
                    </div>
                  </button>
                </div>
              ))}
            </div>

            {hasMoreMembers && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  disabled={loadingMoreMembers}
                  onClick={() => void loadMoreMembers()}
                  className="min-h-[42px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
                >
                  {loadingMoreMembers ? 'Loading members...' : 'Load more members'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Exit Group */}
      <section className="bg-white dark:bg-[#161221] border-y sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        <button
          type="button"
          onClick={() => setConfirmExitOpen(true)}
          className="w-full min-h-[54px] px-5 py-3 flex items-center gap-3 text-red-600 dark:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/20 font-semibold text-sm transition-colors cursor-pointer"
        >
          <LogOut size={19} />
          <span>Exit Group</span>
        </button>
      </section>

      {/* Exit Group Confirmation Modal */}
      {confirmExitOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
              Exit {group.name}?
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              You will be removed from this group and disappear from the members list. You can choose a new department and level in Settings &gt; Edit Profile.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExitGroup}
                disabled={exiting}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                {exiting ? 'Exiting...' : 'Exit Group'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Video Player Modal for Shared Media */}
      {activeVideoUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveVideoUrl(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#161221] rounded-2xl overflow-hidden border border-[#2C2342]"
          >
            <div className="flex justify-end p-2">
              <button
                type="button"
                onClick={() => setActiveVideoUrl(null)}
                aria-label="Close video"
                className="min-w-[40px] min-h-[40px] rounded-xl text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>
            <PostVideoPlayer src={activeVideoUrl} />
          </div>
        </div>
      )}

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </div>
  );
}
