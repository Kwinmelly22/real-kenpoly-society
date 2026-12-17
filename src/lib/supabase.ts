import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://pmztqxssbwuyclyptzns.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_jpyxHCYqX77YHNrYP5jurQ_h_a4WDGg';

function pickClientEnv(candidates: Array<string | undefined>, fallback: string): string {
  for (const raw of candidates) {
    const val = raw?.trim();
    if (!val) continue;
    if (
      val.includes('your-project.supabase.co') ||
      val.includes('your-anon-or-publishable-key') ||
      val.includes('your-publishable-key')
    ) {
      continue;
    }
    return val;
  }
  return fallback;
}

const metaEnv = (typeof import.meta !== 'undefined' && import.meta.env
  ? import.meta.env
  : {}) as Record<string, string | undefined>;

export const SUPABASE_URL = pickClientEnv([metaEnv.VITE_SUPABASE_URL], DEFAULT_SUPABASE_URL);

export const SUPABASE_PUBLISHABLE_KEY = pickClientEnv(
  [metaEnv.VITE_SUPABASE_ANON_KEY, metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY],
  DEFAULT_SUPABASE_KEY,
);

export const SUPABASE_STORAGE_BUCKETS = [
  'avatars',
  'posts',
  'statuses',
  'marketplace',
  'chat-media',
] as const;

export type SupabaseStorageBucket = (typeof SUPABASE_STORAGE_BUCKETS)[number];

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: 'kenpoly_supabase_auth',
  },
});

export interface SupabaseProfile {
  id: string;
  full_name?: string | null;
  nickname: string;
  pin: string;
  department: string;
  level: string;
  bio?: string | null;
  profile_picture_url?: string | null;
  is_owner?: boolean | null;
  department_unlocked?: boolean | null;
  theme?: string | null;
  last_seen_at?: number | null;
  created_at: string;
}

export async function raceTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs = 30000,
  timeoutMessage = 'Request timed out.',
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function isSupabaseTableMissingError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(
      error.message &&
        (error.message.includes('Could not find the table') ||
          error.message.includes('does not exist')),
    )
  );
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function findProfileByNickname(rawNickname: string): Promise<{
  profile: SupabaseProfile | null;
  tableMissing: boolean;
  errorMessage: string | null;
}> {
  const cleanNick = rawNickname.trim();
  const targetLower = cleanNick.toLowerCase();
  if (!targetLower) {
    return { profile: null, tableMissing: false, errorMessage: null };
  }

  try {
    const { data, error } = await raceTimeout(
      supabase
        .from('profiles')
        .select('*')
        .ilike('nickname', escapeLikePattern(cleanNick))
        .limit(10),
      25000,
      'Timed out connecting to Supabase.',
    );

    if (error) {
      if (isSupabaseTableMissingError(error)) {
        return {
          profile: null,
          tableMissing: true,
          errorMessage: 'Supabase profiles table has not been created yet.',
        };
      }
      return {
        profile: null,
        tableMissing: false,
        errorMessage: error.message || 'Could not reach Supabase.',
      };
    }

    const rows = Array.isArray(data) ? (data as SupabaseProfile[]) : [];
    const exact = rows.find((r) => r.nickname.trim().toLowerCase() === targetLower) || null;
    return { profile: exact, tableMissing: false, errorMessage: null };
  } catch (err) {
    return {
      profile: null,
      tableMissing: false,
      errorMessage: err instanceof Error ? err.message : 'Timed out connecting to Supabase.',
    };
  }
}

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = toHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export async function sha256Hex(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return toHex(digest);
}

const PIN_HASH_PREFIX = 'pbkdf2_sha256$';

export async function hashPinWeb(pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return `${PIN_HASH_PREFIX}${toHex(salt)}$${toHex(derived)}`;
}

