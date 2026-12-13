import { BOOST_PLANS, isValidMarketplaceCategory } from '../../constants/kenpoly';
import type { MarketplaceItem, MarketplaceOrder } from '../../types';
import {
  generateUuid,
  isImageMime,
  isVideoMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  MAX_POST_PHOTOS,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatBoostEndsLabel,
  formatNaira,
  formatUserSummary,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  isBlockedEitherWay,
  jsonResponse,
  parseMediaUrls,
  parseRequestBody,
  validateVideoDurationInput,
} from './helpers';

export async function hydrateMarketplaceItemsList(
  rows: Array<Record<string, unknown>>,
  currentUserId: string,
): Promise<MarketplaceItem[]> {
  if (rows.length === 0) return [];
  const now = Date.now();
  const itemIds = rows.map((r) => String(r.id));
  const sellerIds = rows.map((r) => String(r.seller_id));

  const [{ data: orderRows }, { data: boostRows }, { data: viewerProfile }] = await Promise.all([
    supabase
      .from('marketplace_orders')
      .select('*')
      .in('item_id', itemIds)
      .order('created_at', { ascending: false }),
    supabase
      .from('marketplace_boost_requests')
      .select('*')
      .in('item_id', itemIds)
      .order('created_at', { ascending: false }),
    supabase.from('profiles').select('is_owner').eq('id', currentUserId).maybeSingle(),
  ]);

  const viewerIsOwner = Boolean(viewerProfile?.is_owner);
  const allOrders = Array.isArray(orderRows) ? (orderRows as Array<Record<string, unknown>>) : [];
  const allBoosts = Array.isArray(boostRows) ? (boostRows as Array<Record<string, unknown>>) : [];
  const buyerIds = allOrders.map((o) => String(o.buyer_id));
  const profilesMap = await fetchProfilesMap([...sellerIds, ...buyerIds]);

  const ordersByItem = new Map<string, MarketplaceOrder[]>();
  for (const o of allOrders) {
    const itemId = String(o.item_id);
    const buyerId = String(o.buyer_id);
    const sellerId = String(o.seller_id);
    if (sellerId !== currentUserId && buyerId !== currentUserId) continue;
    const buyerProf = profilesMap.get(buyerId);
    if (!buyerProf) continue;
    const list = ordersByItem.get(itemId) || [];
    list.push({
      id: String(o.id),
      itemId,
      buyerId,
      sellerId,
      orderType: o.order_type === 'offer' ? 'offer' : 'buy',
      offerPrice: Number(o.offer_price || 0),
      note: String(o.note || ''),
      status:
        o.status === 'accepted' || o.status === 'rejected' ? o.status : 'pending',
      createdAt: Number(o.created_at),
      updatedAt: Number(o.updated_at || o.created_at),
      buyer: formatUserSummary(buyerProf),
    });
    ordersByItem.set(itemId, list);
  }

  const latestBoostByItem = new Map<string, 'pending' | 'approved' | 'rejected'>();
  const pendingBoostByItem = new Map<
    string,
    {
      id: string;
      itemId: string;
      sellerId: string;
      plan: '3_days' | '7_days';
      amountNgn: number;
      status: 'pending' | 'approved' | 'rejected';
      createdAt: number;
    }
  >();

  for (const b of allBoosts) {
    const itemId = String(b.item_id);
    const st =
      b.status === 'approved' || b.status === 'rejected' ? b.status : 'pending';
    if (!latestBoostByItem.has(itemId)) {
      latestBoostByItem.set(itemId, st);
    }
    if (st === 'pending' && !pendingBoostByItem.has(itemId)) {
      pendingBoostByItem.set(itemId, {
        id: String(b.id),
        itemId,
        sellerId: String(b.seller_id),
        plan: b.plan === '7_days' ? '7_days' : '3_days',
        amountNgn: Number(b.amount_ngn || 0),
        status: 'pending',
        createdAt: Number(b.created_at),
      });
    }
  }

  const out: MarketplaceItem[] = [];
  for (const r of rows) {
    const itemId = String(r.id);
    const sellerId = String(r.seller_id);
    const sellerProf = profilesMap.get(sellerId);
    if (!sellerProf) continue;

    const status: 'available' | 'reserved' | 'sold' =
      r.status === 'reserved' || r.status === 'sold' ? r.status : 'available';
    const boostExpiresAt =
      r.boost_expires_at !== null && r.boost_expires_at !== undefined
        ? Number(r.boost_expires_at)
        : null;
    const isSponsored = Boolean(boostExpiresAt && boostExpiresAt > now && status !== 'sold');

    out.push({
      id: itemId,
      sellerId,
      title: String(r.title || ''),
      priceNgn: Number(r.price_ngn || 0),
      category: String(r.category || 'Others'),
      description: String(r.description || ''),
      location: String(r.location || ''),
      mediaType: r.media_type === 'video' ? 'video' : 'photo',
      mediaUrls: parseMediaUrls(null, r.media_urls),
      status,
      reservedForUserId:
        typeof r.reserved_for_user_id === 'string' && r.reserved_for_user_id
          ? r.reserved_for_user_id
          : null,
      boostPlan:
        r.boost_plan === '3_days' || r.boost_plan === '7_days' ? r.boost_plan : null,
      boostExpiresAt,
      isSponsored,
      boostEndsLabel: isSponsored ? formatBoostEndsLabel(boostExpiresAt, now) : null,
      latestBoostStatus: latestBoostByItem.get(itemId) ?? null,
      pendingBoostRequest:
        viewerIsOwner || sellerId === currentUserId
          ? pendingBoostByItem.get(itemId) ?? null
          : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at || r.created_at),
      seller: formatUserSummary(sellerProf),
      orders: ordersByItem.get(itemId) || [],
    });
  }

  return out;
}

