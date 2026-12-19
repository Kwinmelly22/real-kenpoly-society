import {
  ARTIST_SKILLS,
  BOOST_PLANS,
  isValidArtistCategory,
  isValidSingerGenre,
  isValidSingerVocalType,
} from '../../constants/kenpoly';
import type {
  AnonymousPost,
  AnonymousReactionEmoji,
  ArtistAccountSummary,
  ArtistBoostRequest,
  ArtistBooking,
  ArtistOnboardingState,
  ArtistPost,
  ArtistProfile,
  ArtistVerificationRequest,
  BoriCustomPlace,
  CampusEvent,
  CollabRequest,
  CrushComment,
  CrushPost,
  EventComment,
  MarketplaceBoostRequest,
  OwnerDepartmentRankItem,
  OwnerDirectoryUserItem,
  OwnerMarketDetailItem,
  OwnerOnlineUserItem,
  OwnerPostDetailItem,
  OwnerVisitDetailItem,
  RealGistComment,
  RealGistPost,
  SchoolUpdatesAdmin,
  SchoolUpdatesPost,
  SchoolUpdatesReactionType,
  SingerProfile,
  SingerSong,
  SingerVideo,
  User,
} from '../../types';
import {
  generateUuid,
  isAudioFile,
  isImageMime,
  isSupabaseTableMissingError,
  isVideoMime,
  removeSupabaseStorageUrls,
  sha256Hex,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  ALLOWED_ANONYMOUS_EMOJIS,
  ARTIST_MEET_STORE_KEY,
  MAX_EXTRA_CHANNEL_ADMINS,
  SU_POST_FLAGS_KEY,
  applyArtistBadgeToUserSummary,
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
  getWatDateKey,
  getWatStartOfTodayMs,
  invalidateArtistMeetBadgeCache,
  isBlockedEitherWay,
  isInsideBoriMap,
  jsonResponse,
  listHydratedAppSuggestions,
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
const ANON_AUTHORS_KEY = '__meta_anon_authors_v1';
const EXPLORE_COMMENT_EXTRAS_KEY = '__meta_explore_comment_extras_v1';
const FREE_ARTIST_POSTS_PER_MONTH = 3;
const ARTIST_BOOST_DURATION_MS = 24 * 60 * 60 * 1000;

interface ExploreCommentExtraMeta {
  likedByUserIds?: string[];
  editedAt?: number | null;
  replyToId?: string | null;
  replyToNickname?: string | null;
}

interface SuPostFlagsStore {
  editedAtByPostId: Record<string, number>;
}

interface StoredArtistUserState {
  userId: string;
  role: 'artist' | 'non_artist';
  primarySkill: string | null;
  extraSkills: string[];
  stageName: string;
  location: string;
  bio: string;
  isVerified: boolean;
  isDisabled: boolean;
  postUpgradeCredits: number;
  createdAt: number;
  updatedAt: number;
}

interface StoredArtistPost {
  id: string;
  userId: string;
  title: string;
  skill: string;
  priceLabel: string;
  priceNgn: number;
  location: string;
  description: string;
  mediaType: 'photo' | 'video';
  mediaUrls: string[];
  likesUserIds: string[];
  savedUserIds: string[];
  comments: Array<{ id: string; userId: string; content: string; createdAt: number }>;
  featuredExpiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredArtistBoostRequest {
  id: string;
  postId: string;
  artistUserId: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  reviewedAt: number | null;
}

interface StoredArtistVerificationRequest {
  id: string;
  artistUserId: string;
  skill: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  reviewedAt: number | null;
}

interface StoredSingerSong {
  id: string;
  title: string;
  audioUrl: string;
  durationSeconds: number | null;
  isSample: boolean;
  createdAt: number;
}

interface StoredSingerVideo {
  id: string;
  title: string;
  videoUrl: string;
  durationSeconds: number | null;
  createdAt: number;
}

interface StoredSingerProfile {
  userId: string;
  stageName: string;
  genres: string[];
  vocalType: string;
  location: string;
  bio: string;
  sampleSongUrl: string;
  sampleSongTitle: string;
  availableForCollab: boolean;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string | null;
  isDisabled: boolean;
  songs: StoredSingerSong[];
  videos: StoredSingerVideo[];
  createdAt: number;
  updatedAt: number;
}

interface StoredCollabRequest {
  id: string;
  fromUser: string;
  toUser: string;
  status: 'pending' | 'accepted' | 'declined';
  songIdea: string;
  message: string;
  createdAt: number;
  updatedAt: number;
}

interface ArtistMeetStore {
  userStates: Record<string, StoredArtistUserState>;
  posts: StoredArtistPost[];
  boostRequests: StoredArtistBoostRequest[];
  verificationRequests: StoredArtistVerificationRequest[];
  singers: Record<string, StoredSingerProfile>;
  singerFollowers: Record<string, string[]>;
  collabRequests: StoredCollabRequest[];
}

async function getArtistMeetStore(): Promise<ArtistMeetStore> {
  const raw = await getMetaStoreJson<Partial<ArtistMeetStore>>(ARTIST_MEET_STORE_KEY, {});
  return {
    userStates: raw.userStates && typeof raw.userStates === 'object' ? raw.userStates : {},
    posts: Array.isArray(raw.posts) ? raw.posts : [],
    boostRequests: Array.isArray(raw.boostRequests) ? raw.boostRequests : [],
    verificationRequests: Array.isArray(raw.verificationRequests) ? raw.verificationRequests : [],
    singers: raw.singers && typeof raw.singers === 'object' ? raw.singers : {},
    singerFollowers:
      raw.singerFollowers && typeof raw.singerFollowers === 'object' ? raw.singerFollowers : {},
    collabRequests: Array.isArray(raw.collabRequests) ? raw.collabRequests : [],
  };
}

async function saveArtistMeetStore(store: ArtistMeetStore): Promise<void> {
  await setMetaStoreJson(ARTIST_MEET_STORE_KEY, 'Artist Meet Store', store);
  invalidateArtistMeetBadgeCache();
}

function formatStoredSingerProfile(
  stored: StoredSingerProfile,
  userSummary: ReturnType<typeof formatUserSummary>,
  followerIds: string[],
  currentUserId: string,
  myCollabStatus?: 'pending' | 'accepted' | 'declined' | null,
): SingerProfile {
  const songs: SingerSong[] = Array.isArray(stored.songs) ? [...stored.songs] : [];
  if (stored.sampleSongUrl && !songs.some((s) => s.audioUrl === stored.sampleSongUrl)) {
    songs.unshift({
      id: `sample-${stored.userId}`,
      title: stored.sampleSongTitle || 'Voice Sample',
      audioUrl: stored.sampleSongUrl,
      durationSeconds: 30,
      isSample: true,
      createdAt: stored.createdAt,
    });
  }
  const videos: SingerVideo[] = Array.isArray(stored.videos) ? [...stored.videos] : [];
  const cleanFollowers = Array.isArray(followerIds) ? followerIds : [];
  const validGenres = Array.isArray(stored.genres)
    ? stored.genres.filter((g) => isValidSingerGenre(g))
    : [];

  return {
    userId: stored.userId,
    stageName: stored.stageName || userSummary.fullName,
    genres: validGenres,
    vocalType: stored.vocalType,
    location: stored.location || 'Port Harcourt',
    bio: stored.bio || '',
    sampleSongUrl: stored.sampleSongUrl || '',
    sampleSongTitle: stored.sampleSongTitle || (stored.sampleSongUrl ? 'Sample Voice Note' : ''),
    availableForCollab: Boolean(stored.availableForCollab),
    approvalStatus: stored.approvalStatus || 'pending',
    rejectionReason: stored.rejectionReason ?? null,
    isDisabled: Boolean(stored.isDisabled),
    followersCount: cleanFollowers.length,
    isFollowing: cleanFollowers.includes(currentUserId),
    myCollabStatus: myCollabStatus ?? null,
    songsCount: songs.length,
    songs,
    videos,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    user: userSummary,
  };
}

function normalizeCollabRow(r: Record<string, unknown>): StoredCollabRequest {
  const rawStatus = typeof r.status === 'string' ? r.status : 'pending';
  const status: 'pending' | 'accepted' | 'declined' =
    rawStatus === 'accepted' || rawStatus === 'declined' ? rawStatus : 'pending';
  return {
    id: String(r.id),
    fromUser: String(r.from_user),
    toUser: String(r.to_user),
    status,
    songIdea: typeof r.song_idea === 'string' ? r.song_idea : '',
    message: typeof r.message === 'string' ? r.message : '',
    createdAt: Number(r.created_at) || Date.now(),
    updatedAt: Number(r.updated_at) || Number(r.created_at) || Date.now(),
  };
}

async function listCollabRequestsForUser(
  userId: string,
  store?: ArtistMeetStore,
): Promise<StoredCollabRequest[]> {
  try {
    const { data, error } = await supabase
      .from('collab_requests')
      .select('*')
      .or(`from_user.eq.${userId},to_user.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(100);
    if (!error && Array.isArray(data)) {
      return (data as Array<Record<string, unknown>>).map(normalizeCollabRow);
    }
    if (error && !isSupabaseTableMissingError(error)) {
      console.error('Failed reading collab_requests:', error);
    }
  } catch {
    // Fallback below
  }
  const activeStore = store ?? (await getArtistMeetStore());
  return (activeStore.collabRequests || [])
    .filter((r) => r.fromUser === userId || r.toUser === userId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

async function saveNewCollabRequest(
  req: StoredCollabRequest,
  store: ArtistMeetStore,
): Promise<void> {
  try {
    const { error } = await supabase.from('collab_requests').insert({
      id: req.id,
      from_user: req.fromUser,
      to_user: req.toUser,
      status: req.status,
      song_idea: req.songIdea,
      message: req.message,
      created_at: req.createdAt,
      updated_at: req.updatedAt,
    });
    if (!error) return;
    if (!isSupabaseTableMissingError(error)) {
      throw new Error(error.message || 'Could not save collab request.');
    }
  } catch (err) {
    if (err instanceof Error && !isSupabaseTableMissingError({ message: err.message })) {
      throw err;
    }
  }
  store.collabRequests = [req, ...(store.collabRequests || [])];
  await saveArtistMeetStore(store);
}

async function getCollabRequestById(
  id: string,
  store?: ArtistMeetStore,
): Promise<{ row: StoredCollabRequest | null; fromTable: boolean }> {
  try {
    const { data, error } = await supabase
      .from('collab_requests')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (!error) {
      return {
        row: data ? normalizeCollabRow(data as Record<string, unknown>) : null,
        fromTable: true,
      };
    }
    if (!isSupabaseTableMissingError(error)) {
      return { row: null, fromTable: true };
    }
  } catch {
    // Fallback below
  }
  const activeStore = store ?? (await getArtistMeetStore());
  return {
    row: (activeStore.collabRequests || []).find((r) => r.id === id) || null,
    fromTable: false,
  };
}

async function updateCollabRequestStatus(
  id: string,
  status: 'accepted' | 'declined',
  updatedAt: number,
  fromTable: boolean,
  store: ArtistMeetStore,
): Promise<void> {
  if (fromTable) {
    const { error } = await supabase
      .from('collab_requests')
      .update({ status, updated_at: updatedAt })
      .eq('id', id);
    if (error && !isSupabaseTableMissingError(error)) {
      throw new Error(error.message || 'Could not update collab request.');
    }
    if (!error) return;
  }
  const target = (store.collabRequests || []).find((r) => r.id === id);
  if (target) {
    target.status = status;
    target.updatedAt = updatedAt;
    await saveArtistMeetStore(store);
  }
}

function getArtistMonthlyPostCount(posts: StoredArtistPost[], userId: string, now = Date.now()): number {
  const monthKey = getWatDateKey(now).slice(0, 7);
  return posts.filter(
    (p) => p.userId === userId && getWatDateKey(Number(p.createdAt || 0)).slice(0, 7) === monthKey,
  ).length;
}

function buildArtistOnboardingState(store: ArtistMeetStore, user: User): ArtistOnboardingState {
  const st = store.userStates[user.id];
  const latestVerify = store.verificationRequests.find((r) => r.artistUserId === user.id);
  const monthlyPostCount = getArtistMonthlyPostCount(store.posts, user.id);
  const freeMonthlyLimit = FREE_ARTIST_POSTS_PER_MONTH + Number(st?.postUpgradeCredits || 0);
  if (!st) {
    return {
      role: null,
      primarySkill: null,
      extraSkills: [],
      stageName: user.fullName,
      location: 'Kenpoly Campus, Bori',
      bio: user.bio || '',
      isVerified: false,
      verificationStatus: latestVerify?.status ?? 'none',
      isDisabled: false,
      monthlyPostCount,
      freeMonthlyLimit,
    };
  }
  return {
    role: st.role,
    primarySkill: st.primarySkill,
    extraSkills: Array.isArray(st.extraSkills) ? st.extraSkills : [],
    stageName: st.stageName || user.fullName,
    location: st.location || 'Kenpoly Campus, Bori',
    bio: st.bio || '',
    isVerified: Boolean(st.isVerified),
    verificationStatus: st.isVerified ? 'approved' : (latestVerify?.status ?? 'none'),
    isDisabled: Boolean(st.isDisabled),
    monthlyPostCount,
    freeMonthlyLimit,
  };
}

async function hydrateArtistPostsForStore(
  store: ArtistMeetStore,
  posts: StoredArtistPost[],
  currentUserId: string,
): Promise<ArtistPost[]> {
  if (posts.length === 0) return [];
  const userIds = new Set<string>();
  for (const p of posts) {
    userIds.add(p.userId);
    for (const c of p.comments || []) {
      userIds.add(c.userId);
    }
  }
  const [profilesMap, badgeMap] = await Promise.all([
    fetchProfilesMap(Array.from(userIds)),
    getArtistBadgesMap(),
  ]);
  const now = Date.now();
  const out: ArtistPost[] = [];

  for (const p of posts) {
    const authorProf = profilesMap.get(p.userId);
    if (!authorProf) continue;
    const authorSummary = applyArtistBadgeToUserSummary(formatUserSummary(authorProf), badgeMap);
    const boostReq = store.boostRequests.find((r) => r.postId === p.id);
    const isFeatured = Boolean(p.featuredExpiresAt && p.featuredExpiresAt > now);
    const comments = (p.comments || [])
      .map((c) => {
        const cProf = profilesMap.get(c.userId);
        if (!cProf) return null;
        return {
          id: c.id,
          postId: p.id,
          userId: c.userId,
          content: c.content,
          createdAt: c.createdAt,
          author: applyArtistBadgeToUserSummary(formatUserSummary(cProf), badgeMap),
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);

    out.push({
      id: p.id,
      userId: p.userId,
      title: p.title,
      skill: p.skill,
      priceLabel: p.priceLabel,
      priceNgn: Number(p.priceNgn || 0),
      location: p.location,
      description: p.description,
      mediaType: p.mediaType === 'video' ? 'video' : 'photo',
      mediaUrls: Array.isArray(p.mediaUrls) ? p.mediaUrls : [],
      likesCount: Array.isArray(p.likesUserIds) ? p.likesUserIds.length : 0,
      likedByMe: Array.isArray(p.likesUserIds) && p.likesUserIds.includes(currentUserId),
      savedByMe: Array.isArray(p.savedUserIds) && p.savedUserIds.includes(currentUserId),
      commentsCount: comments.length,
      comments,
      isFeatured,
      featuredExpiresAt: p.featuredExpiresAt ?? null,
      boostStatus: isFeatured ? 'approved' : (boostReq?.status ?? 'none'),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      author: authorSummary,
    });
  }
  return out;
}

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

async function hydrateSchoolUpdatePostsList(
  currentUserId: string,
  limit = 10,
  before: number | null = null,
): Promise<{ posts: SchoolUpdatesPost[]; hasMore: boolean; oldestCursor: number | null }> {
  let query = supabase
    .from('school_updates_posts')
    .select('id, author_id, type, content, caption, media_url, media_urls, created_at')
    .order('created_at', { ascending: false })
    .limit(limit + 1);

  if (before !== null) {
    query = query.lt('created_at', before);
  }

  const { data: postRows } = await query;

  const rawRows = Array.isArray(postRows) ? (postRows as Array<Record<string, unknown>>) : [];
  if (rawRows.length === 0) return { posts: [], hasMore: false, oldestCursor: null };

  const hasMore = rawRows.length > limit;
  const rows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const oldestCursor = rows[rows.length - 1] ? Number(rows[rows.length - 1].created_at) || null : null;

  const postIds = rows.map((p) => String(p.id));
  const authorIds = rows.map((p) => String(p.author_id));
  const [profilesMap, suFlags, badgeMap] = await Promise.all([
    fetchProfilesMap(authorIds),
    getMetaStoreJson<Partial<SuPostFlagsStore>>(SU_POST_FLAGS_KEY, {}),
    getArtistBadgesMap(),
  ]);
  const editedAtByPostId =
    suFlags.editedAtByPostId && typeof suFlags.editedAtByPostId === 'object'
      ? suFlags.editedAtByPostId
      : {};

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
      editedAt: editedAtByPostId[pId] ?? null,
      createdAt: Number(p.created_at),
      reactions: countsByPost.get(pId) || { like: 0, love: 0, fire: 0, wow: 0 },
      myReaction: myReactionByPost.get(pId) ?? null,
      author: applyArtistBadgeToUserSummary(formatUserSummary(authorProf), badgeMap),
    });
  }
  return { posts: out, hasMore, oldestCursor };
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

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 20) : 10;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;
    const postsOnly = url.searchParams.get('postsOnly') === '1' || before !== null;

    if (postsOnly) {
      const { posts, hasMore, oldestCursor } = await hydrateSchoolUpdatePostsList(
        user.id,
        limit,
        before,
      );
      return jsonResponse({ posts, hasMore, oldestCursor });
    }

    const [{ data: channelRow }, followers, admins, postPage, isAdm] = await Promise.all([
      supabase.from('school_updates_channel').select('*').eq('id', 'main').maybeSingle(),
      getSchoolUpdatesFollowersSet(),
      buildSchoolUpdatesAdminsList(),
      hydrateSchoolUpdatePostsList(user.id, limit, null),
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
      posts: postPage.posts,
      hasMore: postPage.hasMore,
      oldestCursor: postPage.oldestCursor,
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
      .select('id, author_id')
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

    if (myReaction && post.author_id) {
      void createNotification({
        userId: String(post.author_id),
        actorId: userId,
        type: 'like',
        entityId: postId,
        messageText: 'reacted to your post in School Updates',
      });
    }

    return jsonResponse({ myReaction, reactions });
  }

  const suPostMatch = path.match(/^\/api\/school-updates\/posts\/([^/]+)$/);
  if (suPostMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(suPostMatch[1]);

    const { data: post } = await supabase
      .from('school_updates_posts')
      .select('*')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.author_id !== user.id) {
      return errorResponse('Only the post author can edit this update.', 403);
    }

    const { json, formData, isMultipart } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (content.length > 2000) {
      return errorResponse('Post text cannot exceed 2000 characters.', 400);
    }

    const oldUrls = parseMediaUrls(
      typeof post.media_url === 'string' ? post.media_url : null,
      post.media_urls,
    );
    let nextType: 'text' | 'photo' | 'video' =
      json.type === 'photo' || json.type === 'video' || json.type === 'text'
        ? json.type
        : post.type === 'photo' || post.type === 'video'
          ? post.type
          : 'text';
    let finalMediaUrls = oldUrls;

    const hasMediaField = isMultipart || 'existingMediaUrls' in json || 'type' in json;
    if (hasMediaField) {
      let keptExistingUrls: string[] = [];
      if (Array.isArray(json.existingMediaUrls)) {
        keptExistingUrls = json.existingMediaUrls.filter((u): u is string => typeof u === 'string' && u.length > 0);
      } else if (typeof json.existingMediaUrls === 'string' && json.existingMediaUrls.trim()) {
        try {
          const parsed = JSON.parse(json.existingMediaUrls);
          if (Array.isArray(parsed)) {
            keptExistingUrls = parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
          }
        } catch {
          keptExistingUrls = [];
        }
      } else if (!('existingMediaUrls' in json) && !isMultipart) {
        keptExistingUrls = oldUrls;
      }

      const uploadedFiles = getFormFiles(formData, 'media');
      if (nextType === 'text') {
        keptExistingUrls = [];
        if (uploadedFiles.length > 0) {
          return errorResponse('Text posts cannot contain uploaded media.', 400);
        }
      } else if (nextType === 'photo') {
        if (uploadedFiles.some((f) => !isImageMime(f.type))) {
          return errorResponse('Photos must be JPG, PNG, WebP, or GIF images.', 400);
        }
        if (keptExistingUrls.length + uploadedFiles.length > 5) {
          return errorResponse('You can only keep up to 5 photos.', 400);
        }
        if (keptExistingUrls.length + uploadedFiles.length === 0) {
          nextType = 'text';
        }
      } else if (nextType === 'video') {
        if (uploadedFiles.length > 0) {
          if (uploadedFiles.length > 1 || !isVideoMime(uploadedFiles[0].type)) {
            return errorResponse('Please select 1 valid video (MP4, WebM, MOV).', 400);
          }
          const dur = validateVideoDurationInput(json.videoDurationSeconds);
          if (!dur.ok) return errorResponse(dur.error, 400);
          keptExistingUrls = [];
        } else if (keptExistingUrls.length === 0) {
          nextType = 'text';
        } else {
          keptExistingUrls = keptExistingUrls.slice(0, 1);
        }
      }

      if (nextType === 'text' && !content) {
        return errorResponse('Update cannot be empty.', 400);
      }

      const uploadedUrls =
        uploadedFiles.length > 0 ? await uploadFilesToSupabaseStorage('posts', uploadedFiles) : [];
      finalMediaUrls = [...keptExistingUrls, ...uploadedUrls];

      const finalSet = new Set(finalMediaUrls);
      const removed = oldUrls.filter((u) => !finalSet.has(u));
      if (removed.length > 0) void removeSupabaseStorageUrls(removed);
    } else if (nextType === 'text' && !content) {
      return errorResponse('Update cannot be empty.', 400);
    }

    const primaryUrl = finalMediaUrls[0] ?? null;
    await supabase
      .from('school_updates_posts')
      .update({
        type: nextType,
        content,
        caption: content,
        media_url: primaryUrl,
        media_urls: finalMediaUrls,
      })
      .eq('id', postId);

    const editedAt = Date.now();
    const suFlags = await getMetaStoreJson<Partial<SuPostFlagsStore>>(SU_POST_FLAGS_KEY, {});
    const editedMap =
      suFlags.editedAtByPostId && typeof suFlags.editedAtByPostId === 'object'
        ? suFlags.editedAtByPostId
        : {};
    editedMap[postId] = editedAt;
    await setMetaStoreJson(SU_POST_FLAGS_KEY, 'School Updates Flags', {
      editedAtByPostId: editedMap,
    });

    const [profilesMap, badgeMap] = await Promise.all([
      fetchProfilesMap([String(post.author_id)]),
      getArtistBadgesMap(),
    ]);
    const authorProf = profilesMap.get(String(post.author_id));
    const authorSummary = authorProf
      ? applyArtistBadgeToUserSummary(formatUserSummary(authorProf), badgeMap)
      : {
          id: user.id,
          fullName: user.fullName,
          nickname: user.nickname,
          department: user.department,
          level: user.level,
          profilePhoto: user.profilePhoto,
          isOwner: user.isOwner,
        };

    return jsonResponse({
      ok: true,
      post: {
        id: postId,
        authorId: String(post.author_id),
        type: nextType,
        content,
        mediaUrl: primaryUrl,
        mediaUrls: finalMediaUrls,
        editedAt,
        createdAt: Number(post.created_at),
        reactions: { like: 0, love: 0, fire: 0, wow: 0 },
        myReaction: null,
        author: authorSummary,
      },
    });
  }

  if (suPostMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(suPostMatch[1]);

    const { data: post } = await supabase
      .from('school_updates_posts')
      .select('id, author_id, media_url, media_urls')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    if (post.author_id !== user.id) {
      return errorResponse('Only the post author can delete this update.', 403);
    }

    await supabase.from('school_updates_posts').delete().eq('id', postId);
    await supabase.from('school_updates_reactions').delete().eq('post_id', postId);
    void removeSupabaseStorageUrls(parseMediaUrls(post.media_url, post.media_urls));
    void (async () => {
      const suFlags = await getMetaStoreJson<Partial<SuPostFlagsStore>>(SU_POST_FLAGS_KEY, {});
      if (suFlags.editedAtByPostId && suFlags.editedAtByPostId[postId]) {
        delete suFlags.editedAtByPostId[postId];
        await setMetaStoreJson(SU_POST_FLAGS_KEY, 'School Updates Flags', suFlags);
      }
    })();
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
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : 10;
    const rawUpcomingOffset = Number(url.searchParams.get('upcomingOffset'));
    const upcomingOffset =
      Number.isFinite(rawUpcomingOffset) && rawUpcomingOffset >= 0 ? Math.floor(rawUpcomingOffset) : 0;
    const rawPastOffset = Number(url.searchParams.get('pastOffset'));
    const pastOffset =
      Number.isFinite(rawPastOffset) && rawPastOffset >= 0 ? Math.floor(rawPastOffset) : 0;

    const allEvents = await hydrateEventsList(auth.user.id, blockedSet);
    const now = Date.now();
    const allUpcoming = allEvents
      .filter((e) => e.eventAt >= now)
      .sort((a, b) => a.eventAt - b.eventAt);
    const allPast = allEvents
      .filter((e) => e.eventAt < now)
      .sort((a, b) => b.eventAt - a.eventAt);

    const upcoming = allUpcoming.slice(upcomingOffset, upcomingOffset + limit);
    const past = allPast.slice(pastOffset, pastOffset + limit);
    const hasMoreUpcoming = upcomingOffset + upcoming.length < allUpcoming.length;
    const hasMorePast = pastOffset + past.length < allPast.length;

    return jsonResponse({
      upcoming,
      past,
      hasMoreUpcoming,
      hasMorePast,
      totalUpcoming: allUpcoming.length,
      totalPast: allPast.length,
    });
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
    const replyToId =
      typeof json.replyToId === 'string' && json.replyToId.trim() ? json.replyToId.trim() : null;
    const replyToNickname =
      typeof json.replyToNickname === 'string' && json.replyToNickname.trim()
        ? json.replyToNickname.trim()
        : null;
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

    if (replyToId || replyToNickname) {
      const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
        EXPLORE_COMMENT_EXTRAS_KEY,
        {},
      );
      cExtras[`event:${commentId}`] = { replyToId, replyToNickname };
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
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
          likesCount: 0,
          likedByMe: false,
          editedAt: null,
          replyToId,
          replyToNickname,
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

  const eventCommentLikeMatch = path.match(/^\/api\/events\/([^/]+)\/comments\/([^/]+)\/like$/);
  if (eventCommentLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const eventId = decodeURIComponent(eventCommentLikeMatch[1]);
    const commentId = decodeURIComponent(eventCommentLikeMatch[2]);
    const key = `event:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    const current = cExtras[key] || {};
    const list = Array.isArray(current.likedByUserIds) ? [...current.likedByUserIds] : [];
    const idx = list.indexOf(auth.user.id);
    const liked = idx < 0;
    if (liked) list.push(auth.user.id);
    else list.splice(idx, 1);
    cExtras[key] = { ...current, likedByUserIds: list };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    if (liked) {
      let commentAuthorId = '';
      const { data: evComm, error: evCommErr } = await supabase
        .from('event_comments')
        .select('user_id')
        .eq('id', commentId)
        .maybeSingle();
      if (!evCommErr && evComm) {
        commentAuthorId = String(evComm.user_id || '');
      } else {
        const { data: fbComm } = await supabase
          .from('post_comments')
          .select('user_id')
          .eq('id', commentId)
          .maybeSingle();
        if (fbComm) commentAuthorId = String(fbComm.user_id || '');
      }
      if (commentAuthorId) {
        void createNotification({
          userId: commentAuthorId,
          actorId: auth.user.id,
          type: 'event_comment',
          entityId: eventId,
          messageText: 'liked your comment on an event',
        });
      }
    }
    return jsonResponse({ ok: true, liked, likesCount: list.length });
  }

  const singleEventCommentMatch = path.match(/^\/api\/events\/([^/]+)\/comments\/([^/]+)$/);
  if (singleEventCommentMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const eventId = decodeURIComponent(singleEventCommentMatch[1]);
    const commentId = decodeURIComponent(singleEventCommentMatch[2]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    let usingFallback = false;
    let { data: row, error: err } = await supabase
      .from('event_comments')
      .select('id, user_id')
      .eq('id', commentId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (err && isSupabaseTableMissingError(err)) {
      usingFallback = true;
      const fb = await supabase
        .from('post_comments')
        .select('id, user_id')
        .eq('id', commentId)
        .eq('post_id', `event:${eventId}`)
        .maybeSingle();
      row = fb.data;
    }
    if (!row) return errorResponse('Comment not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can edit this comment.', 403);
    }

    await supabase
      .from(usingFallback ? 'post_comments' : 'event_comments')
      .update({ content })
      .eq('id', commentId);
    const editedAt = Date.now();
    const key = `event:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    cExtras[key] = { ...(cExtras[key] || {}), editedAt };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    return jsonResponse({ ok: true, commentId, content, editedAt });
  }

  if (singleEventCommentMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const eventId = decodeURIComponent(singleEventCommentMatch[1]);
    const commentId = decodeURIComponent(singleEventCommentMatch[2]);

    let usingFallback = false;
    let { data: row, error: err } = await supabase
      .from('event_comments')
      .select('id, user_id')
      .eq('id', commentId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (err && isSupabaseTableMissingError(err)) {
      usingFallback = true;
      const fb = await supabase
        .from('post_comments')
        .select('id, user_id')
        .eq('id', commentId)
        .eq('post_id', `event:${eventId}`)
        .maybeSingle();
      row = fb.data;
    }
    if (!row) return errorResponse('Comment not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can delete this comment.', 403);
    }

    await supabase.from(usingFallback ? 'post_comments' : 'event_comments').delete().eq('id', commentId);
    const key = `event:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    if (cExtras[key]) {
      delete cExtras[key];
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    }
    const { count } = usingFallback
      ? await supabase
          .from('post_comments')
          .select('id', { head: true, count: 'exact' })
          .eq('post_id', `event:${eventId}`)
      : await supabase
          .from('event_comments')
          .select('id', { head: true, count: 'exact' })
          .eq('event_id', eventId);
    return jsonResponse({ ok: true, commentId, commentsCount: typeof count === 'number' ? count : 0 });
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

    const [commAuthors, cExtras] = await Promise.all([
      fetchProfilesMap(rawComments.map((c) => String(c.user_id))),
      getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(EXPLORE_COMMENT_EXTRAS_KEY, {}),
    ]);
    const comments: EventComment[] = [];
    for (const c of rawComments) {
      const uId = String(c.user_id);
      if (blockedSet.has(uId)) continue;
      const prof = commAuthors.get(uId);
      if (!prof) continue;
      const cId = String(c.id);
      const ex = cExtras[`event:${cId}`] || {};
      const likedIds = Array.isArray(ex.likedByUserIds) ? ex.likedByUserIds : [];
      comments.push({
        id: cId,
        eventId,
        userId: uId,
        content: String(c.content || ''),
        likesCount: likedIds.length,
        likedByMe: likedIds.includes(auth.user.id),
        editedAt: ex.editedAt ?? null,
        replyToId: ex.replyToId ?? null,
        replyToNickname: ex.replyToNickname ?? null,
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
    if (ev.organizer_id !== auth.user.id) {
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

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 25) : 10;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

    let gistQuery = supabase
      .from('real_gist_posts')
      .select('id, user_id, content, created_at')
      .order('created_at', { ascending: false })
      .limit(limit + 1);
    if (before !== null) {
      gistQuery = gistQuery.lt('created_at', before);
    }

    const { data: gistRows } = await gistQuery;
    const rawList = Array.isArray(gistRows) ? (gistRows as Array<Record<string, unknown>>) : [];
    const hasMore = rawList.length > limit;
    const pagedRaw = hasMore ? rawList.slice(0, limit) : rawList;
    const oldestCursor = pagedRaw[pagedRaw.length - 1]
      ? Number(pagedRaw[pagedRaw.length - 1].created_at) || null
      : null;

    const visibleRows = pagedRaw.filter((g) => !blockedSet.has(String(g.user_id)));
    if (visibleRows.length === 0) {
      return jsonResponse({ posts: [], hasMore, oldestCursor });
    }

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
    const [profilesMap, cExtras] = await Promise.all([
      fetchProfilesMap([...authorIds, ...cRows.map((c) => String(c.user_id))]),
      getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(EXPLORE_COMMENT_EXTRAS_KEY, {}),
    ]);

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
      const cId = String(c.id);
      const ex = cExtras[`gist:${cId}`] || {};
      const likedIds = Array.isArray(ex.likedByUserIds) ? ex.likedByUserIds : [];
      const list = commentsByPost.get(pId) || [];
      list.push({
        id: cId,
        postId: pId,
        userId: cUid,
        content: String(c.content || ''),
        likesCount: likedIds.length,
        likedByMe: likedIds.includes(currentUserId),
        editedAt: ex.editedAt ?? null,
        replyToId: ex.replyToId ?? null,
        replyToNickname: ex.replyToNickname ?? null,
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

    return jsonResponse({ posts, hasMore, oldestCursor });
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
    const replyToId =
      typeof json.replyToId === 'string' && json.replyToId.trim() ? json.replyToId.trim() : null;
    const replyToNickname =
      typeof json.replyToNickname === 'string' && json.replyToNickname.trim()
        ? json.replyToNickname.trim()
        : null;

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

    if (replyToId || replyToNickname) {
      const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
        EXPLORE_COMMENT_EXTRAS_KEY,
        {},
      );
      cExtras[`gist:${commentId}`] = { replyToId, replyToNickname };
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    }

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
          likesCount: 0,
          likedByMe: false,
          editedAt: null,
          replyToId,
          replyToNickname,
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

  const gistCommentLikeMatch = path.match(/^\/api\/real-gist\/([^/]+)\/comments\/([^/]+)\/like$/);
  if (gistCommentLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(gistCommentLikeMatch[1]);
    const commentId = decodeURIComponent(gistCommentLikeMatch[2]);
    const key = `gist:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    const current = cExtras[key] || {};
    const list = Array.isArray(current.likedByUserIds) ? [...current.likedByUserIds] : [];
    const idx = list.indexOf(auth.user.id);
    const liked = idx < 0;
    if (liked) list.push(auth.user.id);
    else list.splice(idx, 1);
    cExtras[key] = { ...current, likedByUserIds: list };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    if (liked) {
      const { data: gComm } = await supabase
        .from('real_gist_comments')
        .select('user_id')
        .eq('id', commentId)
        .maybeSingle();
      if (gComm?.user_id) {
        void createNotification({
          userId: String(gComm.user_id),
          actorId: auth.user.id,
          type: 'gist_like',
          entityId: postId,
          messageText: 'liked your comment in Real Gist',
        });
      }
    }
    return jsonResponse({ ok: true, liked, likesCount: list.length });
  }

  const singleGistCommentMatch = path.match(/^\/api\/real-gist\/([^/]+)\/comments\/([^/]+)$/);
  if (singleGistCommentMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleGistCommentMatch[1]);
    const commentId = decodeURIComponent(singleGistCommentMatch[2]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    const { data: row } = await supabase
      .from('real_gist_comments')
      .select('id, user_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!row) return errorResponse('Comment not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can edit this comment.', 403);
    }

    await supabase.from('real_gist_comments').update({ content }).eq('id', commentId);
    const editedAt = Date.now();
    const key = `gist:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    cExtras[key] = { ...(cExtras[key] || {}), editedAt };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    return jsonResponse({ ok: true, commentId, content, editedAt });
  }

  if (singleGistCommentMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleGistCommentMatch[1]);
    const commentId = decodeURIComponent(singleGistCommentMatch[2]);

    const { data: row } = await supabase
      .from('real_gist_comments')
      .select('id, user_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!row) return errorResponse('Comment not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can delete this comment.', 403);
    }

    await supabase.from('real_gist_comments').delete().eq('id', commentId);
    const key = `gist:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    if (cExtras[key]) {
      delete cExtras[key];
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    }
    const { count } = await supabase
      .from('real_gist_comments')
      .select('id', { head: true, count: 'exact' })
      .eq('post_id', postId);
    return jsonResponse({ ok: true, commentId, commentsCount: typeof count === 'number' ? count : 0 });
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
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post author can delete this post.', 403);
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

    // Hydrate Artist Meet data for Owner Dashboard
    const artistStore = await getArtistMeetStore();
    const artistUserIds = new Set<string>([
      ...Object.keys(artistStore.userStates),
      ...artistStore.posts.map((p) => p.userId),
      ...artistStore.boostRequests.map((r) => r.artistUserId),
      ...artistStore.verificationRequests.map((r) => r.artistUserId),
    ]);
    const [artistProfilesMap, artistBadgeMap, hydratedArtistPosts] = await Promise.all([
      fetchProfilesMap(Array.from(artistUserIds)),
      getArtistBadgesMap(),
      hydrateArtistPostsForStore(
        artistStore,
        [...artistStore.posts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 60),
        auth.user.id,
      ),
    ]);

    const artistPostById = new Map(artistStore.posts.map((p) => [p.id, p]));
    const artistBoostRequests: ArtistBoostRequest[] = [];
    for (const r of artistStore.boostRequests) {
      const prof = artistProfilesMap.get(r.artistUserId);
      const post = artistPostById.get(r.postId);
      if (!prof || !post) continue;
      artistBoostRequests.push({
        id: r.id,
        postId: r.postId,
        artistUserId: r.artistUserId,
        postTitle: post.title,
        postSkill: post.skill,
        postMediaType: post.mediaType,
        postMediaUrls: post.mediaUrls,
        status: r.status,
        createdAt: r.createdAt,
        reviewedAt: r.reviewedAt ?? null,
        artist: applyArtistBadgeToUserSummary(formatUserSummary(prof), artistBadgeMap),
      });
    }
    artistBoostRequests.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt - a.createdAt;
    });

    const artistVerificationRequests: ArtistVerificationRequest[] = [];
    for (const r of artistStore.verificationRequests) {
      const prof = artistProfilesMap.get(r.artistUserId);
      if (!prof) continue;
      artistVerificationRequests.push({
        id: r.id,
        artistUserId: r.artistUserId,
        skill: r.skill,
        note: r.note,
        status: r.status,
        createdAt: r.createdAt,
        reviewedAt: r.reviewedAt ?? null,
        artist: applyArtistBadgeToUserSummary(formatUserSummary(prof), artistBadgeMap),
      });
    }
    artistVerificationRequests.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt - a.createdAt;
    });

    const artistAccounts: ArtistAccountSummary[] = [];
    for (const st of Object.values(artistStore.userStates)) {
      if (st.role !== 'artist') continue;
      const prof = artistProfilesMap.get(st.userId);
      if (!prof) continue;
      artistAccounts.push({
        userId: st.userId,
        role: st.role,
        primarySkill: st.primarySkill,
        extraSkills: Array.isArray(st.extraSkills) ? st.extraSkills : [],
        stageName: st.stageName || formatUserSummary(prof).fullName,
        isVerified: Boolean(st.isVerified),
        isDisabled: Boolean(st.isDisabled),
        postsCount: artistStore.posts.filter((p) => p.userId === st.userId).length,
        user: applyArtistBadgeToUserSummary(formatUserSummary(prof), artistBadgeMap),
      });
    }

    const [activeAnnouncement, suggestions] = await Promise.all([
      getActiveHomeAnnouncement(),
      listHydratedAppSuggestions(100),
    ]);

    // Hydrate Singers-Only applications for Owner approval
    const rawSingers = Object.values(artistStore.singers || {});
    const singerUserIds = rawSingers.map((s) => s.userId);
    const singerProfilesMap = await fetchProfilesMap(singerUserIds);
    const singerApplications: SingerProfile[] = rawSingers
      .map((s) => {
        const prof = singerProfilesMap.get(s.userId);
        if (!prof) return null;
        return formatStoredSingerProfile(
          s,
          formatUserSummary(prof),
          artistStore.singerFollowers[s.userId] || [],
          auth.user.id,
        );
      })
      .filter((s): s is SingerProfile => s !== null)
      .sort((a, b) => {
        if (a.approvalStatus === 'pending' && b.approvalStatus !== 'pending') return -1;
        if (a.approvalStatus !== 'pending' && b.approvalStatus === 'pending') return 1;
        return b.updatedAt - a.updatedAt;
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
      artistPosts: hydratedArtistPosts,
      artistBoostRequests,
      artistVerificationRequests,
      artistAccounts,
      singerApplications,
      activeAnnouncement,
      suggestions,
    });
  }

  if (path === '/api/owner/stats/details' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);

    const card = (url.searchParams.get('card') || '').trim();
    const now = Date.now();
    const todayKey = getWatDateKey(now);
    const startOfToday = getWatStartOfTodayMs(now);
    const onlineCutoff = now - 45_000;

    if (card === 'visits') {
      const { data: visitRows, error: visitErr } = await supabase
        .from('app_visits')
        .select('id, user_id, department, level, created_at')
        .eq('visit_date', todayKey)
        .order('created_at', { ascending: false })
        .limit(500);

      let rawVisits: Array<{
        id?: string;
        user_id: string;
        department: string;
        level: string;
        created_at: number;
      }> = [];

      if (!visitErr && Array.isArray(visitRows)) {
        rawVisits = visitRows as Array<{
          id?: string;
          user_id: string;
          department: string;
          level: string;
          created_at: number;
        }>;
      } else {
        const metaVisits = await getMetaStoreJson<
          Array<{ user_id: string; department: string; level: string; created_at: number }>
        >(`__meta_visits:${todayKey}`, []);
        rawVisits = [...metaVisits].reverse().slice(0, 500);
      }

      const userIds = Array.from(new Set(rawVisits.map((v) => String(v.user_id || '')).filter(Boolean)));
      const profMap = await fetchProfilesMap(userIds);
      const items: OwnerVisitDetailItem[] = rawVisits.map((v, idx) => {
        const uid = String(v.user_id || '');
        const prof = profMap.get(uid);
        const summary = prof ? formatUserSummary(prof) : null;
        return {
          id: String(v.id || `visit_${uid}_${v.created_at}_${idx}`),
          userId: uid,
          fullName: summary?.fullName || 'Campus User',
          nickname: summary?.nickname || 'student',
          profilePhoto: summary?.profilePhoto ?? null,
          department: String(v.department || summary?.department || 'Unknown'),
          level: String(v.level || summary?.level || ''),
          visitedAt: parseCreatedAtMs(v.created_at),
        };
      });
      return jsonResponse({ card, items });
    }

    if (card === 'online') {
      const { data: onlineRows } = await supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, last_seen_at')
        .gt('last_seen_at', onlineCutoff)
        .order('last_seen_at', { ascending: false })
        .limit(300);

      const items: OwnerOnlineUserItem[] = (
        Array.isArray(onlineRows) ? (onlineRows as RawProfileRow[]) : []
      ).map((p) => {
        const summary = formatUserSummary(p);
        return {
          id: summary.id,
          fullName: summary.fullName,
          nickname: summary.nickname,
          profilePhoto: summary.profilePhoto,
          department: summary.department,
          level: summary.level,
          lastSeenAt: Number(p.last_seen_at || now),
        };
      });
      return jsonResponse({ card, items });
    }

    if (card === 'totalUsers' || card === 'newUsers') {
      const { data: profileRows } = await supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, created_at')
        .limit(1000);

      const allItems: OwnerDirectoryUserItem[] = (
        Array.isArray(profileRows) ? (profileRows as RawProfileRow[]) : []
      )
        .map((p) => {
          const summary = formatUserSummary(p);
          return {
            id: summary.id,
            fullName: summary.fullName,
            nickname: summary.nickname,
            profilePhoto: summary.profilePhoto,
            department: summary.department,
            level: summary.level,
            createdAt: parseCreatedAtMs(p.created_at),
          };
        })
        .sort((a, b) => b.createdAt - a.createdAt);

      const items =
        card === 'newUsers'
          ? allItems.filter((u) => u.createdAt >= startOfToday)
          : allItems;
      return jsonResponse({ card, items });
    }

    if (card === 'postsToday') {
      const { data: postRows } = await supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .gte('created_at', startOfToday)
        .order('created_at', { ascending: false })
        .limit(200);

      const rawPosts = Array.isArray(postRows) ? (postRows as Array<Record<string, unknown>>) : [];
      const authorIds = Array.from(new Set(rawPosts.map((r) => String(r.user_id || '')).filter(Boolean)));
      const authorMap = await fetchProfilesMap(authorIds);

      const items: OwnerPostDetailItem[] = [];
      for (const r of rawPosts) {
        const uid = String(r.user_id || '');
        const prof = authorMap.get(uid);
        if (!prof) continue;
        const postType: 'text' | 'photo' | 'video' =
          r.type === 'video' ? 'video' : r.type === 'photo' ? 'photo' : 'text';
        const previewRaw =
          (typeof r.text === 'string' && r.text.trim()) ||
          (typeof r.caption === 'string' && r.caption.trim()) ||
          (postType === 'video' ? 'Shared a video' : postType === 'photo' ? 'Shared a photo' : 'Campus post');
        const mediaUrls = parseMediaUrls(
          typeof r.image_url === 'string' ? r.image_url : typeof r.video_url === 'string' ? r.video_url : null,
          r.media_urls,
        );
        items.push({
          id: String(r.id),
          userId: uid,
          type: postType,
          previewText: previewRaw.slice(0, 180),
          mediaUrl: mediaUrls[0] ?? null,
          createdAt: parseCreatedAtMs(r.created_at),
          author: formatUserSummary(prof),
        });
      }
      return jsonResponse({ card, items });
    }

    if (card === 'marketToday') {
      const { data: itemRows } = await supabase
        .from('marketplace_items')
        .select('id, seller_id, title, price_ngn, media_type, media_urls, location, created_at')
        .gte('created_at', startOfToday)
        .order('created_at', { ascending: false })
        .limit(200);

      const rawItems = Array.isArray(itemRows) ? (itemRows as Array<Record<string, unknown>>) : [];
      const sellerIds = Array.from(new Set(rawItems.map((r) => String(r.seller_id || '')).filter(Boolean)));
      const sellerMap = await fetchProfilesMap(sellerIds);

      const items: OwnerMarketDetailItem[] = [];
      for (const r of rawItems) {
        const sid = String(r.seller_id || '');
        const prof = sellerMap.get(sid);
        const sellerSummary = prof ? formatUserSummary(prof) : null;
        const mediaUrls = parseMediaUrls(null, r.media_urls);
        items.push({
          id: String(r.id),
          sellerId: sid,
          title: String(r.title || 'Marketplace Listing'),
          priceNgn: Number(r.price_ngn || 0),
          mediaType: r.media_type === 'video' ? 'video' : 'photo',
          imageUrl: mediaUrls[0] ?? null,
          location: String(r.location || ''),
          createdAt: parseCreatedAtMs(r.created_at),
          sellerName: sellerSummary?.fullName || 'Campus Seller',
          sellerPhoto: sellerSummary?.profilePhoto ?? null,
        });
      }
      return jsonResponse({ card, items });
    }

    if (card === 'activeDepartments') {
      const { data: visitRows, error: visitErr } = await supabase
        .from('app_visits')
        .select('department, level')
        .eq('visit_date', todayKey);

      let todayVisitsList: Array<{ department: string; level: string }> = [];
      if (!visitErr && Array.isArray(visitRows)) {
        todayVisitsList = visitRows as Array<{ department: string; level: string }>;
      } else {
        todayVisitsList = await getMetaStoreJson<Array<{ department: string; level: string }>>(
          `__meta_visits:${todayKey}`,
          [],
        );
      }

      const deptCounts = new Map<string, OwnerDepartmentRankItem>();
      for (const v of todayVisitsList) {
        const deptName = String(v.department || 'Unknown');
        const levelName = String(v.level || '');
        const k = `${deptName}::${levelName}`;
        const existing = deptCounts.get(k) || {
          department: deptName,
          level: levelName,
          visits: 0,
        };
        existing.visits += 1;
        deptCounts.set(k, existing);
      }
      const items = Array.from(deptCounts.values()).sort((a, b) => b.visits - a.visits);
      return jsonResponse({ card, items });
    }

    return errorResponse('Unsupported dashboard detail card.', 400);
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

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 25) : 10;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

    let query = supabase
      .from('crush_posts')
      .select('id, user_id, author_full_name, author_nickname, author_department, author_level, author_profile_photo, content, media_urls, likes_user_ids, comments, created_at')
      .order('created_at', { ascending: false })
      .limit(limit + 1);
    if (before !== null) {
      query = query.lt('created_at', before);
    }

    const { data, error } = await query;

    if (error) {
      return jsonResponse({
        posts: [],
        hasMore: false,
        oldestCursor: null,
        supabaseConnected: false,
        supabaseError: error.message,
        supabaseSetupNeeded: isSupabaseTableMissingError(error),
        supabasePermissionDenied: error.code === '42501',
      });
    }

    const rawAll = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const hasMore = rawAll.length > limit;
    const pagedAll = hasMore ? rawAll.slice(0, limit) : rawAll;
    const oldestCursor = pagedAll[pagedAll.length - 1]
      ? Number(pagedAll[pagedAll.length - 1].created_at) || null
      : null;

    const rawList = pagedAll.filter((r) => !blockedSet.has(String(r.user_id)));
    const [authorProfiles, cExtras] = await Promise.all([
      fetchProfilesMap(rawList.map((r) => String(r.user_id))),
      getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(EXPLORE_COMMENT_EXTRAS_KEY, {}),
    ]);

    const posts: CrushPost[] = rawList.map((r) => {
      const likesArr = Array.isArray(r.likes_user_ids)
        ? r.likes_user_ids.map(String).filter((id) => !blockedSet.has(id))
        : [];
      const commentsArr = (Array.isArray(r.comments) ? (r.comments as CrushComment[]) : [])
        .filter((c) => c && !blockedSet.has(c.userId))
        .map((c) => {
          const ex = cExtras[`crush:${c.id}`] || {};
          const likedIds = Array.isArray(ex.likedByUserIds) ? ex.likedByUserIds : [];
          return {
            ...c,
            likesCount: likedIds.length,
            likedByMe: likedIds.includes(currentUserId),
            editedAt: ex.editedAt ?? c.editedAt ?? null,
            replyToId: ex.replyToId ?? c.replyToId ?? null,
            replyToNickname: ex.replyToNickname ?? c.replyToNickname ?? null,
          };
        });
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
      hasMore,
      oldestCursor,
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
    const replyToId =
      typeof json.replyToId === 'string' && json.replyToId.trim() ? json.replyToId.trim() : null;
    const replyToNickname =
      typeof json.replyToNickname === 'string' && json.replyToNickname.trim()
        ? json.replyToNickname.trim()
        : null;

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
      likesCount: 0,
      likedByMe: false,
      editedAt: null,
      replyToId,
      replyToNickname,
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

    if (replyToId || replyToNickname) {
      const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
        EXPLORE_COMMENT_EXTRAS_KEY,
        {},
      );
      cExtras[`crush:${commentId}`] = { replyToId, replyToNickname };
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    }

    await createNotification({
      userId: post.user_id,
      actorId: user.id,
      type: 'crush_comment',
      entityId: postId,
      messageText: 'commented on your post in Crush + Anonymous',
    });

    return jsonResponse({ comment, commentsCount: existingComments.length }, 201);
  }

  const crushCommentLikeMatch = path.match(/^\/api\/crush-posts\/([^/]+)\/comments\/([^/]+)\/like$/);
  if (crushCommentLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(crushCommentLikeMatch[1]);
    const commentId = decodeURIComponent(crushCommentLikeMatch[2]);
    const key = `crush:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    const current = cExtras[key] || {};
    const list = Array.isArray(current.likedByUserIds) ? [...current.likedByUserIds] : [];
    const idx = list.indexOf(auth.user.id);
    const liked = idx < 0;
    if (liked) list.push(auth.user.id);
    else list.splice(idx, 1);
    cExtras[key] = { ...current, likedByUserIds: list };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    if (liked) {
      const { data: cPost } = await supabase
        .from('crush_posts')
        .select('comments')
        .eq('id', postId)
        .maybeSingle();
      const targetComment = Array.isArray(cPost?.comments)
        ? (cPost!.comments as CrushComment[]).find((c) => c && c.id === commentId)
        : undefined;
      if (targetComment?.userId) {
        void createNotification({
          userId: targetComment.userId,
          actorId: auth.user.id,
          type: 'crush_like',
          entityId: postId,
          messageText: 'liked your comment in Crush + Anonymous',
        });
      }
    }
    return jsonResponse({ ok: true, liked, likesCount: list.length });
  }

  const singleCrushCommentMatch = path.match(/^\/api\/crush-posts\/([^/]+)\/comments\/([^/]+)$/);
  if (singleCrushCommentMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleCrushCommentMatch[1]);
    const commentId = decodeURIComponent(singleCrushCommentMatch[2]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 1000) {
      return errorResponse('Comment must be 1 to 1000 characters.', 400);
    }

    const { data: post } = await supabase
      .from('crush_posts')
      .select('id, comments')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Crush post not found.', 404);
    const existing = Array.isArray(post.comments) ? [...(post.comments as CrushComment[])] : [];
    const targetIdx = existing.findIndex((c) => c && c.id === commentId);
    if (targetIdx < 0) return errorResponse('Comment not found.', 404);
    if (existing[targetIdx].userId !== auth.user.id) {
      return errorResponse('Only the comment author can edit this comment.', 403);
    }

    const editedAt = Date.now();
    existing[targetIdx] = { ...existing[targetIdx], content, editedAt };
    await supabase.from('crush_posts').update({ comments: existing }).eq('id', postId);
    const key = `crush:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    cExtras[key] = { ...(cExtras[key] || {}), editedAt };
    await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    return jsonResponse({ ok: true, commentId, content, editedAt });
  }

  if (singleCrushCommentMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleCrushCommentMatch[1]);
    const commentId = decodeURIComponent(singleCrushCommentMatch[2]);

    const { data: post } = await supabase
      .from('crush_posts')
      .select('id, comments')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Crush post not found.', 404);
    const existing = Array.isArray(post.comments) ? [...(post.comments as CrushComment[])] : [];
    const target = existing.find((c) => c && c.id === commentId);
    if (!target) return errorResponse('Comment not found.', 404);
    if (target.userId !== auth.user.id) {
      return errorResponse('Only the comment author can delete this comment.', 403);
    }

    const nextComments = existing.filter((c) => c && c.id !== commentId);
    await supabase.from('crush_posts').update({ comments: nextComments }).eq('id', postId);
    const key = `crush:${commentId}`;
    const cExtras = await getMetaStoreJson<Record<string, ExploreCommentExtraMeta>>(
      EXPLORE_COMMENT_EXTRAS_KEY,
      {},
    );
    if (cExtras[key]) {
      delete cExtras[key];
      await setMetaStoreJson(EXPLORE_COMMENT_EXTRAS_KEY, 'Explore Comment Extras', cExtras);
    }
    return jsonResponse({ ok: true, commentId, commentsCount: nextComments.length });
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
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post author can delete this post.', 403);
    }

    await supabase.from('crush_posts').delete().eq('id', postId);
    void removeSupabaseStorageUrls(parseMediaUrls(null, post.media_urls));
    return jsonResponse({ ok: true });
  }

  if (path === '/api/anonymous-posts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 25) : 10;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

    let anonQuery = supabase
      .from('anonymous_posts')
      .select('id, content, reaction_counts, created_at')
      .order('created_at', { ascending: false })
      .limit(limit + 1);
    if (before !== null) {
      anonQuery = anonQuery.lt('created_at', before);
    }

    const [{ data, error }, voteStore] = await Promise.all([
      anonQuery,
      getMetaStoreJson<AnonVoteStore>(ANON_VOTES_KEY, {}),
    ]);

    if (error) {
      return jsonResponse({
        posts: [],
        hasMore: false,
        oldestCursor: null,
        supabaseConnected: false,
        supabaseError: error.message,
        supabaseSetupNeeded: isSupabaseTableMissingError(error),
        supabasePermissionDenied: error.code === '42501',
      });
    }

    const rawAll = Array.isArray(data) ? data : [];
    const hasMore = rawAll.length > limit;
    const pagedAll = (hasMore ? rawAll.slice(0, limit) : rawAll) as Array<{
      id: string;
      content: string;
      reaction_counts: Record<string, number> | null;
      created_at: number;
    }>;
    const oldestCursor = pagedAll[pagedAll.length - 1]
      ? Number(pagedAll[pagedAll.length - 1].created_at) || null
      : null;

    const posts: AnonymousPost[] = [];
    for (const row of pagedAll) {
      const voterHash = await sha256Hex(`${row.id}:${currentUserId}`);
      const voteEntry = voteStore[row.id] || {};
      const myReaction = voteEntry.reactions?.[voterHash] ?? null;
      const reportedByMe = Array.isArray(voteEntry.reports) && voteEntry.reports.includes(voterHash);
      const countsObj =
        row.reaction_counts && typeof row.reaction_counts === 'object' ? row.reaction_counts : {};
      const reactionCounts: Partial<Record<AnonymousReactionEmoji, number>> = {};
      let totalReactions = 0;
      for (const e of ALLOWED_ANONYMOUS_EMOJIS) {
        const c = Number(countsObj[e] || 0);
        if (c > 0) {
          reactionCounts[e] = c;
          totalReactions += c;
        }
      }
      const orderedReactions = ALLOWED_ANONYMOUS_EMOJIS.filter(
        (e) => (reactionCounts[e] || 0) > 0,
      );
      posts.push({
        id: row.id,
        content: row.content,
        createdAt: Number(row.created_at) || Date.now(),
        reactions: orderedReactions,
        reactionCounts,
        totalReactions,
        myReaction:
          myReaction && (ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(myReaction)
            ? myReaction
            : null,
        reportedByMe,
      });
    }

    return jsonResponse({
      posts,
      hasMore,
      oldestCursor,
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

    // Store private author mapping strictly for anonymous reaction notifications (never returned to any client)
    try {
      const anonAuthors = await getMetaStoreJson<Record<string, string>>(ANON_AUTHORS_KEY, {});
      anonAuthors[postId] = auth.user.id;
      await setMetaStoreJson(ANON_AUTHORS_KEY, 'Anonymous Authors Private Map', anonAuthors);
    } catch {
      // Non-blocking
    }

    return jsonResponse(
      {
        post: {
          id: postId,
          content,
          createdAt,
          reactions: [],
          reactionCounts: {},
          totalReactions: 0,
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

    const nextCounts: Partial<Record<AnonymousReactionEmoji, number>> = {};
    let totalReactions = 0;
    for (const rx of Object.values(reactionMap)) {
      if ((ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(rx)) {
        const typedRx = rx as AnonymousReactionEmoji;
        nextCounts[typedRx] = (nextCounts[typedRx] || 0) + 1;
        totalReactions += 1;
      }
    }

    voteStore[postId] = { ...entry, reactions: reactionMap };
    await Promise.all([
      setMetaStoreJson(ANON_VOTES_KEY, 'Anonymous Reactions Map', voteStore),
      supabase.from('anonymous_posts').update({ reaction_counts: nextCounts }).eq('id', postId),
    ]);

    if (myReaction) {
      try {
        const anonAuthors = await getMetaStoreJson<Record<string, string>>(ANON_AUTHORS_KEY, {});
        const authorId = anonAuthors[postId];
        if (authorId && authorId !== auth.user.id) {
          await createNotification({
            userId: authorId,
            actorId: null, // Strictly anonymous — zero identity stored or revealed
            type: 'anon_reaction',
            entityId: postId,
            messageText: 'Anonymous person reacted to your post',
          });
        }
      } catch {
        // Non-blocking
      }
    }

    const reactions = ALLOWED_ANONYMOUS_EMOJIS.filter((e) => (nextCounts[e] || 0) > 0);
    return jsonResponse({ reactions, reactionCounts: nextCounts, totalReactions, myReaction });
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
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 25) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    let query = supabase
      .from('artist_profiles')
      .select('id, user_id, stage_name, category, bio, location, cover_photo_url, portfolio_urls, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(150);

    if (category && category !== 'All' && isValidArtistCategory(category)) {
      query = query.eq('category', category);
    }

    const [{ data: rawRows, error }, blockedSet, { data: myRawArtist }] = await Promise.all([
      query,
      getBlockedUserIdsFor(userId),
      offset === 0
        ? supabase.from('artist_profiles').select('*').eq('user_id', userId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    if (error) {
      return jsonResponse({
        artists: [],
        myArtistProfile: null,
        hasMore: false,
        total: 0,
        supabaseArtistTablesMissing: isSupabaseTableMissingError(error),
      });
    }

    let candidateRows = (Array.isArray(rawRows) ? (rawRows as Array<Record<string, unknown>>) : []).filter(
      (r) => !blockedSet.has(String(r.user_id)),
    );

    if (q) {
      // Pre-load lightweight author names only if a search query is typed
      const authorProfiles = await fetchProfilesMap(candidateRows.map((r) => String(r.user_id)));
      candidateRows = candidateRows.filter((r) => {
        const prof = authorProfiles.get(String(r.user_id));
        const hay = [
          String(r.stage_name || ''),
          String(r.category || ''),
          String(r.location || ''),
          String(r.bio || ''),
          String(prof?.full_name || ''),
          String(prof?.nickname || ''),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    const total = candidateRows.length;
    const pagedRows = candidateRows.slice(offset, offset + limit);
    const hasMore = offset + pagedRows.length < total;

    const rowsToHydrate = [...pagedRows];
    if (myRawArtist && !rowsToHydrate.some((r) => String(r.id) === String(myRawArtist.id))) {
      rowsToHydrate.push(myRawArtist as Record<string, unknown>);
    }

    const hydratedAll = await hydrateArtistsList(rowsToHydrate, userId);
    const pagedIds = new Set(pagedRows.map((r) => String(r.id)));
    const artists = hydratedAll.filter((a) => pagedIds.has(a.id));
    const myArtistProfile =
      offset === 0 ? hydratedAll.find((a) => a.userId === userId) ?? null : null;

    return jsonResponse({
      artists,
      myArtistProfile,
      hasMore,
      total,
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

  // =========================================================================
  // ARTIST MEET V2 (ONBOARDING, SKILLS, WORK POSTS, BOOST, VERIFY, BOOK, ADMIN)
  // =========================================================================
  if (path === '/api/artist-meet/feed' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const skillFilter = (url.searchParams.get('skill') || '').trim();
    const priceRange = (url.searchParams.get('priceRange') || 'all').trim();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const savedOnly = url.searchParams.get('savedOnly') === '1';
    const artistUserFilter = (url.searchParams.get('artistUserId') || '').trim();
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [store, blockedSet] = await Promise.all([
      getArtistMeetStore(),
      getBlockedUserIdsFor(user.id),
    ]);
    const onboarding = buildArtistOnboardingState(store, user);
    const now = Date.now();

    const customSkills = new Set<string>();
    for (const st of Object.values(store.userStates)) {
      if (st.role === 'artist' && st.primarySkill) customSkills.add(st.primarySkill);
      for (const ex of st.extraSkills || []) {
        if (ex) customSkills.add(ex);
      }
    }
    for (const p of store.posts) {
      if (p.skill) customSkills.add(p.skill);
    }
    const availableSkills = Array.from(new Set<string>([...ARTIST_SKILLS, ...customSkills]));

    // Build filtered posts
    let candidatePosts = store.posts.filter((p) => {
      if (blockedSet.has(p.userId)) return false;
      const authorState = store.userStates[p.userId];
      if (authorState?.isDisabled) return false;
      if (savedOnly && !(Array.isArray(p.savedUserIds) && p.savedUserIds.includes(user.id))) {
        return false;
      }
      if (artistUserFilter && p.userId !== artistUserFilter) return false;
      if (skillFilter && skillFilter !== 'All' && p.skill.toLowerCase() !== skillFilter.toLowerCase()) {
        return false;
      }
      const price = Number(p.priceNgn || 0);
      if (priceRange === 'under_5k' && !(price > 0 && price < 5000)) return false;
      if (priceRange === '5k_15k' && !(price >= 5000 && price <= 15000)) return false;
      if (priceRange === '15k_50k' && !(price > 15000 && price <= 50000)) return false;
      if (priceRange === '50k_plus' && !(price > 50000)) return false;
      return true;
    });

    const authorIdsToCheck = Array.from(new Set(candidatePosts.map((p) => p.userId)));
    const authorProfilesMap = await fetchProfilesMap(authorIdsToCheck);

    if (q) {
      candidatePosts = candidatePosts.filter((p) => {
        const prof = authorProfilesMap.get(p.userId);
        const st = store.userStates[p.userId];
        const hay = [
          p.title,
          p.skill,
          p.priceLabel,
          p.location,
          p.description,
          st?.stageName || '',
          st?.primarySkill || '',
          ...(st?.extraSkills || []),
          String(prof?.full_name || ''),
          String(prof?.nickname || ''),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    // Sort: active Featured posts at top, then Verified artists, then newest
    candidatePosts.sort((a, b) => {
      const aFeat = a.featuredExpiresAt && a.featuredExpiresAt > now ? 1 : 0;
      const bFeat = b.featuredExpiresAt && b.featuredExpiresAt > now ? 1 : 0;
      if (aFeat !== bFeat) return bFeat - aFeat;
      const aVer = store.userStates[a.userId]?.isVerified ? 1 : 0;
      const bVer = store.userStates[b.userId]?.isVerified ? 1 : 0;
      if (aVer !== bVer) return bVer - aVer;
      return b.createdAt - a.createdAt;
    });

    const totalPosts = candidatePosts.length;
    const pagedPosts = candidatePosts.slice(offset, offset + limit);
    const hasMore = offset + pagedPosts.length < totalPosts;
    const hydratedPosts = await hydrateArtistPostsForStore(store, pagedPosts, user.id);

    // Directory of artists
    let artistsDirectory: ArtistAccountSummary[] = [];
    if (offset === 0) {
      const artistStates = Object.values(store.userStates).filter(
        (st) => st.role === 'artist' && !st.isDisabled && !blockedSet.has(st.userId),
      );
      const [dirProfiles, badgeMap] = await Promise.all([
        fetchProfilesMap(artistStates.map((s) => s.userId)),
        getArtistBadgesMap(),
      ]);
      artistsDirectory = artistStates
        .map((st) => {
          const prof = dirProfiles.get(st.userId);
          if (!prof) return null;
          const summary = applyArtistBadgeToUserSummary(formatUserSummary(prof), badgeMap);
          return {
            userId: st.userId,
            role: st.role,
            primarySkill: st.primarySkill,
            extraSkills: Array.isArray(st.extraSkills) ? st.extraSkills : [],
            stageName: st.stageName || summary.fullName,
            isVerified: Boolean(st.isVerified),
            isDisabled: Boolean(st.isDisabled),
            postsCount: store.posts.filter((p) => p.userId === st.userId).length,
            user: summary,
          } satisfies ArtistAccountSummary;
        })
        .filter((a): a is ArtistAccountSummary => a !== null)
        .filter((a) => {
          if (skillFilter && skillFilter !== 'All') {
            const matchesPrimary = (a.primarySkill || '').toLowerCase() === skillFilter.toLowerCase();
            const matchesExtra = a.extraSkills.some((s) => s.toLowerCase() === skillFilter.toLowerCase());
            if (!matchesPrimary && !matchesExtra) return false;
          }
          if (q) {
            const hay = [
              a.stageName,
              a.primarySkill || '',
              ...a.extraSkills,
              a.user.fullName,
              a.user.nickname,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
          return b.postsCount - a.postsCount;
        });
    }

    return jsonResponse({
      onboarding,
      posts: hydratedPosts,
      hasMore,
      total: totalPosts,
      artists: artistsDirectory,
      availableSkills,
    });
  }

  if (path === '/api/artist-meet/onboarding' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const { json } = await parseRequestBody(init);

    const role = json.role === 'artist' ? 'artist' : json.role === 'non_artist' ? 'non_artist' : null;
    if (!role) return errorResponse('Please choose Artist or Non-Artist.', 400);

    const primarySkill = typeof json.primarySkill === 'string' ? json.primarySkill.trim().slice(0, 60) : '';
    const stageName = typeof json.stageName === 'string' ? json.stageName.trim().slice(0, 80) : '';
    const location = typeof json.location === 'string' ? json.location.trim().slice(0, 120) : '';
    const bio = typeof json.bio === 'string' ? json.bio.trim().slice(0, 1000) : '';

    let extraSkills: string[] = [];
    if (Array.isArray(json.extraSkills)) {
      extraSkills = json.extraSkills
        .filter((s): s is string => typeof s === 'string' && s.trim().length >= 2)
        .map((s) => s.trim().slice(0, 60))
        .filter((s) => s.toLowerCase() !== primarySkill.toLowerCase())
        .slice(0, 10);
    }

    if (role === 'artist' && primarySkill.length < 2) {
      return errorResponse('Please select or type your primary art or skill.', 400);
    }

    const store = await getArtistMeetStore();
    const prev = store.userStates[user.id];
    const now = Date.now();

    store.userStates[user.id] = {
      userId: user.id,
      role,
      primarySkill: role === 'artist' ? primarySkill : null,
      extraSkills: role === 'artist' ? Array.from(new Set(extraSkills)) : [],
      stageName: stageName || prev?.stageName || user.fullName,
      location: location || prev?.location || 'Kenpoly Campus, Bori',
      bio: bio || prev?.bio || user.bio || '',
      isVerified: Boolean(prev?.isVerified),
      isDisabled: Boolean(prev?.isDisabled),
      postUpgradeCredits: Number(prev?.postUpgradeCredits || 0),
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };

    await saveArtistMeetStore(store);
    return jsonResponse({
      ok: true,
      onboarding: buildArtistOnboardingState(store, user),
    });
  }

  if (path === '/api/artist-meet/posts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const store = await getArtistMeetStore();
    const userState = store.userStates[user.id];
    if (!userState || userState.role !== 'artist') {
      return errorResponse(
        'Only Artists can publish work posts. Non-Artists can browse, like, comment, save, and book artists.',
        403,
      );
    }
    if (userState.isDisabled) {
      return errorResponse('Your Artist Meet posting privilege has been turned off by Admin.', 403);
    }

    const monthlyPostCount = getArtistMonthlyPostCount(store.posts, user.id);
    const monthlyLimit = FREE_ARTIST_POSTS_PER_MONTH + Number(userState.postUpgradeCredits || 0);
    if (monthlyPostCount >= monthlyLimit) {
      return jsonResponse(
        {
          error: 'Upgrade to post more',
          upgradeRequired: true,
          monthlyPostCount,
          freeMonthlyLimit: monthlyLimit,
        },
        403,
      );
    }

    const { json, formData } = await parseRequestBody(init);
    const uploadedFiles = getFormFiles(formData, 'media');
    const type =
      json.type === 'video' ? 'video' : json.type === 'photo' ? 'photo' : uploadedFiles.some((f) => isVideoMime(f.type)) ? 'video' : 'photo';

    const title = typeof json.title === 'string' ? json.title.trim() : '';
    const skill =
      typeof json.skill === 'string' && json.skill.trim()
        ? json.skill.trim().slice(0, 60)
        : userState.primarySkill || '';
    const priceLabelRaw = typeof json.priceLabel === 'string' ? json.priceLabel.trim() : '';
    const rawPriceNgn = Number(json.priceNgn);
    const parsedFromLabel = Number(priceLabelRaw.replace(/[^0-9]/g, ''));
    const priceNgn =
      Number.isFinite(rawPriceNgn) && rawPriceNgn >= 0
        ? Math.round(rawPriceNgn)
        : Number.isFinite(parsedFromLabel) && parsedFromLabel > 0
          ? parsedFromLabel
          : 0;
    const priceLabel =
      priceLabelRaw ||
      (priceNgn > 0 ? `From ₦${priceNgn.toLocaleString('en-NG')}` : 'Price on request');
    const location =
      typeof json.location === 'string' && json.location.trim()
        ? json.location.trim()
        : userState.location || 'Kenpoly Campus, Bori';
    const description = typeof json.description === 'string' ? json.description.trim() : '';

    if (title.length < 2 || title.length > 100) {
      return errorResponse('Title must be 2 to 100 characters.', 400);
    }
    if (!skill) {
      return errorResponse('Please choose your skill for this post.', 400);
    }
    if (location.length < 2 || location.length > 120) {
      return errorResponse('Location must be 2 to 120 characters.', 400);
    }
    if (description.length < 3 || description.length > 1500) {
      return errorResponse('Description must be 3 to 1500 characters.', 400);
    }
    if (uploadedFiles.length === 0) {
      return errorResponse('Please upload 1–5 photos or 1 short video of your work.', 400);
    }

    const mediaCheck = validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) return errorResponse(mediaCheck.error, 400);
    if (type === 'video') {
      const dur = validateVideoDurationInput(json.videoDurationSeconds);
      if (dur.ok === false) return errorResponse(dur.error, 400);
    }

    let mediaUrls: string[] = [];
    try {
      mediaUrls = await uploadFilesToSupabaseStorage('posts', mediaCheck.selectedFiles);
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : 'Media upload failed.', 400);
    }

    const now = Date.now();
    const postId = generateUuid();
    const newPost: StoredArtistPost = {
      id: postId,
      userId: user.id,
      title,
      skill,
      priceLabel,
      priceNgn,
      location,
      description,
      mediaType: type,
      mediaUrls,
      likesUserIds: [],
      savedUserIds: [],
      comments: [],
      featuredExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };

    store.posts.unshift(newPost);
    await saveArtistMeetStore(store);

    const hydrated = await hydrateArtistPostsForStore(store, [newPost], user.id);
    return jsonResponse(
      {
        post: hydrated[0],
        onboarding: buildArtistOnboardingState(store, user),
      },
      201,
    );
  }

  const amPostMatch = path.match(/^\/api\/artist-meet\/posts\/([^/]+)$/);
  if (amPostMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(amPostMatch[1]);
    const store = await getArtistMeetStore();
    const idx = store.posts.findIndex((p) => p.id === postId);
    if (idx < 0) return errorResponse('Artist post not found.', 404);
    const target = store.posts[idx];
    if (target.userId !== auth.user.id) {
      return errorResponse('Only the post author can delete this artist post.', 403);
    }

    store.posts.splice(idx, 1);
    store.boostRequests = store.boostRequests.filter((r) => r.postId !== postId);
    await saveArtistMeetStore(store);
    void removeSupabaseStorageUrls(target.mediaUrls);
    return jsonResponse({ ok: true, onboarding: buildArtistOnboardingState(store, auth.user) });
  }

  const amLikeMatch = path.match(/^\/api\/artist-meet\/posts\/([^/]+)\/like$/);
  if (amLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(amLikeMatch[1]);
    const store = await getArtistMeetStore();
    const post = store.posts.find((p) => p.id === postId);
    if (!post) return errorResponse('Artist post not found.', 404);

    if (post.userId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, post.userId))) {
      return errorResponse('Action unavailable.', 403);
    }

    const likes = Array.isArray(post.likesUserIds) ? [...post.likesUserIds] : [];
    const idx = likes.indexOf(auth.user.id);
    let likedByMe = false;
    if (idx >= 0) {
      likes.splice(idx, 1);
      likedByMe = false;
    } else {
      likes.push(auth.user.id);
      likedByMe = true;
      void createNotification({
        userId: post.userId,
        actorId: auth.user.id,
        type: 'like',
        entityId: post.id,
        messageText: `liked your Artist Meet post "${post.title}"`,
      });
    }
    post.likesUserIds = likes;
    await saveArtistMeetStore(store);
    return jsonResponse({ likedByMe, likesCount: likes.length });
  }

  const amSaveMatch = path.match(/^\/api\/artist-meet\/posts\/([^/]+)\/save$/);
  if (amSaveMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(amSaveMatch[1]);
    const store = await getArtistMeetStore();
    const post = store.posts.find((p) => p.id === postId);
    if (!post) return errorResponse('Artist post not found.', 404);

    const saves = Array.isArray(post.savedUserIds) ? [...post.savedUserIds] : [];
    const idx = saves.indexOf(auth.user.id);
    let savedByMe = false;
    if (idx >= 0) {
      saves.splice(idx, 1);
      savedByMe = false;
    } else {
      saves.push(auth.user.id);
      savedByMe = true;
    }
    post.savedUserIds = saves;
    await saveArtistMeetStore(store);
    return jsonResponse({ savedByMe });
  }

  const amCommentMatch = path.match(/^\/api\/artist-meet\/posts\/([^/]+)\/comment$/);
  if (amCommentMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(amCommentMatch[1]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 500) {
      return errorResponse('Comment must be 1 to 500 characters.', 400);
    }

    const store = await getArtistMeetStore();
    const post = store.posts.find((p) => p.id === postId);
    if (!post) return errorResponse('Artist post not found.', 404);
    if (post.userId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, post.userId))) {
      return errorResponse('Action unavailable.', 403);
    }

    const commentId = generateUuid();
    const createdAt = Date.now();
    post.comments = Array.isArray(post.comments) ? post.comments : [];
    post.comments.push({ id: commentId, userId: auth.user.id, content, createdAt });
    await saveArtistMeetStore(store);

    void createNotification({
      userId: post.userId,
      actorId: auth.user.id,
      type: 'comment',
      entityId: post.id,
      messageText: `commented on your Artist Meet post "${post.title}"`,
    });

    const badgeMap = await getArtistBadgesMap();
    const authorSummary = applyArtistBadgeToUserSummary(
      {
        id: auth.user.id,
        fullName: auth.user.fullName,
        nickname: auth.user.nickname,
        department: auth.user.department,
        level: auth.user.level,
        profilePhoto: auth.user.profilePhoto,
        isOwner: auth.user.isOwner,
      },
      badgeMap,
    );

    return jsonResponse(
      {
        comment: {
          id: commentId,
          postId: post.id,
          userId: auth.user.id,
          content,
          createdAt,
          author: authorSummary,
        },
        commentsCount: post.comments.length,
      },
      201,
    );
  }

  const amBoostMatch = path.match(/^\/api\/artist-meet\/posts\/([^/]+)\/boost$/);
  if (amBoostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(amBoostMatch[1]);
    const store = await getArtistMeetStore();
    const post = store.posts.find((p) => p.id === postId);
    if (!post) return errorResponse('Artist post not found.', 404);
    if (post.userId !== auth.user.id) {
      return errorResponse('Only the artist who published this work can boost it.', 403);
    }

    const now = Date.now();
    const existingPending = store.boostRequests.find(
      (r) => r.postId === postId && r.status === 'pending',
    );
    if (!existingPending) {
      store.boostRequests.unshift({
        id: generateUuid(),
        postId,
        artistUserId: auth.user.id,
        status: 'pending',
        createdAt: now,
        reviewedAt: null,
      });
      await saveArtistMeetStore(store);

      const { data: ownerRows } = await supabase
        .from('profiles')
        .select('id')
        .eq('is_owner', true)
        .limit(5);
      if (Array.isArray(ownerRows)) {
        for (const o of ownerRows as Array<{ id: string }>) {
          void createNotification({
            userId: o.id,
            actorId: auth.user.id,
            type: 'boost_update',
            entityId: postId,
            messageText: `requested 24h Featured Boost for Artist Meet post "${post.title}"`,
          });
        }
      }
    }

    return jsonResponse({
      ok: true,
      boostStatus: 'pending',
      message: 'Payment coming soon. Contact Admin to activate.',
    });
  }

  if (path === '/api/artist-meet/verify-request' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const store = await getArtistMeetStore();
    const st = store.userStates[auth.user.id];
    if (!st || st.role !== 'artist') {
      return errorResponse('Join Artist Meet as an Artist first before applying for verification.', 400);
    }
    if (st.isVerified) {
      return jsonResponse({
        ok: true,
        verificationStatus: 'approved',
        message: 'You are already a Verified Artist.',
      });
    }

    const { json } = await parseRequestBody(init);
    const note = typeof json.note === 'string' ? json.note.trim().slice(0, 300) : '';
    const existingPending = store.verificationRequests.find(
      (r) => r.artistUserId === auth.user.id && r.status === 'pending',
    );
    if (!existingPending) {
      store.verificationRequests.unshift({
        id: generateUuid(),
        artistUserId: auth.user.id,
        skill: st.primarySkill || 'Artist',
        note,
        status: 'pending',
        createdAt: Date.now(),
        reviewedAt: null,
      });
      await saveArtistMeetStore(store);

      const { data: ownerRows } = await supabase
        .from('profiles')
        .select('id')
        .eq('is_owner', true)
        .limit(5);
      if (Array.isArray(ownerRows)) {
        for (const o of ownerRows as Array<{ id: string }>) {
          void createNotification({
            userId: o.id,
            actorId: auth.user.id,
            type: 'artist_booking',
            entityId: auth.user.id,
            messageText: `applied for Verified Artist (${st.primarySkill || 'Artist'})`,
          });
        }
      }
    }

    return jsonResponse({
      ok: true,
      verificationStatus: 'pending',
      message: 'Payment coming soon. Contact Admin to activate.',
    });
  }

  if (path === '/api/artist-meet/book' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const requester = auth.user;
    const { json } = await parseRequestBody(init);

    const artistUserId = typeof json.artistUserId === 'string' ? json.artistUserId.trim() : '';
    const postId = typeof json.postId === 'string' ? json.postId.trim() : '';
    const customerName =
      typeof json.customerName === 'string' && json.customerName.trim()
        ? json.customerName.trim().slice(0, 100)
        : requester.fullName;
    const eventDate = typeof json.eventDate === 'string' ? json.eventDate.trim().slice(0, 80) : '';
    const service = typeof json.service === 'string' ? json.service.trim().slice(0, 140) : '';
    const note = typeof json.note === 'string' ? json.note.trim().slice(0, 500) : '';

    if (!artistUserId) return errorResponse('Artist recipient is required.', 400);
    if (artistUserId === requester.id) {
      return errorResponse('You cannot book yourself.', 400);
    }
    if (!eventDate) return errorResponse('Please enter the booking date.', 400);
    if (!service) return errorResponse('Please enter the service you want to book.', 400);

    const { data: artistProfileRow } = await supabase
      .from('profiles')
      .select('id, full_name, nickname')
      .eq('id', artistUserId)
      .maybeSingle();
    if (!artistProfileRow) return errorResponse('Artist user not found.', 404);
    if (await isBlockedEitherWay(requester.id, artistUserId)) {
      return errorResponse('Booking unavailable because a block is active.', 403);
    }

    const now = Date.now();
    const store = await getArtistMeetStore();
    const post = postId ? store.posts.find((p) => p.id === postId) : null;

    const dmLines = [
      `📅 New Artist Booking Request`,
      `Name: ${customerName}`,
      `Date: ${eventDate}`,
      `Service: ${service}`,
      ...(post ? [`Work Post: ${post.title} (${post.priceLabel})`] : []),
      ...(note ? [`Details: ${note}`] : []),
    ];
    const dmContent = dmLines.join('\n');

    const { error: msgErr } = await supabase.from('messages').insert({
      id: generateUuid(),
      sender_id: requester.id,
      receiver_id: artistUserId,
      type: 'text',
      content: dmContent,
      media_url: null,
      media_urls: [],
      duration_seconds: null,
      market_item_id: null,
      is_read: false,
      deleted_for_sender: false,
      deleted_for_receiver: false,
      created_at: now,
    });
    if (msgErr) {
      return errorResponse(msgErr.message || 'Could not send booking DM.', 500);
    }

    void createNotification({
      userId: artistUserId,
      actorId: requester.id,
      type: 'artist_booking',
      entityId: postId || artistUserId,
      messageText: `${customerName} wants to book you for ${service} on ${eventDate}`,
    });

    return jsonResponse(
      {
        ok: true,
        artistUserId,
        dmContent,
        message: 'Booking request sent directly to the Artist via DM!',
      },
      201,
    );
  }

  // OWNER ARTIST MEET ADMIN CONTROLS
  const ownerAmPostMatch = path.match(/^\/api\/owner\/artist-meet\/posts\/([^/]+)\/moderate$/);
  if (ownerAmPostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);
    const postId = decodeURIComponent(ownerAmPostMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action === 'delete' ? 'delete' : json.action === 'approve' ? 'approve' : null;
    if (!action) return errorResponse('Action must be approve or delete.', 400);

    const store = await getArtistMeetStore();
    const idx = store.posts.findIndex((p) => p.id === postId);
    if (idx < 0) return errorResponse('Artist post not found.', 404);
    const target = store.posts[idx];

    if (action === 'delete') {
      store.posts.splice(idx, 1);
      store.boostRequests = store.boostRequests.filter((r) => r.postId !== postId);
      await saveArtistMeetStore(store);
      void removeSupabaseStorageUrls(target.mediaUrls);
      void createNotification({
        userId: target.userId,
        actorId: auth.user.id,
        type: 'admin_announcement',
        entityId: null,
        messageText: `Owner removed your Artist Meet post "${target.title}".`,
      });
    } else {
      target.updatedAt = Date.now();
      await saveArtistMeetStore(store);
    }

    return jsonResponse({ ok: true, action });
  }

  const ownerAmBoostMatch = path.match(/^\/api\/owner\/artist-meet\/boost-requests\/([^/]+)\/review$/);
  if (ownerAmBoostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);
    const reqId = decodeURIComponent(ownerAmBoostMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action === 'approve' ? 'approve' : json.action === 'reject' ? 'reject' : null;
    if (!action) return errorResponse('Action must be approve or reject.', 400);

    const store = await getArtistMeetStore();
    const req = store.boostRequests.find((r) => r.id === reqId);
    if (!req) return errorResponse('Artist boost request not found.', 404);

    const now = Date.now();
    req.status = action === 'approve' ? 'approved' : 'rejected';
    req.reviewedAt = now;

    const post = store.posts.find((p) => p.id === req.postId);
    if (action === 'approve' && post) {
      post.featuredExpiresAt = now + ARTIST_BOOST_DURATION_MS;
      post.updatedAt = now;
    }

    await saveArtistMeetStore(store);
    void createNotification({
      userId: req.artistUserId,
      actorId: auth.user.id,
      type: 'boost_update',
      entityId: req.postId,
      messageText:
        action === 'approve'
          ? `approved your 24h Featured Boost for "${post?.title || 'Artist Work'}"!`
          : `declined your Boost request for "${post?.title || 'Artist Work'}".`,
    });
    return jsonResponse({ ok: true, status: req.status });
  }

  const ownerAmVerifyMatch = path.match(/^\/api\/owner\/artist-meet\/verify-requests\/([^/]+)\/review$/);
  if (ownerAmVerifyMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);
    const reqId = decodeURIComponent(ownerAmVerifyMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action === 'approve' ? 'approve' : json.action === 'reject' ? 'reject' : null;
    if (!action) return errorResponse('Action must be approve or reject.', 400);

    const store = await getArtistMeetStore();
    const req = store.verificationRequests.find((r) => r.id === reqId);
    if (!req) return errorResponse('Verification request not found.', 404);

    const now = Date.now();
    req.status = action === 'approve' ? 'approved' : 'rejected';
    req.reviewedAt = now;

    const st = store.userStates[req.artistUserId];
    if (st) {
      st.isVerified = action === 'approve';
      st.updatedAt = now;
    }

    await saveArtistMeetStore(store);
    void createNotification({
      userId: req.artistUserId,
      actorId: auth.user.id,
      type: 'admin_announcement',
      entityId: req.artistUserId,
      messageText:
        action === 'approve'
          ? 'Congratulations! You are now a Verified Artist on Kenpoly.'
          : 'Your Verified Artist application was not approved.',
    });
    return jsonResponse({ ok: true, status: req.status });
  }

  const ownerAmToggleMatch = path.match(/^\/api\/owner\/artist-meet\/artists\/([^/]+)\/toggle$/);
  if (ownerAmToggleMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);
    const targetUserId = decodeURIComponent(ownerAmToggleMatch[1]);
    const { json } = await parseRequestBody(init);
    const disabled = json.disabled === true;

    const store = await getArtistMeetStore();
    const st = store.userStates[targetUserId];
    if (!st) return errorResponse('Artist account not found.', 404);

    st.isDisabled = disabled;
    st.updatedAt = Date.now();
    await saveArtistMeetStore(store);

    void createNotification({
      userId: targetUserId,
      actorId: auth.user.id,
      type: 'admin_announcement',
      entityId: null,
      messageText: disabled
        ? 'Your Artist Meet posting access was turned off by the Owner.'
        : 'Your Artist Meet posting access has been restored by the Owner.',
    });
    return jsonResponse({ ok: true, isDisabled: disabled });
  }

  // =========================================================================
  // ARTIST MEET - SINGERS ONLY ENDPOINTS
  // =========================================================================
  if (path === '/api/artist-meet/singers' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const genreFilter = (url.searchParams.get('genre') || '').trim();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const singerIdFilter = (url.searchParams.get('singerId') || '').trim();
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [store, blockedSet] = await Promise.all([
      getArtistMeetStore(),
      getBlockedUserIdsFor(user.id),
    ]);
    const myCollabRows = await listCollabRequestsForUser(user.id, store);

    const latestSentCollabByUserId = new Map<string, 'pending' | 'accepted' | 'declined'>();
    let pendingIncomingCollabCount = 0;
    for (const r of myCollabRows) {
      if (r.toUser === user.id && r.status === 'pending') {
        pendingIncomingCollabCount += 1;
      }
      if (r.fromUser === user.id && !latestSentCollabByUserId.has(r.toUser)) {
        latestSentCollabByUserId.set(r.toUser, r.status);
      }
    }

    const approvedRaw = Object.values(store.singers || {}).filter((s) => {
      if (s.approvalStatus !== 'approved') return false;
      if (s.isDisabled) return false;
      if (blockedSet.has(s.userId)) return false;
      if (!Array.isArray(s.genres) || !s.genres.some((g) => isValidSingerGenre(g))) return false;
      if (singerIdFilter && s.userId !== singerIdFilter) return false;
      if (genreFilter && genreFilter !== 'All Singers') {
        const matchesGenre = s.genres.some((g) => g.toLowerCase() === genreFilter.toLowerCase());
        if (!matchesGenre) return false;
      }
      return true;
    });

    const idsToFetch = new Set<string>(approvedRaw.map((s) => s.userId));
    if (offset === 0 && store.singers[user.id]) {
      idsToFetch.add(user.id);
    }
    const profilesMap = await fetchProfilesMap(Array.from(idsToFetch));

    let hydrated = approvedRaw
      .map((s) => {
        const prof = profilesMap.get(s.userId);
        if (!prof) return null;
        return formatStoredSingerProfile(
          s,
          formatUserSummary(prof),
          store.singerFollowers[s.userId] || [],
          user.id,
          latestSentCollabByUserId.get(s.userId) ?? null,
        );
      })
      .filter((s): s is SingerProfile => s !== null);

    if (q) {
      hydrated = hydrated.filter((s) => {
        const hay = [
          s.stageName,
          s.user.fullName,
          s.user.nickname,
          ...s.genres,
          s.vocalType,
          s.location,
          s.bio,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    hydrated.sort((a, b) => {
      if (a.followersCount !== b.followersCount) return b.followersCount - a.followersCount;
      return b.updatedAt - a.updatedAt;
    });

    const total = hydrated.length;
    const paged = hydrated.slice(offset, offset + limit);
    const hasMore = offset + paged.length < total;

    let mySingerProfile: SingerProfile | null = null;
    if (offset === 0 && store.singers[user.id]) {
      const myProf = profilesMap.get(user.id);
      if (myProf) {
        mySingerProfile = formatStoredSingerProfile(
          store.singers[user.id],
          formatUserSummary(myProf),
          store.singerFollowers[user.id] || [],
          user.id,
          null,
        );
      }
    }

    return jsonResponse({
      singers: paged,
      mySingerProfile,
      hasMore,
      total,
      pendingIncomingCollabCount,
    });
  }

  if (path === '/api/artist-meet/singers/apply' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const stageName = typeof json.stageName === 'string' ? json.stageName.trim().slice(0, 80) : '';
    const vocalType = typeof json.vocalType === 'string' ? json.vocalType.trim() : '';
    const location = typeof json.location === 'string' ? json.location.trim().slice(0, 120) : '';
    const bio = typeof json.bio === 'string' ? json.bio.trim().slice(0, 500) : '';
    const sampleSongTitleRaw =
      typeof json.sampleSongTitle === 'string' ? json.sampleSongTitle.trim().slice(0, 80) : '';
    const availableForCollab =
      json.availableForCollab === true ||
      json.availableForCollab === 'true' ||
      json.availableForCollab === 'yes';

    let rawGenres: string[] = [];
    if (Array.isArray(json.genres)) {
      rawGenres = json.genres.filter((g): g is string => typeof g === 'string');
    } else if (typeof json.genres === 'string' && json.genres.trim()) {
      try {
        const parsed = JSON.parse(json.genres);
        if (Array.isArray(parsed)) {
          rawGenres = parsed.filter((g): g is string => typeof g === 'string');
        } else {
          rawGenres = json.genres.split(',').map((g) => g.trim());
        }
      } catch {
        rawGenres = json.genres.split(',').map((g) => g.trim());
      }
    }

    const cleanGenres = Array.from(new Set(rawGenres.map((g) => g.trim()).filter(Boolean)));
    if (
      cleanGenres.length === 0 ||
      cleanGenres.some((g) => !isValidSingerGenre(g))
    ) {
      return errorResponse(
        'Artist Meet is now ONLY for singers. Painters, dancers, designers, and other non-singers cannot join here. Please choose valid singer genres.',
        400,
      );
    }

    if (!isValidSingerVocalType(vocalType)) {
      return errorResponse(
        'Please choose a valid vocal type (Soprano, Alto, Tenor, Bass, or Rapper).',
        400,
      );
    }
    if (stageName.length < 2) {
      return errorResponse('Stage name must be at least 2 characters.', 400);
    }
    if (location.length < 2) {
      return errorResponse('Please enter your location.', 400);
    }
    if (bio.length < 3) {
      return errorResponse('Please write a short bio about what you sing.', 400);
    }

    const audioFiles = getFormFiles(formData, 'sampleAudio', 'audio');
    if (audioFiles.length === 0) {
      return errorResponse(
        'Sample song or voice note is required. Please upload or record your voice to prove you sing.',
        400,
      );
    }
    const sampleFile = audioFiles[0];
    if (!isAudioFile(sampleFile)) {
      return errorResponse('Sample file must be an audio recording or song (MP3, M4A, WAV, OGG, or WebM).', 400);
    }
    if (sampleFile.size > 20 * 1024 * 1024) {
      return errorResponse('Sample song must be under 20MB.', 400);
    }

    let uploadedAudioUrl = '';
    try {
      uploadedAudioUrl = await uploadFileToSupabaseStorage('chat-media', sampleFile);
    } catch (err) {
      return errorResponse(
        err instanceof Error ? err.message : 'Sample song upload failed.',
        400,
      );
    }

    const store = await getArtistMeetStore();
    const prev = store.singers[user.id];
    const now = Date.now();
    const sampleTitle = sampleSongTitleRaw || `${stageName} - Voice Sample`;
    const sampleSongEntry: StoredSingerSong = {
      id: generateUuid(),
      title: sampleTitle,
      audioUrl: uploadedAudioUrl,
      durationSeconds: 30,
      isSample: true,
      createdAt: now,
    };

    const existingExtraSongs = Array.isArray(prev?.songs)
      ? prev.songs.filter((s) => !s.isSample)
      : [];

    store.singers[user.id] = {
      userId: user.id,
      stageName,
      genres: cleanGenres,
      vocalType,
      location,
      bio,
      sampleSongUrl: uploadedAudioUrl,
      sampleSongTitle: sampleTitle,
      availableForCollab,
      approvalStatus: 'pending',
      rejectionReason: null,
      isDisabled: false,
      songs: [sampleSongEntry, ...existingExtraSongs],
      videos: Array.isArray(prev?.videos) ? prev.videos : [],
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };

    await saveArtistMeetStore(store);

    const { data: ownerRows } = await supabase
      .from('profiles')
      .select('id')
      .eq('is_owner', true)
      .limit(5);
    if (Array.isArray(ownerRows)) {
      for (const o of ownerRows as Array<{ id: string }>) {
        void createNotification({
          userId: o.id,
          actorId: user.id,
          type: 'artist_booking',
          entityId: user.id,
          messageText: `${stageName} applied to join Artist Meet (Singers Only) — ${cleanGenres.join(', ')}`,
        });
      }
    }

    const hydrated = formatStoredSingerProfile(
      store.singers[user.id],
      {
        id: user.id,
        fullName: user.fullName,
        nickname: user.nickname,
        department: user.department,
        level: user.level,
        profilePhoto: user.profilePhoto,
        isOwner: user.isOwner,
      },
      store.singerFollowers[user.id] || [],
      user.id,
    );

    return jsonResponse(
      {
        ok: true,
        singer: hydrated,
        message: 'Application submitted! Admin will review your sample voice before it appears publicly.',
      },
      201,
    );
  }

  if (path === '/api/artist-meet/singers/me' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const store = await getArtistMeetStore();
    const existing = store.singers[auth.user.id];
    if (!existing) return errorResponse('Singer profile not found.', 404);

    const { json } = await parseRequestBody(init);
    if (typeof json.stageName === 'string' && json.stageName.trim().length >= 2) {
      existing.stageName = json.stageName.trim().slice(0, 80);
    }
    if (typeof json.availableForCollab === 'boolean') {
      existing.availableForCollab = json.availableForCollab;
    }
    if (typeof json.bio === 'string' && json.bio.trim().length >= 3) {
      existing.bio = json.bio.trim().slice(0, 500);
    }
    if (typeof json.location === 'string' && json.location.trim().length >= 2) {
      existing.location = json.location.trim().slice(0, 120);
    }
    if (typeof json.vocalType === 'string' && isValidSingerVocalType(json.vocalType)) {
      existing.vocalType = json.vocalType.trim();
    }
    if (Array.isArray(json.genres)) {
      const nextGenres = Array.from(
        new Set(json.genres.filter((g): g is string => isValidSingerGenre(g)).map((g) => g.trim())),
      );
      if (nextGenres.length > 0) {
        existing.genres = nextGenres;
      }
    }
    existing.updatedAt = Date.now();
    await saveArtistMeetStore(store);

    return jsonResponse({
      ok: true,
      singer: formatStoredSingerProfile(
        existing,
        {
          id: auth.user.id,
          fullName: auth.user.fullName,
          nickname: auth.user.nickname,
          department: auth.user.department,
          level: auth.user.level,
          profilePhoto: auth.user.profilePhoto,
          isOwner: auth.user.isOwner,
        },
        store.singerFollowers[auth.user.id] || [],
        auth.user.id,
      ),
    });
  }

  if (path === '/api/artist-meet/singers/me/sample' && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const store = await getArtistMeetStore();
    const existing = store.singers[auth.user.id];
    if (!existing) return errorResponse('Singer profile not found.', 404);

    const urlsToRemove: Array<string | null> = [existing.sampleSongUrl || null];
    const currentSongs = Array.isArray(existing.songs) ? existing.songs : [];
    for (const s of currentSongs) {
      if (s.isSample && s.audioUrl) {
        urlsToRemove.push(s.audioUrl);
      }
    }

    existing.sampleSongUrl = '';
    existing.sampleSongTitle = '';
    existing.songs = currentSongs.filter((s) => !s.isSample);
    existing.updatedAt = Date.now();
    await saveArtistMeetStore(store);
    void removeSupabaseStorageUrls(urlsToRemove);

    return jsonResponse({
      ok: true,
      singer: formatStoredSingerProfile(
        existing,
        {
          id: auth.user.id,
          fullName: auth.user.fullName,
          nickname: auth.user.nickname,
          department: auth.user.department,
          level: auth.user.level,
          profilePhoto: auth.user.profilePhoto,
          isOwner: auth.user.isOwner,
        },
        store.singerFollowers[auth.user.id] || [],
        auth.user.id,
      ),
    });
  }

  if (path === '/api/artist-meet/singers/me/sample' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const store = await getArtistMeetStore();
    const existing = store.singers[auth.user.id];
    if (!existing) return errorResponse('Singer profile not found.', 404);

    const { json, formData } = await parseRequestBody(init);
    const audioFiles = getFormFiles(formData, 'sampleAudio', 'audio', 'media');
    if (audioFiles.length === 0) {
      return errorResponse('Please upload or record a voice sample.', 400);
    }
    const sampleFile = audioFiles[0];
    if (!isAudioFile(sampleFile)) {
      return errorResponse('Voice sample must be an audio recording or song (MP3, M4A, WAV, OGG, or WebM).', 400);
    }
    if (sampleFile.size > 20 * 1024 * 1024) {
      return errorResponse('Voice sample must be under 20MB.', 400);
    }

    let uploadedAudioUrl = '';
    try {
      uploadedAudioUrl = await uploadFileToSupabaseStorage('chat-media', sampleFile);
    } catch (err) {
      return errorResponse(
        err instanceof Error ? err.message : 'Voice sample upload failed.',
        400,
      );
    }

    const oldUrls = [
      existing.sampleSongUrl || null,
      ...(Array.isArray(existing.songs)
        ? existing.songs.filter((s) => s.isSample).map((s) => s.audioUrl)
        : []),
    ];

    const now = Date.now();
    const rawTitle =
      typeof json.sampleSongTitle === 'string' && json.sampleSongTitle.trim()
        ? json.sampleSongTitle.trim().slice(0, 80)
        : 'My Voice Note Sample';
    const newSampleSong: StoredSingerSong = {
      id: generateUuid(),
      title: rawTitle,
      audioUrl: uploadedAudioUrl,
      durationSeconds: 30,
      isSample: true,
      createdAt: now,
    };

    const extraSongs = Array.isArray(existing.songs)
      ? existing.songs.filter((s) => !s.isSample)
      : [];
    existing.sampleSongUrl = uploadedAudioUrl;
    existing.sampleSongTitle = rawTitle;
    existing.songs = [newSampleSong, ...extraSongs];
    existing.updatedAt = now;
    await saveArtistMeetStore(store);
    void removeSupabaseStorageUrls(oldUrls);

    return jsonResponse(
      {
        ok: true,
        singer: formatStoredSingerProfile(
          existing,
          {
            id: auth.user.id,
            fullName: auth.user.fullName,
            nickname: auth.user.nickname,
            department: auth.user.department,
            level: auth.user.level,
            profilePhoto: auth.user.profilePhoto,
            isOwner: auth.user.isOwner,
          },
          store.singerFollowers[auth.user.id] || [],
          auth.user.id,
        ),
      },
      201,
    );
  }

  if (path === '/api/artist-meet/singers/me/songs' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const store = await getArtistMeetStore();
    const existing = store.singers[auth.user.id];
    if (!existing || existing.approvalStatus !== 'approved' || existing.isDisabled) {
      return errorResponse('Only approved singers can upload songs or singing videos.', 403);
    }

    const { json, formData } = await parseRequestBody(init);
    const mediaKind = json.mediaKind === 'video' ? 'video' : 'song';
    const title = typeof json.title === 'string' ? json.title.trim().slice(0, 80) : '';
    if (title.length < 2) {
      return errorResponse('Please enter a song or video title (at least 2 characters).', 400);
    }

    if (mediaKind === 'video') {
      const videoFiles = getFormFiles(formData, 'media', 'video');
      if (videoFiles.length === 0 || !isVideoMime(videoFiles[0].type)) {
        return errorResponse('Please select a valid singing video (MP4, WebM, MOV).', 400);
      }
      const dur = validateVideoDurationInput(json.durationSeconds);
      if (dur.ok === false) return errorResponse(dur.error, 400);
      const videoUrl = await uploadFileToSupabaseStorage('posts', videoFiles[0]);
      const newVideo: StoredSingerVideo = {
        id: generateUuid(),
        title,
        videoUrl,
        durationSeconds: Number(json.durationSeconds) > 0 ? Math.round(Number(json.durationSeconds)) : 30,
        createdAt: Date.now(),
      };
      existing.videos = [newVideo, ...(Array.isArray(existing.videos) ? existing.videos : [])].slice(0, 12);
      existing.updatedAt = Date.now();
      await saveArtistMeetStore(store);
      return jsonResponse({ ok: true, video: newVideo }, 201);
    }

    const audioFiles = getFormFiles(formData, 'media', 'audio');
    if (audioFiles.length === 0 || !isAudioFile(audioFiles[0])) {
      return errorResponse('Please upload a valid audio file (MP3, M4A, WAV, OGG, or WebM).', 400);
    }
    if (audioFiles[0].size > 20 * 1024 * 1024) {
      return errorResponse('Song file must be under 20MB.', 400);
    }
    const audioUrl = await uploadFileToSupabaseStorage('chat-media', audioFiles[0]);
    const newSong: StoredSingerSong = {
      id: generateUuid(),
      title,
      audioUrl,
      durationSeconds: Number(json.durationSeconds) > 0 ? Math.round(Number(json.durationSeconds)) : 30,
      isSample: false,
      createdAt: Date.now(),
    };
    existing.songs = [...(Array.isArray(existing.songs) ? existing.songs : []), newSong].slice(0, 20);
    existing.updatedAt = Date.now();
    await saveArtistMeetStore(store);
    return jsonResponse({ ok: true, song: newSong }, 201);
  }

  const singerDeleteMediaMatch = path.match(/^\/api\/artist-meet\/singers\/me\/songs\/([^/]+)$/);
  if (singerDeleteMediaMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const itemId = decodeURIComponent(singerDeleteMediaMatch[1]);
    const store = await getArtistMeetStore();
    const existing = store.singers[auth.user.id];
    if (!existing) return errorResponse('Singer profile not found.', 404);

    const songs = Array.isArray(existing.songs) ? [...existing.songs] : [];
    const videos = Array.isArray(existing.videos) ? [...existing.videos] : [];

    const songIdx = songs.findIndex((s) => s.id === itemId);
    if (songIdx >= 0) {
      const target = songs[songIdx];
      songs.splice(songIdx, 1);
      existing.songs = songs;
      if (target.isSample || target.audioUrl === existing.sampleSongUrl) {
        existing.sampleSongUrl = '';
        existing.sampleSongTitle = '';
      }
      existing.updatedAt = Date.now();
      await saveArtistMeetStore(store);
      void removeSupabaseStorageUrls([target.audioUrl]);
      return jsonResponse({
        ok: true,
        singer: formatStoredSingerProfile(
          existing,
          {
            id: auth.user.id,
            fullName: auth.user.fullName,
            nickname: auth.user.nickname,
            department: auth.user.department,
            level: auth.user.level,
            profilePhoto: auth.user.profilePhoto,
            isOwner: auth.user.isOwner,
          },
          store.singerFollowers[auth.user.id] || [],
          auth.user.id,
        ),
      });
    }

    const vidIdx = videos.findIndex((v) => v.id === itemId);
    if (vidIdx >= 0) {
      const target = videos[vidIdx];
      videos.splice(vidIdx, 1);
      existing.videos = videos;
      existing.updatedAt = Date.now();
      await saveArtistMeetStore(store);
      void removeSupabaseStorageUrls([target.videoUrl]);
      return jsonResponse({ ok: true });
    }

    return errorResponse('Song or video not found.', 404);
  }

  const singerFollowMatch = path.match(/^\/api\/artist-meet\/singers\/([^/]+)\/follow$/);
  if (singerFollowMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const singerId = decodeURIComponent(singerFollowMatch[1]);
    if (singerId === auth.user.id) {
      return errorResponse('You cannot follow yourself.', 400);
    }

    const store = await getArtistMeetStore();
    const target = store.singers[singerId];
    if (!target || target.approvalStatus !== 'approved' || target.isDisabled) {
      return errorResponse('Singer not found.', 404);
    }
    if (await isBlockedEitherWay(auth.user.id, singerId)) {
      return errorResponse('Action unavailable.', 403);
    }

    const currentFollowers = Array.isArray(store.singerFollowers[singerId])
      ? [...store.singerFollowers[singerId]]
      : [];
    const idx = currentFollowers.indexOf(auth.user.id);
    let isFollowing = false;
    if (idx >= 0) {
      currentFollowers.splice(idx, 1);
      isFollowing = false;
    } else {
      currentFollowers.push(auth.user.id);
      isFollowing = true;
    }
    store.singerFollowers[singerId] = currentFollowers;
    await saveArtistMeetStore(store);

    if (isFollowing) {
      await createNotification({
        userId: singerId,
        actorId: auth.user.id,
        type: 'artist_follow',
        entityId: singerId,
        messageText: 'followed you',
      });
    }

    return jsonResponse({ isFollowing, followersCount: currentFollowers.length });
  }

  if (path === '/api/artist-meet/collab-requests' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const [store, rows] = await Promise.all([
      getArtistMeetStore(),
      listCollabRequestsForUser(auth.user.id),
    ]);

    const userIds = new Set<string>();
    for (const r of rows) {
      userIds.add(r.fromUser);
      userIds.add(r.toUser);
    }
    const [profilesMap, badgeMap] = await Promise.all([
      fetchProfilesMap(Array.from(userIds)),
      getArtistBadgesMap(),
    ]);

    const hydrate = (r: StoredCollabRequest): CollabRequest | null => {
      const fromProf = profilesMap.get(r.fromUser);
      const toProf = profilesMap.get(r.toUser);
      if (!fromProf || !toProf) return null;
      return {
        ...r,
        fromUserSummary: applyArtistBadgeToUserSummary(formatUserSummary(fromProf), badgeMap),
        toUserSummary: applyArtistBadgeToUserSummary(formatUserSummary(toProf), badgeMap),
        fromStageName: store.singers[r.fromUser]?.stageName ?? null,
        toStageName: store.singers[r.toUser]?.stageName ?? null,
      };
    };

    const hydrated = rows.map(hydrate).filter((r): r is CollabRequest => r !== null);
    const incoming = hydrated.filter((r) => r.toUser === auth.user.id);
    const outgoing = hydrated.filter((r) => r.fromUser === auth.user.id);
    const pendingIncomingCount = incoming.filter((r) => r.status === 'pending').length;

    return jsonResponse({
      incoming,
      outgoing,
      pendingIncomingCount,
    });
  }

  const collabRespondMatch = path.match(/^\/api\/artist-meet\/collab-requests\/([^/]+)\/respond$/);
  if (collabRespondMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const reqId = decodeURIComponent(collabRespondMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = json.action === 'accept' ? 'accept' : json.action === 'decline' ? 'decline' : null;
    if (!action) return errorResponse('Action must be accept or decline.', 400);

    const store = await getArtistMeetStore();
    const { row, fromTable } = await getCollabRequestById(reqId, store);
    if (!row) return errorResponse('Collab request not found.', 404);
    if (row.toUser !== auth.user.id) {
      return errorResponse('Only the receiver can accept or decline this collab request.', 403);
    }
    if (row.status !== 'pending') {
      return errorResponse('This collab request has already been handled.', 400);
    }

    const nextStatus: 'accepted' | 'declined' = action === 'accept' ? 'accepted' : 'declined';
    const now = Date.now();
    await updateCollabRequestStatus(row.id, nextStatus, now, fromTable, store);

    if (nextStatus === 'accepted') {
      const participants = [row.fromUser, row.toUser].sort() as [string, string];
      const chatRoomId = `${participants[0]}__${participants[1]}`;
      const rooms = await getMetaStoreJson<
        Record<string, { chatId: string; participants: [string, string]; createdAt: number }>
      >('__meta_dm_rooms', {});
      if (!rooms[chatRoomId]) {
        rooms[chatRoomId] = {
          chatId: chatRoomId,
          participants,
          createdAt: now,
        };
        await setMetaStoreJson('__meta_dm_rooms', 'DM Chat Rooms', rooms);
      }

      await supabase.from('messages').insert({
        id: generateUuid(),
        sender_id: auth.user.id,
        receiver_id: row.fromUser,
        type: 'text',
        content: `Accepted your collab request! You are now collaborators.${row.songIdea ? ` (${row.songIdea})` : ''}`,
        media_url: null,
        media_urls: [],
        duration_seconds: null,
        market_item_id: null,
        is_read: false,
        deleted_for_sender: false,
        deleted_for_receiver: false,
        created_at: now,
      });

      await createNotification({
        userId: row.fromUser,
        actorId: auth.user.id,
        type: 'collab_request',
        entityId: 'collab-requests',
        messageText: 'accepted your collab request! You are now collaborators.',
      });
    } else {
      await createNotification({
        userId: row.fromUser,
        actorId: auth.user.id,
        type: 'collab_request',
        entityId: 'collab-requests',
        messageText: 'Your collab request was declined.',
      });
    }

    return jsonResponse({
      ok: true,
      id: row.id,
      status: nextStatus,
    });
  }

  const singerCollabMatch = path.match(/^\/api\/artist-meet\/singers\/([^/]+)\/collab$/);
  if (singerCollabMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const singerId = decodeURIComponent(singerCollabMatch[1]);
    if (singerId === auth.user.id) {
      return errorResponse('You cannot request a collab with yourself.', 400);
    }

    const store = await getArtistMeetStore();
    const target = store.singers[singerId];
    if (!target || target.approvalStatus !== 'approved' || target.isDisabled) {
      return errorResponse('Singer not found.', 404);
    }
    if (!target.availableForCollab) {
      return errorResponse('This singer is currently not available for collabs.', 400);
    }
    if (await isBlockedEitherWay(auth.user.id, singerId)) {
      return errorResponse('Collab unavailable because a block is active.', 403);
    }

    const existingRows = await listCollabRequestsForUser(auth.user.id, store);
    const existingPending = existingRows.find(
      (r) => r.fromUser === auth.user.id && r.toUser === singerId && r.status === 'pending',
    );
    if (existingPending) {
      return errorResponse('Collab request already sent and waiting for response.', 409);
    }

    const { json } = await parseRequestBody(init);
    const songIdea = typeof json.songIdea === 'string' ? json.songIdea.trim().slice(0, 140) : '';
    const message = typeof json.message === 'string' ? json.message.trim().slice(0, 500) : '';
    if (songIdea.length < 2 && message.length < 3) {
      return errorResponse('Please write a short collab idea or message.', 400);
    }

    const now = Date.now();
    const reqId = generateUuid();
    await saveNewCollabRequest(
      {
        id: reqId,
        fromUser: auth.user.id,
        toUser: singerId,
        status: 'pending',
        songIdea,
        message,
        createdAt: now,
        updatedAt: now,
      },
      store,
    );

    const dmLines = [
      `${auth.user.fullName} sent you a Collab Request`,
      ...(songIdea ? [`Track / Idea: ${songIdea}`] : []),
      ...(message ? [`Details: ${message}`] : []),
    ];
    const { error: msgErr } = await supabase.from('messages').insert({
      id: generateUuid(),
      sender_id: auth.user.id,
      receiver_id: singerId,
      type: 'text',
      content: dmLines.join('\n'),
      media_url: null,
      media_urls: [],
      duration_seconds: null,
      market_item_id: null,
      is_read: false,
      deleted_for_sender: false,
      deleted_for_receiver: false,
      created_at: now,
    });
    if (msgErr) {
      return errorResponse(msgErr.message || 'Could not send collab request.', 500);
    }

    await createNotification({
      userId: singerId,
      actorId: auth.user.id,
      type: 'collab_request',
      entityId: 'collab-requests',
      messageText: 'wants to collab with you',
    });

    return jsonResponse(
      { ok: true, requestId: reqId, status: 'pending', message: 'Collab request sent!' },
      201,
    );
  }

  const ownerSingerReviewMatch = path.match(/^\/api\/owner\/artist-meet\/singers\/([^/]+)\/review$/);
  if (ownerSingerReviewMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) return errorResponse('Owner access required.', 403);

    const singerId = decodeURIComponent(ownerSingerReviewMatch[1]);
    const { json } = await parseRequestBody(init);
    const action =
      json.action === 'approve' ||
      json.action === 'reject' ||
      json.action === 'disable' ||
      json.action === 'enable'
        ? json.action
        : null;
    if (!action) {
      return errorResponse('Action must be approve, reject, disable, or enable.', 400);
    }

    const store = await getArtistMeetStore();
    const singer = store.singers[singerId];
    if (!singer) return errorResponse('Singer application not found.', 404);

    const now = Date.now();
    if (action === 'approve') {
      singer.approvalStatus = 'approved';
      singer.rejectionReason = null;
      singer.isDisabled = false;
    } else if (action === 'reject') {
      singer.approvalStatus = 'rejected';
      singer.rejectionReason =
        typeof json.reason === 'string' && json.reason.trim()
          ? json.reason.trim().slice(0, 240)
          : 'Please upload a clearer singing voice sample.';
    } else if (action === 'disable') {
      singer.isDisabled = true;
    } else if (action === 'enable') {
      singer.isDisabled = false;
    }
    singer.updatedAt = now;
    await saveArtistMeetStore(store);

    const msgMap: Record<typeof action, string> = {
      approve: `Congratulations! Your Singer profile "${singer.stageName}" is now live on Artist Meet!`,
      reject: `Your Singer application was not approved: ${singer.rejectionReason || 'Please try again with a clear voice sample.'}`,
      disable: 'Your Singer profile on Artist Meet was temporarily hidden by Admin.',
      enable: 'Your Singer profile on Artist Meet has been restored by Admin.',
    };

    void createNotification({
      userId: singerId,
      actorId: auth.user.id,
      type: 'admin_announcement',
      entityId: singerId,
      messageText: msgMap[action],
    });

    return jsonResponse({
      ok: true,
      approvalStatus: singer.approvalStatus,
      isDisabled: singer.isDisabled,
    });
  }

  return null;
}