export async function verifyPinWeb(pin: string, storedValue: string): Promise<boolean> {
  if (!pin || !storedValue) return false;
  if (!storedValue.startsWith(PIN_HASH_PREFIX)) {
    // Support legacy plain PIN rows in Supabase so existing users can always sign in
    return timingSafeEqualStr(pin, String(storedValue).trim());
  }
  const rest = storedValue.slice(PIN_HASH_PREFIX.length);
  const parts = rest.split('$');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHashHex] = parts;
  if (!saltHex || !expectedHashHex) return false;
  try {
    const saltBytes = hexToBytes(saltHex);
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(pin),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const derived = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes as unknown as BufferSource,
        iterations: 100_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256,
    );
    return timingSafeEqualStr(toHex(derived), expectedHashHex);
  } catch {
    return false;
  }
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/opus': 'opus',
};

export function getBaseMime(mime: string | undefined): string {
  if (!mime) return '';
  return mime.split(';')[0].trim().toLowerCase();
}

export function isImageMime(mime: string | undefined): boolean {
  const b = getBaseMime(mime);
  return (
    b === 'image/jpeg' ||
    b === 'image/jpg' ||
    b === 'image/png' ||
    b === 'image/webp' ||
    b === 'image/gif' ||
    b === 'image/heic' ||
    b === 'image/heif'
  );
}

export function isImageFile(file: File | Blob | null | undefined): boolean {
  if (!file) return false;
  if (isImageMime(file.type)) return true;
  if (file instanceof File && file.name) {
    const n = file.name.toLowerCase();
    return (
      n.endsWith('.jpg') ||
      n.endsWith('.jpeg') ||
      n.endsWith('.png') ||
      n.endsWith('.webp') ||
      n.endsWith('.gif') ||
      n.endsWith('.heic') ||
      n.endsWith('.heif')
    );
  }
  return false;
}

export function isVideoMime(mime: string | undefined): boolean {
  const b = getBaseMime(mime);
  return b === 'video/mp4' || b === 'video/webm' || b === 'video/quicktime';
}

export function isAudioMime(mime: string | undefined): boolean {
  const b = getBaseMime(mime);
  return (
    b === 'audio/webm' ||
    b === 'audio/ogg' ||
    b === 'audio/mp4' ||
    b === 'audio/x-m4a' ||
    b === 'audio/aac' ||
    b === 'audio/mpeg' ||
    b === 'audio/mp3' ||
    b === 'audio/wav' ||
    b === 'audio/x-wav' ||
    b === 'audio/flac' ||
    b === 'audio/opus' ||
    b.startsWith('audio/')
  );
}

export function isAudioFile(file: File | Blob | null | undefined): boolean {
  if (!file) return false;
  if (isAudioMime(file.type)) return true;
  if (file instanceof File && file.name) {
    const n = file.name.toLowerCase();
    return (
      n.endsWith('.mp3') ||
      n.endsWith('.m4a') ||
      n.endsWith('.aac') ||
      n.endsWith('.wav') ||
      n.endsWith('.ogg') ||
      n.endsWith('.webm') ||
      n.endsWith('.flac') ||
      n.endsWith('.opus')
    );
  }
  return false;
}

export async function uploadFileToSupabaseStorage(
  bucket: SupabaseStorageBucket,
  fileOrBlob: File | Blob,
  explicitExt?: string,
): Promise<string> {
  return uploadFileToSupabaseStorageWithProgress(bucket, fileOrBlob, undefined, explicitExt);
}

