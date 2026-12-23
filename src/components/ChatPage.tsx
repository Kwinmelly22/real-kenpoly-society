import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type TouchEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Flame,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type {
  BoostPlanId,
  ChatMessage,
  ChatThread,
  MarketplaceItem,
  StatusReplyPreview,
  User,
  UserStatusGroup,
  UserSummary,
} from '../types';
import { callEngine } from '../utils/callEngine';
import {
  formatPresenceStatusLabel,
  isUserCurrentlyOnline,
  useOnlineUserIds,
} from '../utils/presence';
import {
  formatChatDateSeparator,
  formatClockTime,
  formatDuration,
  formatRelativeTime,
  getLocalDateKey,
  getMsUntilNextLocalMidnight,
} from '../utils/time';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  loadCachedDmMessages,
  loadCachedThreads,
  saveCachedDmMessages,
  saveCachedThreads,
} from '../utils/network';
import { uploadFormDataWithProgress } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import {
  CallMessageBubble,
  ChatComposer,
  MessageActionModal,
  MessageDeleteConfirmModal,
  MessageEditBar,
  MessageReplyBar,
  VoiceNotePlayer,
} from './ChatMedia';
import {
  FullscreenMediaModal,
  PostVideoPlayer,
  ProgressiveImage,
  SwipeablePhotoGallery,
} from './MediaViewer';

interface ChatPendingBoost {
  id: string;
  itemId: string;
  sellerId: string;
  plan: BoostPlanId;
  amountNgn: number;
  status: 'pending';
  createdAt: number;
  itemTitle: string;
  itemPriceNgn: number;
}

interface ChatPageProps {
  currentUser: User;
  token: string;
  initialPartner: UserSummary | null;
  initialChatId?: string | null;
  initialMarketItem?: MarketplaceItem | null;
  statusGroups?: UserStatusGroup[];
  onOpenStatus?: (userId: string) => void;
  onOpenStatusReply?: (statusAuthorId: string, statusId: string) => void;
  canGoBack?: boolean;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenMarketItem?: (itemId: string) => void;
  onUnreadMessagesChanged?: (optimisticUnreadMessages?: number, skipFetch?: boolean) => void;
  onToast?: (msg: string) => void;
}

function sanitizeThreadsForUser(list: ChatThread[], myUserId: string): ChatThread[] {
  return list.map((t) =>
    t.lastMessage?.senderId === myUserId && t.unreadCount !== 0
      ? { ...t, unreadCount: 0 }
      : t,
  );
}

function formatThreadPreview(message: ChatMessage, currentUserId: string): string {
  const prefix = message.senderId === currentUserId ? 'You: ' : '';
  if (message.isDeleted) {
    return `${prefix}This message was deleted`;
  }
  if (message.type === 'voice') {
    return `${prefix}Voice note (${formatDuration(message.durationSeconds)})`;
  }
  if (message.type === 'photo') {
    return `${prefix}Photo${message.content ? ` · ${message.content}` : ''}`;
  }
  if (message.type === 'video') {
    return `${prefix}Video${message.content ? ` · ${message.content}` : ''}`;
  }
  if (message.type === 'call') {
    const isMissed =
      message.callMeta?.status === 'missed' ||
      message.callMeta?.status === 'declined' ||
      message.content.toLowerCase().startsWith('missed') ||
      message.content.toLowerCase().startsWith('declined');
    if (isMissed) {
      const isVideo =
        message.callMeta?.callType === 'video' ||
        message.content.toLowerCase().includes('video');
      return isVideo ? 'Missed Video Call' : 'Missed Audio Call';
    }
    return message.content || 'Call';
  }
  return `${prefix}${message.content}`;
}

interface SwipeableThreadRowProps {
  thread: ChatThread;
  currentUserId: string;
  isPartnerOnline: boolean;
  isPartnerTyping?: boolean;
  statusRing: 'none' | 'unviewed' | 'viewed';
  isSwipedOpen: boolean;
  onSetSwipedOpen: (open: boolean) => void;
  onOpenThread: () => void;
  onOpenProfile: () => void;
  onOpenStatus?: () => void;
  onRequestDelete: () => void;
}

function SwipeableThreadRow({
  thread,
  currentUserId,
  isPartnerOnline,
  isPartnerTyping = false,
  statusRing,
  isSwipedOpen,
  onSetSwipedOpen,
  onOpenThread,
  onOpenProfile,
  onOpenStatus,
  onRequestDelete,
}: SwipeableThreadRowProps) {
  const [dragOffset, setDragOffset] = useState(0);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const activePointerRef = useRef(false);

  const effectiveOffset = startXRef.current !== null ? dragOffset : isSwipedOpen ? -84 : 0;

  function beginDrag(clientX: number, clientY: number) {
    startXRef.current = clientX;
    startYRef.current = clientY;
    movedRef.current = false;
  }

  function moveDrag(clientX: number, clientY: number) {
    if (startXRef.current === null || startYRef.current === null) return;
    const dx = clientX - startXRef.current;
    const dy = clientY - startYRef.current;

    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
      movedRef.current = true;
      const base = isSwipedOpen ? -84 : 0;
      const clamped = Math.max(-130, Math.min(0, base + dx));
      setDragOffset(clamped);
    }
  }

  function endDrag() {
    if (startXRef.current === null) return;
    const finalOffset = dragOffset;
    startXRef.current = null;
    startYRef.current = null;

    if (movedRef.current) {
      if (finalOffset <= -105) {
        setDragOffset(0);
        onSetSwipedOpen(false);
        onRequestDelete();
      } else if (finalOffset <= -48) {
        setDragOffset(-84);
        onSetSwipedOpen(true);
      } else {
        setDragOffset(0);
        onSetSwipedOpen(false);
      }
    } else {
      setDragOffset(0);
    }
  }

  function handleTouchStart(e: TouchEvent) {
    beginDrag(e.touches[0].clientX, e.touches[0].clientY);
  }

  function handleTouchMove(e: TouchEvent) {
    moveDrag(e.touches[0].clientX, e.touches[0].clientY);
  }

  function handleTouchEnd() {
    endDrag();
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    activePointerRef.current = true;
    beginDrag(e.clientX, e.clientY);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!activePointerRef.current || e.pointerType === 'touch') return;
    moveDrag(e.clientX, e.clientY);
  }

  function handlePointerUp(e: PointerEvent) {
    if (!activePointerRef.current || e.pointerType === 'touch') return;
    activePointerRef.current = false;
    endDrag();
  }

  return (
    <div className="relative overflow-hidden select-none">
      {/* Revealed Delete Action Behind Row */}
      <div className="absolute inset-y-0 right-0 w-[84px] bg-red-600 flex items-center justify-center">
        <button
          type="button"
          onClick={onRequestDelete}
          aria-label={`Delete chat with ${thread.user.fullName}`}
          className="w-full h-full flex flex-col items-center justify-center gap-1 text-white text-xs font-semibold cursor-pointer"
        >
          <Trash2 size={17} />
          <span>Delete</span>
        </button>
      </div>

      {/* Foreground Sliding Chat Row */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ transform: `translateX(${effectiveOffset}px)` }}
        className="relative bg-white dark:bg-[#161221] flex items-center gap-3 py-3 px-4 transition-transform duration-150 ease-out"
      >
        <Avatar
          src={thread.user.profilePhoto}
          alt={thread.user.fullName}
          size="md"
          isOnline={isPartnerOnline}
          statusRing={statusRing}
          onClick={() => {
            if (movedRef.current) return;
            if (statusRing !== 'none' && onOpenStatus) onOpenStatus();
            else onOpenProfile();
          }}
        />
        <button
          type="button"
          onClick={() => {
            if (movedRef.current) return;
            if (isSwipedOpen) {
              onSetSwipedOpen(false);
              return;
            }
            onOpenThread();
          }}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-[#111111] dark:text-white truncate">
              {thread.user.fullName}
            </span>
            <span className="text-[11px] text-[#5B4B75] dark:text-[#9D92B3] shrink-0 tabular-nums">
              {formatRelativeTime(thread.lastMessage.createdAt)}
            </span>
          </div>
          <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
            @{thread.user.nickname}
          </p>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-1">
              {isPartnerTyping ? (
                <p className="text-xs font-semibold italic text-[#A855F7] truncate">
                  typing...
                </p>
              ) : (
                <>
                  {thread.lastMessage.type === 'call' ? (
                    thread.lastMessage.callMeta?.status === 'missed' ||
                    thread.lastMessage.callMeta?.status === 'declined' ||
                    thread.lastMessage.content.toLowerCase().startsWith('missed') ||
                    thread.lastMessage.content.toLowerCase().startsWith('declined') ? (
                      <Phone
                        size={12}
                        className="text-red-600 dark:text-red-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Phone
                        size={12}
                        className="text-[#A855F7] shrink-0"
                        aria-hidden="true"
                      />
                    )
                  ) : (
                    thread.lastMessage.senderId === currentUserId &&
                    !thread.lastMessage.isDeleted &&
                    (thread.lastMessage.isRead ? (
                      <CheckCheck
                        size={13}
                        strokeWidth={2.2}
                        className="text-zinc-400 shrink-0"
                        aria-label="Seen"
                      />
                    ) : (
                      <Check
                        size={13}
                        strokeWidth={2.2}
                        className="text-zinc-400 shrink-0"
                        aria-label="Delivered"
                      />
                    ))
                  )}
                  <p
                    className={`text-xs truncate ${
                      thread.lastMessage.type === 'call' &&
                      (thread.lastMessage.callMeta?.status === 'missed' ||
                        thread.lastMessage.callMeta?.status === 'declined' ||
                        thread.lastMessage.content.toLowerCase().startsWith('missed'))
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : 'text-[#4B4458] dark:text-[#B8AECB]'
                    }`}
                  >
                    {formatThreadPreview(thread.lastMessage, currentUserId)}
                  </p>
                </>
              )}
            </div>
            {thread.unreadCount > 0 && (
              <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#6D28D9] text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                {thread.unreadCount > 99 ? '99+' : thread.unreadCount}
              </span>
            )}
          </div>
        </button>
      </div>
    </div>
  );
}

