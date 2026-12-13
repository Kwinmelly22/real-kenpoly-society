import {
  useCallback,
  useEffect,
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
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BoostPlanId,
  ChatMessage,
  ChatThread,
  MarketplaceItem,
  User,
  UserSummary,
} from '../types';
import { formatClockTime, formatDuration, formatRelativeTime } from '../utils/time';
import { fetchWithTimeout } from '../utils/network';
import { uploadFormDataWithProgress } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { ChatComposer, VoiceNotePlayer } from './ChatMedia';
import { FullscreenMediaModal, PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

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
  initialMarketItem?: MarketplaceItem | null;
  canGoBack?: boolean;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenMarketItem?: (itemId: string) => void;
  onUnreadMessagesChanged?: () => void;
}

function formatThreadPreview(message: ChatMessage, currentUserId: string): string {
  const prefix = message.senderId === currentUserId ? 'You: ' : '';
  if (message.type === 'voice') {
    return `${prefix}Voice note (${formatDuration(message.durationSeconds)})`;
  }
  if (message.type === 'photo') {
    return `${prefix}Photo${message.content ? ` · ${message.content}` : ''}`;
  }
  if (message.type === 'video') {
    return `${prefix}Video${message.content ? ` · ${message.content}` : ''}`;
  }
  return `${prefix}${message.content}`;
}

interface SwipeableThreadRowProps {
  thread: ChatThread;
  currentUserId: string;
  isSwipedOpen: boolean;
  onSetSwipedOpen: (open: boolean) => void;
  onOpenThread: () => void;
  onOpenProfile: () => void;
  onRequestDelete: () => void;
}

