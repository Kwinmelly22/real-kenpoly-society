import { BOOST_PLANS, isValidArtistCategory } from '../../constants/kenpoly';
import type {
  AnonymousPost,
  AnonymousReactionEmoji,
  ArtistBooking,
  ArtistProfile,
  BoriCustomPlace,
  CampusEvent,
  CrushComment,
  CrushPost,
  EventComment,
  MarketplaceBoostRequest,
  RealGistComment,
  RealGistPost,
  SchoolUpdatesAdmin,
  SchoolUpdatesPost,
  SchoolUpdatesReactionType,
  User,
} from '../../types';
import {
  generateUuid,
  isImageMime,
  isSupabaseTableMissingError,
  removeSupabaseStorageUrls,
  sha256Hex,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  ALLOWED_ANONYMOUS_EMOJIS,
  MAX_EXTRA_CHANNEL_ADMINS,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  getMetaStoreJson,
  getWatDateKey,
  getWatStartOfTodayMs,
  isBlockedEitherWay,
  isInsideBoriMap,
  jsonResponse,
  parseCreatedAtMs,
  parseMediaUrls,
  parseRequestBody,
  setMetaStoreJson,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';
import { getHydratedMarketplaceItemById } from './marketplace';

const SU_FOLLOWERS_KEY = '__meta_su_followers';
const SU_ADMINS_KEY = '__meta_su_admins';
const SU_REACTIONS_KEY = '__meta_su_reactions';
const BORI_PLACES_KEY = '__meta_bori_places';
const ANON_VOTES_KEY = '__meta_anon_votes';

type SuAdminMetaEntry = { user_id: string; added_by: string; created_at: number };
type AnonVoteStore = Record<
  string,
  {
    reactions?: Record<string, AnonymousReactionEmoji>;
    reports?: string[];
  }
>;

async function getSchoolUpdatesFollowersSet(): Promise<{ set: Set<string>; useMeta: boolean }> {
  const { data, error } = await supabase.from('school_updates_followers').select('user_id');
  if (!error && Array.isArray(data)) {
    return {
      set: new Set(data.map((r: { user_id: string }) => String(r.user_id))),
      useMeta: false,
    };
  }
  const metaList = await getMetaStoreJson<string[]>(SU_FOLLOWERS_KEY, []);
  return {
    set: new Set(Array.isArray(metaList) ? metaList : []),
    useMeta: true,
  };
}

async function getSchoolUpdatesAdminEntries(): Promise<{ entries: SuAdminMetaEntry[]; useMeta: boolean }> {
  const { data, error } = await supabase
    .from('school_updates_admins')
    .select('user_id, added_by, created_at')
    .order('created_at', { ascending: true });
  if (!error && Array.isArray(data)) {
    return {
      entries: (data as Array<Record<string, unknown>>).map((r) => ({
        user_id: String(r.user_id),
        added_by: String(r.added_by || ''),
        created_at: Number(r.created_at || 0),
      })),
      useMeta: false,
    };
  }
  const metaList = await getMetaStoreJson<SuAdminMetaEntry[]>(SU_ADMINS_KEY, []);
  return {
    entries: Array.isArray(metaList) ? metaList : [],
    useMeta: true,
  };
}

async function isSchoolUpdatesAdmin(user: User): Promise<boolean> {
  if (user.isOwner) return true;
  const { entries } = await getSchoolUpdatesAdminEntries();
  return entries.some((e) => e.user_id === user.id);
}

async function buildSchoolUpdatesAdminsList(): Promise<SchoolUpdatesAdmin[]> {
  const { entries } = await getSchoolUpdatesAdminEntries();
  const { data: ownerRows } = await supabase
    .from('profiles')
    .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, created_at')
    .eq('is_owner', true)
    .order('created_at', { ascending: true });

  const adminIds = entries.map((e) => e.user_id);
  const adminProfiles = await fetchProfilesMap(adminIds);

  const list: SchoolUpdatesAdmin[] = [];
  if (Array.isArray(ownerRows)) {
    for (const o of ownerRows as RawProfileRow[]) {
      list.push({
        ...formatUserSummary(o),
        isOwner: true,
        isMainOwner: true,
        addedAt: parseCreatedAtMs(o.created_at),
      });
    }
  }

  for (const e of entries) {
    const p = adminProfiles.get(e.user_id);
    if (!p || p.is_owner) continue;
    list.push({
      ...formatUserSummary(p),
      isMainOwner: false,
      addedAt: e.created_at,
    });
  }

  return list;
}

async function hydrateSchoolUpdatePostsList(currentUserId: string): Promise<SchoolUpdatesPost[]> {
  const { data: postRows } = await supabase
    .from('school_updates_posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  const rows = Array.isArray(postRows) ? (postRows as Array<Record<string, unknown>>) : [];
  if (rows.length === 0) return [];

  const postIds = rows.map((p) => String(p.id));
  const authorIds = rows.map((p) => String(p.author_id));
  const profilesMap = await fetchProfilesMap(authorIds);

  const countsByPost = new Map<string, { like: number; love: number; fire: number; wow: number }>();
  const myReactionByPost = new Map<string, SchoolUpdatesReactionType>();

  const { data: reactRows, error: reactErr } = await supabase
    .from('school_updates_reactions')
    .select('post_id, user_id, reaction')
    .in('post_id', postIds);

  if (!reactErr && Array.isArray(reactRows)) {
    for (const r of reactRows as Array<{
      post_id: string;
      user_id: string;
      reaction: SchoolUpdatesReactionType;
    }>) {
      if (r.reaction !== 'like' && r.reaction !== 'love' && r.reaction !== 'fire' && r.reaction !== 'wow') {
        continue;
      }
      const counts = countsByPost.get(r.post_id) || { like: 0, love: 0, fire: 0, wow: 0 };
      counts[r.reaction] += 1;
      countsByPost.set(r.post_id, counts);
      if (r.user_id === currentUserId) {
        myReactionByPost.set(r.post_id, r.reaction);
      }
    }
  } else {
    const metaReacts = await getMetaStoreJson<Record<string, Record<string, SchoolUpdatesReactionType>>>(
      SU_REACTIONS_KEY,
      {},
    );
    for (const pId of postIds) {
      const userMap = metaReacts[pId] || {};
      const counts = { like: 0, love: 0, fire: 0, wow: 0 };
      for (const [uId, rx] of Object.entries(userMap)) {
        if (rx === 'like' || rx === 'love' || rx === 'fire' || rx === 'wow') {
          counts[rx] += 1;
          if (uId === currentUserId) myReactionByPost.set(pId, rx);
        }
      }
      countsByPost.set(pId, counts);
    }
  }

  const out: SchoolUpdatesPost[] = [];
  for (const p of rows) {
    const authorId = String(p.author_id);
    const authorProf = profilesMap.get(authorId);
    if (!authorProf) continue;
    const pId = String(p.id);
    const mediaUrls = parseMediaUrls(
      typeof p.media_url === 'string' ? p.media_url : null,
      p.media_urls,
    );
    const content =
      typeof p.content === 'string' && p.content
        ? p.content
        : typeof p.caption === 'string'
          ? p.caption
          : '';
    out.push({
      id: pId,
      authorId,
      type: p.type === 'photo' || p.type === 'video' ? p.type : 'text',
      content,
      mediaUrl: mediaUrls[0] ?? (typeof p.media_url === 'string' ? p.media_url : null),
      mediaUrls,
      createdAt: Number(p.created_at),
      reactions: countsByPost.get(pId) || { like: 0, love: 0, fire: 0, wow: 0 },
      myReaction: myReactionByPost.get(pId) ?? null,
      author: formatUserSummary(authorProf),
    });
  }
  return out;
}

async function hydrateEventsList(
  currentUserId: string,
  blockedSet: Set<string>,
  singleEventId?: string,
): Promise<CampusEvent[]> {
  let query = supabase.from('events').select('*');
  if (singleEventId) {
    query = query.eq('id', singleEventId);
  } else {
    query = query.order('event_at', { ascending: true }).limit(150);
  }
  const { data: eventRows } = await query;
  const rows = (Array.isArray(eventRows) ? (eventRows as Array<Record<string, unknown>>) : []).filter(
    (e) => !blockedSet.has(String(e.organizer_id)),
  );
  if (rows.length === 0) return [];

  const eventIds = rows.map((e) => String(e.id));
  const organizerIds = rows.map((e) => String(e.organizer_id));
  const [profilesMap, { data: rsvpRows }] = await Promise.all([
    fetchProfilesMap(organizerIds),
    supabase.from('event_rsvps').select('event_id, user_id, status').in('event_id', eventIds),
  ]);

  const commentCountMap = new Map<string, number>();
  const { data: evCommentRows, error: evCommErr } = await supabase
    .from('event_comments')
    .select('event_id')
    .in('event_id', eventIds);

  if (!evCommErr && Array.isArray(evCommentRows)) {
    for (const c of evCommentRows as Array<{ event_id: string }>) {
      commentCountMap.set(c.event_id, (commentCountMap.get(c.event_id) || 0) + 1);
    }
  } else {
    const prefixedIds = eventIds.map((id) => `event:${id}`);
    const { data: fallbackCommRows } = await supabase
      .from('post_comments')
      .select('post_id')
      .in('post_id', prefixedIds);
    if (Array.isArray(fallbackCommRows)) {
      for (const c of fallbackCommRows as Array<{ post_id: string }>) {
        const cleanId = String(c.post_id).replace(/^event:/, '');
        commentCountMap.set(cleanId, (commentCountMap.get(cleanId) || 0) + 1);
      }
    }
  }

  const countsByEvent = new Map<string, { going: number; interested: number; not_going: number }>();
  const myRsvpByEvent = new Map<string, 'going' | 'interested' | 'not_going'>();
  if (Array.isArray(rsvpRows)) {
    for (const r of rsvpRows as Array<{
      event_id: string;
      user_id: string;
      status: 'going' | 'interested' | 'not_going';
    }>) {
      const entry = countsByEvent.get(r.event_id) || { going: 0, interested: 0, not_going: 0 };
      if (r.status === 'going' || r.status === 'interested' || r.status === 'not_going') {
        entry[r.status] += 1;
      }
      countsByEvent.set(r.event_id, entry);
      if (r.user_id === currentUserId) {
        myRsvpByEvent.set(r.event_id, r.status);
      }
    }
  }

  const out: CampusEvent[] = [];
  for (const e of rows) {
    const organizerId = String(e.organizer_id);
    const orgProf = profilesMap.get(organizerId);
    if (!orgProf) continue;
    const eId = String(e.id);
    const counts = countsByEvent.get(eId) || { going: 0, interested: 0, not_going: 0 };
    const eventAt = Number(e.event_at || Date.parse(`${e.event_date}T${e.event_time || '12:00'}:00`) || e.created_at);
    out.push({
      id: eId,
      organizerId,
      title: String(e.title || ''),
      description: String(e.description || ''),
      location: String(e.location || ''),
      dressCode: String(e.dress_code || ''),
      eventDate: String(e.event_date || ''),
      eventTime: String(e.event_time || ''),
      eventAt,
      photoUrl: String(e.photo_url || ''),
      createdAt: Number(e.created_at),
      goingCount: counts.going,
      interestedCount: counts.interested,
      notGoingCount: counts.not_going,
      myRsvp: myRsvpByEvent.get(eId) ?? null,
      commentsCount: commentCountMap.get(eId) ?? 0,
      organizer: formatUserSummary(orgProf),
    });
  }
  return out;
}

async function hydrateArtistsList(
  rows: Array<Record<string, unknown>>,
  currentUserId: string,
): Promise<ArtistProfile[]> {
  if (rows.length === 0) return [];
  const artistIds = rows.map((r) => String(r.id));
  const userIds = rows.map((r) => String(r.user_id));

  const [profilesMap, { data: followRows }, { data: bookingRows }] = await Promise.all([
    fetchProfilesMap(userIds),
    supabase.from('artist_follows').select('artist_id, follower_id').in('artist_id', artistIds),
    supabase.from('artist_bookings').select('artist_id').in('artist_id', artistIds),
  ]);

  const followCountMap = new Map<string, number>();
  const myFollowSet = new Set<string>();
  if (Array.isArray(followRows)) {
    for (const f of followRows as Array<{ artist_id: string; follower_id: string }>) {
      followCountMap.set(f.artist_id, (followCountMap.get(f.artist_id) || 0) + 1);
      if (f.follower_id === currentUserId) myFollowSet.add(f.artist_id);
    }
  }

  const bookingCountMap = new Map<string, number>();
  if (Array.isArray(bookingRows)) {
    for (const b of bookingRows as Array<{ artist_id: string }>) {
      bookingCountMap.set(b.artist_id, (bookingCountMap.get(b.artist_id) || 0) + 1);
    }
  }

  const out: ArtistProfile[] = [];
  for (const r of rows) {
    const userId = String(r.user_id);
    const prof = profilesMap.get(userId);
    if (!prof) continue;
    const summary = formatUserSummary(prof);
    const portfolioUrls = parseMediaUrls(null, r.portfolio_urls);
    const artistId = String(r.id);
    out.push({
      id: artistId,
      userId,
      stageName: String(r.stage_name || ''),
      category: String(r.category || ''),
      bio: String(r.bio || ''),
      location: String(r.location || ''),
      coverPhotoUrl:
        (typeof r.cover_photo_url === 'string' && r.cover_photo_url) ||
        portfolioUrls[0] ||
        summary.profilePhoto ||
        null,
      portfolioUrls,
      followersCount: followCountMap.get(artistId) ?? 0,
      bookingsCount: bookingCountMap.get(artistId) ?? 0,
      isFollowing: myFollowSet.has(artistId),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at || r.created_at),
      user: summary,
    });
  }
  return out;
}

async function hydrateArtistBookingsList(
  rows: Array<Record<string, unknown>>,
): Promise<ArtistBooking[]> {
  if (rows.length === 0) return [];
  const requesterIds = rows.map((r) => String(r.requester_id));
  const artistIds = rows.map((r) => String(r.artist_id));
  const [profilesMap, { data: artistRows }] = await Promise.all([
    fetchProfilesMap(requesterIds),
    supabase
      .from('artist_profiles')
      .select('id, stage_name, category, cover_photo_url')
      .in('id', artistIds),
  ]);

  const artistMap = new Map<string, { stage_name: string; category: string; cover_photo_url: string | null }>();
  if (Array.isArray(artistRows)) {
    for (const a of artistRows as Array<Record<string, unknown>>) {
      artistMap.set(String(a.id), {
        stage_name: String(a.stage_name || ''),
        category: String(a.category || ''),
        cover_photo_url: typeof a.cover_photo_url === 'string' ? a.cover_photo_url : null,
      });
    }
  }

  const out: ArtistBooking[] = [];
  for (const b of rows) {
    const reqProf = profilesMap.get(String(b.requester_id));
    if (!reqProf) continue;
    const artistMeta = artistMap.get(String(b.artist_id));
    out.push({
      id: String(b.id),
      artistId: String(b.artist_id),
      artistUserId: String(b.artist_user_id),
      requesterId: String(b.requester_id),
      bookingType: b.booking_type === 'collab' ? 'collab' : 'book',
      eventDate: String(b.event_date || ''),
      budgetNote: String(b.budget_note || ''),
      message: String(b.message || ''),
      status: b.status === 'accepted' || b.status === 'declined' ? b.status : 'pending',
      createdAt: Number(b.created_at),
      updatedAt: Number(b.updated_at || b.created_at),
      requester: formatUserSummary(reqProf),
      artistStageName: artistMeta?.stage_name,
      artistCategory: artistMeta?.category,
      artistPhotoUrl: artistMeta?.cover_photo_url ?? null,
    });
  }
  return out;
}

export async function handleExploreRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  // =========================================================================
  // SCHOOL UPDATES
  // =========================================================================
  if (path === '/api/school-updates' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const [{ data: channelRow }, followers, admins, posts, isAdm] = await Promise.all([
      supabase.from('school_updates_channel').select('*').eq('id', 'main').maybeSingle(),
      getSchoolUpdatesFollowersSet(),
      buildSchoolUpdatesAdminsList(),
      hydrateSchoolUpdatePostsList(user.id),
      isSchoolUpdatesAdmin(user),
    ]);

    return jsonResponse({
      channel: {
        name: channelRow?.name || 'School Updates',
        description:
          channelRow?.description ||
          'Stay informed about what is happening at Kenpoly. Important school announcements and campus updates.',
        channelPhoto: channelRow?.channel_photo ?? null,
        followersCount: followers.set.size,
        isFollowing: followers.set.has(user.id),
        isAdmin: isAdm,
        isOwner: user.isOwner,
      },
      admins,
      posts,
    });
  }

  if (path === '/api/school-updates/follow' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;

    const followers = await getSchoolUpdatesFollowersSet();
    let following = false;
    if (!followers.useMeta) {
      if (followers.set.has(userId)) {
        await supabase.from('school_updates_followers').delete().eq('user_id', userId);
        followers.set.delete(userId);
        following = false;
      } else {
        await supabase.from('school_updates_followers').upsert(
          { user_id: userId, created_at: Date.now() },
          { onConflict: 'user_id' },
        );
        followers.set.add(userId);
        following = true;
      }
    } else {
      if (followers.set.has(userId)) {
        followers.set.delete(userId);
        following = false;
      } else {
        followers.set.add(userId);
        following = true;
      }
      await setMetaStoreJson(SU_FOLLOWERS_KEY, 'School Updates Followers Fallback', Array.from(followers.set));
    }

    return jsonResponse({ following, followersCount: followers.set.size });
  }

  if (path === '/api/school-updates/channel' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can update channel info.', 403);
    }

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'channelPhoto');
    const { data: existing } = await supabase
      .from('school_updates_channel')
      .select('description, channel_photo')
      .eq('id', 'main')
      .maybeSingle();

    const hasDesc = typeof json.description === 'string';
    const nextDesc = hasDesc
      ? String(json.description).trim()
      : existing?.description || 'Important school announcements and campus updates.';
    if (nextDesc.length > 300) {
      return errorResponse('Description cannot exceed 300 characters.', 400);
    }

    const oldPhoto = existing?.channel_photo ?? null;
    const nextPhoto = files[0]
      ? await uploadFileToSupabaseStorage('avatars', files[0])
      : oldPhoto;

    await supabase.from('school_updates_channel').upsert(
      {
        id: 'main',
        name: 'School Updates',
        description: nextDesc,
        channel_photo: nextPhoto,
        updated_at: Date.now(),
      },
      { onConflict: 'id' },
    );

    if (files[0] && oldPhoto && oldPhoto !== nextPhoto) {
      void removeSupabaseStorageUrls([oldPhoto]);
    }

    return jsonResponse({ description: nextDesc, channelPhoto: nextPhoto });
  }

  if (path === '/api/school-updates/posts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    if (!(await isSchoolUpdatesAdmin(user))) {
      return errorResponse('Only Admins can post in School Updates.', 403);
    }

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'media');
    const type =
      typeof json.type === 'string' ? json.type.trim() : files.length > 0 ? '' : 'text';
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (type !== 'text' && type !== 'photo' && type !== 'video') {
      return errorResponse('Post type must be text, photo, or video.', 400);
    }
    if (content.length > 2000) {
      return errorResponse('Post text cannot exceed 2000 characters.', 400);
    }
    if (type === 'text' && !content) {
      return errorResponse('Please write an update to post.', 400);
    }

    const mediaCheck = validatePostMediaSelection(type, files);
    if (!mediaCheck.ok) {
      return errorResponse(mediaCheck.error, 400);
    }
    if (type === 'video') {
      const dur = validateVideoDurationInput(json.videoDurationSeconds);
      if (!dur.ok) return errorResponse(dur.error, 400);
    }

    const mediaUrls =
      mediaCheck.selectedFiles.length > 0
        ? await uploadFilesToSupabaseStorage('posts', mediaCheck.selectedFiles)
        : [];
    const primaryUrl = mediaUrls[0] ?? null;
    const postId = generateUuid();
    const createdAt = Date.now();

    const { error } = await supabase.from('school_updates_posts').insert({
      id: postId,
      author_id: user.id,
      type,
      content,
      caption: content,
      media_url: primaryUrl,
      media_urls: mediaUrls,
      created_at: createdAt,
    });
    if (error) return errorResponse(error.message || 'Could not publish school update.', 500);

    // Notify users
    const { data: recipients } = await supabase
      .from('profiles')
      .select('id')
      .neq('id', user.id)
      .limit(300);

    if (Array.isArray(recipients) && recipients.length > 0) {
      const snippet = content
        ? content.slice(0, 120)
        : type === 'photo'
          ? 'Posted new photos in School Updates'
          : 'Posted a new video in School Updates';
      await Promise.allSettled(
        (recipients as Array<{ id: string }>).map((r) =>
          createNotification({
            userId: r.id,
            actorId: user.id,
            type: 'admin_announcement',
            entityId: postId,
            messageText: `School Updates: ${snippet}`,
          }),
        ),
      );
    }

    return jsonResponse(
      {
        post: {
          id: postId,
          authorId: user.id,
          type,
          content,
          mediaUrl: primaryUrl,
          mediaUrls,
          createdAt,
          reactions: { like: 0, love: 0, fire: 0, wow: 0 },
          myReaction: null,
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
      },
      201,
    );
  }

  const suReactMatch = path.match(/^\/api\/school-updates\/posts\/([^/]+)\/react$/);
  if (suReactMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const postId = decodeURIComponent(suReactMatch[1]);
    const { json } = await parseRequestBody(init);
    const reaction = typeof json.reaction === 'string' ? json.reaction.trim() : '';

    if (reaction !== 'like' && reaction !== 'love' && reaction !== 'fire' && reaction !== 'wow') {
      return errorResponse('Invalid reaction. Use like, love, fire, or wow.', 400);
    }

    const { data: post } = await supabase
      .from('school_updates_posts')
      .select('id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('School update post not found.', 404);

    const { data: existing, error: selErr } = await supabase
      .from('school_updates_reactions')
      .select('reaction')
      .eq('post_id', postId)
      .eq('user_id', userId)
      .maybeSingle();

    let myReaction: SchoolUpdatesReactionType | null = null;
    const reactions = { like: 0, love: 0, fire: 0, wow: 0 };

    if (!selErr) {
      if (existing && existing.reaction === reaction) {
        await supabase
          .from('school_updates_reactions')
          .delete()
          .eq('post_id', postId)
          .eq('user_id', userId);
        myReaction = null;
      } else {
        await supabase.from('school_updates_reactions').upsert(
          { post_id: postId, user_id: userId, reaction, created_at: Date.now() },
          { onConflict: 'post_id,user_id' },
        );
        myReaction = reaction;
      }
      const { data: rows } = await supabase
        .from('school_updates_reactions')
        .select('reaction')
        .eq('post_id', postId);
      if (Array.isArray(rows)) {
        for (const r of rows as Array<{ reaction: SchoolUpdatesReactionType }>) {
          if (r.reaction in reactions) reactions[r.reaction] += 1;
        }
      }
    } else {
      const meta = await getMetaStoreJson<Record<string, Record<string, SchoolUpdatesReactionType>>>(
        SU_REACTIONS_KEY,
        {},
      );
      const postMap = meta[postId] || {};
      if (postMap[userId] === reaction) {
        delete postMap[userId];
        myReaction = null;
      } else {
        postMap[userId] = reaction;
        myReaction = reaction;
      }
      meta[postId] = postMap;
      await setMetaStoreJson(SU_REACTIONS_KEY, 'School Updates Reactions Fallback', meta);
      for (const rx of Object.values(postMap)) {
        if (rx in reactions) reactions[rx] += 1;
      }
    }

    return jsonResponse({ myReaction, reactions });
  }

  const suPostDeleteMatch = path.match(/^\/api\/school-updates\/posts\/([^/]+)$/);
  if (suPostDeleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(suPostDeleteMatch[1]);

    const { data: post } = await supabase
      .from('school_updates_posts')
      .select('id, author_id, media_url, media_urls')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    const isAdm = await isSchoolUpdatesAdmin(user);
    if (!user.isOwner && !(post.author_id === user.id && isAdm)) {
      return errorResponse('Only the App Owner or posting Admin can delete this update.', 403);
    }

    await supabase.from('school_updates_posts').delete().eq('id', postId);
    await supabase.from('school_updates_reactions').delete().eq('post_id', postId);
    void removeSupabaseStorageUrls(parseMediaUrls(post.media_url, post.media_urls));
    return jsonResponse({ ok: true });
  }

  if (path === '/api/school-updates/admins/search' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can manage School Updates Admins.', 403);
    }

    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) return jsonResponse({ users: [] });

    const [{ entries }, { data: allProfiles }] = await Promise.all([
      getSchoolUpdatesAdminEntries(),
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
        .eq('is_owner', false)
        .limit(400),
    ]);
    const existingIds = new Set(entries.map((e) => e.user_id));

    const users = (Array.isArray(allProfiles) ? (allProfiles as RawProfileRow[]) : [])
      .filter((u) => !existingIds.has(u.id))
      .filter((u) => {
        const fn = (u.full_name || u.nickname || '').toLowerCase();
        const nn = (u.nickname || '').toLowerCase();
        return fn.includes(q) || nn.includes(q);
      })
      .slice(0, 20)
      .map(formatUserSummary);

    return jsonResponse({ users });
  }

  if (path === '/api/school-updates/admins' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can add School Updates Admins.', 403);
    }

    const { json } = await parseRequestBody(init);
    const targetUserId = typeof json.userId === 'string' ? json.userId.trim() : '';
    if (!targetUserId) return errorResponse('Please select a user to add as Admin.', 400);

    const { data: target } = await supabase
      .from('profiles')
      .select('id, is_owner')
      .eq('id', targetUserId)
      .maybeSingle();
    if (!target) return errorResponse('User not found.', 404);
    if (target.is_owner) return errorResponse('App Owner is already the main Admin.', 400);

    const state = await getSchoolUpdatesAdminEntries();
    if (state.entries.some((e) => e.user_id === targetUserId)) {
      return errorResponse('This user is already a School Updates Admin.', 409);
    }
    if (state.entries.length >= MAX_EXTRA_CHANNEL_ADMINS) {
      return errorResponse('You can only add up to 6 additional admins.', 400);
    }

    const now = Date.now();
    if (!state.useMeta) {
      await supabase.from('school_updates_admins').insert({
        user_id: targetUserId,
        added_by: auth.user.id,
        created_at: now,
      });
    } else {
      state.entries.push({ user_id: targetUserId, added_by: auth.user.id, created_at: now });
      await setMetaStoreJson(SU_ADMINS_KEY, 'School Updates Admins Fallback', state.entries);
    }

    return jsonResponse({ admins: await buildSchoolUpdatesAdminsList() }, 201);
  }

  const suAdminDeleteMatch = path.match(/^\/api\/school-updates\/admins\/([^/]+)$/);
  if (suAdminDeleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can remove School Updates Admins.', 403);
    }

    const targetUserId = decodeURIComponent(suAdminDeleteMatch[1]);
    if (targetUserId === auth.user.id) {
      return errorResponse('Cannot remove main App Owner Admin.', 400);
    }

    const state = await getSchoolUpdatesAdminEntries();
    if (!state.useMeta) {
      await supabase.from('school_updates_admins').delete().eq('user_id', targetUserId);
    } else {
      const next = state.entries.filter((e) => e.user_id !== targetUserId);
      await setMetaStoreJson(SU_ADMINS_KEY, 'School Updates Admins Fallback', next);
    }

    return jsonResponse({ admins: await buildSchoolUpdatesAdminsList() });
  }

  // =========================================================================
  // EVENTS
  // =========================================================================
  if (path === '/api/events' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const allEvents = await hydrateEventsList(auth.user.id, blockedSet);
    const now = Date.now();
    const upcoming = allEvents.filter((e) => e.eventAt >= now).sort((a, b) => a.eventAt - b.eventAt);
    const past = allEvents.filter((e) => e.eventAt < now).sort((a, b) => b.eventAt - a.eventAt);
    return jsonResponse({ upcoming, past });
  }

  if (path === '/api/events' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'photo');
    const photoFile = files[0];

    const title = typeof json.title === 'string' ? json.title.trim() : '';
    const eventDate = typeof json.eventDate === 'string' ? json.eventDate.trim() : '';
    const eventTime = typeof json.eventTime === 'string' ? json.eventTime.trim() : '';
    const location = typeof json.location === 'string' ? json.location.trim() : '';
    const dressCode = typeof json.dressCode === 'string' ? json.dressCode.trim() : '';
    const description = typeof json.description === 'string' ? json.description.trim() : '';

    if (!title || title.length > 140) {
      return errorResponse('Event name is required (max 140 characters).', 400);
    }
    if (!photoFile || !isImageMime(photoFile.type)) {
      return errorResponse('Please upload an event photo or flyer.', 400);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      return errorResponse('Please choose a valid event date.', 400);
    }
    if (!/^\d{2}:\d{2}$/.test(eventTime)) {
      return errorResponse('Please choose a valid event time.', 400);
    }
    if (!location || location.length > 160) {
      return errorResponse('Location in Bori is required (max 160 characters).', 400);
    }
    if (dressCode.length > 120) {
      return errorResponse('Dress code cannot exceed 120 characters.', 400);
    }
    if (!description || description.length > 2000) {
      return errorResponse('Event description is required (max 2000 characters).', 400);
    }

    const rawEventAt = Number(json.eventAt);
    const fallbackParsed = new Date(`${eventDate}T${eventTime}:00`).getTime();
    const eventAt =
      Number.isFinite(rawEventAt) && rawEventAt > 0 ? Math.round(rawEventAt) : fallbackParsed;
    if (!Number.isFinite(eventAt) || eventAt <= 0) {
      return errorResponse('Invalid event date and time.', 400);
    }

    const photoUrl = await uploadFileToSupabaseStorage('posts', photoFile);
    const eventId = generateUuid();
    const createdAt = Date.now();

    const { error } = await supabase.from('events').insert({
      id: eventId,
      organizer_id: user.id,
      title,
      description,
      location,
      dress_code: dressCode,
      event_date: eventDate,
      event_time: eventTime,
      event_at: eventAt,
      photo_url: photoUrl,
      created_at: createdAt,
    });
    if (error) return errorResponse(error.message || 'Could not create event.', 500);

    return jsonResponse(
      {
        event: {
          id: eventId,
          organizerId: user.id,
          title,
          description,
          location,
          dressCode,
          eventDate,
          eventTime,
          eventAt,
          photoUrl,
          createdAt,
          goingCount: 0,
          interestedCount: 0,
          notGoingCount: 0,
          myRsvp: null,
          commentsCount: 0,
          organizer: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
      },
      201,
    );
  }

  const eventRsvpMatch = path.match(/^\/api\/events\/([^/]+)\/rsvp$/);
  if (eventRsvpMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const eventId = decodeURIComponent(eventRsvpMatch[1]);
    const { json } = await parseRequestBody(init);
    const status = typeof json.status === 'string' ? json.status.trim() : '';

    if (status !== 'going' && status !== 'interested' && status !== 'not_going') {
      return errorResponse('RSVP status must be going, interested, or not_going.', 400);
    }

    const { data: ev } = await supabase
      .from('events')
      .select('id, organizer_id')
      .eq('id', eventId)
      .maybeSingle();
    if (!ev) return errorResponse('Event not found.', 404);
    if (await isBlockedEitherWay(userId, ev.organizer_id)) {
      return errorResponse('Cannot RSVP to this event.', 403);
    }

    const { data: existing } = await supabase
      .from('event_rsvps')
      .select('status')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .maybeSingle();

    let myRsvp: 'going' | 'interested' | 'not_going' | null = null;
    if (existing && existing.status === status) {
      await supabase.from('event_rsvps').delete().eq('event_id', eventId).eq('user_id', userId);
      myRsvp = null;
    } else {
      const now = Date.now();
      await supabase.from('event_rsvps').upsert(
        { event_id: eventId, user_id: userId, status, updated_at: now, created_at: now },
        { onConflict: 'event_id,user_id' },
      );
      myRsvp = status;
    }

    const { data: rsvps } = await supabase
      .from('event_rsvps')
      .select('status')
      .eq('event_id', eventId);

    let goingCount = 0;
    let interestedCount = 0;
    let notGoingCount = 0;
    if (Array.isArray(rsvps)) {
      for (const r of rsvps as Array<{ status: string }>) {
        if (r.status === 'going') goingCount += 1;
        else if (r.status === 'interested') interestedCount += 1;
        else if (r.status === 'not_going') notGoingCount += 1;
      }
    }

    return jsonResponse({ myRsvp, goingCount, interestedCount, notGoingCount });
  }

  const eventCommentsMatch = path.match(/^\/api\/events\/([^/]+)\/comments$/);
  if (eventCommentsMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const eventId = decodeURIComponent(eventCommentsMatch[1]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    const { data: ev } = await supabase
      .from('events')
      .select('id, organizer_id, title')
      .eq('id', eventId)
      .maybeSingle();
    if (!ev) return errorResponse('Event not found.', 404);
    if (await isBlockedEitherWay(user.id, ev.organizer_id)) {
      return errorResponse('Cannot comment on this event.', 403);
    }

    const commentId = generateUuid();
    const createdAt = Date.now();
    let commentsCount = 1;

    const { error: evInsErr } = await supabase.from('event_comments').insert({
      id: commentId,
      event_id: eventId,
      user_id: user.id,
      content,
      created_at: createdAt,
    });

    if (evInsErr && isSupabaseTableMissingError(evInsErr)) {
      await supabase.from('post_comments').insert({
        id: commentId,
        post_id: `event:${eventId}`,
        user_id: user.id,
        content,
        media_urls: [],
        created_at: createdAt,
      });
      const { count } = await supabase
        .from('post_comments')
        .select('id', { head: true, count: 'exact' })
        .eq('post_id', `event:${eventId}`);
      commentsCount = typeof count === 'number' ? count : 1;
    } else if (evInsErr) {
      return errorResponse(evInsErr.message || 'Could not post comment.', 500);
    } else {
      const { count } = await supabase
        .from('event_comments')
        .select('id', { head: true, count: 'exact' })
        .eq('event_id', eventId);
      commentsCount = typeof count === 'number' ? count : 1;
    }

    await createNotification({
      userId: ev.organizer_id,
      actorId: user.id,
      type: 'event_comment',
      entityId: eventId,
      messageText: `commented on your event "${ev.title}"`,
    });

    return jsonResponse(
      {
        comment: {
          id: commentId,
          eventId,
          userId: user.id,
          content,
          createdAt,
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        } satisfies EventComment,
        commentsCount,
      },
      201,
    );
  }

  const singleEventMatch = path.match(/^\/api\/events\/([^/]+)$/);
  if (singleEventMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const eventId = decodeURIComponent(singleEventMatch[1]);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const list = await hydrateEventsList(auth.user.id, blockedSet, eventId);
    if (list.length === 0) return errorResponse('Event not found.', 404);

    let rawComments: Array<Record<string, unknown>> = [];
    const { data: evComms, error: evCommErr } = await supabase
      .from('event_comments')
      .select('*')
      .eq('event_id', eventId)
      .order('created_at', { ascending: true });

    if (!evCommErr && Array.isArray(evComms)) {
      rawComments = evComms as Array<Record<string, unknown>>;
    } else {
      const { data: fbComms } = await supabase
        .from('post_comments')
        .select('*')
        .eq('post_id', `event:${eventId}`)
        .order('created_at', { ascending: true });
      rawComments = Array.isArray(fbComms) ? (fbComms as Array<Record<string, unknown>>) : [];
    }

    const commAuthors = await fetchProfilesMap(rawComments.map((c) => String(c.user_id)));
    const comments: EventComment[] = [];
    for (const c of rawComments) {
      const uId = String(c.user_id);
      if (blockedSet.has(uId)) continue;
      const prof = commAuthors.get(uId);
      if (!prof) continue;
      comments.push({
        id: String(c.id),
        eventId,
        userId: uId,
        content: String(c.content || ''),
        createdAt: Number(c.created_at),
        author: formatUserSummary(prof),
      });
    }

    return jsonResponse({ event: list[0], comments });
  }

  if (singleEventMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const eventId = decodeURIComponent(singleEventMatch[1]);

    const { data: ev } = await supabase
      .from('events')
      .select('id, organizer_id, photo_url')
      .eq('id', eventId)
      .maybeSingle();
    if (!ev) return errorResponse('Event not found.', 404);
    if (ev.organizer_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('Only the event organizer can delete this event.', 403);
    }

    await supabase.from('events').delete().eq('id', eventId);
    await supabase.from('event_rsvps').delete().eq('event_id', eventId);
    await supabase.from('event_comments').delete().eq('event_id', eventId);
    await supabase.from('post_comments').delete().eq('post_id', `event:${eventId}`);
    void removeSupabaseStorageUrls([ev.photo_url]);
    return jsonResponse({ ok: true });
  }

  // =========================================================================
  // REAL GIST
  // =========================================================================
  if (path === '/api/real-gist' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const { data: gistRows } = await supabase
      .from('real_gist_posts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    const visibleRows = (Array.isArray(gistRows) ? (gistRows as Array<Record<string, unknown>>) : []).filter(
      (g) => !blockedSet.has(String(g.user_id)),
    );
    if (visibleRows.length === 0) return jsonResponse({ posts: [] });

    const postIds = visibleRows.map((p) => String(p.id));
    const authorIds = visibleRows.map((p) => String(p.user_id));

    const [{ data: likeRows }, { data: commentRows }] = await Promise.all([
      supabase.from('real_gist_likes').select('post_id, user_id').in('post_id', postIds),
      supabase
        .from('real_gist_comments')
        .select('*')
        .in('post_id', postIds)
        .order('created_at', { ascending: true }),
    ]);

    const cRows = Array.isArray(commentRows) ? (commentRows as Array<Record<string, unknown>>) : [];
    const profilesMap = await fetchProfilesMap([...authorIds, ...cRows.map((c) => String(c.user_id))]);

    const likesCountMap = new Map<string, number>();
    const likedByMeSet = new Set<string>();
    if (Array.isArray(likeRows)) {
      for (const l of likeRows as Array<{ post_id: string; user_id: string }>) {
        likesCountMap.set(l.post_id, (likesCountMap.get(l.post_id) || 0) + 1);
        if (l.user_id === currentUserId) likedByMeSet.add(l.post_id);
      }
    }

    const commentsByPost = new Map<string, RealGistComment[]>();
    for (const c of cRows) {
      const cUid = String(c.user_id);
      if (blockedSet.has(cUid)) continue;
      const cProf = profilesMap.get(cUid);
      if (!cProf) continue;
      const pId = String(c.post_id);
      const list = commentsByPost.get(pId) || [];
      list.push({
        id: String(c.id),
        postId: pId,
        userId: cUid,
        content: String(c.content || ''),
        createdAt: Number(c.created_at),
        author: formatUserSummary(cProf),
      });
      commentsByPost.set(pId, list);
    }

    const posts: RealGistPost[] = [];
    for (const p of visibleRows) {
      const uId = String(p.user_id);
      const prof = profilesMap.get(uId);
      if (!prof) continue;
      const pId = String(p.id);
      const comments = commentsByPost.get(pId) || [];
      posts.push({
        id: pId,
        userId: uId,
        content: String(p.content || ''),
        createdAt: Number(p.created_at),
        likesCount: likesCountMap.get(pId) ?? 0,
        likedByMe: likedByMeSet.has(pId),
        commentsCount: comments.length,
        comments,
        author: formatUserSummary(prof),
      });
    }

    return jsonResponse({ posts });
  }

  if (path === '/api/real-gist' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 2000) {
      return errorResponse('Gist post must be 1 to 2000 characters.', 400);
    }

    const postId = generateUuid();
    const createdAt = Date.now();
    const { error } = await supabase.from('real_gist_posts').insert({
      id: postId,
      user_id: user.id,
      content,
      created_at: createdAt,
    });
    if (error) return errorResponse(error.message || 'Could not post gist.', 500);

    return jsonResponse(
      {
        post: {
          id: postId,
          userId: user.id,
          content,
          createdAt,
          likesCount: 0,
          likedByMe: false,
          commentsCount: 0,
          comments: [],
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
      },
      201,
    );
  }

  const gistLikeMatch = path.match(/^\/api\/real-gist\/([^/]+)\/like$/);
  if (gistLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const postId = decodeURIComponent(gistLikeMatch[1]);

    const { data: post } = await supabase
      .from('real_gist_posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Gist post not found.', 404);
    if (await isBlockedEitherWay(userId, post.user_id)) {
      return errorResponse('Action unavailable.', 403);
    }

    const { data: existing } = await supabase
      .from('real_gist_likes')
      .select('post_id')
      .eq('post_id', postId)
      .eq('user_id', userId)
      .maybeSingle();

    let liked = false;
    if (existing) {
      await supabase.from('real_gist_likes').delete().eq('post_id', postId).eq('user_id', userId);
      liked = false;
    } else {
      await supabase
        .from('real_gist_likes')
        .upsert({ post_id: postId, user_id: userId, created_at: Date.now() }, { onConflict: 'post_id,user_id' });
      liked = true;
      await createNotification({
        userId: post.user_id,
        actorId: userId,
        type: 'gist_like',
        entityId: postId,
        messageText: 'liked your post in Real Gist',
      });
    }

    const { count } = await supabase
      .from('real_gist_likes')
      .select('post_id', { head: true, count: 'exact' })
      .eq('post_id', postId);

    return jsonResponse({ liked, likesCount: typeof count === 'number' ? count : 0 });
  }

  const gistCommentsMatch = path.match(/^\/api\/real-gist\/([^/]+)\/comments$/);
  if (gistCommentsMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(gistCommentsMatch[1]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    const { data: post } = await supabase
      .from('real_gist_posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Gist post not found.', 404);
    if (await isBlockedEitherWay(user.id, post.user_id)) {
      return errorResponse('Action unavailable.', 403);
    }

    const commentId = generateUuid();
    const createdAt = Date.now();
    await supabase.from('real_gist_comments').insert({
      id: commentId,
      post_id: postId,
      user_id: user.id,
      content,
      created_at: createdAt,
    });

    await createNotification({
      userId: post.user_id,
      actorId: user.id,
      type: 'gist_comment',
      entityId: postId,
      messageText: 'commented on your post in Real Gist',
    });

    const { count } = await supabase
      .from('real_gist_comments')
      .select('id', { head: true, count: 'exact' })
      .eq('post_id', postId);

    return jsonResponse(
      {
        comment: {
          id: commentId,
          postId,
          userId: user.id,
          content,
          createdAt,
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
        commentsCount: typeof count === 'number' ? count : 1,
      },
      201,
    );
  }

  const gistDeleteMatch = path.match(/^\/api\/real-gist\/([^/]+)$/);
  if (gistDeleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(gistDeleteMatch[1]);

    const { data: post } = await supabase
      .from('real_gist_posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Gist post not found.', 404);
    if (post.user_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('Only the post owner can delete this post.', 403);
    }

    await supabase.from('real_gist_posts').delete().eq('id', postId);
    await supabase.from('real_gist_likes').delete().eq('post_id', postId);
    await supabase.from('real_gist_comments').delete().eq('post_id', postId);
    return jsonResponse({ ok: true });
  }

  // =========================================================================
  // ANALYTICS & OWNER DASHBOARD
  // =========================================================================
  if (path === '/api/analytics/visit' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const now = Date.now();
    const visitDate = getWatDateKey(now);

    const { error } = await supabase.from('app_visits').insert({
      id: generateUuid(),
      user_id: user.id,
      department: user.department,
      level: user.level,
      visit_date: visitDate,
      created_at: now,
    });

    if (error && isSupabaseTableMissingError(error)) {
      const visits = await getMetaStoreJson<
        Array<{ user_id: string; department: string; level: string; created_at: number }>
      >(`__meta_visits:${visitDate}`, []);
      visits.push({ user_id: user.id, department: user.department, level: user.level, created_at: now });
      await setMetaStoreJson(`__meta_visits:${visitDate}`, `Visits ${visitDate}`, visits.slice(-1500));
    }

    await supabase.from('profiles').update({ last_seen_at: now }).eq('id', user.id);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/analytics/heartbeat' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    await supabase.from('profiles').update({ last_seen_at: Date.now() }).eq('id', auth.user.id);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/analytics/leave' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    await supabase.from('profiles').update({ last_seen_at: 0 }).eq('id', auth.user.id);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/owner/stats' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);

    const now = Date.now();
    const todayKey = getWatDateKey(now);
    const startOfToday = getWatStartOfTodayMs(now);
    const onlineCutoff = now - 45_000;

    const [
      { data: visitRows, error: visitErr },
      { count: onlineCount },
      { data: allProfileDates },
      { count: postsTodayCount },
      { count: marketTodayCount },
      { data: boostRows },
    ] = await Promise.all([
      supabase.from('app_visits').select('department, level').eq('visit_date', todayKey),
      supabase
        .from('profiles')
        .select('id', { head: true, count: 'exact' })
        .gt('last_seen_at', onlineCutoff),
      supabase.from('profiles').select('id, created_at').limit(1000),
      supabase
        .from('posts')
        .select('id', { head: true, count: 'exact' })
        .gte('created_at', startOfToday),
      supabase
        .from('marketplace_items')
        .select('id', { head: true, count: 'exact' })
        .gte('created_at', startOfToday),
      supabase
        .from('marketplace_boost_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    let todayVisitsList: Array<{ department: string; level: string }> = [];
    if (!visitErr && Array.isArray(visitRows)) {
      todayVisitsList = visitRows as Array<{ department: string; level: string }>;
    } else {
      todayVisitsList = await getMetaStoreJson<Array<{ department: string; level: string }>>(
        `__meta_visits:${todayKey}`,
        [],
      );
    }

    const deptCounts = new Map<string, { department: string; level: string; visits: number }>();
    for (const v of todayVisitsList) {
      const k = `${v.department}::${v.level}`;
      const existing = deptCounts.get(k) || { department: v.department, level: v.level, visits: 0 };
      existing.visits += 1;
      deptCounts.set(k, existing);
    }
    const sortedDepts = Array.from(deptCounts.values()).sort((a, b) => b.visits - a.visits);

    const profileList = Array.isArray(allProfileDates)
      ? (allProfileDates as Array<{ id: string; created_at: string | number | null }>)
      : [];
    const newUsersToday = profileList.filter((p) => parseCreatedAtMs(p.created_at) >= startOfToday).length;

    const rawBoosts = Array.isArray(boostRows) ? (boostRows as Array<Record<string, unknown>>) : [];
    const sellerIds = rawBoosts.map((b) => String(b.seller_id));
    const itemIds = rawBoosts.map((b) => String(b.item_id));
    const [sellerMap, { data: mItems }] = await Promise.all([
      fetchProfilesMap(sellerIds),
      itemIds.length > 0
        ? supabase
            .from('marketplace_items')
            .select('id, title, price_ngn, media_type, media_urls, location')
            .in('id', itemIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    ]);

    const itemMap = new Map<string, Record<string, unknown>>();
    if (Array.isArray(mItems)) {
      for (const it of mItems as Array<Record<string, unknown>>) {
        itemMap.set(String(it.id), it);
      }
    }

    const boostRequests: MarketplaceBoostRequest[] = [];
    for (const b of rawBoosts) {
      const seller = sellerMap.get(String(b.seller_id));
      const item = itemMap.get(String(b.item_id));
      if (!seller || !item) continue;
      boostRequests.push({
        id: String(b.id),
        itemId: String(b.item_id),
        sellerId: String(b.seller_id),
        plan: b.plan === '7_days' ? '7_days' : '3_days',
        amountNgn: Number(b.amount_ngn || 0),
        receiptUrl: typeof b.receipt_url === 'string' ? b.receipt_url : null,
        receiptNote: String(b.receipt_note || ''),
        status: b.status === 'approved' || b.status === 'rejected' ? b.status : 'pending',
        createdAt: Number(b.created_at),
        reviewedAt: typeof b.reviewed_at === 'number' ? b.reviewed_at : null,
        seller: formatUserSummary(seller),
        item: {
          id: String(item.id),
          title: String(item.title || ''),
          priceNgn: Number(item.price_ngn || 0),
          mediaType: item.media_type === 'video' ? 'video' : 'photo',
          mediaUrls: parseMediaUrls(null, item.media_urls),
          location: String(item.location || ''),
        },
      });
    }

    boostRequests.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt - a.createdAt;
    });

    return jsonResponse({
      visitsToday: todayVisitsList.length,
      onlineNow: typeof onlineCount === 'number' ? onlineCount : 0,
      totalUsers: profileList.length,
      newUsersToday,
      mostActiveDepartment: sortedDepts[0] ?? null,
      postsToday: typeof postsTodayCount === 'number' ? postsTodayCount : 0,
      marketplaceItemsToday: typeof marketTodayCount === 'number' ? marketTodayCount : 0,
      boostRequests,
    });
  }

  const boostReviewMatch = path.match(/^\/api\/owner\/boost-requests\/([^/]+)\/review$/);
  if (boostReviewMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);
    const owner = auth.user;
    const requestId = decodeURIComponent(boostReviewMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action;

    if (action !== 'approve' && action !== 'reject') {
      return errorResponse('Action must be approve or reject.', 400);
    }

    const { data: boostReq } = await supabase
      .from('marketplace_boost_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();
    if (!boostReq) return errorResponse('Boost request not found.', 404);
    if (boostReq.status !== 'pending') {
      return errorResponse('This boost request has already been reviewed.', 400);
    }

    const { data: itemRow } = await supabase
      .from('marketplace_items')
      .select('id, title')
      .eq('id', boostReq.item_id)
      .maybeSingle();
    const itemTitle = itemRow?.title || 'Market Item';

    const now = Date.now();
    if (action === 'approve') {
      const planKey = boostReq.plan === '7_days' ? '7_days' : '3_days';
      const planMeta = BOOST_PLANS[planKey];
      const expiresAt = now + planMeta.days * 24 * 60 * 60 * 1000;

      await supabase
        .from('marketplace_boost_requests')
        .update({ status: 'approved', reviewed_at: now })
        .eq('id', requestId);
      await supabase
        .from('marketplace_items')
        .update({ boost_plan: planKey, boost_expires_at: expiresAt, updated_at: now })
        .eq('id', boostReq.item_id);

      if (boostReq.seller_id !== owner.id) {
        await supabase.from('messages').insert({
          id: generateUuid(),
          sender_id: owner.id,
          receiver_id: boostReq.seller_id,
          type: 'text',
          content: `Boost approved! Your market "${itemTitle}" is now Sponsored for ${planMeta.days} days.`,
          media_url: null,
          media_urls: [],
          duration_seconds: null,
          market_item_id: boostReq.item_id,
          is_read: false,
          deleted_for_sender: false,
          deleted_for_receiver: false,
          created_at: now,
        });
        await createNotification({
          userId: boostReq.seller_id,
          actorId: owner.id,
          type: 'boost_update',
          entityId: boostReq.item_id,
          messageText: `approved your boost for "${itemTitle}" (${planMeta.days} days)`,
        });
      }
    } else {
      await supabase
        .from('marketplace_boost_requests')
        .update({ status: 'rejected', reviewed_at: now })
        .eq('id', requestId);

      if (boostReq.seller_id !== owner.id) {
        await supabase.from('messages').insert({
          id: generateUuid(),
          sender_id: owner.id,
          receiver_id: boostReq.seller_id,
          type: 'text',
          content: 'Boost rejected',
          media_url: null,
          media_urls: [],
          duration_seconds: null,
          market_item_id: boostReq.item_id,
          is_read: false,
          deleted_for_sender: false,
          deleted_for_receiver: false,
          created_at: now,
        });
        await createNotification({
          userId: boostReq.seller_id,
          actorId: owner.id,
          type: 'boost_update',
          entityId: boostReq.item_id,
          messageText: `Boost rejected for "${itemTitle}"`,
        });
      }
    }

    return jsonResponse({
      ok: true,
      status: action === 'approve' ? 'approved' : 'rejected',
      item: await getHydratedMarketplaceItemById(String(boostReq.item_id), owner.id),
    });
  }

  // =========================================================================
  // BORI MAP
  // =========================================================================
  if (path === '/api/bori-map/places' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);

    let rawPlaces: Array<Record<string, unknown>> = [];
    const { data, error } = await supabase
      .from('bori_places')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!error && Array.isArray(data)) {
      rawPlaces = data as Array<Record<string, unknown>>;
    } else {
      rawPlaces = await getMetaStoreJson<Array<Record<string, unknown>>>(BORI_PLACES_KEY, []);
    }

    const creatorMap = await fetchProfilesMap(rawPlaces.map((p) => String(p.creator_id)));
    const places: BoriCustomPlace[] = [];
    for (const p of rawPlaces) {
      const creatorId = String(p.creator_id);
      const prof = creatorMap.get(creatorId);
      places.push({
        id: String(p.id),
        creatorId,
        name: String(p.name || ''),
        description: String(p.description || ''),
        category: String(p.category || 'Bori Place'),
        lat: Number(p.lat),
        lng: Number(p.lng),
        photoUrls: parseMediaUrls(null, p.photo_urls),
        createdAt: Number(p.created_at),
        creator: prof ? formatUserSummary(prof) : undefined,
      });
    }

    return jsonResponse({ places });
  }

  if (path === '/api/bori-map/places' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'photos').filter((f) => isImageMime(f.type));
    const name = typeof json.name === 'string' ? json.name.trim() : '';
    const description = typeof json.description === 'string' ? json.description.trim() : '';
    const category =
      typeof json.category === 'string' && json.category.trim()
        ? json.category.trim().slice(0, 40)
        : 'Bori Place';
    const lat = Number(json.lat);
    const lng = Number(json.lng);

    if (name.length < 2 || name.length > 100) {
      return errorResponse('Place name must be 2 to 100 characters.', 400);
    }
    if (description.length < 3 || description.length > 600) {
      return errorResponse('Please add a short description.', 400);
    }
    if (!isInsideBoriMap(lat, lng)) {
      return errorResponse('Location pin must be inside Bori, Rivers State.', 400);
    }
    if (files.length === 0 || files.length > 5) {
      return errorResponse('Please upload 1 to 5 photos for this Bori place.', 400);
    }

    const photoUrls = await uploadFilesToSupabaseStorage('posts', files);
    const placeId = generateUuid();
    const now = Date.now();
    const row = {
      id: placeId,
      creator_id: user.id,
      name,
      description,
      category,
      lat,
      lng,
      photo_urls: photoUrls,
      created_at: now,
    };

    const { error } = await supabase.from('bori_places').insert(row);
    if (error && isSupabaseTableMissingError(error)) {
      const existing = await getMetaStoreJson<Array<Record<string, unknown>>>(BORI_PLACES_KEY, []);
      existing.unshift(row);
      await setMetaStoreJson(BORI_PLACES_KEY, 'Bori Places Fallback', existing.slice(0, 200));
    } else if (error) {
      return errorResponse(error.message || 'Could not save place.', 500);
    }

    return jsonResponse(
      {
        place: {
          id: placeId,
          creatorId: user.id,
          name,
          description,
          category,
          lat,
          lng,
          photoUrls,
          createdAt: now,
          creator: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
      },
      201,
    );
  }

  if (path === '/api/bori-map/nearby' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const now = Date.now();

    const [{ data: marketRows }, { data: peopleRows }] = await Promise.all([
      supabase
        .from('marketplace_items')
        .select('*')
        .neq('status', 'sold')
        .order('created_at', { ascending: false })
        .limit(60),
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, last_seen_at, created_at')
        .order('last_seen_at', { ascending: false })
        .limit(25),
    ]);

    const { hydrateMarketplaceItemsList } = await import('./marketplace');
    const visibleMarket = (Array.isArray(marketRows) ? (marketRows as Array<Record<string, unknown>>) : []).filter(
      (r) => !blockedSet.has(String(r.seller_id)),
    );
    const hydratedItems = await hydrateMarketplaceItemsList(visibleMarket, currentUserId);
    hydratedItems.sort((a, b) => {
      const aSp = a.isSponsored ? 1 : 0;
      const bSp = b.isSponsored ? 1 : 0;
      if (aSp !== bSp) return bSp - aSp;
      return b.createdAt - a.createdAt;
    });

    const matchingItems = q
      ? hydratedItems.filter(
          (item) =>
            item.location.toLowerCase().includes(q) ||
            q.includes(item.location.toLowerCase()) ||
            item.location.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w)),
        )
      : hydratedItems;

    const people = (Array.isArray(peopleRows) ? (peopleRows as RawProfileRow[]) : [])
      .filter((u) => !blockedSet.has(u.id))
      .map(formatUserSummary);

    void now;
    return jsonResponse({
      items: matchingItems.length > 0 ? matchingItems : hydratedItems.slice(0, 12),
      matchedExactLocation: matchingItems.length > 0,
      people,
    });
  }

  // =========================================================================
  // CRUSH + ANONYMOUS
  // =========================================================================
  if (path === '/api/crush-posts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    const { data, error } = await supabase
      .from('crush_posts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return jsonResponse({
        posts: [],
        supabaseConnected: false,
        supabaseError: error.message,
        supabaseSetupNeeded: isSupabaseTableMissingError(error),
        supabasePermissionDenied: error.code === '42501',
      });
    }

    const rawList = (Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []).filter(
      (r) => !blockedSet.has(String(r.user_id)),
    );
    const authorProfiles = await fetchProfilesMap(rawList.map((r) => String(r.user_id)));

    const posts: CrushPost[] = rawList.map((r) => {
      const likesArr = Array.isArray(r.likes_user_ids)
        ? r.likes_user_ids.map(String).filter((id) => !blockedSet.has(id))
        : [];
      const commentsArr = (Array.isArray(r.comments) ? (r.comments as CrushComment[]) : []).filter(
        (c) => c && !blockedSet.has(c.userId),
      );
      const liveProf = authorProfiles.get(String(r.user_id));
      const author = liveProf
        ? formatUserSummary(liveProf)
        : {
            id: String(r.user_id),
            fullName: String(r.author_full_name || r.author_nickname || 'Kenpoly Student'),
            nickname: String(r.author_nickname || ''),
            department: String(r.author_department || ''),
            level: String(r.author_level || ''),
            profilePhoto:
              typeof r.author_profile_photo === 'string' ? r.author_profile_photo : null,
            isOwner: false,
          };

      return {
        id: String(r.id),
        userId: String(r.user_id),
        content: String(r.content || ''),
        mediaUrls: parseMediaUrls(null, r.media_urls),
        createdAt: Number(r.created_at),
        likesCount: likesArr.length,
        likedByMe: likesArr.includes(currentUserId),
        commentsCount: commentsArr.length,
        comments: commentsArr,
        author,
      };
    });

    return jsonResponse({
      posts,
      supabaseConnected: true,
      supabaseError: null,
      supabaseSetupNeeded: false,
      supabasePermissionDenied: false,
    });
  }

  if (path === '/api/crush-posts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'media');
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (files.some((f) => !isImageMime(f.type))) {
      return errorResponse('Only pictures are allowed in Crush. No videos.', 400);
    }
    if (files.length > 5) {
      return errorResponse('You can upload at most 5 pictures per Crush post.', 400);
    }
    if (!content && files.length === 0) {
      return errorResponse('Write something or select a picture to post in Crush.', 400);
    }
    if (content.length > 2000) {
      return errorResponse('Post text cannot exceed 2000 characters.', 400);
    }

    const mediaUrls =
      files.length > 0 ? await uploadFilesToSupabaseStorage('posts', files) : [];
    const postId = generateUuid();
    const createdAt = Date.now();

    const { error } = await supabase.from('crush_posts').insert({
      id: postId,
      user_id: user.id,
      author_full_name: user.fullName,
      author_nickname: user.nickname,
      author_department: user.department,
      author_level: user.level,
      author_profile_photo: user.profilePhoto,
      content,
      media_urls: mediaUrls,
      likes_user_ids: [],
      comments: [],
      created_at: createdAt,
    });

    if (error) {
      return errorResponse(error.message || 'Could not save Crush post.', 500);
    }

    return jsonResponse(
      {
        post: {
          id: postId,
          userId: user.id,
          content,
          mediaUrls,
          createdAt,
          likesCount: 0,
          likedByMe: false,
          commentsCount: 0,
          comments: [],
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
        supabaseSaved: true,
        supabaseError: null,
        supabaseSetupNeeded: false,
        supabasePermissionDenied: false,
      },
      201,
    );
  }

  const crushLikeMatch = path.match(/^\/api\/crush-posts\/([^/]+)\/like$/);
  if (crushLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const postId = decodeURIComponent(crushLikeMatch[1]);

    const { data: post } = await supabase
      .from('crush_posts')
      .select('id, user_id, likes_user_ids')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Crush post not found.', 404);
    if (await isBlockedEitherWay(userId, post.user_id)) {
      return errorResponse('Action unavailable.', 403);
    }

    const likes = Array.isArray(post.likes_user_ids) ? [...post.likes_user_ids.map(String)] : [];
    const idx = likes.indexOf(userId);
    let liked = false;
    if (idx >= 0) {
      likes.splice(idx, 1);
      liked = false;
    } else {
      likes.push(userId);
      liked = true;
      await createNotification({
        userId: post.user_id,
        actorId: userId,
        type: 'crush_like',
        entityId: postId,
        messageText: 'liked your post in Crush + Anonymous',
      });
    }

    await supabase.from('crush_posts').update({ likes_user_ids: likes }).eq('id', postId);
    return jsonResponse({ liked, likesCount: likes.length });
  }

  const crushCommMatch = path.match(/^\/api\/crush-posts\/([^/]+)\/comments$/);
  if (crushCommMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(crushCommMatch[1]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    const { data: post } = await supabase
      .from('crush_posts')
      .select('id, user_id, comments')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Crush post not found.', 404);
    if (await isBlockedEitherWay(user.id, post.user_id)) {
      return errorResponse('Action unavailable.', 403);
    }

    const commentId = generateUuid();
    const createdAt = Date.now();
    const comment: CrushComment = {
      id: commentId,
      postId,
      userId: user.id,
      content,
      createdAt,
      author: {
        id: user.id,
        fullName: user.fullName,
        nickname: user.nickname,
        department: user.department,
        level: user.level,
        profilePhoto: user.profilePhoto,
        isOwner: user.isOwner,
      },
    };

    const existingComments = Array.isArray(post.comments) ? [...(post.comments as CrushComment[])] : [];
    existingComments.push(comment);
    await supabase.from('crush_posts').update({ comments: existingComments }).eq('id', postId);

    await createNotification({
      userId: post.user_id,
      actorId: user.id,
      type: 'crush_comment',
      entityId: postId,
      messageText: 'commented on your post in Crush + Anonymous',
    });

    return jsonResponse({ comment, commentsCount: existingComments.length }, 201);
  }

  const crushDeleteMatch = path.match(/^\/api\/crush-posts\/([^/]+)$/);
  if (crushDeleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(crushDeleteMatch[1]);

    const { data: post } = await supabase
      .from('crush_posts')
      .select('id, user_id, media_urls')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Crush post not found.', 404);
    if (post.user_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('Only the post owner can delete this post.', 403);
    }

    await supabase.from('crush_posts').delete().eq('id', postId);
    void removeSupabaseStorageUrls(parseMediaUrls(null, post.media_urls));
    return jsonResponse({ ok: true });
  }

  if (path === '/api/anonymous-posts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;

    const [{ data, error }, voteStore] = await Promise.all([
      supabase
        .from('anonymous_posts')
        .select('id, content, reaction_counts, created_at')
        .order('created_at', { ascending: false })
        .limit(100),
      getMetaStoreJson<AnonVoteStore>(ANON_VOTES_KEY, {}),
    ]);

    if (error) {
      return jsonResponse({
        posts: [],
        supabaseConnected: false,
        supabaseError: error.message,
        supabaseSetupNeeded: isSupabaseTableMissingError(error),
        supabasePermissionDenied: error.code === '42501',
      });
    }

    const posts: AnonymousPost[] = [];
    for (const row of (Array.isArray(data) ? data : []) as Array<{
      id: string;
      content: string;
      reaction_counts: Record<string, number> | null;
      created_at: number;
    }>) {
      const voterHash = await sha256Hex(`${row.id}:${currentUserId}`);
      const voteEntry = voteStore[row.id] || {};
      const myReaction = voteEntry.reactions?.[voterHash] ?? null;
      const reportedByMe = Array.isArray(voteEntry.reports) && voteEntry.reports.includes(voterHash);
      const countsObj =
        row.reaction_counts && typeof row.reaction_counts === 'object' ? row.reaction_counts : {};
      const orderedReactions = ALLOWED_ANONYMOUS_EMOJIS.filter(
        (e) => Number(countsObj[e] || 0) > 0,
      );
      posts.push({
        id: row.id,
        content: row.content,
        createdAt: Number(row.created_at) || Date.now(),
        reactions: orderedReactions,
        myReaction:
          myReaction && (ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(myReaction)
            ? myReaction
            : null,
        reportedByMe,
      });
    }

    return jsonResponse({
      posts,
      supabaseConnected: true,
      supabaseError: null,
      supabaseSetupNeeded: false,
      supabasePermissionDenied: false,
    });
  }

  if (path === '/api/anonymous-posts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, isMultipart } = await parseRequestBody(init);
    if (isMultipart) {
      return errorResponse('Anonymous posts support text only. No pictures or videos.', 400);
    }
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 2000) {
      return errorResponse('Anonymous post must be 1 to 2000 characters (text only).', 400);
    }

    const postId = generateUuid();
    const createdAt = Date.now();
    const { error } = await supabase.from('anonymous_posts').insert({
      id: postId,
      content,
      reaction_counts: {},
      reports_count: 0,
      created_at: createdAt,
    });
    if (error) {
      return errorResponse(error.message || 'Could not save anonymous post.', 500);
    }

    return jsonResponse(
      {
        post: {
          id: postId,
          content,
          createdAt,
          reactions: [],
          myReaction: null,
          reportedByMe: false,
        },
        supabaseSaved: true,
        supabaseError: null,
        supabaseSetupNeeded: false,
        supabasePermissionDenied: false,
      },
      201,
    );
  }

  const anonReactMatch = path.match(/^\/api\/anonymous-posts\/([^/]+)\/react$/);
  if (anonReactMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(anonReactMatch[1]);
    const { json } = await parseRequestBody(init);
    const emoji = typeof json.emoji === 'string' ? json.emoji.trim() : '';

    if (!(ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(emoji)) {
      return errorResponse('Choose a valid reaction emoji.', 400);
    }

    const [{ data: post }, voteStore] = await Promise.all([
      supabase.from('anonymous_posts').select('id, reaction_counts').eq('id', postId).maybeSingle(),
      getMetaStoreJson<AnonVoteStore>(ANON_VOTES_KEY, {}),
    ]);
    if (!post) return errorResponse('Anonymous post not found.', 404);

    const voterHash = await sha256Hex(`${postId}:${auth.user.id}`);
    const entry = voteStore[postId] || {};
    const reactionMap: Record<string, AnonymousReactionEmoji> = entry.reactions || {};
    const currentEmoji = reactionMap[voterHash] || null;
    const typedEmoji = emoji as AnonymousReactionEmoji;

    let myReaction: AnonymousReactionEmoji | null = null;
    if (currentEmoji === typedEmoji) {
      delete reactionMap[voterHash];
      myReaction = null;
    } else {
      reactionMap[voterHash] = typedEmoji;
      myReaction = typedEmoji;
    }

    const nextCounts: Record<string, number> = {};
    for (const rx of Object.values(reactionMap)) {
      if ((ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(rx)) {
        nextCounts[rx] = (nextCounts[rx] || 0) + 1;
      }
    }

    voteStore[postId] = { ...entry, reactions: reactionMap };
    await Promise.all([
      setMetaStoreJson(ANON_VOTES_KEY, 'Anonymous Reactions Map', voteStore),
      supabase.from('anonymous_posts').update({ reaction_counts: nextCounts }).eq('id', postId),
    ]);

    const reactions = ALLOWED_ANONYMOUS_EMOJIS.filter((e) => Number(nextCounts[e] || 0) > 0);
    return jsonResponse({ reactions, myReaction });
  }

  const anonReportMatch = path.match(/^\/api\/anonymous-posts\/([^/]+)\/report$/);
  if (anonReportMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(anonReportMatch[1]);

    const [{ data: post }, voteStore] = await Promise.all([
      supabase.from('anonymous_posts').select('id, reports_count').eq('id', postId).maybeSingle(),
      getMetaStoreJson<AnonVoteStore>(ANON_VOTES_KEY, {}),
    ]);
    if (!post) return errorResponse('Anonymous post not found.', 404);

    const voterHash = await sha256Hex(`${postId}:${auth.user.id}`);
    const entry = voteStore[postId] || {};
    const reports = Array.isArray(entry.reports) ? [...entry.reports] : [];
    if (!reports.includes(voterHash)) {
      reports.push(voterHash);
      voteStore[postId] = { ...entry, reports };
      await Promise.all([
        setMetaStoreJson(ANON_VOTES_KEY, 'Anonymous Reactions Map', voteStore),
        supabase
          .from('anonymous_posts')
          .update({ reports_count: Number(post.reports_count || 0) + 1 })
          .eq('id', postId),
      ]);
    }

    return jsonResponse({ ok: true, reportedByMe: true });
  }

  // =========================================================================
  // ARTIST MEET
  // =========================================================================
  if (path === '/api/artists' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const category = (url.searchParams.get('category') || '').trim();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();

    const [{ data: rawRows, error }, blockedSet] = await Promise.all([
      supabase
        .from('artist_profiles')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(300),
      getBlockedUserIdsFor(userId),
    ]);

    if (error) {
      return jsonResponse({
        artists: [],
        myArtistProfile: null,
        supabaseArtistTablesMissing: isSupabaseTableMissingError(error),
      });
    }

    const allRows = (Array.isArray(rawRows) ? (rawRows as Array<Record<string, unknown>>) : []).filter(
      (r) => !blockedSet.has(String(r.user_id)),
    );
    const hydratedAll = await hydrateArtistsList(allRows, userId);

    const filtered = hydratedAll.filter((a) => {
      if (category && category !== 'All' && isValidArtistCategory(category) && a.category !== category) {
        return false;
      }
      if (q) {
        const hay = [
          a.stageName,
          a.category,
          a.location,
          a.bio,
          a.user.fullName,
          a.user.nickname,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const myArtistProfile = hydratedAll.find((a) => a.userId === userId) ?? null;
    return jsonResponse({
      artists: filtered,
      myArtistProfile,
      supabaseArtistTablesMissing: false,
    });
  }

  if (path === '/api/artists/bookings/mine' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;

    const [{ data: incRows }, { data: outRows }] = await Promise.all([
      supabase
        .from('artist_bookings')
        .select('*')
        .eq('artist_user_id', userId)
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('artist_bookings')
        .select('*')
        .eq('requester_id', userId)
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    const [incoming, outgoing] = await Promise.all([
      hydrateArtistBookingsList(Array.isArray(incRows) ? (incRows as Array<Record<string, unknown>>) : []),
      hydrateArtistBookingsList(Array.isArray(outRows) ? (outRows as Array<Record<string, unknown>>) : []),
    ]);

    return jsonResponse({ incoming, outgoing });
  }

  if (path === '/api/artists' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'portfolio');
    const imageFiles = files.filter((f) => isImageMime(f.type));
    if (imageFiles.length !== files.length) {
      return errorResponse('Portfolio items must be photos (JPG, PNG, WebP, or GIF).', 400);
    }

    const stageName = typeof json.stageName === 'string' ? json.stageName.trim() : '';
    const category = typeof json.category === 'string' ? json.category.trim() : '';
    const bio = typeof json.bio === 'string' ? json.bio.trim() : '';
    const location = typeof json.location === 'string' ? json.location.trim() : '';

    let keptExistingUrls: string[] = [];
    if (typeof json.existingPortfolioUrls === 'string' && json.existingPortfolioUrls.trim()) {
      try {
        const parsed = JSON.parse(json.existingPortfolioUrls);
        if (Array.isArray(parsed)) {
          keptExistingUrls = parsed
            .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
            .slice(0, 6);
        }
      } catch {
        keptExistingUrls = [];
      }
    }

    if (stageName.length < 2 || stageName.length > 80) {
      return errorResponse('Stage name must be 2 to 80 characters.', 400);
    }
    if (!isValidArtistCategory(category)) {
      return errorResponse('Please select a valid artist category.', 400);
    }
    if (location.length < 2 || location.length > 120) {
      return errorResponse('Please enter your campus or Bori location.', 400);
    }
    if (bio.length < 5 || bio.length > 1000) {
      return errorResponse('Bio must be 5 to 1000 characters.', 400);
    }
    if (keptExistingUrls.length + imageFiles.length > 6) {
      return errorResponse('You can upload up to 6 portfolio photos.', 400);
    }
    if (keptExistingUrls.length === 0 && imageFiles.length === 0) {
      return errorResponse('Please upload at least 1 portfolio photo.', 400);
    }

    const newlyUploaded =
      imageFiles.length > 0 ? await uploadFilesToSupabaseStorage('posts', imageFiles) : [];
    const portfolioUrls = [...keptExistingUrls, ...newlyUploaded].slice(0, 6);
    const coverPhotoUrl = portfolioUrls[0] || user.profilePhoto || null;
    const now = Date.now();

    const { data: existing } = await supabase
      .from('artist_profiles')
      .select('id, portfolio_urls')
      .eq('user_id', user.id)
      .maybeSingle();

    const artistId = existing?.id ?? generateUuid();
    if (existing) {
      const prevUrls = parseMediaUrls(null, existing.portfolio_urls);
      const keptSet = new Set(keptExistingUrls);
      const removed = prevUrls.filter((u) => !keptSet.has(u));
      if (removed.length > 0) void removeSupabaseStorageUrls(removed);

      await supabase
        .from('artist_profiles')
        .update({
          stage_name: stageName,
          category,
          bio,
          location,
          cover_photo_url: coverPhotoUrl,
          portfolio_urls: portfolioUrls,
          updated_at: now,
        })
        .eq('id', artistId);
    } else {
      await supabase.from('artist_profiles').insert({
        id: artistId,
        user_id: user.id,
        stage_name: stageName,
        category,
        bio,
        location,
        cover_photo_url: coverPhotoUrl,
        portfolio_urls: portfolioUrls,
        created_at: now,
        updated_at: now,
      });
    }

    const { data: savedRow } = await supabase
      .from('artist_profiles')
      .select('*')
      .eq('id', artistId)
      .maybeSingle();
    const hydrated = savedRow
      ? await hydrateArtistsList([savedRow as Record<string, unknown>], user.id)
      : [];

    return jsonResponse(
      {
        artist: hydrated[0] ?? null,
        supabaseArtistTablesMissing: false,
      },
      existing ? 200 : 201,
    );
  }

  const bookingPatchMatch = path.match(/^\/api\/artists\/bookings\/([^/]+)$/);
  if (bookingPatchMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const bookingId = decodeURIComponent(bookingPatchMatch[1]);
    const { json } = await parseRequestBody(init);
    const status =
      json.status === 'accepted' ? 'accepted' : json.status === 'declined' ? 'declined' : null;
    if (!status) return errorResponse('Invalid booking status.', 400);

    const { data: row } = await supabase
      .from('artist_bookings')
      .select('*')
      .eq('id', bookingId)
      .maybeSingle();
    if (!row) return errorResponse('Booking request not found.', 404);
    if (row.artist_user_id !== auth.user.id) {
      return errorResponse('Only the artist can respond to this request.', 403);
    }

    const { data: artistRow } = await supabase
      .from('artist_profiles')
      .select('stage_name')
      .eq('id', row.artist_id)
      .maybeSingle();

    const now = Date.now();
    await supabase
      .from('artist_bookings')
      .update({ status, updated_at: now })
      .eq('id', bookingId);

    const kindLabel = row.booking_type === 'collab' ? 'collab' : 'booking';
    await createNotification({
      userId: row.requester_id,
      actorId: auth.user.id,
      type: 'artist_booking',
      entityId: row.artist_id,
      messageText: `${artistRow?.stage_name || auth.user.fullName} ${status} your ${kindLabel} request.`,
    });

    const { data: updatedRow } = await supabase
      .from('artist_bookings')
      .select('*')
      .eq('id', bookingId)
      .maybeSingle();
    const hydrated = updatedRow
      ? await hydrateArtistBookingsList([updatedRow as Record<string, unknown>])
      : [];

    return jsonResponse({ ok: true, booking: hydrated[0] ?? null });
  }

  const artistFollowMatch = path.match(/^\/api\/artists\/([^/]+)\/follow$/);
  if (artistFollowMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const follower = auth.user;
    const artistId = decodeURIComponent(artistFollowMatch[1]);

    const { data: artist } = await supabase
      .from('artist_profiles')
      .select('id, user_id, stage_name')
      .eq('id', artistId)
      .maybeSingle();
    if (!artist) return errorResponse('Artist profile not found.', 404);
    if (artist.user_id === follower.id) {
      return errorResponse('You cannot follow your own artist profile.', 400);
    }
    if (await isBlockedEitherWay(follower.id, artist.user_id)) {
      return errorResponse('Action not allowed.', 403);
    }

    const { data: existingFollow } = await supabase
      .from('artist_follows')
      .select('artist_id')
      .eq('artist_id', artistId)
      .eq('follower_id', follower.id)
      .maybeSingle();

    let isFollowing = false;
    if (existingFollow) {
      await supabase
        .from('artist_follows')
        .delete()
        .eq('artist_id', artistId)
        .eq('follower_id', follower.id);
      isFollowing = false;
    } else {
      await supabase.from('artist_follows').upsert(
        { artist_id: artistId, follower_id: follower.id, created_at: Date.now() },
        { onConflict: 'artist_id,follower_id' },
      );
      isFollowing = true;
      await createNotification({
        userId: artist.user_id,
        actorId: follower.id,
        type: 'artist_follow',
        entityId: artistId,
        messageText: `${follower.fullName} started following your Artist Meet profile (${artist.stage_name}).`,
      });
    }

    const { count } = await supabase
      .from('artist_follows')
      .select('artist_id', { head: true, count: 'exact' })
      .eq('artist_id', artistId);

    return jsonResponse({ isFollowing, followersCount: typeof count === 'number' ? count : 0 });
  }

  const artistBookMatch = path.match(/^\/api\/artists\/([^/]+)\/book$/);
  if (artistBookMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const requester = auth.user;
    const artistId = decodeURIComponent(artistBookMatch[1]);
    const { json } = await parseRequestBody(init);

    const { data: artist } = await supabase
      .from('artist_profiles')
      .select('id, user_id, stage_name')
      .eq('id', artistId)
      .maybeSingle();
    if (!artist) return errorResponse('Artist profile not found.', 404);
    if (artist.user_id === requester.id) {
      return errorResponse('You cannot send a booking request to yourself.', 400);
    }
    if (await isBlockedEitherWay(requester.id, artist.user_id)) {
      return errorResponse('Action not allowed.', 403);
    }

    const bookingType: 'book' | 'collab' = json.bookingType === 'collab' ? 'collab' : 'book';
    const eventDate = typeof json.eventDate === 'string' ? json.eventDate.trim().slice(0, 80) : '';
    const budgetNote = typeof json.budgetNote === 'string' ? json.budgetNote.trim().slice(0, 80) : '';
    const message = typeof json.message === 'string' ? json.message.trim() : '';

    if (message.length < 3 || message.length > 1000) {
      return errorResponse('Please write a short booking/collab message (3 to 1000 characters).', 400);
    }

    const now = Date.now();
    const { data: recentDup } = await supabase
      .from('artist_bookings')
      .select('*')
      .eq('artist_id', artistId)
      .eq('requester_id', requester.id)
      .eq('booking_type', bookingType)
      .eq('message', message)
      .gt('created_at', now - 8000)
      .limit(1)
      .maybeSingle();

    if (recentDup) {
      const hydrated = await hydrateArtistBookingsList([recentDup as Record<string, unknown>]);
      const { count } = await supabase
        .from('artist_bookings')
        .select('id', { head: true, count: 'exact' })
        .eq('artist_id', artistId);
      return jsonResponse({ booking: hydrated[0] ?? null, bookingsCount: typeof count === 'number' ? count : 0 });
    }

    const bookingId = generateUuid();
    await supabase.from('artist_bookings').insert({
      id: bookingId,
      artist_id: artistId,
      artist_user_id: artist.user_id,
      requester_id: requester.id,
      booking_type: bookingType,
      event_date: eventDate,
      budget_note: budgetNote,
      message,
      status: 'pending',
      created_at: now,
      updated_at: now,
    });

    const label = bookingType === 'collab' ? 'Collab' : 'Booking';
    await createNotification({
      userId: artist.user_id,
      actorId: requester.id,
      type: 'artist_booking',
      entityId: artistId,
      messageText: `${requester.fullName} sent a ${label} request to ${artist.stage_name}.`,
    });

    const [{ data: createdRow }, { count }] = await Promise.all([
      supabase.from('artist_bookings').select('*').eq('id', bookingId).maybeSingle(),
      supabase
        .from('artist_bookings')
        .select('id', { head: true, count: 'exact' })
        .eq('artist_id', artistId),
    ]);

    const hydrated = createdRow
      ? await hydrateArtistBookingsList([createdRow as Record<string, unknown>])
      : [];

    return jsonResponse(
      {
        booking: hydrated[0] ?? null,
        bookingsCount: typeof count === 'number' ? count : 1,
      },
      201,
    );
  }

  const singleArtistMatch = path.match(/^\/api\/artists\/([^/]+)$/);
  if (singleArtistMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const artistId = decodeURIComponent(singleArtistMatch[1]);

    const { data: artistRow } = await supabase
      .from('artist_profiles')
      .select('*')
      .eq('id', artistId)
      .maybeSingle();
    if (!artistRow) return errorResponse('Artist profile not found.', 404);
    if (await isBlockedEitherWay(userId, artistRow.user_id)) {
      return errorResponse('Artist profile not found.', 404);
    }

    const hydrated = await hydrateArtistsList([artistRow as Record<string, unknown>], userId);
    const artist = hydrated[0];
    if (!artist) return errorResponse('Artist profile not found.', 404);

    let bookingsQuery = supabase
      .from('artist_bookings')
      .select('*')
      .eq('artist_id', artistId)
      .order('created_at', { ascending: false });
    if (artist.userId !== userId) {
      bookingsQuery = bookingsQuery.eq('requester_id', userId).limit(30);
    } else {
      bookingsQuery = bookingsQuery.limit(100);
    }
    const { data: bRows } = await bookingsQuery;
    const bookings = await hydrateArtistBookingsList(
      Array.isArray(bRows) ? (bRows as Array<Record<string, unknown>>) : [],
    );

    return jsonResponse({ artist, bookings });
  }

  return null;
}