const DM_TIMEOUT_MS = DEFAULT_FETCH_TIMEOUT_MS;

function extractPartnerFromChatId(chatId: string | null | undefined, currentUserId: string): string | null {
  if (!chatId) return null;
  const parts = chatId.split('__').filter(Boolean);
  if (parts.length !== 2) return null;
  if (parts[0] === currentUserId && parts[1] !== currentUserId) return parts[1];
  if (parts[1] === currentUserId && parts[0] !== currentUserId) return parts[0];
  return null;
}

function StatusReplyPreviewCard({
  statusReply,
  mine,
  isActiveInGroups,
  onOpenStatusReply,
  onOpenStatus,
  onExpiredTap,
}: {
  statusReply: StatusReplyPreview;
  mine: boolean;
  isActiveInGroups: boolean;
  onOpenStatusReply?: (statusAuthorId: string, statusId: string) => void;
  onOpenStatus?: (userId: string) => void;
  onExpiredTap: () => void;
}) {
  const thumbSrc = statusReply.thumbnailDataUrl || statusReply.mediaUrl || '';
  const usingInlineSnapshot = Boolean(statusReply.thumbnailDataUrl);
  const [thumbFailed, setThumbFailed] = useState(false);

  useEffect(() => {
    setThumbFailed(false);
  }, [thumbSrc]);

  const now = Date.now();
  const isExpired =
    statusReply.isExpired === true
      ? true
      : typeof statusReply.statusExpiresAt === 'number' && statusReply.statusExpiresAt <= now
        ? true
        : now - statusReply.statusCreatedAt > 24 * 60 * 60 * 1000 && !isActiveInGroups;

  const canShowMedia = Boolean(thumbSrc) && !thumbFailed;

  return (
    <button
      type="button"
      aria-disabled={isExpired}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (isExpired) {
          onExpiredTap();
          return;
        }
        if (onOpenStatusReply) {
          onOpenStatusReply(statusReply.statusAuthorId, statusReply.statusId);
        } else {
          onOpenStatus?.(statusReply.statusAuthorId);
        }
      }}
      className={`flex items-center gap-2 rounded-[8px] p-[6px] mb-[6px] w-full text-left transition-colors ${
        isExpired
          ? 'bg-[#2A2A30]/70 opacity-60 grayscale cursor-default'
          : 'bg-[#2A2A30] hover:bg-[#34343C] active:scale-[0.99] cursor-pointer'
      }`}
    >
      {canShowMedia ? (
        usingInlineSnapshot || statusReply.mediaType !== 'video' ? (
          <img
            src={thumbSrc}
            alt="Status preview"
            onError={() => setThumbFailed(true)}
            className="w-[40px] h-[40px] rounded-[8px] object-cover shrink-0 bg-zinc-700"
          />
        ) : (
          <video
            src={thumbSrc}
            muted
            playsInline
            preload="metadata"
            onError={() => setThumbFailed(true)}
            className="w-[40px] h-[40px] rounded-[8px] object-cover shrink-0 bg-zinc-700"
          />
        )
      ) : (
        <div className="w-[40px] h-[40px] rounded-[8px] bg-zinc-600/80 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
          Status
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p
          className={`text-[11px] font-bold truncate ${
            isExpired ? 'text-zinc-300' : 'text-[#A855F7]'
          }`}
        >
          {mine
            ? `Replied to ${statusReply.statusAuthorName}'s status`
            : 'Replied to your status'}
        </p>
        <p className="text-[11px] text-zinc-300 truncate tabular-nums">
          {statusReply.caption || 'Status'} ·{' '}
          {isExpired ? 'Expired' : formatClockTime(statusReply.statusCreatedAt)}
        </p>
      </div>
    </button>
  );
}

