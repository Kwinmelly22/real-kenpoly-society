import { createClient } from '@supabase/supabase-js';
import { withTimeout } from '../utils/network';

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

export const SUPABASE_URL = pickClientEnv([import.meta.env.VITE_SUPABASE_URL], DEFAULT_SUPABASE_URL);

export const SUPABASE_PUBLISHABLE_KEY = pickClientEnv(
  [import.meta.env.VITE_SUPABASE_ANON_KEY, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY],
  DEFAULT_SUPABASE_KEY,
);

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
  created_at: string;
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

ALTER TABLE public.artist_profiles DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.artist_follows DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.artist_bookings DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON TABLE public.artist_profiles TO anon, authenticated;
GRANT ALL ON TABLE public.artist_follows TO anon, authenticated;
GRANT ALL ON TABLE public.artist_bookings TO anon, authenticated;`;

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

${SUPABASE_ARTIST_MEET_SETUP_SQL}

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

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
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

export interface SupabaseCrushAnonymousStatus {
  connected: boolean;
  tableMissing: boolean;
  permissionDenied: boolean;
  error: string | null;
}

export async function verifyCrushAndAnonymousSupabase(): Promise<SupabaseCrushAnonymousStatus> {
  try {
    const [crushRes, anonRes] = await withTimeout(
      Promise.all([
        supabase.from('crush_posts').select('id').limit(1),
        supabase.from('anonymous_posts').select('id').limit(1),
      ]),
      5000,
    );

    if (crushRes.error) {
      console.warn('[Supabase] crush_posts SELECT failed:', crushRes.error);
    }
    if (anonRes.error) {
      console.warn('[Supabase] anonymous_posts SELECT failed:', anonRes.error);
    }

    const firstError = crushRes.error || anonRes.error;
    if (!firstError) {
      return {
        connected: true,
        tableMissing: false,
        permissionDenied: false,
        error: null,
      };
    }

    return {
      connected: false,
      tableMissing: isSupabaseTableMissingError(firstError),
      permissionDenied: firstError.code === '42501',
      error: firstError.message || 'Unknown Supabase error',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error reaching Supabase';
    console.warn('[Supabase] SELECT check failed:', err);
    return {
      connected: false,
      tableMissing: false,
      permissionDenied: false,
      error: message,
    };
  }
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
    const { data, error } = await withTimeout(
      supabase
        .from('profiles')
        .select('id, nickname, pin, department, level, created_at')
        .ilike('nickname', escapeLikePattern(cleanNick))
        .limit(10),
      5000,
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
