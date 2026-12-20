import { useEffect, useState } from 'react';
import { Clock, Play, Plus } from 'lucide-react';
import type { User, UserStatusGroup, UserStatusItem } from '../types';
import { Avatar } from './Avatar';

interface StatusBarProps {
  currentUser: User;
  myGroup: UserStatusGroup | null;
  groups: UserStatusGroup[];
  loading?: boolean;
  onAddStatus: () => void;
  onOpenGroup: (userId: string) => void;
}

function pickLatestStatusItem(items: UserStatusItem[]): UserStatusItem | null {
  if (items.length === 0) return null;
  let latest = items[0];
  for (let i = 1; i < items.length; i += 1) {
    if (items[i].createdAt >= latest.createdAt) {
      latest = items[i];
    }
  }
  return latest;
}

function StatusPreviewThumbnail({ item, label }: { item: UserStatusItem; label: string }) {
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    setMediaFailed(false);
  }, [item.id, item.mediaUrl]);

  if (item.isTextStatus) {
    if (item.mediaUrl && !mediaFailed) {
      return (
        <img
          src={item.mediaUrl}
          alt={item.caption || `${label} text status`}
          loading="lazy"
          decoding="async"
          onError={() => setMediaFailed(true)}
          className="w-full h-full object-cover rounded-full"
        />
      );
    }
    return (
      <div className="w-full h-full rounded-full bg-gradient-to-br from-[#6D28D9] via-[#7C3AED] to-[#A855F7] flex items-center justify-center p-1.5 text-center overflow-hidden">
        <span className="text-[7px] font-bold leading-tight text-white line-clamp-3 break-words">
          {item.caption || 'Status'}
        </span>
      </div>
    );
  }

  if (item.mediaType === 'video') {
    if (!item.mediaUrl || mediaFailed) {
      return (
        <div className="w-full h-full rounded-full bg-gradient-to-br from-[#3B0764] via-[#6D28D9] to-[#A855F7] flex items-center justify-center">
          <Play size={18} className="text-white fill-white ml-0.5" />
        </div>
      );
    }
    return (
      <div className="relative w-full h-full rounded-full overflow-hidden bg-[#1A1329]">
        <video
          src={item.mediaUrl}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            try {
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                vid.currentTime = Math.min(0.15, vid.duration / 2);
              }
            } catch {
              // Ignore seek error on restricted codecs
            }
          }}
          onError={() => setMediaFailed(true)}
          className="w-full h-full object-cover pointer-events-none"
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none"
        >
          <span className="w-5 h-5 rounded-full bg-black/45 flex items-center justify-center">
            <Play size={10} className="text-white fill-white ml-0.5" />
          </span>
        </span>
      </div>
    );
  }

  if (!item.mediaUrl || mediaFailed) {
    return (
      <div className="w-full h-full rounded-full bg-gradient-to-br from-[#6D28D9] via-[#7C3AED] to-[#A855F7] flex items-center justify-center p-1.5 text-center overflow-hidden">
        <span className="text-[7px] font-bold leading-tight text-white line-clamp-3 break-words">
          {item.caption || 'Status'}
        </span>
      </div>
    );
  }

  return (
    <img
      src={item.mediaUrl}
      alt={item.caption || `${label} status`}
      loading="lazy"
      decoding="async"
      onError={() => setMediaFailed(true)}
      className="w-full h-full object-cover rounded-full"
    />
  );
}