function SwipeableThreadRow({
  thread,
  currentUserId,
  isSwipedOpen,
  onSetSwipedOpen,
  onOpenThread,
  onOpenProfile,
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
          onClick={() => {
            if (!movedRef.current) onOpenProfile();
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
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
              {formatThreadPreview(thread.lastMessage, currentUserId)}
            </p>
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

export function ChatPage({
  currentUser,
  token,
  initialPartner,
  initialMarketItem = null,
  canGoBack = true,
  onBack,
  onOpenProfile,
  onOpenMarketItem,
  onUnreadMessagesChanged,
}: ChatPageProps) {
  const [selectedPartner, setSelectedPartner] = useState<UserSummary | null>(initialPartner);
  const [pinnedMarketItem, setPinnedMarketItem] = useState<MarketplaceItem | null>(
    initialMarketItem,
  );
  const [orderActionBusy, setOrderActionBusy] = useState<string | null>(null);
  const [pendingBoosts, setPendingBoosts] = useState<ChatPendingBoost[]>([]);
  const [boostActionBusy, setBoostActionBusy] = useState<string | null>(null);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState('');
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Search users to chat with (Full Name or Nickname)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  // Swipe-left delete state
  const [swipedThreadId, setSwipedThreadId] = useState<string | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserSummary | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(0);

  useEffect(() => {
    setSelectedPartner(initialPartner);
    setPinnedMarketItem(initialMarketItem);
  }, [initialPartner, initialMarketItem]);

  const loadThreads = useCallback(async () => {
    setLoadingThreads(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/messages',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        5000,
      );
      const data = await res.json().catch(() => ({ threads: [] }));
      setThreads(Array.isArray(data.threads) ? (data.threads as ChatThread[]) : []);
    } catch {
      setError('Could not load messages.');
    } finally {
      setLoadingThreads(false);
    }
  }, [token]);

  const loadConversation = useCallback(
    async (partnerId: string, silent = false) => {
      if (!silent) setLoadingMessages(true);
      if (!silent) setError('');
      try {
        const itemParam = initialMarketItem?.id
          ? `?marketItemId=${encodeURIComponent(initialMarketItem.id)}`
          : '';
        const res = await fetchWithTimeout(
          `/api/messages/${encodeURIComponent(partnerId)}${itemParam}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          5000,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            setError(typeof data.error === 'string' ? data.error : 'Cannot load conversation.');
            setMessages([]);
          }
          return;
        }
        if (data.otherUser) {
          setSelectedPartner(data.otherUser as UserSummary);
        }
        if (data.activeMarketItem) {
          setPinnedMarketItem(data.activeMarketItem as MarketplaceItem);
        } else if (!initialMarketItem) {
          setPinnedMarketItem(null);
        }
        setPendingBoosts(
          Array.isArray(data.pendingBoosts) ? (data.pendingBoosts as ChatPendingBoost[]) : [],
        );
        const serverMsgs = Array.isArray(data.messages)
          ? (data.messages as ChatMessage[]).map((m) => ({
              ...m,
              deliveryStatus: 'delivered' as const,
            }))
          : [];
        setMessages((prev) => {
          const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
          return [...serverMsgs, ...pendingLocal];
        });
        onUnreadMessagesChanged?.();
      } catch {
        if (!silent) setError('Network error.');
      } finally {
        if (!silent) setLoadingMessages(false);
      }
    },
    [token, onUnreadMessagesChanged, initialMarketItem],
  );

  useEffect(() => {
    if (selectedPartner) {
      loadConversation(selectedPartner.id, false);
      const interval = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        loadConversation(selectedPartner.id, true);
      }, 3500);
      return () => window.clearInterval(interval);
    } else {
      loadThreads();
    }
  }, [selectedPartner, loadConversation, loadThreads]);

  useEffect(() => {
    if (messages.length !== prevMsgCountRef.current) {
      prevMsgCountRef.current = messages.length;
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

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

  async function handleConfirmDeleteChat() {
    if (!confirmDeleteUser || deletingChat) return;
    setDeletingChat(true);
    try {
      const res = await fetchWithTimeout(`/api/messages/${encodeURIComponent(confirmDeleteUser.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setThreads((prev) => prev.filter((t) => t.user.id !== confirmDeleteUser.id));
        setConfirmDeleteUser(null);
        setSwipedThreadId(null);
        onUnreadMessagesChanged?.();
      }
    } finally {
      setDeletingChat(false);
    }
  }

  async function handleRespondToMarketOrder(orderId: string, action: 'accept' | 'reject') {
    if (orderActionBusy || !selectedPartner) return;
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
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not respond to order.');
        return;
      }
      if (data.item) {
        setPinnedMarketItem(data.item as MarketplaceItem);
      }
      await loadConversation(selectedPartner.id, true);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setOrderActionBusy(null);
    }
  }

  async function handleReviewBoostInChat(requestId: string, action: 'approve' | 'reject') {
    if (boostActionBusy || !selectedPartner || !currentUser.isOwner) return;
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
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not update boost request.');
        return;
      }
      if (data.item) {
        setPinnedMarketItem(data.item as MarketplaceItem);
      }
      setPendingBoosts((prev) => prev.filter((b) => b.id !== requestId));
      await loadConversation(selectedPartner.id, true);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBoostActionBusy(null);
    }
  }

  async function handleSendText(text: string) {
    if (!selectedPartner) return;
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      receiverId: selectedPartner.id,
      type: 'text',
      content: text,
      mediaUrl: null,
      mediaUrls: [],
      durationSeconds: null,
      marketItemId: pinnedMarketItem?.id ?? null,
      isRead: false,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const res = await fetchWithTimeout(`/api/messages/${encodeURIComponent(selectedPartner.id)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: 'text',
          content: text,
          marketItemId: pinnedMarketItem?.id ?? null,
        }),
      });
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
      setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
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
    if (!selectedPartner) return;
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const localPreviewUrls = params.files.map((f) => URL.createObjectURL(f));
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      receiverId: selectedPartner.id,
      type: params.type,
      content: params.caption || '',
      mediaUrl: localPreviewUrls[0] ?? null,
      mediaUrls: localPreviewUrls,
      durationSeconds: params.durationSeconds ?? null,
      marketItemId: pinnedMarketItem?.id ?? null,
      isRead: false,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const formData = new FormData();
      formData.append('type', params.type);
      if (params.caption) formData.append('content', params.caption);
      if (pinnedMarketItem?.id) formData.append('marketItemId', pinnedMarketItem.id);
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
        url: `/api/messages/${encodeURIComponent(selectedPartner.id)}`,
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
      setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
    } catch {
      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError('Network error. Please try again.');
    }
  }

  if (!selectedPartner) {
    const hasSearch = searchQuery.trim().length > 0;

    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          {canGoBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">Messages</h1>
        </div>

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
                          setSelectedPartner(result);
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
          {loadingThreads ? (
            <p className="py-10 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
              Loading messages...
            </p>
          ) : error ? (
            <div role="alert" className="py-10 px-6 text-center space-y-3">
              <p className="text-sm font-semibold text-red-600">{error}</p>
              <button
                type="button"
                onClick={() => loadThreads()}
                className="min-h-[40px] px-4 rounded-xl bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : threads.length === 0 ? (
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
            <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
              {threads.map((thread) => (
                <SwipeableThreadRow
                  key={thread.user.id}
                  thread={thread}
                  currentUserId={currentUser.id}
                  isSwipedOpen={swipedThreadId === thread.user.id}
                  onSetSwipedOpen={(open) =>
                    setSwipedThreadId(open ? thread.user.id : null)
                  }
                  onOpenThread={() => setSelectedPartner(thread.user)}
                  onOpenProfile={() => onOpenProfile(thread.user.id)}
                  onRequestDelete={() => setConfirmDeleteUser(thread.user)}
                />
              ))}
            </div>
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

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] flex flex-col h-[calc(100vh-132px)] lg:h-[calc(100vh-110px)] min-h-[440px] overflow-hidden">
      {/* Chat Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={() => {
            if (initialPartner) {
              onBack();
            } else {
              setSelectedPartner(null);
              setPinnedMarketItem(null);
              loadThreads();
            }
          }}
          aria-label="Back to messages"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>

        <Avatar
          src={selectedPartner.profilePhoto}
          alt={selectedPartner.fullName}
          size="md"
          onClick={() => onOpenProfile(selectedPartner.id)}
        />

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpenProfile(selectedPartner.id)}
            className="block text-left text-sm font-bold text-[#111111] dark:text-white hover:underline truncate cursor-pointer"
          >
            {selectedPartner.fullName}
          </button>
          <button
            type="button"
            onClick={() => onOpenProfile(selectedPartner.id)}
            className="block text-left text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] hover:underline truncate cursor-pointer"
          >
            @{selectedPartner.nickname}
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
                <img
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
            pinnedMarketItem.orders &&
            pinnedMarketItem.orders
              .filter((o) => o.status === 'pending' && o.buyerId === selectedPartner.id)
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
                      {req.plan === '3_days' ? '3 Days - N1,000' : '7 Days - N2,000'})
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
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 bg-[#FAF8FF] dark:bg-[#0D0B14]">
        {loadingMessages ? (
          <p className="py-8 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            Loading chat...
          </p>
        ) : error && messages.length === 0 ? (
          <p role="alert" className="py-8 text-center text-sm font-semibold text-red-600">
            {error}
          </p>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            No messages yet. Say hello to @{selectedPartner.nickname}.
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === currentUser.id;
            const photoList =
              m.type === 'photo'
                ? m.mediaUrls && m.mediaUrls.length > 0
                  ? m.mediaUrls
                  : m.mediaUrl
                    ? [m.mediaUrl]
                    : []
                : [];

            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm break-words shadow-xs ${
                    mine
                      ? 'bg-[#6D28D9] text-white rounded-br-xs'
                      : 'bg-white dark:bg-[#27272A] text-[#111111] dark:text-white border border-[#EDE9FE] dark:border-[#3F3F46] rounded-bl-xs'
                  }`}
                >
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

                  {m.content && <p className="whitespace-pre-wrap leading-snug">{m.content}</p>}

                  {/* Time + Sending/Delivered State */}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#5B4B75] dark:text-zinc-300'
                    }`}
                  >
                    <span>{formatClockTime(m.createdAt)}</span>
                    {mine && (
                      <span className="inline-flex items-center gap-0.5">
                        {m.deliveryStatus === 'sending' ? (
                          <>
                            <Clock size={11} />
                            <span>Sending...</span>
                          </>
                        ) : (
                          <>
                            <CheckCheck size={12} />
                            <span>Delivered</span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {error && messages.length > 0 && (
        <p role="alert" className="px-4 py-1.5 text-xs font-medium text-red-600 bg-[#FAF8FF] dark:bg-[#161221]">
          {error}
        </p>
      )}

      {/* Rich Media Chat Composer */}
      <ChatComposer
        placeholder={`Message @${selectedPartner.nickname}...`}
        onSendText={handleSendText}
        onSendMedia={handleSendMedia}
      />

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </section>
  );
}
