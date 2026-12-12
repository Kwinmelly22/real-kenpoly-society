import type { NotificationItem, NotificationType } from '../../types';
import {
  generateUuid,
  removeSupabaseStorageUrls,
  supabase,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  isBlockedEitherWay,
  jsonResponse,
  parseMediaUrls,
  parseRequestBody,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';
import { getHydratedMarketplaceItemById } from './marketplace';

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
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const { data } = await supabase
      .from('messages')
      .select('sender_id')
      .eq('receiver_id', auth.user.id)
      .eq('is_read', false)
      .eq('deleted_for_receiver', false);

    const count = (Array.isArray(data) ? (data as Array<{ sender_id: string }>) : []).filter(
      (r) => !blockedSet.has(r.sender_id),
    ).length;
    return jsonResponse({ count });
  }

  if (path === '/api/messages' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const [{ data: sentRows }, { data: recRows }] = await Promise.all([
      supabase
        .from('messages')
        .select('id, sender_id, receiver_id, type, content, media_url, duration_seconds, is_read, created_at')
        .eq('sender_id', currentUserId)
        .eq('deleted_for_sender', false)
        .order('created_at', { ascending: false })
        .limit(400),
      supabase
        .from('messages')
        .select('id, sender_id, receiver_id, type, content, media_url, duration_seconds, is_read, created_at')
        .eq('receiver_id', currentUserId)
        .eq('deleted_for_receiver', false)
        .order('created_at', { ascending: false })
        .limit(400),
    ]);

    const combined = [
      ...(Array.isArray(sentRows) ? (sentRows as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(recRows) ? (recRows as Array<Record<string, unknown>>) : []),
    ].sort((a, b) => Number(b.created_at) - Number(a.created_at));

    const latestByPartner = new Map<string, Record<string, unknown>>();
    const unreadByPartner = new Map<string, number>();

    for (const r of combined) {
      const senderId = String(r.sender_id);
      const receiverId = String(r.receiver_id);
      const partnerId = senderId === currentUserId ? receiverId : senderId;
      if (blockedSet.has(partnerId)) continue;
      if (!latestByPartner.has(partnerId)) {
        latestByPartner.set(partnerId, {
          id: String(r.id),
          senderId,
          receiverId,
          type: String(r.type || 'text'),
          content: String(r.content || ''),
          mediaUrl: typeof r.media_url === 'string' ? r.media_url : null,
          durationSeconds:
            r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
          isRead: Boolean(r.is_read),
          createdAt: Number(r.created_at),
        });
      }
      if (receiverId === currentUserId && !r.is_read) {
        unreadByPartner.set(partnerId, (unreadByPartner.get(partnerId) || 0) + 1);
      }
    }

    const partnerIds = Array.from(latestByPartner.keys());
    if (partnerIds.length === 0) return jsonResponse({ threads: [] });

    const profilesMap = await fetchProfilesMap(partnerIds);
    const threads = partnerIds
      .map((pid) => {
        const partner = profilesMap.get(pid);
        const lastMessage = latestByPartner.get(pid);
        if (!partner || !lastMessage) return null;
        return {
          user: formatUserSummary(partner),
          lastMessage,
          unreadCount: unreadByPartner.get(pid) || 0,
        };
      })
      .filter(Boolean);

    return jsonResponse({ threads });
  }

  const dmMatch = path.match(/^\/api\/messages\/([^/]+)$/);
  if (dmMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const partnerId = decodeURIComponent(dmMatch[1]);

    const { data: partnerRow } = await supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
      .eq('id', partnerId)
      .maybeSingle();

    if (!partnerRow) return errorResponse('User not found.', 404);
    if (await isBlockedEitherWay(currentUserId, partnerId)) {
      return errorResponse('Messaging is unavailable because a block is active.', 403);
    }

    // Mark incoming messages read + load both sides of the thread
    await supabase
      .from('messages')
      .update({ is_read: true })
      .eq('sender_id', partnerId)
      .eq('receiver_id', currentUserId)
      .eq('is_read', false)
      .eq('deleted_for_receiver', false);

    const [{ data: outgoingRows }, { data: incomingRows }] = await Promise.all([
      supabase
        .from('messages')
        .select('*')
        .eq('sender_id', currentUserId)
        .eq('receiver_id', partnerId)
        .eq('deleted_for_sender', false)
        .order('created_at', { ascending: true })
        .limit(200),
      supabase
        .from('messages')
        .select('*')
        .eq('sender_id', partnerId)
        .eq('receiver_id', currentUserId)
        .eq('deleted_for_receiver', false)
        .order('created_at', { ascending: true })
        .limit(200),
    ]);

    const rows = [
      ...(Array.isArray(outgoingRows) ? (outgoingRows as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(incomingRows) ? (incomingRows as Array<Record<string, unknown>>) : []),
    ]
      .sort((a, b) => Number(a.created_at) - Number(b.created_at))
      .slice(-300);

    const requestedMarketItemId = (url.searchParams.get('marketItemId') || '').trim();
    let activeMarketItemId = requestedMarketItemId;
    if (!activeMarketItemId) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (typeof rows[i].market_item_id === 'string' && rows[i].market_item_id) {
          activeMarketItemId = rows[i].market_item_id as string;
          break;
        }
      }
    }

    let pendingBoosts: Array<Record<string, unknown>> = [];
    if (auth.user.isOwner) {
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

    const activeMarketItem = activeMarketItemId
      ? await getHydratedMarketplaceItemById(activeMarketItemId, currentUserId)
      : null;

    return jsonResponse({
      otherUser: formatUserSummary(partnerRow as RawProfileRow),
      activeMarketItem,
      pendingBoosts,
      messages: rows.map((m) => {
        const mediaUrls = parseMediaUrls(
          typeof m.media_url === 'string' ? m.media_url : null,
          m.media_urls,
        );
        return {
          id: String(m.id),
          senderId: String(m.sender_id),
          receiverId: String(m.receiver_id),
          type: String(m.type || 'text'),
          content: String(m.content || ''),
          mediaUrl: mediaUrls[0] ?? (typeof m.media_url === 'string' ? m.media_url : null),
          mediaUrls,
          durationSeconds:
            m.duration_seconds !== null && m.duration_seconds !== undefined
              ? Number(m.duration_seconds)
              : null,
          marketItemId: typeof m.market_item_id === 'string' ? m.market_item_id : null,
          isRead: Boolean(m.is_read),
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
    const rawDuration = Number(json.durationSeconds);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.min(3600, Math.round(rawDuration))
        : null;

    if (partnerId === currentUserId) return errorResponse('You cannot message yourself.', 400);
    if (type !== 'text' && type !== 'voice' && type !== 'photo' && type !== 'video') {
      return errorResponse('Message type must be text, voice, photo, or video.', 400);
    }
    if (content.length > 1000) return errorResponse('Message cannot exceed 1000 characters.', 400);
    if (type === 'text' && !content) return errorResponse('Message cannot be empty.', 400);

    const mediaCheck = validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) return errorResponse(mediaCheck.error, 400);
    if (type === 'video') {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
    }

    const { data: partnerExists } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', partnerId)
      .maybeSingle();
    if (!partnerExists) return errorResponse('User not found.', 404);
    if (await isBlockedEitherWay(currentUserId, partnerId)) {
      return errorResponse('Messaging is unavailable because a block is active.', 403);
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
    const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;

    const { error: insertErr } = await supabase.from('messages').insert({
      id: msgId,
      sender_id: currentUserId,
      receiver_id: partnerId,
      type,
      content,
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

    const notifAction =
      type === 'voice'
        ? 'sent you a voice note'
        : type === 'photo'
          ? finalMediaUrls.length > 1
            ? `sent you ${finalMediaUrls.length} photos`
            : 'sent you a photo'
          : type === 'video'
            ? 'sent you a video'
            : 'sent you a direct message';

    void createNotification({
      userId: partnerId,
      actorId: currentUserId,
      type: 'message',
      entityId: currentUserId,
      messageText: notifAction,
    });

    return jsonResponse(
      {
        message: {
          id: msgId,
          senderId: currentUserId,
          receiverId: partnerId,
          type,
          content,
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
          durationSeconds: savedDuration,
          marketItemId,
          isRead: false,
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
      .select('actor_id')
      .eq('user_id', auth.user.id)
      .eq('is_read', false);

    const count = (Array.isArray(data) ? (data as Array<{ actor_id: string | null }>) : []).filter(
      (r) => !r.actor_id || !blockedSet.has(r.actor_id),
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
      .map((r) => (typeof r.actor_id === 'string' ? r.actor_id : ''))
      .filter(Boolean);
    const profilesMap = await fetchProfilesMap(actorIds);

    const notifications: NotificationItem[] = rows
      .filter((r) => !r.actor_id || !blockedSet.has(String(r.actor_id)))
      .map((r) => {
        const actorId = typeof r.actor_id === 'string' ? r.actor_id : null;
        const actorProf = actorId ? profilesMap.get(actorId) : undefined;
        return {
          id: String(r.id),
          type: String(r.type) as NotificationType,
          entityId: typeof r.entity_id === 'string' ? r.entity_id : null,
          messageText: String(r.message_text || ''),
          isRead: Boolean(r.is_read),
          createdAt: Number(r.created_at),
          actor: actorProf ? formatUserSummary(actorProf) : null,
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

  return null;
}
