import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  Bell,
  Calendar,
  Flame,
  Heart,
  HeartHandshake,
  Megaphone,
  MessageCircle,
  Music,
  PhoneMissed,
  RefreshCw,
  ShoppingBag,
  Tag,
  UserPlus,
  Users,
} from 'lucide-react';
import type { NotificationItem, NotificationType, UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';

interface NotificationsPageProps {
  token: string;
  onBack: () => void;
  onNotificationsCleared: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenPost: (postId: string) => void;
  onOpenChat: (partner: UserSummary) => void;
  onOpenGroupChat: () => void;
  onOpenSchoolUpdates?: () => void;
  onOpenEvent?: (eventId: string) => void;
  onOpenMarketplaceItem?: (itemId: string) => void;
  onOpenRealGist?: () => void;
  onOpenCrushAnonymous?: () => void;
  onOpenArtistMeet?: (artistId?: string | null) => void;
  onOpenAdvertise?: () => void;
  onOpenAdvertRequests?: () => void;
}

function getNotificationIcon(type: NotificationType) {
  switch (type) {
    case 'follow':
      return <UserPlus size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'like':
      return <Heart size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'comment':
      return <MessageCircle size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'mention':
      return <AtSign size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'message':
      return <MessageCircle size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'dept_join':
    case 'group_message':
      return <Users size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'admin_announcement':
      return <Megaphone size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'event_reminder':
    case 'event_comment':
      return <Calendar size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'gist_like':
    case 'gist_comment':
      return <Flame size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'crush_like':
    case 'crush_comment':
    case 'anon_reaction':
      return <HeartHandshake size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'market_order':
      return <ShoppingBag size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'market_offer':
      return <Tag size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'boost_update':
      return <Flame size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'artist_follow':
      return <Music size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'artist_booking':
      return <Calendar size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'collab_request':
      return <Music size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
    case 'missed_call':
      return <PhoneMissed size={15} className="text-red-600 dark:text-red-400" />;
    case 'advert_request':
    case 'advert_update':
      return <Megaphone size={15} className="text-[#6D28D9] dark:text-[#C4B5FD]" />;
  }
}

export function NotificationsPage({
  token,
  onBack,
  onNotificationsCleared,
  onOpenProfile,
  onOpenPost,
  onOpenChat,
  onOpenGroupChat,
  onOpenSchoolUpdates,
  onOpenEvent,
  onOpenMarketplaceItem,
  onOpenRealGist,
  onOpenCrushAnonymous,
  onOpenArtistMeet,
  onOpenAdvertise,
  onOpenAdvertRequests,
}: NotificationsPageProps) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/notifications',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({ notifications: [] }));
      if (!res.ok) {
        setError('Could not load notifications. Tap to retry.');
        return;
      }
      setNotifications(
        Array.isArray(data.notifications) ? (data.notifications as NotificationItem[]) : [],
      );
      onNotificationsCleared();
    } catch {
      setError('Could not load notifications. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [token, onNotificationsCleared]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  function handleNotificationTap(item: NotificationItem) {
    if (
      (item.type === 'like' || item.type === 'comment' || item.type === 'mention') &&
      item.entityId
    ) {
      onOpenPost(item.entityId);
      return;
    }

    if (item.type === 'message' && item.actor) {
      onOpenChat(item.actor);
      return;
    }

    if (item.type === 'missed_call') {
      if (item.entityId && item.entityId.includes('::')) {
        onOpenGroupChat();
        return;
      }
      if (item.actor) {
        onOpenChat(item.actor);
        return;
      }
    }

    if (item.type === 'dept_join' || item.type === 'group_message') {
      onOpenGroupChat();
      return;
    }

    if (item.type === 'admin_announcement' && item.messageText.startsWith('School Updates:') && onOpenSchoolUpdates) {
      onOpenSchoolUpdates();
      return;
    }

    if ((item.type === 'event_reminder' || item.type === 'event_comment') && item.entityId && onOpenEvent) {
      onOpenEvent(item.entityId);
      return;
    }

    if ((item.type === 'gist_like' || item.type === 'gist_comment') && onOpenRealGist) {
      onOpenRealGist();
      return;
    }

    if (
      (item.type === 'crush_like' ||
        item.type === 'crush_comment' ||
        item.type === 'anon_reaction') &&
      onOpenCrushAnonymous
    ) {
      onOpenCrushAnonymous();
      return;
    }

    if (
      item.type === 'boost_update' &&
      item.messageText.startsWith('New Boost Request') &&
      item.actor
    ) {
      onOpenChat(item.actor);
      return;
    }

    if (
      (item.type === 'market_order' ||
        item.type === 'market_offer' ||
        item.type === 'boost_update') &&
      item.entityId &&
      onOpenMarketplaceItem
    ) {
      onOpenMarketplaceItem(item.entityId);
      return;
    }

    if (
      (item.type === 'artist_follow' ||
        item.type === 'artist_booking' ||
        item.type === 'collab_request') &&
      onOpenArtistMeet
    ) {
      onOpenArtistMeet(
        item.type === 'collab_request' ? 'collab-requests' : (item.entityId ?? null),
      );
      return;
    }

    if (item.type === 'advert_request' && onOpenAdvertRequests) {
      onOpenAdvertRequests();
      return;
    }

    if (item.type === 'advert_update' && onOpenAdvertise) {
      onOpenAdvertise();
      return;
    }

    if (item.actor) {
      onOpenProfile(item.actor.id);
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">
          Notifications
        </h1>
      </div>

      {/* Real Notifications List Only */}
      <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
        {loading ? (
          <div aria-label="Loading notifications" className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="px-4 py-3.5 flex items-start gap-3">
                <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-3.5 w-3/4 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  <div className="h-2.5 w-1/3 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="py-12 px-6 text-center space-y-3">
            <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
            <button
              type="button"
              onClick={loadNotifications}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={15} />
              <span>Retry</span>
            </button>
          </div>
        ) : notifications.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <Bell size={32} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
            <p className="text-sm font-semibold text-[#111111] dark:text-white">
              No notifications yet.
            </p>
          </div>
        ) : (
          notifications.map((item) => (
            <div
              key={item.id}
              className={`px-4 py-3.5 flex items-start gap-3 transition-colors ${
                !item.isRead
                  ? 'bg-[#FAF8FF] dark:bg-[#1E1633]'
                  : 'bg-white dark:bg-[#161221]'
              }`}
            >
              {item.actor && item.type !== 'anon_reaction' ? (
                <Avatar
                  src={item.actor.profilePhoto}
                  alt={item.actor.fullName}
                  size="md"
                  onClick={() => onOpenProfile(item.actor!.id)}
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#5B21B6] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                  {getNotificationIcon(item.type)}
                </div>
              )}

              <button
                type="button"
                onClick={() => handleNotificationTap(item)}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm text-[#111111] dark:text-white leading-snug break-words">
                    {item.actor && item.type !== 'anon_reaction' && (
                      <span className="font-bold mr-1.5">{item.actor.fullName}</span>
                    )}
                    <span className="text-[#4B4458] dark:text-[#D0C7E2]">
                      {item.type === 'anon_reaction'
                        ? 'Anonymous person reacted to your post'
                        : item.messageText}
                    </span>
                  </p>
                  <span className="shrink-0 mt-0.5">{getNotificationIcon(item.type)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-[#5B4B75] dark:text-[#9D92B3]">
                  {item.actor && item.type !== 'anon_reaction' && <span>@{item.actor.nickname}</span>}
                  {item.actor && item.type !== 'anon_reaction' && <span aria-hidden="true">·</span>}
                  <time>{formatRelativeTime(item.createdAt)}</time>
                </div>
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
