import {
  KENPOLY_DEPARTMENTS,
  KENPOLY_LEVELS,
  isValidDepartment,
  isValidLevel,
} from '../../constants/kenpoly';
import type {
  AnonymousReactionEmoji,
  AppSuggestion,
  HomeAnnouncement,
  NotificationType,
  User,
  UserSummary,
} from '../../types';
import {
  generateUuid,
  isAudioMime,
  isImageMime,
  isVideoMime,
  sha256Hex,
  supabase,
} from '../supabase';

export const OWNER_BIO =
  'Founder, owner and developer of Real Kenpoly Society.';

export const MAX_POST_PHOTOS = 5;
export const MAX_EXTRA_CHANNEL_ADMINS = 6;
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export const ALLOWED_ANONYMOUS_EMOJIS: readonly AnonymousReactionEmoji[] = [
  '❤️',
  '😂',
  '😮',
  '😢',
  '🔥',
  '👀',
];

export interface RawProfileRow {
  id: string;
  full_name?: string | null;
  nickname: string;
  pin?: string;
  department: string;
  level: string;
  bio?: string | null;
  profile_picture_url?: string | null;
  is_owner?: boolean | null;
  department_unlocked?: boolean | null;
  theme?: string | null;
  last_seen_at?: number | null;
  created_at?: string | number | null;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

export function parseCreatedAtMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return num;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Date.now();
}

export function parseMediaUrls(mediaUrl: string | null | undefined, mediaUrlsRaw?: unknown): string[] {
  if (Array.isArray(mediaUrlsRaw)) {
    const clean = mediaUrlsRaw.filter((u): u is string => typeof u === 'string' && u.length > 0);
    if (clean.length > 0) return clean;
  } else if (typeof mediaUrlsRaw === 'string' && mediaUrlsRaw.trim()) {
    try {
      const parsed = JSON.parse(mediaUrlsRaw);
      if (Array.isArray(parsed)) {
        const clean = parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
        if (clean.length > 0) return clean;
      }
    } catch {
      // Fallback
    }
  }
  return mediaUrl ? [mediaUrl] : [];
}

export function formatPublicUser(p: RawProfileRow): User {
  const isOwner = Boolean(p.is_owner);
  const nickname = String(p.nickname || '').trim();
  const fullName =
    typeof p.full_name === 'string' && p.full_name.trim().length >= 2
      ? p.full_name.trim()
      : nickname;
  return {
    id: String(p.id),
    fullName,
    nickname,
    department: isValidDepartment(p.department) ? p.department : KENPOLY_DEPARTMENTS[0],
    level: isValidLevel(p.level) ? p.level : KENPOLY_LEVELS[0],
    bio: isOwner ? OWNER_BIO : typeof p.bio === 'string' ? p.bio : '',
    isOwner,
    departmentUnlocked: Boolean(p.department_unlocked),
    theme: p.theme === 'dark' ? 'dark' : 'light',
    profilePhoto: p.profile_picture_url ? String(p.profile_picture_url) : null,
    createdAt: parseCreatedAtMs(p.created_at),
  };
}

export function formatUserSummary(p: RawProfileRow): UserSummary {
  const nickname = String(p.nickname || '').trim();
  const fullName =
    typeof p.full_name === 'string' && p.full_name.trim().length >= 2
      ? p.full_name.trim()
      : nickname;
  const lastSeenAt =
    p.last_seen_at !== undefined && p.last_seen_at !== null ? Number(p.last_seen_at) : null;
  const isOnline =
    typeof lastSeenAt === 'number' &&
    lastSeenAt > 0 &&
    Date.now() - lastSeenAt <= ONLINE_WINDOW_MS;
  return {
    id: String(p.id),
    fullName,
    nickname,
    department: isValidDepartment(p.department) ? p.department : KENPOLY_DEPARTMENTS[0],
    level: isValidLevel(p.level) ? p.level : KENPOLY_LEVELS[0],
    profilePhoto: p.profile_picture_url ? String(p.profile_picture_url) : null,
    isOwner: Boolean(p.is_owner),
    lastSeenAt,
    isOnline,
  };
}

