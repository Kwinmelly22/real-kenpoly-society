import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import {
  isValidDepartment,
  isValidLevel,
  isValidNickname,
  isValidPin,
} from './src/constants/kenpoly.ts';
import {
  OWNER_BIO,
  createSession,
  deleteSession,
  extractBearerToken,
  getUserFromToken,
  hashPin,
  verifyPin,
  type PublicUser,
} from './server/auth.ts';
import {
  db,
  makeDefaultGroupDescription,
  makeGroupKey,
  makeGroupName,
  uploadsDir,
} from './server/db.ts';

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const MAX_POST_PHOTOS = 5;
const MAX_EXTRA_CHANNEL_ADMINS = 6;

interface AuthedRequest extends Request {
  user?: PublicUser;
  authToken?: string;
}

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

const AUDIO_MIME_TO_EXT: Record<string, string> = {
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
};

const ALL_MEDIA_MIME_TO_EXT: Record<string, string> = {
  ...IMAGE_MIME_TO_EXT,
  ...VIDEO_MIME_TO_EXT,
};

const ALL_CHAT_MEDIA_MIME_TO_EXT: Record<string, string> = {
  ...IMAGE_MIME_TO_EXT,
  ...VIDEO_MIME_TO_EXT,
  ...AUDIO_MIME_TO_EXT,
};

function getBaseMime(mimetype: string | undefined): string {
  if (!mimetype) return '';
  return mimetype.split(';')[0].trim().toLowerCase();
}

const profilePhotoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = IMAGE_MIME_TO_EXT[getBaseMime(file.mimetype)] || '.jpg';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_MIME_TO_EXT[getBaseMime(file.mimetype)]) {
      cb(null, true);
    } else {
      cb(new Error('Profile photo must be a JPG, PNG, WebP, or GIF image.'));
    }
  },
});

const postMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = ALL_MEDIA_MIME_TO_EXT[getBaseMime(file.mimetype)] || '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALL_MEDIA_MIME_TO_EXT[getBaseMime(file.mimetype)]) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Upload a photo (JPG, PNG, WebP, GIF) or video (MP4, WebM, MOV).'));
    }
  },
});

const chatMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = ALL_CHAT_MEDIA_MIME_TO_EXT[getBaseMime(file.mimetype)] || '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALL_CHAT_MEDIA_MIME_TO_EXT[getBaseMime(file.mimetype)]) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Unsupported file format. Upload a photo, video (MP4, WebM, MOV), or audio voice note.',
        ),
      );
    }
  },
});

function removeUploadedFile(file?: Express.Multer.File) {
  if (!file) return;
  const resolved = path.resolve(file.path);
  if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}

function getUploadedFiles(req: Request): Express.Multer.File[] {
  const files: Express.Multer.File[] = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    for (const arr of Object.values(req.files)) {
      if (Array.isArray(arr)) files.push(...arr);
    }
  }
  return files;
}

function removeUploadedFiles(files: Express.Multer.File[]) {
  for (const f of files) {
    removeUploadedFile(f);
  }
}

function removeMediaUrlFile(mediaUrl?: string | null) {
  if (!mediaUrl || !mediaUrl.startsWith('/uploads/')) return;
  const filename = mediaUrl.slice('/uploads/'.length);
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp|gif|mp4|webm|mov|ogg|m4a|mp3|wav)$/i.test(filename)) return;
  const resolved = path.resolve(uploadsDir, filename);
  if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}

function parseMediaUrls(mediaUrl: string | null, mediaUrlsJson?: string | null): string[] {
  if (mediaUrlsJson) {
    try {
      const parsed = JSON.parse(mediaUrlsJson);
      if (Array.isArray(parsed)) {
        const clean = parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
        if (clean.length > 0) return clean;
      }
    } catch {
      // Fallback to single media_url
    }
  }
  return mediaUrl ? [mediaUrl] : [];
}

function removeMediaUrlList(mediaUrl: string | null, mediaUrlsJson?: string | null) {
  const urls = new Set(parseMediaUrls(mediaUrl, mediaUrlsJson));
  if (mediaUrl) urls.add(mediaUrl);
  for (const url of urls) {
    removeMediaUrlFile(url);
  }
}

function validatePostMediaFiles(
  type: 'text' | 'photo' | 'video' | 'voice',
  files: Express.Multer.File[],
):
  | { ok: true; mediaUrl: string | null; mediaUrls: string[] }
  | { ok: false; error: string } {
  if (type === 'text') {
    if (files.length > 0) {
      return { ok: false, error: 'Text posts cannot contain uploaded media.' };
    }
    return { ok: true, mediaUrl: null, mediaUrls: [] };
  }

  const imageFiles = files.filter((f) => Boolean(IMAGE_MIME_TO_EXT[getBaseMime(f.mimetype)]));
  const videoFiles = files.filter((f) => Boolean(VIDEO_MIME_TO_EXT[getBaseMime(f.mimetype)]));
  const audioFiles = files.filter((f) => Boolean(AUDIO_MIME_TO_EXT[getBaseMime(f.mimetype)]));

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
    const urls = imageFiles.map((f) => `/uploads/${f.filename}`);
    return { ok: true, mediaUrl: urls[0], mediaUrls: urls };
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
    const url = `/uploads/${videoFiles[0].filename}`;
    return { ok: true, mediaUrl: url, mediaUrls: [url] };
  }

  // voice
  if (audioFiles.length !== 1 || files.length !== 1) {
    return { ok: false, error: 'Please record a valid voice note.' };
  }
  const url = `/uploads/${audioFiles[0].filename}`;
  return { ok: true, mediaUrl: url, mediaUrls: [url] };
}

