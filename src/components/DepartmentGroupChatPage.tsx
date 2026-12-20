import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCheck, Clock, Phone, RefreshCw, Users, Video } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type {
  DepartmentGroupMessage,
  DepartmentGroupSummary,
  User,
} from '../types';
import {
  callEngine,
  type CallType,
  type OngoingGroupCallBanner,
} from '../utils/callEngine';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  loadCachedGroup,
  loadCachedGroupMessages,
  saveCachedGroup,
  saveCachedGroupMessages,
} from '../utils/network';
import {
  formatChatDateSeparator,
  formatClockTime,
  getLocalDateKey,
  getMsUntilNextLocalMidnight,
} from '../utils/time';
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

interface DepartmentGroupChatPageProps {
  currentUser: User;
  token: string;
  onBack: () => void;
  onOpenGroupInfo: () => void;
  onOpenProfile: (userId: string) => void;
}

export function DepartmentGroupChatPage({
  currentUser,
  token,
  onBack,
  onOpenGroupInfo,
  onOpenProfile,
}: DepartmentGroupChatPageProps) {
  const [group, setGroup] = useState<DepartmentGroupSummary | null>(null);
  const [messages, setMessages] = useState<DepartmentGroupMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [oldestCursor, setOldestCursor] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [slowNotice, setSlowNotice] = useState(false);
  const [error, setError] = useState('');
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [actionMessage, setActionMessage] = useState<DepartmentGroupMessage | null>(null);
  const [replyingToMsg, setReplyingToMsg] = useState<DepartmentGroupMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<DepartmentGroupMessage | null>(null);
  const [editMsgBusy, setEditMsgBusy] = useState(false);
  const [confirmDeleteMsg, setConfirmDeleteMsg] = useState<DepartmentGroupMessage | null>(null);
  const [deleteMsgBusy, setDeleteMsgBusy] = useState(false);
  const [startingGroupCall, setStartingGroupCall] = useState<CallType | null>(null);
  const [ongoingGroupCall, setOngoingGroupCall] = useState<OngoingGroupCallBanner | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollActionRef = useRef<'bottom' | 'preserve' | 'none'>('none');
  const prevScrollHeightRef = useRef<number>(0);
  const prevScrollTopRef = useRef<number>(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const messagesLengthRef = useRef(0);
  messagesLengthRef.current = messages.length;
  const groupKey = `${currentUser.department}::${currentUser.level}`;
  const groupTypingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimersRef = useRef<Record<string, number>>({});
  const [typingMembers, setTypingMembers] = useState<Record<string, string>>({});
  const [todayKey, setTodayKey] = useState<string>(() => getLocalDateKey(Date.now()));

  // Automatically roll over "Today" / "Yesterday" pills at local midnight without refresh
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

  const markMemberTyping = useCallback(
    (userId: string, name: string, isTyping: boolean) => {
      if (!userId || userId === currentUser.id) return;
      const existing = typingTimersRef.current[userId];
      if (existing) {
        window.clearTimeout(existing);
        delete typingTimersRef.current[userId];
      }
      if (!isTyping) {
        setTypingMembers((prev) => {
          if (!(userId in prev)) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
        return;
      }
      const firstName = (name || 'Someone').trim().split(/\s+/)[0] || 'Someone';
      setTypingMembers((prev) => ({ ...prev, [userId]: firstName }));
      typingTimersRef.current[userId] = window.setTimeout(() => {
        delete typingTimersRef.current[userId];
        setTypingMembers((prev) => {
          if (!(userId in prev)) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
      }, 3500);
    },
    [currentUser.id],
  );

  // Real-time typing indicator channel for this departmental group chat
  useEffect(() => {
    const channel = supabase
      .channel(`dept-group-typing-${groupKey}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'group:typing' }, ({ payload }) => {
        const p = payload as { userId?: string; name?: string; typing?: boolean } | null;
        if (!p?.userId) return;
        markMemberTyping(p.userId, p.name || 'Someone', Boolean(p.typing));
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          groupTypingChannelRef.current = channel;
        }
      });

    return () => {
      if (groupTypingChannelRef.current === channel) {
        groupTypingChannelRef.current = null;
      }
      Object.values(typingTimersRef.current).forEach((t) => window.clearTimeout(t));
      typingTimersRef.current = {};
      void supabase.removeChannel(channel);
    };
  }, [groupKey, markMemberTyping]);

  const sendGroupTypingBroadcast = useCallback(
    (isTyping: boolean) => {
      if (!groupTypingChannelRef.current) return;
      void groupTypingChannelRef.current
        .send({
          type: 'broadcast',
          event: 'group:typing',
          payload: {
            userId: currentUser.id,
            name: currentUser.fullName,
            typing: isTyping,
            sentAt: Date.now(),
          },
        })
        .catch(() => {});
    },
    [currentUser.fullName, currentUser.id],
  );

  const typingNames = Object.values(typingMembers);
  const groupTypingLabel =
    typingNames.length === 0
      ? ''
      : typingNames.length === 1
        ? `${typingNames[0]} is typing...`
        : `${typingNames.length} people are typing...`;

  useEffect(() => {
    void loadCachedGroup(currentUser.id).then((cached) => {
      if (
        cached &&
        cached.department === currentUser.department &&
        cached.level === currentUser.level &&
        cached.isMember === !currentUser.departmentUnlocked
      ) {
        setGroup(cached);
      }
    });
    void loadCachedGroupMessages<DepartmentGroupMessage>(currentUser.id, groupKey).then(
      (cachedMsgs) => {
        if (cachedMsgs && cachedMsgs.messages.length > 0 && !currentUser.departmentUnlocked) {
          if (cachedMsgs.group) setGroup(cachedMsgs.group);
          scrollActionRef.current = 'bottom';
          setMessages(cachedMsgs.messages);
          setHasMoreMessages(Boolean(cachedMsgs.hasMore));
          setOldestCursor(cachedMsgs.oldestCursor ?? null);
          setLoading(false);
        }
      },
    );
  }, [currentUser.department, currentUser.departmentUnlocked, currentUser.id, currentUser.level, groupKey]);

  const loadMessages = useCallback(
    async (silent = false) => {
      const hasExisting = messagesLengthRef.current > 0;
      if (!silent && !hasExisting) {
        setLoading(true);
      }
      let slowTimer = 0;
      if (!silent && hasExisting) {
        slowTimer = window.setTimeout(() => setSlowNotice(true), 4000);
      }
      try {
        const res = await fetchWithTimeout(
          '/api/department-group/messages?limit=30',
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            if (messagesLengthRef.current > 0) {
              setSlowNotice(true);
            } else {
              setError(
                typeof navigator !== 'undefined' && navigator.onLine === false
                  ? 'No internet. Tap to retry when online.'
                  : typeof data.error === 'string'
                    ? data.error
                    : 'Could not load group chat. Tap to retry.',
              );
            }
          }
          return;
        }
        setSlowNotice(false);
        setError('');
        let nextGroup: DepartmentGroupSummary | null = null;
        if (data.group) {
          nextGroup = data.group as DepartmentGroupSummary;
          setGroup(nextGroup);
          void saveCachedGroup(currentUser.id, nextGroup);
        }
        const serverMessages = Array.isArray(data.messages)
          ? (data.messages as DepartmentGroupMessage[])
          : [];
        const more = Boolean(data.hasMore);
        const cursor = typeof data.oldestCursor === 'number' ? data.oldestCursor : null;

        if (!silent) {
          setHasMoreMessages(more);
          setOldestCursor(cursor);
          scrollActionRef.current = 'bottom';
          setMessages((prev) => {
            const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
            return [...serverMessages, ...pendingLocal];
          });
        } else {
          const el = containerRef.current;
          const nearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 140 : true;
          setMessages((prev) => {
            const serverIds = new Set(serverMessages.map((m) => m.id));
            const minServerTs = serverMessages[0]?.createdAt ?? Number.MAX_SAFE_INTEGER;
            const olderLoaded = prev.filter(
              (m) =>
                m.deliveryStatus !== 'sending' &&
                !serverIds.has(m.id) &&
                m.createdAt < minServerTs,
            );
            const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
            const next = [...olderLoaded, ...serverMessages, ...pendingLocal];
            if (next.length > prev.length && nearBottom) {
              scrollActionRef.current = 'bottom';
            }
            return next;
          });
        }

        void saveCachedGroupMessages(
          currentUser.id,
          nextGroup?.groupKey || groupKey,
          nextGroup,
          serverMessages,
          more,
          cursor,
        );
      } catch (err) {
        if (!silent) {
          if (messagesLengthRef.current > 0) {
            setSlowNotice(true);
          } else {
            setError(
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'No internet. Tap to retry when online.'
                : err instanceof Error
                  ? `${err.message} Tap to retry.`
                  : 'Network error. Could not load group chat. Tap to retry.',
            );
          }
        }
      } finally {
        window.clearTimeout(slowTimer);
        if (!silent) setLoading(false);
      }
    },
    [currentUser.id, groupKey, token],
  );

  const loadOlderMessages = useCallback(async () => {
    if (loadingOlder || !hasMoreMessages || !oldestCursor) return;
    const el = containerRef.current;
    if (el) {
      prevScrollHeightRef.current = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
    }
    setLoadingOlder(true);
    try {
      const res = await fetchWithTimeout(
        `/api/department-group/messages?limit=30&before=${oldestCursor}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const olderMsgs = Array.isArray(data.messages)
        ? (data.messages as DepartmentGroupMessage[])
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
      // Non-blocking older fetch
    } finally {
      setLoadingOlder(false);
    }
  }, [hasMoreMessages, loadingOlder, oldestCursor, token]);

  useEffect(() => {
    void loadMessages(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void loadMessages(true);
    }, 12000);
    const handleOnline = () => {
      void loadMessages(messagesLengthRef.current > 0);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.id, groupKey, token]);

  // Listen for ongoing calls in this exact departmental group
  useEffect(() => {
    return callEngine.subscribeGroupBanner((banner) => {
      if (banner && banner.groupKey === groupKey) {
        setOngoingGroupCall(banner);
      } else {
        setOngoingGroupCall(null);
      }
    });
  }, [groupKey]);

  // Listen for live group call log message updates (calling -> connected -> ended / missed)
  useEffect(() => {
    const handleCallLogUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        mode?: string;
        groupKey?: string | null;
        message?: DepartmentGroupMessage;
      }>).detail;
      if (!detail || detail.mode !== 'group' || detail.groupKey !== groupKey) {
        return;
      }
      if (!detail.message) {
        window.setTimeout(() => {
          void loadMessages(true);
        }, 450);
        return;
      }
      const incoming: DepartmentGroupMessage = {
        ...detail.message,
        deliveryStatus: 'delivered',
      };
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
    };
    window.addEventListener('kenpoly:call-log-updated', handleCallLogUpdate);
    return () => window.removeEventListener('kenpoly:call-log-updated', handleCallLogUpdate);
  }, [groupKey, loadMessages]);

  // Real-time Supabase subscription for instant departmental group messages, edits, and deletes
  useEffect(() => {
    if (!groupKey || currentUser.departmentUnlocked) return;
    let active = true;
    const channel = supabase
      .channel(`dept-group-${groupKey}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'group_messages' },
        (payload) => {
          if (!active) return;
          const row = (
            payload.eventType === 'DELETE' ? payload.old : payload.new
          ) as Record<string, unknown> | null;
          if (!row) return;
          const rowGroupKey = typeof row.group_key === 'string' ? row.group_key : '';
          const rowId = typeof row.id === 'string' ? row.id : '';
          if (!rowId) return;

          if (payload.eventType === 'DELETE') {
            setMessages((prev) => prev.filter((m) => m.id !== rowId));
            return;
          }
          if (rowGroupKey && rowGroupKey !== groupKey) return;

          void (async () => {
            try {
              const res = await fetchWithTimeout(
                `/api/department-group/messages/single/${encodeURIComponent(rowId)}`,
                { headers: { Authorization: `Bearer ${token}` } },
                DEFAULT_FETCH_TIMEOUT_MS,
              );
              const data = await res.json().catch(() => ({}));
              if (!active || !res.ok || !data.message) return;
              const hydrated: DepartmentGroupMessage = {
                ...(data.message as DepartmentGroupMessage),
                deliveryStatus: 'delivered',
              };
              const el = containerRef.current;
              const nearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 140 : true;
              setMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === hydrated.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = hydrated;
                  return next;
                }
                const optimisticMatch =
                  hydrated.senderId === currentUser.id &&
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
                return [...prev, hydrated];
              });
            } catch {
              // Fall back cleanly to background sync
            }
          })();
        },
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUser.departmentUnlocked, currentUser.id, groupKey, token]);

  useLayoutEffect(() => {
    const action = scrollActionRef.current;
    if (action === 'none') return;
    scrollActionRef.current = 'none';
    if (action === 'preserve') {
      const el = containerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight - prevScrollHeightRef.current + prevScrollTopRef.current;
      }
      return;
    }
    if (action === 'bottom') {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages]);

  function startBubblePress(msg: DepartmentGroupMessage, clientX: number, clientY: number) {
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
    if (!editingMsg || editMsgBusy) return;
    setEditMsgBusy(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/department-group/messages/${encodeURIComponent(editingMsg.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ content: nextText }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.message) {
        setError(typeof data.error === 'string' ? data.error : 'Could not edit message.');
        return;
      }
      const updated: DepartmentGroupMessage = {
        ...(data.message as DepartmentGroupMessage),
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
    if (!confirmDeleteMsg || deleteMsgBusy) return;
    setDeleteMsgBusy(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        `/api/department-group/messages/${encodeURIComponent(confirmDeleteMsg.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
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
                ...(data.message ? (data.message as DepartmentGroupMessage) : m),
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
    sendGroupTypingBroadcast(false);
    const replySnapshot = replyingToMsg;
    setReplyingToMsg(null);
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const optimistic: DepartmentGroupMessage = {
      id: tempId,
      groupKey: group?.groupKey || `${currentUser.department}::${currentUser.level}`,
      senderId: currentUser.id,
      type: 'text',
      content: text,
      mediaUrl: null,
      mediaUrls: [],
      durationSeconds: null,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      replyTo: replySnapshot
        ? {
            id: replySnapshot.id,
            senderId: replySnapshot.senderId,
            senderName: replySnapshot.sender.fullName,
            type: replySnapshot.type,
            content: replySnapshot.content || 'Media message',
          }
        : null,
      sender: {
        id: currentUser.id,
        fullName: currentUser.fullName,
        nickname: currentUser.nickname,
        department: currentUser.department,
        level: currentUser.level,
        profilePhoto: currentUser.profilePhoto,
        isOwner: currentUser.isOwner,
      },
    };
    scrollActionRef.current = 'bottom';
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const res = await fetchWithTimeout(
        '/api/department-group/messages',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            type: 'text',
            content: text,
            replyToMessageId: replySnapshot?.id ?? null,
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.message) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setError(typeof data.error === 'string' ? data.error : 'Could not send message.');
        return;
      }
      const saved: DepartmentGroupMessage = {
        ...(data.message as DepartmentGroupMessage),
        deliveryStatus: 'delivered',
      };
      setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : 'Network error. Could not send message.');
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
    const replySnapshot = replyingToMsg;
    setReplyingToMsg(null);
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const localPreviewUrls = params.files.map((f) => URL.createObjectURL(f));
    const optimistic: DepartmentGroupMessage = {
      id: tempId,
      groupKey: group?.groupKey || `${currentUser.department}::${currentUser.level}`,
      senderId: currentUser.id,
      type: params.type,
      content: params.caption || '',
      mediaUrl: localPreviewUrls[0] ?? null,
      mediaUrls: localPreviewUrls,
      durationSeconds: params.durationSeconds ?? null,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      replyTo: replySnapshot
        ? {
            id: replySnapshot.id,
            senderId: replySnapshot.senderId,
            senderName: replySnapshot.sender.fullName,
            type: replySnapshot.type,
            content: replySnapshot.content || 'Media message',
          }
        : null,
      sender: {
        id: currentUser.id,
        fullName: currentUser.fullName,
        nickname: currentUser.nickname,
        department: currentUser.department,
        level: currentUser.level,
        profilePhoto: currentUser.profilePhoto,
        isOwner: currentUser.isOwner,
      },
    };
    scrollActionRef.current = 'bottom';
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      const formData = new FormData();
      formData.append('type', params.type);
      if (params.caption) formData.append('content', params.caption);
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
        message?: DepartmentGroupMessage;
        error?: string;
      }>({
        url: '/api/department-group/messages',
        token,
        formData,
        onProgress: params.onProgress,
      });

      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      if (!ok || !data.message) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setError(typeof data?.error === 'string' ? data.error : 'Could not send media.');
        return;
      }

      const saved: DepartmentGroupMessage = {
        ...data.message,
        deliveryStatus: 'delivered',
      };
      setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
    } catch (err) {
      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : 'Network error. Could not send media.');
    }
  }

  async function handleStartGroupCall(callType: CallType) {
    if (startingGroupCall) return;
    setStartingGroupCall(callType);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/department-group/call-targets',
        { headers: { Authorization: `Bearer ${token}` } },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not start group call.',
        );
        return;
      }
      const memberIds = Array.isArray(data.memberIds) ? (data.memberIds as string[]) : [];
      const targetGroupKey = typeof data.groupKey === 'string' ? data.groupKey : groupKey;
      const targetGroupName = typeof data.groupName === 'string' ? data.groupName : groupTitle;
      await callEngine.startGroupCall({
        groupKey: targetGroupKey,
        groupName: targetGroupName,
        memberIds,
        callType,
      });
    } catch {
      setError('Could not start group call. Please check your connection.');
    } finally {
      setStartingGroupCall(null);
    }
  }

  const groupTitle = group?.name || `${currentUser.department} - ${currentUser.level}`;
  const memberCountLabel = group
    ? `${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'}`
    : '1 member';

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] flex flex-col h-[calc(100vh-132px)] lg:h-[calc(100vh-110px)] min-h-[440px] overflow-hidden">
      {/* Group Header — strictly opens Group Info + Audio/Video Group Call */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 px-3 sm:px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Explore"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>

        <button
          type="button"
          onClick={onOpenGroupInfo}
          aria-label={`Open ${groupTitle} Group Info`}
          className="flex-1 min-w-0 flex items-center gap-3 text-left rounded-xl py-1 px-1 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1730] transition-colors cursor-pointer"
        >
          {group?.groupPhoto ? (
            <ProgressiveImage
              src={group.groupPhoto}
              alt={groupTitle}
              className="w-11 h-11 rounded-full object-cover border border-[#DDD6FE] dark:border-[#34294D] shrink-0"
            />
          ) : (
            <div className="w-11 h-11 rounded-full bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
              <Users size={20} />
            </div>
          )}

          <div className="flex-1 min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold text-[#111111] dark:text-white truncate">
              {groupTitle}
            </h1>
            <p
              className={`text-xs truncate tabular-nums ${
                groupTypingLabel
                  ? 'font-semibold italic text-[#A855F7]'
                  : 'font-medium text-[#6D28D9] dark:text-[#C4B5FD]'
              }`}
            >
              {groupTypingLabel || memberCountLabel}
            </p>
          </div>
        </button>

        {/* Departmental Group Audio & Video Call Buttons */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={startingGroupCall !== null || Boolean(error && messages.length === 0)}
            onClick={() => void handleStartGroupCall('audio')}
            aria-label={`Group audio call ${groupTitle}`}
            title="Group audio call"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 cursor-pointer"
          >
            <Phone size={19} />
          </button>
          <button
            type="button"
            disabled={startingGroupCall !== null || Boolean(error && messages.length === 0)}
            onClick={() => void handleStartGroupCall('video')}
            aria-label={`Group video call ${groupTitle}`}
            title="Group video call"
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] disabled:opacity-40 cursor-pointer"
          >
            <Video size={20} />
          </button>
        </div>
      </div>

      {/* Ongoing Departmental Group Call Banner */}
      {ongoingGroupCall && (
        <button
          type="button"
          onClick={() => void callEngine.joinOngoingGroupCall(ongoingGroupCall)}
          className="px-4 py-2.5 bg-[#7C3AED] hover:bg-[#6D28D9] text-white flex items-center justify-between gap-3 text-left transition-colors shrink-0 cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            {ongoingGroupCall.callType === 'video' ? (
              <Video size={16} className="shrink-0" />
            ) : (
              <Phone size={16} className="shrink-0" />
            )}
            <span className="text-xs font-bold truncate">
              Ongoing group {ongoingGroupCall.callType} call · Started by{' '}
              {ongoingGroupCall.startedBy.fullName}
            </span>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-white text-[#7C3AED] text-[11px] font-bold shrink-0">
            Join
          </span>
        </button>
      )}

      {/* Messages Canvas (Newest at Bottom) */}
      <div
        ref={containerRef}
        onScroll={(e) => {
          if (e.currentTarget.scrollTop < 60 && hasMoreMessages && !loadingOlder && !loading) {
            void loadOlderMessages();
          }
        }}
        className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 bg-[#FAF8FF] dark:bg-[#0D0B14]"
      >
        {hasMoreMessages && !loading && (
          <div className="text-center pb-1">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void loadOlderMessages()}
              className="min-h-[34px] px-4 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
            >
              {loadingOlder ? 'Loading older...' : 'Load older messages'}
            </button>
          </div>
        )}
        {slowNotice && messages.length > 0 && (
          <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#2C2342] flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-[#5B21B6] dark:text-[#C4B5FD]">
              Slow network, showing saved messages...
            </p>
            <button
              type="button"
              onClick={() => void loadMessages(false)}
              className="text-[11px] font-bold text-[#4C1D95] dark:text-[#C4B5FD] hover:underline shrink-0 cursor-pointer"
            >
              Refresh
            </button>
          </div>
        )}
        {loading && messages.length === 0 ? (
          <div className="py-3 space-y-3" aria-label="Loading group chat">
            <div className="flex justify-start">
              <div className="h-12 w-52 rounded-2xl rounded-bl-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
            <div className="flex justify-end">
              <div className="h-12 w-48 rounded-2xl rounded-br-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
            <div className="flex justify-start">
              <div className="h-10 w-40 rounded-2xl rounded-bl-xs bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            </div>
          </div>
        ) : error && messages.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-3">
            <p role="alert" className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              {error}
            </p>
            <button
              type="button"
              onClick={() => loadMessages(false)}
              className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        ) : !loading && !error && messages.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <Users size={30} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
            <p className="text-sm font-semibold text-[#111111] dark:text-white">
              Welcome to {groupTitle}
            </p>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              No messages yet. Send a text, voice note, photos, or video to your classmates.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const mine = m.senderId === currentUser.id;
            const currentDateKey = getLocalDateKey(m.createdAt);
            const prevDateKey = idx > 0 ? getLocalDateKey(messages[idx - 1].createdAt) : null;
            const showDatePill = currentDateKey !== prevDateKey;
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
                <div
                  className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}
                >
                {!mine && (
                  <div className="shrink-0 mb-1">
                    <Avatar
                      src={m.sender.profilePhoto}
                      alt={m.sender.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(m.sender.id)}
                    />
                  </div>
                )}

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
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm break-words shadow-xs select-none ${
                    mine
                      ? 'bg-[#6D28D9] text-white rounded-br-xs'
                      : 'bg-white dark:bg-[#27272A] text-[#111111] dark:text-white border border-[#EDE9FE] dark:border-[#3F3F46] rounded-bl-xs'
                  }`}
                >
                  {/* Sender Name inside bubble */}
                  <button
                    type="button"
                    onClick={() => onOpenProfile(m.sender.id)}
                    className={`inline-flex items-center gap-1 text-left text-xs font-bold mb-1 hover:underline cursor-pointer ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#6D28D9] dark:text-[#C4B5FD]'
                    }`}
                  >
                    <span>{mine ? currentUser.fullName : m.sender.fullName}</span>
                  </button>

                  {m.isDeleted ? (
                    <p className="italic opacity-80">This message was deleted</p>
                  ) : (
                    <>
                      {m.replyTo && (
                        <div
                          className={`mb-2 pl-2.5 border-l-2 rounded-r-lg py-1 pr-2 text-xs ${
                            mine
                              ? 'border-white/75 bg-white/15 text-white'
                              : 'border-[#6D28D9] dark:border-[#A78BFA] bg-[#FAF8FF] dark:bg-[#1E182D] text-[#4B4458] dark:text-[#D0C7E2]'
                          }`}
                        >
                          <p className="font-bold text-[11px] truncate">{m.replyTo.senderName}</p>
                          <p className="truncate opacity-90">{m.replyTo.content}</p>
                        </div>
                      )}

                      {/* Media Content */}
                      {photoList.length > 0 && (
                        <div className="mb-1.5">
                          <SwipeablePhotoGallery
                            images={photoList}
                            altPrefix={m.content || 'Group chat photo'}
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
                          onCallBack={(callType) => void handleStartGroupCall(callType)}
                        />
                      ) : (
                        m.content && <p className="whitespace-pre-wrap leading-snug">{m.content}</p>
                      )}
                    </>
                  )}

                  {/* Time + Edited + Delivery state */}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#5B4B75] dark:text-zinc-300'
                    }`}
                  >
                    {m.editedAt && !m.isDeleted && <span>Edited ·</span>}
                    <span>{formatClockTime(m.createdAt)}</span>
                    {mine && !m.isDeleted && (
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

                {mine && (
                  <div className="shrink-0 mb-1">
                    <Avatar
                      src={currentUser.profilePhoto}
                      alt={currentUser.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(currentUser.id)}
                    />
                  </div>
                )}
              </div>
              </Fragment>
            );
          })
        )}
        {groupTypingLabel && (
          <div className="flex justify-start" aria-live="polite" aria-label={groupTypingLabel}>
            <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-xs px-3.5 py-2.5 bg-white dark:bg-[#1F1F23] border border-[#EDE9FE] dark:border-[#2A2A30] shadow-xs">
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce [animation-delay:-0.2s]" />
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce [animation-delay:-0.1s]" />
              <span className="w-2 h-2 rounded-full bg-[#A855F7] animate-bounce" />
              <span className="ml-1.5 text-xs font-medium italic text-[#7C3AED] dark:text-[#C4B5FD]">
                {groupTypingLabel}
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

      {/* WhatsApp-style Composer OR Edit Bar */}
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
              senderName={replyingToMsg.sender.fullName}
              previewText={replyingToMsg.content || 'Media message'}
              onCancel={() => setReplyingToMsg(null)}
            />
          )}
          <ChatComposer
            placeholder={`Message ${groupTitle}...`}
            disabled={Boolean(error && messages.length === 0)}
            onTypingChange={sendGroupTypingBroadcast}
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
          actionMessage &&
            !actionMessage.isDeleted &&
            actionMessage.senderId === currentUser.id,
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