export async function uploadFileToSupabaseStorageWithProgress(
  bucket: SupabaseStorageBucket,
  fileOrBlob: File | Blob,
  onProgress?: (percent: number) => void,
  explicitExt?: string,
): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('No internet connection. Please check your Wi-Fi or mobile data and try again.');
  }

  const baseMime = getBaseMime(fileOrBlob.type);
  const ext =
    explicitExt ||
    MIME_TO_EXT[baseMime] ||
    (fileOrBlob instanceof File && fileOrBlob.name.includes('.')
      ? fileOrBlob.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      : 'jpg');

  const objectName = `${generateUuid()}.${ext}`;
  const EXT_TO_DEFAULT_MIME: Record<string, string> = {
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    mp4: bucket === 'chat-media' ? 'audio/mp4' : 'video/mp4',
    mov: 'video/quicktime',
    webm: bucket === 'chat-media' ? 'audio/webm' : 'video/webm',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    opus: 'audio/opus',
  };
  const contentType = baseMime || EXT_TO_DEFAULT_MIME[ext] || 'image/jpeg';

  if (typeof XMLHttpRequest !== 'undefined' && typeof onProgress === 'function') {
    onProgress(10);
    return await new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let finalizeTimer: ReturnType<typeof setInterval> | null = null;
      let finalizedPct = 90;
      let settled = false;

      const clearTimers = () => {
        if (finalizeTimer !== null) {
          clearInterval(finalizeTimer);
          finalizeTimer = null;
        }
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimers();
        reject(err);
      };

      const succeed = (url: string) => {
        if (settled) return;
        settled = true;
        clearTimers();
        onProgress(100);
        resolve(url);
      };

      xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${bucket}/${objectName}`);
      xhr.setRequestHeader('apikey', SUPABASE_PUBLISHABLE_KEY);
      xhr.setRequestHeader('Authorization', `Bearer ${SUPABASE_PUBLISHABLE_KEY}`);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.timeout = 35000;

      xhr.upload.onprogress = (ev) => {
        if (settled) return;
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(86, Math.max(10, 10 + Math.round((ev.loaded / ev.total) * 76)));
          onProgress(pct);
        }
      };

      xhr.upload.onloadend = () => {
        if (settled) return;
        finalizedPct = 90;
        onProgress(finalizedPct);
        clearTimers();
        finalizeTimer = setInterval(() => {
          if (settled) {
            clearTimers();
            return;
          }
          if (finalizedPct < 98) {
            finalizedPct += 2;
            onProgress(finalizedPct);
          }
        }, 450);
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const { data } = supabase.storage.from(bucket).getPublicUrl(objectName);
          if (data?.publicUrl) {
            succeed(data.publicUrl);
          } else {
            succeed(`${SUPABASE_URL}/storage/v1/object/public/${bucket}/${objectName}`);
          }
          return;
        }

        let serverMsg = '';
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            message?: string;
            error?: string;
            statusCode?: string | number;
          };
          if (typeof parsed?.message === 'string' && parsed.message.trim()) {
            serverMsg = parsed.message.trim();
          } else if (typeof parsed?.error === 'string' && parsed.error.trim()) {
            serverMsg = parsed.error.trim();
          }
        } catch {
          // Ignore non-JSON error body
        }

        if (xhr.status === 413) {
          fail(new Error('Photo is too large for storage upload (HTTP 413). Please try a smaller photo.'));
        } else if (xhr.status === 401 || xhr.status === 403) {
          fail(new Error(serverMsg || `Storage upload permission denied (HTTP ${xhr.status}).`));
        } else if (xhr.status === 404) {
          fail(new Error(serverMsg || `Storage bucket "${bucket}" was not found (HTTP 404).`));
        } else if (xhr.status >= 500) {
          fail(
            new Error(
              serverMsg
                ? `Storage server error (${xhr.status}): ${serverMsg}`
                : `Storage server is temporarily unavailable (HTTP ${xhr.status}). Please try again.`,
            ),
          );
        } else {
          fail(new Error(serverMsg || `Photo upload rejected by server (HTTP ${xhr.status}).`));
        }
      };

      xhr.onerror = () => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          fail(new Error('No internet connection. Please reconnect and tap Retry.'));
        } else {
          fail(new Error('Network connection interrupted while uploading photo. Please check your signal and try again.'));
        }
      };

      xhr.onabort = () => {
        fail(new Error('Photo upload was cancelled.'));
      };

      xhr.ontimeout = () => {
        fail(new Error('Photo upload timed out after 35 seconds. Your connection may be slow — please tap Retry.'));
      };

      xhr.send(fileOrBlob);
    });
  }

  onProgress?.(20);
  const { error } = await raceTimeout(
    supabase.storage.from(bucket).upload(objectName, fileOrBlob, {
      contentType,
      upsert: true,
    }),
    35000,
    `Photo upload timed out after 35 seconds (${bucket}). Please try again.`,
  );

  if (error) {
    throw new Error(`Storage upload error (${bucket}): ${error.message}`);
  }

  onProgress?.(100);
  const { data } = supabase.storage.from(bucket).getPublicUrl(objectName);
  if (!data?.publicUrl) {
    throw new Error('Could not resolve uploaded photo URL from storage.');
  }
  return data.publicUrl;
}

export async function uploadFilesToSupabaseStorage(
  bucket: SupabaseStorageBucket,
  files: Array<File | Blob>,
): Promise<string[]> {
  return Promise.all(files.map((f) => uploadFileToSupabaseStorage(bucket, f)));
}

export async function removeSupabaseStorageUrls(urls: Array<string | null | undefined>): Promise<void> {
  const byBucket = new Map<string, string[]>();
  const marker = '/storage/v1/object/public/';
  for (const url of urls) {
    if (!url || !url.includes(marker)) continue;
    const idx = url.indexOf(marker);
    const rest = url.slice(idx + marker.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const bucket = rest.slice(0, slash);
    const objectPath = decodeURIComponent(rest.slice(slash + 1).split('?')[0]);
    if (!bucket || !objectPath) continue;
    const list = byBucket.get(bucket) || [];
    list.push(objectPath);
    byBucket.set(bucket, list);
  }

  await Promise.allSettled(
    Array.from(byBucket.entries()).map(([bucket, paths]) =>
      raceTimeout(supabase.storage.from(bucket).remove(paths), 5000),
    ),
  );
}

const CORE_TABLES = [
  'profiles',
  'app_sessions',
  'posts',
  'post_likes',
  'post_comments',
  'statuses',
  'status_views',
  'follows',
  'blocks',
  'notifications',
  'messages',
  'department_level_groups',
  'department_group_members',
  'group_messages',
  'marketplace_items',
  'marketplace_orders',
  'marketplace_boost_requests',
  'school_updates_channel',
  'school_updates_posts',
  'events',
  'event_rsvps',
  'real_gist_posts',
  'real_gist_likes',
  'real_gist_comments',
  'crush_posts',
  'anonymous_posts',
  'artist_profiles',
  'artist_follows',
  'artist_bookings',
  'collab_requests',
] as const;

export interface SupabaseHealthStatus {
  connected: boolean;
  missingTables: string[];
  missingBuckets: string[];
  error?: string;
}

export async function checkSupabaseHealthDirect(): Promise<SupabaseHealthStatus> {
  try {
    const tableChecks = await raceTimeout(
      Promise.all(
        CORE_TABLES.map(async (table) => {
          const { error } = await supabase.from(table).select('*', { head: true, count: 'exact' }).limit(1);
          if (error) {
            return { table, missing: isSupabaseTableMissingError(error), errorMsg: error.message };
          }
          return { table, missing: false, errorMsg: null };
        }),
      ),
      25000,
      'Timed out connecting to Supabase.',
    );

    const missingTables = tableChecks.filter((t) => t.missing).map((t) => t.table);

    const bucketChecks = await raceTimeout(
      Promise.all(
        SUPABASE_STORAGE_BUCKETS.map(async (bucket) => {
          try {
            const resp = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${bucket}/__health__`);
            const text = await resp.text().catch(() => '');
            const missing =
              resp.status === 404 ||
              text.toLowerCase().includes('bucket not found');
            return { bucket, missing };
          } catch {
            return { bucket, missing: true };
          }
        }),
      ),
      25000,
      'Timed out checking Supabase storage.',
    );

    const missingBuckets = bucketChecks.filter((b) => b.missing).map((b) => b.bucket);
    return {
      connected: true,
      missingTables,
      missingBuckets,
    };
  } catch (err) {
    return {
      connected: false,
      missingTables: [],
      missingBuckets: [],
      error: err instanceof Error ? err.message : 'Could not reach Supabase.',
    };
  }
}

