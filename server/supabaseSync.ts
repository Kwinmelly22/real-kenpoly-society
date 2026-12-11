import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { KENPOLY_DEPARTMENTS, KENPOLY_LEVELS, isValidDepartment, isValidLevel } from '../src/constants/kenpoly.ts';
import { OWNER_BIO, hashPin, type PublicUser } from './auth.ts';
import { db, makeGroupKey, uploadsDir } from './db.ts';

const DEFAULT_SUPABASE_URL = 'https://pmztqxssbwuyclyptzns.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_jpyxHCYqX77YHNrYP5jurQ_h_a4WDGg';

function pickEnvValue(candidates: Array<string | undefined>, fallback: string): string {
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

export const SUPABASE_URL = pickEnvValue(
  [process.env.SUPABASE_URL, process.env.VITE_SUPABASE_URL],
  DEFAULT_SUPABASE_URL,
);

export const SUPABASE_KEY = pickEnvValue(
  [
    process.env.SUPABASE_ANON_KEY,
    process.env.VITE_SUPABASE_ANON_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  ],
  DEFAULT_SUPABASE_KEY,
);

export const supabaseServer = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export type SupabaseStorageBucket = 'avatars' | 'posts' | 'statuses' | 'marketplace' | 'chat-media';

export async function withServerTimeout<T>(
  promise: PromiseLike<T>,
  ms = 5000,
  label = 'Supabase request',
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function safeParseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((u): u is string => typeof u === 'string' && u.length > 0);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
      }
    } catch {
      return [];
    }
  }
  return [];
}

export async function uploadFileToSupabaseStorage(
  bucket: SupabaseStorageBucket,
  file: Express.Multer.File,
): Promise<string> {
  try {
    const buffer = await fs.promises.readFile(file.path);
    const objectName = file.filename;
    const { error } = await withServerTimeout(
      supabaseServer.storage.from(bucket).upload(objectName, buffer, {
        contentType: file.mimetype || 'application/octet-stream',
        upsert: true,
      }),
      12000,
      `storage.upload(${bucket})`,
    );

    if (error) {
      console.warn(`[Supabase Storage] ${bucket} upload fallback to local:`, error.message);
      return `/uploads/${file.filename}`;
    }

    const { data: pub } = supabaseServer.storage.from(bucket).getPublicUrl(objectName);
    if (pub?.publicUrl) {
      const resolved = path.resolve(file.path);
      if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
        fs.promises.unlink(resolved).catch(() => {});
      }
      return pub.publicUrl;
    }
  } catch (err) {
    console.warn(`[Supabase Storage] ${bucket} upload exception, keeping local:`, err);
  }
  return `/uploads/${file.filename}`;
}

export async function uploadFilesToSupabaseStorage(
  bucket: SupabaseStorageBucket,
  files: Express.Multer.File[],
): Promise<string[]> {
  return Promise.all(files.map((f) => uploadFileToSupabaseStorage(bucket, f)));
}

export async function removeSupabaseStorageUrl(url: string | null | undefined): Promise<void> {
  if (!url || !url.includes('/storage/v1/object/public/')) return;
  try {
    const marker = '/storage/v1/object/public/';
    const idx = url.indexOf(marker);
    if (idx < 0) return;
    const rest = url.slice(idx + marker.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) return;
    const bucket = rest.slice(0, slash);
    const objectPath = decodeURIComponent(rest.slice(slash + 1).split('?')[0]);
    if (!bucket || !objectPath) return;
    await withServerTimeout(supabaseServer.storage.from(bucket).remove([objectPath]), 4000);
  } catch {
    // Ignore cleanup errors
  }
}

