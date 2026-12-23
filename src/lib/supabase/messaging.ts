import type {
  CallMessageMeta,
  CallMessageStatus,
  ChatMessageType,
  MessageReplyPreview,
  NotificationItem,
  NotificationType,
  StatusReplyPreview,
} from '../../types';
import { formatDuration } from '../../utils/time';
import {
  SUPABASE_URL,
  generateUuid,
  isImageFile,
  isImageMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  MSG_META_KEY,
  applyArtistBadgeToUserSummary,
  clearHomeAnnouncement,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getActiveHomeAnnouncement,
  getArtistBadgesMap,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  getMetaStoreJson,
  isBlockedEitherWay,
  jsonResponse,
  listHydratedAppSuggestions,
  parseMediaUrls,
  parseRequestBody,
  saveAppSuggestion,
  saveHomeAnnouncement,
  setMetaStoreJson,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';
import { getHydratedMarketplaceItemById } from './marketplace';

interface StoredMessageMetaEntry {
  editedAt?: number;
  isDeleted?: boolean;
  replyTo?: MessageReplyPreview | null;
  callMeta?: CallMessageMeta | null;
  statusReply?: StatusReplyPreview | null;
}

export interface MsgMetaStore {
  dm: Record<string, StoredMessageMetaEntry>;
  group: Record<string, StoredMessageMetaEntry>;
}

export function formatCallLogMessageContent(
  callType: 'audio' | 'video',
  status: CallMessageStatus,
  durationSeconds?: number | null,
  _isGroup = false,
): string {
  const label = callType === 'video' ? 'Video Call' : 'Audio Call';
  if (status === 'calling') return `${label} • Calling...`;
  if (status === 'connected') return `Ongoing ${label}`;
  if (status === 'missed' || status === 'declined') return `Missed ${label}`;
  if (typeof durationSeconds === 'number' && durationSeconds > 0) {
    return `${label} • ${formatDuration(durationSeconds)}`;
  }
  return `${label} • Ended`;
}

export async function getMsgMetaStore(): Promise<MsgMetaStore> {
  const raw = await getMetaStoreJson<Partial<MsgMetaStore>>(MSG_META_KEY, {});
  return {
    dm: raw.dm && typeof raw.dm === 'object' ? raw.dm : {},
    group: raw.group && typeof raw.group === 'object' ? raw.group : {},
  };
}

async function dispatchDueEventRemindersForUser(userId: string): Promise<void> {
  try {
    const now = Date.now();
    const { data: rsvps } = await supabase
      .from('event_rsvps')
      .select('event_id')
      .eq('user_id', userId)
      .eq('status', 'going');
    if (!Array.isArray(rsvps) || rsvps.length === 0) return;

    const eventIds = rsvps.map((r: { event_id: string }) => r.event_id);
    const { data: events } = await supabase
      .from('events')
      .select('id, title, event_at')
      .in('id', eventIds)
      .gte('event_at', now)
      .lte('event_at', now + 24 * 60 * 60 * 1000);
    if (!Array.isArray(events) || events.length === 0) return;

    const { data: existingNotifs } = await supabase
      .from('notifications')
      .select('entity_id')
      .eq('user_id', userId)
      .eq('type', 'event_reminder')
      .in('entity_id', eventIds);

    const alreadyNotified = new Set(
      (Array.isArray(existingNotifs) ? existingNotifs : []).map(
        (n: { entity_id: string | null }) => n.entity_id || '',
      ),
    );

    for (const ev of events as Array<{ id: string; title: string; event_at: number }>) {
      if (alreadyNotified.has(ev.id)) continue;
      const hoursLeft = Math.max(1, Math.round((Number(ev.event_at) - now) / (60 * 60 * 1000)));
      await createNotification({
        userId,
        actorId: null,
        type: 'event_reminder',
        entityId: ev.id,
        messageText: `Reminder: "${ev.title}" starts in ${hoursLeft} ${hoursLeft === 1 ? 'hour' : 'hours'}`,
      });
    }
  } catch {
    // Non-blocking reminder dispatch
  }
}

export async function handleMessagingRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/messages/unread-count' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const { data } = await supabase
      .from('messages')
      .select('id, sender_id, created_at')
      .eq('receiver_id', currentUserId)
      .neq('sender_id', currentUserId)
      .eq('is_read', false)
      .eq('deleted_for_receiver', false);

    const unreadRows = (
      Array.isArray(data)
        ? (data as Array<{ id: string; sender_id: string; created_at: number }>)
        : []
    ).filter((r) => r.sender_id !== currentUserId && !blockedSet.has(r.sender_id));

    if (unreadRows.length === 0) {
      return jsonResponse({ count: 0 });
    }

    const senderIds = Array.from(new Set(unreadRows.map((r) => r.sender_id)));
    const { data: sentRows } = await supabase
      .from('messages')
      .select('receiver_id, created_at')
      .eq('sender_id', currentUserId)
      .in('receiver_id', senderIds)
      .eq('deleted_for_sender', false)
      .order('created_at', { ascending: false })
      .limit(200);

    const latestSentAtByPartner = new Map<string, number>();
    for (const s of Array.isArray(sentRows)
      ? (sentRows as Array<{ receiver_id: string; created_at: number }>)
      : []) {
      const pid = String(s.receiver_id);
      const ts = Number(s.created_at) || 0;
      const prev = latestSentAtByPartner.get(pid) ?? 0;
      if (ts > prev) latestSentAtByPartner.set(pid, ts);
    }

    const staleMsgIds: string[] = [];
    let count = 0;
    for (const r of unreadRows) {
      const lastSentAt = latestSentAtByPartner.get(r.sender_id) ?? 0;
      if (lastSentAt > 0 && Number(r.created_at) <= lastSentAt) {
        staleMsgIds.push(r.id);
      } else {
        count += 1;
      }
    }

    if (staleMsgIds.length > 0) {
      await supabase
        .from('messages')
        .update({ is_read: true })
        .in('id', staleMsgIds)
        .eq('receiver_id', currentUserId);
    }

    return jsonResponse({ count });
  }

  if (path === '/api/messages/mark-all-read' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;

    const { data: updatedRows, error: updateErr } = await supabase
      .from('messages')
      .update({ is_read: true })
      .eq('receiver_id', currentUserId)
      .eq('is_read', false)
      .select('id');

    if (updateErr) {
      return errorResponse(updateErr.message || 'Could not mark all messages as read.', 500);
    }

    return jsonResponse({
      ok: true,
      clearedCount: Array.isArray(updatedRows) ? updatedRows.length : 0,
      unreadCount: 0,
    });
  }

  if (path === '/api/presence/users' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const idsParam = (url.searchParams.get('ids') || '').trim();
    const ids = Array.from(
      new Set(
        idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ).slice(0, 60);
    if (ids.length === 0) {
      return jsonResponse({ users: {} });
    }
    const { data } = await supabase
      .from('profiles')
      .select('id, last_seen_at')
      .in('id', ids);
    const now = Date.now();
    const users: Record<string, { lastSeenAt: number; isOnline: boolean }> = {};
    for (const row of (Array.isArray(data) ? data : []) as Array<{
      id: string;
      last_seen_at?: number | null;
    }>) {
      const lastSeenAt = Number(row.last_seen_at || 0);
      users[String(row.id)] = {
        lastSeenAt,
        isOnline: lastSeenAt > 0 && now - lastSeenAt <= 2 * 60 * 1000,
      };
    }
    return jsonResponse({ users });
  }

  if (path === '/api/messages' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 40) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [{ data: sentRows }, { data: recRows }, msgMeta, badgeMap] = await Promise.all([
      supabase
        .from('messages')
        .select('id, sender_id, receiver_id, type, content, media_url, duration_seconds, is_read, created_at')
        .eq('sender_id', currentUserId)
        .eq('deleted_for_sender', false)
        .order('created_at', { ascending: false })
        .limit(150),
      supabase
        .from('messages')
        .select('id, sender_id, receiver_id, type, content, media_url, duration_seconds, is_read, created_at')
        .eq('receiver_id', currentUserId)
        .eq('deleted_for_receiver', false)
        .order('created_at', { ascending: false })
        .limit(150),
      getMsgMetaStore(),
      getArtistBadgesMap(),
    ]);

    const combined = [
      ...(Array.isArray(sentRows) ? (sentRows as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(recRows) ? (recRows as Array<Record<string, unknown>>) : []),
    ].sort((a, b) => Number(b.created_at) - Number(a.created_at));

    const latestByPartner = new Map<string, Record<string, unknown>>();
    const unreadByPartner = new Map<string, number>();
    const stalePartnersToMarkRead = new Set<string>();

    for (const r of combined) {
      const senderId = String(r.sender_id);
      const receiverId = String(r.receiver_id);
      const partnerId = senderId === currentUserId ? receiverId : senderId;
      if (blockedSet.has(partnerId)) continue;
      if (!latestByPartner.has(partnerId)) {
        const mId = String(r.id);
        const meta = msgMeta.dm[mId] || {};
        const isDeleted = Boolean(meta.isDeleted);
        latestByPartner.set(partnerId, {
          id: mId,
          senderId,
          receiverId,
          type: isDeleted ? 'text' : String(r.type || 'text'),
          content: isDeleted ? 'This message was deleted' : String(r.content || ''),
          mediaUrl: isDeleted ? null : typeof r.media_url === 'string' ? r.media_url : null,
          durationSeconds: isDeleted
            ? null
            : r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
          callMeta: isDeleted ? null : meta.callMeta ?? null,
          isRead: Boolean(r.is_read),
          editedAt: isDeleted ? null : meta.editedAt ?? null,
          isDeleted,
          createdAt: Number(r.created_at),
        });
      }
      // Explicit rule:
      // IF sender_id == current_user_id THEN unread for me stays 0
      // ELSE IF receiver_id == current_user_id AND not read -> count unread only when I am not the last sender
      if (senderId === currentUserId) {
        if (!unreadByPartner.has(partnerId)) {
          unreadByPartner.set(partnerId, 0);
        }
      } else if (receiverId === currentUserId && !r.is_read) {
        const latestMsg = latestByPartner.get(partnerId);
        if (latestMsg && String(latestMsg.senderId) === currentUserId) {
          unreadByPartner.set(partnerId, 0);
          stalePartnersToMarkRead.add(partnerId);
        } else {
          unreadByPartner.set(partnerId, (unreadByPartner.get(partnerId) || 0) + 1);
        }
      }
    }

    if (stalePartnersToMarkRead.size > 0) {
      await supabase
        .from('messages')
        .update({ is_read: true })
        .eq('receiver_id', currentUserId)
        .in('sender_id', Array.from(stalePartnersToMarkRead))
        .eq('is_read', false);
    }

    const allPartnerIds = Array.from(latestByPartner.keys());
    const totalThreads = allPartnerIds.length;
    const pagedPartnerIds = allPartnerIds.slice(offset, offset + limit);
    const hasMore = offset + pagedPartnerIds.length < totalThreads;
    if (pagedPartnerIds.length === 0) {
      return jsonResponse({ threads: [], hasMore: false, totalThreads });
    }

    const profilesMap = await fetchProfilesMap(pagedPartnerIds);
    const threads = pagedPartnerIds
      .map((pid) => {
        const partner = profilesMap.get(pid);
        const lastMessage = latestByPartner.get(pid);
        if (!partner || !lastMessage) return null;
        const unreadCount =
          String(lastMessage.senderId) === currentUserId ? 0 : unreadByPartner.get(pid) || 0;
        return {
          user: applyArtistBadgeToUserSummary(formatUserSummary(partner), badgeMap),
          lastMessage,
          unreadCount,
        };
      })
      .filter(Boolean);

    return jsonResponse({ threads, hasMore, totalThreads });
  }

  // Ensure / create deterministic DM room before opening chat page
  const roomMatch = path.match(/^\/api\/messages\/room\/([^/]+)$/);
  if (roomMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(roomMatch[1]).trim();
    if (!partnerId || partnerId === currentUserId) {
      return errorResponse('Chat not found.', 400);
    }

    const [{ data: partnerRow }, blocked, badgeMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, last_seen_at')
        .eq('id', partnerId)
        .maybeSingle(),
      isBlockedEitherWay(currentUserId, partnerId),
      getArtistBadgesMap(),
    ]);

    if (!partnerRow) return errorResponse('User not found.', 404);
    if (blocked) {
      return errorResponse('Messaging is unavailable because a block is active.', 403);
    }

    const participants = [currentUserId, partnerId].sort() as [string, string];
    const chatRoomId = `${participants[0]}__${participants[1]}`;

    const rooms = await getMetaStoreJson<
      Record<string, { chatId: string; participants: [string, string]; createdAt: number }>
    >('__meta_dm_rooms', {});
    if (!rooms[chatRoomId]) {
      rooms[chatRoomId] = {
        chatId: chatRoomId,
        participants,
        createdAt: Date.now(),
      };
      await setMetaStoreJson('__meta_dm_rooms', 'DM Chat Rooms', rooms);
    }

    return jsonResponse({
      ok: true,
      chatRoomId,
      partner: applyArtistBadgeToUserSummary(formatUserSummary(partnerRow as RawProfileRow), badgeMap),
    });
  }

  // Hydrate a single DM message (for Realtime inserts/updates without reloading full chat)
  const singleMsgFetchMatch = path.match(/^\/api\/messages\/single\/([^/]+)$/);
  if (singleMsgFetchMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const messageId = decodeURIComponent(singleMsgFetchMatch[1]);

    const [{ data: m }, msgMeta] = await Promise.all([
      supabase
        .from('messages')
        .select(
          'id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at',
        )
        .eq('id', messageId)
        .maybeSingle(),
      getMsgMetaStore(),
    ]);

    if (!m) return errorResponse('Message not found.', 404);
    const senderId = String(m.sender_id);
    const receiverId = String(m.receiver_id);
    if (senderId !== currentUserId && receiverId !== currentUserId) {
      return errorResponse('Message not found.', 404);
    }
    if (
      (senderId === currentUserId && m.deleted_for_sender) ||
      (receiverId === currentUserId && m.deleted_for_receiver)
    ) {
      return errorResponse('Message not found.', 404);
    }

    const mId = String(m.id);
    const meta = msgMeta.dm[mId] || {};
    const isDeleted = Boolean(meta.isDeleted);
    const mediaUrls = isDeleted
      ? []
      : parseMediaUrls(typeof m.media_url === 'string' ? m.media_url : null, m.media_urls);

    return jsonResponse({
      ok: true,
      message: {
        id: mId,
        senderId,
        receiverId,
        type: isDeleted ? 'text' : String(m.type || 'text'),
        content: isDeleted ? 'This message was deleted' : String(m.content || ''),
        mediaUrl: isDeleted ? null : mediaUrls[0] ?? (typeof m.media_url === 'string' ? m.media_url : null),
        mediaUrls,
        durationSeconds: isDeleted
          ? null
          : m.duration_seconds !== null && m.duration_seconds !== undefined
            ? Number(m.duration_seconds)
            : null,
        marketItemId: isDeleted
          ? null
          : typeof m.market_item_id === 'string'
            ? m.market_item_id
            : null,
        isRead: Boolean(m.is_read),
        editedAt: isDeleted ? null : meta.editedAt ?? null,
        isDeleted,
        replyTo: isDeleted ? null : meta.replyTo ?? null,
        callMeta: isDeleted ? null : meta.callMeta ?? null,
        createdAt: Number(m.created_at),
      },
    });
  }

  // Update DM Call Log Status (calling -> connected / ended / missed / declined)
  const dmCallUpdateMatch = path.match(/^\/api\/messages\/([^/]+)\/call\/([^/]+)$/);
  if (dmCallUpdateMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(dmCallUpdateMatch[1]);
    const messageId = decodeURIComponent(dmCallUpdateMatch[2]);
    const { json } = await parseRequestBody(init);

    const [{ data: msgRow }, msgMeta] = await Promise.all([
      supabase.from('messages').select('*').eq('id', messageId).maybeSingle(),
      getMsgMetaStore(),
    ]);
    if (!msgRow) return errorResponse('Call message not found.', 404);
    const rowSenderId = String(msgRow.sender_id);
    const rowReceiverId = String(msgRow.receiver_id);
    if (
      (rowSenderId !== currentUserId || rowReceiverId !== partnerId) &&
      (rowReceiverId !== currentUserId || rowSenderId !== partnerId)
    ) {
      return errorResponse('Call message not found.', 404);
    }

    const existingMeta = msgMeta.dm[messageId] || {};
    const prevCallMeta = existingMeta.callMeta;
    const rawStatus = typeof json.status === 'string' ? json.status.trim() : 'ended';
    const nextStatus: CallMessageStatus =
      rawStatus === 'calling' ||
      rawStatus === 'connected' ||
      rawStatus === 'ended' ||
      rawStatus === 'missed' ||
      rawStatus === 'declined'
        ? rawStatus
        : 'ended';
    const nextCallType: 'audio' | 'video' =
      json.callType === 'video' || prevCallMeta?.callType === 'video' ? 'video' : 'audio';
    const rawDur = Number(json.durationSeconds);
    const nextDuration =
      nextStatus === 'ended' && Number.isFinite(rawDur) && rawDur > 0
        ? Math.min(86400, Math.round(rawDur))
        : nextStatus === 'ended'
          ? prevCallMeta?.durationSeconds ?? null
          : null;

    const nextCallMeta: CallMessageMeta = {
      callId:
        typeof json.callId === 'string' && json.callId.trim()
          ? json.callId.trim()
          : prevCallMeta?.callId || messageId,
      callType: nextCallType,
      status: nextStatus,
      durationSeconds: nextDuration,
      mode: 'dm',
    };
    const nextContent = formatCallLogMessageContent(nextCallType, nextStatus, nextDuration, false);

    const updatePayload: Record<string, unknown> = {
      content: nextContent,
      duration_seconds: nextDuration,
    };
    if (nextStatus === 'connected' || nextStatus === 'ended' || nextStatus === 'declined') {
      updatePayload.is_read = true;
    }

    await supabase.from('messages').update(updatePayload).eq('id', messageId);

    msgMeta.dm[messageId] = { ...existingMeta, callMeta: nextCallMeta };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);

    if (nextStatus === 'missed' && prevCallMeta?.status !== 'missed') {
      void createNotification({
        userId: rowReceiverId,
        actorId: rowSenderId,
        type: 'missed_call',
        entityId: rowSenderId,
        messageText: `missed ${nextCallType === 'video' ? 'a video call' : 'an audio call'}`,
      });
    }

    return jsonResponse({
      ok: true,
      message: {
        id: messageId,
        senderId: rowSenderId,
        receiverId: rowReceiverId,
        type: 'call',
        content: nextContent,
        mediaUrl: null,
        mediaUrls: [],
        durationSeconds: nextDuration,
        callMeta: nextCallMeta,
        marketItemId: typeof msgRow.market_item_id === 'string' ? msgRow.market_item_id : null,
        isRead:
          nextStatus === 'connected' || nextStatus === 'ended' || nextStatus === 'declined'
            ? true
            : Boolean(msgRow.is_read),
        editedAt: null,
        isDeleted: false,
        replyTo: existingMeta.replyTo ?? null,
        createdAt: Number(msgRow.created_at),
      },
    });
  }

  // Single DM Message Edit / Delete
  const singleDmMatch = path.match(/^\/api\/messages\/([^/]+)\/([^/]+)$/);
  if (singleDmMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(singleDmMatch[1]);
    const messageId = decodeURIComponent(singleDmMatch[2]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (!content || content.length > 1000) {
      return errorResponse('Message must be 1 to 1000 characters.', 400);
    }

    const [{ data: msgRow }, msgMeta] = await Promise.all([
      supabase.from('messages').select('*').eq('id', messageId).maybeSingle(),
      getMsgMetaStore(),
    ]);
    if (!msgRow) return errorResponse('Message not found.', 404);
    if (
      (msgRow.sender_id !== currentUserId || msgRow.receiver_id !== partnerId) &&
      (msgRow.receiver_id !== currentUserId || msgRow.sender_id !== partnerId)
    ) {
      return errorResponse('Message not found.', 404);
    }
    if (msgRow.sender_id !== currentUserId) {
      return errorResponse('You can only edit your own messages.', 403);
    }
    const existingMeta = msgMeta.dm[messageId] || {};
    if (existingMeta.isDeleted) {
      return errorResponse('Deleted messages cannot be edited.', 400);
    }

    const editedAt = Date.now();
    await supabase.from('messages').update({ content }).eq('id', messageId);
    msgMeta.dm[messageId] = { ...existingMeta, editedAt };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);

    const mediaUrls = parseMediaUrls(
      typeof msgRow.media_url === 'string' ? msgRow.media_url : null,
      msgRow.media_urls,
    );
    return jsonResponse({
      ok: true,
      message: {
        id: String(msgRow.id),
        senderId: String(msgRow.sender_id),
        receiverId: String(msgRow.receiver_id),
        type: String(msgRow.type || 'text'),
        content,
        mediaUrl: mediaUrls[0] ?? (typeof msgRow.media_url === 'string' ? msgRow.media_url : null),
        mediaUrls,
        durationSeconds:
          msgRow.duration_seconds !== null && msgRow.duration_seconds !== undefined
            ? Number(msgRow.duration_seconds)
            : null,
        marketItemId: typeof msgRow.market_item_id === 'string' ? msgRow.market_item_id : null,
        isRead: Boolean(msgRow.is_read),
        editedAt,
        isDeleted: false,
        replyTo: existingMeta.replyTo ?? null,
        callMeta: existingMeta.callMeta ?? null,
        createdAt: Number(msgRow.created_at),
      },
    });
  }

  if (singleDmMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(singleDmMatch[1]);
    const messageId = decodeURIComponent(singleDmMatch[2]);

    const [{ data: msgRow }, msgMeta] = await Promise.all([
      supabase.from('messages').select('*').eq('id', messageId).maybeSingle(),
      getMsgMetaStore(),
    ]);
    if (!msgRow) return errorResponse('Message not found.', 404);
    if (
      (msgRow.sender_id !== currentUserId || msgRow.receiver_id !== partnerId) &&
      (msgRow.receiver_id !== currentUserId || msgRow.sender_id !== partnerId)
    ) {
      return errorResponse('Message not found.', 404);
    }
    if (msgRow.sender_id !== currentUserId) {
      return errorResponse('You can only delete your own messages.', 403);
    }

    const mediaToRemove = [
      typeof msgRow.media_url === 'string' ? msgRow.media_url : null,
      ...parseMediaUrls(null, msgRow.media_urls),
    ];

    await supabase
      .from('messages')
      .update({
        type: 'text',
        content: 'This message was deleted',
        media_url: null,
        media_urls: [],
        duration_seconds: null,
      })
      .eq('id', messageId);

    const prevMeta = msgMeta.dm[messageId] || {};
    msgMeta.dm[messageId] = { ...prevMeta, isDeleted: true };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);
    void removeSupabaseStorageUrls(mediaToRemove);

    return jsonResponse({
      ok: true,
      message: {
        id: String(msgRow.id),
        senderId: String(msgRow.sender_id),
        receiverId: String(msgRow.receiver_id),
        type: 'text',
        content: 'This message was deleted',
        mediaUrl: null,
        mediaUrls: [],
        durationSeconds: null,
        marketItemId: null,
        isRead: Boolean(msgRow.is_read),
        editedAt: null,
        isDeleted: true,
        replyTo: null,
        createdAt: Number(msgRow.created_at),
      },
    });
  }

  const dmMatch = path.match(/^\/api\/messages\/([^/]+)$/);
  if (dmMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(dmMatch[1]);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 30;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;
    const isSilent = url.searchParams.get('silent') === '1';

    let outQuery = supabase
      .from('messages')
      .select('id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, created_at')
      .eq('sender_id', currentUserId)
      .eq('receiver_id', partnerId)
      .eq('deleted_for_sender', false)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    let inQuery = supabase
      .from('messages')
      .select('id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, created_at')
      .eq('sender_id', partnerId)
      .eq('receiver_id', currentUserId)
      .eq('deleted_for_receiver', false)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (before !== null) {
      outQuery = outQuery.lt('created_at', before);
      inQuery = inQuery.lt('created_at', before);
    }

    const [{ data: partnerRow }, blocked, { data: outgoingRows }, { data: incomingRows }, msgMeta, badgeMap] =
      await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, last_seen_at')
          .eq('id', partnerId)
          .maybeSingle(),
        isBlockedEitherWay(currentUserId, partnerId),
        outQuery,
        inQuery,
        getMsgMetaStore(),
        getArtistBadgesMap(),
      ]);

    if (!partnerRow) return errorResponse('User not found.', 404);
    if (blocked) {
      return errorResponse('Messaging is unavailable because a block is active.', 403);
    }

    if (before === null && !isSilent) {
      const { error: markReadErr } = await supabase
        .from('messages')
        .update({ is_read: true })
        .eq('sender_id', partnerId)
        .eq('receiver_id', currentUserId)
        .eq('is_read', false)
        .eq('deleted_for_receiver', false);
      if (markReadErr) {
        console.error('Failed to mark DM messages read:', markReadErr);
      }
    }

    const mergedDesc = [
      ...(Array.isArray(outgoingRows) ? (outgoingRows as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(incomingRows) ? (incomingRows as Array<Record<string, unknown>>) : []),
    ].sort((a, b) => Number(b.created_at) - Number(a.created_at));

    const hasMore = mergedDesc.length > limit;
    const rows = mergedDesc.slice(0, limit).reverse();
    const oldestCursor = rows[0] ? Number(rows[0].created_at) || null : null;

    const requestedMarketItemId = (url.searchParams.get('marketItemId') || '').trim();
    let activeMarketItemId = requestedMarketItemId;
    if (!activeMarketItemId && before === null) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (typeof rows[i].market_item_id === 'string' && rows[i].market_item_id) {
          activeMarketItemId = rows[i].market_item_id as string;
          break;
        }
      }
    }

    let pendingBoosts: Array<Record<string, unknown>> = [];
    if (auth.user.isOwner && before === null && !isSilent) {
      const { data: bRows } = await supabase
        .from('marketplace_boost_requests')
        .select('*')
        .eq('seller_id', partnerId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false });

      if (Array.isArray(bRows) && bRows.length > 0) {
        const bItemIds = bRows.map((b: { item_id: string }) => b.item_id);
        const { data: mItems } = await supabase
          .from('marketplace_items')
          .select('id, title, price_ngn, status')
          .in('id', bItemIds);

        const itemMap = new Map(
          (Array.isArray(mItems) ? mItems : []).map((m: Record<string, unknown>) => [
            String(m.id),
            m,
          ]),
        );

        pendingBoosts = (bRows as Array<Record<string, unknown>>)
          .map((b) => {
            const it = itemMap.get(String(b.item_id));
            if (!it || it.status === 'sold') return null;
            return {
              id: String(b.id),
              itemId: String(b.item_id),
              sellerId: String(b.seller_id),
              plan: b.plan === '7_days' ? '7_days' : '3_days',
              amountNgn: Number(b.amount_ngn || 0),
              status: 'pending',
              createdAt: Number(b.created_at),
              itemTitle: String(it.title || ''),
              itemPriceNgn: Number(it.price_ngn || 0),
            };
          })
          .filter((v): v is NonNullable<typeof v> => v !== null);

        if (!activeMarketItemId && pendingBoosts[0]?.itemId) {
          activeMarketItemId = String(pendingBoosts[0].itemId);
        }
      }
    }

    const activeMarketItem =
      activeMarketItemId && before === null && !isSilent
        ? await getHydratedMarketplaceItemById(activeMarketItemId, currentUserId)
        : null;

    // Check which quoted status replies are still active vs expired/deleted
    const quotedStatusIds = new Set<string>();
    for (const m of rows) {
      const mId = String(m.id);
      const meta = msgMeta.dm[mId];
      if (!meta || meta.isDeleted || !meta.statusReply?.statusId) continue;
      quotedStatusIds.add(meta.statusReply.statusId);
    }
    const activeStatusIdSet = new Set<string>();
    if (quotedStatusIds.size > 0) {
      const now = Date.now();
      const { data: activeRows } = await supabase
        .from('statuses')
        .select('id, expires_at')
        .in('id', Array.from(quotedStatusIds))
        .gt('expires_at', now);
      if (Array.isArray(activeRows)) {
        for (const s of activeRows as Array<{ id: string; expires_at: number }>) {
          if (Number(s.expires_at) > now) activeStatusIdSet.add(String(s.id));
        }
      }
    }

    return jsonResponse({
      otherUser: applyArtistBadgeToUserSummary(formatUserSummary(partnerRow as RawProfileRow), badgeMap),
      activeMarketItem,
      pendingBoosts,
      hasMore,
      oldestCursor,
      messages: rows.map((m) => {
        const mId = String(m.id);
        const meta = msgMeta.dm[mId] || {};
        const isDeleted = Boolean(meta.isDeleted);
        const mediaUrls = isDeleted
          ? []
          : parseMediaUrls(typeof m.media_url === 'string' ? m.media_url : null, m.media_urls);
        const rawStatusReply = isDeleted ? null : meta.statusReply ?? null;
        const statusReply = rawStatusReply
          ? {
              ...rawStatusReply,
              isExpired: !activeStatusIdSet.has(rawStatusReply.statusId),
            }
          : null;
        return {
          id: mId,
          senderId: String(m.sender_id),
          receiverId: String(m.receiver_id),
          type: isDeleted ? 'text' : String(m.type || 'text'),
          content: isDeleted ? 'This message was deleted' : String(m.content || ''),
          mediaUrl: isDeleted ? null : mediaUrls[0] ?? (typeof m.media_url === 'string' ? m.media_url : null),
          mediaUrls,
          durationSeconds: isDeleted
            ? null
            : m.duration_seconds !== null && m.duration_seconds !== undefined
              ? Number(m.duration_seconds)
              : null,
          marketItemId: isDeleted
            ? null
            : typeof m.market_item_id === 'string'
              ? m.market_item_id
              : null,
          isRead:
            before === null && !isSilent && String(m.sender_id) === partnerId
              ? true
              : Boolean(m.is_read),
          editedAt: isDeleted ? null : meta.editedAt ?? null,
          isDeleted,
          replyTo: isDeleted ? null : meta.replyTo ?? null,
          callMeta: isDeleted ? null : meta.callMeta ?? null,
          statusReply,
          createdAt: Number(m.created_at),
        };
      }),
    });
  }

  if (dmMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(dmMatch[1]);
    const { json, formData } = await parseRequestBody(init);
    const uploadedFiles = getFormFiles(formData, 'media');

    const type =
      typeof json.type === 'string'
        ? json.type.trim()
        : uploadedFiles.length > 0
          ? ''
          : 'text';
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    const marketItemId =
      typeof json.marketItemId === 'string' && json.marketItemId.trim()
        ? json.marketItemId.trim()
        : null;
    const replyToMessageId =
      typeof json.replyToMessageId === 'string' && json.replyToMessageId.trim()
        ? json.replyToMessageId.trim()
        : null;
    const isStatusForward =
      json.isForward === true || json.isForward === 'true' || json.isForward === '1';
    let parsedRawStatusReply: unknown = json.statusReply;
    if (typeof parsedRawStatusReply === 'string' && parsedRawStatusReply.trim()) {
      try {
        parsedRawStatusReply = JSON.parse(parsedRawStatusReply);
      } catch {
        parsedRawStatusReply = null;
      }
    }
    let statusReply: StatusReplyPreview | null = null;
    if (parsedRawStatusReply && typeof parsedRawStatusReply === 'object') {
      const sr = parsedRawStatusReply as Record<string, unknown>;
      if (typeof sr.statusId === 'string' && sr.statusId.trim()) {
        const replyKind: StatusReplyPreview['replyKind'] =
          sr.replyKind === 'emoji' || sr.replyKind === 'sticker' || sr.replyKind === 'photo'
            ? sr.replyKind
            : 'text';
        const rawThumb =
          typeof sr.thumbnailDataUrl === 'string' ? sr.thumbnailDataUrl.trim() : '';
        const safeThumb =
          rawThumb.startsWith('data:image/') && rawThumb.length <= 120_000 ? rawThumb : null;
        const rawExpiresAt = Number(sr.statusExpiresAt);
        statusReply = {
          statusId: sr.statusId.trim(),
          statusAuthorId: typeof sr.statusAuthorId === 'string' ? sr.statusAuthorId : partnerId,
          statusAuthorName:
            typeof sr.statusAuthorName === 'string' && sr.statusAuthorName.trim()
              ? sr.statusAuthorName.trim()
              : 'Status',
          mediaType: sr.mediaType === 'video' ? 'video' : 'photo',
          mediaUrl: typeof sr.mediaUrl === 'string' ? sr.mediaUrl.trim() : '',
          caption: typeof sr.caption === 'string' ? sr.caption.slice(0, 200) : '',
          statusCreatedAt: Number(sr.statusCreatedAt) || Date.now(),
          replyKind,
          stickerEmoji: typeof sr.stickerEmoji === 'string' ? sr.stickerEmoji : null,
          stickerLabel: typeof sr.stickerLabel === 'string' ? sr.stickerLabel : null,
          thumbnailDataUrl: safeThumb,
          statusExpiresAt: Number.isFinite(rawExpiresAt) && rawExpiresAt > 0 ? rawExpiresAt : null,
          isExpired: false,
        };
      }
    }
    const rawDuration = Number(json.durationSeconds);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.min(3600, Math.round(rawDuration))
        : null;

    if (partnerId === currentUserId) return errorResponse('You cannot message yourself.', 400);
    if (
      type !== 'text' &&
      type !== 'voice' &&
      type !== 'photo' &&
      type !== 'video' &&
      type !== 'call'
    ) {
      return errorResponse('Message type must be text, voice, photo, video, or call.', 400);
    }
    if (content.length > 1000) return errorResponse('Message cannot exceed 1000 characters.', 400);
    if (type === 'text' && !content && !statusReply?.stickerEmoji) {
      return errorResponse('Message cannot be empty.', 400);
    }

    const mediaCheck =
      type === 'call'
        ? ({ ok: true as const, selectedFiles: [] as File[] })
        : validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) return errorResponse(mediaCheck.error, 400);
    if (type === 'video') {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
    }

    const { data: partnerExists } = await supabase
      .from('profiles')
      .select('id, full_name, nickname')
      .eq('id', partnerId)
      .maybeSingle();
    if (!partnerExists) return errorResponse('User not found.', 404);
    if (await isBlockedEitherWay(currentUserId, partnerId)) {
      return errorResponse('Messaging is unavailable because a block is active.', 403);
    }

    let replyTo: MessageReplyPreview | null = null;
    if (replyToMessageId) {
      const [{ data: parentMsg }, msgMeta] = await Promise.all([
        supabase
          .from('messages')
          .select('id, sender_id, type, content')
          .eq('id', replyToMessageId)
          .maybeSingle(),
        getMsgMetaStore(),
      ]);
      if (parentMsg) {
        const parentDeleted = Boolean(msgMeta.dm[String(parentMsg.id)]?.isDeleted);
        if (!parentDeleted) {
          const senderName =
            String(parentMsg.sender_id) === currentUserId
              ? auth.user.fullName
              : String(partnerExists.full_name || partnerExists.nickname || 'Student');
          const pType = (String(parentMsg.type || 'text') as ChatMessageType);
          replyTo = {
            id: String(parentMsg.id),
            senderId: String(parentMsg.sender_id),
            senderName,
            type: pType,
            content:
              String(parentMsg.content || '').trim() ||
              (pType === 'voice' ? 'Voice note' : pType === 'photo' ? 'Photo' : pType === 'video' ? 'Video' : 'Message'),
          };
        }
      }
    }

    let finalMediaUrls: string[] = [];
    if (mediaCheck.selectedFiles.length > 0) {
      try {
        finalMediaUrls = await uploadFilesToSupabaseStorage('chat-media', mediaCheck.selectedFiles);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Media upload failed.', 400);
      }
    }
    const finalPrimaryUrl = finalMediaUrls[0] ?? null;

    const msgId = generateUuid();
    const createdAt = Date.now();

    let callMeta: CallMessageMeta | null = null;
    let finalContent = content;
    let savedDuration: number | null = type === 'voice' ? durationSeconds ?? 0 : null;

    if (type === 'call') {
      const callType: 'audio' | 'video' = json.callType === 'video' ? 'video' : 'audio';
      const rawStatus = typeof json.callStatus === 'string' ? json.callStatus.trim() : 'calling';
      const callStatus: CallMessageStatus =
        rawStatus === 'connected' ||
        rawStatus === 'ended' ||
        rawStatus === 'missed' ||
        rawStatus === 'declined'
          ? rawStatus
          : 'calling';
      savedDuration =
        callStatus === 'ended' && durationSeconds !== null && durationSeconds > 0
          ? durationSeconds
          : null;
      callMeta = {
        callId:
          typeof json.callId === 'string' && json.callId.trim() ? json.callId.trim() : msgId,
        callType,
        status: callStatus,
        durationSeconds: savedDuration,
        mode: 'dm',
      };
      if (!finalContent) {
        finalContent = formatCallLogMessageContent(callType, callStatus, savedDuration, false);
      }
    }

    const { error: insertErr } = await supabase.from('messages').insert({
      id: msgId,
      sender_id: currentUserId,
      receiver_id: partnerId,
      type,
      content: finalContent,
      media_url: finalPrimaryUrl,
      media_urls: finalMediaUrls,
      duration_seconds: savedDuration,
      market_item_id: marketItemId,
      is_read: false,
      deleted_for_sender: false,
      deleted_for_receiver: false,
      created_at: createdAt,
    });

    if (insertErr) {
      if (finalMediaUrls.length > 0) void removeSupabaseStorageUrls(finalMediaUrls);
      return errorResponse(insertErr.message || 'Could not send message.', 500);
    }

    // Replying in a conversation means prior incoming messages from this partner are read
    const { error: clearPriorErr } = await supabase
      .from('messages')
      .update({ is_read: true })
      .eq('sender_id', partnerId)
      .eq('receiver_id', currentUserId)
      .eq('is_read', false)
      .eq('deleted_for_receiver', false);
    if (clearPriorErr) {
      console.error('Failed to clear prior unread on reply:', clearPriorErr);
    }

    if (replyTo || callMeta || statusReply) {
      const msgMeta = await getMsgMetaStore();
      msgMeta.dm[msgId] = {
        ...(replyTo ? { replyTo } : {}),
        ...(callMeta ? { callMeta } : {}),
        ...(statusReply ? { statusReply } : {}),
      };
      await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);
    }

    // Mirror direct status reply summary into __meta_status_social_v1 so it also shows in Viewers List
    if (
      statusReply &&
      !isStatusForward &&
      statusReply.statusAuthorId === partnerId &&
      currentUserId !== statusReply.statusAuthorId
    ) {
      try {
        const socialMeta = await getMetaStoreJson<{
          likes?: Record<string, string[]>;
          reshared?: Record<string, unknown>;
          textStatusIds?: Record<string, boolean>;
          resharedBy?: Record<string, string[]>;
          replies?: Record<
            string,
            Record<
              string,
              {
                text: string;
                replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
                repliedAt: number;
              }
            >
          >;
        }>('__meta_status_social_v1', {});
        const replies =
          socialMeta.replies && typeof socialMeta.replies === 'object'
            ? { ...socialMeta.replies }
            : {};
        const forStatus =
          replies[statusReply.statusId] && typeof replies[statusReply.statusId] === 'object'
            ? { ...replies[statusReply.statusId] }
            : {};
        const replyKind: 'text' | 'emoji' | 'sticker' | 'photo' =
          type === 'photo' ? 'photo' : statusReply.replyKind || 'text';
        const summaryText =
          finalContent.trim() ||
          (replyKind === 'photo'
            ? 'Photo'
            : statusReply.stickerLabel
              ? `${statusReply.stickerEmoji || ''} ${statusReply.stickerLabel}`.trim()
              : statusReply.stickerEmoji || 'Reply');
        forStatus[currentUserId] = {
          text: summaryText.slice(0, 160),
          replyKind,
          repliedAt: createdAt,
        };
        replies[statusReply.statusId] = forStatus;
        await setMetaStoreJson('__meta_status_social_v1', 'Status Social Metadata', {
          likes: socialMeta.likes && typeof socialMeta.likes === 'object' ? socialMeta.likes : {},
          reshared:
            socialMeta.reshared && typeof socialMeta.reshared === 'object'
              ? socialMeta.reshared
              : {},
          textStatusIds:
            socialMeta.textStatusIds && typeof socialMeta.textStatusIds === 'object'
              ? socialMeta.textStatusIds
              : {},
          resharedBy:
            socialMeta.resharedBy && typeof socialMeta.resharedBy === 'object'
              ? socialMeta.resharedBy
              : {},
          replies,
        });
      } catch (err) {
        console.error('Failed to mirror status reply into viewers meta:', err);
      }
    }

    return jsonResponse(
      {
        message: {
          id: msgId,
          senderId: currentUserId,
          receiverId: partnerId,
          type,
          content: finalContent,
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
          durationSeconds: savedDuration,
          callMeta,
          statusReply,
          marketItemId,
          isRead: false,
          editedAt: null,
          isDeleted: false,
          replyTo,
          createdAt,
        },
      },
      201,
    );
  }

  if (dmMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(dmMatch[1]);

    await Promise.all([
      supabase
        .from('messages')
        .update({ deleted_for_sender: true })
        .eq('sender_id', currentUserId)
        .eq('receiver_id', partnerId),
      supabase
        .from('messages')
        .update({ deleted_for_receiver: true })
        .eq('receiver_id', currentUserId)
        .eq('sender_id', partnerId),
    ]);

    const { data: orphaned } = await supabase
      .from('messages')
      .select('id, media_url, media_urls')
      .eq('deleted_for_sender', true)
      .eq('deleted_for_receiver', true)
      .limit(100);

    if (Array.isArray(orphaned) && orphaned.length > 0) {
      const orphanIds = orphaned.map((m: { id: string }) => m.id);
      const urlsToDelete: Array<string | null> = [];
      for (const m of orphaned as Array<Record<string, unknown>>) {
        urlsToDelete.push(
          typeof m.media_url === 'string' ? m.media_url : null,
          ...parseMediaUrls(null, m.media_urls),
        );
      }
      await supabase.from('messages').delete().in('id', orphanIds);
      void removeSupabaseStorageUrls(urlsToDelete);
    }

    return jsonResponse({ ok: true });
  }

  // NOTIFICATIONS
  if (path === '/api/notifications/unread-count' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    await dispatchDueEventRemindersForUser(auth.user.id);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const { data } = await supabase
      .from('notifications')
      .select('actor_id, type')
      .eq('user_id', auth.user.id)
      .eq('is_read', false);

    const count = (
      Array.isArray(data) ? (data as Array<{ actor_id: string | null; type?: string }>) : []
    ).filter(
      (r) =>
        r.type !== 'message' &&
        r.type !== 'group_message' &&
        r.type !== 'status_like' &&
        r.actor_id !== auth.user.id &&
        (!r.actor_id || !blockedSet.has(r.actor_id)),
    ).length;

    return jsonResponse({ count });
  }

  if (path === '/api/notifications' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    await dispatchDueEventRemindersForUser(auth.user.id);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', auth.user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', auth.user.id)
      .eq('is_read', false);

    const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const actorIds = rows
      .filter((r) => String(r.type) !== 'anon_reaction')
      .map((r) => (typeof r.actor_id === 'string' ? r.actor_id : ''))
      .filter(Boolean);
    const profilesMap = await fetchProfilesMap(actorIds);

    const notifications: NotificationItem[] = rows
      .filter((r) => {
        const t = String(r.type);
        if (t === 'message' || t === 'group_message' || t === 'status_like') return false;
        if (t === 'anon_reaction') return true;
        return !r.actor_id || !blockedSet.has(String(r.actor_id));
      })
      .map((r) => {
        const type = String(r.type) as NotificationType;
        const isAnon = type === 'anon_reaction';
        const actorId = !isAnon && typeof r.actor_id === 'string' ? r.actor_id : null;
        const actorProf = actorId ? profilesMap.get(actorId) : undefined;
        return {
          id: String(r.id),
          type,
          entityId: typeof r.entity_id === 'string' ? r.entity_id : null,
          messageText: isAnon
            ? 'Anonymous person reacted to your post'
            : String(r.message_text || ''),
          isRead: Boolean(r.is_read),
          createdAt: Number(r.created_at),
          actor: isAnon ? null : actorProf ? formatUserSummary(actorProf) : null,
        };
      });

    return jsonResponse({ notifications });
  }

  if (path === '/api/notifications/read-all' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', auth.user.id)
      .eq('is_read', false);
    return jsonResponse({ ok: true, count: 0 });
  }

  if (path === '/api/announcements' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the owner can post admin announcements.', 403);
    }
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 500) {
      return errorResponse('Announcement must be 1 to 500 characters.', 400);
    }

    const { data: recipients } = await supabase
      .from('profiles')
      .select('id')
      .neq('id', auth.user.id)
      .limit(1000);

    const list = Array.isArray(recipients) ? (recipients as Array<{ id: string }>) : [];
    await Promise.allSettled(
      list.map((r) =>
        createNotification({
          userId: r.id,
          actorId: auth.user.id,
          type: 'admin_announcement',
          entityId: auth.user.id,
          messageText: `Admin announcement: ${content}`,
        }),
      ),
    );
    return jsonResponse({ ok: true, notifiedCount: list.length }, 201);
  }

  // HOME PAGE ANNOUNCEMENT BANNER (Public read to logged-in users, Owner-only write/delete)
  if (path === '/api/announcement' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const announcement = await getActiveHomeAnnouncement();
    return jsonResponse({ announcement });
  }

  if (path === '/api/announcement' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the app owner can set the Home Announcement Banner.', 403);
    }
    const { json } = await parseRequestBody(init);
    const message = typeof json.message === 'string' ? json.message.trim() : '';
    if (!message || message.length > 500) {
      return errorResponse('Announcement message must be 1 to 500 characters.', 400);
    }
    const announcement = await saveHomeAnnouncement(auth.user.id, message);
    return jsonResponse({ announcement }, 201);
  }

  if (path === '/api/announcement' && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the app owner can clear the Home Announcement Banner.', 403);
    }
    await clearHomeAnnouncement();
    return jsonResponse({ ok: true, announcement: null });
  }

  // SUGGESTIONS & BUG REPORTS (Any logged-in user can submit, ONLY App Owner can read)
  if (path === '/api/suggestions' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);

    const { json, formData } = await parseRequestBody(init);
    const category = json.category === 'bug' ? 'bug' : json.category === 'feature' ? 'feature' : null;
    const message = typeof json.message === 'string' ? json.message.trim() : '';
    if (!category) {
      return errorResponse('Please select What is wrong? or What do you want us to add?', 400);
    }
    if (!message || message.length > 2000) {
      return errorResponse('Suggestion or bug description must be 1 to 2000 characters.', 400);
    }

    const screenshotFile = getFormFiles(formData, 'screenshot')[0];
    const providedScreenshotUrl =
      typeof json.screenshotUrl === 'string' &&
      json.screenshotUrl.startsWith(`${SUPABASE_URL}/storage/v1/object/public/`)
        ? json.screenshotUrl.trim()
        : '';

    let screenshotUrl: string | null = providedScreenshotUrl || null;
    if (!screenshotUrl && screenshotFile) {
      if (!isImageFile(screenshotFile) && !isImageMime(screenshotFile.type)) {
        return errorResponse('Screenshot must be a valid image file.', 400);
      }
      try {
        screenshotUrl = await uploadFileToSupabaseStorage('posts', screenshotFile);
      } catch (err) {
        return errorResponse(
          err instanceof Error ? err.message : 'Screenshot upload failed.',
          400,
        );
      }
    }

    const saved = await saveAppSuggestion({
      userId: auth.user.id,
      category,
      message,
      screenshotUrl,
    });

    return jsonResponse(
      {
        ok: true,
        suggestion: {
          ...saved,
          user: {
            id: auth.user.id,
            fullName: auth.user.fullName,
            nickname: auth.user.nickname,
            department: auth.user.department,
            level: auth.user.level,
            profilePhoto: auth.user.profilePhoto,
            isOwner: auth.user.isOwner,
          },
        },
        message: 'Thank you! We have received your suggestion. We are working on it.',
      },
      201,
    );
  }

  if (path === '/api/suggestions' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the app owner can view user suggestions.', 403);
    }
    const suggestions = await listHydratedAppSuggestions(100);
    return jsonResponse({ suggestions });
  }

  return null;
}