export interface SupabaseCrushAnonymousStatus {
  connected: boolean;
  tableMissing: boolean;
  permissionDenied: boolean;
  error: string | null;
}

export async function verifyCrushAndAnonymousSupabase(): Promise<SupabaseCrushAnonymousStatus> {
  try {
    const [crushRes, anonRes] = await raceTimeout(
      Promise.all([
        supabase.from('crush_posts').select('id', { head: true, count: 'exact' }).limit(1),
        supabase.from('anonymous_posts').select('id', { head: true, count: 'exact' }).limit(1),
      ]),
      25000,
      'Timed out connecting to Supabase.',
    );

    const err = crushRes.error || anonRes.error;
    if (err) {
      return {
        connected: false,
        tableMissing: isSupabaseTableMissingError(err),
        permissionDenied: err.code === '42501',
        error: err.message || 'Could not reach Supabase.',
      };
    }

    return {
      connected: true,
      tableMissing: false,
      permissionDenied: false,
      error: null,
    };
  } catch (err) {
    return {
      connected: false,
      tableMissing: false,
      permissionDenied: false,
      error: err instanceof Error ? err.message : 'Could not reach Supabase.',
    };
  }
}

export const SUPABASE_PROFILES_SETUP_SQL = `CREATE TABLE IF NOT EXISTS public.profiles (
  id text PRIMARY KEY,
  full_name text,
  nickname text UNIQUE NOT NULL,
  pin text NOT NULL,
  department text NOT NULL,
  level text NOT NULL,
  bio text NOT NULL DEFAULT '',
  profile_picture_url text,
  is_owner boolean NOT NULL DEFAULT false,
  department_unlocked boolean NOT NULL DEFAULT false,
  theme text NOT NULL DEFAULT 'light',
  last_seen_at bigint NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS profiles_nickname_lower_idx
  ON public.profiles (LOWER(TRIM(nickname)));

ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;`;

