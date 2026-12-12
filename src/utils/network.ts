import type { ArtistProfile, DepartmentGroupSummary, Post, User, UserProfile } from '../types';
import { handleSupabaseApiRequest } from '../lib/supabaseApi';

export const DEFAULT_FETCH_TIMEOUT_MS = 10000;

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
        : Math.max(timeoutMs, 10000);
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
  timeoutMessage = 'Request timed out after 5 seconds.',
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
const memoryKv = new Map<string, unknown>();

function readTokenBackup(): string | null {
  try {
    const t = window.localStorage.getItem(TOKEN_BACKUP_KEY);
    return t && t.trim().length > 0 ? t.trim() : null;
  } catch {
    return null;
  }
}

function writeTokenBackup(token: string | null) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_BACKUP_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_BACKUP_KEY);
    }
  } catch {
    // Ignore storage errors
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
  writeTokenBackup(token);
  await idbSet(SESSION_KEY, { token, user, savedAt: Date.now() } satisfies PersistedAppSession);
}

export async function loadPersistedSession(): Promise<PersistedAppSession | null> {
  const fromIdb = await idbGet<PersistedAppSession>(SESSION_KEY);
  if (fromIdb?.token) {
    writeTokenBackup(fromIdb.token);
    return fromIdb;
  }
  const backupToken = readTokenBackup();
  if (backupToken) {
    return { token: backupToken, user: null, savedAt: Date.now() };
  }
  return null;
}

export async function clearPersistedSession(): Promise<void> {
  writeTokenBackup(null);
  await idbDelete(SESSION_KEY);
}

export interface CachedProfileEntry {
  profile: UserProfile;
  posts: Post[];
  cachedAt: number;
}

export async function saveCachedProfile(
  userId: string,
  profile: UserProfile,
  posts: Post[],
): Promise<void> {
  await idbSet(`profile:${userId}`, {
    profile,
    posts,
    cachedAt: Date.now(),
  } satisfies CachedProfileEntry);
}

export async function loadCachedProfile(userId: string): Promise<CachedProfileEntry | null> {
  return idbGet<CachedProfileEntry>(`profile:${userId}`);
}

export async function saveCachedGroup(
  userId: string,
  group: DepartmentGroupSummary,
): Promise<void> {
  await idbSet(`group:${userId}`, group);
}

export async function loadCachedGroup(userId: string): Promise<DepartmentGroupSummary | null> {
  return idbGet<DepartmentGroupSummary>(`group:${userId}`);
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

const ARTISTS_CACHE_KEY = 'artist_meet_list';

export async function saveCachedArtists(artists: ArtistProfile[]): Promise<void> {
  await idbSet(ARTISTS_CACHE_KEY, artists);
}

export async function loadCachedArtists(): Promise<ArtistProfile[] | null> {
  return idbGet<ArtistProfile[]>(ARTISTS_CACHE_KEY);
}
