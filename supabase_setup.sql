-- Run once in Supabase Dashboard -> SQL Editor for project pmztqxssbwuyclyptzns
-- Connects ALL features of Real Kenpoly Society (Profiles, Posts, Statuses, Groups, Marketplace, Boost, Chats, Events, School Updates, Real Gist, Crush, Anonymous) + Storage Buckets

-- 1. PROFILES (extends existing profiles table safely without deleting users)
CREATE TABLE IF NOT EXISTS public.profiles (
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

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_picture_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS department_unlocked boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'light';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen_at bigint NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_nickname_lower_idx
  ON public.profiles (LOWER(TRIM(nickname)));

-- 2. PERSISTENT SESSIONS (keeps users logged in forever across server restarts until explicit logout)
CREATE TABLE IF NOT EXISTS public.app_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);

-- 3. HOME POSTS, LIKES & COMMENTS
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

-- 4. STORIES / STATUSES (24-hour expiry)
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

-- 5. FOLLOWS, BLOCKS & NOTIFICATIONS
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

-- 6. DIRECT MESSAGES & DEPARTMENTAL GROUPS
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

-- 7. MARKETPLACE, ORDERS & BOOST REQUESTS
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

-- 8. SCHOOL UPDATES, EVENTS, REAL GIST, CRUSH & ANONYMOUS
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

CREATE TABLE IF NOT EXISTS public.crush_posts (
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

-- 9. DISABLE RLS & GRANT ACCESS SO ALL FEATURES WORK WITHOUT PERMISSION ERRORS
ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_sessions DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.statuses DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.status_views DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocks DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_level_groups DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_group_members DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_items DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_orders DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_boost_requests DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_updates_channel DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_updates_posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.events DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_rsvps DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.real_gist_posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.real_gist_likes DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.real_gist_comments DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.crush_posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.anonymous_posts DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;

-- 10. SUPABASE STORAGE BUCKETS (avatars, posts, statuses, marketplace, chat-media)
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
CREATE POLICY "Public storage delete" ON storage.objects FOR DELETE USING (bucket_id IN ('avatars', 'posts', 'statuses', 'marketplace', 'chat-media'));