export const SUPABASE_CRUSH_ANONYMOUS_GRANT_SQL = `ALTER TABLE public.crush_posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.anonymous_posts DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON TABLE public.crush_posts TO anon, authenticated;
GRANT ALL ON TABLE public.anonymous_posts TO anon, authenticated;`;

export const SUPABASE_CRUSH_ANONYMOUS_SETUP_SQL = `CREATE TABLE IF NOT EXISTS public.crush_posts (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  author_full_name text NOT NULL,
  author_nickname text NOT NULL,
  author_department text NOT NULL,
  author_level text NOT NULL,
  author_profile_photo text,
  content text NOT NULL DEFAULT '',
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  likes_user_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  comments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.anonymous_posts (
  id text PRIMARY KEY,
  content text NOT NULL,
  reaction_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  reports_count integer NOT NULL DEFAULT 0,
  created_at bigint NOT NULL
);

${SUPABASE_CRUSH_ANONYMOUS_GRANT_SQL}`;

export const SUPABASE_ARTIST_MEET_SETUP_SQL = `CREATE TABLE IF NOT EXISTS public.artist_profiles (
  id text PRIMARY KEY,
  user_id text UNIQUE NOT NULL,
  stage_name text NOT NULL,
  category text NOT NULL,
  bio text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  cover_photo_url text,
  portfolio_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.artist_follows (
  artist_id text NOT NULL,
  follower_id text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (artist_id, follower_id)
);

CREATE TABLE IF NOT EXISTS public.artist_bookings (
  id text PRIMARY KEY,
  artist_id text NOT NULL,
  artist_user_id text NOT NULL,
  requester_id text NOT NULL,
  booking_type text NOT NULL DEFAULT 'book',
  event_date text NOT NULL DEFAULT '',
  budget_note text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.collab_requests (
  id text PRIMARY KEY,
  from_user text NOT NULL,
  to_user text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  song_idea text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS collab_requests_to_user_idx
  ON public.collab_requests (to_user, created_at DESC);
CREATE INDEX IF NOT EXISTS collab_requests_from_user_idx
  ON public.collab_requests (from_user, created_at DESC);

ALTER TABLE public.artist_profiles DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.artist_follows DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.artist_bookings DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.collab_requests DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON TABLE public.artist_profiles TO anon, authenticated;
GRANT ALL ON TABLE public.artist_follows TO anon, authenticated;
GRANT ALL ON TABLE public.artist_bookings TO anon, authenticated;
GRANT ALL ON TABLE public.collab_requests TO anon, authenticated;`;

