import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Calendar,
  ChevronRight,
  Flame,
  GraduationCap,
  HeartHandshake,
  MapPin,
  Megaphone,
  Music,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Users,
} from 'lucide-react';
import type { DepartmentGroupSummary, MarketplaceItem, User } from '../types';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  loadCachedGroup,
  saveCachedGroup,
} from '../utils/network';
import { formatDuration, formatRelativeTime } from '../utils/time';
import { ProgressiveImage } from './MediaViewer';

interface ExplorePageProps {
  currentUserId: string;
  currentUser: User;
  token: string;
  onOpenGroupChat: () => void;
  onOpenSchoolUpdates: () => void;
  onOpenEvents: () => void;
  onOpenMarketplace: (itemId?: string | null) => void;
  onOpenRealGist: () => void;
  onOpenCrushAnonymous: () => void;
  onOpenArtistMeet: () => void;
}

interface ExploreSectionItem {
  id: string;
  title: string;
  description: string;
  icon: ReactNode;
  isLive?: boolean;
}

const EXPLORE_LOWER_SECTIONS: ExploreSectionItem[] = [
  {
    id: 'events',
    title: 'Events',
    description:
      'Discover what is happening around Kenpoly. Student gatherings, campus activities and upcoming events.',
    icon: <Calendar size={20} />,
    isLive: true,
  },
  {
    id: 'marketplace',
    title: 'Marketplace',
    description:
      'Buy, sell and discover products and services within Kenpoly student community.',
    icon: <ShoppingBag size={20} />,
    isLive: true,
  },
  {
    id: 'real-gist',
    title: 'Real Gist',
    description:
      'Campus conversations, trending discussions, student experiences and everything happening around Kenpoly.',
    icon: <Flame size={20} />,
    isLive: true,
  },
  {
    id: 'crush-anonymous',
    title: 'Crush + Anonymous',
    description:
      'Campus crushes with photos and 100% anonymous text confessions.',
    icon: <HeartHandshake size={20} />,
    isLive: true,
  },
  {
    id: 'artist-meet',
    title: 'Artist Meet',
    description:
      'Meet Kenpoly artists, musicians, designers and creatives. Discover talent around campus.',
    icon: <Music size={20} />,
    isLive: true,
  },
];

function formatGroupLastMessage(group: DepartmentGroupSummary): string {
  const last = group.lastMessage;
  if (!last) return 'No messages yet. Tap Open to start chatting.';
  const prefix = `${last.sender.fullName}: `;
  if (last.type === 'voice') {
    return `${prefix}Voice note (${formatDuration(last.durationSeconds)})`;
  }
  if (last.type === 'photo') {
    return `${prefix}Photo${last.content ? ` · ${last.content}` : ''}`;
  }
  if (last.type === 'video') {
    return `${prefix}Video${last.content ? ` · ${last.content}` : ''}`;
  }
  return `${prefix}${last.content}`;
}