export async function getHydratedMarketplaceItemById(
  itemId: string,
  currentUserId: string,
): Promise<MarketplaceItem | null> {
  const { data } = await supabase
    .from('marketplace_items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  if (!data) return null;
  const list = await hydrateMarketplaceItemsList([data as Record<string, unknown>], currentUserId);
  return list[0] ?? null;
}

export async function handleMarketplaceRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/marketplace/owner' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { data: ownerRows } = await supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, created_at')
      .eq('is_owner', true)
      .order('created_at', { ascending: true })
      .limit(1);

    const ownerRow = Array.isArray(ownerRows) ? ownerRows[0] : null;
    if (!ownerRow) return errorResponse('App owner account not found.', 404);
    return jsonResponse({ owner: formatUserSummary(ownerRow as Record<string, unknown> as never) });
  }

  if (path === '/api/marketplace' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);
    const now = Date.now();

    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const category = (url.searchParams.get('category') || '').trim();
    const mineOnly = url.searchParams.get('mine') === '1';
    const sponsoredOnly = url.searchParams.get('sponsoredOnly') === '1';
    const minPrice = Number(url.searchParams.get('minPrice'));
    const maxPrice = Number(url.searchParams.get('maxPrice'));
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 25) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    let query = supabase
      .from('marketplace_items')
      .select('id, seller_id, title, price_ngn, category, description, location, media_type, media_urls, status, reserved_for_user_id, boost_plan, boost_expires_at, created_at, updated_at')
      .order('created_at', { ascending: false })
      .limit(150);

    if (mineOnly) {
      query = query.eq('seller_id', currentUserId);
    }

    const { data, error } = await query;
    if (error) return errorResponse(error.message || 'Could not load marketplace.', 500);

    let rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    rows = rows.filter((r) => !blockedSet.has(String(r.seller_id)));

    if (sponsoredOnly) {
      rows = rows.filter(
        (r) =>
          r.status !== 'sold' &&
          r.boost_expires_at !== null &&
          Number(r.boost_expires_at) > now,
      );
    }
    if (category && category !== 'All') {
      rows = rows.filter((r) => r.category === category);
    }
    if (Number.isFinite(minPrice) && minPrice > 0) {
      rows = rows.filter((r) => Number(r.price_ngn) >= Math.floor(minPrice));
    }
    if (Number.isFinite(maxPrice) && maxPrice > 0) {
      rows = rows.filter((r) => Number(r.price_ngn) <= Math.floor(maxPrice));
    }
    if (q) {
      rows = rows.filter((r) => {
        const hay = `${r.title || ''} ${r.description || ''} ${r.category || ''} ${r.location || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    rows.sort((a, b) => {
      const aSponsored =
        a.status !== 'sold' && a.boost_expires_at && Number(a.boost_expires_at) > now ? 1 : 0;
      const bSponsored =
        b.status !== 'sold' && b.boost_expires_at && Number(b.boost_expires_at) > now ? 1 : 0;
      if (aSponsored !== bSponsored) return bSponsored - aSponsored;
      const aBoost = Number(a.boost_expires_at || 0);
      const bBoost = Number(b.boost_expires_at || 0);
      if (aSponsored && bSponsored && aBoost !== bBoost) return bBoost - aBoost;
      return Number(b.created_at) - Number(a.created_at);
    });

    const total = rows.length;
    const pagedRows = sponsoredOnly ? rows.slice(0, limit) : rows.slice(offset, offset + limit);
    const hasMore = sponsoredOnly ? false : offset + pagedRows.length < total;
    const items = await hydrateMarketplaceItemsList(pagedRows, currentUserId);
    return jsonResponse({ items, hasMore, total });
  }

  if (path === '/api/marketplace' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const uploadedFiles = getFormFiles(formData, 'media');

    const title = typeof json.title === 'string' ? json.title.trim() : '';
    const priceNum = Number(json.priceNgn);
    const category = typeof json.category === 'string' ? json.category.trim() : '';
    const description = typeof json.description === 'string' ? json.description.trim() : '';
    const location = typeof json.location === 'string' ? json.location.trim() : '';

    if (uploadedFiles.length === 0) {
      return errorResponse('Add at least 1 photo or 1 video to post market', 400);
    }
    const imageFiles = uploadedFiles.filter((f) => isImageMime(f.type));
    const videoFiles = uploadedFiles.filter((f) => isVideoMime(f.type));

    if (imageFiles.length > 0 && videoFiles.length > 0) {
      return errorResponse('Either 1-5 Photos OR 1 Video, not both', 400);
    }
    if (imageFiles.length > MAX_POST_PHOTOS) {
      return errorResponse('You can only pick up to 5 photos', 400);
    }
    if (videoFiles.length > 1) {
      return errorResponse('Only 1 video allowed', 400);
    }
    if (imageFiles.length === 0 && videoFiles.length === 0) {
      return errorResponse('Add at least 1 photo or 1 video to post market', 400);
    }
    if (videoFiles.length === 1) {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
    }

    if (title.length < 2 || title.length > 120) {
      return errorResponse('Title must be 2 to 120 characters.', 400);
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 50_000_000) {
      return errorResponse('Please enter a valid price in Naira (₦).', 400);
    }
    if (!isValidMarketplaceCategory(category)) {
      return errorResponse('Please select a valid category.', 400);
    }
    if (description.length < 3 || description.length > 1500) {
      return errorResponse('Please enter a description (3 to 1500 characters).', 400);
    }
    if (location.length < 2 || location.length > 120) {
      return errorResponse('Please provide a location in Bori.', 400);
    }

    const mediaType: 'photo' | 'video' = videoFiles.length === 1 ? 'video' : 'photo';
    const selectedFiles = mediaType === 'video' ? [videoFiles[0]] : imageFiles;

    let mediaUrls: string[] = [];
    try {
      mediaUrls = await uploadFilesToSupabaseStorage('marketplace', selectedFiles);
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : 'Upload failed.', 400);
    }

    const itemId = generateUuid();
    const now = Date.now();
    const { error: insertErr } = await supabase.from('marketplace_items').insert({
      id: itemId,
      seller_id: auth.user.id,
      title,
      price_ngn: Math.round(priceNum),
      category,
      description,
      location,
      media_type: mediaType,
      media_urls: mediaUrls,
      status: 'available',
      reserved_for_user_id: null,
      boost_plan: null,
      boost_expires_at: null,
      created_at: now,
      updated_at: now,
    });

    if (insertErr) {
      void removeSupabaseStorageUrls(mediaUrls);
      return errorResponse(insertErr.message || 'Could not post market item.', 500);
    }

    const item = await getHydratedMarketplaceItemById(itemId, auth.user.id);
    return jsonResponse({ item }, 201);
  }

  const orderRespondMatch = path.match(/^\/api\/marketplace\/orders\/([^/]+)\/respond$/);
  if (orderRespondMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const seller = auth.user;
    const orderId = decodeURIComponent(orderRespondMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action;
    if (action !== 'accept' && action !== 'reject') {
      return errorResponse('Action must be accept or reject.', 400);
    }

    const { data: order } = await supabase
      .from('marketplace_orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (!order) return errorResponse('Order not found.', 404);
    if (order.seller_id !== seller.id) {
      return errorResponse('Only the seller can respond to this order.', 403);
    }

    const { data: item } = await supabase
      .from('marketplace_items')
      .select('id, title, price_ngn, status')
      .eq('id', order.item_id)
      .maybeSingle();
    if (!item) return errorResponse('Marketplace item not found.', 404);
    if (item.status === 'sold') return errorResponse('This item is already sold.', 400);

    const now = Date.now();
    const orderType: 'buy' | 'offer' = order.order_type === 'offer' ? 'offer' : 'buy';
    if (action === 'accept') {
      await Promise.all([
        supabase
          .from('marketplace_orders')
          .update({ status: 'accepted', updated_at: now })
          .eq('id', orderId),
        supabase
          .from('marketplace_orders')
          .update({ status: 'rejected', updated_at: now })
          .eq('item_id', item.id)
          .neq('id', orderId)
          .eq('status', 'pending'),
        supabase
          .from('marketplace_items')
          .update({
            status: 'reserved',
            reserved_for_user_id: order.buyer_id,
            updated_at: now,
          })
          .eq('id', item.id),
      ]);

      const chatMsg =
        orderType === 'offer'
          ? `Offer accepted! "${item.title}" is now Reserved for you at ${formatNaira(Number(order.offer_price))}. Pay only when you see item in Bori.`
          : `Order accepted! "${item.title}" is now Reserved for you for ${formatNaira(Number(item.price_ngn))}. Pay only when you see item in Bori.`;

      await supabase.from('messages').insert({
        id: generateUuid(),
        sender_id: seller.id,
        receiver_id: order.buyer_id,
        type: 'text',
        content: chatMsg,
        media_url: null,
        media_urls: [],
        duration_seconds: null,
        market_item_id: item.id,
        is_read: false,
        deleted_for_sender: false,
        deleted_for_receiver: false,
        created_at: now,
      });

      void createNotification({
        userId: String(order.buyer_id),
        actorId: seller.id,
        type: 'market_order',
        entityId: String(item.id),
        messageText: `accepted your ${orderType === 'offer' ? 'offer' : 'order'} for "${item.title}". Reserved for you!`,
      });
    } else {
      await supabase
        .from('marketplace_orders')
        .update({ status: 'rejected', updated_at: now })
        .eq('id', orderId);

      const { data: otherAccepted } = await supabase
        .from('marketplace_orders')
        .select('id')
        .eq('item_id', item.id)
        .eq('status', 'accepted')
        .limit(1);
      if (!otherAccepted || otherAccepted.length === 0) {
        await supabase
          .from('marketplace_items')
          .update({
            status: 'available',
            reserved_for_user_id: null,
            updated_at: now,
          })
          .eq('id', item.id);
      }

      const chatMsg = `${orderType === 'offer' ? 'Offer' : 'Order'} for "${item.title}" was declined. Item is available again.`;
      await supabase.from('messages').insert({
        id: generateUuid(),
        sender_id: seller.id,
        receiver_id: order.buyer_id,
        type: 'text',
        content: chatMsg,
        media_url: null,
        media_urls: [],
        duration_seconds: null,
        market_item_id: item.id,
        is_read: false,
        deleted_for_sender: false,
        deleted_for_receiver: false,
        created_at: now,
      });

      void createNotification({
        userId: String(order.buyer_id),
        actorId: seller.id,
        type: 'market_order',
        entityId: String(item.id),
        messageText: `declined your ${orderType === 'offer' ? 'offer' : 'order'} for "${item.title}"`,
      });
    }

    return jsonResponse({
      ok: true,
      item: await getHydratedMarketplaceItemById(String(item.id), seller.id),
    });
  }

  const singleItemMatch = path.match(/^\/api\/marketplace\/([^/]+)$/);
  if (singleItemMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const itemId = decodeURIComponent(singleItemMatch[1]);
    const item = await getHydratedMarketplaceItemById(itemId, auth.user.id);
    if (!item) return errorResponse('Marketplace item not found.', 404);
    if (await isBlockedEitherWay(auth.user.id, item.sellerId)) {
      return errorResponse('This item is unavailable.', 403);
    }
    return jsonResponse({ item });
  }

  if (singleItemMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const itemId = decodeURIComponent(singleItemMatch[1]);
    const { data: existing } = await supabase
      .from('marketplace_items')
      .select('id, seller_id')
      .eq('id', itemId)
      .maybeSingle();
    if (!existing) return errorResponse('Marketplace item not found.', 404);
    if (existing.seller_id !== auth.user.id) {
      return errorResponse('Only the seller can edit this listing.', 403);
    }

    const { json } = await parseRequestBody(init);
    const priceNum = Number(json.priceNgn);
    const description = typeof json.description === 'string' ? json.description.trim() : '';
    const title = typeof json.title === 'string' ? json.title.trim() : '';
    const location = typeof json.location === 'string' ? json.location.trim() : '';

    if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 50_000_000) {
      return errorResponse('Please enter a valid price in Naira (₦).', 400);
    }
    if (description.length < 3 || description.length > 1500) {
      return errorResponse('Description must be 3 to 1500 characters.', 400);
    }

    const patchData: Record<string, unknown> = {
      price_ngn: Math.round(priceNum),
      description,
      updated_at: Date.now(),
    };
    if (title.length >= 2) patchData.title = title;
    if (location.length >= 2) patchData.location = location;

    await supabase.from('marketplace_items').update(patchData).eq('id', itemId);
    return jsonResponse({ item: await getHydratedMarketplaceItemById(itemId, auth.user.id) });
  }

  if (singleItemMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const itemId = decodeURIComponent(singleItemMatch[1]);
    const { data: existing } = await supabase
      .from('marketplace_items')
      .select('id, seller_id, media_urls')
      .eq('id', itemId)
      .maybeSingle();
    if (!existing) return errorResponse('Marketplace item not found.', 404);
    if (existing.seller_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('Only the seller can delete this listing.', 403);
    }

    await Promise.all([
      supabase.from('marketplace_orders').delete().eq('item_id', itemId),
      supabase.from('marketplace_boost_requests').delete().eq('item_id', itemId),
      supabase.from('marketplace_items').delete().eq('id', itemId),
    ]);
    void removeSupabaseStorageUrls(parseMediaUrls(null, existing.media_urls));
    return jsonResponse({ ok: true });
  }

  const soldMatch = path.match(/^\/api\/marketplace\/([^/]+)\/sold$/);
  if (soldMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const itemId = decodeURIComponent(soldMatch[1]);
    const { data: existing } = await supabase
      .from('marketplace_items')
      .select('id, seller_id')
      .eq('id', itemId)
      .maybeSingle();
    if (!existing) return errorResponse('Marketplace item not found.', 404);
    if (existing.seller_id !== auth.user.id) {
      return errorResponse('Only the seller can mark this item as sold.', 403);
    }

    const now = Date.now();
    await Promise.all([
      supabase
        .from('marketplace_items')
        .update({ status: 'sold', boost_expires_at: null, updated_at: now })
        .eq('id', itemId),
      supabase
        .from('marketplace_orders')
        .update({ status: 'rejected', updated_at: now })
        .eq('item_id', itemId)
        .eq('status', 'pending'),
    ]);

    return jsonResponse({ item: await getHydratedMarketplaceItemById(itemId, auth.user.id) });
  }

  const orderMatch = path.match(/^\/api\/marketplace\/([^/]+)\/order$/);
  if (orderMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const buyer = auth.user;
    const itemId = decodeURIComponent(orderMatch[1]);
    const { json } = await parseRequestBody(init);
    const orderType = json.orderType === 'offer' ? 'offer' : 'buy';
    const rawOfferPrice = Number(json.offerPrice);

    const { data: item } = await supabase
      .from('marketplace_items')
      .select('*')
      .eq('id', itemId)
      .maybeSingle();
    if (!item) return errorResponse('Marketplace item not found.', 404);
    if (item.seller_id === buyer.id) return errorResponse('You cannot buy your own listing.', 400);
    if (await isBlockedEitherWay(buyer.id, String(item.seller_id))) {
      return errorResponse('Action unavailable.', 403);
    }
    if (item.status === 'sold') return errorResponse('This item has already been sold.', 400);
    if (item.status === 'reserved') {
      return errorResponse('This item is currently reserved for another buyer.', 400);
    }

    const finalPrice = orderType === 'offer' ? Math.round(rawOfferPrice) : Number(item.price_ngn);
    if (!Number.isFinite(finalPrice) || finalPrice <= 0 || finalPrice > 50_000_000) {
      return errorResponse('Please enter a valid offer amount in Naira (₦).', 400);
    }

    const now = Date.now();
    const orderId = generateUuid();
    const noteText =
      orderType === 'buy'
        ? `${buyer.fullName} wants to buy your ${item.title} for ${formatNaira(Number(item.price_ngn))}`
        : `${buyer.fullName}: I have ${formatNaira(finalPrice)} for your ${item.title}`;

    await Promise.all([
      supabase.from('marketplace_orders').insert({
        id: orderId,
        item_id: item.id,
        buyer_id: buyer.id,
        seller_id: item.seller_id,
        order_type: orderType,
        offer_price: finalPrice,
        note: noteText,
        status: 'pending',
        created_at: now,
        updated_at: now,
      }),
      supabase.from('messages').insert({
        id: generateUuid(),
        sender_id: buyer.id,
        receiver_id: item.seller_id,
        type: 'text',
        content: noteText,
        media_url: null,
        media_urls: [],
        duration_seconds: null,
        market_item_id: item.id,
        is_read: false,
        deleted_for_sender: false,
        deleted_for_receiver: false,
        created_at: now,
      }),
    ]);

    void createNotification({
      userId: String(item.seller_id),
      actorId: buyer.id,
      type: orderType === 'offer' ? 'market_offer' : 'market_order',
      entityId: String(item.id),
      messageText:
        orderType === 'buy'
          ? `wants to buy your ${item.title} for ${formatNaira(Number(item.price_ngn))}`
          : `offered ${formatNaira(finalPrice)} for your ${item.title}`,
    });

    return jsonResponse(
      {
        orderId,
        item: await getHydratedMarketplaceItemById(String(item.id), buyer.id),
      },
      201,
    );
  }

  const boostMatch = path.match(/^\/api\/marketplace\/([^/]+)\/boost-request$/);
  if (boostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const seller = auth.user;
    const itemId = decodeURIComponent(boostMatch[1]);
    const { json } = await parseRequestBody(init);
    const planRaw = json.plan;

    if (planRaw !== '3_days' && planRaw !== '7_days') {
      return errorResponse('Please select a Boost plan (3 Days or 7 Days).', 400);
    }

    const { data: item } = await supabase
      .from('marketplace_items')
      .select('id, seller_id, title, price_ngn, status')
      .eq('id', itemId)
      .maybeSingle();
    if (!item) return errorResponse('Marketplace item not found.', 404);
    if (item.seller_id !== seller.id) {
      return errorResponse('Only the seller can request a boost for this item.', 403);
    }
    if (item.status === 'sold') return errorResponse('Sold items cannot be boosted.', 400);

    const { data: ownerRows } = await supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, created_at')
      .eq('is_owner', true)
      .order('created_at', { ascending: true })
      .limit(1);
    const ownerRow = Array.isArray(ownerRows) ? ownerRows[0] : null;
    if (!ownerRow) return errorResponse('App owner account not found.', 404);

    const planMeta = BOOST_PLANS[planRaw];
    const planPhrase = planMeta.id === '3_days' ? '3 Days - N1,000' : '7 Days - N3,000';
    const now = Date.now();
    const requestId = generateUuid();

    await supabase.from('marketplace_boost_requests').insert({
      id: requestId,
      item_id: item.id,
      seller_id: seller.id,
      plan: planMeta.id,
      amount_ngn: planMeta.priceNgn,
      receipt_url: null,
      receipt_note: `${planPhrase} — Chat approval requested`,
      status: 'pending',
      created_at: now,
      reviewed_at: null,
    });

    if (ownerRow.id !== seller.id) {
      await supabase.from('messages').insert({
        id: generateUuid(),
        sender_id: seller.id,
        receiver_id: ownerRow.id,
        type: 'text',
        content: `Hi, I want to boost my market for ${planPhrase}. Please send account details.`,
        media_url: null,
        media_urls: [],
        duration_seconds: null,
        market_item_id: item.id,
        is_read: false,
        deleted_for_sender: false,
        deleted_for_receiver: false,
        created_at: now,
      });

      void createNotification({
        userId: String(ownerRow.id),
        actorId: seller.id,
        type: 'boost_update',
        entityId: String(item.id),
        messageText: `New Boost Request — ${item.title} (${planPhrase})`,
      });
    }

    return jsonResponse(
      {
        requestId,
        owner: formatUserSummary(ownerRow as never),
        item: await getHydratedMarketplaceItemById(String(item.id), seller.id),
      },
      201,
    );
  }

  return null;
}
