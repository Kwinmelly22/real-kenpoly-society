import type { ArtistProfile, DepartmentGroupSummary, Post, User, UserProfile } from '../types';
import { handleSupabaseApiRequest } from '../lib/supabaseApi';

export const DEFAULT_FETCH_TIMEOUT_MS = 30000;
export const FIVE_MINUTE_CACHE_TTL_MS = 5 * 60 * 1000;
export const MAX_STALE_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function isApiPath(input: RequestInfo | URL): boolean {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : input.url;
  if (raw.startsWith('/api/')) return true;
  try {
    const u = new URL(raw, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    return u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  if (isApiPath(input)) {
    const effectiveTimeout =
      typeof FormData !== 'undefined' && init.body instanceof FormData
        ? Math.max(timeoutMs, 30000)
        : timeoutMs;
    let timer = 0;
    try {
      return await Promise.race([
        handleSupabaseApiRequest(input, init),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            const secs = Math.max(1, Math.round(effectiveTimeout / 1000));
            reject(new Error(`Request timed out after ${secs} seconds.`));
          }, effectiveTimeout);
        }),
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  }

  const controller = new AbortController();
  const existingSignal = init.signal;
  let timedOut = false;

  const onAbortFromCaller = () => controller.abort();
  if (existingSignal) {
    if (existingSignal.aborted) {
      controller.abort();
    } else {
      existingSignal.addEventListener('abort', onAbortFromCaller, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      const secs = Math.max(1, Math.round(timeoutMs / 1000));
      throw new Error(`Request timed out after ${secs} seconds.`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (existingSignal) {
      existingSignal.removeEventListener('abort', onAbortFromCaller);
    }
  }
}

export async function withTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  timeoutMessage = 'Request timed out after 30 seconds.',
): Promise<T> {
  let timer = 0;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function isJsonResponse(res: Response | null | undefined): boolean {
  if (!res) return false;
  const contentType = res.headers.get('content-type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export function fileToDataUrl(file: File, maxLength = 180000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result.length <= maxLength) {
          resolve(reader.result);
        } else {
          resolve(null);
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    } catch {
      resolve(null);
    }
  });
}

// Fast in-memory + IndexedDB cache (NOT localStorage) so profile, group, and active session survive slow networks & iframe cookie quirks
const IDB_NAME = 'kenpoly_app_db';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';

const SESSION_KEY = 'active_session';
const TOKEN_BACKUP_KEY = 'kenpoly_session_token';
const USER_BACKUP_KEY = 'kenpoly_session_user';
const LOGGED_OUT_KEY = 'kenpoly_explicit_logout';
const memoryKv = new Map<string, unknown>();

function readTokenBackup(): string | null {
  try {
    const t = window.localStorage.getItem(TOKEN_BACKUP_KEY);
    return t && t.trim().length > 0 ? t.trim() : null;
  } catch {
    return null;
  }
}

function readUserBackup(): User | null {
  try {
    const raw = window.localStorage.getItem(USER_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as User;
    return parsed && typeof parsed.id === 'string' && parsed.id.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeSessionBackup(token: string | null, user: User | null) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_BACKUP_KEY, token);
      window.localStorage.removeItem(LOGGED_OUT_KEY);
      if (user) {
        window.localStorage.setItem(USER_BACKUP_KEY, JSON.stringify(user));
      }
    } else {
      window.localStorage.removeItem(TOKEN_BACKUP_KEY);
      window.localStorage.removeItem(USER_BACKUP_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function isExplicitlyLoggedOut(): boolean {
  try {
    return window.localStorage.getItem(LOGGED_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

function openAppDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  if (memoryKv.has(key)) {
    return (memoryKv.get(key) as T) ?? null;
  }
  const db = await openAppDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const val = (req.result as T | undefined) ?? null;
        if (val !== null) memoryKv.set(key, val);
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  memoryKv.set(key, value);
  const db = await openAppDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  memoryKv.delete(key);
  const db = await openAppDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface PersistedAppSession {
  token: string;
  user: User | null;
  savedAt: number;
}

export async function savePersistedSession(token: string, user: User): Promise<void> {
  writeSessionBackup(token, user);
  await idbSet(SESSION_KEY, { token, user, savedAt: Date.now() } satisfies PersistedAppSession);
}

export async function loadPersistedSession(): Promise<PersistedAppSession | null> {
  if (isExplicitlyLoggedOut()) {
    return null;
  }
  const fromIdb = await idbGet<PersistedAppSession>(SESSION_KEY);
  const backupUser = readUserBackup();
  if (fromIdb?.token) {
    const resolvedUser = fromIdb.user ?? backupUser;
    writeSessionBackup(fromIdb.token, resolvedUser);
    return { token: fromIdb.token, user: resolvedUser, savedAt: fromIdb.savedAt || Date.now() };
  }
  const backupToken = readTokenBackup();
  if (backupToken) {
    return { token: backupToken, user: backupUser, savedAt: Date.now() };
  }
  return null;
}

export async function clearPersistedSession(): Promise<void> {
  writeSessionBackup(null, null);
  try {
    window.localStorage.setItem(LOGGED_OUT_KEY, '1');
  } catch {
    // Ignore storage errors
  }
  await idbDelete(SESSION_KEY);
}

export interface CachedProfileEntry {
  profile: UserProfile;
  posts: Post[];
  hasMorePosts?: boolean;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedProfile(
  userId: string,
  profile: UserProfile,
  posts: Post[],
  hasMorePosts = false,
): Promise<void> {
  saveSyncProfileStats(userId, {
    postsCount: profile.postsCount,
    followersCount: profile.followersCount,
    followingCount: profile.followingCount,
  });
  await idbSet(`profile:${userId}`, {
    profile,
    posts,
    hasMorePosts,
    cachedAt: Date.now(),
  } satisfies CachedProfileEntry);
}

export async function loadCachedProfile(userId: string): Promise<CachedProfileEntry | null> {
  const entry = await idbGet<CachedProfileEntry>(`profile:${userId}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

export interface SyncProfileStats {
  postsCount: number;
  followersCount: number;
  followingCount: number;
  savedAt: number;
}

export function saveSyncProfileStats(
  userId: string,
  stats: { postsCount: number; followersCount: number; followingCount: number },
): void {
  try {
    window.localStorage.setItem(
      `kenpoly_profile_stats:${userId}`,
      JSON.stringify({
        postsCount: Math.max(0, Number(stats.postsCount) || 0),
        followersCount: Math.max(0, Number(stats.followersCount) || 0),
        followingCount: Math.max(0, Number(stats.followingCount) || 0),
        savedAt: Date.now(),
      } satisfies SyncProfileStats),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSyncProfileStats(userId: string): SyncProfileStats | null {
  try {
    const raw = window.localStorage.getItem(`kenpoly_profile_stats:${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SyncProfileStats;
    if (
      typeof parsed?.postsCount !== 'number' ||
      typeof parsed?.followersCount !== 'number' ||
      typeof parsed?.followingCount !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface CachedGroupEntry {
  group: DepartmentGroupSummary;
  cachedAt: number;
}

export async function saveCachedGroup(
  userId: string,
  group: DepartmentGroupSummary,
): Promise<void> {
  await idbSet(`group:${userId}`, {
    group,
    cachedAt: Date.now(),
  } satisfies CachedGroupEntry);
}

export async function loadCachedGroup(userId: string): Promise<DepartmentGroupSummary | null> {
  const raw = await idbGet<CachedGroupEntry | DepartmentGroupSummary>(`group:${userId}`);
  if (!raw) return null;
  if ('cachedAt' in raw && 'group' in raw) {
    if (Date.now() - raw.cachedAt > MAX_STALE_CACHE_AGE_MS) return null;
    return raw.group;
  }
  return null;
}

export interface CachedFeedEntry {
  posts: Post[];
  hasMore: boolean;
  nextCursor: number | null;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedFeed(
  userId: string,
  posts: Post[],
  hasMore: boolean,
  nextCursor: number | null,
): Promise<void> {
  await idbSet(`feed:${userId}`, {
    posts: posts.slice(0, 20),
    hasMore,
    nextCursor,
    cachedAt: Date.now(),
  } satisfies CachedFeedEntry);
}

export async function loadCachedFeed(userId: string): Promise<CachedFeedEntry | null> {
  const entry = await idbGet<CachedFeedEntry>(`feed:${userId}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

export async function updateCachedPostInFeed(
  currentUserId: string,
  postId: string,
  updater: (post: Post) => Post,
): Promise<void> {
  const feedEntry = await idbGet<CachedFeedEntry>(`feed:${currentUserId}`);
  if (feedEntry && Array.isArray(feedEntry.posts)) {
    let changed = false;
    const nextPosts = feedEntry.posts.map((p) => {
      if (p.id !== postId) return p;
      changed = true;
      return updater(p);
    });
    if (changed) {
      await idbSet(`feed:${currentUserId}`, {
        ...feedEntry,
        posts: nextPosts,
      } satisfies CachedFeedEntry);
    }
  }
}

export interface CachedStatusesEntry<TGroup = unknown> {
  myGroup: TGroup | null;
  groups: TGroup[];
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedStatuses<TGroup = unknown>(
  userId: string,
  myGroup: TGroup | null,
  groups: TGroup[],
): Promise<void> {
  await idbSet(`statuses:${userId}`, {
    myGroup,
    groups,
    cachedAt: Date.now(),
  } satisfies CachedStatusesEntry<TGroup>);
}

export async function loadCachedStatuses<TGroup = unknown>(
  userId: string,
): Promise<CachedStatusesEntry<TGroup> | null> {
  const entry = await idbGet<CachedStatusesEntry<TGroup>>(`statuses:${userId}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

export interface CachedThreadsEntry<TThread = unknown> {
  threads: TThread[];
  hasMore: boolean;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedThreads<TThread = unknown>(
  userId: string,
  threads: TThread[],
  hasMore = false,
): Promise<void> {
  await idbSet(`threads:${userId}`, {
    threads: threads.slice(0, 20),
    hasMore,
    cachedAt: Date.now(),
  } satisfies CachedThreadsEntry<TThread>);
}

export async function loadCachedThreads<TThread = unknown>(
  userId: string,
): Promise<CachedThreadsEntry<TThread> | null> {
  const entry = await idbGet<CachedThreadsEntry<TThread>>(`threads:${userId}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

export interface CachedGroupMessagesEntry<TMessage = unknown> {
  group: DepartmentGroupSummary | null;
  messages: TMessage[];
  hasMore: boolean;
  oldestCursor: number | null;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedGroupMessages<TMessage = unknown>(
  userId: string,
  groupKey: string,
  group: DepartmentGroupSummary | null,
  messages: TMessage[],
  hasMore: boolean,
  oldestCursor: number | null,
): Promise<void> {
  await idbSet(`group_msgs:${userId}:${groupKey}`, {
    group,
    messages: messages.slice(-30),
    hasMore,
    oldestCursor,
    cachedAt: Date.now(),
  } satisfies CachedGroupMessagesEntry<TMessage>);
}

export async function loadCachedGroupMessages<TMessage = unknown>(
  userId: string,
  groupKey: string,
): Promise<CachedGroupMessagesEntry<TMessage> | null> {
  const entry = await idbGet<CachedGroupMessagesEntry<TMessage>>(`group_msgs:${userId}:${groupKey}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

export interface CachedDmMessagesEntry<TMessage = unknown> {
  messages: TMessage[];
  hasMore: boolean;
  oldestCursor: number | null;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedDmMessages<TMessage = unknown>(
  userId: string,
  chatRoomId: string,
  messages: TMessage[],
  hasMore: boolean,
  oldestCursor: number | null,
): Promise<void> {
  await idbSet(`dm_msgs:${userId}:${chatRoomId}`, {
    messages: messages.slice(-30),
    hasMore,
    oldestCursor,
    cachedAt: Date.now(),
  } satisfies CachedDmMessagesEntry<TMessage>);
}

export async function loadCachedDmMessages<TMessage = unknown>(
  userId: string,
  chatRoomId: string,
): Promise<CachedDmMessagesEntry<TMessage> | null> {
  const entry = await idbGet<CachedDmMessagesEntry<TMessage>>(`dm_msgs:${userId}:${chatRoomId}`);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

const SUPABASE_HEALTH_KEY = 'supabase_health';

export interface CachedSupabaseHealth {
  connected: boolean;
  missingTables: string[];
  missingBuckets: string[];
  checkedAt: number;
}

export function getCachedSupabaseHealthSync(): CachedSupabaseHealth | null {
  const cached = memoryKv.get(SUPABASE_HEALTH_KEY) as CachedSupabaseHealth | undefined;
  return cached ?? null;
}

export async function saveCachedSupabaseHealth(
  health: Omit<CachedSupabaseHealth, 'checkedAt'>,
): Promise<void> {
  await idbSet(SUPABASE_HEALTH_KEY, {
    ...health,
    checkedAt: Date.now(),
  } satisfies CachedSupabaseHealth);
}

export async function loadCachedSupabaseHealth(): Promise<CachedSupabaseHealth | null> {
  return idbGet<CachedSupabaseHealth>(SUPABASE_HEALTH_KEY);
}

const ARTISTS_CACHE_KEY = 'artist_meet_list_v2';

export interface CachedArtistsEntry {
  artists: ArtistProfile[];
  myArtistProfile: ArtistProfile | null;
  hasMore: boolean;
  cachedAt: number;
  isStale?: boolean;
}

export async function saveCachedArtists(
  artists: ArtistProfile[],
  myArtistProfile: ArtistProfile | null = null,
  hasMore = false,
): Promise<void> {
  await idbSet(ARTISTS_CACHE_KEY, {
    artists: artists.slice(0, 20),
    myArtistProfile,
    hasMore,
    cachedAt: Date.now(),
  } satisfies CachedArtistsEntry);
}

export async function loadCachedArtists(): Promise<CachedArtistsEntry | null> {
  const entry = await idbGet<CachedArtistsEntry>(ARTISTS_CACHE_KEY);
  if (!entry || !entry.cachedAt) return null;
  const age = Date.now() - entry.cachedAt;
  if (age > MAX_STALE_CACHE_AGE_MS) return null;
  return { ...entry, isStale: age > FIVE_MINUTE_CACHE_TTL_MS };
}

function getAnnouncementWatDayKey(): string {
  const watMs = Date.now() + 3600 * 1000;
  return new Date(watMs).toISOString().slice(0, 10);
}

export function isAnnouncementDismissedToday(announcementId: string): boolean {
  try {
    const key = `kenpoly_announcement_dismissed:${announcementId}`;
    return window.localStorage.getItem(key) === getAnnouncementWatDayKey();
  } catch {
    return false;
  }
}

export function dismissAnnouncementForToday(announcementId: string): void {
  try {
    const key = `kenpoly_announcement_dismissed:${announcementId}`;
    window.localStorage.setItem(key, getAnnouncementWatDayKey());
  } catch {
    // Ignore storage errors
  }
}
