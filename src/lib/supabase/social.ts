import {
  isValidDepartment,
  isValidLevel,
  isValidNickname,
  isValidPin,
} from '../../constants/kenpoly';
import {
  SUPABASE_URL,
  findProfileByNickname,
  hashPinWeb,
  isImageFile,
  isImageMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  verifyPinWeb,
} from '../supabase';
import type { SearchExploreResult, SearchStatusResult } from '../../types';
import {
  OWNER_BIO,
  PROFILE_COVERS_KEY,
  applyArtistBadgeToUserSummary,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatPublicUser,
  formatUserSummary,
  getArtistBadgesMap,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  getMetaStoreJson,
  invalidateAuthCacheByUserId,
  isBlockedEitherWay,
  jsonResponse,
  notifyDepartmentMembersOnJoin,
  parseCreatedAtMs,
  parseMediaUrls,
  parseRequestBody,
  setMetaStoreJson,
  type RawProfileRow,
} from './helpers';
import { fetchActiveStatusGroupForUser, hydratePostsList } from './feed';
import {
  ensureUserDepartmentMembershipStrict,
  getDepartmentMemberCountStrict,
  invalidateDeptGroupCaches,
} from './groups';

async function attachBidirectionalFollowState<T extends { id: string }>(
  users: T[],
  currentUserId: string,
): Promise<Array<T & { isFollowing: boolean; isFollowedBy: boolean }>> {
  const targetIds = Array.from(
    new Set(users.map((u) => u.id).filter((id) => Boolean(id) && id !== currentUserId)),
  );
  if (targetIds.length === 0) {
    return users.map((u) => ({ ...u, isFollowing: false, isFollowedBy: false }));
  }
  const [{ data: outRows }, { data: inRows }] = await Promise.all([
    supabase
      .from('follows')
      .select('following_id')
      .eq('follower_id', currentUserId)
      .in('following_id', targetIds),
    supabase
      .from('follows')
      .select('follower_id')
      .eq('following_id', currentUserId)
      .in('follower_id', targetIds),
  ]);
  const followingSet = new Set(
    (Array.isArray(outRows) ? (outRows as Array<{ following_id: string }>) : []).map((r) =>
      String(r.following_id),
    ),
  );
  const followedBySet = new Set(
    (Array.isArray(inRows) ? (inRows as Array<{ follower_id: string }>) : []).map((r) =>
      String(r.follower_id),
    ),
  );
  return users.map((u) => ({
    ...u,
    isFollowing: u.id !== currentUserId && followingSet.has(u.id),
    isFollowedBy: u.id !== currentUserId && followedBySet.has(u.id),
  }));
}