export function makeGroupKey(department: string, level: string): string {
  return `${department}::${level}`;
}

export function makeGroupName(department: string, level: string): string {
  return `${department} - ${level}`;
}

export function makeDefaultGroupDescription(department: string, level: string): string {
  return `Official student group for ${department} (${level}) students at Ken Saro-Wiwa Polytechnic, Bori.`;
}

export function getWatDateKey(timestamp = Date.now()): string {
  const watDate = new Date(timestamp + 60 * 60 * 1000);
  return watDate.toISOString().slice(0, 10);
}

export function getWatStartOfTodayMs(timestamp = Date.now()): number {
  const dateKey = getWatDateKey(timestamp);
  const utcMidnight = Date.parse(`${dateKey}T00:00:00.000Z`);
  return utcMidnight - 60 * 60 * 1000;
}

export function formatNaira(amount: number): string {
  return `₦${Number(amount).toLocaleString('en-NG')}`;
}

export function formatBoostEndsLabel(expiresAt: number | null, now = Date.now()): string | null {
  if (!expiresAt || expiresAt <= now) return null;
  const remainingMs = expiresAt - now;
  const days = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  if (days <= 1) {
    const hours = Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000)));
    if (hours < 24) {
      return `Boost ends in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    }
    return 'Boost ends in 1 day';
  }
  return `Boost ends in ${days} days`;
}

export const PROFILE_COVERS_KEY = '__meta_profile_covers_v1';

export const BORI_MAP_BOUNDS = {
  south: 4.645,
  west: 7.328,
  north: 4.7,
  east: 7.402,
};

export function isInsideBoriMap(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= BORI_MAP_BOUNDS.south &&
    lat <= BORI_MAP_BOUNDS.north &&
    lng >= BORI_MAP_BOUNDS.west &&
    lng <= BORI_MAP_BOUNDS.east
  );
}

export async function parseRequestBody(init?: RequestInit): Promise<{
  json: Record<string, unknown>;
  formData: FormData | null;
  isMultipart: boolean;
}> {
  const body = init?.body;
  if (!body) {
    return { json: {}, formData: null, isMultipart: false };
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const obj: Record<string, unknown> = {};
    body.forEach((value, key) => {
      if (typeof value === 'string') {
        obj[key] = value;
      }
    });
    return { json: obj, formData: body, isMultipart: true };
  }
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return {
        json: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
        formData: null,
        isMultipart: false,
      };
    } catch {
      return { json: {}, formData: null, isMultipart: false };
    }
  }
  return { json: {}, formData: null, isMultipart: false };
}

export function getFormFiles(formData: FormData | null, ...fieldNames: string[]): File[] {
  if (!formData) return [];
  const out: File[] = [];
  for (const field of fieldNames) {
    const entries = formData.getAll(field);
    for (const entry of entries) {
      if (entry instanceof File && entry.size > 0) {
        out.push(entry);
      } else if (
        typeof entry === 'object' &&
        entry !== null &&
        'size' in entry &&
        'type' in entry &&
        typeof (entry as Blob).size === 'number' &&
        (entry as Blob).size > 0
      ) {
        out.push(entry as File);
      }
    }
  }
  return out;
}

export function validatePostMediaSelection(
  type: 'text' | 'photo' | 'video' | 'voice',
  files: File[],
): { ok: true; selectedFiles: File[] } | { ok: false; error: string } {
  if (type === 'text') {
    if (files.length > 0) {
      return { ok: false, error: 'Text posts cannot contain uploaded media.' };
    }
    return { ok: true, selectedFiles: [] };
  }

  const imageFiles = files.filter((f) => isImageMime(f.type));
  const videoFiles = files.filter((f) => isVideoMime(f.type));
  const audioFiles = files.filter((f) => isAudioMime(f.type));

  if (imageFiles.length > 0 && videoFiles.length > 0) {
    return {
      ok: false,
      error: 'You cannot post photo and video together. Choose up to 5 photos OR 1 video.',
    };
  }
  if (imageFiles.length > MAX_POST_PHOTOS) {
    return { ok: false, error: 'You can only post up to 5 photos.' };
  }
  if (videoFiles.length > 1) {
    return { ok: false, error: 'You can only post 1 video.' };
  }

  if (type === 'photo') {
    if (videoFiles.length > 0 || audioFiles.length > 0) {
      return {
        ok: false,
        error: 'You cannot post photo and video together. Choose up to 5 photos OR 1 video.',
      };
    }
    if (imageFiles.length === 0 || imageFiles.length !== files.length) {
      return { ok: false, error: 'Please select 1 to 5 valid photos.' };
    }
    return { ok: true, selectedFiles: imageFiles };
  }

  if (type === 'video') {
    if (imageFiles.length > 0 || audioFiles.length > 0) {
      return {
        ok: false,
        error: 'You cannot post photo and video together. Choose up to 5 photos OR 1 video.',
      };
    }
    if (videoFiles.length === 0 || videoFiles.length !== files.length) {
      return { ok: false, error: 'Please select 1 valid video (MP4, WebM, MOV).' };
    }
    return { ok: true, selectedFiles: [videoFiles[0]] };
  }

  if (audioFiles.length !== 1 || files.length !== 1) {
    return { ok: false, error: 'Please record a valid voice note.' };
  }
  return { ok: true, selectedFiles: [audioFiles[0]] };
}

export function validateVideoDurationInput(rawDuration: unknown): { ok: true } | { ok: false; error: string } {
  if (rawDuration === undefined || rawDuration === null || rawDuration === '') {
    return { ok: true };
  }
  const dur = Number(rawDuration);
  if (!Number.isFinite(dur) || dur <= 0) {
    return { ok: true };
  }
  if (dur > 30.05) {
    return { ok: false, error: 'Video too long. Max is 30 seconds' };
  }
  if (dur < 1) {
    return { ok: false, error: 'Video too short. Minimum is 1 second.' };
  }
  return { ok: true };
}

export function extractBearerFromHeaders(headers?: HeadersInit): string | null {
  if (!headers) return null;
  let authVal = '';
  if (headers instanceof Headers) {
    authVal = headers.get('Authorization') || headers.get('authorization') || '';
  } else if (Array.isArray(headers)) {
    const pair = headers.find(([k]) => k.toLowerCase() === 'authorization');
    authVal = pair?.[1] || '';
  } else {
    const rec = headers as Record<string, string>;
    authVal = rec.Authorization || rec.authorization || '';
  }
  if (authVal.toLowerCase().startsWith('bearer ')) {
    const token = authVal.slice(7).trim();
    return token || null;
  }
  return null;
}

const lastSeenTouchMap = new Map<string, number>();

interface AuthCacheEntry {
  user: User;
  profileRow: RawProfileRow;
  expiresAt: number;
  cachedAt: number;
}

const AUTH_CACHE_TTL_MS = 45_000;
const PROFILE_SUMMARY_CACHE_TTL_MS = 45_000;
const authSessionCache = new Map<string, AuthCacheEntry>();
const profileSummaryCache = new Map<string, { row: RawProfileRow; cachedAt: number }>();

export function invalidateAuthCacheByTokenHash(tokenHash: string): void {
  authSessionCache.delete(tokenHash);
}

export function invalidateAuthCacheByUserId(userId: string): void {
  profileSummaryCache.delete(userId);
  for (const [key, entry] of authSessionCache.entries()) {
    if (entry.user.id === userId) {
      authSessionCache.delete(key);
    }
  }
}

export function invalidateProfileSummaryCache(userId: string): void {
  profileSummaryCache.delete(userId);
}

const FOREVER_EXTENSION_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const sessionExtendTouchMap = new Map<string, number>();

export async function getAuthUserFromRequest(
  headers?: HeadersInit,
): Promise<{ user: User; profileRow: RawProfileRow; token: string } | null> {
  let token = extractBearerFromHeaders(headers);
  if (!token && typeof window !== 'undefined') {
    try {
      token = window.localStorage.getItem('kenpoly_session_token');
    } catch {
      token = null;
    }
  }
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const now = Date.now();

  const cached = authSessionCache.get(tokenHash);
  if (cached && now - cached.cachedAt < AUTH_CACHE_TTL_MS) {
    const lastTouch = lastSeenTouchMap.get(cached.user.id) || 0;
    if (now - lastTouch > 60_000) {
      lastSeenTouchMap.set(cached.user.id, now);
      void supabase.from('profiles').update({ last_seen_at: now }).eq('id', cached.user.id);
    }
    return {
      user: cached.user,
      profileRow: cached.profileRow,
      token,
    };
  }

  const { data: sess, error: sErr } = await supabase
    .from('app_sessions')
    .select('user_id, expires_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (sErr) {
    // Transient network / Supabase outage: fall back to cached session if we have one, never invalidate!
    if (cached) {
      return {
        user: cached.user,
        profileRow: cached.profileRow,
        token,
      };
    }
    throw new Error(sErr.message || 'Temporary connection error.');
  }

  if (!sess?.user_id) {
    authSessionCache.delete(tokenHash);
    return null;
  }

  // Auto-extend session expiration silently before it gets close so user stays logged in forever
  const lastExt = sessionExtendTouchMap.get(tokenHash) || 0;
  const currentExp = Number(sess.expires_at || 0);
  if (now - lastExt > 15 * 60 * 1000 || currentExp < now + FOREVER_EXTENSION_MS / 2) {
    sessionExtendTouchMap.set(tokenHash, now);
    void supabase
      .from('app_sessions')
      .update({ expires_at: now + FOREVER_EXTENSION_MS })
      .eq('token_hash', tokenHash);
  }

  const { data: profile, error: pErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', sess.user_id)
    .maybeSingle();

  if (pErr) {
    if (cached) {
      return {
        user: cached.user,
        profileRow: cached.profileRow,
        token,
      };
    }
    throw new Error(pErr.message || 'Temporary connection error.');
  }

  if (!profile) {
    authSessionCache.delete(tokenHash);
    return null;
  }

  const profileRow = profile as RawProfileRow;
  const user = formatPublicUser(profileRow);

  authSessionCache.set(tokenHash, {
    user,
    profileRow,
    expiresAt: now + FOREVER_EXTENSION_MS,
    cachedAt: now,
  });
  profileSummaryCache.set(String(profileRow.id), { row: profileRow, cachedAt: now });

  const lastTouch = lastSeenTouchMap.get(profileRow.id) || 0;
  if (now - lastTouch > 60_000) {
    lastSeenTouchMap.set(profileRow.id, now);
    void supabase.from('profiles').update({ last_seen_at: now }).eq('id', profileRow.id);
  }

  return {
    user,
    profileRow,
    token,
  };
}

export async function fetchProfilesMap(ids: string[]): Promise<Map<string, RawProfileRow>> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)));
  const map = new Map<string, RawProfileRow>();
  if (uniqueIds.length === 0) return map;

  const now = Date.now();
  const missingIds: string[] = [];
  for (const id of uniqueIds) {
    const cached = profileSummaryCache.get(id);
    if (cached && now - cached.cachedAt < PROFILE_SUMMARY_CACHE_TTL_MS) {
      map.set(id, cached.row);
    } else {
      missingIds.push(id);
    }
  }

  if (missingIds.length === 0) return map;

  const chunkSize = 150;
  for (let i = 0; i < missingIds.length; i += chunkSize) {
    const chunk = missingIds.slice(i, i + chunkSize);
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, last_seen_at')
      .in('id', chunk);
    if (Array.isArray(data)) {
      for (const row of data as RawProfileRow[]) {
        const key = String(row.id);
        map.set(key, row);
        profileSummaryCache.set(key, { row, cachedAt: now });
      }
    }
  }
  return map;
}

export async function getBlockedUserIdsFor(userId: string): Promise<Set<string>> {
  const blocked = new Set<string>();
  const { data } = await supabase
    .from('blocks')
    .select('blocker_id, blocked_id')
    .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`);
  if (Array.isArray(data)) {
    for (const r of data as Array<{ blocker_id: string; blocked_id: string }>) {
      if (r.blocker_id === userId) blocked.add(r.blocked_id);
      if (r.blocked_id === userId) blocked.add(r.blocker_id);
    }
  }
  return blocked;
}