export const SUPABASE_FULL_SETUP_SQL = `ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_picture_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS department_unlocked boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'light';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen_at bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.app_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.posts (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  type text NOT NULL,
  text text NOT NULL DEFAULT '',
  caption text NOT NULL DEFAULT '',
  image_url text,
  video_url text,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.post_likes (
  post_id text NOT NULL,
  user_id text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.post_comments (
  id text PRIMARY KEY,
  post_id text NOT NULL,
  user_id text NOT NULL,
  content text NOT NULL DEFAULT '',
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.statuses (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  media_type text NOT NULL,
  media_url text NOT NULL,
  caption text NOT NULL DEFAULT '',
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.status_views (
  status_id text NOT NULL,
  viewer_id text NOT NULL,
  viewed_at bigint NOT NULL,
  PRIMARY KEY (status_id, viewer_id)
);

CREATE TABLE IF NOT EXISTS public.follows (
  follower_id text NOT NULL,
  following_id text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE IF NOT EXISTS public.blocks (
  blocker_id text NOT NULL,
  blocked_id text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  actor_id text,
  type text NOT NULL,
  entity_id text,
  message_text text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.messages (
  id text PRIMARY KEY,
  sender_id text NOT NULL,
  receiver_id text NOT NULL,
  type text NOT NULL DEFAULT 'text',
  content text NOT NULL DEFAULT '',
  media_url text,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  duration_seconds integer,
  market_item_id text,
  is_read boolean NOT NULL DEFAULT false,
  deleted_for_sender boolean NOT NULL DEFAULT false,
  deleted_for_receiver boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.department_level_groups (
  group_key text PRIMARY KEY,
  department text NOT NULL,
  level text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  group_photo text,
  member_count integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.department_group_members (
  user_id text PRIMARY KEY,
  department text NOT NULL,
  level text NOT NULL,
  notifications_muted boolean NOT NULL DEFAULT false,
  joined_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.group_messages (
  id text PRIMARY KEY,
  group_key text NOT NULL,
  department text NOT NULL,
  level text NOT NULL,
  sender_id text NOT NULL,
  type text NOT NULL,
  content text NOT NULL DEFAULT '',
  media_url text,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  duration_seconds integer,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.marketplace_items (
  id text PRIMARY KEY,
  seller_id text NOT NULL,
  title text NOT NULL,
  price_ngn bigint NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  location text NOT NULL,
  media_type text NOT NULL,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'available',
  reserved_for_user_id text,
  boost_plan text,
  boost_expires_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id text PRIMARY KEY,
  item_id text NOT NULL,
  buyer_id text NOT NULL,
  seller_id text NOT NULL,
  order_type text NOT NULL DEFAULT 'buy',
  offer_price bigint NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  status text NOT NULL,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.marketplace_boost_requests (
  id text PRIMARY KEY,
  item_id text NOT NULL,
  seller_id text NOT NULL,
  plan text NOT NULL,
  amount_ngn bigint NOT NULL,
  receipt_url text,
  receipt_note text,
  status text NOT NULL DEFAULT 'pending',
  created_at bigint NOT NULL,
  reviewed_at bigint
);

CREATE TABLE IF NOT EXISTS public.school_updates_channel (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL,
  channel_photo text,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.school_updates_followers (
  user_id text PRIMARY KEY,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.school_updates_admins (
  user_id text PRIMARY KEY,
  added_by text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.school_updates_posts (
  id text PRIMARY KEY,
  author_id text NOT NULL,
  type text NOT NULL,
  content text NOT NULL DEFAULT '',
  caption text NOT NULL DEFAULT '',
  media_url text,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.school_updates_reactions (
  post_id text NOT NULL,
  user_id text NOT NULL,
  reaction text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.events (
  id text PRIMARY KEY,
  organizer_id text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  location text NOT NULL,
  dress_code text NOT NULL DEFAULT '',
  event_date text NOT NULL,
  event_time text,
  event_at bigint,
  photo_url text,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.event_rsvps (
  event_id text NOT NULL,
  user_id text NOT NULL,
  status text NOT NULL DEFAULT 'going',
  updated_at bigint,
  created_at bigint,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.event_comments (
  id text PRIMARY KEY,
  event_id text NOT NULL,
  user_id text NOT NULL,
  content text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.real_gist_posts (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  content text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.real_gist_likes (
  post_id text NOT NULL,
  user_id text NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.real_gist_comments (
  id text PRIMARY KEY,
  post_id text NOT NULL,
  user_id text NOT NULL,
  content text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.bori_places (
  id text PRIMARY KEY,
  creator_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  photo_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_visits (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  department text NOT NULL,
  level text NOT NULL,
  visit_date text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.contact_messages (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  message text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.home_announcements (
  id text PRIMARY KEY,
  message text NOT NULL,
  created_by text NOT NULL,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_suggestions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  category text NOT NULL,
  message text NOT NULL,
  screenshot_url text,
  created_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS posts_created_at_idx ON public.posts (created_at DESC);
CREATE INDEX IF NOT EXISTS posts_user_created_idx ON public.posts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS post_likes_post_idx ON public.post_likes (post_id);
CREATE INDEX IF NOT EXISTS post_comments_post_created_idx ON public.post_comments (post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS messages_receiver_unread_idx ON public.messages (receiver_id, is_read, deleted_for_receiver);
CREATE INDEX IF NOT EXISTS messages_pair_created_idx ON public.messages (sender_id, receiver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS statuses_expires_created_idx ON public.statuses (expires_at, created_at DESC);
CREATE INDEX IF NOT EXISTS status_views_status_viewed_idx ON public.status_views (status_id, viewed_at DESC);
CREATE INDEX IF NOT EXISTS follows_following_idx ON public.follows (following_id, created_at DESC);
CREATE INDEX IF NOT EXISTS follows_follower_idx ON public.follows (follower_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS school_updates_reactions_post_idx ON public.school_updates_reactions (post_id);
CREATE INDEX IF NOT EXISTS app_suggestions_created_idx ON public.app_suggestions (created_at DESC);

${SUPABASE_CRUSH_ANONYMOUS_SETUP_SQL}

${SUPABASE_ARTIST_MEET_SETUP_SQL}

ALTER TABLE public.school_updates_followers DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_updates_admins DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_updates_reactions DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_comments DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.bori_places DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_visits DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.home_announcements DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_suggestions DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;

INSERT INTO storage.buckets (id, name, public) VALUES ('avatars', 'avatars', true) ON CONFLICT (id) DO UPDATE SET public = true;
INSERT INTO storage.buckets (id, name, public) VALUES ('posts', 'posts', true) ON CONFLICT (id) DO UPDATE SET public = true;
INSERT INTO storage.buckets (id, name, public) VALUES ('statuses', 'statuses', true) ON CONFLICT (id) DO UPDATE SET public = true;
INSERT INTO storage.buckets (id, name, public) VALUES ('marketplace', 'marketplace', true) ON CONFLICT (id) DO UPDATE SET public = true;
INSERT INTO storage.buckets (id, name, public) VALUES ('chat-media', 'chat-media', true) ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public storage read" ON storage.objects;
DROP POLICY IF EXISTS "Public storage write" ON storage.objects;
DROP POLICY IF EXISTS "Public storage update" ON storage.objects;
DROP POLICY IF EXISTS "Public storage delete" ON storage.objects;

CREATE POLICY "Public storage read" ON storage.objects FOR SELECT USING (bucket_id IN ('avatars', 'posts', 'statuses', 'marketplace', 'chat-media'));
CREATE POLICY "Public storage write" ON storage.objects FOR INSERT WITH CHECK (bucket_id IN ('avatars', 'posts', 'statuses', 'marketplace', 'chat-media'));
CREATE POLICY "Public storage update" ON storage.objects FOR UPDATE USING (bucket_id IN ('avatars', 'posts', 'statuses', 'marketplace', 'chat-media'));
CREATE POLICY "Public storage delete" ON storage.objects FOR DELETE USING (bucket_id IN ('avatars', 'posts', 'statuses', 'marketplace', 'chat-media'));`;
