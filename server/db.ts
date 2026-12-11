import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { KENPOLY_DEPARTMENTS, KENPOLY_LEVELS } from '../src/constants/kenpoly.ts';

const dataDir = path.resolve(process.cwd(), 'data');
export const uploadsDir = path.join(dataDir, 'uploads');

fs.mkdirSync(uploadsDir, { recursive: true });

const dbPath = path.join(dataDir, 'kenpoly.db');
export const db = new DatabaseSync(dbPath);

export function makeGroupKey(department: string, level: string): string {
  return `${department}::${level}`;
}

export function makeGroupName(department: string, level: string): string {
  return `${department} - ${level}`;
}

export function makeDefaultGroupDescription(department: string, level: string): string {
  return `Official departmental group for ${department} - ${level} students.`;
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 10000;
  PRAGMA synchronous = NORMAL;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -64000;
  PRAGMA foreign_keys = ON;

  DROP TABLE IF EXISTS group_admin_votes;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    nickname TEXT NOT NULL,
    nickname_lower TEXT NOT NULL UNIQUE,
    department TEXT NOT NULL,
    level TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    is_owner INTEGER NOT NULL DEFAULT 0,
    department_unlocked INTEGER NOT NULL DEFAULT 0,
    theme TEXT NOT NULL DEFAULT 'light',
    pin_hash TEXT NOT NULL,
    profile_photo TEXT,
    last_seen_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'photo', 'video')),
    caption TEXT NOT NULL,
    media_url TEXT,
    media_urls TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS likes (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    media_urls TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    following_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS blocks (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'voice', 'photo', 'video')),
    content TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_urls TEXT,
    duration_seconds INTEGER,
    is_read INTEGER NOT NULL DEFAULT 0,
    deleted_for_sender INTEGER NOT NULL DEFAULT 0,
    deleted_for_receiver INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS department_groups (
    department TEXT PRIMARY KEY,
    member_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS department_level_groups (
    group_key TEXT PRIMARY KEY,
    department TEXT NOT NULL,
    level TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    group_photo TEXT,
    member_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS department_group_members (
    user_id TEXT PRIMARY KEY,
    department TEXT NOT NULL,
    level TEXT NOT NULL,
    notifications_muted INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (department) REFERENCES department_groups(department) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS group_messages (
    id TEXT PRIMARY KEY,
    group_key TEXT NOT NULL,
    department TEXT NOT NULL,
    level TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'voice', 'photo', 'video')),
    content TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_urls TEXT,
    duration_seconds INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS school_updates_channel (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    channel_photo TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS school_updates_followers (
    user_id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS school_updates_admins (
    user_id TEXT PRIMARY KEY,
    added_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS school_updates_posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'photo', 'video')),
    content TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_urls TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS school_updates_reactions (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    reaction TEXT NOT NULL CHECK (reaction IN ('like', 'love', 'fire', 'wow')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES school_updates_posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor_id TEXT,
    type TEXT NOT NULL CHECK (type IN ('follow', 'like', 'comment', 'mention', 'message', 'dept_join', 'group_message', 'admin_announcement', 'event_reminder', 'event_comment', 'gist_like', 'gist_comment', 'crush_like', 'crush_comment', 'market_order', 'market_offer', 'boost_update', 'artist_follow', 'artist_booking')),
    entity_id TEXT,
    message_text TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    organizer_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    location TEXT NOT NULL,
    dress_code TEXT NOT NULL DEFAULT '',
    event_date TEXT NOT NULL,
    event_time TEXT NOT NULL,
    event_at INTEGER NOT NULL,
    photo_url TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (organizer_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS event_rsvps (
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('going', 'interested', 'not_going')),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, user_id),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS event_comments (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS event_reminders_sent (
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, user_id),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS real_gist_posts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS real_gist_likes (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES real_gist_posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS real_gist_comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES real_gist_posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS marketplace_items (
    id TEXT PRIMARY KEY,
    seller_id TEXT NOT NULL,
    title TEXT NOT NULL,
    price_ngn INTEGER NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    location TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
    media_urls TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold')),
    reserved_for_user_id TEXT,
    boost_plan TEXT CHECK (boost_plan IN ('3_days', '7_days')),
    boost_expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reserved_for_user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS marketplace_orders (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    seller_id TEXT NOT NULL,
    order_type TEXT NOT NULL CHECK (order_type IN ('buy', 'offer')),
    offer_price INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (item_id) REFERENCES marketplace_items(id) ON DELETE CASCADE,
    FOREIGN KEY (buyer_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS marketplace_boost_requests (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    seller_id TEXT NOT NULL,
    plan TEXT NOT NULL CHECK (plan IN ('3_days', '7_days')),
    amount_ngn INTEGER NOT NULL,
    receipt_url TEXT,
    receipt_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    FOREIGN KEY (item_id) REFERENCES marketplace_items(id) ON DELETE CASCADE,
    FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bori_places (
    id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Bori Place',
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    photo_urls TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_visits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    department TEXT NOT NULL,
    level TEXT NOT NULL,
    visit_date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS crush_posts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    media_urls TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS crush_likes (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES crush_posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS crush_comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES crush_posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS anonymous_posts (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    reports_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS anonymous_post_reactions (
    post_id TEXT NOT NULL,
    voter_hash TEXT NOT NULL,
    emoji TEXT NOT NULL CHECK (emoji IN ('❤️', '😂', '😮', '😢', '🔥', '👀')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, voter_hash),
    FOREIGN KEY (post_id) REFERENCES anonymous_posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS anonymous_post_reports (
    post_id TEXT NOT NULL,
    voter_hash TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, voter_hash),
    FOREIGN KEY (post_id) REFERENCES anonymous_posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_statuses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
    media_url TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_status_views (
    status_id TEXT NOT NULL,
    viewer_id TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (status_id, viewer_id),
    FOREIGN KEY (status_id) REFERENCES user_statuses(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS artist_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    stage_name TEXT NOT NULL,
    category TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    cover_photo_url TEXT,
    portfolio_urls TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS artist_follows (
    artist_id TEXT NOT NULL,
    follower_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (artist_id, follower_id),
    FOREIGN KEY (artist_id) REFERENCES artist_profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS artist_bookings (
    id TEXT PRIMARY KEY,
    artist_id TEXT NOT NULL,
    artist_user_id TEXT NOT NULL,
    requester_id TEXT NOT NULL,
    booking_type TEXT NOT NULL DEFAULT 'book' CHECK (booking_type IN ('book', 'collab')),
    event_date TEXT NOT NULL DEFAULT '',
    budget_note TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (artist_id) REFERENCES artist_profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (artist_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS contact_messages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS server_keys (
    name TEXT PRIMARY KEY,
    secret TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_posts_user_created ON posts(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_likes_user_post ON likes(user_id, post_id);
  CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id, follower_id);
  CREATE INDEX IF NOT EXISTS idx_blocks_blocker ON blocks(blocker_id, blocked_id);
  CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id, blocker_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_messages_receiver_unread ON messages(receiver_id, is_read);
  CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_key, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_school_updates_created ON school_updates_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, is_read);
  CREATE INDEX IF NOT EXISTS idx_events_event_at ON events(event_at ASC);
  CREATE INDEX IF NOT EXISTS idx_event_comments_event ON event_comments(event_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_real_gist_created ON real_gist_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_real_gist_comments_post ON real_gist_comments(post_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_crush_posts_created ON crush_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_crush_comments_post ON crush_comments(post_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_anonymous_posts_created ON anonymous_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_marketplace_created ON marketplace_items(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_marketplace_status_created ON marketplace_items(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_marketplace_boost ON marketplace_items(boost_expires_at DESC);
  CREATE INDEX IF NOT EXISTS idx_marketplace_orders_item ON marketplace_orders(item_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_boost_requests_status ON marketplace_boost_requests(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_app_visits_date ON app_visits(visit_date, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_user_statuses_expires ON user_statuses(expires_at DESC, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_user_statuses_user ON user_statuses(user_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_artist_profiles_cat_created ON artist_profiles(category, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_artist_follows_artist ON artist_follows(artist_id, follower_id);
  CREATE INDEX IF NOT EXISTS idx_artist_follows_follower ON artist_follows(follower_id, artist_id);
  CREATE INDEX IF NOT EXISTS idx_artist_bookings_artist ON artist_bookings(artist_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_artist_bookings_requester ON artist_bookings(requester_id, created_at DESC);
`);

// Ensure existing users table has required columns
const userColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
const userColSet = new Set(userColumns.map((c) => c.name));
if (!userColSet.has('bio')) {
  db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
}
if (!userColSet.has('is_owner')) {
  db.exec('ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0');
}
if (!userColSet.has('department_unlocked')) {
  db.exec('ALTER TABLE users ADD COLUMN department_unlocked INTEGER NOT NULL DEFAULT 0');
}
if (!userColSet.has('theme')) {
  db.exec("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'light'");
}
if (!userColSet.has('last_seen_at')) {
  db.exec('ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0');
}
if (!userColSet.has('firebase_uid')) {
  db.exec('ALTER TABLE users ADD COLUMN firebase_uid TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid)');

// Ensure posts, comments, messages, and group_messages have media_urls column
const postColumns = db.prepare('PRAGMA table_info(posts)').all() as Array<{ name: string }>;
if (!new Set(postColumns.map((c) => c.name)).has('media_urls')) {
  db.exec('ALTER TABLE posts ADD COLUMN media_urls TEXT');
}

const commentColumns = db.prepare('PRAGMA table_info(comments)').all() as Array<{ name: string }>;
if (!new Set(commentColumns.map((c) => c.name)).has('media_urls')) {
  db.exec('ALTER TABLE comments ADD COLUMN media_urls TEXT');
}

const msgColumns = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
const msgColSet = new Set(msgColumns.map((c) => c.name));
if (!msgColSet.has('type')) {
  db.exec("ALTER TABLE messages ADD COLUMN type TEXT NOT NULL DEFAULT 'text'");
}
if (!msgColSet.has('media_url')) {
  db.exec('ALTER TABLE messages ADD COLUMN media_url TEXT');
}
if (!msgColSet.has('media_urls')) {
  db.exec('ALTER TABLE messages ADD COLUMN media_urls TEXT');
}
if (!msgColSet.has('duration_seconds')) {
  db.exec('ALTER TABLE messages ADD COLUMN duration_seconds INTEGER');
}
if (!msgColSet.has('is_read')) {
  db.exec('ALTER TABLE messages ADD COLUMN is_read INTEGER NOT NULL DEFAULT 0');
}
if (!msgColSet.has('deleted_for_sender')) {
  db.exec('ALTER TABLE messages ADD COLUMN deleted_for_sender INTEGER NOT NULL DEFAULT 0');
}
if (!msgColSet.has('deleted_for_receiver')) {
  db.exec('ALTER TABLE messages ADD COLUMN deleted_for_receiver INTEGER NOT NULL DEFAULT 0');
}
if (!msgColSet.has('market_item_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN market_item_id TEXT');
}

const gmColumns = db.prepare('PRAGMA table_info(group_messages)').all() as Array<{ name: string }>;
if (!new Set(gmColumns.map((c) => c.name)).has('media_urls')) {
  db.exec('ALTER TABLE group_messages ADD COLUMN media_urls TEXT');
}

// Remove any old system voting announcement messages if present and migrate group_messages without 'system'
const groupMsgSql = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'group_messages'")
  .get() as { sql: string } | undefined;
if (groupMsgSql && groupMsgSql.sql.includes("'system'")) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN TRANSACTION;
    DELETE FROM group_messages WHERE type = 'system';
    CREATE TABLE group_messages_new (
      id TEXT PRIMARY KEY,
      group_key TEXT NOT NULL,
      department TEXT NOT NULL,
      level TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('text', 'voice', 'photo', 'video')),
      content TEXT NOT NULL DEFAULT '',
      media_url TEXT,
      media_urls TEXT,
      duration_seconds INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO group_messages_new (id, group_key, department, level, sender_id, type, content, media_url, media_urls, duration_seconds, created_at)
    SELECT id, group_key, department, level, sender_id, type, content, media_url, media_urls, duration_seconds, created_at FROM group_messages;
    DROP TABLE group_messages;
    ALTER TABLE group_messages_new RENAME TO group_messages;
    CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_key, created_at ASC);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

// Migrate notifications table CHECK constraint to remove 'vote' and include Events & Real Gist types
const notifTableSql = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifications'")
  .get() as { sql: string } | undefined;
if (
  notifTableSql &&
  (notifTableSql.sql.includes("'vote'") ||
    !notifTableSql.sql.includes("'event_reminder'") ||
    !notifTableSql.sql.includes("'market_order'") ||
    !notifTableSql.sql.includes("'crush_like'") ||
    !notifTableSql.sql.includes("'artist_follow'") ||
    !notifTableSql.sql.includes("'artist_booking'"))
) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN TRANSACTION;
    DELETE FROM notifications WHERE type = 'vote';
    CREATE TABLE notifications_new (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_id TEXT,
      type TEXT NOT NULL CHECK (type IN ('follow', 'like', 'comment', 'mention', 'message', 'dept_join', 'group_message', 'admin_announcement', 'event_reminder', 'event_comment', 'gist_like', 'gist_comment', 'crush_like', 'crush_comment', 'market_order', 'market_offer', 'boost_update', 'artist_follow', 'artist_booking')),
      entity_id TEXT,
      message_text TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO notifications_new (id, user_id, actor_id, type, entity_id, message_text, is_read, created_at)
    SELECT id, user_id, actor_id, type, entity_id, message_text, is_read, created_at FROM notifications;
    DROP TABLE notifications;
    ALTER TABLE notifications_new RENAME TO notifications;
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, is_read);
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

// Ensure department_level_groups has description & group_photo and drop obsolete voting columns if present
const dlgColumns = db
  .prepare('PRAGMA table_info(department_level_groups)')
  .all() as Array<{ name: string }>;
const dlgColSet = new Set(dlgColumns.map((c) => c.name));
if (!dlgColSet.has('description')) {
  db.exec("ALTER TABLE department_level_groups ADD COLUMN description TEXT NOT NULL DEFAULT ''");
}
if (!dlgColSet.has('group_photo')) {
  db.exec('ALTER TABLE department_level_groups ADD COLUMN group_photo TEXT');
}
if (dlgColSet.has('voting_started_at') || dlgColSet.has('admin_user_id')) {
  db.exec(`
    BEGIN TRANSACTION;
    CREATE TABLE department_level_groups_new (
      group_key TEXT PRIMARY KEY,
      department TEXT NOT NULL,
      level TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      group_photo TEXT,
      member_count INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO department_level_groups_new (group_key, department, level, name, description, group_photo, member_count)
    SELECT group_key, department, level, name, COALESCE(description, ''), group_photo, member_count FROM department_level_groups;
    DROP TABLE department_level_groups;
    ALTER TABLE department_level_groups_new RENAME TO department_level_groups;
    COMMIT;
  `);
}

// Ensure department_group_members has notifications_muted column
const dgmColumns = db
  .prepare('PRAGMA table_info(department_group_members)')
  .all() as Array<{ name: string }>;
if (!new Set(dgmColumns.map((c) => c.name)).has('notifications_muted')) {
  db.exec('ALTER TABLE department_group_members ADD COLUMN notifications_muted INTEGER NOT NULL DEFAULT 0');
}

// Initialize departmental & department+level group counters at 0 (no fake members)
const insertDeptStmt = db.prepare(
  'INSERT OR IGNORE INTO department_groups (department, member_count) VALUES (?, 0)',
);
const insertDeptLevelStmt = db.prepare(
  'INSERT OR IGNORE INTO department_level_groups (group_key, department, level, name, description, member_count) VALUES (?, ?, ?, ?, ?, 0)',
);

for (const dept of KENPOLY_DEPARTMENTS) {
  insertDeptStmt.run(dept);
  for (const level of KENPOLY_LEVELS) {
    insertDeptLevelStmt.run(
      makeGroupKey(dept, level),
      dept,
      level,
      makeGroupName(dept, level),
      makeDefaultGroupDescription(dept, level),
    );
  }
}

db.exec(`
  UPDATE department_level_groups
  SET description = 'Official departmental group for ' || department || ' - ' || level || ' students.'
  WHERE description = '' OR description IS NULL;
`);

// Initialize single real School Updates channel record
db.prepare(
  `INSERT OR IGNORE INTO school_updates_channel (id, name, description, channel_photo, updated_at)
   VALUES ('main', 'School Updates', 'Stay informed about what is happening at Kenpoly. Important school announcements and campus updates.', NULL, ?)`,
).run(Date.now());

// Backfill earliest real user as owner if users exist and none is owner yet
const existingOwner = db.prepare('SELECT id FROM users WHERE is_owner = 1 LIMIT 1').get();
if (!existingOwner) {
  const firstUser = db
    .prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1')
    .get() as { id: string } | undefined;
  if (firstUser) {
    db.prepare("UPDATE users SET is_owner = 1, bio = 'Owner of Kenpoly Society' WHERE id = ?").run(
      firstUser.id,
    );
  }
}

// Backfill any existing real users into their real departmental+level group if not yet recorded
db.exec(`
  INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at)
  SELECT id, department, level, created_at
  FROM users
  WHERE department_unlocked = 0;

  UPDATE department_groups
  SET member_count = (
    SELECT COUNT(*)
    FROM department_group_members m
    WHERE m.department = department_groups.department
  );

  UPDATE department_level_groups
  SET member_count = (
    SELECT COUNT(*)
    FROM department_group_members m
    WHERE m.department = department_level_groups.department
      AND m.level = department_level_groups.level
  );
`);