export function ExplorePage({
  currentUserId,
  currentUser,
  token,
  onOpenGroupChat,
  onOpenSchoolUpdates,
  onOpenEvents,
  onOpenMarketplace,
  onOpenRealGist,
  onOpenCrushAnonymous,
  onOpenArtistMeet,
}: ExplorePageProps) {
  const [group, setGroup] = useState<DepartmentGroupSummary | null>(null);
  const [sponsoredItems, setSponsoredItems] = useState<MarketplaceItem[]>([]);
  const [groupLoading, setGroupLoading] = useState(true);
  const [groupFailed, setGroupFailed] = useState(false);

  const loadGroup = useCallback(async () => {
    const cached = await loadCachedGroup(currentUserId).catch(() => null);
    const cacheMatchesExactGroup =
      cached &&
      cached.department === currentUser.department &&
      cached.level === currentUser.level &&
      cached.isMember === !currentUser.departmentUnlocked;

    if (cacheMatchesExactGroup) {
      setGroup(cached);
      setGroupLoading(false);
    } else {
      setGroup(null);
      setGroupLoading(true);
    }
    setGroupFailed(false);

    try {
      const groupRes = await fetchWithTimeout(
        '/api/department-group',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await groupRes.json().catch(() => ({}));
      if (groupRes.ok && data.group) {
        const nextGroup = data.group as DepartmentGroupSummary;
        setGroup(nextGroup);
        void saveCachedGroup(currentUserId, nextGroup);
        return;
      }
      if (!cacheMatchesExactGroup) {
        setGroupFailed(true);
      }
    } catch {
      if (!cacheMatchesExactGroup) {
        setGroupFailed(true);
      }
    } finally {
      setGroupLoading(false);
    }
  }, [currentUser.department, currentUser.departmentUnlocked, currentUser.level, currentUserId, token]);

  const loadSponsored = useCallback(async () => {
    try {
      const sponsoredRes = await fetchWithTimeout(
        '/api/marketplace?sponsoredOnly=1&limit=10',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const spData = await sponsoredRes.json().catch(() => ({ items: [] }));
      if (sponsoredRes.ok) {
        setSponsoredItems(Array.isArray(spData.items) ? (spData.items as MarketplaceItem[]) : []);
      }
    } catch {
      // Non-blocking sponsored banner
    }
  }, [token]);

  useEffect(() => {
    void loadGroup();
  }, [loadGroup]);

  useEffect(() => {
    void loadSponsored();
  }, [loadSponsored]);

  return (
    <div className="space-y-3 px-3 sm:px-0 pt-2 pb-4">
      {/* Actively Sponsored Marketplace Items at TOP of Explore */}
      {sponsoredItems.length > 0 && (
        <section
          aria-label="Sponsored Markets"
          className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#4C1D95] dark:text-[#C4B5FD]">
              <Sparkles size={14} />
              <span>Sponsored Market</span>
            </span>
            <button
              type="button"
              onClick={() => onOpenMarketplace(null)}
              className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:underline cursor-pointer"
            >
              See Marketplace
            </button>
          </div>
          <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
            {sponsoredItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenMarketplace(item.id)}
                className="w-44 shrink-0 rounded-xl border border-zinc-200 dark:border-[#2C283B] bg-[#FAFAFC] dark:bg-[#1A1724] overflow-hidden text-left cursor-pointer hover:border-[#5B21B6] transition-colors"
              >
                <div className="relative h-24 bg-zinc-900">
                  {item.mediaType === 'photo' && item.mediaUrls[0] ? (
                    <ProgressiveImage
                      src={item.mediaUrls[0]}
                      alt={item.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-white">
                      <ShoppingBag size={22} />
                    </div>
                  )}
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#4C1D95]/90 backdrop-blur-xs text-white text-[10px] font-semibold">
                    Sponsored
                  </span>
                </div>
                <div className="p-2 space-y-0.5">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                    {item.title}
                  </p>
                  <p className="text-xs font-bold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                    ₦{item.priceNgn.toLocaleString('en-NG')}
                  </p>
                  <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate flex items-center gap-1">
                    <MapPin size={10} />
                    <span className="truncate">{item.location}</span>
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 1. Departmental Groups */}
      <section
        aria-label="Departmental Groups"
        className="bg-white dark:bg-[#14121B] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-4 space-y-3"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#4C1D95] text-white flex items-center justify-center shrink-0 shadow-xs">
            <GraduationCap size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
              Departmental Groups
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Your automatic department and level group chat
            </p>
          </div>
        </div>

        {groupLoading && !group ? (
          <div
            aria-label="Loading your group"
            className="rounded-xl border border-zinc-200/90 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1A1724] p-3.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 flex-1">
              <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-40 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-2.5 w-24 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-2.5 w-3/4 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            </div>
            <div className="h-10 w-16 rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
          </div>
        ) : !group ? (
          <div className="rounded-xl border border-zinc-200 dark:border-[#262332] bg-[#F7F7F9] dark:bg-[#1A1724] p-3.5 flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
              {groupFailed ? 'Tap to retry loading your group' : 'No group yet'}
            </p>
            <button
              type="button"
              onClick={() => loadGroup()}
              className="min-h-[40px] px-4 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Retry</span>
            </button>
          </div>
        ) : !group.isMember ? (
          <div className="rounded-xl border border-zinc-200 dark:border-[#262332] bg-[#F7F7F9] dark:bg-[#1A1724] p-3.5 text-xs text-zinc-600 dark:text-zinc-300">
            Complete your Department and Level in Settings &gt; Edit Profile to rejoin your departmental group.
          </div>
        ) : (
          <div
            onClick={onOpenGroupChat}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenGroupChat();
              }
            }}
            className="rounded-xl border border-zinc-200/90 dark:border-[#2E2A3B] bg-[#FAFAFC] dark:bg-[#1A1724] hover:bg-[#F3EFFA]/65 dark:hover:bg-[#231B36] p-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="w-11 h-11 rounded-full bg-[#F3EFFA] dark:bg-[#281F3D] text-[#4C1D95] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                <Users size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-white truncate">
                  {group.name}
                </h3>
                <p className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] tabular-nums mt-0.5">
                  {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-1">
                  {formatGroupLastMessage(group)}
                </p>
                {group.lastMessage && (
                  <p className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-0.5">
                    {formatRelativeTime(group.lastMessage.createdAt)}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenGroupChat();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold shrink-0 shadow-xs cursor-pointer"
            >
              Open
            </button>
          </div>
        )}
      </section>

      {/* 2. School Updates */}
      <button
        type="button"
        onClick={onOpenSchoolUpdates}
        className="w-full text-left bg-white dark:bg-[#14121B] hover:bg-[#FAFAFC] dark:hover:bg-[#191622] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-4 flex items-center gap-3.5 transition-colors cursor-pointer"
      >
        <div className="w-10 h-10 rounded-xl bg-[#4C1D95] text-white flex items-center justify-center shrink-0 shadow-xs">
          <Megaphone size={20} />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
            School Updates
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5">
            Stay informed about what is happening at Kenpoly. Important school announcements and campus updates.
          </p>
        </div>
        <ChevronRight size={18} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
      </button>

      {/* Sections 3 to 7 in EXACT required order */}
      {EXPLORE_LOWER_SECTIONS.map((section) => (
        <button
          key={section.id}
          type="button"
          onClick={() => {
            if (section.id === 'events') {
              onOpenEvents();
              return;
            }
            if (section.id === 'marketplace') {
              onOpenMarketplace(null);
              return;
            }
            if (section.id === 'real-gist') {
              onOpenRealGist();
              return;
            }
            if (section.id === 'crush-anonymous') {
              onOpenCrushAnonymous();
              return;
            }
            if (section.id === 'artist-meet') {
              onOpenArtistMeet();
              return;
            }
          }}
          className="w-full text-left bg-white dark:bg-[#14121B] hover:bg-[#FAFAFC] dark:hover:bg-[#191622] rounded-2xl border border-zinc-200/85 dark:border-[#262332] surface-card p-4 flex items-center gap-3.5 transition-colors cursor-pointer"
        >
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              section.isLive
                ? 'bg-[#4C1D95] text-white shadow-xs'
                : 'bg-zinc-100 dark:bg-[#211C30] text-[#4C1D95] dark:text-[#C4B5FD]'
            }`}
          >
            {section.icon}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
              {section.title}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug mt-0.5">
              {section.description}
            </p>
          </div>
          <ChevronRight size={18} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
        </button>
      ))}
    </div>
  );
}