export async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const { data } = await supabase
    .from('blocks')
    .select('blocker_id')
    .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`)
    .limit(1);
  return Array.isArray(data) && data.length > 0;
}

export async function createNotification(params: {
  userId: string;
  actorId: string | null;
  type: NotificationType;
  entityId: string | null;
  messageText: string;
}): Promise<void> {
  // Strictly do NOT create notifications for direct messages or group messages
  if (params.type === 'message' || params.type === 'group_message') return;
  if (params.actorId && params.actorId === params.userId) return;
  try {
    await supabase.from('notifications').insert({
      id: generateUuid(),
      user_id: params.userId,
      actor_id: params.actorId,
      type: params.type,
      entity_id: params.entityId,
      message_text: params.messageText,
      is_read: false,
      created_at: Date.now(),
    });
  } catch {
    // Non-blocking notification insert
  }
}

export async function notifyMentionedUsers(params: {
  text: string;
  actorId: string;
  postId: string;
  messageText: string;
  excludeUserIds?: string[];
}): Promise<void> {
  const matches = params.text.match(/@([a-zA-Z0-9_.-]{2,30})/g);
  if (!matches || matches.length === 0) return;

  const nickLowers = Array.from(new Set(matches.map((m) => m.slice(1).toLowerCase()))).slice(0, 10);
  const excluded = new Set([params.actorId, ...(params.excludeUserIds || [])]);

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, nickname')
    .limit(500);
  if (!Array.isArray(profiles)) return;

  const blocked = await getBlockedUserIdsFor(params.actorId);
  for (const p of profiles as Array<{ id: string; nickname: string }>) {
    if (!nickLowers.includes(p.nickname.trim().toLowerCase())) continue;
    if (excluded.has(p.id) || blocked.has(p.id)) continue;
    await createNotification({
      userId: p.id,
      actorId: params.actorId,
      type: 'mention',
      entityId: params.postId,
      messageText: params.messageText,
    });
  }
}

export async function notifyDepartmentMembersOnJoin(params: {
  department: string;
  level: string;
  joiningUserId: string;
}): Promise<void> {
  const { data: members } = await supabase
    .from('profiles')
    .select('id')
    .eq('department', params.department)
    .eq('level', params.level)
    .eq('department_unlocked', false)
    .neq('id', params.joiningUserId)
    .limit(200);

  if (!Array.isArray(members) || members.length === 0) return;
  const groupKey = makeGroupKey(params.department, params.level);
  const groupName = makeGroupName(params.department, params.level);

  await Promise.allSettled(
    (members as Array<{ id: string }>).map((m) =>
      createNotification({
        userId: m.id,
        actorId: params.joiningUserId,
        type: 'dept_join',
        entityId: groupKey,
        messageText: `joined ${groupName}`,
      }),
    ),
  );
}

export const POST_FLAGS_KEY = '__meta_post_flags';
export const SU_POST_FLAGS_KEY = '__meta_su_post_flags';
export const COMMENT_EXTRAS_KEY = '__meta_comment_extras';
export const MSG_META_KEY = '__meta_msg_meta';
export const ARTIST_MEET_STORE_KEY = '__meta_artist_meet';

export interface ArtistBadgeInfo {
  role: 'artist' | 'non_artist' | null;
  skill: string | null;
  verified: boolean;
}

let artistBadgeCache: { map: Map<string, ArtistBadgeInfo>; cachedAt: number } | null = null;

export function invalidateArtistMeetBadgeCache(): void {
  artistBadgeCache = null;
}

export async function getArtistBadgesMap(): Promise<Map<string, ArtistBadgeInfo>> {
  const now = Date.now();
  if (artistBadgeCache && now - artistBadgeCache.cachedAt < 30_000) {
    return artistBadgeCache.map;
  }
  const store = await getMetaStoreJson<{
    userStates?: Record<
      string,
      {
        role?: 'artist' | 'non_artist';
        primarySkill?: string | null;
        isVerified?: boolean;
      }
    >;
  }>(ARTIST_MEET_STORE_KEY, {});
  const map = new Map<string, ArtistBadgeInfo>();
  if (store && store.userStates && typeof store.userStates === 'object') {
    for (const [uid, st] of Object.entries(store.userStates)) {
      if (!st) continue;
      map.set(uid, {
        role: st.role === 'artist' ? 'artist' : st.role === 'non_artist' ? 'non_artist' : null,
        skill: st.role === 'artist' && typeof st.primarySkill === 'string' && st.primarySkill.trim()
          ? st.primarySkill.trim()
          : null,
        verified: Boolean(st.role === 'artist' && st.isVerified),
      });
    }
  }
  artistBadgeCache = { map, cachedAt: now };
  return map;
}

export async function getArtistBadgeForUser(userId: string): Promise<ArtistBadgeInfo> {
  const map = await getArtistBadgesMap();
  return map.get(userId) ?? { role: null, skill: null, verified: false };
}

export function applyArtistBadgeToUserSummary(
  summary: UserSummary,
  badgeMap: Map<string, ArtistBadgeInfo>,
): UserSummary {
  const badge = badgeMap.get(summary.id);
  if (!badge) return summary;
  return {
    ...summary,
    artistRole: badge.role,
    artistSkill: badge.skill,
    artistVerified: badge.verified,
  };
}

// Resilient JSON store inside school_updates_channel for optional tables when not yet created in Supabase SQL Editor
export async function getMetaStoreJson<T>(keyId: string, fallbackValue: T): Promise<T> {
  try {
    const { data } = await supabase
      .from('school_updates_channel')
      .select('description')
      .eq('id', keyId)
      .maybeSingle();
    if (data && typeof data.description === 'string' && data.description.trim()) {
      return JSON.parse(data.description) as T;
    }
  } catch {
    // Fallback
  }
  return fallbackValue;
}

export async function setMetaStoreJson(keyId: string, nameLabel: string, value: unknown): Promise<void> {
  const { error } = await supabase.from('school_updates_channel').upsert(
    {
      id: keyId,
      name: nameLabel,
      description: JSON.stringify(value),
      channel_photo: null,
      updated_at: Date.now(),
    },
    { onConflict: 'id' },
  );
  if (error) {
    throw new Error(error.message || 'Could not save metadata.');
  }
}

export const HOME_ANNOUNCEMENT_KEY = '__meta_home_announcement';
export const APP_SUGGESTIONS_KEY = '__meta_app_suggestions';

export async function getActiveHomeAnnouncement(): Promise<HomeAnnouncement | null> {
  try {
    const { data, error } = await supabase
      .from('home_announcements')
      .select('id, message, created_by, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!error && data && typeof data.message === 'string' && data.message.trim()) {
      return {
        id: String(data.id),
        message: String(data.message).trim(),
        createdBy: String(data.created_by || ''),
        createdAt: Number(data.created_at) || Date.now(),
        updatedAt: Number(data.updated_at) || Date.now(),
      };
    }
  } catch {
    // Fallback to meta store below
  }
  const meta = await getMetaStoreJson<HomeAnnouncement | null>(HOME_ANNOUNCEMENT_KEY, null);
  return meta && typeof meta.message === 'string' && meta.message.trim() ? meta : null;
}

export async function saveHomeAnnouncement(
  createdBy: string,
  message: string,
): Promise<HomeAnnouncement> {
  const now = Date.now();
  const next: HomeAnnouncement = {
    id: generateUuid(),
    message: message.trim(),
    createdBy,
    createdAt: now,
    updatedAt: now,
  };
  await setMetaStoreJson(HOME_ANNOUNCEMENT_KEY, 'Home Announcement Banner', next);
  try {
    await supabase.from('home_announcements').delete().neq('id', '__none__');
    await supabase.from('home_announcements').insert({
      id: next.id,
      message: next.message,
      created_by: next.createdBy,
      created_at: next.createdAt,
      updated_at: next.updatedAt,
    });
  } catch {
    // Meta store already holds announcement
  }
  return next;
}

export async function clearHomeAnnouncement(): Promise<void> {
  await setMetaStoreJson(HOME_ANNOUNCEMENT_KEY, 'Home Announcement Banner', null);
  try {
    await supabase.from('home_announcements').delete().neq('id', '__none__');
  } catch {
    // Meta store already cleared
  }
}

interface StoredSuggestionRecord {
  id: string;
  userId: string;
  category: 'bug' | 'feature';
  message: string;
  screenshotUrl: string | null;
  createdAt: number;
}

export async function saveAppSuggestion(params: {
  userId: string;
  category: 'bug' | 'feature';
  message: string;
  screenshotUrl: string | null;
}): Promise<StoredSuggestionRecord> {
  const rec: StoredSuggestionRecord = {
    id: generateUuid(),
    userId: params.userId,
    category: params.category,
    message: params.message.trim(),
    screenshotUrl: params.screenshotUrl,
    createdAt: Date.now(),
  };

  let insertedInTable = false;
  try {
    const { error } = await supabase.from('app_suggestions').insert({
      id: rec.id,
      user_id: rec.userId,
      category: rec.category,
      message: rec.message,
      screenshot_url: rec.screenshotUrl,
      created_at: rec.createdAt,
    });
    if (!error) insertedInTable = true;
  } catch {
    // Use meta store fallback below
  }

  if (!insertedInTable) {
    const list = await getMetaStoreJson<StoredSuggestionRecord[]>(APP_SUGGESTIONS_KEY, []);
    list.unshift(rec);
    await setMetaStoreJson(APP_SUGGESTIONS_KEY, 'App Suggestions & Bug Reports', list.slice(0, 200));
  }

  return rec;
}

export async function listHydratedAppSuggestions(limit = 50): Promise<AppSuggestion[]> {
  let rawRecords: StoredSuggestionRecord[] = [];
  try {
    const { data, error } = await supabase
      .from('app_suggestions')
      .select('id, user_id, category, message, screenshot_url, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (!error && Array.isArray(data)) {
      rawRecords = (data as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        category: r.category === 'bug' ? 'bug' : 'feature',
        message: String(r.message || ''),
        screenshotUrl: typeof r.screenshot_url === 'string' ? r.screenshot_url : null,
        createdAt: Number(r.created_at) || Date.now(),
      }));
    }
  } catch {
    // Fallback below
  }

  const metaList = await getMetaStoreJson<StoredSuggestionRecord[]>(APP_SUGGESTIONS_KEY, []);
  if (metaList.length > 0) {
    const seen = new Set(rawRecords.map((r) => r.id));
    for (const m of metaList) {
      if (!seen.has(m.id)) {
        rawRecords.push(m);
      }
    }
    rawRecords.sort((a, b) => b.createdAt - a.createdAt);
    rawRecords = rawRecords.slice(0, limit);
  }

  if (rawRecords.length === 0) return [];
  const profilesMap = await fetchProfilesMap(rawRecords.map((r) => r.userId));
  return rawRecords.map((r) => {
    const prof = profilesMap.get(r.userId);
    const user: UserSummary = prof
      ? formatUserSummary(prof)
      : {
          id: r.userId,
          fullName: 'Kenpoly Student',
          nickname: 'student',
          department: '',
          level: '',
          profilePhoto: null,
          isOwner: false,
        };
    return {
      id: r.id,
      userId: r.userId,
      category: r.category,
      message: r.message,
      screenshotUrl: r.screenshotUrl,
      createdAt: r.createdAt,
      user,
    };
  });
}