export async function handleSocialRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/users/search' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) return jsonResponse({ users: [] });

    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const [{ data }, badgeMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
        .limit(400),
      getArtistBadgesMap(),
    ]);

    const usersBase = (Array.isArray(data) ? (data as RawProfileRow[]) : [])
      .filter((r) => !blockedSet.has(r.id))
      .filter((r) => {
        const fn = (r.full_name || r.nickname || '').toLowerCase();
        const nn = (r.nickname || '').toLowerCase();
        const dp = (r.department || '').toLowerCase();
        const sk = (badgeMap.get(r.id)?.skill || '').toLowerCase();
        return fn.includes(q) || nn.includes(q) || dp.includes(q) || sk.includes(q);
      })
      .sort((a, b) =>
        (a.full_name || a.nickname || '').localeCompare(b.full_name || b.nickname || ''),
      )
      .slice(0, 30)
      .map((r) => applyArtistBadgeToUserSummary(formatUserSummary(r), badgeMap));

    const users = await attachBidirectionalFollowState(usersBase, auth.user.id);
    return jsonResponse({ users });
  }

  // @Mention autocomplete suggestions prioritized by followers, following, and DM partners
  if (path === '/api/users/mentions' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const q = (url.searchParams.get('q') || '').trim().toLowerCase().replace(/^@/, '');
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const [
      { data: followingRows },
      { data: followerRows },
      { data: sentMsgRows },
      { data: recvMsgRows },
      { data: allProfiles },
      badgeMap,
    ] = await Promise.all([
      supabase.from('follows').select('following_id').eq('follower_id', currentUserId),
      supabase.from('follows').select('follower_id').eq('following_id', currentUserId),
      supabase
        .from('messages')
        .select('receiver_id')
        .eq('sender_id', currentUserId)
        .limit(300),
      supabase
        .from('messages')
        .select('sender_id')
        .eq('receiver_id', currentUserId)
        .limit(300),
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
        .limit(400),
      getArtistBadgesMap(),
    ]);

    const priorityIds = new Set<string>();
    const addId = (id: unknown) => {
      const s = typeof id === 'string' ? id : '';
      if (s && s !== currentUserId && !blockedSet.has(s)) priorityIds.add(s);
    };
    for (const r of (followingRows as Array<{ following_id: string }> | null) ?? []) addId(r.following_id);
    for (const r of (followerRows as Array<{ follower_id: string }> | null) ?? []) addId(r.follower_id);
    for (const r of (sentMsgRows as Array<{ receiver_id: string }> | null) ?? []) addId(r.receiver_id);
    for (const r of (recvMsgRows as Array<{ sender_id: string }> | null) ?? []) addId(r.sender_id);

    const profiles = (Array.isArray(allProfiles) ? (allProfiles as RawProfileRow[]) : []).filter(
      (p) => p.id !== currentUserId && !blockedSet.has(p.id),
    );

    const matchesQuery = (p: RawProfileRow) => {
      if (!q) return true;
      const fn = (p.full_name || '').toLowerCase();
      const nn = (p.nickname || '').toLowerCase();
      return nn.includes(q) || fn.includes(q);
    };

    const prioritized = profiles.filter((p) => priorityIds.has(p.id) && matchesQuery(p));
    const others = q
      ? profiles.filter((p) => !priorityIds.has(p.id) && matchesQuery(p))
      : [];

    const sortByName = (a: RawProfileRow, b: RawProfileRow) => {
      if (q) {
        const aStarts = (a.nickname || '').toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = (b.nickname || '').toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      return (a.nickname || a.full_name || '').localeCompare(b.nickname || b.full_name || '');
    };

    prioritized.sort(sortByName);
    others.sort(sortByName);

    const combined = [...prioritized, ...others]
      .slice(0, 12)
      .map((r) => applyArtistBadgeToUserSummary(formatUserSummary(r), badgeMap));

    return jsonResponse({ users: combined });
  }

  // Resolve @username mention tap to user profile
  const byNickMatch = path.match(/^\/api\/users\/by-nickname\/([^/]+)$/);
  if (byNickMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetNick = decodeURIComponent(byNickMatch[1]).trim().replace(/^@/, '').toLowerCase();
    if (!targetNick) return errorResponse('Username required.', 400);

    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
      .limit(500);
    const found = (Array.isArray(data) ? (data as RawProfileRow[]) : []).find(
      (r) => (r.nickname || '').trim().toLowerCase() === targetNick,
    );
    if (!found || blockedSet.has(found.id)) {
      return errorResponse('User not found.', 404);
    }
    const badgeMap = await getArtistBadgesMap();
    return jsonResponse({ user: applyArtistBadgeToUserSummary(formatUserSummary(found), badgeMap) });
  }

  if (path === '/api/search' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) {
      return jsonResponse({ users: [], posts: [], statuses: [], explore: [] });
    }

    const now = Date.now();
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const [
      profilesRes,
      postsRes,
      statusesRes,
      eventsRes,
      marketRes,
      gistRes,
      crushRes,
      suRes,
      anonRes,
      badgeMap,
      statusSocialMeta,
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
        .limit(400),
      supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(300),
      supabase
        .from('statuses')
        .select('id, user_id, media_type, media_url, caption, created_at, expires_at')
        .gt('expires_at', now)
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('events')
        .select('id, organizer_id, title, description, location, event_date, flyer_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('marketplace_items')
        .select('id, seller_id, title, price_ngn, category, description, location, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('real_gist_posts')
        .select('id, user_id, content, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('crush_posts')
        .select('id, user_id, author_full_name, author_nickname, content, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('school_updates_posts')
        .select('id, author_id, content, caption, media_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('anonymous_posts')
        .select('id, content, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      getArtistBadgesMap(),
      getMetaStoreJson<{ textStatusIds?: Record<string, boolean> }>('__meta_status_social_v1', {}),
    ]);

    const profileRows = Array.isArray(profilesRes.data) ? (profilesRes.data as RawProfileRow[]) : [];
    const profileById = new Map<string, RawProfileRow>();
    for (const p of profileRows) profileById.set(p.id, p);

    const matchedUserIds = new Set<string>();
    const usersBase = profileRows
      .filter((r) => !blockedSet.has(r.id))
      .filter((r) => {
        const fn = (r.full_name || r.nickname || '').toLowerCase();
        const nn = (r.nickname || '').toLowerCase();
        const dp = (r.department || '').toLowerCase();
        const sk = (badgeMap.get(r.id)?.skill || '').toLowerCase();
        const hit = fn.includes(q) || nn.includes(q) || dp.includes(q) || sk.includes(q);
        if (hit) matchedUserIds.add(r.id);
        return hit;
      })
      .sort((a, b) =>
        (a.full_name || a.nickname || '').localeCompare(b.full_name || b.nickname || ''),
      )
      .slice(0, 25)
      .map((r) => applyArtistBadgeToUserSummary(formatUserSummary(r), badgeMap));
    const users = await attachBidirectionalFollowState(usersBase, auth.user.id);

    const rawPostRows = Array.isArray(postsRes.data)
      ? (postsRes.data as Array<Record<string, unknown>>)
      : [];
    const matchedPostRows = rawPostRows
      .filter((r) => !blockedSet.has(String(r.user_id)))
      .filter((r) => {
        const text = String(r.text || '').toLowerCase();
        const caption = String(r.caption || '').toLowerCase();
        return text.includes(q) || caption.includes(q) || matchedUserIds.has(String(r.user_id));
      })
      .slice(0, 25);

    const posts = await hydratePostsList(matchedPostRows, auth.user.id, blockedSet);

    const textStatusIds =
      statusSocialMeta.textStatusIds && typeof statusSocialMeta.textStatusIds === 'object'
        ? statusSocialMeta.textStatusIds
        : {};
    const rawStatusRows = Array.isArray(statusesRes.data)
      ? (statusesRes.data as Array<Record<string, unknown>>)
      : [];
    const missingStatusProfileIds = rawStatusRows
      .map((r) => String(r.user_id))
      .filter((uid) => !profileById.has(uid));
    if (missingStatusProfileIds.length > 0) {
      const extraProfiles = await fetchProfilesMap(missingStatusProfileIds);
      for (const [k, v] of extraProfiles.entries()) profileById.set(k, v);
    }

    const statuses: SearchStatusResult[] = rawStatusRows
      .filter((r) => !blockedSet.has(String(r.user_id)))
      .filter((r) => {
        const cap = String(r.caption || '').toLowerCase();
        const prof = profileById.get(String(r.user_id));
        const fn = (prof?.full_name || '').toLowerCase();
        const nn = (prof?.nickname || '').toLowerCase();
        return cap.includes(q) || fn.includes(q) || nn.includes(q);
      })
      .slice(0, 25)
      .map((r) => {
        const uId = String(r.user_id);
        const stId = String(r.id);
        const prof = profileById.get(uId);
        const summary = prof
          ? applyArtistBadgeToUserSummary(formatUserSummary(prof), badgeMap)
          : {
              id: uId,
              fullName: 'Kenpoly Student',
              nickname: 'student',
              department: '',
              level: '',
              profilePhoto: null,
              isOwner: false,
            };
        return {
          id: stId,
          userId: uId,
          mediaType: (r.media_type === 'video' ? 'video' : 'photo') as 'photo' | 'video',
          mediaUrl: String(r.media_url || ''),
          caption: String(r.caption || ''),
          isTextStatus: Boolean(textStatusIds[stId]),
          createdAt: Number(r.created_at) || now,
          user: summary,
        };
      });

    const explore: SearchExploreResult[] = [];

    if (Array.isArray(eventsRes.data)) {
      for (const ev of eventsRes.data as Array<Record<string, unknown>>) {
        if (blockedSet.has(String(ev.organizer_id || ''))) continue;
        const title = String(ev.title || '');
        const desc = String(ev.description || '');
        const loc = String(ev.location || '');
        if (
          title.toLowerCase().includes(q) ||
          desc.toLowerCase().includes(q) ||
          loc.toLowerCase().includes(q)
        ) {
          const mediaUrls = parseMediaUrls(typeof ev.flyer_url === 'string' ? ev.flyer_url : null, ev.media_urls);
          explore.push({
            kind: 'event',
            id: String(ev.id),
            title: title || 'Campus Event',
            subtitle: [loc, String(ev.event_date || '')].filter(Boolean).join(' · '),
            snippet: desc.slice(0, 140),
            imageUrl: mediaUrls[0] || (typeof ev.flyer_url === 'string' ? ev.flyer_url : null),
            createdAt: Number(ev.created_at) || now,
          });
        }
      }
    }

    if (Array.isArray(marketRes.data)) {
      for (const it of marketRes.data as Array<Record<string, unknown>>) {
        if (blockedSet.has(String(it.seller_id || ''))) continue;
        const title = String(it.title || '');
        const desc = String(it.description || '');
        const cat = String(it.category || '');
        const loc = String(it.location || '');
        if (
          title.toLowerCase().includes(q) ||
          desc.toLowerCase().includes(q) ||
          cat.toLowerCase().includes(q) ||
          loc.toLowerCase().includes(q)
        ) {
          const mediaUrls = parseMediaUrls(null, it.media_urls);
          const price = Number(it.price_ngn) || 0;
          explore.push({
            kind: 'marketplace',
            id: String(it.id),
            title: title || 'Marketplace Item',
            subtitle: `₦${price.toLocaleString('en-NG')}${loc ? ` · ${loc}` : ''}`,
            snippet: desc.slice(0, 140),
            imageUrl: mediaUrls[0] || null,
            createdAt: Number(it.created_at) || now,
          });
        }
      }
    }

    if (Array.isArray(gistRes.data)) {
      for (const g of gistRes.data as Array<Record<string, unknown>>) {
        const uid = String(g.user_id || '');
        if (blockedSet.has(uid)) continue;
        const content = String(g.content || '');
        const prof = profileById.get(uid);
        if (content.toLowerCase().includes(q) || matchedUserIds.has(uid)) {
          explore.push({
            kind: 'real_gist',
            id: String(g.id),
            title: prof?.full_name || prof?.nickname || 'Real Gist Post',
            subtitle: prof?.nickname ? `@${prof.nickname}` : 'Real Gist',
            snippet: content.slice(0, 140),
            imageUrl: null,
            createdAt: Number(g.created_at) || now,
          });
        }
      }
    }

    if (Array.isArray(crushRes.data)) {
      for (const c of crushRes.data as Array<Record<string, unknown>>) {
        const uid = String(c.user_id || '');
        if (blockedSet.has(uid)) continue;
        const content = String(c.content || '');
        const authorName = String(c.author_full_name || '');
        const authorNick = String(c.author_nickname || '');
        if (
          content.toLowerCase().includes(q) ||
          authorName.toLowerCase().includes(q) ||
          authorNick.toLowerCase().includes(q)
        ) {
          const mediaUrls = parseMediaUrls(null, c.media_urls);
          explore.push({
            kind: 'crush',
            id: String(c.id),
            title: authorName || 'Campus Crush',
            subtitle: authorNick ? `@${authorNick}` : 'Crush',
            snippet: content.slice(0, 140),
            imageUrl: mediaUrls[0] || null,
            createdAt: Number(c.created_at) || now,
          });
        }
      }
    }

    if (Array.isArray(suRes.data)) {
      for (const s of suRes.data as Array<Record<string, unknown>>) {
        const text = String(s.content || s.caption || '');
        if (text.toLowerCase().includes(q)) {
          const mediaUrls = parseMediaUrls(typeof s.media_url === 'string' ? s.media_url : null, s.media_urls);
          explore.push({
            kind: 'school_update',
            id: String(s.id),
            title: 'School Updates',
            subtitle: 'Official campus update',
            snippet: text.slice(0, 140),
            imageUrl: mediaUrls[0] || null,
            createdAt: Number(s.created_at) || now,
          });
        }
      }
    }

    if (Array.isArray(anonRes.data)) {
      for (const a of anonRes.data as Array<Record<string, unknown>>) {
        const content = String(a.content || '');
        if (content.toLowerCase().includes(q)) {
          // Strictly zero author identity exposed for anonymous posts
          explore.push({
            kind: 'anonymous',
            id: String(a.id),
            title: 'Anonymous Confession',
            subtitle: 'Anonymous',
            snippet: content.slice(0, 140),
            imageUrl: null,
            createdAt: Number(a.created_at) || now,
          });
        }
      }
    }

    explore.sort((a, b) => b.createdAt - a.createdAt);

    return jsonResponse({
      users,
      posts,
      statuses,
      explore: explore.slice(0, 40),
    });
  }

  if (path === '/api/explore' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : 10;

    const [{ data: usersRows }, { data: postRows }, badgeMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, created_at')
        .order('created_at', { ascending: false })
        .limit(limit + 8),
      supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(limit + 4),
      getArtistBadgesMap(),
    ]);

    const usersBase = (Array.isArray(usersRows) ? (usersRows as RawProfileRow[]) : [])
      .filter((u) => !blockedSet.has(u.id))
      .slice(0, limit)
      .map((u) => applyArtistBadgeToUserSummary(formatUserSummary(u), badgeMap));
    const users = await attachBidirectionalFollowState(usersBase, auth.user.id);

    const posts = (
      await hydratePostsList(
        Array.isArray(postRows) ? (postRows as Array<Record<string, unknown>>) : [],
        auth.user.id,
        blockedSet,
      )
    ).slice(0, limit);

    return jsonResponse({ users, posts });
  }

  const userProfileMatch = path.match(/^\/api\/users\/([^/]+)$/);
  if (userProfileMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const targetId = decodeURIComponent(userProfileMatch[1]);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 20) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const postsOnly = url.searchParams.get('postsOnly') === '1';

    if (postsOnly) {
      if (targetId !== currentUserId && (await isBlockedEitherWay(currentUserId, targetId))) {
        return errorResponse('You cannot view this profile.', 403);
      }
      const blockedSet = await getBlockedUserIdsFor(currentUserId);
      const { data: targetPosts } = await supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .eq('user_id', targetId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit);

      const rawList = Array.isArray(targetPosts) ? (targetPosts as Array<Record<string, unknown>>) : [];
      const hasMorePosts = rawList.length > limit;
      const pageList = hasMorePosts ? rawList.slice(0, limit) : rawList;
      const posts = await hydratePostsList(pageList, currentUserId, blockedSet);
      return jsonResponse({ posts, hasMorePosts });
    }

    const { data: targetRow } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', targetId)
      .maybeSingle();

    if (!targetRow) return errorResponse('User not found.', 404);
    const target = targetRow as RawProfileRow;

    if (targetId !== currentUserId) {
      const { data: blockedMe } = await supabase
        .from('blocks')
        .select('blocker_id')
        .eq('blocker_id', targetId)
        .eq('blocked_id', currentUserId)
        .maybeSingle();
      if (blockedMe) {
        return errorResponse('You cannot view this profile.', 403);
      }
    }

    let isBlockedByMe = false;
    if (targetId !== currentUserId) {
      const { data: myBlock } = await supabase
        .from('blocks')
        .select('blocker_id')
        .eq('blocker_id', currentUserId)
        .eq('blocked_id', targetId)
        .maybeSingle();
      isBlockedByMe = Boolean(myBlock);
    }

    const [
      { count: postsCount },
      { count: followersCount },
      { count: followingCount },
      { data: followCheck },
      { data: followedByCheck },
      departmentMemberCount,
      blockedSet,
      targetPostsRes,
      activeStatusGroup,
    ] = await Promise.all([
      supabase.from('posts').select('id', { head: true, count: 'exact' }).eq('user_id', targetId),
      supabase
        .from('follows')
        .select('follower_id', { head: true, count: 'exact' })
        .eq('following_id', targetId),
      supabase
        .from('follows')
        .select('following_id', { head: true, count: 'exact' })
        .eq('follower_id', targetId),
      supabase
        .from('follows')
        .select('follower_id')
        .eq('follower_id', currentUserId)
        .eq('following_id', targetId)
        .maybeSingle(),
      targetId !== currentUserId
        ? supabase
            .from('follows')
            .select('follower_id')
            .eq('follower_id', targetId)
            .eq('following_id', currentUserId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      getDepartmentMemberCountStrict(target.department, target.level),
      getBlockedUserIdsFor(currentUserId),
      isBlockedByMe
        ? Promise.resolve({ data: [] as Array<Record<string, unknown>> })
        : supabase
            .from('posts')
            .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
            .eq('user_id', targetId)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit),
      isBlockedByMe
        ? Promise.resolve(null)
        : fetchActiveStatusGroupForUser(targetId, currentUserId, target),
    ]);

    const rawPosts = Array.isArray(targetPostsRes.data)
      ? (targetPostsRes.data as Array<Record<string, unknown>>)
      : [];
    const hasMorePosts = rawPosts.length > limit;
    const pagePosts = hasMorePosts ? rawPosts.slice(0, limit) : rawPosts;
    const posts = isBlockedByMe
      ? []
      : (await hydratePostsList(pagePosts, currentUserId, blockedSet)).sort((a, b) => {
          const aPin = a.isPinned ? 1 : 0;
          const bPin = b.isPinned ? 1 : 0;
          if (aPin !== bPin) return bPin - aPin;
          if (aPin && bPin) return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
          return b.createdAt - a.createdAt;
        });

    const [summaryBase, badgeMap, coversMap] = await Promise.all([
      Promise.resolve(formatUserSummary(target)),
      getArtistBadgesMap(),
      getMetaStoreJson<Record<string, string>>(PROFILE_COVERS_KEY, {}),
    ]);
    const summary = applyArtistBadgeToUserSummary(summaryBase, badgeMap);
    const coverVideoUrl =
      typeof coversMap[targetId] === 'string' && coversMap[targetId].trim()
        ? coversMap[targetId].trim()
        : null;
    const hasActiveStatus = Boolean(activeStatusGroup && activeStatusGroup.items.length > 0);
    const activeStatusExpiresAt = hasActiveStatus
      ? Math.max(...activeStatusGroup!.items.map((it) => it.expiresAt))
      : null;
    return jsonResponse({
      profile: {
        ...summary,
        bio: summary.isOwner ? OWNER_BIO : typeof target.bio === 'string' ? target.bio : '',
        postsCount: postsCount ?? 0,
        followersCount: followersCount ?? 0,
        followingCount: followingCount ?? 0,
        isFollowing: Boolean(followCheck),
        isFollowedBy: Boolean(followedByCheck),
        isBlockedByMe,
        departmentMemberCount,
        coverVideoUrl,
        hasActiveStatus,
        activeStatusExpiresAt,
        createdAt: parseCreatedAtMs(target.created_at),
      },
      activeStatusGroup: hasActiveStatus ? activeStatusGroup : null,
      posts,
      hasMorePosts,
    });
  }

  const followersMatch = path.match(/^\/api\/users\/([^/]+)\/followers$/);
  if (followersMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(followersMatch[1]);
    if (targetId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetId))) {
      return errorResponse('Unavailable.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [blockedSet, { data: followRows }] = await Promise.all([
      getBlockedUserIdsFor(auth.user.id),
      supabase
        .from('follows')
        .select('follower_id')
        .eq('following_id', targetId)
        .order('created_at', { ascending: false }),
    ]);

    const filteredIds = (Array.isArray(followRows) ? (followRows as Array<{ follower_id: string }>) : [])
      .map((r) => r.follower_id)
      .filter((id) => !blockedSet.has(id));
    const pagedIds = filteredIds.slice(offset, offset + limit);
    const hasMore = offset + pagedIds.length < filteredIds.length;

    const profilesMap = await fetchProfilesMap(pagedIds);
    const usersBase = pagedIds
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);
    const users = await attachBidirectionalFollowState(usersBase, auth.user.id);

    return jsonResponse({ users, hasMore });
  }

  const followingMatch = path.match(/^\/api\/users\/([^/]+)\/following$/);
  if (followingMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(followingMatch[1]);
    if (targetId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetId))) {
      return errorResponse('Unavailable.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [blockedSet, { data: followRows }] = await Promise.all([
      getBlockedUserIdsFor(auth.user.id),
      supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', targetId)
        .order('created_at', { ascending: false }),
    ]);

    const filteredIds = (Array.isArray(followRows) ? (followRows as Array<{ following_id: string }>) : [])
      .map((r) => r.following_id)
      .filter((id) => !blockedSet.has(id));
    const pagedIds = filteredIds.slice(offset, offset + limit);
    const hasMore = offset + pagedIds.length < filteredIds.length;

    const profilesMap = await fetchProfilesMap(pagedIds);
    const usersBase = pagedIds
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);
    const users = await attachBidirectionalFollowState(usersBase, auth.user.id);

    return jsonResponse({ users, hasMore });
  }

  const followToggleMatch = path.match(/^\/api\/users\/([^/]+)\/follow$/);
  if (followToggleMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const targetId = decodeURIComponent(followToggleMatch[1]);

    if (targetId === currentUserId) return errorResponse('You cannot follow yourself.', 400);

    const { data: targetExists } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', targetId)
      .maybeSingle();
    if (!targetExists) return errorResponse('User not found.', 404);
    if (await isBlockedEitherWay(currentUserId, targetId)) {
      return errorResponse('Cannot follow a blocked user.', 403);
    }

    const { data: existing } = await supabase
      .from('follows')
      .select('follower_id')
      .eq('follower_id', currentUserId)
      .eq('following_id', targetId)
      .maybeSingle();

    let following = false;
    if (existing) {
      await supabase
        .from('follows')
        .delete()
        .eq('follower_id', currentUserId)
        .eq('following_id', targetId);
      following = false;
    } else {
      await supabase.from('follows').insert({
        follower_id: currentUserId,
        following_id: targetId,
        created_at: Date.now(),
      });
      following = true;
      void createNotification({
        userId: targetId,
        actorId: currentUserId,
        type: 'follow',
        entityId: currentUserId,
        messageText: 'started following you',
      });
    }

    const [{ count }, { data: followedByRow }, { count: myFollowingCount }] = await Promise.all([
      supabase
        .from('follows')
        .select('follower_id', { head: true, count: 'exact' })
        .eq('following_id', targetId),
      supabase
        .from('follows')
        .select('follower_id')
        .eq('follower_id', targetId)
        .eq('following_id', currentUserId)
        .maybeSingle(),
      supabase
        .from('follows')
        .select('following_id', { head: true, count: 'exact' })
        .eq('follower_id', currentUserId),
    ]);
    const isFollowedBy = Boolean(followedByRow);

    return jsonResponse({
      following,
      isFollowedBy,
      isMutual: following && isFollowedBy,
      followersCount: count ?? 0,
      myFollowingCount: myFollowingCount ?? 0,
    });
  }

  if (path === '/api/blocks' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { data: rows } = await supabase
      .from('blocks')
      .select('blocked_id')
      .eq('blocker_id', auth.user.id)
      .order('created_at', { ascending: false });

    const ids = (Array.isArray(rows) ? (rows as Array<{ blocked_id: string }>) : []).map(
      (r) => r.blocked_id,
    );
    const profilesMap = await fetchProfilesMap(ids);
    const users = ids
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);
    return jsonResponse({ users });
  }

  const blockMatch = path.match(/^\/api\/users\/([^/]+)\/block$/);
  if (blockMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(blockMatch[1]);
    if (targetId === auth.user.id) return errorResponse('You cannot block yourself.', 400);

    const { data: targetExists } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', targetId)
      .maybeSingle();
    if (!targetExists) return errorResponse('User not found.', 404);

    await Promise.all([
      supabase
        .from('blocks')
        .upsert(
          { blocker_id: auth.user.id, blocked_id: targetId, created_at: Date.now() },
          { onConflict: 'blocker_id,blocked_id' },
        ),
      supabase
        .from('follows')
        .delete()
        .or(
          `and(follower_id.eq.${auth.user.id},following_id.eq.${targetId}),and(follower_id.eq.${targetId},following_id.eq.${auth.user.id})`,
        ),
    ]);
    return jsonResponse({ blocked: true });
  }

  if (blockMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(blockMatch[1]);
    await supabase
      .from('blocks')
      .delete()
      .eq('blocker_id', auth.user.id)
      .eq('blocked_id', targetId);
    return jsonResponse({ blocked: false });
  }

  if (path === '/api/profile/photo' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const file = getFormFiles(formData, 'profilePhoto', 'photo')[0];
    const providedUrl =
      typeof json.profilePhotoUrl === 'string' &&
      (json.profilePhotoUrl.trim().startsWith('https://') ||
        json.profilePhotoUrl.trim().startsWith('http://'))
        ? json.profilePhotoUrl.trim()
        : '';

    let newPhotoUrl = '';
    if (providedUrl) {
      newPhotoUrl = providedUrl;
    } else if (file) {
      try {
        newPhotoUrl = await uploadFileToSupabaseStorage('avatars', file, 'jpg');
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Supabase storage upload failed.', 400);
      }
    } else {
      return errorResponse('No photo was provided.', 400);
    }

    const oldPhotoUrl = auth.user.profilePhoto;
    const { data: updated, error } = await supabase
      .from('profiles')
      .update({ profile_picture_url: newPhotoUrl })
      .eq('id', auth.user.id)
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      if (newPhotoUrl && !providedUrl) {
        void removeSupabaseStorageUrls([newPhotoUrl]);
      }
      return errorResponse(error?.message || 'Could not save profile photo to database.', 500);
    }

    if (oldPhotoUrl && oldPhotoUrl !== newPhotoUrl) {
      void removeSupabaseStorageUrls([oldPhotoUrl]);
    }

    invalidateAuthCacheByUserId(auth.user.id);
    return jsonResponse({
      profilePhoto: newPhotoUrl,
      user: formatPublicUser(updated as RawProfileRow),
    });
  }

  if (path === '/api/profile/cover-video' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const file = getFormFiles(formData, 'coverVideo', 'video')[0];
    const providedUrl =
      typeof json.coverVideoUrl === 'string' &&
      (json.coverVideoUrl.trim().startsWith('https://') ||
        json.coverVideoUrl.trim().startsWith('http://'))
        ? json.coverVideoUrl.trim()
        : '';

    const rawDuration = Number(json.durationSeconds ?? json.videoDurationSeconds);
    if (Number.isFinite(rawDuration) && rawDuration > 5.5) {
      return errorResponse('Cover video must be 5 seconds', 400);
    }

    let nextUrl = '';
    if (providedUrl) {
      nextUrl = providedUrl;
    } else if (file) {
      if (file.type && !file.type.startsWith('video/')) {
        return errorResponse('Please select a valid video file (MP4, WebM, MOV).', 400);
      }
      if (file.size > 35 * 1024 * 1024) {
        return errorResponse('Cover video file is too large. Max size is 35MB.', 400);
      }
      const ext = file.name?.split('.').pop()?.toLowerCase();
      const safeExt = ext && ['mp4', 'webm', 'mov', 'm4v'].includes(ext) ? ext : 'mp4';
      try {
        nextUrl = await uploadFileToSupabaseStorage('statuses', file, safeExt);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Cover video upload failed.', 400);
      }
    } else {
      return errorResponse('No cover video was provided.', 400);
    }

    const coversMap = await getMetaStoreJson<Record<string, string>>(PROFILE_COVERS_KEY, {});
    const oldUrl = coversMap[auth.user.id];
    const nextMap: Record<string, string> = {
      ...coversMap,
      [auth.user.id]: nextUrl,
    };
    try {
      await setMetaStoreJson(PROFILE_COVERS_KEY, 'Profile Cover Videos', nextMap);
    } catch {
      if (nextUrl && !providedUrl) {
        void removeSupabaseStorageUrls([nextUrl]);
      }
      return errorResponse('Could not save cover video. Please try again.', 500);
    }

    if (oldUrl && oldUrl !== nextUrl) {
      void removeSupabaseStorageUrls([oldUrl]);
    }

    return jsonResponse({ coverVideoUrl: nextUrl });
  }

  if (path === '/api/profile/cover-video' && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const coversMap = await getMetaStoreJson<Record<string, string>>(PROFILE_COVERS_KEY, {});
    const oldUrl = coversMap[auth.user.id];
    if (oldUrl) {
      const nextMap = { ...coversMap };
      delete nextMap[auth.user.id];
      try {
        await setMetaStoreJson(PROFILE_COVERS_KEY, 'Profile Cover Videos', nextMap);
      } catch {
        return errorResponse('Could not remove cover video. Please try again.', 500);
      }
      void removeSupabaseStorageUrls([oldUrl]);
    }
    return jsonResponse({ coverVideoUrl: null });
  }

  if (path === '/api/profile/exit-department' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);

    await supabase.from('department_group_members').delete().eq('user_id', auth.user.id);
    const { data: updated, error } = await supabase
      .from('profiles')
      .update({ department_unlocked: true })
      .eq('id', auth.user.id)
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      return errorResponse(error?.message || 'Could not exit department.', 500);
    }

    const formatted = formatPublicUser(updated as RawProfileRow);
    invalidateAuthCacheByUserId(auth.user.id);
    invalidateDeptGroupCaches(auth.user.id, formatted.department, formatted.level);
    const departmentMemberCount = await getDepartmentMemberCountStrict(
      formatted.department,
      formatted.level,
    );

    return jsonResponse({
      user: formatted,
      departmentMemberCount,
    });
  }

  if (path === '/api/profile' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const photoFile = getFormFiles(formData, 'profilePhoto')[0];

    const fullName = typeof json.fullName === 'string' ? json.fullName.trim() : user.fullName;
    const nicknameRaw = typeof json.nickname === 'string' ? json.nickname.trim() : user.nickname;
    const department = typeof json.department === 'string' ? json.department : user.department;
    const level = typeof json.level === 'string' ? json.level : user.level;
    const bioRaw = typeof json.bio === 'string' ? json.bio.trim() : user.bio;

    const oldPin = typeof json.oldPin === 'string' ? json.oldPin : '';
    const newPin = typeof json.newPin === 'string' ? json.newPin : '';
    const confirmNewPin = typeof json.confirmNewPin === 'string' ? json.confirmNewPin : '';

    if (fullName.length < 2 || fullName.length > 80) {
      return errorResponse('Full Name must be 2 to 80 characters.', 400);
    }
    if (/\s/.test(nicknameRaw)) {
      return errorResponse('Nickname cannot contain spaces.', 400);
    }
    if (!isValidNickname(nicknameRaw)) {
      return errorResponse(
        'Nickname must be 2–30 characters using only letters, numbers, underscores, dots, or hyphens.',
        400,
      );
    }

    const dupLookup = await findProfileByNickname(nicknameRaw);
    if (dupLookup.profile && dupLookup.profile.id !== user.id) {
      return errorResponse('Nickname is already taken. Please choose another.', 409);
    }

    if (bioRaw.length > 300) {
      return errorResponse('Bio cannot exceed 300 characters.', 400);
    }

    const isChangingDeptOrLevel = department !== user.department || level !== user.level;
    if (isChangingDeptOrLevel && !user.departmentUnlocked) {
      return errorResponse('You must exit your current department and level before changing them.', 400);
    }
    if (!isValidDepartment(department)) {
      return errorResponse('Please select a valid department.', 400);
    }
    if (!isValidLevel(level)) {
      return errorResponse('Please select a valid level.', 400);
    }

    let nextPinStored = String(auth.profileRow.pin || '');
    const wantsPinChange = Boolean(oldPin || newPin || confirmNewPin);
    if (wantsPinChange) {
      if (!oldPin || !newPin || !confirmNewPin) {
        return errorResponse('Enter old PIN, new PIN, and confirm new PIN.', 400);
      }
      if (!isValidPin(oldPin) || !(await verifyPinWeb(oldPin, nextPinStored))) {
        return errorResponse('Old PIN is incorrect.', 400);
      }
      if (!isValidPin(newPin)) {
        return errorResponse('New PIN must be at least 6 digits.', 400);
      }
      if (newPin !== confirmNewPin) {
        return errorResponse('New PINs do not match.', 400);
      }
      nextPinStored = await hashPinWeb(newPin);
    }

    const providedPhotoUrl =
      typeof json.profilePhotoUrl === 'string' &&
      (json.profilePhotoUrl.trim().startsWith('https://') ||
        json.profilePhotoUrl.trim().startsWith('http://'))
        ? json.profilePhotoUrl.trim()
        : '';

    let nextPhotoUrl = user.profilePhoto;
    const photoUpdated = Boolean(photoFile || providedPhotoUrl);
    if (providedPhotoUrl) {
      nextPhotoUrl = providedPhotoUrl;
    } else if (photoFile) {
      try {
        nextPhotoUrl = await uploadFileToSupabaseStorage('avatars', photoFile, 'jpg');
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Supabase storage upload failed.', 400);
      }
    }

    const finalBio = user.isOwner ? OWNER_BIO : bioRaw;
    const { data: updated, error: updErr } = await supabase
      .from('profiles')
      .update({
        full_name: fullName,
        nickname: nicknameRaw,
        department,
        level,
        bio: finalBio,
        department_unlocked: false,
        pin: nextPinStored,
        profile_picture_url: nextPhotoUrl,
      })
      .eq('id', user.id)
      .select('*')
      .maybeSingle();

    if (updErr || !updated) {
      if (photoUpdated && nextPhotoUrl && nextPhotoUrl !== user.profilePhoto) {
        void removeSupabaseStorageUrls([nextPhotoUrl]);
      }
      return errorResponse(updErr?.message || 'Could not save profile.', 409);
    }

    if (photoUpdated && user.profilePhoto && user.profilePhoto !== nextPhotoUrl) {
      void removeSupabaseStorageUrls([user.profilePhoto]);
    }

    const formatted = formatPublicUser(updated as RawProfileRow);
    invalidateAuthCacheByUserId(user.id);
    invalidateDeptGroupCaches(user.id, user.department, user.level);
    invalidateDeptGroupCaches(user.id, department, level);
    const wasUnlocked = user.departmentUnlocked;
    await ensureUserDepartmentMembershipStrict(formatted);
    if (wasUnlocked) {
      void notifyDepartmentMembersOnJoin({ department, level, joiningUserId: user.id });
    }

    const departmentMemberCount = await getDepartmentMemberCountStrict(department, level);
    return jsonResponse({
      user: formatted,
      departmentMemberCount,
    });
  }

  if (path === '/api/profile/theme' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json } = await parseRequestBody(init);
    const theme = json.theme === 'dark' ? 'dark' : json.theme === 'light' ? 'light' : null;
    if (!theme) return errorResponse('Invalid theme.', 400);
    await supabase.from('profiles').update({ theme }).eq('id', auth.user.id);
    invalidateAuthCacheByUserId(auth.user.id);
    return jsonResponse({ theme });
  }

  return null;
}