function maybeMulter(middleware: RequestHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
      middleware(req, res, (err: unknown) => {
        if (err) {
          const message = err instanceof Error ? err.message : 'File upload failed.';
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
      return;
    }
    next();
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const user = getUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  req.user = user;
  req.authToken = token;
  next();
}

function hasBlocked(blockerId: string, blockedId: string): boolean {
  const row = db
    .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .get(blockerId, blockedId);
  return Boolean(row);
}

function isBlockedEitherWay(userA: string, userB: string): boolean {
  const row = db
    .prepare(
      'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
    )
    .get(userA, userB, userB, userA);
  return Boolean(row);
}

function getBlockedUserIdsFor(userId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT blocked_id AS other_id FROM blocks WHERE blocker_id = ?
       UNION
       SELECT blocker_id AS other_id FROM blocks WHERE blocked_id = ?`,
    )
    .all(userId, userId) as Array<{ other_id: string }>;
  return new Set(rows.map((r) => r.other_id));
}

function getDepartmentMemberCount(department: string, level: string): number {
  const groupKey = makeGroupKey(department, level);
  const row = db
    .prepare('SELECT member_count FROM department_level_groups WHERE group_key = ?')
    .get(groupKey) as { member_count: number } | undefined;
  return row ? row.member_count : 0;
}

type NotificationType =
  | 'follow'
  | 'like'
  | 'comment'
  | 'mention'
  | 'message'
  | 'dept_join'
  | 'group_message'
  | 'admin_announcement';

function createNotification(params: {
  userId: string;
  actorId: string | null;
  type: NotificationType;
  entityId?: string | null;
  messageText: string;
}) {
  const { userId, actorId, type, entityId = null, messageText } = params;
  if (actorId && actorId === userId) return;
  if (actorId && isBlockedEitherWay(userId, actorId)) return;

  db.prepare(
    `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message_text, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(crypto.randomUUID(), userId, actorId, type, entityId, messageText, Date.now());
}

function extractMentionNicknames(text: string): string[] {
  if (!text) return [];
  const matches = text.matchAll(/(?:^|\s)@([A-Za-z0-9._-]{2,30})/g);
  const unique = new Set<string>();
  for (const m of matches) {
    if (m[1]) unique.add(m[1].toLowerCase());
  }
  return Array.from(unique);
}

function notifyMentionedUsers(params: {
  text: string;
  actorId: string;
  postId: string;
  messageText: string;
  excludeUserIds?: string[];
}) {
  const nicknames = extractMentionNicknames(params.text);
  if (nicknames.length === 0) return;

  const excluded = new Set(params.excludeUserIds || []);
  excluded.add(params.actorId);

  const placeholders = nicknames.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT id FROM users WHERE nickname_lower IN (${placeholders})`)
    .all(...nicknames) as Array<{ id: string }>;

  for (const row of rows) {
    if (excluded.has(row.id)) continue;
    createNotification({
      userId: row.id,
      actorId: params.actorId,
      type: 'mention',
      entityId: params.postId,
      messageText: params.messageText,
    });
  }
}

function notifyDepartmentMembersOnJoin(params: {
  department: string;
  level: string;
  joiningUserId: string;
}) {
  const memberRows = db
    .prepare(
      'SELECT user_id FROM department_group_members WHERE department = ? AND level = ? AND user_id != ? AND notifications_muted = 0',
    )
    .all(params.department, params.level, params.joiningUserId) as Array<{ user_id: string }>;

  const groupKey = makeGroupKey(params.department, params.level);
  const groupName = makeGroupName(params.department, params.level);

  for (const member of memberRows) {
    createNotification({
      userId: member.user_id,
      actorId: params.joiningUserId,
      type: 'dept_join',
      entityId: groupKey,
      messageText: `joined ${groupName}`,
    });
  }
}

interface DepartmentLevelGroupRow {
  group_key: string;
  department: string;
  level: string;
  name: string;
  description: string;
  group_photo: string | null;
  member_count: number;
}

function getDepartmentGroupMeta(groupKey: string): DepartmentLevelGroupRow | undefined {
  return db
    .prepare(
      `SELECT group_key, department, level, name, description, group_photo, member_count
       FROM department_level_groups
       WHERE group_key = ?`,
    )
    .get(groupKey) as DepartmentLevelGroupRow | undefined;
}

function isSchoolUpdatesAdmin(user: { id: string; isOwner: boolean }): boolean {
  if (user.isOwner) return true;
  const row = db
    .prepare('SELECT 1 FROM school_updates_admins WHERE user_id = ?')
    .get(user.id);
  return Boolean(row);
}

function formatPublicUserRow(row: {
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
}): PublicUser {
  const isOwner = row.is_owner === 1;
  return {
    id: row.id,
    fullName: row.full_name,
    nickname: row.nickname,
    department: row.department,
    level: row.level,
    bio: isOwner ? OWNER_BIO : row.bio,
    isOwner,
    departmentUnlocked: row.department_unlocked === 1,
    theme: row.theme === 'dark' ? 'dark' : 'light',
    profilePhoto: row.profile_photo,
    createdAt: row.created_at,
  };
}

function hydratePosts(
  postRows: Array<{
    id: string;
    user_id: string;
    type: 'text' | 'photo' | 'video';
    caption: string;
    media_url: string | null;
    media_urls?: string | null;
    created_at: number;
    full_name: string;
    nickname: string;
    department: string;
    level: string;
    profile_photo: string | null;
    is_owner: number;
    likes_count: number;
    liked_by_me: number;
    comments_count: number;
  }>,
  blockedSet: Set<string>,
) {
  const visiblePosts = postRows.filter((p) => !blockedSet.has(p.user_id));
  const postIds = visiblePosts.map((p) => p.id);

  const commentsByPost = new Map<
    string,
    Array<{
      id: string;
      postId: string;
      userId: string;
      content: string;
      mediaUrls: string[];
      createdAt: number;
      author: {
        id: string;
        fullName: string;
        nickname: string;
        department: string;
        level: string;
        profilePhoto: string | null;
      };
    }>
  >();

  if (postIds.length > 0) {
    const placeholders = postIds.map(() => '?').join(', ');
    const commentRows = db
      .prepare(
        `SELECT c.id, c.post_id, c.user_id, c.content, c.media_urls, c.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.post_id IN (${placeholders})
         ORDER BY c.created_at ASC`,
      )
      .all(...postIds) as Array<{
      id: string;
      post_id: string;
      user_id: string;
      content: string;
      media_urls: string | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
    }>;

    for (const c of commentRows) {
      if (blockedSet.has(c.user_id)) continue;
      const list = commentsByPost.get(c.post_id) || [];
      list.push({
        id: c.id,
        postId: c.post_id,
        userId: c.user_id,
        content: c.content,
        mediaUrls: parseMediaUrls(null, c.media_urls),
        createdAt: c.created_at,
        author: {
          id: c.user_id,
          fullName: c.full_name,
          nickname: c.nickname,
          department: c.department,
          level: c.level,
          profilePhoto: c.profile_photo,
        },
      });
      commentsByPost.set(c.post_id, list);
    }
  }

  return visiblePosts.map((p) => {
    const comments = commentsByPost.get(p.id) || [];
    const mediaUrls = parseMediaUrls(p.media_url, p.media_urls);
    return {
      id: p.id,
      userId: p.user_id,
      type: p.type,
      caption: p.caption,
      mediaUrl: mediaUrls[0] ?? p.media_url ?? null,
      mediaUrls,
      createdAt: p.created_at,
      likesCount: p.likes_count,
      likedByMe: p.liked_by_me > 0,
      commentsCount: comments.length,
      comments,
      author: {
        id: p.user_id,
        fullName: p.full_name,
        nickname: p.nickname,
        department: p.department,
        level: p.level,
        profilePhoto: p.profile_photo,
        isOwner: p.is_owner === 1,
      },
    };
  });
}

// Lightweight rate-limit tracker for PIN sign-in attempts
const failedSignInAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILED_ATTEMPTS = 15;
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;

function checkSignInRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = failedSignInAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return true;
  }
  return entry.count < MAX_FAILED_ATTEMPTS;
}

function recordFailedSignIn(key: string) {
  const now = Date.now();
  const entry = failedSignInAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    failedSignInAttempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedSignIn(key: string) {
  failedSignInAttempts.delete(key);
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Safe static serving for user-uploaded avatars, posts, and chat media
  app.get('/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-f0-9-]{36}\.(jpg|png|webp|gif|mp4|webm|mov|ogg|m4a|mp3|wav)$/i.test(filename)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(uploadsDir, filename);
    if (!resolved.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.sendFile(resolved);
  });

  // Sign Up
  app.post('/api/auth/signup', maybeMulter(profilePhotoUpload.single('profilePhoto')), (req, res) => {
    const body = req.body ?? {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const nicknameRaw = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const department = body.department;
    const level = body.level;
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const confirmPin = typeof body.confirmPin === 'string' ? body.confirmPin : '';

    if (fullName.length < 2 || fullName.length > 80) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'Please enter your full name (2 to 80 characters).' });
      return;
    }

    if (/\s/.test(nicknameRaw)) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'Nickname cannot contain spaces.' });
      return;
    }

    if (!isValidNickname(nicknameRaw)) {
      removeUploadedFile(req.file);
      res.status(400).json({
        error: 'Nickname must be 2–30 characters using only letters, numbers, underscores, dots, or hyphens.',
      });
      return;
    }

    if (!isValidDepartment(department)) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'Please select a valid department.' });
      return;
    }

    if (!isValidLevel(level)) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'Please select a valid level.' });
      return;
    }

    if (!isValidPin(pin)) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'PIN must be exactly 4 digits.' });
      return;
    }

    if (pin !== confirmPin) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'PINs do not match.' });
      return;
    }

    const nicknameLower = nicknameRaw.toLowerCase();
    const existingUser = db
      .prepare('SELECT id FROM users WHERE nickname_lower = ?')
      .get(nicknameLower) as { id: string } | undefined;

    if (existingUser) {
      removeUploadedFile(req.file);
      res.status(409).json({ error: 'Nickname is already taken. Please choose another.' });
      return;
    }

    // First registered real account is designated app owner with automatic protected bio
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    const isOwner = countRow.count === 0 ? 1 : 0;
    const initialBio = isOwner ? OWNER_BIO : '';

    const userId = crypto.randomUUID();
    const pinHash = hashPin(pin);
    const profilePhotoUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const createdAt = Date.now();

    try {
      db.prepare(
        `INSERT INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'light', ?, ?, ?)`,
      ).run(
        userId,
        fullName,
        nicknameRaw,
        nicknameLower,
        department,
        level,
        initialBio,
        isOwner,
        pinHash,
        profilePhotoUrl,
        createdAt,
      );

      db.prepare(
        `INSERT INTO department_group_members (user_id, department, level, joined_at)
         VALUES (?, ?, ?, ?)`,
      ).run(userId, department, level, createdAt);

      db.prepare(
        'UPDATE department_groups SET member_count = member_count + 1 WHERE department = ?',
      ).run(department);

      db.prepare(
        'UPDATE department_level_groups SET member_count = member_count + 1 WHERE group_key = ?',
      ).run(makeGroupKey(department, level));

      notifyDepartmentMembersOnJoin({
        department,
        level,
        joiningUserId: userId,
      });
    } catch {
      removeUploadedFile(req.file);
      res.status(409).json({ error: 'Nickname is already taken. Please choose another.' });
      return;
    }

    res.status(201).json({
      message: 'Account created! Sign in with your nickname and PIN.',
    });
  });

  // Sign In
  app.post('/api/auth/signin', (req, res) => {
    const body = req.body ?? {};
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';

    if (!nickname || !pin) {
      res.status(400).json({ error: 'Nickname and 4-digit PIN are required.' });
      return;
    }

    const nicknameLower = nickname.toLowerCase();
    const rateKey = `${req.ip}:${nicknameLower}`;

    if (!checkSignInRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many failed attempts. Please wait a few minutes and try again.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at
         FROM users WHERE nickname_lower = ?`,
      )
      .get(nicknameLower) as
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
          pin_hash: string;
          profile_photo: string | null;
          created_at: number;
        }
      | undefined;

    if (!row || !isValidPin(pin) || !verifyPin(pin, row.pin_hash)) {
      recordFailedSignIn(rateKey);
      res.status(401).json({ error: 'Wrong nickname or PIN. Try again.' });
      return;
    }

    clearFailedSignIn(rateKey);
    const token = createSession(row.id);

    res.json({
      token,
      user: formatPublicUserRow(row),
    });
  });

  // Sign Out
  app.post('/api/auth/signout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) {
      deleteSession(req.authToken);
    }
    res.json({ ok: true });
  });

  // Current User
  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      user: req.user,
      departmentMemberCount: getDepartmentMemberCount(req.user!.department, req.user!.level),
    });
  });

  // Search Real Users by Full Name, Nickname, or Department
  app.get('/api/users/search', requireAuth, (req: AuthedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ users: [] });
      return;
    }

    const blockedSet = getBlockedUserIdsFor(req.user!.id);
    const pattern = `%${q.toLowerCase()}%`;

    const rows = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
         FROM users
         WHERE LOWER(full_name) LIKE ?
            OR LOWER(nickname) LIKE ?
            OR LOWER(department) LIKE ?
         ORDER BY full_name ASC
         LIMIT 30`,
      )
      .all(pattern, pattern, pattern) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      users: rows
        .filter((r) => !blockedSet.has(r.id))
        .map((r) => ({
          id: r.id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: r.is_owner === 1,
        })),
    });
  });

  // Explore (real non-blocked users and real non-blocked posts)
  app.get('/api/explore', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const userRows = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
         FROM users
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .all() as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    const postRows = db
      .prepare(
        `SELECT p.id, p.user_id, p.type, p.caption, p.media_url, p.media_urls, p.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
                (SELECT COUNT(*) FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked_by_me,
                (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
         FROM posts p
         JOIN users u ON u.id = p.user_id
         ORDER BY p.created_at DESC
         LIMIT 50`,
      )
      .all(currentUserId) as Array<{
      id: string;
      user_id: string;
      type: 'text' | 'photo' | 'video';
      caption: string;
      media_url: string | null;
      media_urls: string | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      likes_count: number;
      liked_by_me: number;
      comments_count: number;
    }>;

    res.json({
      users: userRows
        .filter((u) => !blockedSet.has(u.id))
        .map((u) => ({
          id: u.id,
          fullName: u.full_name,
          nickname: u.nickname,
          department: u.department,
          level: u.level,
          profilePhoto: u.profile_photo,
          isOwner: u.is_owner === 1,
        })),
      posts: hydratePosts(postRows, blockedSet),
    });
  });

  // Get User Profile + Posts
  app.get('/api/users/:id', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;

    const row = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, profile_photo, created_at
         FROM users WHERE id = ?`,
      )
      .get(targetId) as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          bio: string;
          is_owner: number;
          profile_photo: string | null;
          created_at: number;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (targetId !== currentUserId && hasBlocked(targetId, currentUserId)) {
      res.status(403).json({ error: 'You cannot view this profile.' });
      return;
    }

    const isBlockedByMe = targetId !== currentUserId && hasBlocked(currentUserId, targetId);

    const postsCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM posts WHERE user_id = ?')
      .get(targetId) as { count: number };
    const followersCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM follows WHERE following_id = ?')
      .get(targetId) as { count: number };
    const followingCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM follows WHERE follower_id = ?')
      .get(targetId) as { count: number };
    const isFollowingRow = db
      .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
      .get(currentUserId, targetId);

    const blockedSet = getBlockedUserIdsFor(currentUserId);
    let posts: ReturnType<typeof hydratePosts> = [];

    if (!isBlockedByMe) {
      const postRows = db
        .prepare(
          `SELECT p.id, p.user_id, p.type, p.caption, p.media_url, p.media_urls, p.created_at,
                  u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                  (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
                  (SELECT COUNT(*) FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked_by_me,
                  (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
           FROM posts p
           JOIN users u ON u.id = p.user_id
           WHERE p.user_id = ?
           ORDER BY p.created_at DESC
           LIMIT 50`,
        )
        .all(currentUserId, targetId) as Array<{
        id: string;
        user_id: string;
        type: 'text' | 'photo' | 'video';
        caption: string;
        media_url: string | null;
        media_urls: string | null;
        created_at: number;
        full_name: string;
        nickname: string;
        department: string;
        level: string;
        profile_photo: string | null;
        is_owner: number;
        likes_count: number;
        liked_by_me: number;
        comments_count: number;
      }>;
      posts = hydratePosts(postRows, blockedSet);
    }

    const isOwner = row.is_owner === 1;
    res.json({
      profile: {
        id: row.id,
        fullName: row.full_name,
        nickname: row.nickname,
        department: row.department,
        level: row.level,
        bio: isOwner ? OWNER_BIO : row.bio,
        isOwner,
        profilePhoto: row.profile_photo,
        postsCount: postsCountRow.count,
        followersCount: followersCountRow.count,
        followingCount: followingCountRow.count,
        isFollowing: Boolean(isFollowingRow),
        isBlockedByMe,
        departmentMemberCount: getDepartmentMemberCount(row.department, row.level),
        createdAt: row.created_at,
      },
      posts,
    });
  });

  // Followers / Following Lists
  app.get('/api/users/:id/followers', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;
    if (targetId !== currentUserId && isBlockedEitherWay(currentUserId, targetId)) {
      res.status(403).json({ error: 'Unavailable.' });
      return;
    }

    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM follows f
         JOIN users u ON u.id = f.follower_id
         WHERE f.following_id = ?
         ORDER BY f.created_at DESC`,
      )
      .all(targetId) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      users: rows
        .filter((r) => !blockedSet.has(r.id))
        .map((r) => ({
          id: r.id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: r.is_owner === 1,
        })),
    });
  });

  app.get('/api/users/:id/following', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;
    if (targetId !== currentUserId && isBlockedEitherWay(currentUserId, targetId)) {
      res.status(403).json({ error: 'Unavailable.' });
      return;
    }

    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM follows f
         JOIN users u ON u.id = f.following_id
         WHERE f.follower_id = ?
         ORDER BY f.created_at DESC`,
      )
      .all(targetId) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      users: rows
        .filter((r) => !blockedSet.has(r.id))
        .map((r) => ({
          id: r.id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: r.is_owner === 1,
        })),
    });
  });

  // Follow / Unfollow
  app.post('/api/users/:id/follow', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;

    if (targetId === currentUserId) {
      res.status(400).json({ error: 'You cannot follow yourself.' });
      return;
    }

    const targetExists = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
    if (!targetExists) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (isBlockedEitherWay(currentUserId, targetId)) {
      res.status(403).json({ error: 'Cannot follow a blocked user.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
      .get(currentUserId, targetId);

    let following = false;
    if (existing) {
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(
        currentUserId,
        targetId,
      );
      following = false;
    } else {
      db.prepare('INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
        currentUserId,
        targetId,
        Date.now(),
      );
      following = true;

      createNotification({
        userId: targetId,
        actorId: currentUserId,
        type: 'follow',
        entityId: currentUserId,
        messageText: 'started following you',
      });
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS count FROM follows WHERE following_id = ?')
      .get(targetId) as { count: number };

    res.json({ following, followersCount: countRow.count });
  });

  // Block / Unblock / List Blocked Users
  app.get('/api/blocks', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM blocks b
         JOIN users u ON u.id = b.blocked_id
         WHERE b.blocker_id = ?
         ORDER BY b.created_at DESC`,
      )
      .all(req.user!.id) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      users: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
      })),
    });
  });

  app.post('/api/users/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;

    if (targetId === currentUserId) {
      res.status(400).json({ error: 'You cannot block yourself.' });
      return;
    }

    const targetExists = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
    if (!targetExists) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    db.prepare(
      'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
    ).run(currentUserId, targetId, Date.now());

    // Remove follow links in both directions on block
    db.prepare(
      'DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)',
    ).run(currentUserId, targetId, targetId, currentUserId);

    res.json({ blocked: true });
  });

  app.delete('/api/users/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(
      currentUserId,
      targetId,
    );
    res.json({ blocked: false });
  });

  // Upload / Change Own Profile Photo
  app.post(
    '/api/profile/photo',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('profilePhoto')),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!req.file) {
        res.status(400).json({ error: 'Please select a valid photo to upload.' });
        return;
      }

      const newPhotoUrl = `/uploads/${req.file.filename}`;
      const oldPhotoUrl = user.profilePhoto;

      db.prepare('UPDATE users SET profile_photo = ? WHERE id = ?').run(newPhotoUrl, user.id);
      if (oldPhotoUrl && oldPhotoUrl !== newPhotoUrl) {
        removeMediaUrlFile(oldPhotoUrl);
      }

      const updatedRow = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
           FROM users WHERE id = ?`,
        )
        .get(user.id) as {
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
      };

      res.json({
        profilePhoto: newPhotoUrl,
        user: formatPublicUserRow(updatedRow),
      });
    },
  );

  // Exit Current Department and Level (unlocks selection & leaves old departmental group)
  app.post('/api/profile/exit-department', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (membership) {
      const oldGroupKey = makeGroupKey(membership.department, membership.level);
      db.prepare('DELETE FROM department_group_members WHERE user_id = ?').run(user.id);
      db.prepare(
        'UPDATE department_groups SET member_count = MAX(0, member_count - 1) WHERE department = ?',
      ).run(membership.department);
      db.prepare(
        'UPDATE department_level_groups SET member_count = MAX(0, member_count - 1) WHERE group_key = ?',
      ).run(oldGroupKey);
    }

    db.prepare('UPDATE users SET department_unlocked = 1 WHERE id = ?').run(user.id);

    const updatedRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
         FROM users WHERE id = ?`,
      )
      .get(user.id) as {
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
    };

    res.json({
      user: formatPublicUserRow(updatedRow),
      departmentMemberCount: getDepartmentMemberCount(updatedRow.department, updatedRow.level),
    });
  });

  // Update Profile (Full Name, Nickname, Bio, Department & Level if unlocked, optional Change PIN, optional Profile Photo)
  app.patch(
    '/api/profile',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('profilePhoto')),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};

      const fullName =
        typeof body.fullName === 'string' ? body.fullName.trim() : user.fullName;
      const nicknameRaw =
        typeof body.nickname === 'string' ? body.nickname.trim() : user.nickname;
      const department =
        typeof body.department === 'string' ? body.department : user.department;
      const level = typeof body.level === 'string' ? body.level : user.level;
      const bioRaw = typeof body.bio === 'string' ? body.bio.trim() : user.bio;

      const oldPin = typeof body.oldPin === 'string' ? body.oldPin : '';
      const newPin = typeof body.newPin === 'string' ? body.newPin : '';
      const confirmNewPin = typeof body.confirmNewPin === 'string' ? body.confirmNewPin : '';

      if (fullName.length < 2 || fullName.length > 80) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Full Name must be 2 to 80 characters.' });
        return;
      }

      if (/\s/.test(nicknameRaw)) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Nickname cannot contain spaces.' });
        return;
      }

      if (!isValidNickname(nicknameRaw)) {
        removeUploadedFile(req.file);
        res.status(400).json({
          error: 'Nickname must be 2–30 characters using only letters, numbers, underscores, dots, or hyphens.',
        });
        return;
      }

      const nicknameLower = nicknameRaw.toLowerCase();
      const duplicate = db
        .prepare('SELECT id FROM users WHERE nickname_lower = ? AND id != ?')
        .get(nicknameLower, user.id) as { id: string } | undefined;

      if (duplicate) {
        removeUploadedFile(req.file);
        res.status(409).json({ error: 'Nickname is already taken. Please choose another.' });
        return;
      }

      if (bioRaw.length > 300) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Bio cannot exceed 300 characters.' });
        return;
      }

      // Check current DB lock state for department & level
      const dbUserRow = db
        .prepare('SELECT department, level, department_unlocked, pin_hash, is_owner, profile_photo FROM users WHERE id = ?')
        .get(user.id) as {
        department: string;
        level: string;
        department_unlocked: number;
        pin_hash: string;
        is_owner: number;
        profile_photo: string | null;
      };

      const isChangingDeptOrLevel =
        department !== dbUserRow.department || level !== dbUserRow.level;

      if (isChangingDeptOrLevel && dbUserRow.department_unlocked !== 1) {
        removeUploadedFile(req.file);
        res.status(400).json({
          error: 'You must exit your current department and level before changing them.',
        });
        return;
      }

      if (!isValidDepartment(department)) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Please select a valid department.' });
        return;
      }

      if (!isValidLevel(level)) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Please select a valid level.' });
        return;
      }

      // Optional PIN change
      let nextPinHash = dbUserRow.pin_hash;
      const wantsPinChange = Boolean(oldPin || newPin || confirmNewPin);
      if (wantsPinChange) {
        if (!oldPin || !newPin || !confirmNewPin) {
          removeUploadedFile(req.file);
          res.status(400).json({ error: 'Enter old PIN, new PIN, and confirm new PIN.' });
          return;
        }
        if (!isValidPin(oldPin) || !verifyPin(oldPin, dbUserRow.pin_hash)) {
          removeUploadedFile(req.file);
          res.status(400).json({ error: 'Old PIN is incorrect.' });
          return;
        }
        if (!isValidPin(newPin)) {
          removeUploadedFile(req.file);
          res.status(400).json({ error: 'New PIN must be exactly 4 digits.' });
          return;
        }
        if (newPin !== confirmNewPin) {
          removeUploadedFile(req.file);
          res.status(400).json({ error: 'New PINs do not match.' });
          return;
        }
        nextPinHash = hashPin(newPin);
      }

      // Owner automatic bio protection
      const finalBio = dbUserRow.is_owner === 1 ? OWNER_BIO : bioRaw;

      const nextPhotoUrl = req.file ? `/uploads/${req.file.filename}` : dbUserRow.profile_photo;

      try {
        db.prepare(
          `UPDATE users
           SET full_name = ?, nickname = ?, nickname_lower = ?, department = ?, level = ?,
               bio = ?, department_unlocked = 0, pin_hash = ?, profile_photo = ?
           WHERE id = ?`,
        ).run(
          fullName,
          nicknameRaw,
          nicknameLower,
          department,
          level,
          finalBio,
          nextPinHash,
          nextPhotoUrl,
          user.id,
        );

        // If user had exited their departmental group, join new (or re-join) group and increment count
        const currentMembership = db
          .prepare('SELECT department FROM department_group_members WHERE user_id = ?')
          .get(user.id) as { department: string } | undefined;

        if (!currentMembership) {
          db.prepare(
            'INSERT INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
          ).run(user.id, department, level, Date.now());
          db.prepare(
            'UPDATE department_groups SET member_count = member_count + 1 WHERE department = ?',
          ).run(department);
          db.prepare(
            'UPDATE department_level_groups SET member_count = member_count + 1 WHERE group_key = ?',
          ).run(makeGroupKey(department, level));
          notifyDepartmentMembersOnJoin({
            department,
            level,
            joiningUserId: user.id,
          });
        }

        if (req.file && dbUserRow.profile_photo && dbUserRow.profile_photo !== nextPhotoUrl) {
          removeMediaUrlFile(dbUserRow.profile_photo);
        }
      } catch {
        removeUploadedFile(req.file);
        res.status(409).json({ error: 'Nickname is already taken. Please choose another.' });
        return;
      }

      const updatedRow = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
           FROM users WHERE id = ?`,
        )
        .get(user.id) as {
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
      };

      res.json({
        user: formatPublicUserRow(updatedRow),
        departmentMemberCount: getDepartmentMemberCount(updatedRow.department, updatedRow.level),
      });
    },
  );

  // Save Light / Dark Theme Mode
  app.patch('/api/profile/theme', requireAuth, (req: AuthedRequest, res) => {
    const theme = req.body?.theme === 'dark' ? 'dark' : req.body?.theme === 'light' ? 'light' : null;
    if (!theme) {
      res.status(400).json({ error: 'Invalid theme.' });
      return;
    }
    db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, req.user!.id);
    res.json({ theme });
  });

  // Verify PIN before Delete Account confirmation
  app.post('/api/profile/verify-pin', requireAuth, (req: AuthedRequest, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const row = db
      .prepare('SELECT pin_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { pin_hash: string } | undefined;

    if (!row || !isValidPin(pin) || !verifyPin(pin, row.pin_hash)) {
      res.status(401).json({ error: 'Wrong PIN. Please try again.' });
      return;
    }

    res.json({ ok: true });
  });

  // Permanently Delete Account (requires PIN)
  app.delete('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';

    const row = db
      .prepare('SELECT pin_hash, profile_photo FROM users WHERE id = ?')
      .get(userId) as { pin_hash: string; profile_photo: string | null } | undefined;

    if (!row || !isValidPin(pin) || !verifyPin(pin, row.pin_hash)) {
      res.status(401).json({ error: 'Wrong PIN. Account was not deleted.' });
      return;
    }

    const postMediaRows = db
      .prepare('SELECT media_url, media_urls FROM posts WHERE user_id = ? AND (media_url IS NOT NULL OR media_urls IS NOT NULL)')
      .all(userId) as Array<{ media_url: string | null; media_urls: string | null }>;

    const commentMediaRows = db
      .prepare('SELECT media_urls FROM comments WHERE user_id = ? AND media_urls IS NOT NULL')
      .all(userId) as Array<{ media_urls: string | null }>;

    const dmMediaRows = db
      .prepare('SELECT media_url, media_urls FROM messages WHERE sender_id = ? AND (media_url IS NOT NULL OR media_urls IS NOT NULL)')
      .all(userId) as Array<{ media_url: string | null; media_urls: string | null }>;

    const groupMediaRows = db
      .prepare('SELECT media_url, media_urls FROM group_messages WHERE sender_id = ? AND (media_url IS NOT NULL OR media_urls IS NOT NULL)')
      .all(userId) as Array<{ media_url: string | null; media_urls: string | null }>;

    const channelMediaRows = db
      .prepare('SELECT media_url, media_urls FROM school_updates_posts WHERE author_id = ? AND (media_url IS NOT NULL OR media_urls IS NOT NULL)')
      .all(userId) as Array<{ media_url: string | null; media_urls: string | null }>;

    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(userId) as { department: string; level: string } | undefined;

    if (membership) {
      const groupKey = makeGroupKey(membership.department, membership.level);
      db.prepare(
        'UPDATE department_groups SET member_count = MAX(0, member_count - 1) WHERE department = ?',
      ).run(membership.department);
      db.prepare(
        'UPDATE department_level_groups SET member_count = MAX(0, member_count - 1) WHERE group_key = ?',
      ).run(groupKey);
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(userId);

    removeMediaUrlFile(row.profile_photo);
    for (const pm of postMediaRows) removeMediaUrlList(pm.media_url, pm.media_urls);
    for (const cm of commentMediaRows) removeMediaUrlList(null, cm.media_urls);
    for (const dm of dmMediaRows) removeMediaUrlList(dm.media_url, dm.media_urls);
    for (const gm of groupMediaRows) removeMediaUrlList(gm.media_url, gm.media_urls);
    for (const sm of channelMediaRows) removeMediaUrlList(sm.media_url, sm.media_urls);

    res.json({ ok: true });
  });

  // Get Feed Posts (filters blocked users)
  app.get('/api/posts', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const postRows = db
      .prepare(
        `SELECT p.id, p.user_id, p.type, p.caption, p.media_url, p.media_urls, p.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
                (SELECT COUNT(*) FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked_by_me,
                (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
         FROM posts p
         JOIN users u ON u.id = p.user_id
         ORDER BY p.created_at DESC
         LIMIT 50`,
      )
      .all(currentUserId) as Array<{
      id: string;
      user_id: string;
      type: 'text' | 'photo' | 'video';
      caption: string;
      media_url: string | null;
      media_urls: string | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      likes_count: number;
      liked_by_me: number;
      comments_count: number;
    }>;

    res.json({
      posts: hydratePosts(postRows, blockedSet),
    });
  });

  // Create Post (text, 1-5 photos, or 1 video)
  app.post(
    '/api/posts',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 10)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};
      const type = body.type;
      const caption = typeof body.caption === 'string' ? body.caption.trim() : '';
      const uploadedFiles = getUploadedFiles(req);

      if (type !== 'text' && type !== 'photo' && type !== 'video') {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Post type must be text, photo, or video.' });
        return;
      }

      if (caption.length > 2000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Caption cannot exceed 2000 characters.' });
        return;
      }

      if (type === 'text' && !caption) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please write something for your post.' });
        return;
      }

      const mediaCheck = validatePostMediaFiles(type, uploadedFiles);
      if (mediaCheck.ok === false) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: mediaCheck.error });
        return;
      }

      const postId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = mediaCheck.mediaUrls.length > 0 ? JSON.stringify(mediaCheck.mediaUrls) : null;

      db.prepare(
        `INSERT INTO posts (id, user_id, type, caption, media_url, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(postId, user.id, type, caption, mediaCheck.mediaUrl, mediaUrlsJson, createdAt);

      if (caption) {
        notifyMentionedUsers({
          text: caption,
          actorId: user.id,
          postId,
          messageText: 'mentioned you in a post',
        });
      }

      res.status(201).json({
        post: {
          id: postId,
          userId: user.id,
          type,
          caption,
          mediaUrl: mediaCheck.mediaUrl,
          mediaUrls: mediaCheck.mediaUrls,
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
      });
    },
  );

  // Get Single Post (for notifications navigation)
  app.get('/api/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const postId = req.params.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const postRows = db
      .prepare(
        `SELECT p.id, p.user_id, p.type, p.caption, p.media_url, p.media_urls, p.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
                (SELECT COUNT(*) FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked_by_me,
                (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
         FROM posts p
         JOIN users u ON u.id = p.user_id
         WHERE p.id = ?
         LIMIT 1`,
      )
      .all(currentUserId, postId) as Array<{
      id: string;
      user_id: string;
      type: 'text' | 'photo' | 'video';
      caption: string;
      media_url: string | null;
      media_urls: string | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      likes_count: number;
      liked_by_me: number;
      comments_count: number;
    }>;

    const hydrated = hydratePosts(postRows, blockedSet);
    if (hydrated.length === 0) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    res.json({ post: hydrated[0] });
  });

  // Edit Post Caption (ONLY post owner)
  app.patch('/api/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim() : '';

    const post = db
      .prepare('SELECT id, user_id, type FROM posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string; type: 'text' | 'photo' | 'video' } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    if (post.user_id !== user.id) {
      res.status(403).json({ error: 'Only the post owner can edit this post.' });
      return;
    }

    if (post.type === 'text' && !caption) {
      res.status(400).json({ error: 'Text post cannot be empty.' });
      return;
    }

    if (caption.length > 2000) {
      res.status(400).json({ error: 'Post caption cannot exceed 2000 characters.' });
      return;
    }

    db.prepare('UPDATE posts SET caption = ? WHERE id = ?').run(caption, postId);
    res.json({ ok: true, caption });
  });

  // Delete Post (post owner OR app owner)
  app.delete('/api/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;

    const post = db
      .prepare('SELECT id, user_id, media_url, media_urls FROM posts WHERE id = ?')
      .get(postId) as
      | { id: string; user_id: string; media_url: string | null; media_urls: string | null }
      | undefined;

    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    if (post.user_id !== user.id && !user.isOwner) {
      res.status(403).json({ error: 'You do not have permission to delete this post.' });
      return;
    }

    const commentRows = db
      .prepare('SELECT media_urls FROM comments WHERE post_id = ? AND media_urls IS NOT NULL')
      .all(postId) as Array<{ media_urls: string | null }>;

    db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
    removeMediaUrlList(post.media_url, post.media_urls);
    for (const cm of commentRows) {
      removeMediaUrlList(null, cm.media_urls);
    }

    res.json({ ok: true });
  });

  // Toggle Like
  app.post('/api/posts/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const postId = req.params.id;
    const userId = req.user!.id;

    const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(postId) as
      | { id: string; user_id: string }
      | undefined;
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    if (post.user_id !== userId && isBlockedEitherWay(userId, post.user_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }

    const existingLike = db
      .prepare('SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?')
      .get(postId, userId);

    let liked = false;
    if (existingLike) {
      db.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?').run(postId, userId);
      liked = false;
    } else {
      db.prepare('INSERT INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
        postId,
        userId,
        Date.now(),
      );
      liked = true;

      createNotification({
        userId: post.user_id,
        actorId: userId,
        type: 'like',
        entityId: postId,
        messageText: 'liked your post',
      });
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS count FROM likes WHERE post_id = ?')
      .get(postId) as { count: number };

    res.json({ liked, likesCount: countRow.count });
  });

  // Add Comment (supports text and/or 1 to 5 photos)
  app.post(
    '/api/posts/:id/comments',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 10)),
    (req: AuthedRequest, res) => {
      const postId = req.params.id;
      const user = req.user!;
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const uploadedFiles = getUploadedFiles(req);

      if (content.length > 500) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Comment cannot exceed 500 characters.' });
        return;
      }

      if (!content && uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Comment text or photo is required.' });
        return;
      }

      let commentMediaUrls: string[] = [];
      if (uploadedFiles.length > 0) {
        const mediaCheck = validatePostMediaFiles('photo', uploadedFiles);
        if (mediaCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: mediaCheck.error });
          return;
        }
        commentMediaUrls = mediaCheck.mediaUrls;
      }

      const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(postId) as
        | { id: string; user_id: string }
        | undefined;
      if (!post) {
        removeUploadedFiles(uploadedFiles);
        res.status(404).json({ error: 'Post not found.' });
        return;
      }

      if (post.user_id !== user.id && isBlockedEitherWay(user.id, post.user_id)) {
        removeUploadedFiles(uploadedFiles);
        res.status(403).json({ error: 'Action unavailable.' });
        return;
      }

      const commentId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = commentMediaUrls.length > 0 ? JSON.stringify(commentMediaUrls) : null;

      db.prepare(
        `INSERT INTO comments (id, post_id, user_id, content, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(commentId, postId, user.id, content, mediaUrlsJson, createdAt);

      createNotification({
        userId: post.user_id,
        actorId: user.id,
        type: 'comment',
        entityId: postId,
        messageText: 'commented on your post',
      });

      if (content) {
        notifyMentionedUsers({
          text: content,
          actorId: user.id,
          postId,
          messageText: 'mentioned you in a comment',
          excludeUserIds: [post.user_id],
        });
      }

      const countRow = db
        .prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?')
        .get(postId) as { count: number };

      res.status(201).json({
        comment: {
          id: commentId,
          postId,
          userId: user.id,
          content,
          mediaUrls: commentMediaUrls,
          createdAt,
          author: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
          },
        },
        commentsCount: countRow.count,
      });
    },
  );

  // One-on-One Chat Unread Count
  app.get('/api/messages/unread-count', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const rows = db
      .prepare(
        `SELECT sender_id
         FROM messages
         WHERE receiver_id = ? AND is_read = 0 AND deleted_for_receiver = 0`,
      )
      .all(currentUserId) as Array<{ sender_id: string }>;

    const count = rows.filter((r) => !blockedSet.has(r.sender_id)).length;
    res.json({ count });
  });

  // One-on-One Chat Threads List (real chats with unread count)
  app.get('/api/messages', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const rows = db
      .prepare(
        `SELECT id, sender_id, receiver_id, type, content, media_url, duration_seconds, is_read, created_at
         FROM messages
         WHERE (sender_id = ? AND deleted_for_sender = 0)
            OR (receiver_id = ? AND deleted_for_receiver = 0)
         ORDER BY created_at DESC`,
      )
      .all(currentUserId, currentUserId) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      type: 'text' | 'voice' | 'photo' | 'video';
      content: string;
      media_url: string | null;
      duration_seconds: number | null;
      is_read: number;
      created_at: number;
    }>;

    const latestByPartner = new Map<
      string,
      {
        id: string;
        senderId: string;
        receiverId: string;
        type: 'text' | 'voice' | 'photo' | 'video';
        content: string;
        mediaUrl: string | null;
        durationSeconds: number | null;
        isRead: boolean;
        createdAt: number;
      }
    >();
    const unreadByPartner = new Map<string, number>();

    for (const r of rows) {
      const partnerId = r.sender_id === currentUserId ? r.receiver_id : r.sender_id;
      if (blockedSet.has(partnerId)) continue;
      if (!latestByPartner.has(partnerId)) {
        latestByPartner.set(partnerId, {
          id: r.id,
          senderId: r.sender_id,
          receiverId: r.receiver_id,
          type: r.type || 'text',
          content: r.content,
          mediaUrl: r.media_url,
          durationSeconds: r.duration_seconds,
          isRead: r.is_read === 1,
          createdAt: r.created_at,
        });
      }
      if (r.receiver_id === currentUserId && r.is_read === 0) {
        unreadByPartner.set(partnerId, (unreadByPartner.get(partnerId) || 0) + 1);
      }
    }

    const partnerIds = Array.from(latestByPartner.keys());
    if (partnerIds.length === 0) {
      res.json({ threads: [] });
      return;
    }

    const placeholders = partnerIds.map(() => '?').join(', ');
    const userRows = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
         FROM users WHERE id IN (${placeholders})`,
      )
      .all(...partnerIds) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const threads = partnerIds
      .map((pid) => {
        const partner = userMap.get(pid);
        const lastMessage = latestByPartner.get(pid);
        if (!partner || !lastMessage) return null;
        return {
          user: {
            id: partner.id,
            fullName: partner.full_name,
            nickname: partner.nickname,
            department: partner.department,
            level: partner.level,
            profilePhoto: partner.profile_photo,
            isOwner: partner.is_owner === 1,
          },
          lastMessage,
          unreadCount: unreadByPartner.get(pid) || 0,
        };
      })
      .filter(Boolean);

    res.json({ threads });
  });

  // One-on-One Conversation with User (marks incoming read)
  app.get('/api/messages/:userId', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const partnerId = req.params.userId;

    const partner = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
         FROM users WHERE id = ?`,
      )
      .get(partnerId) as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          profile_photo: string | null;
          is_owner: number;
        }
      | undefined;

    if (!partner) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (isBlockedEitherWay(currentUserId, partnerId)) {
      res.status(403).json({ error: 'Messaging is unavailable because a block is active.' });
      return;
    }

    db.prepare(
      `UPDATE messages
       SET is_read = 1
       WHERE sender_id = ? AND receiver_id = ? AND is_read = 0 AND deleted_for_receiver = 0`,
    ).run(partnerId, currentUserId);

    const rows = db
      .prepare(
        `SELECT id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, is_read, created_at
         FROM messages
         WHERE (sender_id = ? AND receiver_id = ? AND deleted_for_sender = 0)
            OR (sender_id = ? AND receiver_id = ? AND deleted_for_receiver = 0)
         ORDER BY created_at ASC
         LIMIT 300`,
      )
      .all(currentUserId, partnerId, partnerId, currentUserId) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      type: 'text' | 'voice' | 'photo' | 'video';
      content: string;
      media_url: string | null;
      media_urls: string | null;
      duration_seconds: number | null;
      is_read: number;
      created_at: number;
    }>;

    res.json({
      otherUser: {
        id: partner.id,
        fullName: partner.full_name,
        nickname: partner.nickname,
        department: partner.department,
        level: partner.level,
        profilePhoto: partner.profile_photo,
        isOwner: partner.is_owner === 1,
      },
      messages: rows.map((m) => {
        const mediaUrls = parseMediaUrls(m.media_url, m.media_urls);
        return {
          id: m.id,
          senderId: m.sender_id,
          receiverId: m.receiver_id,
          type: m.type || 'text',
          content: m.content,
          mediaUrl: mediaUrls[0] ?? m.media_url ?? null,
          mediaUrls,
          durationSeconds: m.duration_seconds,
          isRead: m.is_read === 1,
          createdAt: m.created_at,
        };
      }),
    });
  });

  // Send One-on-One Message (text, voice note, 1-5 photos, or 1 video)
  app.post(
    '/api/messages/:userId',
    requireAuth,
    maybeMulter(chatMediaUpload.array('media', 10)),
    (req: AuthedRequest, res) => {
      const currentUserId = req.user!.id;
      const partnerId = req.params.userId;
      const body = req.body ?? {};
      const uploadedFiles = getUploadedFiles(req);
      const type =
        typeof body.type === 'string' ? body.type.trim() : uploadedFiles.length > 0 ? '' : 'text';
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const rawDuration = Number(body.durationSeconds);
      const durationSeconds =
        Number.isFinite(rawDuration) && rawDuration >= 0
          ? Math.min(3600, Math.round(rawDuration))
          : null;

      if (partnerId === currentUserId) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'You cannot message yourself.' });
        return;
      }

      if (type !== 'text' && type !== 'voice' && type !== 'photo' && type !== 'video') {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message type must be text, voice, photo, or video.' });
        return;
      }

      if (content.length > 1000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message cannot exceed 1000 characters.' });
        return;
      }

      if (type === 'text' && !content) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message cannot be empty.' });
        return;
      }

      const mediaCheck = validatePostMediaFiles(type, uploadedFiles);
      if (mediaCheck.ok === false) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: mediaCheck.error });
        return;
      }

      const partnerExists = db.prepare('SELECT id FROM users WHERE id = ?').get(partnerId);
      if (!partnerExists) {
        removeUploadedFiles(uploadedFiles);
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (isBlockedEitherWay(currentUserId, partnerId)) {
        removeUploadedFiles(uploadedFiles);
        res.status(403).json({ error: 'Messaging is unavailable because a block is active.' });
        return;
      }

      const msgId = crypto.randomUUID();
      const createdAt = Date.now();
      const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;
      const mediaUrlsJson = mediaCheck.mediaUrls.length > 0 ? JSON.stringify(mediaCheck.mediaUrls) : null;

      db.prepare(
        `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, is_read, deleted_for_sender, deleted_for_receiver, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)`,
      ).run(
        msgId,
        currentUserId,
        partnerId,
        type,
        content,
        mediaCheck.mediaUrl,
        mediaUrlsJson,
        savedDuration,
        createdAt,
      );

      const notifAction =
        type === 'voice'
          ? 'sent you a voice note'
          : type === 'photo'
            ? mediaCheck.mediaUrls.length > 1
              ? `sent you ${mediaCheck.mediaUrls.length} photos`
              : 'sent you a photo'
            : type === 'video'
              ? 'sent you a video'
              : 'sent you a direct message';

      createNotification({
        userId: partnerId,
        actorId: currentUserId,
        type: 'message',
        entityId: currentUserId,
        messageText: notifAction,
      });

      res.status(201).json({
        message: {
          id: msgId,
          senderId: currentUserId,
          receiverId: partnerId,
          type,
          content,
          mediaUrl: mediaCheck.mediaUrl,
          mediaUrls: mediaCheck.mediaUrls,
          durationSeconds: savedDuration,
          isRead: false,
          createdAt,
        },
      });
    },
  );

  // Delete One-on-One Chat History for Current User Only
  app.delete('/api/messages/:userId', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const partnerId = req.params.userId;

    db.prepare(
      'UPDATE messages SET deleted_for_sender = 1 WHERE sender_id = ? AND receiver_id = ?',
    ).run(currentUserId, partnerId);

    db.prepare(
      'UPDATE messages SET deleted_for_receiver = 1 WHERE receiver_id = ? AND sender_id = ?',
    ).run(currentUserId, partnerId);

    // Clean up orphaned messages and media files deleted by both users
    const orphanedMedia = db
      .prepare(
        'SELECT media_url, media_urls FROM messages WHERE deleted_for_sender = 1 AND deleted_for_receiver = 1 AND (media_url IS NOT NULL OR media_urls IS NOT NULL)',
      )
      .all() as Array<{ media_url: string | null; media_urls: string | null }>;

    db.prepare(
      'DELETE FROM messages WHERE deleted_for_sender = 1 AND deleted_for_receiver = 1',
    ).run();

    for (const row of orphanedMedia) {
      removeMediaUrlList(row.media_url, row.media_urls);
    }

    res.json({ ok: true });
  });

  // Notifications: Real Unread Count
  app.get('/api/notifications/unread-count', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const unreadRows = db
      .prepare(
        `SELECT actor_id
         FROM notifications
         WHERE user_id = ? AND is_read = 0`,
      )
      .all(currentUserId) as Array<{ actor_id: string | null }>;

    const count = unreadRows.filter((r) => !r.actor_id || !blockedSet.has(r.actor_id)).length;
    res.json({ count });
  });

  // Notifications: List & Clear Unread Count
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const rows = db
      .prepare(
        `SELECT n.id, n.type, n.entity_id, n.message_text, n.is_read, n.created_at,
                u.id AS actor_id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM notifications n
         LEFT JOIN users u ON u.id = n.actor_id
         WHERE n.user_id = ?
         ORDER BY n.created_at DESC
         LIMIT 100`,
      )
      .all(currentUserId) as Array<{
      id: string;
      type: NotificationType;
      entity_id: string | null;
      message_text: string;
      is_read: number;
      created_at: number;
      actor_id: string | null;
      full_name: string | null;
      nickname: string | null;
      department: string | null;
      level: string | null;
      profile_photo: string | null;
      is_owner: number | null;
    }>;

    // Viewing notifications clears unread count to 0
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(
      currentUserId,
    );

    const notifications = rows
      .filter((r) => !r.actor_id || !blockedSet.has(r.actor_id))
      .map((r) => ({
        id: r.id,
        type: r.type,
        entityId: r.entity_id,
        messageText: r.message_text,
        isRead: r.is_read === 1,
        createdAt: r.created_at,
        actor:
          r.actor_id && r.full_name && r.nickname && r.department && r.level
            ? {
                id: r.actor_id,
                fullName: r.full_name,
                nickname: r.nickname,
                department: r.department,
                level: r.level,
                profilePhoto: r.profile_photo,
                isOwner: r.is_owner === 1,
              }
            : null,
      }));

    res.json({ notifications });
  });

  // Notifications: Explicit Mark All Read
  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(
      req.user!.id,
    );
    res.json({ ok: true, count: 0 });
  });

  // Admin Announcement (Owner-only real broadcast notification)
  app.post('/api/announcements', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.isOwner) {
      res.status(403).json({ error: 'Only the owner can post admin announcements.' });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || content.length > 500) {
      res.status(400).json({ error: 'Announcement must be 1 to 500 characters.' });
      return;
    }

    const recipients = db
      .prepare('SELECT id FROM users WHERE id != ?')
      .all(user.id) as Array<{ id: string }>;

    for (const recipient of recipients) {
      createNotification({
        userId: recipient.id,
        actorId: user.id,
        type: 'admin_announcement',
        entityId: user.id,
        messageText: `Admin announcement: ${content}`,
      });
    }

    res.status(201).json({ ok: true, notifiedCount: recipients.length });
  });

  // Departmental Group Overview (User's own Department + Level group only)
  app.get('/api/department-group', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (!membership || user.departmentUnlocked) {
      const groupKey = makeGroupKey(user.department, user.level);
      const groupMeta = getDepartmentGroupMeta(groupKey);
      res.json({
        group: {
          groupKey,
          name: makeGroupName(user.department, user.level),
          department: user.department,
          level: user.level,
          description:
            groupMeta?.description || makeDefaultGroupDescription(user.department, user.level),
          groupPhoto: groupMeta?.group_photo ?? null,
          memberCount: getDepartmentMemberCount(user.department, user.level),
          isMember: false,
          lastMessage: null,
        },
      });
      return;
    }

    const groupKey = makeGroupKey(membership.department, membership.level);
    const groupMeta = getDepartmentGroupMeta(groupKey);
    const groupName = makeGroupName(membership.department, membership.level);
    const memberCount = getDepartmentMemberCount(membership.department, membership.level);

    const lastRow = db
      .prepare(
        `SELECT gm.id, gm.group_key, gm.sender_id, gm.type, gm.content, gm.media_url, gm.media_urls, gm.duration_seconds, gm.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM group_messages gm
         JOIN users u ON u.id = gm.sender_id
         WHERE gm.group_key = ?
         ORDER BY gm.created_at DESC
         LIMIT 1`,
      )
      .get(groupKey) as
      | {
          id: string;
          group_key: string;
          sender_id: string;
          type: 'text' | 'voice' | 'photo' | 'video';
          content: string;
          media_url: string | null;
          media_urls: string | null;
          duration_seconds: number | null;
          created_at: number;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          profile_photo: string | null;
          is_owner: number;
        }
      | undefined;

    const lastMediaUrls = lastRow ? parseMediaUrls(lastRow.media_url, lastRow.media_urls) : [];

    res.json({
      group: {
        groupKey,
        name: groupName,
        department: membership.department,
        level: membership.level,
        description:
          groupMeta?.description || makeDefaultGroupDescription(membership.department, membership.level),
        groupPhoto: groupMeta?.group_photo ?? null,
        memberCount,
        isMember: true,
        lastMessage: lastRow
          ? {
              id: lastRow.id,
              groupKey: lastRow.group_key,
              senderId: lastRow.sender_id,
              type: lastRow.type,
              content: lastRow.content,
              mediaUrl: lastMediaUrls[0] ?? lastRow.media_url ?? null,
              mediaUrls: lastMediaUrls,
              durationSeconds: lastRow.duration_seconds,
              createdAt: lastRow.created_at,
              sender: {
                id: lastRow.sender_id,
                fullName: lastRow.full_name,
                nickname: lastRow.nickname,
                department: lastRow.department,
                level: lastRow.level,
                profilePhoto: lastRow.profile_photo,
                isOwner: lastRow.is_owner === 1,
              },
            }
          : null,
      },
    });
  });

  // Departmental Group Info (NO voting at all: metadata, members with online status, shared media, mute, search, exit)
  app.get('/api/department-group/info', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level, notifications_muted FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string; notifications_muted: number } | undefined;

    if (!membership || user.departmentUnlocked) {
      res.status(403).json({ error: 'Only active members of this departmental group can view Group Info.' });
      return;
    }

    const groupKey = makeGroupKey(membership.department, membership.level);
    const groupMeta = getDepartmentGroupMeta(groupKey);
    const groupName = makeGroupName(membership.department, membership.level);
    const memberCount = getDepartmentMemberCount(membership.department, membership.level);
    const now = Date.now();

    const memberRows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner, u.last_seen_at
         FROM department_group_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.department = ? AND m.level = ?
         ORDER BY m.joined_at ASC`,
      )
      .all(membership.department, membership.level) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      last_seen_at: number;
    }>;

    const mediaRows = db
      .prepare(
        `SELECT gm.id, gm.type, gm.content, gm.media_url, gm.media_urls, gm.created_at,
                u.id AS sender_id, u.full_name, u.nickname
         FROM group_messages gm
         JOIN users u ON u.id = gm.sender_id
         WHERE gm.group_key = ? AND gm.type IN ('photo', 'video') AND (gm.media_url IS NOT NULL OR gm.media_urls IS NOT NULL)
         ORDER BY gm.created_at DESC
         LIMIT 100`,
      )
      .all(groupKey) as Array<{
      id: string;
      type: 'photo' | 'video';
      content: string;
      media_url: string | null;
      media_urls: string | null;
      created_at: number;
      sender_id: string;
      full_name: string;
      nickname: string;
    }>;

    const sharedMedia: Array<{
      id: string;
      type: 'photo' | 'video';
      content: string;
      mediaUrl: string;
      createdAt: number;
      senderId: string;
      senderName: string;
      senderNickname: string;
    }> = [];

    for (const m of mediaRows) {
      const urls = parseMediaUrls(m.media_url, m.media_urls);
      urls.forEach((url, idx) => {
        sharedMedia.push({
          id: `${m.id}-${idx}`,
          type: m.type,
          content: m.content,
          mediaUrl: url,
          createdAt: m.created_at,
          senderId: m.sender_id,
          senderName: m.full_name,
          senderNickname: m.nickname,
        });
      });
    }

    res.json({
      group: {
        groupKey,
        name: groupName,
        department: membership.department,
        level: membership.level,
        description:
          groupMeta?.description || makeDefaultGroupDescription(membership.department, membership.level),
        groupPhoto: groupMeta?.group_photo ?? null,
        memberCount,
        isMember: true,
        notificationsMuted: membership.notifications_muted === 1,
      },
      members: memberRows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
        lastSeenAt: r.last_seen_at,
        isOnline: r.last_seen_at > 0 && now - r.last_seen_at <= ONLINE_WINDOW_MS,
      })),
      sharedMedia,
    });
  });

  // Update Group Info (Group Description & Group Photo — App Owner only)
  app.patch(
    '/api/department-group/info',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('groupPhoto')),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const membership = db
        .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
        .get(user.id) as { department: string; level: string } | undefined;

      if (!membership || user.departmentUnlocked) {
        removeUploadedFile(req.file);
        res.status(403).json({ error: 'Only active group members can update this group.' });
        return;
      }

      if (!user.isOwner) {
        removeUploadedFile(req.file);
        res.status(403).json({ error: 'Only the App Owner can update Group Info.' });
        return;
      }

      const groupKey = makeGroupKey(membership.department, membership.level);
      const groupMeta = getDepartmentGroupMeta(groupKey);

      const hasDescription = typeof req.body?.description === 'string';
      const nextDescription = hasDescription
        ? req.body.description.trim()
        : groupMeta?.description || makeDefaultGroupDescription(membership.department, membership.level);

      if (nextDescription.length > 300) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Group description cannot exceed 300 characters.' });
        return;
      }

      const oldPhoto = groupMeta?.group_photo ?? null;
      const nextPhoto = req.file ? `/uploads/${req.file.filename}` : oldPhoto;

      db.prepare(
        'UPDATE department_level_groups SET description = ?, group_photo = ? WHERE group_key = ?',
      ).run(nextDescription, nextPhoto, groupKey);

      if (req.file && oldPhoto && oldPhoto !== nextPhoto) {
        removeMediaUrlFile(oldPhoto);
      }

      res.json({
        description: nextDescription,
        groupPhoto: nextPhoto,
      });
    },
  );

  // Mute / Unmute Group Notifications
  app.patch('/api/department-group/mute', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const muted = req.body?.muted === true ? 1 : 0;

    const result = db
      .prepare('UPDATE department_group_members SET notifications_muted = ? WHERE user_id = ?')
      .run(muted, user.id);

    if (result.changes === 0) {
      res.status(403).json({ error: 'Only active group members can change notification settings.' });
      return;
    }

    res.json({ notificationsMuted: muted === 1 });
  });

  // Search in Group (messages and members within user's own departmental group)
  app.get('/api/department-group/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (!membership || user.departmentUnlocked) {
      res.status(403).json({ error: 'Only active members can search in this group.' });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ messages: [], members: [] });
      return;
    }

    const groupKey = makeGroupKey(membership.department, membership.level);
    const pattern = `%${q}%`;

    const messageRows = db
      .prepare(
        `SELECT gm.id, gm.type, gm.content, gm.media_url, gm.created_at,
                u.id AS sender_id, u.full_name, u.nickname, u.profile_photo
         FROM group_messages gm
         JOIN users u ON u.id = gm.sender_id
         WHERE gm.group_key = ? AND gm.content LIKE ?
         ORDER BY gm.created_at DESC
         LIMIT 40`,
      )
      .all(groupKey, pattern) as Array<{
      id: string;
      type: 'text' | 'voice' | 'photo' | 'video';
      content: string;
      media_url: string | null;
      created_at: number;
      sender_id: string;
      full_name: string;
      nickname: string;
      profile_photo: string | null;
    }>;

    const memberRows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM department_group_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.department = ? AND m.level = ?
           AND (u.full_name LIKE ? OR u.nickname LIKE ?)
         ORDER BY u.full_name ASC
         LIMIT 25`,
      )
      .all(membership.department, membership.level, pattern, pattern) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      messages: messageRows.map((m) => ({
        id: m.id,
        type: m.type,
        content: m.content,
        mediaUrl: m.media_url,
        createdAt: m.created_at,
        senderId: m.sender_id,
        senderName: m.full_name,
        senderNickname: m.nickname,
        senderPhoto: m.profile_photo,
      })),
      members: memberRows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
      })),
    });
  });

  // Departmental Group Members (only members of that department + level)
  app.get('/api/department-group/members', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (!membership || user.departmentUnlocked) {
      res.status(403).json({ error: 'Only active members of this departmental group can view members.' });
      return;
    }

    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner, u.last_seen_at
         FROM department_group_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.department = ? AND m.level = ?
         ORDER BY m.joined_at ASC`,
      )
      .all(membership.department, membership.level) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      last_seen_at: number;
    }>;

    res.json({
      members: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
        isOnline: r.last_seen_at > 0 && now - r.last_seen_at <= ONLINE_WINDOW_MS,
      })),
    });
  });

  // Departmental Group Chat Messages (only members of that department + level)
  app.get('/api/department-group/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (!membership || user.departmentUnlocked) {
      res.status(403).json({
        error: 'Only members of this department and level can view and chat in this group.',
      });
      return;
    }

    const requestedKey =
      typeof req.query.groupKey === 'string' ? req.query.groupKey.trim() : '';
    const groupKey = makeGroupKey(membership.department, membership.level);
    if (requestedKey && requestedKey !== groupKey) {
      res.status(403).json({
        error: 'You can only view and chat in your own department and level group.',
      });
      return;
    }

    const groupMeta = getDepartmentGroupMeta(groupKey);
    const groupName = makeGroupName(membership.department, membership.level);
    const memberCount = getDepartmentMemberCount(membership.department, membership.level);

    const rows = db
      .prepare(
        `SELECT gm.id, gm.group_key, gm.sender_id, gm.type, gm.content, gm.media_url, gm.media_urls, gm.duration_seconds, gm.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM group_messages gm
         JOIN users u ON u.id = gm.sender_id
         WHERE gm.group_key = ?
         ORDER BY gm.created_at ASC
         LIMIT 300`,
      )
      .all(groupKey) as Array<{
      id: string;
      group_key: string;
      sender_id: string;
      type: 'text' | 'voice' | 'photo' | 'video';
      content: string;
      media_url: string | null;
      media_urls: string | null;
      duration_seconds: number | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      group: {
        groupKey,
        name: groupName,
        department: membership.department,
        level: membership.level,
        description:
          groupMeta?.description || makeDefaultGroupDescription(membership.department, membership.level),
        groupPhoto: groupMeta?.group_photo ?? null,
        memberCount,
        isMember: true,
      },
      messages: rows.map((r) => {
        const mediaUrls = parseMediaUrls(r.media_url, r.media_urls);
        return {
          id: r.id,
          groupKey: r.group_key,
          senderId: r.sender_id,
          type: r.type,
          content: r.content,
          mediaUrl: mediaUrls[0] ?? r.media_url ?? null,
          mediaUrls,
          durationSeconds: r.duration_seconds,
          createdAt: r.created_at,
          sender: {
            id: r.sender_id,
            fullName: r.full_name,
            nickname: r.nickname,
            department: r.department,
            level: r.level,
            profilePhoto: r.profile_photo,
            isOwner: r.is_owner === 1,
          },
        };
      }),
    });
  });

  // Send Departmental Group Chat Message (text, voice note, 1-5 photos, or 1 video)
  app.post(
    '/api/department-group/messages',
    requireAuth,
    maybeMulter(chatMediaUpload.array('media', 10)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const membership = db
        .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
        .get(user.id) as { department: string; level: string } | undefined;

      const uploadedFiles = getUploadedFiles(req);
      if (!membership || user.departmentUnlocked) {
        removeUploadedFiles(uploadedFiles);
        res.status(403).json({
          error: 'Only members of this department and level can chat in this group.',
        });
        return;
      }

      const body = req.body ?? {};
      const requestedKey = typeof body.groupKey === 'string' ? body.groupKey.trim() : '';
      const groupKey = makeGroupKey(membership.department, membership.level);
      if (requestedKey && requestedKey !== groupKey) {
        removeUploadedFiles(uploadedFiles);
        res.status(403).json({
          error: 'You can only post in your own department and level group.',
        });
        return;
      }

      const type =
        typeof body.type === 'string' ? body.type.trim() : uploadedFiles.length > 0 ? '' : 'text';
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const rawDuration = Number(body.durationSeconds);
      const durationSeconds =
        Number.isFinite(rawDuration) && rawDuration >= 0
          ? Math.min(3600, Math.round(rawDuration))
          : null;

      if (type !== 'text' && type !== 'voice' && type !== 'photo' && type !== 'video') {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message type must be text, voice, photo, or video.' });
        return;
      }

      if (content.length > 1000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message cannot exceed 1000 characters.' });
        return;
      }

      if (type === 'text' && !content) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Message cannot be empty.' });
        return;
      }

      const mediaCheck = validatePostMediaFiles(type, uploadedFiles);
      if (mediaCheck.ok === false) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: mediaCheck.error });
        return;
      }

      const msgId = crypto.randomUUID();
      const createdAt = Date.now();
      const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;
      const mediaUrlsJson = mediaCheck.mediaUrls.length > 0 ? JSON.stringify(mediaCheck.mediaUrls) : null;
      const groupName = makeGroupName(membership.department, membership.level);

      db.prepare(
        `INSERT INTO group_messages (id, group_key, department, level, sender_id, type, content, media_url, media_urls, duration_seconds, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        msgId,
        groupKey,
        membership.department,
        membership.level,
        user.id,
        type,
        content,
        mediaCheck.mediaUrl,
        mediaUrlsJson,
        savedDuration,
        createdAt,
      );

      const otherMembers = db
        .prepare(
          'SELECT user_id FROM department_group_members WHERE department = ? AND level = ? AND user_id != ? AND notifications_muted = 0',
        )
        .all(membership.department, membership.level, user.id) as Array<{ user_id: string }>;

      const notifAction =
        type === 'voice'
          ? `sent a voice note in ${groupName}`
          : type === 'photo'
            ? mediaCheck.mediaUrls.length > 1
              ? `sent ${mediaCheck.mediaUrls.length} photos in ${groupName}`
              : `sent a photo in ${groupName}`
            : type === 'video'
              ? `sent a video in ${groupName}`
              : `sent a message in ${groupName}`;

      for (const member of otherMembers) {
        createNotification({
          userId: member.user_id,
          actorId: user.id,
          type: 'group_message',
          entityId: groupKey,
          messageText: notifAction,
        });
      }

      res.status(201).json({
        message: {
          id: msgId,
          groupKey,
          senderId: user.id,
          type,
          content,
          mediaUrl: mediaCheck.mediaUrl,
          mediaUrls: mediaCheck.mediaUrls,
          durationSeconds: savedDuration,
          createdAt,
          sender: {
            id: user.id,
            fullName: user.fullName,
            nickname: user.nickname,
            department: user.department,
            level: user.level,
            profilePhoto: user.profilePhoto,
            isOwner: user.isOwner,
          },
        },
      });
    },
  );

  // =========================================================================
  // SCHOOL UPDATES - WHATSAPP CHANNEL STYLE
  // =========================================================================

  function getSchoolUpdatesAdminsList() {
    const ownerRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner, created_at
         FROM users WHERE is_owner = 1 LIMIT 1`,
      )
      .get() as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          profile_photo: string | null;
          is_owner: number;
          created_at: number;
        }
      | undefined;

    const extraRows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner, a.created_at
         FROM school_updates_admins a
         JOIN users u ON u.id = a.user_id
         ORDER BY a.created_at ASC`,
      )
      .all() as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      created_at: number;
    }>;

    const admins: Array<{
      id: string;
      fullName: string;
      nickname: string;
      department: string;
      level: string;
      profilePhoto: string | null;
      isOwner: boolean;
      isMainOwner: boolean;
      addedAt: number;
    }> = [];

    if (ownerRow) {
      admins.push({
        id: ownerRow.id,
        fullName: ownerRow.full_name,
        nickname: ownerRow.nickname,
        department: ownerRow.department,
        level: ownerRow.level,
        profilePhoto: ownerRow.profile_photo,
        isOwner: true,
        isMainOwner: true,
        addedAt: ownerRow.created_at,
      });
    }

    for (const r of extraRows) {
      if (ownerRow && r.id === ownerRow.id) continue;
      admins.push({
        id: r.id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
        isMainOwner: false,
        addedAt: r.created_at,
      });
    }

    return admins;
  }

  function hydrateSchoolUpdatePosts(currentUserId: string) {
    const postRows = db
      .prepare(
        `SELECT sp.id, sp.author_id, sp.type, sp.content, sp.media_url, sp.media_urls, sp.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM school_updates_posts sp
         JOIN users u ON u.id = sp.author_id
         ORDER BY sp.created_at DESC
         LIMIT 100`,
      )
      .all() as Array<{
      id: string;
      author_id: string;
      type: 'text' | 'photo' | 'video';
      content: string;
      media_url: string | null;
      media_urls: string | null;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    const postIds = postRows.map((p) => p.id);
    const countsByPost = new Map<string, { like: number; love: number; fire: number; wow: number }>();
    const myReactionByPost = new Map<string, 'like' | 'love' | 'fire' | 'wow'>();

    if (postIds.length > 0) {
      const placeholders = postIds.map(() => '?').join(', ');
      const reactionRows = db
        .prepare(
          `SELECT post_id, user_id, reaction
           FROM school_updates_reactions
           WHERE post_id IN (${placeholders})`,
        )
        .all(...postIds) as Array<{
        post_id: string;
        user_id: string;
        reaction: 'like' | 'love' | 'fire' | 'wow';
      }>;

      for (const r of reactionRows) {
        const entry = countsByPost.get(r.post_id) || { like: 0, love: 0, fire: 0, wow: 0 };
        entry[r.reaction] += 1;
        countsByPost.set(r.post_id, entry);
        if (r.user_id === currentUserId) {
          myReactionByPost.set(r.post_id, r.reaction);
        }
      }
    }

    return postRows.map((p) => {
      const mediaUrls = parseMediaUrls(p.media_url, p.media_urls);
      return {
        id: p.id,
        authorId: p.author_id,
        type: p.type,
        content: p.content,
        mediaUrl: mediaUrls[0] ?? p.media_url ?? null,
        mediaUrls,
        createdAt: p.created_at,
        reactions: countsByPost.get(p.id) || { like: 0, love: 0, fire: 0, wow: 0 },
        myReaction: myReactionByPost.get(p.id) ?? null,
        author: {
          id: p.author_id,
          fullName: p.full_name,
          nickname: p.nickname,
          department: p.department,
          level: p.level,
          profilePhoto: p.profile_photo,
          isOwner: p.is_owner === 1,
        },
      };
    });
  }

  // Get School Updates Channel, Admins, and Posts (newest at top)
  app.get('/api/school-updates', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const channelRow = db
      .prepare('SELECT id, name, description, channel_photo FROM school_updates_channel WHERE id = ?')
      .get('main') as
      | { id: string; name: string; description: string; channel_photo: string | null }
      | undefined;

    const followersRow = db
      .prepare('SELECT COUNT(*) AS count FROM school_updates_followers')
      .get() as { count: number };

    const isFollowingRow = db
      .prepare('SELECT 1 FROM school_updates_followers WHERE user_id = ?')
      .get(user.id);

    res.json({
      channel: {
        name: channelRow?.name || 'School Updates',
        description:
          channelRow?.description ||
          'Stay informed about what is happening at Kenpoly. Important school announcements and campus updates.',
        channelPhoto: channelRow?.channel_photo ?? null,
        followersCount: followersRow.count,
        isFollowing: Boolean(isFollowingRow),
        isAdmin: isSchoolUpdatesAdmin(user),
        isOwner: user.isOwner,
      },
      admins: getSchoolUpdatesAdminsList(),
      posts: hydrateSchoolUpdatePosts(user.id),
    });
  });

  // Follow / Unfollow School Updates Channel
  app.post('/api/school-updates/follow', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const existing = db
      .prepare('SELECT 1 FROM school_updates_followers WHERE user_id = ?')
      .get(userId);

    let following = false;
    if (existing) {
      db.prepare('DELETE FROM school_updates_followers WHERE user_id = ?').run(userId);
      following = false;
    } else {
      db.prepare(
        'INSERT INTO school_updates_followers (user_id, created_at) VALUES (?, ?)',
      ).run(userId, Date.now());
      following = true;
    }

    const followersRow = db
      .prepare('SELECT COUNT(*) AS count FROM school_updates_followers')
      .get() as { count: number };

    res.json({ following, followersCount: followersRow.count });
  });

  // Update School Updates Channel Photo / Description (App Owner only)
  app.patch(
    '/api/school-updates/channel',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('channelPhoto')),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!user.isOwner) {
        removeUploadedFile(req.file);
        res.status(403).json({ error: 'Only the App Owner can update channel info.' });
        return;
      }

      const existing = db
        .prepare('SELECT description, channel_photo FROM school_updates_channel WHERE id = ?')
        .get('main') as { description: string; channel_photo: string | null } | undefined;

      const hasDesc = typeof req.body?.description === 'string';
      const nextDesc = hasDesc
        ? req.body.description.trim()
        : existing?.description || 'Important school announcements and campus updates.';

      if (nextDesc.length > 300) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Description cannot exceed 300 characters.' });
        return;
      }

      const oldPhoto = existing?.channel_photo ?? null;
      const nextPhoto = req.file ? `/uploads/${req.file.filename}` : oldPhoto;

      db.prepare(
        'UPDATE school_updates_channel SET description = ?, channel_photo = ?, updated_at = ? WHERE id = ?',
      ).run(nextDesc, nextPhoto, Date.now(), 'main');

      if (req.file && oldPhoto && oldPhoto !== nextPhoto) {
        removeMediaUrlFile(oldPhoto);
      }

      res.json({ description: nextDesc, channelPhoto: nextPhoto });
    },
  );

  // Create School Updates Post (ONLY Admins: App Owner or added Admins)
  app.post(
    '/api/school-updates/posts',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 10)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const uploadedFiles = getUploadedFiles(req);

      if (!isSchoolUpdatesAdmin(user)) {
        removeUploadedFiles(uploadedFiles);
        res.status(403).json({ error: 'Only Admins can post in School Updates.' });
        return;
      }

      const body = req.body ?? {};
      const type =
        typeof body.type === 'string' ? body.type.trim() : uploadedFiles.length > 0 ? '' : 'text';
      const content = typeof body.content === 'string' ? body.content.trim() : '';

      if (type !== 'text' && type !== 'photo' && type !== 'video') {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Post type must be text, photo, or video.' });
        return;
      }

      if (content.length > 2000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Post text cannot exceed 2000 characters.' });
        return;
      }

      if (type === 'text' && !content) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please write an update to post.' });
        return;
      }

      const mediaCheck = validatePostMediaFiles(type, uploadedFiles);
      if (mediaCheck.ok === false) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: mediaCheck.error });
        return;
      }

      const postId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = mediaCheck.mediaUrls.length > 0 ? JSON.stringify(mediaCheck.mediaUrls) : null;

      db.prepare(
        `INSERT INTO school_updates_posts (id, author_id, type, content, media_url, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(postId, user.id, type, content, mediaCheck.mediaUrl, mediaUrlsJson, createdAt);

      // Notify real users about new School Update
      const recipients = db
        .prepare('SELECT id FROM users WHERE id != ?')
        .all(user.id) as Array<{ id: string }>;
      const snippet = content
        ? content.slice(0, 120)
        : type === 'photo'
          ? 'Posted new photos in School Updates'
          : 'Posted a new video in School Updates';

      for (const r of recipients) {
        createNotification({
          userId: r.id,
          actorId: user.id,
          type: 'admin_announcement',
          entityId: postId,
          messageText: `School Updates: ${snippet}`,
        });
      }

      res.status(201).json({
        post: {
          id: postId,
          authorId: user.id,
          type,
          content,
          mediaUrl: mediaCheck.mediaUrl,
          mediaUrls: mediaCheck.mediaUrls,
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
      });
    },
  );

  // Delete School Updates Post (App Owner or posting Admin)
  app.delete('/api/school-updates/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const post = db
      .prepare('SELECT id, author_id, media_url, media_urls FROM school_updates_posts WHERE id = ?')
      .get(postId) as
      | { id: string; author_id: string; media_url: string | null; media_urls: string | null }
      | undefined;

    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }

    if (!user.isOwner && !(post.author_id === user.id && isSchoolUpdatesAdmin(user))) {
      res.status(403).json({ error: 'Only the App Owner or posting Admin can delete this update.' });
      return;
    }

    db.prepare('DELETE FROM school_updates_posts WHERE id = ?').run(postId);
    removeMediaUrlList(post.media_url, post.media_urls);
    res.json({ ok: true });
  });

  // React to School Updates Post (Like, Love, Fire, Wow — all real users)
  app.post('/api/school-updates/posts/:id/react', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const postId = req.params.id;
    const reaction = typeof req.body?.reaction === 'string' ? req.body.reaction.trim() : '';

    if (reaction !== 'like' && reaction !== 'love' && reaction !== 'fire' && reaction !== 'wow') {
      res.status(400).json({ error: 'Invalid reaction. Use like, love, fire, or wow.' });
      return;
    }

    const postExists = db
      .prepare('SELECT id FROM school_updates_posts WHERE id = ?')
      .get(postId);
    if (!postExists) {
      res.status(404).json({ error: 'School update post not found.' });
      return;
    }

    const existing = db
      .prepare('SELECT reaction FROM school_updates_reactions WHERE post_id = ? AND user_id = ?')
      .get(postId, userId) as { reaction: string } | undefined;

    let myReaction: 'like' | 'love' | 'fire' | 'wow' | null = null;
    if (existing && existing.reaction === reaction) {
      db.prepare('DELETE FROM school_updates_reactions WHERE post_id = ? AND user_id = ?').run(
        postId,
        userId,
      );
      myReaction = null;
    } else if (existing) {
      db.prepare(
        'UPDATE school_updates_reactions SET reaction = ?, created_at = ? WHERE post_id = ? AND user_id = ?',
      ).run(reaction, Date.now(), postId, userId);
      myReaction = reaction;
    } else {
      db.prepare(
        'INSERT INTO school_updates_reactions (post_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)',
      ).run(postId, userId, reaction, Date.now());
      myReaction = reaction;
    }

    const rows = db
      .prepare('SELECT reaction, COUNT(*) AS c FROM school_updates_reactions WHERE post_id = ? GROUP BY reaction')
      .all(postId) as Array<{ reaction: 'like' | 'love' | 'fire' | 'wow'; c: number }>;

    const reactions = { like: 0, love: 0, fire: 0, wow: 0 };
    for (const r of rows) {
      reactions[r.reaction] = r.c;
    }

    res.json({ myReaction, reactions });
  });

  // Search Real Users to Add as School Updates Admin (App Owner ONLY)
  app.get('/api/school-updates/admins/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.isOwner) {
      res.status(403).json({ error: 'Only the App Owner can manage School Updates Admins.' });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ users: [] });
      return;
    }

    const pattern = `%${q}%`;
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM users u
         WHERE u.is_owner = 0
           AND u.id NOT IN (SELECT user_id FROM school_updates_admins)
           AND (u.full_name LIKE ? OR u.nickname LIKE ?)
         ORDER BY u.full_name ASC
         LIMIT 20`,
      )
      .all(pattern, pattern) as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      users: rows.map((u) => ({
        id: u.id,
        fullName: u.full_name,
        nickname: u.nickname,
        department: u.department,
        level: u.level,
        profilePhoto: u.profile_photo,
        isOwner: u.is_owner === 1,
      })),
    });
  });

  // Add Additional School Updates Admin (App Owner ONLY, up to 6 additional admins)
  app.post('/api/school-updates/admins', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.isOwner) {
      res.status(403).json({ error: 'Only the App Owner can add School Updates Admins.' });
      return;
    }

    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (!targetUserId) {
      res.status(400).json({ error: 'Please select a user to add as Admin.' });
      return;
    }

    const target = db
      .prepare('SELECT id, is_owner FROM users WHERE id = ?')
      .get(targetUserId) as { id: string; is_owner: number } | undefined;

    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (target.is_owner === 1) {
      res.status(400).json({ error: 'App Owner is already the main Admin.' });
      return;
    }

    const already = db
      .prepare('SELECT 1 FROM school_updates_admins WHERE user_id = ?')
      .get(targetUserId);
    if (already) {
      res.status(409).json({ error: 'This user is already a School Updates Admin.' });
      return;
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS count FROM school_updates_admins')
      .get() as { count: number };

    if (countRow.count >= MAX_EXTRA_CHANNEL_ADMINS) {
      res.status(400).json({ error: 'You can only add up to 6 additional admins.' });
      return;
    }

    db.prepare(
      'INSERT INTO school_updates_admins (user_id, added_by, created_at) VALUES (?, ?, ?)',
    ).run(targetUserId, user.id, Date.now());

    res.status(201).json({ admins: getSchoolUpdatesAdminsList() });
  });

  // Remove Additional School Updates Admin (App Owner ONLY)
  app.delete('/api/school-updates/admins/:userId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.isOwner) {
      res.status(403).json({ error: 'Only the App Owner can remove School Updates Admins.' });
      return;
    }

    const targetUserId = req.params.userId;
    if (targetUserId === user.id) {
      res.status(400).json({ error: 'Cannot remove main App Owner Admin.' });
      return;
    }

    db.prepare('DELETE FROM school_updates_admins WHERE user_id = ?').run(targetUserId);
    res.json({ admins: getSchoolUpdatesAdminsList() });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    // Vite 8.3.0's built-in /@vite/client still attempts a WebSocket connection on port 24678
    // even with hmr: false, which throws an uncaught error behind the reverse proxy.
    // Serve a clean shim implementing style injection and no-op HMR hooks without WebSockets.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document
      .querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]')
      .forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
const BaseHTMLElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseHTMLElement {
  close() {}
}
`.trimStart());
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Real Kenpoly Society server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