export async function syncProfileToSupabase(userId: string): Promise<void> {
  try {
    const row = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, last_seen_at
         FROM users WHERE id = ?`,
      )
      .get(userId) as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          bio: string;
          is_owner: number;
          department_unlocked: number;
          theme: string;
          profile_photo: string | null;
          last_seen_at: number;
        }
      | undefined;
    if (!row) return;

    const fullPayload = {
      full_name: row.full_name,
      nickname: row.nickname,
      department: row.department,
      level: row.level,
      bio: row.is_owner === 1 ? OWNER_BIO : row.bio,
      profile_picture_url: row.profile_photo,
      is_owner: row.is_owner === 1,
      department_unlocked: row.department_unlocked === 1,
      theme: row.theme === 'dark' ? 'dark' : 'light',
      last_seen_at: row.last_seen_at || 0,
    };

    const { error } = await withServerTimeout(
      supabaseServer.from('profiles').update(fullPayload).eq('id', row.id),
      5000,
    );

    if (error) {
      // Fallback for older minimal profiles schema (before extra columns are added)
      await withServerTimeout(
        supabaseServer
          .from('profiles')
          .update({
            nickname: row.nickname,
            department: row.department,
            level: row.level,
          })
          .eq('id', row.id),
        5000,
      );
    }
  } catch {
    // Non-blocking sync
  }
}

export async function syncSessionToSupabase(
  tokenHash: string,
  userId: string,
  createdAt: number,
  expiresAt: number,
): Promise<void> {
  try {
    await withServerTimeout(
      supabaseServer.from('app_sessions').upsert(
        { token_hash: tokenHash, user_id: userId, created_at: createdAt, expires_at: expiresAt },
        { onConflict: 'token_hash' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function deleteSessionFromSupabase(tokenHash: string): Promise<void> {
  try {
    await withServerTimeout(
      supabaseServer.from('app_sessions').delete().eq('token_hash', tokenHash),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function restoreSessionFromSupabase(tokenHash: string): Promise<PublicUser | null> {
  try {
    const now = Date.now();
    const { data: sess, error: sErr } = await withServerTimeout(
      supabaseServer
        .from('app_sessions')
        .select('token_hash, user_id, created_at, expires_at')
        .eq('token_hash', tokenHash)
        .gt('expires_at', now)
        .maybeSingle(),
      5000,
    );

    if (sErr || !sess) return null;

    // Ensure user exists in SQLite (hydrate from Supabase profiles if missing after restart)
    let uRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
         FROM users WHERE id = ?`,
      )
      .get(sess.user_id) as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          bio: string;
          is_owner: number;
          department_unlocked: number;
          theme: string;
          profile_photo: string | null;
          created_at: number;
        }
      | undefined;

    if (!uRow) {
      const { data: sbProfile } = await withServerTimeout(
        supabaseServer.from('profiles').select('*').eq('id', sess.user_id).maybeSingle(),
        5000,
      );
      if (!sbProfile) return null;
      await upsertSqliteUserFromSupabaseProfile(sbProfile as Record<string, unknown>);
      uRow = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
           FROM users WHERE id = ?`,
        )
        .get(sess.user_id) as typeof uRow;
    }

    if (!uRow) return null;

    db.prepare(
      'INSERT OR IGNORE INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    ).run(sess.token_hash, sess.user_id, Number(sess.created_at), Number(sess.expires_at));

    const isOwner = uRow.is_owner === 1;
    return {
      id: uRow.id,
      fullName: uRow.full_name,
      nickname: uRow.nickname,
      department: uRow.department,
      level: uRow.level,
      bio: isOwner ? OWNER_BIO : uRow.bio,
      isOwner,
      departmentUnlocked: uRow.department_unlocked === 1,
      theme: uRow.theme === 'dark' ? 'dark' : 'light',
      profilePhoto: uRow.profile_photo,
      createdAt: uRow.created_at,
    };
  } catch {
    return null;
  }
}

export async function upsertSqliteUserFromSupabaseProfile(p: Record<string, unknown>): Promise<void> {
  const id = typeof p.id === 'string' ? p.id : '';
  const nickname = typeof p.nickname === 'string' ? p.nickname.trim() : '';
  if (!id || !nickname) return;

  const nicknameLower = nickname.toLowerCase();
  const fullName =
    typeof p.full_name === 'string' && p.full_name.trim().length >= 2
      ? p.full_name.trim()
      : nickname;
  const dept =
    typeof p.department === 'string' && isValidDepartment(p.department)
      ? p.department
      : KENPOLY_DEPARTMENTS[0];
  const level =
    typeof p.level === 'string' && isValidLevel(p.level) ? p.level : KENPOLY_LEVELS[0];
  const pinStr = typeof p.pin === 'string' && /^\d{6,12}$/.test(p.pin) ? p.pin : '000000';
  const pinHash = hashPin(pinStr);
  const profilePhoto =
    typeof p.profile_picture_url === 'string' && p.profile_picture_url
      ? p.profile_picture_url
      : null;
  const isOwnerFlag = Boolean(p.is_owner) ? 1 : 0;
  const deptUnlocked = Boolean(p.department_unlocked) ? 1 : 0;
  const theme = p.theme === 'dark' ? 'dark' : 'light';
  const parsedCreated =
    typeof p.created_at === 'string' ? Date.parse(p.created_at) : Number(p.created_at);
  const createdAt = Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : Date.now();
  const bio =
    isOwnerFlag === 1
      ? OWNER_BIO
      : typeof p.bio === 'string'
        ? p.bio
        : '';

  const existing = db.prepare('SELECT id, profile_photo, full_name, bio, is_owner FROM users WHERE id = ?').get(id) as
    | { id: string; profile_photo: string | null; full_name: string; bio: string; is_owner: number }
    | undefined;

  if (!existing) {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    const finalIsOwner = isOwnerFlag === 1 || countRow.count === 0 ? 1 : 0;
    const finalBio = finalIsOwner === 1 ? OWNER_BIO : bio;
    try {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        fullName,
        nickname,
        nicknameLower,
        dept,
        level,
        finalBio,
        finalIsOwner,
        deptUnlocked,
        theme,
        pinHash,
        profilePhoto,
        createdAt,
      );
      if (deptUnlocked === 0) {
        db.prepare(
          'INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
        ).run(id, dept, level, createdAt);
      }
    } catch {
      // Ignore duplicate nickname conflict
    }
  } else {
    db.prepare(
      `UPDATE users SET
         full_name = COALESCE(NULLIF(?, ''), full_name),
         profile_photo = COALESCE(?, profile_photo),
         bio = CASE WHEN is_owner = 1 THEN bio ELSE COALESCE(NULLIF(?, ''), bio) END
       WHERE id = ?`,
    ).run(
      typeof p.full_name === 'string' ? p.full_name.trim() : '',
      profilePhoto,
      typeof p.bio === 'string' ? p.bio : '',
      id,
    );
  }
}

export async function syncPostToSupabase(postId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT id, user_id, type, caption, media_url, media_urls, created_at FROM posts WHERE id = ?')
      .get(postId) as
      | {
          id: string;
          user_id: string;
          type: 'text' | 'photo' | 'video';
          caption: string;
          media_url: string | null;
          media_urls: string | null;
          created_at: number;
        }
      | undefined;
    if (!row) return;
    const urls = safeParseJsonArray(row.media_urls);
    const primaryUrl = urls[0] ?? row.media_url ?? null;
    await withServerTimeout(
      supabaseServer.from('posts').upsert(
        {
          id: row.id,
          user_id: row.user_id,
          type: row.type,
          text: row.caption,
          caption: row.caption,
          image_url: row.type === 'photo' ? primaryUrl : null,
          video_url: row.type === 'video' ? primaryUrl : null,
          media_urls: urls.length > 0 ? urls : primaryUrl ? [primaryUrl] : [],
          created_at: row.created_at,
        },
        { onConflict: 'id' },
      ),
      5000,
    );
  } catch {
    // Non-blocking
  }
}

export async function deletePostFromSupabase(postId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('posts').delete().eq('id', postId), 4000);
  } catch {
    // Non-blocking
  }
}

export async function syncLikeToSupabase(postId: string, userId: string, liked: boolean): Promise<void> {
  try {
    if (liked) {
      await withServerTimeout(
        supabaseServer
          .from('post_likes')
          .upsert({ post_id: postId, user_id: userId, created_at: Date.now() }, { onConflict: 'post_id,user_id' }),
        4000,
      );
    } else {
      await withServerTimeout(
        supabaseServer.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId),
        4000,
      );
    }
  } catch {
    // Non-blocking
  }
}

export async function syncCommentToSupabase(commentId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT id, post_id, user_id, content, media_urls, created_at FROM comments WHERE id = ?')
      .get(commentId) as
      | {
          id: string;
          post_id: string;
          user_id: string;
          content: string;
          media_urls: string | null;
          created_at: number;
        }
      | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('post_comments').upsert(
        {
          id: row.id,
          post_id: row.post_id,
          user_id: row.user_id,
          content: row.content,
          media_urls: safeParseJsonArray(row.media_urls),
          created_at: row.created_at,
        },
        { onConflict: 'id' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncStatusToSupabase(statusId: string): Promise<void> {
  try {
    const row = db
      .prepare(
        'SELECT id, user_id, media_type, media_url, caption, created_at, expires_at FROM user_statuses WHERE id = ?',
      )
      .get(statusId) as
      | {
          id: string;
          user_id: string;
          media_type: 'photo' | 'video';
          media_url: string;
          caption: string;
          created_at: number;
          expires_at: number;
        }
      | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('statuses').upsert(row, { onConflict: 'id' }),
      5000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncStatusViewToSupabase(statusId: string, viewerId: string, viewedAt: number): Promise<void> {
  try {
    await withServerTimeout(
      supabaseServer
        .from('status_views')
        .upsert({ status_id: statusId, viewer_id: viewerId, viewed_at: viewedAt }, { onConflict: 'status_id,viewer_id' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function deleteStatusFromSupabase(statusId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('statuses').delete().eq('id', statusId), 4000);
  } catch {
    // Non-blocking
  }
}

export async function syncFollowToSupabase(followerId: string, followingId: string, following: boolean): Promise<void> {
  try {
    if (following) {
      await withServerTimeout(
        supabaseServer
          .from('follows')
          .upsert({ follower_id: followerId, following_id: followingId, created_at: Date.now() }, { onConflict: 'follower_id,following_id' }),
        4000,
      );
    } else {
      await withServerTimeout(
        supabaseServer.from('follows').delete().eq('follower_id', followerId).eq('following_id', followingId),
        4000,
      );
    }
  } catch {
    // Non-blocking
  }
}

export async function syncBlockToSupabase(blockerId: string, blockedId: string, blocked: boolean): Promise<void> {
  try {
    if (blocked) {
      await withServerTimeout(
        supabaseServer
          .from('blocks')
          .upsert({ blocker_id: blockerId, blocked_id: blockedId, created_at: Date.now() }, { onConflict: 'blocker_id,blocked_id' }),
        4000,
      );
    } else {
      await withServerTimeout(
        supabaseServer.from('blocks').delete().eq('blocker_id', blockerId).eq('blocked_id', blockedId),
        4000,
      );
    }
  } catch {
    // Non-blocking
  }
}

export async function syncNotificationToSupabase(row: {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: string;
  entity_id: string | null;
  message_text: string;
  is_read: boolean;
  created_at: number;
}): Promise<void> {
  try {
    await withServerTimeout(
      supabaseServer.from('notifications').upsert(row, { onConflict: 'id' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncMessageToSupabase(messageId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ?')
      .get(messageId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('messages').upsert(
        {
          id: row.id,
          sender_id: row.sender_id,
          receiver_id: row.receiver_id,
          type: row.type,
          content: row.content,
          media_url: row.media_url,
          media_urls: safeParseJsonArray(row.media_urls),
          duration_seconds: row.duration_seconds,
          market_item_id: row.market_item_id,
          is_read: Boolean(row.is_read),
          deleted_for_sender: Boolean(row.deleted_for_sender),
          deleted_for_receiver: Boolean(row.deleted_for_receiver),
          created_at: row.created_at,
        },
        { onConflict: 'id' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncGroupMessageToSupabase(messageId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM group_messages WHERE id = ?')
      .get(messageId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('group_messages').upsert(
        {
          id: row.id,
          group_key: row.group_key,
          department: row.department,
          level: row.level,
          sender_id: row.sender_id,
          type: row.type,
          content: row.content,
          media_url: row.media_url,
          media_urls: safeParseJsonArray(row.media_urls),
          duration_seconds: row.duration_seconds,
          created_at: row.created_at,
        },
        { onConflict: 'id' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncGroupMetaToSupabase(groupKey: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM department_level_groups WHERE group_key = ?')
      .get(groupKey) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('department_level_groups').upsert(row, { onConflict: 'group_key' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncGroupMembershipToSupabase(userId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT user_id, department, level, notifications_muted, joined_at FROM department_group_members WHERE user_id = ?')
      .get(userId) as
      | { user_id: string; department: string; level: string; notifications_muted: number; joined_at: number }
      | undefined;
    if (!row) {
      await withServerTimeout(
        supabaseServer.from('department_group_members').delete().eq('user_id', userId),
        4000,
      );
      return;
    }
    await withServerTimeout(
      supabaseServer.from('department_group_members').upsert(
        {
          user_id: row.user_id,
          department: row.department,
          level: row.level,
          notifications_muted: Boolean(row.notifications_muted),
          joined_at: row.joined_at,
        },
        { onConflict: 'user_id' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncMarketplaceItemToSupabase(itemId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM marketplace_items WHERE id = ?')
      .get(itemId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('marketplace_items').upsert(
        {
          ...row,
          media_urls: safeParseJsonArray(row.media_urls),
        },
        { onConflict: 'id' },
      ),
      5000,
    );
  } catch {
    // Non-blocking
  }
}

export async function deleteMarketplaceItemFromSupabase(itemId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('marketplace_items').delete().eq('id', itemId), 4000);
  } catch {
    // Non-blocking
  }
}

export async function syncBoostRequestToSupabase(requestId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM marketplace_boost_requests WHERE id = ?')
      .get(requestId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('marketplace_boost_requests').upsert(row, { onConflict: 'id' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncMarketplaceOrderToSupabase(orderId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT id, item_id, buyer_id, seller_id, order_type, offer_price, note, status, created_at, updated_at FROM marketplace_orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('marketplace_orders').upsert(row, { onConflict: 'id' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncSchoolUpdatesChannelToSupabase(): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM school_updates_channel WHERE id = ?')
      .get('main') as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('school_updates_channel').upsert(row, { onConflict: 'id' }),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function syncSchoolUpdatePostToSupabase(postId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM school_updates_posts WHERE id = ?')
      .get(postId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(
      supabaseServer.from('school_updates_posts').upsert(
        {
          id: row.id,
          author_id: row.author_id,
          type: row.type,
          content: row.content || '',
          caption: row.content || '',
          media_url: row.media_url,
          media_urls: safeParseJsonArray(row.media_urls),
          created_at: row.created_at,
        },
        { onConflict: 'id' },
      ),
      4000,
    );
  } catch {
    // Non-blocking
  }
}

export async function deleteSchoolUpdatePostFromSupabase(postId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('school_updates_posts').delete().eq('id', postId), 4000);
  } catch {
    // Non-blocking
  }
}

export async function syncEventToSupabase(eventId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT id, organizer_id, title, description, location, dress_code, event_date, event_time, event_at, photo_url, created_at FROM events WHERE id = ?')
      .get(eventId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(supabaseServer.from('events').upsert(row, { onConflict: 'id' }), 4000);
  } catch {
    // Non-blocking
  }
}

export async function deleteEventFromSupabase(eventId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('events').delete().eq('id', eventId), 4000);
  } catch {
    // Non-blocking
  }
}

export async function syncRealGistPostToSupabase(postId: string): Promise<void> {
  try {
    const row = db
      .prepare('SELECT * FROM real_gist_posts WHERE id = ?')
      .get(postId) as Record<string, unknown> | undefined;
    if (!row) return;
    await withServerTimeout(supabaseServer.from('real_gist_posts').upsert(row, { onConflict: 'id' }), 4000);
  } catch {
    // Non-blocking
  }
}

export async function deleteRealGistPostFromSupabase(postId: string): Promise<void> {
  try {
    await withServerTimeout(supabaseServer.from('real_gist_posts').delete().eq('id', postId), 4000);
  } catch {
    // Non-blocking
  }
}

function isSupabaseMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(
      error.message &&
        (error.message.includes('Could not find the table') || error.message.includes('does not exist')),
    )
  );
}

let lastArtistSyncAt = 0;
let lastArtistTablesMissing = false;

export async function syncArtistProfileToSupabase(artistId: string): Promise<{
  ok: boolean;
  tableMissing: boolean;
  error?: string;
}> {
  try {
    const row = db
      .prepare('SELECT * FROM artist_profiles WHERE id = ?')
      .get(artistId) as Record<string, unknown> | undefined;
    if (!row) return { ok: false, tableMissing: false };
    const { error } = await withServerTimeout(
      supabaseServer.from('artist_profiles').upsert(
        {
          id: row.id,
          user_id: row.user_id,
          stage_name: row.stage_name,
          category: row.category,
          bio: row.bio || '',
          location: row.location || '',
          cover_photo_url: row.cover_photo_url || null,
          portfolio_urls: safeParseJsonArray(row.portfolio_urls),
          created_at: row.created_at,
          updated_at: row.updated_at,
        },
        { onConflict: 'id' },
      ),
      6000,
    );
    if (error) {
      const missing = isSupabaseMissingTable(error);
      if (missing) lastArtistTablesMissing = true;
      return { ok: false, tableMissing: missing, error: error.message };
    }
    lastArtistTablesMissing = false;
    return { ok: true, tableMissing: false };
  } catch (err) {
    return { ok: false, tableMissing: false, error: err instanceof Error ? err.message : 'Sync failed' };
  }
}

export async function syncArtistFollowToSupabase(
  artistId: string,
  followerId: string,
  following: boolean,
  createdAt = Date.now(),
): Promise<{ ok: boolean; tableMissing: boolean }> {
  try {
    if (following) {
      const { error } = await withServerTimeout(
        supabaseServer.from('artist_follows').upsert(
          { artist_id: artistId, follower_id: followerId, created_at: createdAt },
          { onConflict: 'artist_id,follower_id' },
        ),
        5000,
      );
      if (error) {
        return { ok: false, tableMissing: isSupabaseMissingTable(error) };
      }
      return { ok: true, tableMissing: false };
    } else {
      const { error } = await withServerTimeout(
        supabaseServer
          .from('artist_follows')
          .delete()
          .eq('artist_id', artistId)
          .eq('follower_id', followerId),
        5000,
      );
      if (error) {
        return { ok: false, tableMissing: isSupabaseMissingTable(error) };
      }
      return { ok: true, tableMissing: false };
    }
  } catch {
    return { ok: false, tableMissing: false };
  }
}

export async function syncArtistBookingToSupabase(bookingId: string): Promise<{
  ok: boolean;
  tableMissing: boolean;
}> {
  try {
    const row = db
      .prepare('SELECT * FROM artist_bookings WHERE id = ?')
      .get(bookingId) as Record<string, unknown> | undefined;
    if (!row) return { ok: false, tableMissing: false };
    const { error } = await withServerTimeout(
      supabaseServer.from('artist_bookings').upsert(
        {
          id: row.id,
          artist_id: row.artist_id,
          artist_user_id: row.artist_user_id,
          requester_id: row.requester_id,
          booking_type: row.booking_type || 'book',
          event_date: row.event_date || '',
          budget_note: row.budget_note || '',
          message: row.message || '',
          status: row.status || 'pending',
          created_at: row.created_at,
          updated_at: row.updated_at,
        },
        { onConflict: 'id' },
      ),
      6000,
    );
    if (error) {
      return { ok: false, tableMissing: isSupabaseMissingTable(error) };
    }
    return { ok: true, tableMissing: false };
  } catch {
    return { ok: false, tableMissing: false };
  }
}

function upsertArtistRowsIntoSqlite(
  profiles: Array<Record<string, unknown>>,
  follows: Array<Record<string, unknown>>,
  bookings: Array<Record<string, unknown>>,
) {
  for (const ap of profiles) {
    try {
      const urls = safeParseJsonArray(ap.portfolio_urls);
      const cover = ap.cover_photo_url ? String(ap.cover_photo_url) : urls[0] || null;
      db.prepare(
        `INSERT INTO artist_profiles (id, user_id, stage_name, category, bio, location, cover_photo_url, portfolio_urls, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           stage_name = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.stage_name ELSE artist_profiles.stage_name END,
           category = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.category ELSE artist_profiles.category END,
           bio = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.bio ELSE artist_profiles.bio END,
           location = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.location ELSE artist_profiles.location END,
           cover_photo_url = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.cover_photo_url ELSE artist_profiles.cover_photo_url END,
           portfolio_urls = CASE WHEN excluded.updated_at >= artist_profiles.updated_at THEN excluded.portfolio_urls ELSE artist_profiles.portfolio_urls END,
           updated_at = MAX(artist_profiles.updated_at, excluded.updated_at)`,
      ).run(
        String(ap.id),
        String(ap.user_id),
        String(ap.stage_name || ''),
        String(ap.category || 'Music'),
        String(ap.bio || ''),
        String(ap.location || ''),
        cover,
        JSON.stringify(urls),
        Number(ap.created_at || Date.now()),
        Number(ap.updated_at || ap.created_at || Date.now()),
      );
    } catch {}
  }

  for (const af of follows) {
    try {
      db.prepare(
        'INSERT OR IGNORE INTO artist_follows (artist_id, follower_id, created_at) VALUES (?, ?, ?)',
      ).run(String(af.artist_id), String(af.follower_id), Number(af.created_at || Date.now()));
    } catch {}
  }

  for (const ab of bookings) {
    try {
      db.prepare(
        `INSERT INTO artist_bookings (id, artist_id, artist_user_id, requester_id, booking_type, event_date, budget_note, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = CASE WHEN excluded.updated_at >= artist_bookings.updated_at THEN excluded.status ELSE artist_bookings.status END,
           updated_at = MAX(artist_bookings.updated_at, excluded.updated_at)`,
      ).run(
        String(ab.id),
        String(ab.artist_id),
        String(ab.artist_user_id),
        String(ab.requester_id),
        String(ab.booking_type || 'book'),
        String(ab.event_date || ''),
        String(ab.budget_note || ''),
        String(ab.message || ''),
        String(ab.status || 'pending'),
        Number(ab.created_at || Date.now()),
        Number(ab.updated_at || ab.created_at || Date.now()),
      );
    } catch {}
  }
}

export async function refreshArtistsFromSupabase(force = false): Promise<{
  tablesMissing: boolean;
}> {
  const now = Date.now();
  if (!force && now - lastArtistSyncAt < 15_000) {
    return { tablesMissing: lastArtistTablesMissing };
  }
  lastArtistSyncAt = now;
  try {
    const [apRes, afRes, abRes] = await Promise.all([
      withServerTimeout(
        supabaseServer.from('artist_profiles').select('*').order('created_at', { ascending: false }).limit(500),
        4500,
      ),
      withServerTimeout(supabaseServer.from('artist_follows').select('*').limit(2000), 4500),
      withServerTimeout(
        supabaseServer.from('artist_bookings').select('*').order('created_at', { ascending: false }).limit(1000),
        4500,
      ),
    ]);

    const firstError = apRes.error || afRes.error || abRes.error;
    if (firstError && isSupabaseMissingTable(firstError)) {
      lastArtistTablesMissing = true;
      return { tablesMissing: true };
    }
    if (!firstError) {
      lastArtistTablesMissing = false;
    }

    upsertArtistRowsIntoSqlite(
      Array.isArray(apRes.data) ? (apRes.data as Array<Record<string, unknown>>) : [],
      Array.isArray(afRes.data) ? (afRes.data as Array<Record<string, unknown>>) : [],
      Array.isArray(abRes.data) ? (abRes.data as Array<Record<string, unknown>>) : [],
    );
  } catch {
    // Non-blocking fallback to SQLite cache
  }
  return { tablesMissing: lastArtistTablesMissing };
}

export async function hydrateAllFromSupabase(): Promise<void> {
  try {
    const { data: profiles } = await withServerTimeout(
      supabaseServer.from('profiles').select('*').limit(500),
      5000,
    );
    if (Array.isArray(profiles)) {
      for (const p of profiles) {
        await upsertSqliteUserFromSupabaseProfile(p as Record<string, unknown>);
      }
    }

    // Hydrate remaining tables in parallel with 5s timeouts (gracefully skips tables not yet created)
    const now = Date.now();
    const results = await Promise.allSettled([
      withServerTimeout(supabaseServer.from('app_sessions').select('*').gt('expires_at', now), 5000),
      withServerTimeout(supabaseServer.from('posts').select('*').order('created_at', { ascending: false }).limit(250), 5000),
      withServerTimeout(supabaseServer.from('post_likes').select('*').limit(1000), 5000),
      withServerTimeout(supabaseServer.from('post_comments').select('*').limit(1000), 5000),
      withServerTimeout(supabaseServer.from('statuses').select('*').gt('expires_at', now), 5000),
      withServerTimeout(supabaseServer.from('status_views').select('*').limit(1000), 5000),
      withServerTimeout(supabaseServer.from('follows').select('*').limit(1000), 5000),
      withServerTimeout(supabaseServer.from('marketplace_items').select('*').limit(300), 5000),
      withServerTimeout(supabaseServer.from('marketplace_boost_requests').select('*').limit(300), 5000),
      withServerTimeout(supabaseServer.from('messages').select('*').order('created_at', { ascending: true }).limit(1000), 5000),
      withServerTimeout(supabaseServer.from('department_level_groups').select('*').limit(500), 5000),
      withServerTimeout(supabaseServer.from('department_group_members').select('*').limit(1000), 5000),
      withServerTimeout(supabaseServer.from('group_messages').select('*').order('created_at', { ascending: true }).limit(500), 5000),
      withServerTimeout(supabaseServer.from('notifications').select('*').order('created_at', { ascending: false }).limit(500), 5000),
      withServerTimeout(supabaseServer.from('marketplace_orders').select('*').limit(500), 5000),
      withServerTimeout(supabaseServer.from('school_updates_channel').select('*').limit(10), 5000),
      withServerTimeout(supabaseServer.from('school_updates_posts').select('*').order('created_at', { ascending: false }).limit(200), 5000),
      withServerTimeout(supabaseServer.from('events').select('*').limit(200), 5000),
      withServerTimeout(supabaseServer.from('real_gist_posts').select('*').order('created_at', { ascending: false }).limit(200), 5000),
      withServerTimeout(supabaseServer.from('blocks').select('*').limit(500), 5000),
      withServerTimeout(supabaseServer.from('artist_profiles').select('*').limit(500), 5000),
      withServerTimeout(supabaseServer.from('artist_follows').select('*').limit(2000), 5000),
      withServerTimeout(supabaseServer.from('artist_bookings').select('*').limit(1000), 5000),
    ]);

    const getRows = (idx: number) => {
      const r = results[idx];
      if (r?.status === 'fulfilled' && Array.isArray(r.value?.data)) {
        return r.value.data as Array<Record<string, unknown>>;
      }
      return [];
    };

    for (const s of getRows(0)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        ).run(String(s.token_hash), String(s.user_id), Number(s.created_at), Number(s.expires_at));
      } catch {}
    }

    for (const post of getRows(1)) {
      try {
        const urls = safeParseJsonArray(post.media_urls);
        const single =
          (typeof post.image_url === 'string' && post.image_url) ||
          (typeof post.video_url === 'string' && post.video_url) ||
          urls[0] ||
          null;
        const caption =
          typeof post.caption === 'string' && post.caption
            ? post.caption
            : typeof post.text === 'string'
              ? post.text
              : '';
        db.prepare(
          `INSERT OR IGNORE INTO posts (id, user_id, type, caption, media_url, media_urls, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(post.id),
          String(post.user_id),
          String(post.type || 'text'),
          caption,
          single,
          JSON.stringify(urls.length > 0 ? urls : single ? [single] : []),
          Number(post.created_at),
        );
      } catch {}
    }

    for (const lk of getRows(2)) {
      try {
        db.prepare('INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
          String(lk.post_id),
          String(lk.user_id),
          Number(lk.created_at),
        );
      } catch {}
    }

    for (const cm of getRows(3)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO comments (id, post_id, user_id, content, media_urls, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(
          String(cm.id),
          String(cm.post_id),
          String(cm.user_id),
          String(cm.content || ''),
          JSON.stringify(safeParseJsonArray(cm.media_urls)),
          Number(cm.created_at),
        );
      } catch {}
    }

    for (const st of getRows(4)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO user_statuses (id, user_id, media_type, media_url, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(
          String(st.id),
          String(st.user_id),
          String(st.media_type),
          String(st.media_url),
          String(st.caption || ''),
          Number(st.created_at),
          Number(st.expires_at),
        );
      } catch {}
    }

    for (const sv of getRows(5)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO user_status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)',
        ).run(String(sv.status_id), String(sv.viewer_id), Number(sv.viewed_at));
      } catch {}
    }

    for (const f of getRows(6)) {
      try {
        db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
          String(f.follower_id),
          String(f.following_id),
          Number(f.created_at),
        );
      } catch {}
    }

    for (const m of getRows(7)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO marketplace_items (
             id, seller_id, title, price_ngn, category, description, location,
             media_type, media_urls, status, reserved_for_user_id, boost_plan, boost_expires_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(m.id),
          String(m.seller_id),
          String(m.title),
          Number(m.price_ngn),
          String(m.category),
          String(m.description),
          String(m.location),
          String(m.media_type),
          JSON.stringify(safeParseJsonArray(m.media_urls)),
          String(m.status || 'available'),
          m.reserved_for_user_id ? String(m.reserved_for_user_id) : null,
          m.boost_plan ? String(m.boost_plan) : null,
          m.boost_expires_at ? Number(m.boost_expires_at) : null,
          Number(m.created_at),
          Number(m.updated_at || m.created_at),
        );
      } catch {}
    }

    for (const br of getRows(8)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO marketplace_boost_requests (id, item_id, seller_id, plan, amount_ngn, receipt_url, receipt_note, status, created_at, reviewed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(br.id),
          String(br.item_id),
          String(br.seller_id),
          String(br.plan),
          Number(br.amount_ngn),
          br.receipt_url ? String(br.receipt_url) : null,
          br.receipt_note ? String(br.receipt_note) : null,
          String(br.status || 'pending'),
          Number(br.created_at),
          br.reviewed_at ? Number(br.reviewed_at) : null,
        );
      } catch {}
    }

    for (const msg of getRows(9)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(msg.id),
          String(msg.sender_id),
          String(msg.receiver_id),
          String(msg.type || 'text'),
          String(msg.content || ''),
          msg.media_url ? String(msg.media_url) : null,
          JSON.stringify(safeParseJsonArray(msg.media_urls)),
          msg.duration_seconds !== null && msg.duration_seconds !== undefined
            ? Number(msg.duration_seconds)
            : null,
          msg.market_item_id ? String(msg.market_item_id) : null,
          msg.is_read ? 1 : 0,
          msg.deleted_for_sender ? 1 : 0,
          msg.deleted_for_receiver ? 1 : 0,
          Number(msg.created_at),
        );
      } catch {}
    }

    for (const grp of getRows(10)) {
      try {
        db.prepare(
          `UPDATE department_level_groups
           SET name = COALESCE(NULLIF(?, ''), name),
               description = COALESCE(NULLIF(?, ''), description),
               group_photo = COALESCE(?, group_photo)
           WHERE group_key = ?`,
        ).run(
          String(grp.name || ''),
          String(grp.description || ''),
          grp.group_photo ? String(grp.group_photo) : null,
          String(grp.group_key),
        );
      } catch {}
    }

    for (const mem of getRows(11)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO department_group_members (user_id, department, level, notifications_muted, joined_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(
          String(mem.user_id),
          String(mem.department),
          String(mem.level),
          mem.notifications_muted ? 1 : 0,
          Number(mem.joined_at),
        );
      } catch {}
    }

    for (const gm of getRows(12)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO group_messages (id, group_key, department, level, sender_id, type, content, media_url, media_urls, duration_seconds, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(gm.id),
          String(gm.group_key || makeGroupKey(String(gm.department), String(gm.level))),
          String(gm.department),
          String(gm.level),
          String(gm.sender_id),
          String(gm.type || 'text'),
          String(gm.content || ''),
          gm.media_url ? String(gm.media_url) : null,
          JSON.stringify(safeParseJsonArray(gm.media_urls)),
          gm.duration_seconds !== null && gm.duration_seconds !== undefined
            ? Number(gm.duration_seconds)
            : null,
          Number(gm.created_at),
        );
      } catch {}
    }

    for (const n of getRows(13)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO notifications (id, user_id, actor_id, type, entity_id, message_text, is_read, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(n.id),
          String(n.user_id),
          n.actor_id ? String(n.actor_id) : null,
          String(n.type),
          n.entity_id ? String(n.entity_id) : null,
          String(n.message_text),
          n.is_read ? 1 : 0,
          Number(n.created_at),
        );
      } catch {}
    }

    for (const o of getRows(14)) {
      try {
        db.prepare(
          `INSERT OR IGNORE INTO marketplace_orders (id, item_id, buyer_id, seller_id, order_type, offer_price, note, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(o.id),
          String(o.item_id),
          String(o.buyer_id),
          String(o.seller_id),
          String(o.order_type || 'buy'),
          Number(o.offer_price || 0),
          String(o.note || ''),
          String(o.status || 'pending'),
          Number(o.created_at),
          Number(o.updated_at || o.created_at),
        );
      } catch {}
    }

    for (const ch of getRows(15)) {
      try {
        db.prepare(
          `UPDATE school_updates_channel
           SET description = COALESCE(NULLIF(?, ''), description),
               channel_photo = COALESCE(?, channel_photo),
               updated_at = COALESCE(?, updated_at)
           WHERE id = ?`,
        ).run(
          String(ch.description || ''),
          ch.channel_photo ? String(ch.channel_photo) : null,
          Number(ch.updated_at || Date.now()),
          String(ch.id || 'main'),
        );
      } catch {}
    }

    for (const sp of getRows(16)) {
      try {
        const urls = safeParseJsonArray(sp.media_urls);
        const content =
          typeof sp.content === 'string' && sp.content
            ? sp.content
            : typeof sp.caption === 'string'
              ? sp.caption
              : '';
        db.prepare(
          `INSERT OR IGNORE INTO school_updates_posts (id, author_id, type, content, media_url, media_urls, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(sp.id),
          String(sp.author_id),
          String(sp.type || 'text'),
          content,
          sp.media_url ? String(sp.media_url) : urls[0] || null,
          JSON.stringify(urls),
          Number(sp.created_at),
        );
      } catch {}
    }

    for (const ev of getRows(17)) {
      try {
        const eventDate = String(ev.event_date || '');
        const eventTime = String(ev.event_time || '12:00');
        const parsedAt = Number(ev.event_at) || new Date(`${eventDate}T${eventTime}:00`).getTime() || Date.now();
        db.prepare(
          `INSERT OR IGNORE INTO events (id, organizer_id, title, description, location, dress_code, event_date, event_time, event_at, photo_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(ev.id),
          String(ev.organizer_id),
          String(ev.title),
          String(ev.description || ''),
          String(ev.location || ''),
          String(ev.dress_code || ''),
          eventDate,
          eventTime,
          parsedAt,
          String(ev.photo_url || ''),
          Number(ev.created_at),
        );
      } catch {}
    }

    for (const rg of getRows(18)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO real_gist_posts (id, user_id, content, created_at) VALUES (?, ?, ?, ?)',
        ).run(String(rg.id), String(rg.user_id), String(rg.content), Number(rg.created_at));
      } catch {}
    }

    for (const blk of getRows(19)) {
      try {
        db.prepare(
          'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
        ).run(String(blk.blocker_id), String(blk.blocked_id), Number(blk.created_at));
      } catch {}
    }

    upsertArtistRowsIntoSqlite(getRows(20), getRows(21), getRows(22));

    // Recompute group member counts cleanly
    db.exec(`
      UPDATE department_groups
      SET member_count = (
        SELECT COUNT(*) FROM department_group_members m WHERE m.department = department_groups.department
      );
      UPDATE department_level_groups
      SET member_count = (
        SELECT COUNT(*) FROM department_group_members m WHERE m.department = department_level_groups.department AND m.level = department_level_groups.level
      );
    `);
  } catch (err) {
    console.warn('[Supabase Hydration] Continuing with local cache:', err);
  }
}

async function checkPublicBucketExists(bucket: SupabaseStorageBucket): Promise<{
  exists: boolean;
  networkError: boolean;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(
      `${SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/${encodeURIComponent(bucket)}/__health_probe__`,
      {
        method: 'GET',
        signal: controller.signal,
      },
    );
    if (res.ok) {
      return { exists: true, networkError: false };
    }
    const body = (await res.json().catch(() => ({}))) as {
      code?: string;
      error?: string;
      message?: string;
    };
    const msg = `${body.code || ''} ${body.error || ''} ${body.message || ''}`.toLowerCase();
    if (msg.includes('nosuchbucket') || msg.includes('bucket not found')) {
      return { exists: false, networkError: false };
    }
    if (
      msg.includes('nosuchkey') ||
      msg.includes('object not found') ||
      res.status === 400 ||
      res.status === 404
    ) {
      return { exists: true, networkError: false };
    }
    return { exists: false, networkError: false };
  } catch {
    return { exists: false, networkError: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSupabaseSchemaHealth(): Promise<{
  connected: boolean;
  projectUrl: string;
  missingTables: string[];
  missingBuckets: string[];
}> {
  const tablesToCheck = [
    'profiles',
    'app_sessions',
    'posts',
    'post_likes',
    'post_comments',
    'statuses',
    'status_views',
    'follows',
    'notifications',
    'messages',
    'marketplace_items',
    'group_messages',
  ];
  const requiredBuckets: SupabaseStorageBucket[] = [
    'avatars',
    'posts',
    'statuses',
    'marketplace',
    'chat-media',
  ];

  const missingTables: string[] = [];
  let anyNetworkError = false;

  await Promise.all(
    tablesToCheck.map(async (tbl) => {
      try {
        const { error } = await withServerTimeout(
          supabaseServer.from(tbl).select('*', { count: 'exact', head: true }),
          15000,
        );
        if (error) {
          if (
            error.code === 'PGRST205' ||
            error.code === '42P01' ||
            error.message?.includes('does not exist') ||
            error.message?.includes('Could not find the table')
          ) {
            missingTables.push(tbl);
          }
        }
      } catch {
        anyNetworkError = true;
      }
    }),
  );

  const missingBuckets: string[] = [];
  const listedBucketNames = new Set<string>();
  try {
    const { data: buckets } = await withServerTimeout(supabaseServer.storage.listBuckets(), 15000);
    for (const b of buckets || []) {
      if (b.name) listedBucketNames.add(b.name);
      if (b.id) listedBucketNames.add(b.id);
    }
  } catch {
    // listBuckets() often returns empty or errors for anon/publishable keys; fall back to per-bucket public probes
  }

  await Promise.all(
    requiredBuckets.map(async (bucket) => {
      if (listedBucketNames.has(bucket)) return;
      const probe = await checkPublicBucketExists(bucket);
      if (probe.networkError) {
        anyNetworkError = true;
      } else if (!probe.exists) {
        missingBuckets.push(bucket);
      }
    }),
  );

  return {
    connected: !anyNetworkError,
    projectUrl: SUPABASE_URL,
    missingTables,
    missingBuckets,
  };
}
