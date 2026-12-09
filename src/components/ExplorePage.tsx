import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Calendar,
  ChevronRight,
  Flame,
  GraduationCap,
  HeartHandshake,
  Megaphone,
  Music,
  ShoppingBag,
  Users,
  X,
} from 'lucide-react';
import type { DepartmentGroupSummary } from '../types';
import { formatDuration, formatRelativeTime } from '../utils/time';

interface ExplorePageProps {
  token: string;
  onOpenGroupChat: () => void;
  onOpenSchoolUpdates: () => void;
}

interface ComingSoonSection {
  id: string;
  title: string;
  description: string;
  icon: ReactNode;
}

const COMING_SOON_SECTIONS: ComingSoonSection[] = [
  {
    id: 'events',
    title: 'Events',
    description:
      'Discover what is happening around Kenpoly. Student gatherings, campus activities and upcoming events.',
    icon: <Calendar size={20} />,
  },
  {
    id: 'marketplace',
    title: 'Marketplace',
    description:
      'Buy, sell and discover products and services within Kenpoly student community.',
    icon: <ShoppingBag size={20} />,
  },
  {
    id: 'real-gist',
    title: 'Real Gist',
    description:
      'Campus conversations, trending discussions, student experiences and everything happening around Kenpoly.',
    icon: <Flame size={20} />,
  },
  {
    id: 'crush-anonymous',
    title: 'Crush + Anonymous Zone',
    description:
      'Anonymous confessions, secret admirations, crush stories. Anonymity must be protected.',
    icon: <HeartHandshake size={20} />,
  },
  {
    id: 'artist-meet',
    title: 'Artist Meet',
    description:
      'Meet Kenpoly artists, musicians, designers and creatives. Discover talent around campus.',
    icon: <Music size={20} />,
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
  token,
  onOpenGroupChat,
  onOpenSchoolUpdates,
}: ExplorePageProps) {
  const [group, setGroup] = useState<DepartmentGroupSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [comingSoonModal, setComingSoonModal] = useState<ComingSoonSection | null>(null);

  const loadGroupSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/department-group', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (data.group) {
        setGroup(data.group as DepartmentGroupSummary);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadGroupSummary();
  }, [loadGroupSummary]);

  return (
    <div className="space-y-3 px-3 sm:px-0 pt-2 pb-4">
      {/* 1. Departmental Groups */}
      <section
        aria-label="Departmental Groups"
        className="bg-white dark:bg-[#161221] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 space-y-3"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
            <GraduationCap size={20} />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
              Departmental Groups
            </h2>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              Your automatic department and level group chat
            </p>
          </div>
        </div>

        {loading ? (
          <p className="py-4 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            Loading your group...
          </p>
        ) : !group ? (
          <p className="py-3 text-sm text-[#4B4458] dark:text-[#B8AECB]">
            Group information unavailable.
          </p>
        ) : !group.isMember ? (
          <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 text-xs text-[#4B4458] dark:text-[#B8AECB]">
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
            className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] p-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="w-11 h-11 rounded-full bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                <Users size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white truncate">
                  {group.name}
                </h3>
                <p className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums mt-0.5">
                  {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                </p>
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate mt-1">
                  {formatGroupLastMessage(group)}
                </p>
                {group.lastMessage && (
                  <p className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] mt-0.5">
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
              className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Open
            </button>
          </div>
        )}
      </section>

      {/* 2. School Updates — Opens real WhatsApp Channel page (NO Coming Soon popup) */}
      <button
        type="button"
        onClick={onOpenSchoolUpdates}
        className="w-full text-left bg-white dark:bg-[#161221] hover:bg-[#FAF8FF] dark:hover:bg-[#1B1529] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center gap-3.5 transition-colors cursor-pointer"
      >
        <div className="w-10 h-10 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
          <Megaphone size={20} />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
            School Updates
          </h2>
          <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] leading-snug mt-0.5">
            Stay informed about what is happening at Kenpoly. Important school announcements and campus updates.
          </p>
        </div>
        <ChevronRight size={18} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
      </button>

      {/* Sections 3 to 7 in EXACT required order — Coming Soon on tap */}
      {COMING_SOON_SECTIONS.map((section) => (
        <button
          key={section.id}
          type="button"
          onClick={() => setComingSoonModal(section)}
          className="w-full text-left bg-white dark:bg-[#161221] hover:bg-[#FAF8FF] dark:hover:bg-[#1B1529] rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] p-4 flex items-center gap-3.5 transition-colors cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
            {section.icon}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
              {section.title}
            </h2>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] leading-snug mt-0.5">
              {section.description}
            </p>
          </div>
          <ChevronRight size={18} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
        </button>
      ))}

      {/* Coming Soon Modal */}
      {comingSoonModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setComingSoonModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 text-center space-y-4 shadow-xl"
          >
            <div className="flex justify-end -mt-2 -mr-2">
              <button
                type="button"
                onClick={() => setComingSoonModal(null)}
                aria-label="Close"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#4B4458] dark:text-[#B8AECB] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center -mt-4">
              {comingSoonModal.icon}
            </div>
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                {comingSoonModal.title}
              </h3>
              <p className="text-sm font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
                Coming Soon
              </p>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] leading-relaxed">
                {comingSoonModal.description}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setComingSoonModal(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