export function StatusBar({
  currentUser,
  myGroup,
  groups,
  loading = false,
  onAddStatus,
  onOpenGroup,
}: StatusBarProps) {
  const [nowTs, setNowTs] = useState(() => Date.now());

  // Automatically remove expired statuses after 24 hours without manual refresh
  useEffect(() => {
    const now = Date.now();
    const upcomingExpiries: number[] = [];
    for (const item of myGroup?.items ?? []) {
      if (item.expiresAt > now) upcomingExpiries.push(item.expiresAt);
    }
    for (const grp of groups) {
      for (const item of grp.items) {
        if (item.expiresAt > now) upcomingExpiries.push(item.expiresAt);
      }
    }
    if (upcomingExpiries.length === 0) return;
    const nextExpiry = Math.min(...upcomingExpiries);
    const delay = nextExpiry - now + 250;
    if (delay > 2_147_483_000) return;
    const timer = window.setTimeout(() => {
      setNowTs(Date.now());
    }, Math.max(250, delay));
    return () => window.clearTimeout(timer);
  }, [myGroup, groups, nowTs]);

  const activeMyItems = (myGroup?.items ?? []).filter((it) => it.expiresAt > nowTs);
  const myLatestItem = pickLatestStatusItem(activeMyItems);
  const hasMyStatus = Boolean(myLatestItem);
  const myHasUnviewed = activeMyItems.some((it) => !it.viewedByMe);

  const visibleGroups = groups
    .map((group) => {
      const activeItems = group.items.filter((it) => it.expiresAt > nowTs);
      const latestItem = pickLatestStatusItem(activeItems);
      if (!latestItem) return null;
      const isUnviewed = activeItems.some((it) => !it.viewedByMe);
      return {
        group,
        latestItem,
        isUnviewed,
      };
    })
    .filter(
      (
        entry,
      ): entry is { group: UserStatusGroup; latestItem: UserStatusItem; isUnviewed: boolean } =>
        entry !== null,
    )
    .sort((a, b) => {
      if (a.isUnviewed !== b.isUnviewed) return a.isUnviewed ? -1 : 1;
      return b.latestItem.createdAt - a.latestItem.createdAt;
    });

  const getRingClass = (active: boolean, isUnviewed: boolean) => {
    if (!active) return 'bg-zinc-200 dark:bg-[#2A2A30] p-[2px]';
    if (isUnviewed) {
      return 'bg-gradient-to-tr from-[#6D28D9] via-[#A855F7] to-[#E9D5FF] p-[3px] shadow-xs';
    }
    return 'bg-zinc-300 dark:bg-zinc-600 p-[2.5px]';
  };

  return (
    <section
      aria-label="Campus Status"
      className="bg-white dark:bg-[#0B0B0F] border-y sm:border sm:rounded-2xl border-zinc-200/85 dark:border-[#24242B] surface-card px-4 py-3 space-y-2.5"
    >
      {/* Compact Header Row with small Add Status button */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-xs font-bold tracking-tight text-zinc-700 dark:text-white">
          Status
        </span>
        <button
          type="button"
          onClick={onAddStatus}
          className="min-h-[32px] px-2.5 rounded-lg bg-[#F3EFFA] hover:bg-[#E7DDF7] dark:bg-[#1F1F23] dark:hover:bg-[#2A2A30] text-[#7C3AED] dark:text-[#A855F7] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus size={13} strokeWidth={2.5} />
          <span>Add Status</span>
        </button>
      </div>

      {/* Horizontal Status Circles */}
      <div className="flex items-start gap-3.5 overflow-x-auto no-scrollbar py-0.5">
        {/* First Circle: My Status (preview thumbnail when active, profile photo only when no status) */}
        <div className="flex flex-col items-center gap-1.5 shrink-0 w-[70px]">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (hasMyStatus) {
                  onOpenGroup(currentUser.id);
                } else {
                  onAddStatus();
                }
              }}
              aria-label={
                hasMyStatus
                  ? `View your status${myHasUnviewed ? ' (unviewed)' : ' (viewed)'}`
                  : 'Add your status'
              }
              className={`w-[66px] h-[66px] rounded-full flex items-center justify-center transition-transform active:scale-95 cursor-pointer ${getRingClass(
                hasMyStatus,
                myHasUnviewed,
              )}`}
            >
              <div className="w-full h-full rounded-full bg-white dark:bg-[#0B0B0F] p-[2px] flex items-center justify-center">
                <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                  {myLatestItem ? (
                    <StatusPreviewThumbnail item={myLatestItem} label="Your" />
                  ) : (
                    <Avatar
                      src={currentUser.profilePhoto}
                      alt={currentUser.fullName}
                      size="lg"
                      className="!w-full !h-full !ring-0"
                    />
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddStatus();
              }}
              aria-label="Add new status"
              title="Add Status"
              className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white border-2 border-white dark:border-[#0B0B0F] flex items-center justify-center shadow-sm transition-transform active:scale-95 cursor-pointer"
            >
              {hasMyStatus ? (
                <Clock size={12} strokeWidth={2.5} />
              ) : (
                <Plus size={13} strokeWidth={2.8} />
              )}
            </button>
          </div>

          <span
            className={`w-full text-center text-[11px] truncate leading-tight ${
              hasMyStatus && myHasUnviewed
                ? 'font-semibold text-zinc-900 dark:text-white'
                : 'font-medium text-zinc-600 dark:text-zinc-300'
            }`}
          >
            My Status
          </span>
        </div>

        {/* Next Circles: Other Users' Statuses (actual latest status preview + Purple gradient unviewed / Grey viewed ring) */}
        {visibleGroups.map(({ group, latestItem, isUnviewed }) => (
          <button
            key={group.user.id}
            type="button"
            onClick={() => onOpenGroup(group.user.id)}
            aria-label={`View ${group.user.fullName}'s status${isUnviewed ? ' (unviewed)' : ' (viewed)'}`}
            className="flex flex-col items-center gap-1.5 shrink-0 w-[70px] cursor-pointer group focus:outline-none"
          >
            <div
              className={`w-[66px] h-[66px] rounded-full flex items-center justify-center transition-transform group-active:scale-95 ${getRingClass(
                true,
                isUnviewed,
              )}`}
            >
              <div className="w-full h-full rounded-full bg-white dark:bg-[#0B0B0F] p-[2px] flex items-center justify-center">
                <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                  <StatusPreviewThumbnail item={latestItem} label={group.user.nickname} />
                </div>
              </div>
            </div>
            <span
              className={`w-full text-center text-[11px] truncate leading-tight ${
                isUnviewed
                  ? 'font-semibold text-zinc-900 dark:text-white'
                  : 'font-normal text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {group.user.nickname}
            </span>
          </button>
        ))}

        {loading && visibleGroups.length === 0 && (
          <div className="flex items-center gap-3.5 shrink-0" aria-label="Loading statuses">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-col items-center gap-1.5 w-[68px] animate-pulse">
                <div className="w-[64px] h-[64px] rounded-full bg-zinc-200 dark:bg-[#241D35]" />
                <div className="h-2.5 w-11 rounded bg-zinc-200 dark:bg-[#241D35]" />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