export function ChatPage({
  currentUser,
  token,
  initialPartner,
  initialChatId = null,
  initialMarketItem = null,
  statusGroups = [],
  onOpenStatus,
  onOpenStatusReply,
  canGoBack = true,
  onBack,
  onOpenProfile,
  onOpenMarketItem,
  onUnreadMessagesChanged,
  onToast,
}: ChatPageProps) {
  const statusGroupMap = useMemo(() => {
    const map = new Map<string, UserStatusGroup>();
    const now = Date.now();
    for (const g of statusGroups) {
      if (!g?.user?.id) continue;
      const activeItems = g.items.filter((item) => item.expiresAt > now);
      if (activeItems.length === 0) continue;
      const hasActiveUnviewed = activeItems.some((item) => !item.viewedByMe);
      map.set(g.user.id, { ...g, items: activeItems, hasUnviewed: hasActiveUnviewed });
    }
    return map;
  }, [statusGroups]);

  const initialPartnerId =
    initialPartner?.id || extractPartnerFromChatId(initialChatId, currentUser.id) || null;
  const [inDirectChat, setInDirectChat] = useState<boolean>(
    Boolean(initialPartner !== null || initialChatId !== null),
  );
  const [activePartnerId, setActivePartnerId] = useState<string | null>(initialPartnerId);
  const [selectedPartner, setSelectedPartner] = useState<UserSummary | null>(initialPartner);
  const [pinnedMarketItem, setPinnedMarketItem] = useState<MarketplaceItem | null>(
    initialMarketItem,
  );
  const [orderActionBusy, setOrderActionBusy] = useState<string | null>(null);
  const [pendingBoosts, setPendingBoosts] = useState<ChatPendingBoost[]>([]);
  const [boostActionBusy, setBoostActionBusy] = useState<string | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [hasMoreThreads, setHasMoreThreads] = useState(false);
  const [loadingMoreThreads, setLoadingMoreThreads] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<number | null>(null);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [slowNotice, setSlowNotice] = useState(false);
  const [error, setError] = useState('');
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Search users to chat with (Full Name or Nickname)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  // Swipe-left delete & message long-press actions state
  const [swipedThreadId, setSwipedThreadId] = useState<string | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserSummary | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);
  const [actionMessage, setActionMessage] = useState<ChatMessage | null>(null);
  const [replyingToMsg, setReplyingToMsg] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editMsgBusy, setEditMsgBusy] = useState(false);
  const [confirmDeleteMsg, setConfirmDeleteMsg] = useState<ChatMessage | null>(null);
  const [deleteMsgBusy, setDeleteMsgBusy] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [markAllReadNotice, setMarkAllReadNotice] = useState('');
  const [partnerPresenceMap, setPartnerPresenceMap] = useState<
    Record<string, { lastSeenAt: number; isOnline: boolean }>
  >({});

  const onlineUserIds = useOnlineUserIds();
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollActionRef = useRef<'bottom' | 'preserve' | 'none'>('none');
  const prevScrollHeightRef = useRef<number>(0);
  const prevScrollTopRef = useRef<number>(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const dmChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const partnerTypingInboxRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimersRef = useRef<Record<string, number>>({});
  const [typingByUserId, setTypingByUserId] = useState<Record<string, number>>({});
  const [todayKey, setTodayKey] = useState<string>(() => getLocalDateKey(Date.now()));

  // Automatically roll over "Today" / "Yesterday" pills at local midnight with no refresh
  useEffect(() => {
    let timerId = 0;
    const scheduleNextMidnight = () => {
      const waitMs = getMsUntilNextLocalMidnight(Date.now());
      timerId = window.setTimeout(() => {
        setTodayKey(getLocalDateKey(Date.now()));
        scheduleNextMidnight();
      }, waitMs);
    };
    scheduleNextMidnight();
    return () => {
      if (timerId) window.clearTimeout(timerId);
    };
  }, []);

  const markPartnerTyping = useCallback((userId: string, isTyping: boolean) => {
    if (!userId || userId === currentUser.id) return;
    const existingTimer = typingTimersRef.current[userId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete typingTimersRef.current[userId];
    }
    if (!isTyping) {
      setTypingByUserId((prev) => {
        if (!(userId in prev)) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      return;
    }
    const expiresAt = Date.now() + 3500;
    setTypingByUserId((prev) => ({ ...prev, [userId]: expiresAt }));
    typingTimersRef.current[userId] = window.setTimeout(() => {
      delete typingTimersRef.current[userId];
      setTypingByUserId((prev) => {
        if (!(userId in prev)) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    }, 3500);
  }, [currentUser.id]);

  // Real-time typing inbox so the Chat List shows "typing..." instantly even outside the open DM
  useEffect(() => {
    if (!currentUser.id) return;
    const inboxChannel = supabase
      .channel(`dm-typing-inbox-${currentUser.id}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'dm:typing' }, ({ payload }) => {
        const p = payload as { userId?: string; typing?: boolean } | null;
        if (!p?.userId) return;
        markPartnerTyping(p.userId, Boolean(p.typing));
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(inboxChannel);
      Object.values(typingTimersRef.current).forEach((t) => window.clearTimeout(t));
      typingTimersRef.current = {};
    };
  }, [currentUser.id, markPartnerTyping]);

  // Keep a subscribed reference to the open partner's typing inbox for instant chat-list delivery
  useEffect(() => {
    if (!inDirectChat || !activePartnerId || activePartnerId === currentUser.id) {
      partnerTypingInboxRef.current = null;
      return;
    }
    const outbox = supabase.channel(`dm-typing-inbox-${activePartnerId}`, {
      config: { broadcast: { self: false } },
    });
    outbox.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        partnerTypingInboxRef.current = outbox;
      }
    });
    return () => {
      if (partnerTypingInboxRef.current === outbox) {
        partnerTypingInboxRef.current = null;
      }
      void supabase.removeChannel(outbox);
    };
  }, [inDirectChat, activePartnerId, currentUser.id]);

  const sendTypingBroadcast = useCallback(
    (isTyping: boolean) => {
      if (!activePartnerId || activePartnerId === currentUser.id) return;
      const payload = { userId: currentUser.id, typing: isTyping, sentAt: Date.now() };
      if (dmChannelRef.current) {
        void dmChannelRef.current
          .send({ type: 'broadcast', event: 'dm:typing', payload })
          .catch(() => {});
      }
      if (partnerTypingInboxRef.current) {
        void partnerTypingInboxRef.current
          .send({ type: 'broadcast', event: 'dm:typing', payload })
          .catch(() => {});
      }
    },
    [activePartnerId, currentUser.id],
  );

  // Stable refs so callbacks/props never trigger re-fetch loops
  const onUnreadRef = useRef(onUnreadMessagesChanged);
  onUnreadRef.current = onUnreadMessagesChanged;
  const initialMarketItemRef = useRef(initialMarketItem);
  initialMarketItemRef.current = initialMarketItem;
  const isFetchingRoomRef = useRef<string | null>(null);
  const isFetchingThreadsRef = useRef(false);
  const mountedRef = useRef(true);
  const messagesCountRef = useRef(0);
  messagesCountRef.current = messages.length;
  const hasMoreMessagesRef = useRef(false);
  hasMoreMessagesRef.current = hasMoreMessages;
  const oldestCursorRef = useRef<number | null>(null);
  oldestCursorRef.current = oldestCursor;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sync only when external initialPartner id or initialChatId actually changes
  const propPartnerId =
    initialPartner?.id || extractPartnerFromChatId(initialChatId, currentUser.id) || null;
  const hasExternalDmTrigger = Boolean(initialPartner !== null || initialChatId !== null);

  useEffect(() => {
    setInDirectChat(hasExternalDmTrigger);
    setActivePartnerId(propPartnerId);
    if (initialPartner) {
      setSelectedPartner(initialPartner);
    } else if (!hasExternalDmTrigger) {
      setSelectedPartner(null);
    }
    setPinnedMarketItem(initialMarketItemRef.current);
  }, [hasExternalDmTrigger, propPartnerId, initialPartner?.id]);

  // Deterministic, stable DM chat ID derived ONCE from sorted participant IDs
  const chatRoomId = useMemo(() => {
    if (!inDirectChat || !activePartnerId || !currentUser.id || activePartnerId === currentUser.id) {
      return null;
    }
    const pair = [currentUser.id, activePartnerId].sort();
    return `${pair[0]}__${pair[1]}`;
  }, [inDirectChat, activePartnerId, currentUser.id]);

  useEffect(() => {
    if (!markAllReadNotice) return;
    const t = window.setTimeout(() => setMarkAllReadNotice(''), 2500);
    return () => window.clearTimeout(t);
  }, [markAllReadNotice]);

  const loadThreads = useCallback(
    async (offset = 0) => {
      if (offset === 0 && isFetchingThreadsRef.current) return;
      if (offset === 0) isFetchingThreadsRef.current = true;
      let hasCached = threads.length > 0;
      if (offset === 0) {
        const cached = await loadCachedThreads<ChatThread>(currentUser.id).catch(() => null);
        if (cached?.threads) {
          hasCached = true;
          // Auto-fix on open: if lastMessage.senderId == my_id, force unread = 0
          const sanitizedCached = sanitizeThreadsForUser(cached.threads, currentUser.id);
          setThreads(sanitizedCached);
          setHasMoreThreads(Boolean(cached.hasMore));
          setLoadingThreads(false);
          void saveCachedThreads(currentUser.id, sanitizedCached, Boolean(cached.hasMore));
          if (cached.isStale) {
            setSlowNotice(true);
          }
        } else {
          setLoadingThreads(true);
        }
      } else {
        setLoadingMoreThreads(true);
      }
      setError('');

      let slowTimer = 0;
      if (offset === 0 && hasCached) {
        slowTimer = window.setTimeout(() => {
          setSlowNotice(true);
        }, 4000);
      }

      try {
        const res = await fetchWithTimeout(
          `/api/messages?limit=20&offset=${offset}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DM_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({ threads: [] }));
        if (!res.ok) {
          if (hasCached && offset === 0) {
            setSlowNotice(true);
          } else {
            setError(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'No internet. Tap to retry when online.'
                : typeof data.error === 'string'
                  ? data.error
                  : 'Could not load messages.',
            );
          }
          return;
        }
        const incomingRaw = Array.isArray(data.threads) ? (data.threads as ChatThread[]) : [];
        // Auto-fix on open: if lastMessage.senderId == my_id, force unread = 0
        const incoming = sanitizeThreadsForUser(incomingRaw, currentUser.id);
        const more = Boolean(data.hasMore);
        setSlowNotice(false);
        if (offset === 0) {
          setThreads(incoming);
          setHasMoreThreads(more);
          void saveCachedThreads(currentUser.id, incoming, more);
          onUnreadRef.current?.();
        } else {
          setThreads((prev) => {
            const seen = new Set(prev.map((t) => t.user.id));
            return [...prev, ...incoming.filter((t) => !seen.has(t.user.id))];
          });
          setHasMoreThreads(more);
        }
      } catch {
        if (hasCached && offset === 0) {
          setSlowNotice(true);
        } else {
          setError(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'No internet. Check your connection and tap to retry.'
              : 'Could not load messages. Tap to retry.',
          );
        }
      } finally {
        window.clearTimeout(slowTimer);
        if (offset === 0) {
          isFetchingThreadsRef.current = false;
          setLoadingThreads(false);
        } else {
          setLoadingMoreThreads(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentUser.id, token],
  );

  const clearPartnerUnread = useCallback(
    (partnerId: string) => {
      setThreads((prev) => {
        if (!prev.some((t) => t.user.id === partnerId && t.unreadCount > 0)) return prev;
        const next = prev.map((t) =>
          t.user.id === partnerId ? { ...t, unreadCount: 0 } : t,
        );
        void saveCachedThreads(currentUser.id, next, hasMoreThreads);
        return next;
      });
    },
    [currentUser.id, hasMoreThreads],
  );

  const loadConversation = useCallback(
    async (partnerId: string, roomId: string, forceRefresh = false) => {
      if (!partnerId || !roomId) return;
      if (isFetchingRoomRef.current === roomId) return;
      isFetchingRoomRef.current = roomId;

      clearPartnerUnread(partnerId);
      let hasCached = messagesCountRef.current > 0;
      if (!forceRefresh) {
        const cached = await loadCachedDmMessages<ChatMessage>(currentUser.id, roomId).catch(
          () => null,
        );
        if (cached && cached.messages.length > 0 && mountedRef.current) {
          hasCached = true;
          scrollActionRef.current = 'bottom';
          setMessages(cached.messages);
          setHasMoreMessages(Boolean(cached.hasMore));
          setOldestCursor(cached.oldestCursor ?? null);
          setLoadingMessages(false);
          if (cached.isStale) {
            setSlowNotice(true);
          }
        } else if (mountedRef.current) {
          setMessages([]);
          setHasMoreMessages(false);
          setOldestCursor(null);
          setLoadingMessages(true);
        }
      } else if (mountedRef.current && messagesCountRef.current === 0) {
        setLoadingMessages(true);
      }
      if (mountedRef.current) setError('');

      let slowTimer = 0;
      if (hasCached) {
        slowTimer = window.setTimeout(() => {
          if (mountedRef.current) setSlowNotice(true);
        }, 4000);
      }

      try {
        const params = new URLSearchParams({ limit: '30' });
        const marketItem = initialMarketItemRef.current;
        if (marketItem?.id) {
          params.set('marketItemId', marketItem.id);
        }
        const res = await fetchWithTimeout(
          `/api/messages/${encodeURIComponent(partnerId)}?${params.toString()}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DM_TIMEOUT_MS,
        );
        if (!mountedRef.current) return;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (hasCached) {
            setSlowNotice(true);
          } else {
            setError(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'No internet. Tap to retry when online.'
                : typeof data.error === 'string'
                  ? data.error
                  : 'Could not load chat. Tap to retry.',
            );
          }
          return;
        }
        setSlowNotice(false);
        if (data.otherUser) {
          const incomingHeader = data.otherUser as UserSummary;
          setSelectedPartner((prev) => {
            if (
              prev &&
              prev.id === incomingHeader.id &&
              prev.fullName === incomingHeader.fullName &&
              prev.nickname === incomingHeader.nickname &&
              prev.profilePhoto === incomingHeader.profilePhoto &&
              prev.lastSeenAt === incomingHeader.lastSeenAt &&
              prev.isOnline === incomingHeader.isOnline
            ) {
              return prev;
            }
            return incomingHeader;
          });
          setPartnerPresenceMap((prev) => ({
            ...prev,
            [incomingHeader.id]: {
              lastSeenAt: Number(incomingHeader.lastSeenAt || 0),
              isOnline: Boolean(incomingHeader.isOnline),
            },
          }));
        }
        if (data.activeMarketItem) {
          setPinnedMarketItem(data.activeMarketItem as MarketplaceItem);
        } else if (!initialMarketItemRef.current) {
          setPinnedMarketItem(null);
        }
        setPendingBoosts(
          Array.isArray(data.pendingBoosts) ? (data.pendingBoosts as ChatPendingBoost[]) : [],
        );
        const more = Boolean(data.hasMore);
        const cursor = typeof data.oldestCursor === 'number' ? data.oldestCursor : null;
        setHasMoreMessages(more);
        setOldestCursor(cursor);

        const serverMsgs = Array.isArray(data.messages)
          ? (data.messages as ChatMessage[]).map((m) => ({
              ...m,
              deliveryStatus: 'delivered' as const,
            }))
          : [];

        scrollActionRef.current = 'bottom';
        setMessages((prev) => {
          const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
          return [...serverMsgs, ...pendingLocal];
        });
        clearPartnerUnread(partnerId);
        void saveCachedDmMessages(currentUser.id, roomId, serverMsgs, more, cursor);
        onUnreadRef.current?.();
        if (dmChannelRef.current) {
          void dmChannelRef.current
            .send({
              type: 'broadcast',
              event: 'dm:read',
              payload: { readerId: currentUser.id, readAt: Date.now() },
            })
            .catch(() => {});
        }
      } catch {
        if (mountedRef.current) {
          if (hasCached) {
            setSlowNotice(true);
          } else {
            setError(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'No internet. Check your connection and tap to retry.'
                : 'Could not load chat. Tap to retry.',
            );
          }
        }
      } finally {
        window.clearTimeout(slowTimer);
        if (isFetchingRoomRef.current === roomId) {
          isFetchingRoomRef.current = null;
        }
        if (mountedRef.current) {
          setLoadingMessages(false);
        }
      }
    },
    [clearPartnerUnread, currentUser.id, token],
  );

  const loadOlderMessages = useCallback(async () => {
    if (!activePartnerId || loadingOlderMessages || !hasMoreMessages || !oldestCursor) return;
    const container = messagesContainerRef.current;
    if (container) {
      prevScrollHeightRef.current = container.scrollHeight;
      prevScrollTopRef.current = container.scrollTop;
    }
    setLoadingOlderMessages(true);
    try {
      const params = new URLSearchParams({
        limit: '30',
        before: String(oldestCursor),
      });
      const res = await fetchWithTimeout(
        `/api/messages/${encodeURIComponent(activePartnerId)}?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DM_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const olderMsgs = Array.isArray(data.messages)
        ? (data.messages as ChatMessage[]).map((m) => ({
            ...m,
            deliveryStatus: 'delivered' as const,
          }))
        : [];
      setHasMoreMessages(Boolean(data.hasMore));
      setOldestCursor(typeof data.oldestCursor === 'number' ? data.oldestCursor : null);
      if (olderMsgs.length > 0) {
        scrollActionRef.current = 'preserve';
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...olderMsgs.filter((m) => !seen.has(m.id)), ...prev];
        });
      }
    } catch {
      // Allow retrying by scrolling again or tapping Load older messages
    } finally {
      setLoadingOlderMessages(false);
    }
  }, [activePartnerId, hasMoreMessages, loadingOlderMessages, oldestCursor, token]);

  // Fetch conversation ONCE when entering a stable DM room, OR threads once when viewing inbox
  useEffect(() => {
    setSlowNotice(false);
    if (!inDirectChat) {
      void loadThreads(0);
      return;
    }
    if (!chatRoomId || !activePartnerId) {
      // Missing/invalid DM ID: do not loop or fetch repeatedly
      setLoadingMessages(false);
      setMessages([]);
      setError('Chat not found. Tap to retry.');
      return;
    }
    void loadConversation(activePartnerId, chatRoomId, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inDirectChat, chatRoomId, activePartnerId, currentUser.id, token]);

  // Automatically recover when internet reconnects
  useEffect(() => {
    const handleOnline = () => {
      if (!inDirectChat) {
        void loadThreads(0);
      } else if (activePartnerId && chatRoomId) {
        void loadConversation(activePartnerId, chatRoomId, true);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [inDirectChat, activePartnerId, chatRoomId, loadThreads, loadConversation]);

  // Periodically refresh partner lastSeenAt in active DM header & thread list
  useEffect(() => {
    const targetIds = inDirectChat && activePartnerId
      ? [activePartnerId]
      : threads.slice(0, 30).map((t) => t.user.id);
    if (targetIds.length === 0) return;

    let cancelled = false;
    const refreshPresence = async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/presence/users?ids=${encodeURIComponent(targetIds.join(','))}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DM_TIMEOUT_MS,
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => ({}));
        if (data.users && typeof data.users === 'object' && !cancelled) {
          setPartnerPresenceMap((prev) => ({ ...prev, ...data.users }));
        }
      } catch {
        // Ignore transient presence poll error
      }
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshPresence();
      }
    }, 25000);
    if (inDirectChat && activePartnerId) {
      void refreshPresence();
    }
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [inDirectChat, activePartnerId, threads.length, token]);

  // Single scoped Supabase Realtime subscription for the active DM room (appends ONLY new messages + real-time read receipts)
  useEffect(() => {
    if (!inDirectChat || !chatRoomId || !activePartnerId) return;
    let active = true;

    const channel = supabase
      .channel(`dm-${chatRoomId}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'dm:typing' }, ({ payload }) => {
        if (!active) return;
        const p = payload as { userId?: string; typing?: boolean } | null;
        if (p?.userId === activePartnerId) {
          markPartnerTyping(p.userId, Boolean(p.typing));
        }
      })
      .on('broadcast', { event: 'dm:read' }, ({ payload }) => {
        if (!active) return;
        const p = payload as { readerId?: string };
        if (p?.readerId === activePartnerId) {
          setMessages((prev) => {
            let changed = false;
            const next = prev.map((m) => {
              if (m.senderId === currentUser.id && !m.isRead) {
                changed = true;
                return { ...m, isRead: true };
              }
              return m;
            });
            if (changed) {
              void saveCachedDmMessages(
                currentUser.id,
                chatRoomId,
                next,
                hasMoreMessagesRef.current,
                oldestCursorRef.current,
              );
            }
            return changed ? next : prev;
          });
          setThreads((prev) => {
            const next = prev.map((t) =>
              t.user.id === activePartnerId && t.lastMessage.senderId === currentUser.id && !t.lastMessage.isRead
                ? { ...t, lastMessage: { ...t.lastMessage, isRead: true } }
                : t,
            );
            return next;
          });
        }
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        (payload) => {
          if (!active) return;
          const row = (
            payload.eventType === 'DELETE' ? payload.old : payload.new
          ) as Record<string, unknown> | null;
          if (!row) return;

          const rowId = typeof row.id === 'string' ? row.id : '';
          const senderId = typeof row.sender_id === 'string' ? row.sender_id : '';
          const receiverId = typeof row.receiver_id === 'string' ? row.receiver_id : '';

          if (payload.eventType === 'DELETE') {
            if (!rowId) return;
            setMessages((prev) => prev.filter((m) => m.id !== rowId));
            return;
          }

          const belongsToRoom =
            (senderId === currentUser.id && receiverId === activePartnerId) ||
            (senderId === activePartnerId && receiverId === currentUser.id);
          if (!belongsToRoom || !rowId) return;

          const deletedForMe =
            (senderId === currentUser.id && Boolean(row.deleted_for_sender)) ||
            (receiverId === currentUser.id && Boolean(row.deleted_for_receiver));
          if (deletedForMe) {
            setMessages((prev) => prev.filter((m) => m.id !== rowId));
            return;
          }

          // Fast path for read-receipt updates from postgres_changes
          if (payload.eventType === 'UPDATE' && typeof row.is_read === 'boolean' && row.is_read) {
            setMessages((prev) =>
              prev.map((m) => (m.id === rowId ? { ...m, isRead: true } : m)),
            );
          }

          void (async () => {
            try {
              const singleRes = await fetchWithTimeout(
                `/api/messages/single/${encodeURIComponent(rowId)}`,
                { headers: { Authorization: `Bearer ${token}` } },
                DM_TIMEOUT_MS,
              );
              const singleData = await singleRes.json().catch(() => ({}));
              const hydrated: ChatMessage = singleRes.ok && singleData.message
                ? { ...(singleData.message as ChatMessage), deliveryStatus: 'delivered' }
                : {
                    id: rowId,
                    senderId,
                    receiverId,
                    type: String(row.type || 'text') as ChatMessage['type'],
                    content: String(row.content || ''),
                    mediaUrl: typeof row.media_url === 'string' ? row.media_url : null,
                    mediaUrls: Array.isArray(row.media_urls)
                      ? (row.media_urls as string[])
                      : [],
                    durationSeconds:
                      row.duration_seconds !== null && row.duration_seconds !== undefined
                        ? Number(row.duration_seconds)
                        : null,
                    marketItemId:
                      typeof row.market_item_id === 'string' ? row.market_item_id : null,
                    isRead: Boolean(row.is_read),
                    deliveryStatus: 'delivered',
                    createdAt: Number(row.created_at) || Date.now(),
                  };

              if (!active) return;
              const container = messagesContainerRef.current;
              const nearBottom = container
                ? container.scrollHeight - container.scrollTop - container.clientHeight < 140
                : true;

              setMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === hydrated.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = hydrated;
                  return next;
                }
                if (payload.eventType === 'INSERT') {
                  // Avoid duplicating an optimistic message sent from this client tab
                  const optimisticMatch =
                    senderId === currentUser.id &&
                    prev.some(
                      (m) =>
                        m.deliveryStatus === 'sending' &&
                        m.type === hydrated.type &&
                        m.content === hydrated.content &&
                        Math.abs(m.createdAt - hydrated.createdAt) < 15000,
                    );
                  if (optimisticMatch) return prev;
                  if (nearBottom) {
                    scrollActionRef.current = 'bottom';
                  }
                  const next = [...prev, hydrated];
                  void saveCachedDmMessages(
                    currentUser.id,
                    chatRoomId,
                    next,
                    hasMoreMessagesRef.current,
                    oldestCursorRef.current,
                  );
                  return next;
                }
                return prev;
              });

              if (payload.eventType === 'INSERT' && senderId === activePartnerId) {
                markPartnerTyping(activePartnerId, false);
                await supabase
                  .from('messages')
                  .update({ is_read: true })
                  .eq('id', rowId)
                  .eq('receiver_id', currentUser.id);
                clearPartnerUnread(activePartnerId);
                onUnreadRef.current?.();
                void channel
                  .send({
                    type: 'broadcast',
                    event: 'dm:read',
                    payload: { readerId: currentUser.id, readAt: Date.now() },
                  })
                  .catch(() => {});
              }
            } catch {
              // Ignore transient realtime single-message fetch failure
            }
          })();
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          dmChannelRef.current = channel;
          void channel
            .send({
              type: 'broadcast',
              event: 'dm:read',
              payload: { readerId: currentUser.id, readAt: Date.now() },
            })
            .catch(() => {});
        }
      });

    return () => {
      active = false;
      if (dmChannelRef.current === channel) {
        dmChannelRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [inDirectChat, chatRoomId, activePartnerId, currentUser.id, token, markPartnerTyping]);

  useEffect(() => {
    const handleCallLogUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        mode?: string;
        partnerId?: string | null;
        message?: ChatMessage;
      }>).detail;
      if (!detail || detail.mode !== 'dm') return;
      if (inDirectChat && detail.partnerId === activePartnerId) {
        if (detail.message) {
          const incoming = { ...detail.message, deliveryStatus: 'delivered' as const };
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === incoming.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = incoming;
              return next;
            }
            scrollActionRef.current = 'bottom';
            return [...prev, incoming];
          });
        } else if (chatRoomId && activePartnerId) {
          window.setTimeout(() => {
            void loadConversation(activePartnerId, chatRoomId, true);
          }, 450);
        }
      }
      if (!inDirectChat) {
        if (detail.message && detail.partnerId) {
          const msg = detail.message;
          const pid = detail.partnerId;
          setThreads((prev) =>
            prev.map((t) =>
              t.user.id === pid
                ? {
                    ...t,
                    lastMessage: msg,
                    unreadCount:
                      msg.senderId === currentUser.id
                        ? 0
                        : msg.callMeta?.status === 'missed'
                          ? t.unreadCount + 1
                          : t.unreadCount,
                  }
                : t,
            ),
          );
        }
        window.setTimeout(() => {
          void loadThreads(0);
        }, 450);
      }
    };
    window.addEventListener('kenpoly:call-log-updated', handleCallLogUpdate);
    return () => window.removeEventListener('kenpoly:call-log-updated', handleCallLogUpdate);
  }, [inDirectChat, activePartnerId, chatRoomId, currentUser.id, loadConversation, loadThreads]);

  useLayoutEffect(() => {
    const action = scrollActionRef.current;
    if (action === 'none') return;
    scrollActionRef.current = 'none';
    if (action === 'preserve') {
      const el = messagesContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight - prevScrollHeightRef.current + prevScrollTopRef.current;
      }
      return;
    }
    if (action === 'bottom') {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages]);

  // Real user search by Full Name or Nickname
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const qLower = trimmed.toLowerCase();

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(`/api/users/search?q=${encodeURIComponent(trimmed)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({ users: [] }));
        if (!cancelled) {
          const users = Array.isArray(data.users) ? (data.users as UserSummary[]) : [];
          setSearchResults(
            users.filter(
              (u) =>
                u.id !== currentUser.id &&
                (u.fullName.toLowerCase().includes(qLower) ||
                  u.nickname.toLowerCase().includes(qLower)),
            ),
          );
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, token, currentUser.id]);

  async function handleMarkAllAsRead() {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    setError('');
    setMarkAllReadNotice('');
    // Immediately clear all badges on screen & top bar icon
    setThreads((prev) => {
      const next = prev.map((t) => ({ ...t, unreadCount: 0 }));
      void saveCachedThreads(currentUser.id, next, hasMoreThreads);
      return next;
    });
    onUnreadRef.current?.(0, true);
    try {
      const res = await fetchWithTimeout(
        '/api/messages/mark-all-read',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DM_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not mark all as read.');
        onUnreadRef.current?.();
        return;
      }
      setMarkAllReadNotice('All messages marked as read.');
      onUnreadRef.current?.(0, false);
    } catch {
      setError('Network error. Could not mark all as read.');
      onUnreadRef.current?.();
    } finally {
      setMarkingAllRead(false);
    }
  }

  async function handleConfirmDeleteChat() {
    if (!confirmDeleteUser || deletingChat) return;
    setDeletingChat(true);
    try {
      const res = await fetchWithTimeout(`/api/messages/${encodeURIComponent(confirmDeleteUser.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setThreads((prev) => {
          const next = prev.filter((t) => t.user.id !== confirmDeleteUser.id);
          void saveCachedThreads(currentUser.id, next, hasMoreThreads);
          return next;
        });
        setConfirmDeleteUser(null);
        setSwipedThreadId(null);
        onUnreadMessagesChanged?.();
      }
    } finally {
      setDeletingChat(false);
    }
  }

  async function handleRespondToMarketOrder(orderId: string, action: 'accept' | 'reject') {
    if (orderActionBusy || !activePartnerId || !chatRoomId) return;
    setOrderActionBusy(orderId);
    setError('');
    try {
      const res = await fetchWithTimeout(`/api/marketplace/orders/${encodeURIComponent(orderId)}/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      }, DM_TIMEOUT_MS);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not respond to order.');
        return;
      }
      if (data.item) {
        setPinnedMarketItem(data.item as MarketplaceItem);
      }
      await loadConversation(activePartnerId, chatRoomId, true);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setOrderActionBusy(null);
    }
  }

  async function handleReviewBoostInChat(requestId: string, action: 'approve' | 'reject') {
    if (boostActionBusy || !activePartnerId || !chatRoomId || !currentUser.isOwner) return;
    setBoostActionBusy(requestId);
    setError('');
    try {
      const res = await fetchWithTimeout(`/api/owner/boost-requests/${encodeURIComponent(requestId)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      }, DM_TIMEOUT_MS);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not update boost request.');
        return;
      }
      if (data.item) {
        setPinnedMarketItem(data.item as MarketplaceItem);
      }
      setPendingBoosts((prev) => prev.filter((b) => b.id !== requestId));
      await loadConversation(activePartnerId, chatRoomId, true);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBoostActionBusy(null);
    }
  }

  function startBubblePress(msg: ChatMessage, clientX: number, clientY: number) {
    if (msg.isDeleted || msg.deliveryStatus === 'sending') return;
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      setActionMessage(msg);
    }, 450);
  }

  function moveBubblePress(clientX: number, clientY: number) {
    if (!longPressStartRef.current || longPressTimerRef.current === null) return;
    const dx = Math.abs(clientX - longPressStartRef.current.x);
    const dy = Math.abs(clientY - longPressStartRef.current.y);
    if (dx > 10 || dy > 10) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function cancelBubblePress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  async function handleSaveEditMessage(nextText: string) {
    if (!activePartnerId || !editingMsg || editMsgBusy) return;
    setEditMsgBusy(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/messages/${encodeURIComponent(activePartnerId)}/${encodeURIComponent(editingMsg.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content: nextText }),
        },
        DM_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.message) {
        setError(typeof data.error === 'string' ? data.error : 'Could not edit message.');
        return;
      }
      const updated: ChatMessage = {
        ...(data.message as ChatMessage),
        deliveryStatus: 'delivered',
      };
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setEditingMsg(null);
    } catch {
      setError('Network error. Could not edit message.');
    } finally {
      setEditMsgBusy(false);
    }
  }

  async function handleConfirmDeleteMessage() {
    if (!activePartnerId || !confirmDeleteMsg || deleteMsgBusy) return;
    setDeleteMsgBusy(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/messages/${encodeURIComponent(activePartnerId)}/${encodeURIComponent(confirmDeleteMsg.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DM_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not delete message.');
        return;
      }
      const deletedId = confirmDeleteMsg.id;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === deletedId
            ? {
                ...(data.message ? (data.message as ChatMessage) : m),
                content: 'This message was deleted',
                type: 'text',
                mediaUrl: null,
                mediaUrls: [],
                isDeleted: true,
                deliveryStatus: 'delivered',
              }
            : m,
        ),
      );
      setConfirmDeleteMsg(null);
    } catch {
      setError('Network error. Could not delete message.');
    } finally {
      setDeleteMsgBusy(false);
    }
  }

  async function handleSendText(text: string) {
    if (!activePartnerId) return;
    sendTypingBroadcast(false);
    const partnerName = selectedPartner?.fullName || 'Student';
    const replySnapshot = replyingToMsg;
    setReplyingToMsg(null);
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      receiverId: activePartnerId,
      type: 'text',
      content: text,
      mediaUrl: null,
      mediaUrls: [],
      durationSeconds: null,
      marketItemId: pinnedMarketItem?.id ?? null,
      isRead: false,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      replyTo: replySnapshot
        ? {
            id: replySnapshot.id,
            senderId: replySnapshot.senderId,
            senderName:
              replySnapshot.senderId === currentUser.id ? currentUser.fullName : partnerName,
            type: replySnapshot.type,
            content: replySnapshot.content || 'Media message',
          }
        : null,
    };
    scrollActionRef.current = 'bottom';
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const res = await fetchWithTimeout(
        `/api/messages/${encodeURIComponent(activePartnerId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            type: 'text',
            content: text,
            marketItemId: pinnedMarketItem?.id ?? null,
            replyToMessageId: replySnapshot?.id ?? null,
          }),
        },
        DM_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.message) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setError(typeof data.error === 'string' ? data.error : 'Could not send message.');
        return;
      }
      const saved: ChatMessage = {
        ...(data.message as ChatMessage),
        deliveryStatus: 'delivered',
      };
      setMessages((prev) => {
        const hasReal = prev.some((m) => m.id === saved.id);
        const next = hasReal
          ? prev.filter((m) => m.id !== tempId).map((m) => (m.id === saved.id ? saved : m))
          : prev.map((m) => (m.id === tempId ? saved : m));
        if (chatRoomId) {
          void saveCachedDmMessages(currentUser.id, chatRoomId, next, hasMoreMessages, oldestCursor);
        }
        return next;
      });
      // Sending a message MUST never increase unread for sender; force unreadCount = 0
      setThreads((prev) => {
        if (!prev.some((t) => t.user.id === activePartnerId)) return prev;
        const next = prev.map((t) =>
          t.user.id === activePartnerId ? { ...t, lastMessage: saved, unreadCount: 0 } : t,
        );
        void saveCachedThreads(currentUser.id, next, hasMoreThreads);
        return next;
      });
      onUnreadRef.current?.();
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError('Network error. Please try again.');
    }
  }

  async function handleSendMedia(params: {
    type: 'voice' | 'photo' | 'video';
    files: Array<File | Blob>;
    filenames: string[];
    caption?: string;
    durationSeconds?: number;
    onProgress?: (percent: number) => void;
  }) {
    if (!activePartnerId) return;
    const partnerName = selectedPartner?.fullName || 'Student';
    const replySnapshot = replyingToMsg;
    setReplyingToMsg(null);
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const localPreviewUrls = params.files.map((f) => URL.createObjectURL(f));
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      receiverId: activePartnerId,
      type: params.type,
      content: params.caption || '',
      mediaUrl: localPreviewUrls[0] ?? null,
      mediaUrls: localPreviewUrls,
      durationSeconds: params.durationSeconds ?? null,
      marketItemId: pinnedMarketItem?.id ?? null,
      isRead: false,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      replyTo: replySnapshot
        ? {
            id: replySnapshot.id,
            senderId: replySnapshot.senderId,
            senderName:
              replySnapshot.senderId === currentUser.id ? currentUser.fullName : partnerName,
            type: replySnapshot.type,
            content: replySnapshot.content || 'Media message',
          }
        : null,
    };
    scrollActionRef.current = 'bottom';
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const formData = new FormData();
      formData.append('type', params.type);
      if (params.caption) formData.append('content', params.caption);
      if (pinnedMarketItem?.id) formData.append('marketItemId', pinnedMarketItem.id);
      if (replySnapshot?.id) formData.append('replyToMessageId', replySnapshot.id);
      if (typeof params.durationSeconds === 'number') {
        if (params.type === 'video') {
          formData.append('videoDurationSeconds', String(params.durationSeconds));
        } else {
          formData.append('durationSeconds', String(params.durationSeconds));
        }
      }
      params.files.forEach((file, idx) => {
        formData.append('media', file, params.filenames[idx] || `media-${idx}`);
      });

      const { ok, data } = await uploadFormDataWithProgress<{
        message?: ChatMessage;
        error?: string;
      }>({
        url: `/api/messages/${encodeURIComponent(activePartnerId)}`,
        token,
        formData,
        onProgress: params.onProgress,
      });

      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      if (!ok || !data.message) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setError(typeof data.error === 'string' ? data.error : 'Could not send media.');
        return;
      }
      const saved: ChatMessage = {
        ...data.message,
        deliveryStatus: 'delivered',
      };
      setMessages((prev) => {
        const hasReal = prev.some((m) => m.id === saved.id);
        const next = hasReal
          ? prev.filter((m) => m.id !== tempId).map((m) => (m.id === saved.id ? saved : m))
          : prev.map((m) => (m.id === tempId ? saved : m));
        if (chatRoomId) {
          void saveCachedDmMessages(currentUser.id, chatRoomId, next, hasMoreMessages, oldestCursor);
        }
        return next;
      });
      // Sending media MUST never increase unread for sender; force unreadCount = 0
      setThreads((prev) => {
        if (!prev.some((t) => t.user.id === activePartnerId)) return prev;
        const next = prev.map((t) =>
          t.user.id === activePartnerId ? { ...t, lastMessage: saved, unreadCount: 0 } : t,
        );
        void saveCachedThreads(currentUser.id, next, hasMoreThreads);
        return next;
      });
      onUnreadRef.current?.();
    } catch {
      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError('Network error. Please try again.');
    }
  }

  function openPartnerConversation(partner: UserSummary) {
    clearPartnerUnread(partner.id);
    const remainingUnread = threads.reduce(
      (sum, t) => (t.user.id === partner.id ? sum : sum + (t.unreadCount || 0)),
      0,
    );
    onUnreadRef.current?.(remainingUnread, true);
    setSelectedPartner(partner);
    setActivePartnerId(partner.id);
    setInDirectChat(true);
    setSlowNotice(false);
    setError('');
    // Ensure DM room exists silently if not already cached
    void fetchWithTimeout(
      `/api/messages/room/${encodeURIComponent(partner.id)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      DM_TIMEOUT_MS,
    ).catch(() => {});
  }

  if (!inDirectChat) {
    const hasSearch = searchQuery.trim().length > 0;

    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        {/* Header with Emergency Mark All As Read Button */}
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <div className="flex items-center gap-3 min-w-0">
            {canGoBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
              >
                <ArrowLeft size={20} />
              </button>
            )}
            <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
              Messages
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void handleMarkAllAsRead()}
            disabled={markingAllRead}
            className="min-h-[38px] px-3 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] hover:bg-[#EDE9FE] dark:hover:bg-[#2E2446] border border-[#DDD6FE] dark:border-[#3D2E63] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <CheckCheck size={14} />
            <span>{markingAllRead ? 'Marking...' : 'Mark All As Read'}</span>
          </button>
        </div>

        {markAllReadNotice && (
          <div className="px-4 py-2 bg-[#F5F3FF] dark:bg-[#1E1730] border-b border-[#EDE9FE] dark:border-[#2C2342] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
            {markAllReadNotice}
          </div>
        )}

        {/* Search Bar at Top (Full Name or Nickname) */}
        <div className="p-4 border-b border-[#EDE9FE] dark:border-[#2C2342] space-y-2.5">
          <div className="relative">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search users by Full Name or Nickname..."
              aria-label="Search users to message"
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] pl-10 pr-10 py-2 text-base text-[#111111] dark:text-white placeholder:text-[#6B5F7A] dark:placeholder:text-[#9D92B3] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                <X size={17} />
              </button>
            )}
          </div>

          {hasSearch && (
            <div className="pt-1">
              {searching ? (
                <p className="py-3 text-center text-xs font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  Searching...
                </p>
              ) : searchResults.length === 0 ? (
                <p className="py-3 text-center text-sm font-medium text-[#4B4458] dark:text-[#B8AECB]">
                  No user found.
                </p>
              ) : (
                <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
                  {searchResults.map((result) => (
                    <div key={result.id} className="flex items-center gap-3 py-2.5">
                      <Avatar
                        src={result.profilePhoto}
                        alt={result.fullName}
                        size="md"
                        onClick={() => onOpenProfile(result.id)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          openPartnerConversation(result);
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                          {result.fullName}
                        </p>
                        <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                          @{result.nickname}
                        </p>
                        <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                          {result.department} - {result.level}
                        </p>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Real Chat Threads List with Swipe-Left to Delete */}
        <div>
          {slowNotice && threads.length > 0 && (
            <div className="px-4 py-2 bg-[#FAF8FF] dark:bg-[#1B1529] border-b border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#5B21B6] dark:text-[#C4B5FD]">
                Slow network, showing saved chats...
              </p>
              <button
                type="button"
                onClick={() => void loadThreads(0)}
                className="text-xs font-bold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline shrink-0 cursor-pointer"
              >
                Refresh
              </button>
            </div>
          )}
          {loadingThreads && threads.length === 0 ? (
            <div className="p-4 space-y-3" aria-label="Loading chats">
              <div className="h-14 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              <div className="h-14 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              <div className="h-14 rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
          ) : error && threads.length === 0 ? (
            <div role="alert" className="py-10 px-6 text-center space-y-3">
              <p className="text-sm font-semibold text-red-600">{error}</p>
              <button
                type="button"
                onClick={() => void loadThreads(0)}
                className="min-h-[44px] px-5 rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : !loadingThreads && !error && threads.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2">
              <MessageCircle size={32} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
              <p className="text-sm font-semibold text-[#111111] dark:text-white">
                No messages yet.
              </p>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                Search for a classmate above or open any profile and tap Message.
              </p>
            </div>
          ) : (
            <>
              {error && (
                <div role="alert" className="px-4 py-2.5 bg-[#FAF8FF] dark:bg-[#1B1529] border-b border-[#EDE9FE] dark:border-[#2C2342] flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadThreads(0)}
                    className="min-h-[34px] px-3 rounded-lg bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={12} />
                    <span>Retry</span>
                  </button>
                </div>
              )}
              <div className="divide-y divide-[#F3EEFF] dark:divide-[#24242B]">
                {threads.map((thread) => {
                  const presenceEntry = partnerPresenceMap[thread.user.id];
                  const isThreadOnline = isUserCurrentlyOnline(
                    thread.user.id,
                    onlineUserIds,
                    presenceEntry?.isOnline ?? thread.user.isOnline,
                    presenceEntry?.lastSeenAt ?? thread.user.lastSeenAt,
                  );
                  const userStatusGroup = statusGroupMap.get(thread.user.id);
                  const threadStatusRing: 'none' | 'unviewed' | 'viewed' = !userStatusGroup
                    ? 'none'
                    : userStatusGroup.hasUnviewed
                      ? 'unviewed'
                      : 'viewed';
                  return (
                    <SwipeableThreadRow
                      key={thread.user.id}
                      thread={thread}
                      currentUserId={currentUser.id}
                      isPartnerOnline={isThreadOnline}
                      isPartnerTyping={Boolean(typingByUserId[thread.user.id])}
                      statusRing={threadStatusRing}
                      isSwipedOpen={swipedThreadId === thread.user.id}
                      onSetSwipedOpen={(open) =>
                        setSwipedThreadId(open ? thread.user.id : null)
                      }
                      onOpenThread={() => openPartnerConversation(thread.user)}
                      onOpenProfile={() => onOpenProfile(thread.user.id)}
                      onOpenStatus={
                        onOpenStatus ? () => onOpenStatus(thread.user.id) : undefined
                      }
                      onRequestDelete={() => setConfirmDeleteUser(thread.user)}
                    />
                  );
                })}
              </div>
              {hasMoreThreads && (
                <div className="p-3 border-t border-[#F3EEFF] dark:border-[#2C2342] text-center">
                  <button
                    type="button"
                    disabled={loadingMoreThreads}
                    onClick={() => void loadThreads(threads.length)}
                    className="min-h-[42px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMoreThreads ? 'Loading...' : 'Load more chats'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Confirm Delete Chat Modal */}
        {confirmDeleteUser && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !deletingChat && setConfirmDeleteUser(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl"
            >
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Delete this chat?
              </h2>
              <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
                This will delete your chat history with {confirmDeleteUser.fullName} for you only.
              </p>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteUser(null)}
                  disabled={deletingChat}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  No
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteChat}
                  disabled={deletingChat}
                  className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
                >
                  {deletingChat ? 'Deleting...' : 'Yes'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  const displayName = selectedPartner?.fullName || 'Student';
  const displayNickname = selectedPartner?.nickname || 'student';
  const partnerPresence = activePartnerId ? partnerPresenceMap[activePartnerId] : undefined;
  const partnerLastSeenAt = partnerPresence?.lastSeenAt ?? selectedPartner?.lastSeenAt ?? null;
  const partnerIsOnline = isUserCurrentlyOnline(
    activePartnerId,
    onlineUserIds,
    partnerPresence?.isOnline ?? selectedPartner?.isOnline,
    partnerLastSeenAt,
  );
  const presenceLabel = formatPresenceStatusLabel(partnerIsOnline, partnerLastSeenAt);
  const partnerIsTyping = Boolean(activePartnerId && typingByUserId[activePartnerId]);
  const activePartnerStatus = activePartnerId ? statusGroupMap.get(activePartnerId) : undefined;
  const activePartnerStatusRing: 'none' | 'unviewed' | 'viewed' = !activePartnerStatus
    ? 'none'
    : activePartnerStatus.hasUnviewed
      ? 'unviewed'
      : 'viewed';

  return (
    <section className="bg-white dark:bg-[#0B0B0F] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#24242B] flex flex-col h-[calc(100vh-132px)] lg:h-[calc(100vh-110px)] min-h-[440px] overflow-hidden">
      {/* Chat Header — Always rendered immediately without flickering */}
      <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] shrink-0">
        <button
          type="button"
          onClick={() => {
            if (initialPartner || initialChatId) {
              onBack();
            } else {
              setInDirectChat(false);
              setActivePartnerId(null);
              setSelectedPartner(null);
              setPinnedMarketItem(null);
              setMessages([]);
              setError('');
            }
          }}
          aria-label="Back to messages"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>

        <Avatar
          src={selectedPartner?.profilePhoto ?? null}
          alt={displayName}
          size="md"
          isOnline={partnerIsOnline}
          statusRing={activePartnerStatusRing}
          onClick={() => {
            if (activePartnerStatusRing !== 'none' && activePartnerId && onOpenStatus) {
              onOpenStatus(activePartnerId);
            } else if (activePartnerId) {
              onOpenProfile(activePartnerId);
            }
          }}
        />

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              if (activePartnerId) onOpenProfile(activePartnerId);
            }}
            className="block text-left text-sm font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer"
          >
            {displayName}
          </button>
          <p
            className={`text-xs truncate ${
              partnerIsTyping
                ? 'font-semibold italic text-[#A855F7]'
                : partnerIsOnline
                  ? 'font-semibold text-[#A855F7]'
                  : 'font-medium text-[#6B5F7A] dark:text-[#9D92B3]'
            }`}
          >
            {partnerIsTyping ? 'typing...' : presenceLabel}
          </p>
        </div>

        {/* Audio & Video Call Buttons */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!activePartnerId}
            onClick={() => {
              const target: UserSummary = selectedPartner || {
                id: activePartnerId || '',
                fullName: displayName,
                nickname: displayNickname,
                department: '',
                level: '',
                profilePhoto: null,
                isOwner: false,
              };
              if (target.id) {
                void callEngine.startDmCall(target, 'audio');
              }
            }}
            aria-label={`Audio call ${displayName}`}
            title="Audio call"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 cursor-pointer"
          >
            <Phone size={19} />
          </button>
          <button
            type="button"
            disabled={!activePartnerId}
            onClick={() => {
              const target: UserSummary = selectedPartner || {
                id: activePartnerId || '',
                fullName: displayName,
                nickname: displayNickname,
                department: '',
                level: '',
                profilePhoto: null,
                isOwner: false,
              };
              if (target.id) {
                void callEngine.startDmCall(target, 'video');
              }
            }}
            aria-label={`Video call ${displayName}`}
            title="Video call"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 cursor-pointer"
          >
            <Video size={20} />
          </button>
        </div>
      </div>

      {/* Pinned Marketplace Item Banner inside Chat */}
      {pinnedMarketItem && (
        <div className="px-3.5 py-2.5 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] space-y-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenMarketItem?.(pinnedMarketItem.id)}
              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
            >
              {pinnedMarketItem.mediaType === 'photo' && pinnedMarketItem.mediaUrls[0] ? (
                <ProgressiveImage
                  src={pinnedMarketItem.mediaUrls[0]}
                  alt={pinnedMarketItem.title}
                  className="w-12 h-12 rounded-xl object-cover border border-[#DDD6FE] dark:border-[#34294D] shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                  <ShoppingBag size={20} />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                    {pinnedMarketItem.title}
                  </p>
                  {pinnedMarketItem.status === 'sold' ? (
                    <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold shrink-0">
                      SOLD
                    </span>
                  ) : pinnedMarketItem.status === 'reserved' ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#6D28D9] text-white text-[10px] font-bold shrink-0">
                      Reserved
                    </span>
                  ) : null}
                </div>
                <p className="text-xs font-extrabold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                  ₦{pinnedMarketItem.priceNgn.toLocaleString('en-NG')}
                </p>
                <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate flex items-center gap-1">
                  <MapPin size={11} className="shrink-0" />
                  <span className="truncate">{pinnedMarketItem.location}</span>
                </p>
              </div>
            </button>

            {onOpenMarketItem && (
              <button
                type="button"
                onClick={() => onOpenMarketItem(pinnedMarketItem.id)}
                className="min-h-[34px] px-3 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] shrink-0 cursor-pointer"
              >
                View Item
              </button>
            )}
          </div>

          {/* Pending Buyer Orders/Offers for Seller right inside Chat */}
          {pinnedMarketItem.sellerId === currentUser.id &&
            pinnedMarketItem.status !== 'sold' &&
            activePartnerId &&
            pinnedMarketItem.orders &&
            pinnedMarketItem.orders
              .filter((o) => o.status === 'pending' && o.buyerId === activePartnerId)
              .map((order) => (
                <div
                  key={order.id}
                  className="flex items-center justify-between gap-2 pt-2 border-t border-[#EDE9FE] dark:border-[#2C2342]"
                >
                  <p className="text-xs font-medium text-[#111111] dark:text-white truncate">
                    {order.orderType === 'offer'
                      ? `Offer: ₦${order.offerPrice.toLocaleString('en-NG')}`
                      : `Buy request: ₦${order.offerPrice.toLocaleString('en-NG')}`}
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={orderActionBusy === order.id}
                      onClick={() => handleRespondToMarketOrder(order.id, 'accept')}
                      className="min-h-[34px] px-3 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check size={13} />
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      disabled={orderActionBusy === order.id}
                      onClick={() => handleRespondToMarketOrder(order.id, 'reject')}
                      className="min-h-[34px] px-3 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] disabled:opacity-50 text-red-600 text-xs font-semibold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
        </div>
      )}

      {/* Owner Boost Approval Controls inside Chat */}
      {currentUser.isOwner && pendingBoosts.length > 0 && (
        <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-[#2C2342] bg-[#F5F2FB] dark:bg-[#1E1730] space-y-2">
          {pendingBoosts.map((req) => (
            <div key={req.id} className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#4C1D95] dark:text-[#C4B5FD] inline-flex items-center gap-1.5">
                    <Flame size={14} className="shrink-0" />
                    <span className="truncate">
                      Boost Request: {req.itemTitle} (
                      {req.plan === '3_days' ? '3 Days - N1,000' : '7 Days - N3,000'})
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-300">
                    Confirm payment & receipt photo in chat before clicking Approve Boost.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={boostActionBusy === req.id}
                  onClick={() => handleReviewBoostInChat(req.id, 'approve')}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check size={14} />
                  <span>{boostActionBusy === req.id ? 'Updating...' : 'Approve Boost'}</span>
                </button>
                <button
                  type="button"
                  disabled={boostActionBusy === req.id}
                  onClick={() => handleReviewBoostInChat(req.id, 'reject')}
                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] hover:bg-red-50 disabled:opacity-50 text-red-600 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <X size={14} />
                  <span>Reject Boost</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Messages Area */}
      <div
        ref={messagesContainerRef}
        onScroll={(e) => {
          if (
            e.currentTarget.scrollTop < 60 &&
            hasMoreMessages &&
            !loadingOlderMessages &&
            !loadingMessages
          ) {
            void loadOlderMessages();
          }
        }}
        className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 bg-[#FAF8FF] dark:bg-[#0B0B0F]"
      >
        {hasMoreMessages && !loadingMessages && (
          <div className="text-center pb-1">
            <button
              type="button"
              disabled={loadingOlderMessages}
              onClick={() => void loadOlderMessages()}
              className="min-h-[34px] px-4 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
            >
              {loadingOlderMessages ? 'Loading older...' : 'Load older messages'}
            </button>
          </div>
        )}
        {slowNotice && messages.length > 0 && (
          <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#2C2342] flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-[#5B21B6] dark:text-[#C4B5FD]">
              Slow network, showing saved messages...
            </p>
            {activePartnerId && chatRoomId && (
              <button
                type="button"
                onClick={() => void loadConversation(activePartnerId, chatRoomId, true)}
                className="text-[11px] font-bold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline shrink-0 cursor-pointer"
              >
                Refresh
              </button>
            )}
          </div>
        )}
        {loadingMessages && messages.length === 0 ? (
          <div className="py-3 space-y-3" aria-label="Loading chat messages">
            <div className="flex justify-start">
              <div className="h-11 w-48 rounded-2xl rounded-bl-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
            <div className="flex justify-end">
              <div className="h-12 w-56 rounded-2xl rounded-br-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
            <div className="flex justify-start">
              <div className="h-10 w-40 rounded-2xl rounded-bl-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
          </div>
        ) : error && messages.length === 0 ? (
          <div role="alert" className="py-8 px-4 text-center space-y-3">
            <p className="text-sm font-semibold text-red-600">{error}</p>
            <button
              type="button"
              onClick={() => {
                if (activePartnerId && chatRoomId) {
                  void loadConversation(activePartnerId, chatRoomId, true);
                } else {
                  setError('Chat not found.');
                }
              }}
              className="min-h-[42px] px-5 rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        ) : !loadingMessages && !error && messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            No messages yet. Say Hi
          </p>
        ) : (
          messages.map((m, idx) => {
            const mine = m.senderId === currentUser.id;
            const currentDateKey = getLocalDateKey(m.createdAt);
            const prevDateKey = idx > 0 ? getLocalDateKey(messages[idx - 1].createdAt) : null;
            const showDatePill = currentDateKey !== prevDateKey;
            // Reference todayKey so midnight rollover recomputes labels automatically
            const dateLabel = showDatePill
              ? formatChatDateSeparator(m.createdAt, todayKey ? Date.now() : Date.now())
              : '';
            const photoList =
              m.type === 'photo'
                ? m.mediaUrls && m.mediaUrls.length > 0
                  ? m.mediaUrls
                  : m.mediaUrl
                    ? [m.mediaUrl]
                    : []
                : [];

            return (
              <Fragment key={m.id}>
                {showDatePill && (
                  <div className="flex justify-center my-3 sticky top-1 z-10 pointer-events-none">
                    <span className="px-3 py-1 rounded-full bg-[#EDE9FE]/95 dark:bg-[#231B36]/95 border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] shadow-xs backdrop-blur-xs">
                      {dateLabel}
                    </span>
                  </div>
                )}
                <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  onPointerDown={(e) => startBubblePress(m, e.clientX, e.clientY)}
                  onPointerMove={(e) => moveBubblePress(e.clientX, e.clientY)}
                  onPointerUp={cancelBubblePress}
                  onPointerCancel={cancelBubblePress}
                  onContextMenu={(e) => {
                    if (m.isDeleted || m.deliveryStatus === 'sending') return;
                    e.preventDefault();
                    setActionMessage(m);
                  }}
                  className={
                    m.statusReply && !m.isDeleted
                      ? 'max-w-[82%] bg-[#1F1F23] border-l-[3px] border-[#A855F7] rounded-[12px] p-2 text-sm text-white break-words shadow-sm select-none'
                      : `max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm break-words shadow-xs select-none ${
                          mine
                            ? 'bg-[#7C3AED] text-white rounded-br-xs'
                            : 'bg-white dark:bg-[#1F1F23] text-[#111111] dark:text-white border border-[#EDE9FE] dark:border-[#2A2A30] rounded-bl-xs'
                        }`
                  }
                >
                  {m.isDeleted ? (
                    <p className="italic opacity-80">This message was deleted</p>
                  ) : (
                    <>
                      {/* WhatsApp-style Status Reply Preview Card */}
                      {m.statusReply && (
                        <StatusReplyPreviewCard
                          statusReply={m.statusReply}
                          mine={mine}
                          isActiveInGroups={statusGroups.some((g) =>
                            g.items.some(
                              (it) =>
                                it.id === m.statusReply!.statusId && it.expiresAt > Date.now(),
                            ),
                          )}
                          onOpenStatusReply={onOpenStatusReply}
                          onOpenStatus={onOpenStatus}
                          onExpiredTap={() => onToast?.('This status is no longer available')}
                        />
                      )}

                      {m.replyTo && (
                        <div
                          className={`mb-2 pl-2.5 border-l-2 rounded-r-lg py-1 pr-2 text-xs ${
                            mine
                              ? 'border-white/75 bg-white/15 text-white'
                              : 'border-[#A855F7] bg-[#FAF8FF] dark:bg-[#2A2A30] text-[#4B4458] dark:text-[#D0C7E2]'
                          }`}
                        >
                          <p className="font-bold text-[11px] truncate">{m.replyTo.senderName}</p>
                          <p className="truncate opacity-90">{m.replyTo.content}</p>
                        </div>
                      )}

                      {photoList.length > 0 && (
                        <div className="mb-1.5">
                          <SwipeablePhotoGallery
                            images={photoList}
                            altPrefix={m.content || 'Chat photo'}
                            compact
                            roundedClass="rounded-xl"
                            onOpenFullscreen={(idx) => {
                              setViewerImages(photoList);
                              setViewerIndex(idx);
                            }}
                          />
                        </div>
                      )}

                      {m.type === 'video' && m.mediaUrl && (
                        <div className="mb-1.5">
                          <PostVideoPlayer
                            src={m.mediaUrl}
                            compact
                            roundedClass="rounded-xl"
                            isUploading={m.deliveryStatus === 'sending'}
                          />
                        </div>
                      )}

                      {m.type === 'voice' && m.mediaUrl && (
                        <VoiceNotePlayer
                          src={m.mediaUrl}
                          durationSeconds={m.durationSeconds}
                          isMine={mine}
                        />
                      )}

                      {m.type === 'call' ? (
                        <CallMessageBubble
                          content={m.content}
                          durationSeconds={m.durationSeconds}
                          callMeta={m.callMeta}
                          isMine={mine}
                          onCallBack={(callType) => {
                            const target: UserSummary = selectedPartner || {
                              id: activePartnerId || '',
                              fullName: displayName,
                              nickname: displayNickname,
                              department: '',
                              level: '',
                              profilePhoto: null,
                              isOwner: false,
                            };
                            if (target.id) {
                              void callEngine.startDmCall(target, callType);
                            }
                          }}
                        />
                      ) : m.statusReply?.replyKind === 'sticker' ? (
                        <div className="px-1 py-1 flex flex-col items-start gap-1">
                          <div className="w-20 h-20 rounded-2xl bg-[#2A2A30] flex items-center justify-center text-5xl">
                            {m.statusReply.stickerEmoji || m.content}
                          </div>
                          <span className="text-[11px] font-semibold text-[#A855F7]">
                            Sticker{m.statusReply.stickerLabel ? ` · ${m.statusReply.stickerLabel}` : ''}
                          </span>
                        </div>
                      ) : m.statusReply?.replyKind === 'emoji' ? (
                        <p className="text-4xl leading-none py-1">{m.content}</p>
                      ) : (
                        m.content && <p className="whitespace-pre-wrap leading-snug">{m.content}</p>
                      )}
                    </>
                  )}

                  {/* Time + Edited + WhatsApp-Style Ticks (1 grey tick delivered, 2 grey ticks viewed) */}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#5B4B75] dark:text-zinc-300'
                    }`}
                  >
                    {m.editedAt && !m.isDeleted && <span>Edited ·</span>}
                    <span>{formatClockTime(m.createdAt)}</span>
                    {mine && !m.isDeleted && (
                      <span className="inline-flex items-center">
                        {m.deliveryStatus === 'sending' ? (
                          <Clock size={12} className="text-zinc-300" aria-label="Sending" />
                        ) : m.isRead ? (
                          <CheckCheck
                            size={14}
                            strokeWidth={2.25}
                            className="text-zinc-300"
                            aria-label="Viewed"
                          />
                        ) : (
                          <Check
                            size={13}
                            strokeWidth={2.25}
                            className="text-zinc-300"
                            aria-label="Delivered"
                          />
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              </Fragment>
            );
          })
        )}
        {partnerIsTyping && (
          <div className="flex justify-start" aria-live="polite" aria-label="typing...">
            <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-xs px-3.5 py-2.5 bg-white dark:bg-[#1F1F23] border border-[#EDE9FE] dark:border-[#2A2A30] shadow-xs">
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce [animation-delay:-0.2s]" />
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce [animation-delay:-0.1s]" />
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce" />
              <span className="ml-1.5 text-xs font-medium italic text-[#7C3AED] dark:text-[#C4B5FD]">
                typing...
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && messages.length > 0 && (
        <p role="alert" className="px-4 py-1.5 text-xs font-medium text-red-600 bg-[#FAF8FF] dark:bg-[#161221]">
          {error}
        </p>
      )}

      {/* Rich Media Chat Composer OR Edit Bar */}
      {editingMsg ? (
        <MessageEditBar
          initialText={editingMsg.content}
          busy={editMsgBusy}
          onCancel={() => setEditingMsg(null)}
          onSave={handleSaveEditMessage}
        />
      ) : (
        <>
          {replyingToMsg && (
            <MessageReplyBar
              senderName={
                replyingToMsg.senderId === currentUser.id
                  ? currentUser.fullName
                  : displayName
              }
              previewText={replyingToMsg.content || 'Media message'}
              onCancel={() => setReplyingToMsg(null)}
            />
          )}
          <ChatComposer
            placeholder={`Message @${displayNickname}...`}
            onTypingChange={sendTypingBroadcast}
            onSendText={handleSendText}
            onSendMedia={handleSendMedia}
          />
        </>
      )}

      <MessageActionModal
        isOpen={Boolean(actionMessage)}
        previewText={actionMessage?.content || 'Media message'}
        canEdit={Boolean(
          actionMessage &&
            actionMessage.senderId === currentUser.id &&
            !actionMessage.isDeleted &&
            actionMessage.type === 'text',
        )}
        canDelete={Boolean(
          actionMessage && actionMessage.senderId === currentUser.id && !actionMessage.isDeleted,
        )}
        onClose={() => setActionMessage(null)}
        onReply={() => {
          if (actionMessage) {
            setEditingMsg(null);
            setReplyingToMsg(actionMessage);
          }
        }}
        onEdit={() => {
          if (actionMessage) {
            setReplyingToMsg(null);
            setEditingMsg(actionMessage);
          }
        }}
        onDelete={() => {
          if (actionMessage) setConfirmDeleteMsg(actionMessage);
        }}
      />

      <MessageDeleteConfirmModal
        isOpen={Boolean(confirmDeleteMsg)}
        busy={deleteMsgBusy}
        onCancel={() => setConfirmDeleteMsg(null)}
        onConfirm={() => void handleConfirmDeleteMessage()}
      />

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </section>
  );
}
