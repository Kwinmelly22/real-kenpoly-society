import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import {
  BOOST_PLANS,
  KENPOLY_DEPARTMENTS,
  KENPOLY_LEVELS,
  isValidArtistCategory,
  isValidDepartment,
  isValidLevel,
  isValidMarketplaceCategory,
  isValidNickname,
  isValidPin,
} from './src/constants/kenpoly.ts';
import {
  OWNER_BIO,
  createSession,
  deleteSession,
  extractBearerToken,
  extractCookieToken,
  getUserFromToken,
  hashPin,
  hashSessionToken,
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
import {
  checkSupabaseSchemaHealth,
  deleteEventFromSupabase,
  deleteMarketplaceItemFromSupabase,
  deletePostFromSupabase,
  deleteRealGistPostFromSupabase,
  deleteSchoolUpdatePostFromSupabase,
  deleteSessionFromSupabase,
  deleteStatusFromSupabase,
  hydrateAllFromSupabase,
  refreshArtistsFromSupabase,
  removeSupabaseStorageUrl,
  restoreSessionFromSupabase,
  syncArtistBookingToSupabase,
  syncArtistFollowToSupabase,
  syncArtistProfileToSupabase,
  syncBlockToSupabase,
  syncBoostRequestToSupabase,
  syncCommentToSupabase,
  syncEventToSupabase,
  syncFollowToSupabase,
  syncGroupMembershipToSupabase,
  syncGroupMessageToSupabase,
  syncGroupMetaToSupabase,
  syncLikeToSupabase,
  syncMarketplaceItemToSupabase,
  syncMarketplaceOrderToSupabase,
  syncMessageToSupabase,
  syncNotificationToSupabase,
  syncPostToSupabase,
  syncProfileToSupabase,
  syncRealGistPostToSupabase,
  syncSchoolUpdatePostToSupabase,
  syncSchoolUpdatesChannelToSupabase,
  syncSessionToSupabase,
  syncStatusToSupabase,
  syncStatusViewToSupabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
  withServerTimeout,
  supabaseServer,
} from './server/supabaseSync.ts';

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const MAX_POST_PHOTOS = 5;
const MAX_EXTRA_CHANNEL_ADMINS = 6;
const SESSION_COOKIE_NAME = 'kenpoly_session';

function loadFirebaseAppletConfig(): {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
} {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return parsed;
      }
    }
  } catch {
    // Fallback below
  }
  return {
    apiKey: process.env.FIREBASE_API_KEY || '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  };
}

function getFirebaseApiKey(): string {
  return loadFirebaseAppletConfig().apiKey;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  displayName: string;
}> {
  const apiKey = getFirebaseApiKey();
  if (!apiKey) {
    throw new Error('Firebase API key is not configured on the server.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      },
    );
    const data = (await res.json().catch(() => ({}))) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
      error?: { message?: string };
    };
    if (!res.ok || !Array.isArray(data.users) || !data.users[0]?.localId) {
      throw new Error(data.error?.message || 'Invalid Firebase session.');
    }
    const fbUser = data.users[0];
    return {
      uid: fbUser.localId!,
      email: typeof fbUser.email === 'string' ? fbUser.email : '',
      displayName: typeof fbUser.displayName === 'string' ? fbUser.displayName : '',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface SupabaseProfileRow {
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
  created_at: string;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function fetchSupabaseProfileByNickname(rawNickname: string): Promise<{
  profile: SupabaseProfileRow | null;
  tableMissing: boolean;
  errorMessage: string | null;
}> {
  const cleanNick = rawNickname.trim();
  const targetLower = cleanNick.toLowerCase();
  if (!targetLower) {
    return { profile: null, tableMissing: false, errorMessage: null };
  }

  let { data, error } = await withServerTimeout(
    supabaseServer
      .from('profiles')
      .select('*')
      .ilike('nickname', escapeLikePattern(cleanNick))
      .limit(10),
    5000,
  );

  if (error) {
    const missing =
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      Boolean(error.message && error.message.includes('public.profiles'));
    return {
      profile: null,
      tableMissing: missing,
      errorMessage: error.message || 'Could not reach Supabase.',
    };
  }

  const rows = Array.isArray(data) ? (data as SupabaseProfileRow[]) : [];
  const exact = rows.find((r) => r.nickname.trim().toLowerCase() === targetLower) || null;
  return { profile: exact, tableMissing: false, errorMessage: null };
}

function createPersistentSession(userId: string): string {
  const token = createSession(userId);
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  const expiresAt = now + 365 * 24 * 60 * 60 * 1000;
  void syncSessionToSupabase(tokenHash, userId, now, expiresAt);
  return token;
}

function buildCookieFlags(req: Request, maxAgeSeconds: number): string {
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'] : '';
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  const isHttps =
    req.secure ||
    forwardedProto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://');
  if (isHttps) {
    return `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`;
  }
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function setSessionCookie(req: Request, res: Response, token: string) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${buildCookieFlags(req, 365 * 24 * 60 * 60)}`,
  );
}

function clearSessionCookie(req: Request, res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; ${buildCookieFlags(req, 0)}`,
  );
}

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
  limits: { fileSize: 35 * 1024 * 1024 },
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
  limits: { fileSize: 35 * 1024 * 1024 },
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
  if (!mediaUrl) return;
  if (mediaUrl.includes('/storage/v1/object/public/')) {
    void removeSupabaseStorageUrl(mediaUrl);
    return;
  }
  if (!mediaUrl.startsWith('/uploads/')) return;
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

function validateVideoDurationInput(rawDuration: unknown): { ok: true } | { ok: false; error: string } {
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

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const token =
      extractBearerToken(req.headers.authorization) ??
      extractCookieToken(req.headers.cookie, SESSION_COOKIE_NAME);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let user = getUserFromToken(token);
    if (!user) {
      user = await restoreSessionFromSupabase(hashSessionToken(token));
    }
    if (!user) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }
    req.user = user;
    req.authToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user?.isOwner) {
    res.status(403).json({ error: 'Owner access required.' });
    return;
  }
  next();
}

const BORI_MAP_BOUNDS = {
  south: 4.645,
  west: 7.328,
  north: 4.700,
  east: 7.402,
};

function isInsideBoriMap(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= BORI_MAP_BOUNDS.south &&
    lat <= BORI_MAP_BOUNDS.north &&
    lng >= BORI_MAP_BOUNDS.west &&
    lng <= BORI_MAP_BOUNDS.east
  );
}

function getWatDateKey(timestamp = Date.now()): string {
  // Use Africa/Lagos (WAT UTC+1) calendar day for Bori / Kenpoly
  const watDate = new Date(timestamp + 60 * 60 * 1000);
  return watDate.toISOString().slice(0, 10);
}

function getWatStartOfTodayMs(timestamp = Date.now()): number {
  const dateKey = getWatDateKey(timestamp);
  const utcMidnight = Date.parse(`${dateKey}T00:00:00.000Z`);
  return utcMidnight - 60 * 60 * 1000;
}

function formatBoostEndsLabel(expiresAt: number | null, now = Date.now()): string | null {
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

function formatNaira(amount: number): string {
  return `₦${Number(amount).toLocaleString('en-NG')}`;
}

interface MarketplaceRow {
  id: string;
  seller_id: string;
  title: string;
  price_ngn: number;
  category: string;
  description: string;
  location: string;
  media_type: 'photo' | 'video';
  media_urls: string;
  status: 'available' | 'reserved' | 'sold';
  reserved_for_user_id: string | null;
  boost_plan: '3_days' | '7_days' | null;
  boost_expires_at: number | null;
  created_at: number;
  updated_at: number;
  full_name: string;
  nickname: string;
  department: string;
  level: string;
  profile_photo: string | null;
  is_owner: number;
}

function hydrateMarketplaceItems(rows: MarketplaceRow[], currentUserId: string) {
  const now = Date.now();
  const itemIds = rows.map((r) => r.id);

  const ordersByItem = new Map<
    string,
    Array<{
      id: string;
      itemId: string;
      buyerId: string;
      sellerId: string;
      orderType: 'buy' | 'offer';
      offerPrice: number;
      note: string;
      status: 'pending' | 'accepted' | 'rejected';
      createdAt: number;
      updatedAt: number;
      buyer: {
        id: string;
        fullName: string;
        nickname: string;
        department: string;
        level: string;
        profilePhoto: string | null;
        isOwner: boolean;
      };
    }>
  >();

  const latestBoostByItem = new Map<string, 'pending' | 'approved' | 'rejected'>();
  const pendingBoostByItem = new Map<
    string,
    {
      id: string;
      itemId: string;
      sellerId: string;
      plan: '3_days' | '7_days';
      amountNgn: number;
      status: 'pending' | 'approved' | 'rejected';
      createdAt: number;
    }
  >();

  const viewerIsOwner = Boolean(
    (
      db.prepare('SELECT is_owner FROM users WHERE id = ?').get(currentUserId) as
        | { is_owner: number }
        | undefined
    )?.is_owner === 1,
  );

  if (itemIds.length > 0) {
    const placeholders = itemIds.map(() => '?').join(', ');
    const orderRows = db
      .prepare(
        `SELECT o.id, o.item_id, o.buyer_id, o.seller_id, o.order_type, o.offer_price, o.note, o.status, o.created_at, o.updated_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM marketplace_orders o
         JOIN users u ON u.id = o.buyer_id
         WHERE o.item_id IN (${placeholders})
         ORDER BY o.created_at DESC`,
      )
      .all(...itemIds) as Array<{
      id: string;
      item_id: string;
      buyer_id: string;
      seller_id: string;
      order_type: 'buy' | 'offer';
      offer_price: number;
      note: string;
      status: 'pending' | 'accepted' | 'rejected';
      created_at: number;
      updated_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    for (const o of orderRows) {
      // Orders visible to seller or that specific buyer
      if (o.seller_id !== currentUserId && o.buyer_id !== currentUserId) continue;
      const list = ordersByItem.get(o.item_id) || [];
      list.push({
        id: o.id,
        itemId: o.item_id,
        buyerId: o.buyer_id,
        sellerId: o.seller_id,
        orderType: o.order_type,
        offerPrice: o.offer_price,
        note: o.note,
        status: o.status,
        createdAt: o.created_at,
        updatedAt: o.updated_at,
        buyer: {
          id: o.buyer_id,
          fullName: o.full_name,
          nickname: o.nickname,
          department: o.department,
          level: o.level,
          profilePhoto: o.profile_photo,
          isOwner: o.is_owner === 1,
        },
      });
      ordersByItem.set(o.item_id, list);
    }

    const boostRows = db
      .prepare(
        `SELECT id, item_id, seller_id, plan, amount_ngn, status, created_at
         FROM marketplace_boost_requests
         WHERE item_id IN (${placeholders})
         ORDER BY created_at DESC`,
      )
      .all(...itemIds) as Array<{
      id: string;
      item_id: string;
      seller_id: string;
      plan: '3_days' | '7_days';
      amount_ngn: number;
      status: 'pending' | 'approved' | 'rejected';
      created_at: number;
    }>;

    for (const br of boostRows) {
      if (!latestBoostByItem.has(br.item_id)) {
        latestBoostByItem.set(br.item_id, br.status);
        if (br.status === 'pending' && (viewerIsOwner || br.seller_id === currentUserId)) {
          pendingBoostByItem.set(br.item_id, {
            id: br.id,
            itemId: br.item_id,
            sellerId: br.seller_id,
            plan: br.plan,
            amountNgn: br.amount_ngn,
            status: br.status,
            createdAt: br.created_at,
          });
        }
      }
    }
  }

  return rows.map((r) => {
    const mediaUrls = parseMediaUrls(null, r.media_urls);
    const isSponsored =
      r.status !== 'sold' &&
      typeof r.boost_expires_at === 'number' &&
      r.boost_expires_at > now;

    return {
      id: r.id,
      sellerId: r.seller_id,
      title: r.title,
      priceNgn: r.price_ngn,
      category: r.category,
      description: r.description,
      location: r.location,
      mediaType: r.media_type,
      mediaUrls,
      status: r.status,
      reservedForUserId: r.reserved_for_user_id,
      boostPlan: isSponsored ? r.boost_plan : null,
      boostExpiresAt: isSponsored ? r.boost_expires_at : null,
      isSponsored,
      boostEndsLabel: isSponsored ? formatBoostEndsLabel(r.boost_expires_at, now) : null,
      latestBoostStatus: latestBoostByItem.get(r.id) ?? null,
      pendingBoostRequest: pendingBoostByItem.get(r.id) ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      seller: {
        id: r.seller_id,
        fullName: r.full_name,
        nickname: r.nickname,
        department: r.department,
        level: r.level,
        profilePhoto: r.profile_photo,
        isOwner: r.is_owner === 1,
      },
      orders: ordersByItem.get(r.id) || [],
    };
  });
}

function getHydratedMarketplaceItemById(itemId: string, currentUserId: string) {
  const row = db
    .prepare(
      `SELECT m.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
       FROM marketplace_items m
       JOIN users u ON u.id = m.seller_id
       WHERE m.id = ?`,
    )
    .get(itemId) as MarketplaceRow | undefined;
  if (!row) return null;
  return hydrateMarketplaceItems([row], currentUserId)[0] ?? null;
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
  const row = db
    .prepare(
      'SELECT COUNT(*) AS member_count FROM department_group_members WHERE department = ? AND level = ?',
    )
    .get(department, level) as { member_count: number } | undefined;
  return row ? Number(row.member_count || 0) : 0;
}

type NotificationType =
  | 'follow'
  | 'like'
  | 'comment'
  | 'mention'
  | 'message'
  | 'dept_join'
  | 'group_message'
  | 'admin_announcement'
  | 'event_reminder'
  | 'event_comment'
  | 'gist_like'
  | 'gist_comment'
  | 'crush_like'
  | 'crush_comment'
  | 'market_order'
  | 'market_offer'
  | 'boost_update'
  | 'artist_follow'
  | 'artist_booking';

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

  const notifId = crypto.randomUUID();
  const createdAt = Date.now();
  db.prepare(
    `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message_text, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(notifId, userId, actorId, type, entityId, messageText, createdAt);

  void syncNotificationToSupabase({
    id: notifId,
    user_id: userId,
    actor_id: actorId,
    type,
    entity_id: entityId,
    message_text: messageText,
    is_read: false,
    created_at: createdAt,
  });
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function dispatchDueEventReminders() {
  const now = Date.now();
  const horizon = now + ONE_DAY_MS;
  const dueEvents = db
    .prepare(
      `SELECT id, title, location, event_date, event_time
       FROM events
       WHERE event_at > ? AND event_at <= ?`,
    )
    .all(now, horizon) as Array<{
    id: string;
    title: string;
    location: string;
    event_date: string;
    event_time: string;
  }>;

  if (dueEvents.length === 0) return;

  const findGoingStmt = db.prepare(
    `SELECT r.user_id
     FROM event_rsvps r
     WHERE r.event_id = ?
       AND r.status = 'going'
       AND NOT EXISTS (
         SELECT 1 FROM event_reminders_sent s
         WHERE s.event_id = r.event_id AND s.user_id = r.user_id
       )`,
  );
  const markSentStmt = db.prepare(
    'INSERT OR IGNORE INTO event_reminders_sent (event_id, user_id, sent_at) VALUES (?, ?, ?)',
  );

  for (const ev of dueEvents) {
    const attendees = findGoingStmt.all(ev.id) as Array<{ user_id: string }>;
    for (const attendee of attendees) {
      const result = markSentStmt.run(ev.id, attendee.user_id, now);
      if (result.changes > 0) {
        createNotification({
          userId: attendee.user_id,
          actorId: null,
          type: 'event_reminder',
          entityId: ev.id,
          messageText: `Event reminder: "${ev.title}" is happening soon (${ev.event_date} at ${ev.event_time}) at ${ev.location}.`,
        });
      }
    }
  }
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
  await hydrateAllFromSupabase();

  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT) || 3000;

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Public Contact Us form endpoint
  app.post('/api/contact', (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({ error: 'Please enter your name.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (message.length < 5 || message.length > 3000) {
      res.status(400).json({ error: 'Please enter your message (at least 5 characters).' });
      return;
    }

    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO contact_messages (id, name, email, message, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, name, email, message, Date.now());

    res.status(201).json({
      ok: true,
      id,
      message: 'Message sent! Thank you for contacting Real Kenpoly Society.',
    });
  });

  app.get('/api/supabase/health', requireAuth, async (_req, res) => {
    const health = await checkSupabaseSchemaHealth();
    res.json(health);
  });

  // Serve public Firebase web config
  app.get('/api/firebase-config', (_req, res) => {
    const cfg = loadFirebaseAppletConfig();
    res.json({
      ...cfg,
      configured: Boolean(cfg.apiKey),
    });
  });

  // Check if a nickname already exists across SQLite or Supabase
  app.get('/api/auth/check-nickname', async (req, res) => {
    const raw = typeof req.query.nickname === 'string' ? req.query.nickname.trim() : '';
    const targetLower = raw.toLowerCase();
    if (!targetLower) {
      res.json({ exists: false });
      return;
    }

    const existingLocal = db
      .prepare('SELECT id FROM users WHERE nickname_lower = ?')
      .get(targetLower) as { id: string } | undefined;
    if (existingLocal) {
      res.json({ exists: true });
      return;
    }

    try {
      const sbLookup = await fetchSupabaseProfileByNickname(raw);
      if (sbLookup.profile) {
        res.json({ exists: true });
        return;
      }
    } catch {
      // Non-blocking fallback
    }

    res.json({ exists: false });
  });

  // Verify pre-Firebase legacy users so existing accounts transparently migrate onto Firebase Auth on sign-in
  app.post('/api/auth/verify-legacy-credentials', async (req, res) => {
    const body = req.body ?? {};
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';

    if (!nickname || !isValidPin(pin)) {
      res.json({ status: 'not_found' });
      return;
    }

    const nicknameLower = nickname.toLowerCase();
    const rateKey = `${req.ip}:${nicknameLower}`;
    if (!checkSignInRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many failed attempts. Please wait a few minutes and try again.' });
      return;
    }

    const localRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, pin_hash, firebase_uid, profile_photo
         FROM users WHERE nickname_lower = ?`,
      )
      .get(nicknameLower) as
      | {
          id: string;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          pin_hash: string;
          firebase_uid: string | null;
          profile_photo: string | null;
        }
      | undefined;

    if (localRow) {
      if (localRow.firebase_uid) {
        recordFailedSignIn(rateKey);
        res.json({ status: 'already_migrated' });
        return;
      }
      if (!verifyPin(pin, localRow.pin_hash)) {
        recordFailedSignIn(rateKey);
        res.json({ status: 'wrong_pin' });
        return;
      }
      clearFailedSignIn(rateKey);
      res.json({
        status: 'legacy_match',
        user: {
          id: localRow.id,
          fullName: localRow.full_name,
          nickname: localRow.nickname,
          department: localRow.department,
          level: localRow.level,
          profilePhoto: localRow.profile_photo,
        },
      });
      return;
    }

    try {
      const sbLookup = await fetchSupabaseProfileByNickname(nickname);
      if (sbLookup.profile) {
        if (String(sbLookup.profile.pin) !== pin) {
          recordFailedSignIn(rateKey);
          res.json({ status: 'wrong_pin' });
          return;
        }
        clearFailedSignIn(rateKey);
        res.json({
          status: 'legacy_match',
          user: {
            id: sbLookup.profile.id,
            fullName: sbLookup.profile.full_name || sbLookup.profile.nickname,
            nickname: sbLookup.profile.nickname,
            department: sbLookup.profile.department,
            level: sbLookup.profile.level,
            profilePhoto: sbLookup.profile.profile_picture_url || null,
          },
        });
        return;
      }
    } catch {
      // Ignore Supabase network failures here
    }

    res.json({ status: 'not_found' });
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
  app.post('/api/auth/signup', maybeMulter(profilePhotoUpload.single('profilePhoto')), async (req, res) => {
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
      res.status(400).json({ error: 'PIN must be at least 6 digits.' });
      return;
    }

    if (pin !== confirmPin) {
      removeUploadedFile(req.file);
      res.status(400).json({ error: 'PINs do not match.' });
      return;
    }

    const nicknameLower = nicknameRaw.toLowerCase();
    const existingLocal = db
      .prepare('SELECT id FROM users WHERE nickname_lower = ?')
      .get(nicknameLower) as { id: string } | undefined;

    if (existingLocal) {
      removeUploadedFile(req.file);
      res.status(409).json({ error: 'Nickname don already exist' });
      return;
    }

    // Also check Supabase profiles for uniqueness (5s timeout, non-fatal if unreachable)
    try {
      const sbLookup = await fetchSupabaseProfileByNickname(nicknameRaw);
      if (sbLookup.profile) {
        removeUploadedFile(req.file);
        res.status(409).json({ error: 'Nickname don already exist' });
        return;
      }
    } catch {
      // Continue with local check if offline
    }

    let verifiedFirebaseUid: string | null =
      typeof body.firebaseUid === 'string' && body.firebaseUid.trim().length > 0
        ? body.firebaseUid.trim().slice(0, 128)
        : null;
    const rawIdToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    if (rawIdToken && getFirebaseApiKey()) {
      try {
        const verified = await verifyFirebaseIdToken(rawIdToken);
        verifiedFirebaseUid = verified.uid;
      } catch {
        removeUploadedFile(req.file);
        res.status(401).json({ error: 'Could not verify Firebase signup session.' });
        return;
      }
    }

    // First registered real account is designated app owner with automatic protected bio
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    const isOwner = countRow.count === 0 ? 1 : 0;
    const initialBio = isOwner ? OWNER_BIO : '';

    const requestedId = typeof body.id === 'string' ? body.id.trim() : '';
    const userId = /^[a-f0-9-]{16,64}$/i.test(requestedId) ? requestedId : crypto.randomUUID();
    const pinHash = hashPin(pin);
    const profilePhotoUrl = req.file
      ? await uploadFileToSupabaseStorage('avatars', req.file)
      : null;
    const createdAt = Date.now();

    try {
      db.prepare(
        `INSERT INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'light', ?, ?, ?, ?)`,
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
        verifiedFirebaseUid,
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
      res.status(409).json({ error: 'Nickname don already exist' });
      return;
    }

    // Persist profile & group membership directly to Supabase
    try {
      const { error: upsertErr } = await withServerTimeout(
        supabaseServer.from('profiles').upsert(
          {
            id: userId,
            full_name: fullName,
            nickname: nicknameRaw,
            pin,
            department,
            level,
            bio: initialBio,
            profile_picture_url: profilePhotoUrl,
            is_owner: isOwner === 1,
            department_unlocked: false,
            theme: 'light',
            last_seen_at: createdAt,
            created_at: new Date(createdAt).toISOString(),
          },
          { onConflict: 'id' },
        ),
        5000,
      );
      if (upsertErr) {
        await withServerTimeout(
          supabaseServer.from('profiles').upsert(
            {
              id: userId,
              nickname: nicknameRaw,
              pin,
              department,
              level,
              created_at: new Date(createdAt).toISOString(),
            },
            { onConflict: 'id' },
          ),
          5000,
        );
      }
    } catch {
      // Non-blocking fallback
    }
    void syncGroupMembershipToSupabase(userId);

    const createdRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, profile_photo, created_at
         FROM users WHERE id = ?`,
      )
      .get(userId) as {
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

    const token = createPersistentSession(userId);
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: formatPublicUserRow(createdRow),
      message: 'Account created!',
    });
  });

  // Sign In (local DB fallback / API tests)
  app.post('/api/auth/signin', (req, res) => {
    const body = req.body ?? {};
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';

    if (!nickname || !pin) {
      res.status(400).json({ error: 'Nickname and PIN (min 6 digits) are required.' });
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

    if (!row) {
      recordFailedSignIn(rateKey);
      res.status(401).json({ error: 'Account no exist, please Create Account first' });
      return;
    }

    if (!isValidPin(pin) || !verifyPin(pin, row.pin_hash)) {
      recordFailedSignIn(rateKey);
      res.status(401).json({ error: 'Wrong PIN for this nickname' });
      return;
    }

    clearFailedSignIn(rateKey);
    const token = createPersistentSession(row.id);
    setSessionCookie(req, res, token);

    res.json({
      token,
      user: formatPublicUserRow(row),
    });
  });

  // Supabase-Verified Session Creation (verifies nickname & PIN against Supabase profiles, preserves existing data)
  app.post('/api/auth/supabase-session', async (req, res) => {
    const body = req.body ?? {};
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const fullNameOverride = typeof body.fullName === 'string' ? body.fullName.trim() : '';

    if (!nickname || !isValidPin(pin)) {
      res.status(400).json({ error: 'Nickname and PIN (min 6 digits) are required.' });
      return;
    }

    const nicknameLower = nickname.toLowerCase();
    const rateKey = `${req.ip}:${nicknameLower}`;
    if (!checkSignInRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many failed attempts. Please wait a few minutes and try again.' });
      return;
    }

    const lookup = await fetchSupabaseProfileByNickname(nickname);
    if (lookup.tableMissing) {
      res.status(503).json({
        error: 'Supabase profiles table has not been created yet.',
        tableMissing: true,
      });
      return;
    }
    if (lookup.errorMessage) {
      res.status(502).json({ error: lookup.errorMessage });
      return;
    }
    if (!lookup.profile) {
      recordFailedSignIn(rateKey);
      res.status(401).json({ error: 'Nickname not found, create account' });
      return;
    }
    if (String(lookup.profile.pin) !== pin) {
      recordFailedSignIn(rateKey);
      res.status(401).json({ error: 'Wrong PIN for this nickname' });
      return;
    }

    clearFailedSignIn(rateKey);
    const sbProfile = lookup.profile;
    const sbNickname = sbProfile.nickname.trim();
    const sbNicknameLower = sbNickname.toLowerCase();
    const validDept = isValidDepartment(sbProfile.department)
      ? sbProfile.department
      : KENPOLY_DEPARTMENTS[0];
    const validLevel = isValidLevel(sbProfile.level) ? sbProfile.level : KENPOLY_LEVELS[0];

    let row = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at
         FROM users WHERE id = ? OR nickname_lower = ? LIMIT 1`,
      )
      .get(sbProfile.id, sbNicknameLower) as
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

    if (!row) {
      const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
      const isOwner = Boolean(sbProfile.is_owner) || countRow.count === 0 ? 1 : 0;
      const initialBio = isOwner
        ? OWNER_BIO
        : typeof sbProfile.bio === 'string'
          ? sbProfile.bio
          : '';
      const displayName =
        typeof sbProfile.full_name === 'string' && sbProfile.full_name.trim().length >= 2
          ? sbProfile.full_name.trim()
          : fullNameOverride.length >= 2 && fullNameOverride.length <= 80
            ? fullNameOverride
            : sbNickname;
      const sbPhoto =
        typeof sbProfile.profile_picture_url === 'string' && sbProfile.profile_picture_url
          ? sbProfile.profile_picture_url
          : null;
      const parsedCreated = Date.parse(sbProfile.created_at);
      const createdAt = Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : Date.now();
      const newHash = hashPin(pin);

      db.prepare(
        `INSERT INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        sbProfile.id,
        displayName,
        sbNickname,
        sbNicknameLower,
        validDept,
        validLevel,
        initialBio,
        isOwner,
        sbProfile.department_unlocked ? 1 : 0,
        sbProfile.theme === 'dark' ? 'dark' : 'light',
        newHash,
        sbPhoto,
        createdAt,
      );

      if (!sbProfile.department_unlocked) {
        db.prepare(
          'INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
        ).run(sbProfile.id, validDept, validLevel, createdAt);
        db.prepare(
          'UPDATE department_groups SET member_count = (SELECT COUNT(*) FROM department_group_members m WHERE m.department = department_groups.department) WHERE department = ?',
        ).run(validDept);
        db.prepare(
          'UPDATE department_level_groups SET member_count = (SELECT COUNT(*) FROM department_group_members m WHERE m.department = department_level_groups.department AND m.level = department_level_groups.level) WHERE group_key = ?',
        ).run(makeGroupKey(validDept, validLevel));
      }

      row = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, created_at
           FROM users WHERE id = ?`,
        )
        .get(sbProfile.id) as typeof row;
    } else {
      // Sync display fields, photo & PIN from Supabase without wiping existing local posts/chats/events
      const nextHash = hashPin(pin);
      const nextFullName =
        typeof sbProfile.full_name === 'string' && sbProfile.full_name.trim().length >= 2
          ? sbProfile.full_name.trim()
          : row.full_name;
      const nextPhoto =
        typeof sbProfile.profile_picture_url === 'string' && sbProfile.profile_picture_url
          ? sbProfile.profile_picture_url
          : row.profile_photo;
      const nextBio =
        row.is_owner === 1
          ? OWNER_BIO
          : typeof sbProfile.bio === 'string' && sbProfile.bio.trim().length > 0
            ? sbProfile.bio
            : row.bio;
      db.prepare(
        'UPDATE users SET full_name = ?, nickname = ?, nickname_lower = ?, pin_hash = ?, profile_photo = ?, bio = ? WHERE id = ?',
      ).run(nextFullName, sbNickname, sbNicknameLower, nextHash, nextPhoto, nextBio, row.id);
      row = { ...row, full_name: nextFullName, nickname: sbNickname, pin_hash: nextHash, profile_photo: nextPhoto, bio: nextBio };
    }

    if (!row) {
      res.status(500).json({ error: 'Could not prepare user session.' });
      return;
    }

    void syncProfileToSupabase(row.id);
    void syncGroupMembershipToSupabase(row.id);

    const token = createPersistentSession(row.id);
    setSessionCookie(req, res, token);

    res.json({
      token,
      user: formatPublicUserRow(row),
    });
  });

  // Firebase-Verified Session Exchange (links Firebase UID & restores lifetime session)
  app.post('/api/auth/firebase-session', async (req, res) => {
    const body = req.body ?? {};
    const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    const nicknameBody = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const fullNameBody = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const deptBody = body.department;
    const levelBody = body.level;
    const pinBody = typeof body.pin === 'string' ? body.pin : '';
    const photoBody = typeof body.profilePhoto === 'string' && body.profilePhoto.trim() ? body.profilePhoto.trim() : null;

    if (!idToken) {
      res.status(401).json({ error: 'Missing Firebase authentication token.' });
      return;
    }

    if (!getFirebaseApiKey()) {
      res.status(503).json({
        error: 'Firebase API key is not configured on the server. Add FIREBASE_API_KEY in Settings > Secrets.',
      });
      return;
    }

    let verified: { uid: string; email: string; displayName: string };
    try {
      verified = await verifyFirebaseIdToken(idToken);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid or expired Firebase session.',
      });
      return;
    }

    const emailNick = verified.email.includes('@') ? verified.email.split('@')[0].trim() : '';
    const rawNickname = nicknameBody || verified.displayName.trim() || emailNick;
    if (!rawNickname) {
      res.status(400).json({ error: 'Could not determine nickname from Firebase account.' });
      return;
    }
    const nicknameLower = rawNickname.toLowerCase();

    type DbUserRow = {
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
      firebase_uid: string | null;
      created_at: number;
    };

    let row = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at
         FROM users WHERE firebase_uid = ? OR nickname_lower = ? LIMIT 1`,
      )
      .get(verified.uid, nicknameLower) as DbUserRow | undefined;

    if (!row) {
      // Check Supabase profiles to preserve prior account if SQLite was cleared
      try {
        const sbLookup = await fetchSupabaseProfileByNickname(rawNickname);
        if (sbLookup.profile) {
          const sb = sbLookup.profile;
          const validDept = isValidDepartment(sb.department) ? sb.department : KENPOLY_DEPARTMENTS[0];
          const validLevel = isValidLevel(sb.level) ? sb.level : KENPOLY_LEVELS[0];
          const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
          const isOwner = Boolean(sb.is_owner) || countRow.count === 0 ? 1 : 0;
          const initialBio = isOwner ? OWNER_BIO : typeof sb.bio === 'string' ? sb.bio : '';
          const displayName =
            typeof sb.full_name === 'string' && sb.full_name.trim().length >= 2
              ? sb.full_name.trim()
              : fullNameBody.length >= 2
                ? fullNameBody
                : sb.nickname;
          const sbPhoto =
            typeof sb.profile_picture_url === 'string' && sb.profile_picture_url
              ? sb.profile_picture_url
              : photoBody;
          const parsedCreated = Date.parse(sb.created_at);
          const createdAt = Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : Date.now();
          const pinToHash = isValidPin(pinBody) ? pinBody : String(sb.pin || '000000');

          db.prepare(
            `INSERT INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            sb.id,
            displayName,
            sb.nickname.trim(),
            sb.nickname.trim().toLowerCase(),
            validDept,
            validLevel,
            initialBio,
            isOwner,
            sb.department_unlocked ? 1 : 0,
            sb.theme === 'dark' ? 'dark' : 'light',
            hashPin(pinToHash),
            sbPhoto,
            verified.uid,
            createdAt,
          );

          if (!sb.department_unlocked) {
            db.prepare(
              'INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
            ).run(sb.id, validDept, validLevel, createdAt);
          }

          row = db
            .prepare(
              `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at
               FROM users WHERE id = ?`,
            )
            .get(sb.id) as DbUserRow | undefined;
        }
      } catch {
        // Fallback below
      }
    }

    if (!row) {
      // Create new local user backed by Firebase Auth + Firestore metadata
      const userId = crypto.randomUUID();
      const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
      const isOwner = countRow.count === 0 ? 1 : 0;
      const initialBio = isOwner ? OWNER_BIO : '';
      const validDept = isValidDepartment(deptBody) ? deptBody : KENPOLY_DEPARTMENTS[0];
      const validLevel = isValidLevel(levelBody) ? levelBody : KENPOLY_LEVELS[0];
      const displayName =
        fullNameBody.length >= 2 && fullNameBody.length <= 80 ? fullNameBody : rawNickname;
      const pinToHash = isValidPin(pinBody) ? pinBody : crypto.randomInt(100000, 999999).toString();
      const createdAt = Date.now();

      db.prepare(
        `INSERT INTO users (id, full_name, nickname, nickname_lower, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'light', ?, ?, ?, ?)`,
      ).run(
        userId,
        displayName,
        rawNickname,
        nicknameLower,
        validDept,
        validLevel,
        initialBio,
        isOwner,
        hashPin(pinToHash),
        photoBody,
        verified.uid,
        createdAt,
      );

      db.prepare(
        'INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
      ).run(userId, validDept, validLevel, createdAt);
      db.prepare('UPDATE department_groups SET member_count = member_count + 1 WHERE department = ?').run(
        validDept,
      );
      db.prepare(
        'UPDATE department_level_groups SET member_count = member_count + 1 WHERE group_key = ?',
      ).run(makeGroupKey(validDept, validLevel));

      row = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, bio, is_owner, department_unlocked, theme, pin_hash, profile_photo, firebase_uid, created_at
           FROM users WHERE id = ?`,
        )
        .get(userId) as DbUserRow | undefined;
    } else if (!row.firebase_uid || (isValidPin(pinBody) && !verifyPin(pinBody, row.pin_hash))) {
      const nextPinHash = isValidPin(pinBody) ? hashPin(pinBody) : row.pin_hash;
      db.prepare('UPDATE users SET firebase_uid = ?, pin_hash = ? WHERE id = ?').run(
        verified.uid,
        nextPinHash,
        row.id,
      );
      row = { ...row, firebase_uid: verified.uid, pin_hash: nextPinHash };
    }

    if (!row) {
      res.status(500).json({ error: 'Could not prepare user session.' });
      return;
    }

    void syncProfileToSupabase(row.id);
    void syncGroupMembershipToSupabase(row.id);

    const token = createPersistentSession(row.id);
    setSessionCookie(req, res, token);

    res.json({
      token,
      user: formatPublicUserRow(row),
    });
  });

  // Sync Reset PIN after Supabase update
  app.post('/api/auth/reset-pin', async (req, res) => {
    const body = req.body ?? {};
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const newPin = typeof body.newPin === 'string' ? body.newPin : '';

    if (!nickname || !isValidPin(newPin)) {
      res.status(400).json({ error: 'Nickname and PIN (min 6 digits) are required.' });
      return;
    }

    const lookup = await fetchSupabaseProfileByNickname(nickname);
    if (lookup.tableMissing) {
      res.status(503).json({ error: 'Supabase profiles table has not been created yet.', tableMissing: true });
      return;
    }
    if (!lookup.profile) {
      res.status(404).json({ error: 'Account no exist, please Create Account first' });
      return;
    }
    if (String(lookup.profile.pin) !== newPin) {
      res.status(403).json({ error: 'PIN reset verification failed.' });
      return;
    }

    const nextHash = hashPin(newPin);
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ? OR nickname_lower = ?').run(
      nextHash,
      lookup.profile.id,
      lookup.profile.nickname.trim().toLowerCase(),
    );

    res.json({ ok: true });
  });

  // Sign Out (only ends session; never deletes user posts or profile)
  app.post('/api/auth/signout', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE users SET last_seen_at = 0 WHERE id = ?').run(req.user!.id);
    if (req.authToken) {
      deleteSession(req.authToken);
      void deleteSessionFromSupabase(hashSessionToken(req.authToken));
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Current User (restores & refreshes 365-day persistent session via HttpOnly cookie or Bearer token)
  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) {
      setSessionCookie(req, res, req.authToken);
    }
    res.json({
      token: req.authToken,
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

    void syncFollowToSupabase(currentUserId, targetId, following);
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

    void syncBlockToSupabase(currentUserId, targetId, true);
    void syncFollowToSupabase(currentUserId, targetId, false);
    void syncFollowToSupabase(targetId, currentUserId, false);
    res.json({ blocked: true });
  });

  app.delete('/api/users/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const targetId = req.params.id;
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(
      currentUserId,
      targetId,
    );
    void syncBlockToSupabase(currentUserId, targetId, false);
    res.json({ blocked: false });
  });

  // Upload / Change Own Profile Photo
  app.post(
    '/api/profile/photo',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('profilePhoto')),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!req.file) {
        res.status(400).json({ error: 'Please select a valid photo to upload.' });
        return;
      }

      const newPhotoUrl = await uploadFileToSupabaseStorage('avatars', req.file);
      const oldPhotoUrl = user.profilePhoto;

      db.prepare('UPDATE users SET profile_photo = ? WHERE id = ?').run(newPhotoUrl, user.id);
      if (oldPhotoUrl && oldPhotoUrl !== newPhotoUrl) {
        removeMediaUrlFile(oldPhotoUrl);
      }
      void syncProfileToSupabase(user.id);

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
    void syncProfileToSupabase(user.id);
    void syncGroupMembershipToSupabase(user.id);
  });

  // Update Profile (Full Name, Nickname, Bio, Department & Level if unlocked, optional Change PIN, optional Profile Photo)
  app.patch(
    '/api/profile',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('profilePhoto')),
    async (req: AuthedRequest, res) => {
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
          res.status(400).json({ error: 'New PIN must be at least 6 digits.' });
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

      const nextPhotoUrl = req.file
        ? await uploadFileToSupabaseStorage('avatars', req.file)
        : dbUserRow.profile_photo;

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

      void syncProfileToSupabase(user.id);
      void syncGroupMembershipToSupabase(user.id);
      if (wantsPinChange && newPin) {
        try {
          await supabaseServer.from('profiles').update({ pin: newPin }).eq('id', user.id);
        } catch {
          // Best-effort sync
        }
      }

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
    void syncProfileToSupabase(req.user!.id);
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
  app.delete('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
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

    const eventPhotoRows = db
      .prepare('SELECT photo_url FROM events WHERE organizer_id = ? AND photo_url IS NOT NULL')
      .all(userId) as Array<{ photo_url: string }>;

    const marketMediaRows = db
      .prepare('SELECT media_urls FROM marketplace_items WHERE seller_id = ?')
      .all(userId) as Array<{ media_urls: string }>;

    const boostReceiptRows = db
      .prepare('SELECT receipt_url FROM marketplace_boost_requests WHERE seller_id = ? AND receipt_url IS NOT NULL')
      .all(userId) as Array<{ receipt_url: string }>;

    const boriPlaceRows = db
      .prepare('SELECT photo_urls FROM bori_places WHERE creator_id = ?')
      .all(userId) as Array<{ photo_urls: string }>;

    const artistRows = db
      .prepare('SELECT id, cover_photo_url, portfolio_urls FROM artist_profiles WHERE user_id = ?')
      .all(userId) as Array<{ id: string; cover_photo_url: string | null; portfolio_urls: string }>;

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
    try {
      const ownedArtistIds = artistRows.map((a) => a.id);
      await Promise.all([
        supabaseServer.from('app_sessions').delete().eq('user_id', userId),
        supabaseServer.from('posts').delete().eq('user_id', userId),
        supabaseServer.from('post_likes').delete().eq('user_id', userId),
        supabaseServer.from('post_comments').delete().eq('user_id', userId),
        supabaseServer.from('statuses').delete().eq('user_id', userId),
        supabaseServer.from('status_views').delete().eq('viewer_id', userId),
        supabaseServer.from('follows').delete().or(`follower_id.eq.${userId},following_id.eq.${userId}`),
        supabaseServer.from('notifications').delete().or(`user_id.eq.${userId},actor_id.eq.${userId}`),
        supabaseServer.from('messages').delete().or(`sender_id.eq.${userId},receiver_id.eq.${userId}`),
        supabaseServer.from('group_messages').delete().eq('sender_id', userId),
        supabaseServer.from('marketplace_items').delete().eq('seller_id', userId),
        supabaseServer.from('artist_follows').delete().eq('follower_id', userId),
        ...ownedArtistIds.map((aid) => supabaseServer.from('artist_follows').delete().eq('artist_id', aid)),
        supabaseServer.from('artist_bookings').delete().or(`artist_user_id.eq.${userId},requester_id.eq.${userId}`),
        supabaseServer.from('artist_profiles').delete().eq('user_id', userId),
        supabaseServer.from('profiles').delete().eq('id', userId),
      ]);
    } catch {
      // Best-effort sync
    }
    clearSessionCookie(req, res);

    for (const ap of artistRows) removeMediaUrlList(ap.cover_photo_url, ap.portfolio_urls);

    removeMediaUrlFile(row.profile_photo);
    for (const pm of postMediaRows) removeMediaUrlList(pm.media_url, pm.media_urls);
    for (const cm of commentMediaRows) removeMediaUrlList(null, cm.media_urls);
    for (const dm of dmMediaRows) removeMediaUrlList(dm.media_url, dm.media_urls);
    for (const gm of groupMediaRows) removeMediaUrlList(gm.media_url, gm.media_urls);
    for (const sm of channelMediaRows) removeMediaUrlList(sm.media_url, sm.media_urls);
    for (const ep of eventPhotoRows) removeMediaUrlFile(ep.photo_url);
    for (const mm of marketMediaRows) removeMediaUrlList(null, mm.media_urls);
    for (const br of boostReceiptRows) removeMediaUrlFile(br.receipt_url);
    for (const bp of boriPlaceRows) removeMediaUrlList(null, bp.photo_urls);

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
    async (req: AuthedRequest, res) => {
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

      if (type === 'video') {
        const durCheck = validateVideoDurationInput(body.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: durCheck.error });
          return;
        }
      }

      const recentDup =
        type !== 'video' && uploadedFiles.length === 0
          ? (db
              .prepare(
                `SELECT id FROM posts
                 WHERE user_id = ? AND type = ? AND caption = ? AND created_at > ?
                 ORDER BY created_at DESC LIMIT 1`,
              )
              .get(user.id, type, caption, Date.now() - 4000) as { id: string } | undefined)
          : undefined;
      if (recentDup) {
        res.status(200).json({
          duplicatePrevented: true,
          post: {
            id: recentDup.id,
            userId: user.id,
            type,
            caption,
            mediaUrl: null,
            mediaUrls: [],
            createdAt: Date.now(),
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
        return;
      }

      const uploadedUrls =
        uploadedFiles.length > 0
          ? await uploadFilesToSupabaseStorage('posts', uploadedFiles)
          : [];
      const finalMediaUrls = uploadedUrls.length > 0 ? uploadedUrls : mediaCheck.mediaUrls;
      const finalPrimaryUrl = finalMediaUrls[0] ?? mediaCheck.mediaUrl;

      const postId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = finalMediaUrls.length > 0 ? JSON.stringify(finalMediaUrls) : null;

      db.prepare(
        `INSERT INTO posts (id, user_id, type, caption, media_url, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(postId, user.id, type, caption, finalPrimaryUrl, mediaUrlsJson, createdAt);

      void syncPostToSupabase(postId);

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
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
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
    void syncPostToSupabase(postId);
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
    void deletePostFromSupabase(postId);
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

    void syncLikeToSupabase(postId, userId, liked);
    res.json({ liked, likesCount: countRow.count });
  });

  // Add Comment (supports text and/or 1 to 5 photos)
  app.post(
    '/api/posts/:id/comments',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 10)),
    async (req: AuthedRequest, res) => {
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

      if (uploadedFiles.length > 0) {
        commentMediaUrls = await uploadFilesToSupabaseStorage('posts', uploadedFiles);
      }

      const commentId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = commentMediaUrls.length > 0 ? JSON.stringify(commentMediaUrls) : null;

      db.prepare(
        `INSERT INTO comments (id, post_id, user_id, content, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(commentId, postId, user.id, content, mediaUrlsJson, createdAt);

      void syncCommentToSupabase(commentId);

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
        `SELECT id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, created_at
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
      market_item_id: string | null;
      is_read: number;
      created_at: number;
    }>;

    const requestedMarketItemId =
      typeof req.query.marketItemId === 'string' ? req.query.marketItemId.trim() : '';
    let activeMarketItemId = requestedMarketItemId;
    if (!activeMarketItemId) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i].market_item_id) {
          activeMarketItemId = rows[i].market_item_id!;
          break;
        }
      }
    }
    if (!activeMarketItemId && req.user!.isOwner) {
      const latestPendingBoost = db
        .prepare(
          `SELECT item_id FROM marketplace_boost_requests
           WHERE seller_id = ? AND status = 'pending'
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(partnerId) as { item_id: string } | undefined;
      if (latestPendingBoost) {
        activeMarketItemId = latestPendingBoost.item_id;
      }
    }
    const activeMarketItem = activeMarketItemId
      ? getHydratedMarketplaceItemById(activeMarketItemId, currentUserId)
      : null;

    const pendingBoosts = req.user!.isOwner
      ? (
          db
            .prepare(
              `SELECT b.id, b.item_id, b.seller_id, b.plan, b.amount_ngn, b.status, b.created_at,
                      m.title AS item_title, m.price_ngn AS item_price_ngn, m.status AS item_status
               FROM marketplace_boost_requests b
               JOIN marketplace_items m ON m.id = b.item_id
               WHERE b.seller_id = ? AND b.status = 'pending' AND m.status != 'sold'
               ORDER BY b.created_at DESC`,
            )
            .all(partnerId) as Array<{
            id: string;
            item_id: string;
            seller_id: string;
            plan: '3_days' | '7_days';
            amount_ngn: number;
            status: 'pending';
            created_at: number;
            item_title: string;
            item_price_ngn: number;
          }>
        ).map((b) => ({
          id: b.id,
          itemId: b.item_id,
          sellerId: b.seller_id,
          plan: b.plan,
          amountNgn: b.amount_ngn,
          status: b.status,
          createdAt: b.created_at,
          itemTitle: b.item_title,
          itemPriceNgn: b.item_price_ngn,
        }))
      : [];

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
      activeMarketItem,
      pendingBoosts,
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
          marketItemId: m.market_item_id ?? null,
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
    async (req: AuthedRequest, res) => {
      const currentUserId = req.user!.id;
      const partnerId = req.params.userId;
      const body = req.body ?? {};
      const uploadedFiles = getUploadedFiles(req);
      const type =
        typeof body.type === 'string' ? body.type.trim() : uploadedFiles.length > 0 ? '' : 'text';
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const marketItemId =
        typeof body.marketItemId === 'string' && body.marketItemId.trim()
          ? body.marketItemId.trim()
          : null;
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

      if (type === 'video') {
        const durCheck = validateVideoDurationInput(body.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: durCheck.error });
          return;
        }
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

      const uploadedUrls =
        uploadedFiles.length > 0
          ? await uploadFilesToSupabaseStorage('chat-media', uploadedFiles)
          : [];
      const finalMediaUrls = uploadedUrls.length > 0 ? uploadedUrls : mediaCheck.mediaUrls;
      const finalPrimaryUrl = finalMediaUrls[0] ?? mediaCheck.mediaUrl;

      const msgId = crypto.randomUUID();
      const createdAt = Date.now();
      const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;
      const mediaUrlsJson = finalMediaUrls.length > 0 ? JSON.stringify(finalMediaUrls) : null;

      db.prepare(
        `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)`,
      ).run(
        msgId,
        currentUserId,
        partnerId,
        type,
        content,
        finalPrimaryUrl,
        mediaUrlsJson,
        savedDuration,
        marketItemId,
        createdAt,
      );

      void syncMessageToSupabase(msgId);

      const notifAction =
        type === 'voice'
          ? 'sent you a voice note'
          : type === 'photo'
            ? finalMediaUrls.length > 1
              ? `sent you ${finalMediaUrls.length} photos`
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
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
          durationSeconds: savedDuration,
          marketItemId,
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
    dispatchDueEventReminders();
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
    dispatchDueEventReminders();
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
    void withServerTimeout(
      supabaseServer.from('notifications').update({ is_read: true }).eq('user_id', req.user!.id),
      4000,
    ).catch(() => {});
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
    let membership = db
      .prepare('SELECT department, level FROM department_group_members WHERE user_id = ?')
      .get(user.id) as { department: string; level: string } | undefined;

    if (
      !membership &&
      !user.departmentUnlocked &&
      isValidDepartment(user.department) &&
      isValidLevel(user.level)
    ) {
      db.prepare(
        'INSERT OR IGNORE INTO department_group_members (user_id, department, level, joined_at) VALUES (?, ?, ?, ?)',
      ).run(user.id, user.department, user.level, Date.now());
      membership = { department: user.department, level: user.level };
      void syncGroupMembershipToSupabase(user.id);
    }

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
    async (req: AuthedRequest, res) => {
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
      const nextPhoto = req.file
        ? await uploadFileToSupabaseStorage('avatars', req.file)
        : oldPhoto;

      db.prepare(
        'UPDATE department_level_groups SET description = ?, group_photo = ? WHERE group_key = ?',
      ).run(nextDescription, nextPhoto, groupKey);

      void syncGroupMetaToSupabase(groupKey);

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

    void syncGroupMembershipToSupabase(user.id);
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
    async (req: AuthedRequest, res) => {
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

      if (type === 'video') {
        const durCheck = validateVideoDurationInput(body.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: durCheck.error });
          return;
        }
      }

      const uploadedUrls =
        uploadedFiles.length > 0
          ? await uploadFilesToSupabaseStorage('chat-media', uploadedFiles)
          : [];
      const finalMediaUrls = uploadedUrls.length > 0 ? uploadedUrls : mediaCheck.mediaUrls;
      const finalPrimaryUrl = finalMediaUrls[0] ?? mediaCheck.mediaUrl;

      const msgId = crypto.randomUUID();
      const createdAt = Date.now();
      const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;
      const mediaUrlsJson = finalMediaUrls.length > 0 ? JSON.stringify(finalMediaUrls) : null;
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
        finalPrimaryUrl,
        mediaUrlsJson,
        savedDuration,
        createdAt,
      );

      void syncGroupMessageToSupabase(msgId);

      const otherMembers = db
        .prepare(
          'SELECT user_id FROM department_group_members WHERE department = ? AND level = ? AND user_id != ? AND notifications_muted = 0',
        )
        .all(membership.department, membership.level, user.id) as Array<{ user_id: string }>;

      const notifAction =
        type === 'voice'
          ? `sent a voice note in ${groupName}`
          : type === 'photo'
            ? finalMediaUrls.length > 1
              ? `sent ${finalMediaUrls.length} photos in ${groupName}`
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
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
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
    async (req: AuthedRequest, res) => {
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
      const nextPhoto = req.file
        ? await uploadFileToSupabaseStorage('avatars', req.file)
        : oldPhoto;

      db.prepare(
        'UPDATE school_updates_channel SET description = ?, channel_photo = ?, updated_at = ? WHERE id = ?',
      ).run(nextDesc, nextPhoto, Date.now(), 'main');

      void syncSchoolUpdatesChannelToSupabase();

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
    async (req: AuthedRequest, res) => {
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

      if (type === 'video') {
        const durCheck = validateVideoDurationInput(body.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: durCheck.error });
          return;
        }
      }

      const uploadedUrls =
        uploadedFiles.length > 0
          ? await uploadFilesToSupabaseStorage('posts', uploadedFiles)
          : [];
      const finalMediaUrls = uploadedUrls.length > 0 ? uploadedUrls : mediaCheck.mediaUrls;
      const finalPrimaryUrl = finalMediaUrls[0] ?? mediaCheck.mediaUrl;

      const postId = crypto.randomUUID();
      const createdAt = Date.now();
      const mediaUrlsJson = finalMediaUrls.length > 0 ? JSON.stringify(finalMediaUrls) : null;

      db.prepare(
        `INSERT INTO school_updates_posts (id, author_id, type, content, media_url, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(postId, user.id, type, content, finalPrimaryUrl, mediaUrlsJson, createdAt);

      void syncSchoolUpdatePostToSupabase(postId);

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
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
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
    void deleteSchoolUpdatePostFromSupabase(postId);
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

  // =========================================================================
  // EVENTS — EVERYBODY CAN CREATE, FREE ONLY
  // =========================================================================

  function hydrateEventComments(eventId: string, blockedSet: Set<string>) {
    const rows = db
      .prepare(
        `SELECT c.id, c.event_id, c.user_id, c.content, c.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM event_comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.event_id = ?
         ORDER BY c.created_at ASC`,
      )
      .all(eventId) as Array<{
      id: string;
      event_id: string;
      user_id: string;
      content: string;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    return rows
      .filter((r) => !blockedSet.has(r.user_id))
      .map((r) => ({
        id: r.id,
        eventId: r.event_id,
        userId: r.user_id,
        content: r.content,
        createdAt: r.created_at,
        author: {
          id: r.user_id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: r.is_owner === 1,
        },
      }));
  }

  function hydrateEvents(currentUserId: string, blockedSet: Set<string>, singleEventId?: string) {
    const rows = db
      .prepare(
        `SELECT e.id, e.organizer_id, e.title, e.description, e.location, e.dress_code,
                e.event_date, e.event_time, e.event_at, e.photo_url, e.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM events e
         JOIN users u ON u.id = e.organizer_id
         ${singleEventId ? 'WHERE e.id = ?' : ''}
         ORDER BY e.event_at ASC`,
      )
      .all(...(singleEventId ? [singleEventId] : [])) as Array<{
      id: string;
      organizer_id: string;
      title: string;
      description: string;
      location: string;
      dress_code: string;
      event_date: string;
      event_time: string;
      event_at: number;
      photo_url: string;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    const visibleRows = rows.filter((r) => !blockedSet.has(r.organizer_id));
    if (visibleRows.length === 0) return [];

    const eventIds = visibleRows.map((r) => r.id);
    const placeholders = eventIds.map(() => '?').join(', ');

    const rsvpRows = db
      .prepare(
        `SELECT event_id, user_id, status
         FROM event_rsvps
         WHERE event_id IN (${placeholders})`,
      )
      .all(...eventIds) as Array<{
      event_id: string;
      user_id: string;
      status: 'going' | 'interested' | 'not_going';
    }>;

    const countsByEvent = new Map<string, { going: number; interested: number; not_going: number }>();
    const myRsvpByEvent = new Map<string, 'going' | 'interested' | 'not_going'>();

    for (const r of rsvpRows) {
      const entry = countsByEvent.get(r.event_id) || { going: 0, interested: 0, not_going: 0 };
      entry[r.status] += 1;
      countsByEvent.set(r.event_id, entry);
      if (r.user_id === currentUserId) {
        myRsvpByEvent.set(r.event_id, r.status);
      }
    }

    const commentCountRows = db
      .prepare(
        `SELECT event_id, COUNT(*) AS c
         FROM event_comments
         WHERE event_id IN (${placeholders})
         GROUP BY event_id`,
      )
      .all(...eventIds) as Array<{ event_id: string; c: number }>;

    const commentCountMap = new Map<string, number>();
    for (const cr of commentCountRows) {
      commentCountMap.set(cr.event_id, cr.c);
    }

    return visibleRows.map((r) => {
      const counts = countsByEvent.get(r.id) || { going: 0, interested: 0, not_going: 0 };
      return {
        id: r.id,
        organizerId: r.organizer_id,
        title: r.title,
        description: r.description,
        location: r.location,
        dressCode: r.dress_code,
        eventDate: r.event_date,
        eventTime: r.event_time,
        eventAt: r.event_at,
        photoUrl: r.photo_url,
        createdAt: r.created_at,
        goingCount: counts.going,
        interestedCount: counts.interested,
        notGoingCount: counts.not_going,
        myRsvp: myRsvpByEvent.get(r.id) ?? null,
        commentsCount: commentCountMap.get(r.id) ?? 0,
        organizer: {
          id: r.organizer_id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: r.is_owner === 1,
        },
      };
    });
  }

  // List Events (Upcoming & Past, real DB only)
  app.get('/api/events', requireAuth, (req: AuthedRequest, res) => {
    dispatchDueEventReminders();
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const now = Date.now();
    const allEvents = hydrateEvents(currentUserId, blockedSet);

    const upcoming = allEvents.filter((e) => e.eventAt >= now).sort((a, b) => a.eventAt - b.eventAt);
    const past = allEvents.filter((e) => e.eventAt < now).sort((a, b) => b.eventAt - a.eventAt);

    res.json({ upcoming, past });
  });

  // Create Free Event (EVERYBODY can create, no admin approval, Free only)
  app.post(
    '/api/events',
    requireAuth,
    maybeMulter(profilePhotoUpload.single('photo')),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const eventDate = typeof body.eventDate === 'string' ? body.eventDate.trim() : '';
      const eventTime = typeof body.eventTime === 'string' ? body.eventTime.trim() : '';
      const location = typeof body.location === 'string' ? body.location.trim() : '';
      const dressCode = typeof body.dressCode === 'string' ? body.dressCode.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';

      if (!title || title.length > 140) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Event name is required (max 140 characters).' });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please upload an event photo or flyer.' });
        return;
      }

      if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Please choose a valid event date.' });
        return;
      }

      if (!/^\d{2}:\d{2}$/.test(eventTime)) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Please choose a valid event time.' });
        return;
      }

      if (!location || location.length > 160) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Location in Bori is required (max 160 characters).' });
        return;
      }

      if (dressCode.length > 120) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Dress code cannot exceed 120 characters.' });
        return;
      }

      if (!description || description.length > 2000) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Event description is required (max 2000 characters).' });
        return;
      }

      const rawEventAt = Number(body.eventAt);
      const fallbackParsed = new Date(`${eventDate}T${eventTime}:00`).getTime();
      const eventAt =
        Number.isFinite(rawEventAt) && rawEventAt > 0 ? Math.round(rawEventAt) : fallbackParsed;

      if (!Number.isFinite(eventAt) || eventAt <= 0) {
        removeUploadedFile(req.file);
        res.status(400).json({ error: 'Invalid event date and time.' });
        return;
      }

      const eventId = crypto.randomUUID();
      const photoUrl = await uploadFileToSupabaseStorage('posts', req.file);
      const createdAt = Date.now();

      db.prepare(
        `INSERT INTO events (id, organizer_id, title, description, location, dress_code, event_date, event_time, event_at, photo_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        eventId,
        user.id,
        title,
        description,
        location,
        dressCode,
        eventDate,
        eventTime,
        eventAt,
        photoUrl,
        createdAt,
      );

      void syncEventToSupabase(eventId);

      res.status(201).json({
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
      });
    },
  );

  // Full Single Event Details + Comments
  app.get('/api/events/:id', requireAuth, (req: AuthedRequest, res) => {
    dispatchDueEventReminders();
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const eventId = req.params.id;
    const list = hydrateEvents(currentUserId, blockedSet, eventId);

    if (list.length === 0) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    const comments = hydrateEventComments(eventId, blockedSet);
    res.json({ event: list[0], comments });
  });

  // RSVP to Event: Going / Interested / Not Going
  app.post('/api/events/:id/rsvp', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const eventId = req.params.id;
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';

    if (status !== 'going' && status !== 'interested' && status !== 'not_going') {
      res.status(400).json({ error: 'RSVP status must be going, interested, or not_going.' });
      return;
    }

    const ev = db
      .prepare('SELECT id, organizer_id FROM events WHERE id = ?')
      .get(eventId) as { id: string; organizer_id: string } | undefined;

    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    if (isBlockedEitherWay(userId, ev.organizer_id)) {
      res.status(403).json({ error: 'Cannot RSVP to this event.' });
      return;
    }

    const existing = db
      .prepare('SELECT status FROM event_rsvps WHERE event_id = ? AND user_id = ?')
      .get(eventId, userId) as { status: string } | undefined;

    let myRsvp: 'going' | 'interested' | 'not_going' | null = null;
    if (existing && existing.status === status) {
      db.prepare('DELETE FROM event_rsvps WHERE event_id = ? AND user_id = ?').run(eventId, userId);
      myRsvp = null;
    } else if (existing) {
      db.prepare(
        'UPDATE event_rsvps SET status = ?, updated_at = ? WHERE event_id = ? AND user_id = ?',
      ).run(status, Date.now(), eventId, userId);
      myRsvp = status;
    } else {
      db.prepare(
        'INSERT INTO event_rsvps (event_id, user_id, status, updated_at) VALUES (?, ?, ?, ?)',
      ).run(eventId, userId, status, Date.now());
      myRsvp = status;
    }

    if (myRsvp === 'going') {
      dispatchDueEventReminders();
    }

    const countRows = db
      .prepare('SELECT status, COUNT(*) AS c FROM event_rsvps WHERE event_id = ? GROUP BY status')
      .all(eventId) as Array<{ status: 'going' | 'interested' | 'not_going'; c: number }>;

    let goingCount = 0;
    let interestedCount = 0;
    let notGoingCount = 0;
    for (const r of countRows) {
      if (r.status === 'going') goingCount = r.c;
      if (r.status === 'interested') interestedCount = r.c;
      if (r.status === 'not_going') notGoingCount = r.c;
    }

    res.json({ myRsvp, goingCount, interestedCount, notGoingCount });
  });

  // Add Comment to Event (newest at bottom)
  app.post('/api/events/:id/comments', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const eventId = req.params.id;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content || content.length > 1000) {
      res.status(400).json({ error: 'Comment must be 1 to 1000 characters.' });
      return;
    }

    const ev = db
      .prepare('SELECT id, organizer_id, title FROM events WHERE id = ?')
      .get(eventId) as { id: string; organizer_id: string; title: string } | undefined;

    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    if (isBlockedEitherWay(user.id, ev.organizer_id)) {
      res.status(403).json({ error: 'Cannot comment on this event.' });
      return;
    }

    const commentId = crypto.randomUUID();
    const createdAt = Date.now();

    db.prepare(
      'INSERT INTO event_comments (id, event_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(commentId, eventId, user.id, content, createdAt);

    createNotification({
      userId: ev.organizer_id,
      actorId: user.id,
      type: 'event_comment',
      entityId: eventId,
      messageText: `commented on your event "${ev.title}"`,
    });

    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM event_comments WHERE event_id = ?')
      .get(eventId) as { c: number };

    res.status(201).json({
      comment: {
        id: commentId,
        eventId,
        userId: user.id,
        content,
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
      commentsCount: countRow.c,
    });
  });

  // Delete Event (Organizer or App Owner only)
  app.delete('/api/events/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const eventId = req.params.id;
    const ev = db
      .prepare('SELECT id, organizer_id, photo_url FROM events WHERE id = ?')
      .get(eventId) as { id: string; organizer_id: string; photo_url: string } | undefined;

    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    if (ev.organizer_id !== user.id && !user.isOwner) {
      res.status(403).json({ error: 'Only the event organizer can delete this event.' });
      return;
    }

    db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
    void deleteEventFromSupabase(eventId);
    removeMediaUrlFile(ev.photo_url);
    res.json({ ok: true });
  });

  // =========================================================================
  // REAL GIST — OPEN FOR EVERYONE, TEXT-ONLY, LIKE & COMMENT, OWNER-ONLY DELETE
  // =========================================================================

  // List Real Gist Feed (newest at top, open to all students, respects blocks)
  app.get('/api/real-gist', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const postRows = db
      .prepare(
        `SELECT g.id, g.user_id, g.content, g.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM real_gist_likes gl WHERE gl.post_id = g.id) AS likes_count,
                (SELECT COUNT(*) FROM real_gist_likes gl WHERE gl.post_id = g.id AND gl.user_id = ?) AS liked_by_me
         FROM real_gist_posts g
         JOIN users u ON u.id = g.user_id
         ORDER BY g.created_at DESC
         LIMIT 100`,
      )
      .all(currentUserId) as Array<{
      id: string;
      user_id: string;
      content: string;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      likes_count: number;
      liked_by_me: number;
    }>;

    const visiblePosts = postRows.filter((p) => !blockedSet.has(p.user_id));
    const postIds = visiblePosts.map((p) => p.id);

    const commentsByPost = new Map<
      string,
      Array<{
        id: string;
        postId: string;
        userId: string;
        content: string;
        createdAt: number;
        author: {
          id: string;
          fullName: string;
          nickname: string;
          department: string;
          level: string;
          profilePhoto: string | null;
          isOwner: boolean;
        };
      }>
    >();

    if (postIds.length > 0) {
      const placeholders = postIds.map(() => '?').join(', ');
      const commentRows = db
        .prepare(
          `SELECT c.id, c.post_id, c.user_id, c.content, c.created_at,
                  u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
           FROM real_gist_comments c
           JOIN users u ON u.id = c.user_id
           WHERE c.post_id IN (${placeholders})
           ORDER BY c.created_at ASC`,
        )
        .all(...postIds) as Array<{
        id: string;
        post_id: string;
        user_id: string;
        content: string;
        created_at: number;
        full_name: string;
        nickname: string;
        department: string;
        level: string;
        profile_photo: string | null;
        is_owner: number;
      }>;

      for (const c of commentRows) {
        if (blockedSet.has(c.user_id)) continue;
        const list = commentsByPost.get(c.post_id) || [];
        list.push({
          id: c.id,
          postId: c.post_id,
          userId: c.user_id,
          content: c.content,
          createdAt: c.created_at,
          author: {
            id: c.user_id,
            fullName: c.full_name,
            nickname: c.nickname,
            department: c.department,
            level: c.level,
            profilePhoto: c.profile_photo,
            isOwner: c.is_owner === 1,
          },
        });
        commentsByPost.set(c.post_id, list);
      }
    }

    res.json({
      posts: visiblePosts.map((p) => {
        const comments = commentsByPost.get(p.id) || [];
        return {
          id: p.id,
          userId: p.user_id,
          content: p.content,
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
      }),
    });
  });

  // Create Real Gist Post (EVERYBODY can post text-only)
  app.post('/api/real-gist', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content || content.length > 2000) {
      res.status(400).json({ error: 'Gist post must be 1 to 2000 characters.' });
      return;
    }

    const postId = crypto.randomUUID();
    const createdAt = Date.now();

    db.prepare(
      'INSERT INTO real_gist_posts (id, user_id, content, created_at) VALUES (?, ?, ?, ?)',
    ).run(postId, user.id, content, createdAt);

    void syncRealGistPostToSupabase(postId);

    res.status(201).json({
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
    });
  });

  // Toggle Like on Real Gist Post
  app.post('/api/real-gist/:id/like', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const postId = req.params.id;
    const post = db
      .prepare('SELECT id, user_id FROM real_gist_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Gist post not found.' });
      return;
    }

    if (isBlockedEitherWay(userId, post.user_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM real_gist_likes WHERE post_id = ? AND user_id = ?')
      .get(postId, userId);

    let liked = false;
    if (existing) {
      db.prepare('DELETE FROM real_gist_likes WHERE post_id = ? AND user_id = ?').run(
        postId,
        userId,
      );
      liked = false;
    } else {
      db.prepare('INSERT INTO real_gist_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
        postId,
        userId,
        Date.now(),
      );
      liked = true;
      createNotification({
        userId: post.user_id,
        actorId: userId,
        type: 'gist_like',
        entityId: postId,
        messageText: 'liked your post in Real Gist',
      });
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM real_gist_likes WHERE post_id = ?')
      .get(postId) as { c: number };

    res.json({ liked, likesCount: countRow.c });
  });

  // Comment on Real Gist Post (text-only, newest at bottom)
  app.post('/api/real-gist/:id/comments', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content || content.length > 1000) {
      res.status(400).json({ error: 'Comment must be 1 to 1000 characters.' });
      return;
    }

    const post = db
      .prepare('SELECT id, user_id FROM real_gist_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Gist post not found.' });
      return;
    }

    if (isBlockedEitherWay(user.id, post.user_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }

    const commentId = crypto.randomUUID();
    const createdAt = Date.now();

    db.prepare(
      'INSERT INTO real_gist_comments (id, post_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(commentId, postId, user.id, content, createdAt);

    createNotification({
      userId: post.user_id,
      actorId: user.id,
      type: 'gist_comment',
      entityId: postId,
      messageText: 'commented on your post in Real Gist',
    });

    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM real_gist_comments WHERE post_id = ?')
      .get(postId) as { c: number };

    res.status(201).json({
      comment: {
        id: commentId,
        postId,
        userId: user.id,
        content,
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
      commentsCount: countRow.c,
    });
  });

  // Delete Real Gist Post (ONLY post owner can delete his own post)
  app.delete('/api/real-gist/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const post = db
      .prepare('SELECT id, user_id FROM real_gist_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Gist post not found.' });
      return;
    }

    if (post.user_id !== user.id) {
      res.status(403).json({ error: 'Only the post owner can delete this post.' });
      return;
    }

    db.prepare('DELETE FROM real_gist_posts WHERE id = ?').run(postId);
    void deleteRealGistPostFromSupabase(postId);
    res.json({ ok: true });
  });

  // =========================================================================
  // ANALYTICS & OWNER DASHBOARD ROUTES (REAL TELEMETRY ONLY)
  // =========================================================================
  app.post('/api/analytics/visit', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
    const visitDate = getWatDateKey(now);
    db.prepare(
      `INSERT INTO app_visits (id, user_id, department, level, visit_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), user.id, user.department, user.level, visitDate, now);
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
    res.json({ ok: true });
  });

  app.post('/api/analytics/heartbeat', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/analytics/leave', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE users SET last_seen_at = 0 WHERE id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  app.get('/api/owner/stats', requireAuth, requireOwner, (req: AuthedRequest, res) => {
    const now = Date.now();
    const todayKey = getWatDateKey(now);
    const startOfToday = getWatStartOfTodayMs(now);
    const onlineCutoff = now - 45_000;

    const visitsToday = (
      db
        .prepare('SELECT COUNT(*) AS c FROM app_visits WHERE visit_date = ?')
        .get(todayKey) as { c: number }
    ).c;

    const onlineNow = (
      db
        .prepare('SELECT COUNT(*) AS c FROM users WHERE last_seen_at > ?')
        .get(onlineCutoff) as { c: number }
    ).c;

    const totalUsers = (
      db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }
    ).c;

    const newUsersToday = (
      db
        .prepare('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?')
        .get(startOfToday) as { c: number }
    ).c;

    const topDeptRow = db
      .prepare(
        `SELECT department, level, COUNT(*) AS visits
         FROM app_visits
         WHERE visit_date = ?
         GROUP BY department, level
         ORDER BY visits DESC
         LIMIT 1`,
      )
      .get(todayKey) as { department: string; level: string; visits: number } | undefined;

    const postsToday = (
      db
        .prepare('SELECT COUNT(*) AS c FROM posts WHERE created_at >= ?')
        .get(startOfToday) as { c: number }
    ).c;

    const marketplaceItemsToday = (
      db
        .prepare('SELECT COUNT(*) AS c FROM marketplace_items WHERE created_at >= ?')
        .get(startOfToday) as { c: number }
    ).c;

    const boostRows = db
      .prepare(
        `SELECT b.*,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                m.title AS item_title, m.price_ngn AS item_price_ngn, m.media_type AS item_media_type,
                m.media_urls AS item_media_urls, m.location AS item_location
         FROM marketplace_boost_requests b
         JOIN users u ON u.id = b.seller_id
         JOIN marketplace_items m ON m.id = b.item_id
         ORDER BY CASE WHEN b.status = 'pending' THEN 0 ELSE 1 END ASC, b.created_at DESC
         LIMIT 100`,
      )
      .all() as Array<{
      id: string;
      item_id: string;
      seller_id: string;
      plan: '3_days' | '7_days';
      amount_ngn: number;
      receipt_url: string | null;
      receipt_note: string;
      status: 'pending' | 'approved' | 'rejected';
      created_at: number;
      reviewed_at: number | null;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      item_title: string;
      item_price_ngn: number;
      item_media_type: 'photo' | 'video';
      item_media_urls: string;
      item_location: string;
    }>;

    const boostRequests = boostRows.map((b) => ({
      id: b.id,
      itemId: b.item_id,
      sellerId: b.seller_id,
      plan: b.plan,
      amountNgn: b.amount_ngn,
      receiptUrl: b.receipt_url,
      receiptNote: b.receipt_note,
      status: b.status,
      createdAt: b.created_at,
      reviewedAt: b.reviewed_at,
      seller: {
        id: b.seller_id,
        fullName: b.full_name,
        nickname: b.nickname,
        department: b.department,
        level: b.level,
        profilePhoto: b.profile_photo,
        isOwner: b.is_owner === 1,
      },
      item: {
        id: b.item_id,
        title: b.item_title,
        priceNgn: b.item_price_ngn,
        mediaType: b.item_media_type,
        mediaUrls: parseMediaUrls(null, b.item_media_urls),
        location: b.item_location,
      },
    }));

    res.json({
      visitsToday,
      onlineNow,
      totalUsers,
      newUsersToday,
      mostActiveDepartment: topDeptRow
        ? { department: topDeptRow.department, level: topDeptRow.level, visits: topDeptRow.visits }
        : null,
      postsToday,
      marketplaceItemsToday,
      boostRequests,
    });
  });

  app.post(
    '/api/owner/boost-requests/:requestId/review',
    requireAuth,
    requireOwner,
    (req: AuthedRequest, res) => {
      const owner = req.user!;
      const requestId = req.params.requestId;
      const action = req.body?.action;

      if (action !== 'approve' && action !== 'reject') {
        res.status(400).json({ error: 'Action must be approve or reject.' });
        return;
      }

      const boostReq = db
        .prepare(
          `SELECT b.*, m.title AS item_title
           FROM marketplace_boost_requests b
           JOIN marketplace_items m ON m.id = b.item_id
           WHERE b.id = ?`,
        )
        .get(requestId) as
        | {
            id: string;
            item_id: string;
            seller_id: string;
            plan: '3_days' | '7_days';
            amount_ngn: number;
            status: 'pending' | 'approved' | 'rejected';
            item_title: string;
          }
        | undefined;

      if (!boostReq) {
        res.status(404).json({ error: 'Boost request not found.' });
        return;
      }

      if (boostReq.status !== 'pending') {
        res.status(400).json({ error: 'This boost request has already been reviewed.' });
        return;
      }

      const now = Date.now();
      if (action === 'approve') {
        const planMeta = BOOST_PLANS[boostReq.plan];
        const expiresAt = now + planMeta.days * 24 * 60 * 60 * 1000;

        db.prepare(
          `UPDATE marketplace_boost_requests SET status = 'approved', reviewed_at = ? WHERE id = ?`,
        ).run(now, requestId);

        db.prepare(
          `UPDATE marketplace_items SET boost_plan = ?, boost_expires_at = ?, updated_at = ? WHERE id = ?`,
        ).run(boostReq.plan, expiresAt, now, boostReq.item_id);

        if (boostReq.seller_id !== owner.id) {
          const msgId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
             VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
          ).run(
            msgId,
            owner.id,
            boostReq.seller_id,
            `Boost approved! Your market "${boostReq.item_title}" is now Sponsored for ${planMeta.days} days.`,
            boostReq.item_id,
            now,
          );
          void syncMessageToSupabase(msgId);
          createNotification({
            userId: boostReq.seller_id,
            actorId: owner.id,
            type: 'boost_update',
            entityId: boostReq.item_id,
            messageText: `approved your boost for "${boostReq.item_title}" (${planMeta.days} days)`,
          });
        }
      } else {
        db.prepare(
          `UPDATE marketplace_boost_requests SET status = 'rejected', reviewed_at = ? WHERE id = ?`,
        ).run(now, requestId);

        if (boostReq.seller_id !== owner.id) {
          const msgId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
             VALUES (?, ?, ?, 'text', 'Boost rejected', NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
          ).run(
            msgId,
            owner.id,
            boostReq.seller_id,
            boostReq.item_id,
            now,
          );
          void syncMessageToSupabase(msgId);
          createNotification({
            userId: boostReq.seller_id,
            actorId: owner.id,
            type: 'boost_update',
            entityId: boostReq.item_id,
            messageText: `Boost rejected for "${boostReq.item_title}"`,
          });
        }
      }

      void syncBoostRequestToSupabase(requestId);
      void syncMarketplaceItemToSupabase(boostReq.item_id);

      res.json({
        ok: true,
        status: action === 'approve' ? 'approved' : 'rejected',
        item: getHydratedMarketplaceItemById(boostReq.item_id, owner.id),
      });
    },
  );

  // =========================================================================
  // MARKETPLACE — NO SCAM ZONE + BOOST / ADS
  // =========================================================================
  app.get('/api/marketplace/owner', requireAuth, (_req: AuthedRequest, res) => {
    const ownerRow = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
         FROM users WHERE is_owner = 1 ORDER BY created_at ASC LIMIT 1`,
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
        }
      | undefined;

    if (!ownerRow) {
      res.status(404).json({ error: 'App owner account not found.' });
      return;
    }

    res.json({
      owner: {
        id: ownerRow.id,
        fullName: ownerRow.full_name,
        nickname: ownerRow.nickname,
        department: ownerRow.department,
        level: ownerRow.level,
        profilePhoto: ownerRow.profile_photo,
        isOwner: true,
      },
    });
  });

  app.get('/api/marketplace', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const now = Date.now();

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const mineOnly = req.query.mine === '1';
    const sponsoredOnly = req.query.sponsoredOnly === '1';
    const minPrice = Number(req.query.minPrice);
    const maxPrice = Number(req.query.maxPrice);

    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (mineOnly) {
      conditions.push('m.seller_id = ?');
      params.push(currentUserId);
    }

    if (sponsoredOnly) {
      conditions.push("m.status != 'sold' AND m.boost_expires_at IS NOT NULL AND m.boost_expires_at > ?");
      params.push(now);
    }

    if (category && category !== 'All') {
      conditions.push('m.category = ?');
      params.push(category);
    }

    if (Number.isFinite(minPrice) && minPrice > 0) {
      conditions.push('m.price_ngn >= ?');
      params.push(Math.floor(minPrice));
    }

    if (Number.isFinite(maxPrice) && maxPrice > 0) {
      conditions.push('m.price_ngn <= ?');
      params.push(Math.floor(maxPrice));
    }

    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        '(LOWER(m.title) LIKE ? OR LOWER(m.description) LIKE ? OR LOWER(m.category) LIKE ? OR LOWER(m.location) LIKE ?)',
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT m.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM marketplace_items m
         JOIN users u ON u.id = m.seller_id
         ${whereClause}
         ORDER BY CASE WHEN m.status != 'sold' AND m.boost_expires_at IS NOT NULL AND m.boost_expires_at > ? THEN 0 ELSE 1 END ASC,
                  COALESCE(m.boost_expires_at, 0) DESC,
                  m.created_at DESC
         LIMIT 120`,
      )
      .all(...params, now) as unknown as MarketplaceRow[];

    const visibleRows = rows.filter((r) => !blockedSet.has(r.seller_id));
    res.json({ items: hydrateMarketplaceItems(visibleRows, currentUserId) });
  });

  app.get('/api/marketplace/:id', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const item = getHydratedMarketplaceItemById(req.params.id, currentUserId);
    if (!item) {
      res.status(404).json({ error: 'Marketplace item not found.' });
      return;
    }
    if (isBlockedEitherWay(currentUserId, item.sellerId)) {
      res.status(403).json({ error: 'This item is unavailable.' });
      return;
    }
    res.json({ item });
  });

  app.post(
    '/api/marketplace',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 12)),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};
      const uploadedFiles = getUploadedFiles(req);

      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const priceNum = Number(body.priceNgn);
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const location = typeof body.location === 'string' ? body.location.trim() : '';

      if (uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Add at least 1 photo or 1 video to post market' });
        return;
      }

      const imageFiles = uploadedFiles.filter((f) => Boolean(IMAGE_MIME_TO_EXT[getBaseMime(f.mimetype)]));
      const videoFiles = uploadedFiles.filter((f) => Boolean(VIDEO_MIME_TO_EXT[getBaseMime(f.mimetype)]));

      if (imageFiles.length > 0 && videoFiles.length > 0) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Either 1-5 Photos OR 1 Video, not both' });
        return;
      }

      if (imageFiles.length > MAX_POST_PHOTOS) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'You can only pick up to 5 photos' });
        return;
      }

      if (videoFiles.length > 1) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Only 1 video allowed' });
        return;
      }

      if (imageFiles.length === 0 && videoFiles.length === 0) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Add at least 1 photo or 1 video to post market' });
        return;
      }

      if (videoFiles.length === 1) {
        const durCheck = validateVideoDurationInput(body.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFiles(uploadedFiles);
          res.status(400).json({ error: durCheck.error });
          return;
        }
      }

      if (title.length < 2 || title.length > 120) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Title must be 2 to 120 characters.' });
        return;
      }

      if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 50_000_000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please enter a valid price in Naira (₦).' });
        return;
      }

      if (!isValidMarketplaceCategory(category)) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please select a valid category.' });
        return;
      }

      if (description.length < 3 || description.length > 1500) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please enter a description (3 to 1500 characters).' });
        return;
      }

      if (location.length < 2 || location.length > 120) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please provide a location in Bori.' });
        return;
      }

      const mediaType: 'photo' | 'video' = videoFiles.length === 1 ? 'video' : 'photo';
      const selectedFiles = mediaType === 'video' ? videoFiles : imageFiles;
      const mediaUrls = await uploadFilesToSupabaseStorage('marketplace', selectedFiles);
      const itemId = crypto.randomUUID();
      const now = Date.now();

      db.prepare(
        `INSERT INTO marketplace_items (
           id, seller_id, title, price_ngn, category, description, location,
           media_type, media_urls, status, reserved_for_user_id, boost_plan, boost_expires_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', NULL, NULL, NULL, ?, ?)`,
      ).run(
        itemId,
        user.id,
        title,
        Math.round(priceNum),
        category,
        description,
        location,
        mediaType,
        JSON.stringify(mediaUrls),
        now,
        now,
      );

      void syncMarketplaceItemToSupabase(itemId);

      res.status(201).json({
        item: getHydratedMarketplaceItemById(itemId, user.id),
      });
    },
  );

  app.patch('/api/marketplace/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const itemId = req.params.id;
    const existing = db
      .prepare('SELECT id, seller_id, status FROM marketplace_items WHERE id = ?')
      .get(itemId) as { id: string; seller_id: string; status: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Marketplace item not found.' });
      return;
    }
    if (existing.seller_id !== user.id) {
      res.status(403).json({ error: 'Only the seller can edit this listing.' });
      return;
    }

    const body = req.body ?? {};
    const priceNum = Number(body.priceNgn);
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';

    if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > 50_000_000) {
      res.status(400).json({ error: 'Please enter a valid price in Naira (₦).' });
      return;
    }
    if (description.length < 3 || description.length > 1500) {
      res.status(400).json({ error: 'Description must be 3 to 1500 characters.' });
      return;
    }

    const now = Date.now();
    if (title.length >= 2 && location.length >= 2) {
      db.prepare(
        `UPDATE marketplace_items SET price_ngn = ?, description = ?, title = ?, location = ?, updated_at = ? WHERE id = ?`,
      ).run(Math.round(priceNum), description, title, location, now, itemId);
    } else {
      db.prepare(
        `UPDATE marketplace_items SET price_ngn = ?, description = ?, updated_at = ? WHERE id = ?`,
      ).run(Math.round(priceNum), description, now, itemId);
    }

    void syncMarketplaceItemToSupabase(itemId);
    res.json({ item: getHydratedMarketplaceItemById(itemId, user.id) });
  });

  app.post('/api/marketplace/:id/sold', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const itemId = req.params.id;
    const existing = db
      .prepare('SELECT id, seller_id FROM marketplace_items WHERE id = ?')
      .get(itemId) as { id: string; seller_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Marketplace item not found.' });
      return;
    }
    if (existing.seller_id !== user.id) {
      res.status(403).json({ error: 'Only the seller can mark this item as sold.' });
      return;
    }

    const now = Date.now();
    db.prepare(
      `UPDATE marketplace_items SET status = 'sold', boost_expires_at = NULL, updated_at = ? WHERE id = ?`,
    ).run(now, itemId);
    db.prepare(
      `UPDATE marketplace_orders SET status = 'rejected', updated_at = ? WHERE item_id = ? AND status = 'pending'`,
    ).run(now, itemId);

    void syncMarketplaceItemToSupabase(itemId);
    res.json({ item: getHydratedMarketplaceItemById(itemId, user.id) });
  });

  app.delete('/api/marketplace/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const itemId = req.params.id;
    const existing = db
      .prepare('SELECT id, seller_id, media_urls FROM marketplace_items WHERE id = ?')
      .get(itemId) as { id: string; seller_id: string; media_urls: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Marketplace item not found.' });
      return;
    }
    if (existing.seller_id !== user.id && !user.isOwner) {
      res.status(403).json({ error: 'Only the seller can delete this listing.' });
      return;
    }

    const boostReceipts = db
      .prepare('SELECT receipt_url FROM marketplace_boost_requests WHERE item_id = ? AND receipt_url IS NOT NULL')
      .all(itemId) as Array<{ receipt_url: string }>;

    db.prepare('DELETE FROM marketplace_items WHERE id = ?').run(itemId);
    void deleteMarketplaceItemFromSupabase(itemId);
    removeMediaUrlList(null, existing.media_urls);
    for (const r of boostReceipts) removeMediaUrlFile(r.receipt_url);

    res.json({ ok: true });
  });

  app.post('/api/marketplace/:id/order', requireAuth, (req: AuthedRequest, res) => {
    const buyer = req.user!;
    const itemId = req.params.id;
    const orderType = req.body?.orderType === 'offer' ? 'offer' : 'buy';
    const rawOfferPrice = Number(req.body?.offerPrice);

    const item = db
      .prepare('SELECT * FROM marketplace_items WHERE id = ?')
      .get(itemId) as
      | {
          id: string;
          seller_id: string;
          title: string;
          price_ngn: number;
          status: 'available' | 'reserved' | 'sold';
        }
      | undefined;

    if (!item) {
      res.status(404).json({ error: 'Marketplace item not found.' });
      return;
    }
    if (item.seller_id === buyer.id) {
      res.status(400).json({ error: 'You cannot buy your own listing.' });
      return;
    }
    if (isBlockedEitherWay(buyer.id, item.seller_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }
    if (item.status === 'sold') {
      res.status(400).json({ error: 'This item has already been sold.' });
      return;
    }
    if (item.status === 'reserved') {
      res.status(400).json({ error: 'This item is currently reserved for another buyer.' });
      return;
    }

    const finalPrice =
      orderType === 'offer' ? Math.round(rawOfferPrice) : item.price_ngn;

    if (!Number.isFinite(finalPrice) || finalPrice <= 0 || finalPrice > 50_000_000) {
      res.status(400).json({ error: 'Please enter a valid offer amount in Naira (₦).' });
      return;
    }

    const now = Date.now();
    const orderId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    const noteText =
      orderType === 'buy'
        ? `${buyer.fullName} wants to buy your ${item.title} for ${formatNaira(item.price_ngn)}`
        : `${buyer.fullName}: I have ${formatNaira(finalPrice)} for your ${item.title}`;

    db.prepare(
      `INSERT INTO marketplace_orders (id, item_id, buyer_id, seller_id, order_type, offer_price, note, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(orderId, item.id, buyer.id, item.seller_id, orderType, finalPrice, noteText, now, now);

    db.prepare(
      `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
       VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
    ).run(msgId, buyer.id, item.seller_id, noteText, item.id, now);

    void syncMarketplaceOrderToSupabase(orderId);
    void syncMessageToSupabase(msgId);

    createNotification({
      userId: item.seller_id,
      actorId: buyer.id,
      type: orderType === 'offer' ? 'market_offer' : 'market_order',
      entityId: item.id,
      messageText:
        orderType === 'buy'
          ? `wants to buy your ${item.title} for ${formatNaira(item.price_ngn)}`
          : `offered ${formatNaira(finalPrice)} for your ${item.title}`,
    });

    res.status(201).json({
      orderId,
      item: getHydratedMarketplaceItemById(item.id, buyer.id),
    });
  });

  app.post('/api/marketplace/orders/:orderId/respond', requireAuth, (req: AuthedRequest, res) => {
    const seller = req.user!;
    const orderId = req.params.orderId;
    const action = req.body?.action;

    if (action !== 'accept' && action !== 'reject') {
      res.status(400).json({ error: 'Action must be accept or reject.' });
      return;
    }

    const order = db
      .prepare(
        `SELECT o.*, m.title AS item_title, m.price_ngn AS item_price_ngn, m.status AS item_status
         FROM marketplace_orders o
         JOIN marketplace_items m ON m.id = o.item_id
         WHERE o.id = ?`,
      )
      .get(orderId) as
      | {
          id: string;
          item_id: string;
          buyer_id: string;
          seller_id: string;
          order_type: 'buy' | 'offer';
          offer_price: number;
          status: 'pending' | 'accepted' | 'rejected';
          item_title: string;
          item_price_ngn: number;
          item_status: 'available' | 'reserved' | 'sold';
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.seller_id !== seller.id) {
      res.status(403).json({ error: 'Only the seller can respond to this order.' });
      return;
    }
    if (order.item_status === 'sold') {
      res.status(400).json({ error: 'This item is already sold.' });
      return;
    }

    const now = Date.now();
    if (action === 'accept') {
      db.prepare(`UPDATE marketplace_orders SET status = 'accepted', updated_at = ? WHERE id = ?`).run(
        now,
        order.id,
      );
      db.prepare(
        `UPDATE marketplace_orders SET status = 'rejected', updated_at = ? WHERE item_id = ? AND id != ? AND status = 'pending'`,
      ).run(now, order.item_id, order.id);

      db.prepare(
        `UPDATE marketplace_items SET status = 'reserved', reserved_for_user_id = ?, updated_at = ? WHERE id = ?`,
      ).run(order.buyer_id, now, order.item_id);

      const chatMsg =
        order.order_type === 'offer'
          ? `Offer accepted! "${order.item_title}" is now Reserved for you at ${formatNaira(order.offer_price)}. Pay only when you see item in Bori.`
          : `Order accepted! "${order.item_title}" is now Reserved for you for ${formatNaira(order.item_price_ngn)}. Pay only when you see item in Bori.`;

      const respMsgId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
         VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
      ).run(respMsgId, seller.id, order.buyer_id, chatMsg, order.item_id, now);
      void syncMessageToSupabase(respMsgId);

      createNotification({
        userId: order.buyer_id,
        actorId: seller.id,
        type: 'market_order',
        entityId: order.item_id,
        messageText: `accepted your ${order.order_type === 'offer' ? 'offer' : 'order'} for "${order.item_title}". Reserved for you!`,
      });
    } else {
      db.prepare(`UPDATE marketplace_orders SET status = 'rejected', updated_at = ? WHERE id = ?`).run(
        now,
        order.id,
      );

      const otherAccepted = db
        .prepare(`SELECT id FROM marketplace_orders WHERE item_id = ? AND status = 'accepted' LIMIT 1`)
        .get(order.item_id);
      if (!otherAccepted) {
        db.prepare(
          `UPDATE marketplace_items SET status = 'available', reserved_for_user_id = NULL, updated_at = ? WHERE id = ?`,
        ).run(now, order.item_id);
      }

      const chatMsg = `${order.order_type === 'offer' ? 'Offer' : 'Order'} for "${order.item_title}" was declined. Item is available again.`;
      const respMsgId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
         VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
      ).run(respMsgId, seller.id, order.buyer_id, chatMsg, order.item_id, now);
      void syncMessageToSupabase(respMsgId);

      createNotification({
        userId: order.buyer_id,
        actorId: seller.id,
        type: 'market_order',
        entityId: order.item_id,
        messageText: `declined your ${order.order_type === 'offer' ? 'offer' : 'order'} for "${order.item_title}"`,
      });
    }

    void syncMarketplaceOrderToSupabase(order.id);
    void syncMarketplaceItemToSupabase(order.item_id);

    res.json({
      ok: true,
      item: getHydratedMarketplaceItemById(order.item_id, seller.id),
    });
  });

  app.post(
    '/api/marketplace/:id/boost-request',
    requireAuth,
    maybeMulter(profilePhotoUpload.none()),
    (req: AuthedRequest, res) => {
      const seller = req.user!;
      const itemId = req.params.id;
      const planRaw = req.body?.plan;

      if (planRaw !== '3_days' && planRaw !== '7_days') {
        res.status(400).json({ error: 'Please select a Boost plan (3 Days or 7 Days).' });
        return;
      }

      const item = db
        .prepare('SELECT id, seller_id, title, price_ngn, status FROM marketplace_items WHERE id = ?')
        .get(itemId) as
        | { id: string; seller_id: string; title: string; price_ngn: number; status: string }
        | undefined;

      if (!item) {
        res.status(404).json({ error: 'Marketplace item not found.' });
        return;
      }
      if (item.seller_id !== seller.id) {
        res.status(403).json({ error: 'Only the seller can request a boost for this item.' });
        return;
      }
      if (item.status === 'sold') {
        res.status(400).json({ error: 'Sold items cannot be boosted.' });
        return;
      }

      const ownerRow = db
        .prepare(
          `SELECT id, full_name, nickname, department, level, profile_photo, is_owner
           FROM users WHERE is_owner = 1 ORDER BY created_at ASC LIMIT 1`,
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
          }
        | undefined;

      if (!ownerRow) {
        res.status(404).json({ error: 'App owner account not found.' });
        return;
      }

      const planMeta = BOOST_PLANS[planRaw as keyof typeof BOOST_PLANS];
      const planPhrase = planMeta.id === '3_days' ? '3 Days - N1,000' : '7 Days - N2,000';
      const now = Date.now();
      const requestId = crypto.randomUUID();

      db.prepare(
        `INSERT INTO marketplace_boost_requests (id, item_id, seller_id, plan, amount_ngn, receipt_url, receipt_note, status, created_at, reviewed_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, 'pending', ?, NULL)`,
      ).run(
        requestId,
        item.id,
        seller.id,
        planMeta.id,
        planMeta.priceNgn,
        `${planPhrase} — Chat approval requested`,
        now,
      );

      void syncBoostRequestToSupabase(requestId);

      const chatMsg = `Hi, I want to boost my market for ${planPhrase}. Please send account details.`;

      if (ownerRow.id !== seller.id) {
        const boostMsgId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO messages (id, sender_id, receiver_id, type, content, media_url, media_urls, duration_seconds, market_item_id, is_read, deleted_for_sender, deleted_for_receiver, created_at)
           VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, ?, 0, 0, 0, ?)`,
        ).run(
          boostMsgId,
          seller.id,
          ownerRow.id,
          chatMsg,
          item.id,
          now,
        );
        void syncMessageToSupabase(boostMsgId);

        createNotification({
          userId: ownerRow.id,
          actorId: seller.id,
          type: 'boost_update',
          entityId: item.id,
          messageText: `New Boost Request — ${item.title} (${planPhrase})`,
        });
      }

      res.status(201).json({
        requestId,
        owner: {
          id: ownerRow.id,
          fullName: ownerRow.full_name,
          nickname: ownerRow.nickname,
          department: ownerRow.department,
          level: ownerRow.level,
          profilePhoto: ownerRow.profile_photo,
          isOwner: true,
        },
        item: getHydratedMarketplaceItemById(item.id, seller.id),
      });
    },
  );

  // =========================================================================
  // BORI MAP — COMMUNITY PLACES & NEARBY PEOPLE / MARKET ITEMS
  // =========================================================================
  app.get('/api/bori-map/places', requireAuth, (_req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM bori_places p
         JOIN users u ON u.id = p.creator_id
         ORDER BY p.created_at DESC
         LIMIT 200`,
      )
      .all() as Array<{
      id: string;
      creator_id: string;
      name: string;
      description: string;
      category: string;
      lat: number;
      lng: number;
      photo_urls: string;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    res.json({
      places: rows.map((p) => ({
        id: p.id,
        creatorId: p.creator_id,
        name: p.name,
        description: p.description,
        category: p.category,
        lat: p.lat,
        lng: p.lng,
        photoUrls: parseMediaUrls(null, p.photo_urls),
        createdAt: p.created_at,
        creator: {
          id: p.creator_id,
          fullName: p.full_name,
          nickname: p.nickname,
          department: p.department,
          level: p.level,
          profilePhoto: p.profile_photo,
          isOwner: p.is_owner === 1,
        },
      })),
    });
  });

  app.post(
    '/api/bori-map/places',
    requireAuth,
    maybeMulter(profilePhotoUpload.array('photos', 5)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};
      const uploadedFiles = getUploadedFiles(req);

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const category =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 40)
          : 'Bori Place';
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (name.length < 2 || name.length > 100) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Place name must be 2 to 100 characters.' });
        return;
      }

      if (description.length < 3 || description.length > 600) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please add a short description.' });
        return;
      }

      if (!isInsideBoriMap(lat, lng)) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Location pin must be inside Bori, Rivers State.' });
        return;
      }

      if (uploadedFiles.length === 0 || uploadedFiles.length > 5) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please upload 1 to 5 photos for this Bori place.' });
        return;
      }

      const photoUrls = uploadedFiles.map((f) => `/uploads/${f.filename}`);
      const placeId = crypto.randomUUID();
      const now = Date.now();

      db.prepare(
        `INSERT INTO bori_places (id, creator_id, name, description, category, lat, lng, photo_urls, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(placeId, user.id, name, description, category, lat, lng, JSON.stringify(photoUrls), now);

      res.status(201).json({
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
      });
    },
  );

  app.get('/api/bori-map/nearby', requireAuth, (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const now = Date.now();

    const marketRows = db
      .prepare(
        `SELECT m.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM marketplace_items m
         JOIN users u ON u.id = m.seller_id
         WHERE m.status != 'sold'
         ORDER BY CASE WHEN m.boost_expires_at IS NOT NULL AND m.boost_expires_at > ? THEN 0 ELSE 1 END ASC, m.created_at DESC
         LIMIT 60`,
      )
      .all(now) as unknown as MarketplaceRow[];

    const hydratedItems = hydrateMarketplaceItems(
      marketRows.filter((r) => !blockedSet.has(r.seller_id)),
      currentUserId,
    );

    const matchingItems = q
      ? hydratedItems.filter(
          (item) =>
            item.location.toLowerCase().includes(q) ||
            q.includes(item.location.toLowerCase()) ||
            item.location.toLowerCase().split(' ').some((w) => w.length > 3 && q.includes(w)),
        )
      : hydratedItems;

    const peopleRows = db
      .prepare(
        `SELECT id, full_name, nickname, department, level, profile_photo, is_owner, last_seen_at
         FROM users
         ORDER BY last_seen_at DESC, created_at DESC
         LIMIT 25`,
      )
      .all() as Array<{
      id: string;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      last_seen_at: number;
    }>;

    const people = peopleRows
      .filter((u) => !blockedSet.has(u.id))
      .map((u) => ({
        id: u.id,
        fullName: u.full_name,
        nickname: u.nickname,
        department: u.department,
        level: u.level,
        profilePhoto: u.profile_photo,
        isOwner: u.is_owner === 1,
      }));

    res.json({
      items: matchingItems.length > 0 ? matchingItems : hydratedItems.slice(0, 12),
      matchedExactLocation: matchingItems.length > 0,
      people,
    });
  });

  // =========================================================================
  // CRUSH + ANONYMOUS ROUTES (SQLite + Supabase crush_posts & anonymous_posts)
  // =========================================================================

  const ALLOWED_ANONYMOUS_EMOJIS = ['❤️', '😂', '😮', '😢', '🔥', '👀'] as const;
  type AllowedAnonymousEmoji = (typeof ALLOWED_ANONYMOUS_EMOJIS)[number];

  function isSupabaseMissingTableError(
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

  function getOrCreateAnonymousSecret(): string {
    if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
      return process.env.SESSION_SECRET.trim();
    }
    const existing = db
      .prepare("SELECT secret FROM server_keys WHERE name = 'anonymous_hmac_secret'")
      .get() as { secret: string } | undefined;
    if (existing?.secret) return existing.secret;
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR IGNORE INTO server_keys (name, secret) VALUES ('anonymous_hmac_secret', ?)").run(
      generated,
    );
    const row = db
      .prepare("SELECT secret FROM server_keys WHERE name = 'anonymous_hmac_secret'")
      .get() as { secret: string } | undefined;
    return row?.secret || generated;
  }

  function getAnonymousVoterHash(userId: string, postId: string): string {
    const secret = getOrCreateAnonymousSecret();
    return crypto.createHmac('sha256', secret).update(`${postId}:${userId}`).digest('hex');
  }

  function hydrateCrushPostFromSqlite(postId: string, currentUserId: string) {
    const p = db
      .prepare(
        `SELECT c.id, c.user_id, c.content, c.media_urls, c.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM crush_likes cl WHERE cl.post_id = c.id) AS likes_count,
                (SELECT COUNT(*) FROM crush_likes cl WHERE cl.post_id = c.id AND cl.user_id = ?) AS liked_by_me
         FROM crush_posts c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ?`,
      )
      .get(currentUserId, postId) as
      | {
          id: string;
          user_id: string;
          content: string;
          media_urls: string;
          created_at: number;
          full_name: string;
          nickname: string;
          department: string;
          level: string;
          profile_photo: string | null;
          is_owner: number;
          likes_count: number;
          liked_by_me: number;
        }
      | undefined;

    if (!p) return null;

    const commentRows = db
      .prepare(
        `SELECT cm.id, cm.post_id, cm.user_id, cm.content, cm.created_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM crush_comments cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.post_id = ?
         ORDER BY cm.created_at ASC`,
      )
      .all(postId) as Array<{
      id: string;
      post_id: string;
      user_id: string;
      content: string;
      created_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
    }>;

    const likeRows = db
      .prepare('SELECT user_id FROM crush_likes WHERE post_id = ?')
      .all(postId) as Array<{ user_id: string }>;

    const comments = commentRows.map((c) => ({
      id: c.id,
      postId: c.post_id,
      userId: c.user_id,
      content: c.content,
      createdAt: c.created_at,
      author: {
        id: c.user_id,
        fullName: c.full_name,
        nickname: c.nickname,
        department: c.department,
        level: c.level,
        profilePhoto: c.profile_photo,
        isOwner: c.is_owner === 1,
      },
    }));

    return {
      post: {
        id: p.id,
        userId: p.user_id,
        content: p.content,
        mediaUrls: parseMediaUrls(null, p.media_urls),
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
      },
      likedUserIds: likeRows.map((r) => r.user_id),
    };
  }

  async function syncCrushPostToSupabase(postId: string): Promise<{
    synced: boolean;
    tableMissing: boolean;
    permissionDenied: boolean;
    error: string | null;
  }> {
    const hydrated = hydrateCrushPostFromSqlite(postId, '');
    if (!hydrated) {
      return { synced: false, tableMissing: false, permissionDenied: false, error: null };
    }
    const { post, likedUserIds } = hydrated;

    const { error } = await supabaseServer.from('crush_posts').upsert(
      {
        id: post.id,
        user_id: post.userId,
        author_full_name: post.author.fullName,
        author_nickname: post.author.nickname,
        author_department: post.author.department,
        author_level: post.author.level,
        author_profile_photo: post.author.profilePhoto,
        content: post.content,
        media_urls: post.mediaUrls,
        likes_user_ids: likedUserIds,
        comments: post.comments,
        created_at: post.createdAt,
      },
      { onConflict: 'id' },
    );

    if (error) {
      console.error('[Supabase] crush_posts upsert failed:', error);
      return {
        synced: false,
        tableMissing: isSupabaseMissingTableError(error),
        permissionDenied: error.code === '42501',
        error: error.message || 'Unknown Supabase error',
      };
    }
    return { synced: true, tableMissing: false, permissionDenied: false, error: null };
  }

  function getAnonymousPostReactionCountsInternal(postId: string): Record<string, number> {
    const rows = db
      .prepare('SELECT emoji, COUNT(*) AS c FROM anonymous_post_reactions WHERE post_id = ? GROUP BY emoji')
      .all(postId) as Array<{ emoji: string; c: number }>;
    const counts: Record<string, number> = {};
    for (const r of rows) {
      if ((ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(r.emoji) && r.c > 0) {
        counts[r.emoji] = r.c;
      }
    }
    return counts;
  }

  async function syncAnonymousPostToSupabase(postId: string): Promise<{
    synced: boolean;
    tableMissing: boolean;
    permissionDenied: boolean;
    error: string | null;
  }> {
    const row = db
      .prepare('SELECT id, content, reports_count, created_at FROM anonymous_posts WHERE id = ?')
      .get(postId) as
      | { id: string; content: string; reports_count: number; created_at: number }
      | undefined;

    if (!row) {
      return { synced: false, tableMissing: false, permissionDenied: false, error: null };
    }
    const reactionCounts = getAnonymousPostReactionCountsInternal(postId);

    const { error } = await supabaseServer.from('anonymous_posts').upsert(
      {
        id: row.id,
        content: row.content,
        reaction_counts: reactionCounts,
        reports_count: row.reports_count,
        created_at: row.created_at,
      },
      { onConflict: 'id' },
    );

    if (error) {
      console.error('[Supabase] anonymous_posts upsert failed:', error);
      return {
        synced: false,
        tableMissing: isSupabaseMissingTableError(error),
        permissionDenied: error.code === '42501',
        error: error.message || 'Unknown Supabase error',
      };
    }
    return { synced: true, tableMissing: false, permissionDenied: false, error: null };
  }

  // List Crush Posts (Tab 1: Name, photo, department, level VISIBLE; Like + Comment counts)
  app.get('/api/crush-posts', requireAuth, async (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const blockedSet = getBlockedUserIdsFor(currentUserId);

    const localRows = db
      .prepare('SELECT id FROM crush_posts ORDER BY created_at DESC LIMIT 100')
      .all() as Array<{ id: string }>;

    const { data: sbData, error: sbErr } = await supabaseServer
      .from('crush_posts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (sbErr) {
      console.error('[Supabase] crush_posts SELECT error:', sbErr);
    }

    const supabaseSetupNeeded = isSupabaseMissingTableError(sbErr);
    const supabasePermissionDenied = sbErr?.code === '42501';

    const localIds = new Set(localRows.map((r) => r.id));
    if (!sbErr && Array.isArray(sbData)) {
      const sbIds = new Set(sbData.map((r: { id: string }) => r.id));
      for (const localRow of localRows) {
        if (!sbIds.has(localRow.id)) {
          await syncCrushPostToSupabase(localRow.id);
        }
      }
    }

    const postsById = new Map<
      string,
      ReturnType<typeof hydrateCrushPostFromSqlite> extends infer R
        ? R extends { post: infer P }
          ? P
          : never
        : never
    >();

    for (const r of localRows) {
      const hydrated = hydrateCrushPostFromSqlite(r.id, currentUserId);
      if (!hydrated) continue;
      if (blockedSet.has(hydrated.post.userId)) continue;
      const filteredComments = hydrated.post.comments.filter((c) => !blockedSet.has(c.userId));
      postsById.set(hydrated.post.id, {
        ...hydrated.post,
        comments: filteredComments,
        commentsCount: filteredComments.length,
      });
    }

    if (!sbErr && Array.isArray(sbData)) {
      for (const row of sbData as Array<{
        id: string;
        user_id: string;
        author_full_name: string;
        author_nickname: string;
        author_department: string;
        author_level: string;
        author_profile_photo: string | null;
        content: string;
        media_urls: string[] | null;
        likes_user_ids: string[] | null;
        comments: Array<{
          id: string;
          postId: string;
          userId: string;
          content: string;
          createdAt: number;
          author: {
            id: string;
            fullName: string;
            nickname: string;
            department: string;
            level: string;
            profilePhoto: string | null;
            isOwner: boolean;
          };
        }> | null;
        created_at: number;
      }>) {
        if (localIds.has(row.id) || blockedSet.has(row.user_id)) continue;
        const likesList = Array.isArray(row.likes_user_ids) ? row.likes_user_ids : [];
        const commentsList = Array.isArray(row.comments)
          ? row.comments.filter((c) => !blockedSet.has(c.userId))
          : [];
        postsById.set(row.id, {
          id: row.id,
          userId: row.user_id,
          content: row.content || '',
          mediaUrls: Array.isArray(row.media_urls) ? row.media_urls : [],
          createdAt: Number(row.created_at) || Date.now(),
          likesCount: likesList.length,
          likedByMe: likesList.includes(currentUserId),
          commentsCount: commentsList.length,
          comments: commentsList,
          author: {
            id: row.user_id,
            fullName: row.author_full_name,
            nickname: row.author_nickname,
            department: row.author_department,
            level: row.author_level,
            profilePhoto: row.author_profile_photo ?? null,
            isOwner: false,
          },
        });
      }
    }

    const posts = Array.from(postsById.values()).sort((a, b) => b.createdAt - a.createdAt);
    res.json({
      posts,
      supabaseConnected: !sbErr,
      supabaseError: sbErr ? sbErr.message : null,
      supabaseSetupNeeded,
      supabasePermissionDenied,
    });
  });

  // Create Crush Post (Text + Pictures ONLY. NO video allowed.)
  app.post(
    '/api/crush-posts',
    requireAuth,
    maybeMulter(postMediaUpload.array('media', 10)),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      const uploadedFiles = getUploadedFiles(req);

      const videoFiles = uploadedFiles.filter((f) => Boolean(VIDEO_MIME_TO_EXT[getBaseMime(f.mimetype)]));
      const imageFiles = uploadedFiles.filter((f) => Boolean(IMAGE_MIME_TO_EXT[getBaseMime(f.mimetype)]));

      if (videoFiles.length > 0) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Only pictures are allowed in Crush. No videos.' });
        return;
      }

      if (imageFiles.length > MAX_POST_PHOTOS) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'You can only pick up to 5 photos.' });
        return;
      }

      if (!content && imageFiles.length === 0) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Write something or add at least 1 picture to post.' });
        return;
      }

      if (content.length > 2000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Crush post cannot exceed 2000 characters.' });
        return;
      }

      const mediaUrls =
        imageFiles.length > 0
          ? await uploadFilesToSupabaseStorage('posts', imageFiles)
          : [];
      const postId = crypto.randomUUID();
      const createdAt = Date.now();

      db.prepare(
        `INSERT INTO crush_posts (id, user_id, content, media_urls, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(postId, user.id, content, JSON.stringify(mediaUrls), createdAt);

      const syncResult = await syncCrushPostToSupabase(postId);
      const hydrated = hydrateCrushPostFromSqlite(postId, user.id);

      res.status(201).json({
        post: hydrated?.post,
        supabaseSaved: syncResult.synced,
        supabaseError: syncResult.error,
        supabaseSetupNeeded: syncResult.tableMissing,
        supabasePermissionDenied: syncResult.permissionDenied,
      });
    },
  );

  // Toggle Like on Crush Post
  app.post('/api/crush-posts/:id/like', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const postId = req.params.id;
    const post = db
      .prepare('SELECT id, user_id FROM crush_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Crush post not found.' });
      return;
    }

    if (isBlockedEitherWay(userId, post.user_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM crush_likes WHERE post_id = ? AND user_id = ?')
      .get(postId, userId);

    let liked = false;
    if (existing) {
      db.prepare('DELETE FROM crush_likes WHERE post_id = ? AND user_id = ?').run(postId, userId);
      liked = false;
    } else {
      db.prepare('INSERT INTO crush_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
        postId,
        userId,
        Date.now(),
      );
      liked = true;
      createNotification({
        userId: post.user_id,
        actorId: userId,
        type: 'crush_like',
        entityId: postId,
        messageText: 'liked your post in Crush + Anonymous',
      });
    }

    await syncCrushPostToSupabase(postId);

    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM crush_likes WHERE post_id = ?')
      .get(postId) as { c: number };

    res.json({ liked, likesCount: countRow.c });
  });

  // Comment on Crush Post (text-only)
  app.post('/api/crush-posts/:id/comments', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';

    if (!content || content.length > 1000) {
      res.status(400).json({ error: 'Comment must be 1 to 1000 characters.' });
      return;
    }

    const post = db
      .prepare('SELECT id, user_id FROM crush_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Crush post not found.' });
      return;
    }

    if (isBlockedEitherWay(user.id, post.user_id)) {
      res.status(403).json({ error: 'Action unavailable.' });
      return;
    }

    const commentId = crypto.randomUUID();
    const createdAt = Date.now();

    db.prepare(
      'INSERT INTO crush_comments (id, post_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(commentId, postId, user.id, content, createdAt);

    createNotification({
      userId: post.user_id,
      actorId: user.id,
      type: 'crush_comment',
      entityId: postId,
      messageText: 'commented on your post in Crush + Anonymous',
    });

    await syncCrushPostToSupabase(postId);

    const countRow = db
      .prepare('SELECT COUNT(*) AS c FROM crush_comments WHERE post_id = ?')
      .get(postId) as { c: number };

    res.status(201).json({
      comment: {
        id: commentId,
        postId,
        userId: user.id,
        content,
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
      commentsCount: countRow.c,
    });
  });

  // Delete Crush Post (owner only)
  app.delete('/api/crush-posts/:id', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const postId = req.params.id;
    const post = db
      .prepare('SELECT id, user_id, media_urls FROM crush_posts WHERE id = ?')
      .get(postId) as { id: string; user_id: string; media_urls: string } | undefined;

    if (!post) {
      res.status(404).json({ error: 'Crush post not found.' });
      return;
    }

    if (post.user_id !== user.id) {
      res.status(403).json({ error: 'Only the post owner can delete this post.' });
      return;
    }

    for (const mediaUrl of parseMediaUrls(null, post.media_urls)) {
      if (mediaUrl.startsWith('/uploads/')) {
        const filePath = path.resolve(uploadsDir, path.basename(mediaUrl));
        if (filePath.startsWith(uploadsDir + path.sep) && fs.existsSync(filePath)) {
          fs.unlink(filePath, () => {});
        }
      }
    }

    db.prepare('DELETE FROM crush_posts WHERE id = ?').run(postId);
    await supabaseServer.from('crush_posts').delete().eq('id', postId);
    res.json({ ok: true });
  });

  // List Anonymous Posts (100% Anonymous: NO name, photo, department, counts, or reactor identities)
  app.get('/api/anonymous-posts', requireAuth, async (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;

    const localRows = db
      .prepare('SELECT id, content, created_at FROM anonymous_posts ORDER BY created_at DESC LIMIT 100')
      .all() as Array<{ id: string; content: string; created_at: number }>;

    const { data: sbData, error: sbErr } = await supabaseServer
      .from('anonymous_posts')
      .select('id, content, reaction_counts, created_at')
      .order('created_at', { ascending: false })
      .limit(100);

    if (sbErr) {
      console.error('[Supabase] anonymous_posts SELECT error:', sbErr);
    }

    const supabaseSetupNeeded = isSupabaseMissingTableError(sbErr);
    const supabasePermissionDenied = sbErr?.code === '42501';

    const localIds = new Set(localRows.map((r) => r.id));
    if (!sbErr && Array.isArray(sbData)) {
      const sbIds = new Set(sbData.map((r: { id: string }) => r.id));
      for (const r of localRows) {
        if (!sbIds.has(r.id)) {
          await syncAnonymousPostToSupabase(r.id);
        }
      }
    }

    const postsMap = new Map<
      string,
      {
        id: string;
        content: string;
        createdAt: number;
        reactions: AllowedAnonymousEmoji[];
        myReaction: AllowedAnonymousEmoji | null;
        reportedByMe: boolean;
      }
    >();

    for (const row of localRows) {
      const voterHash = getAnonymousVoterHash(currentUserId, row.id);
      const distinctRows = db
        .prepare('SELECT DISTINCT emoji FROM anonymous_post_reactions WHERE post_id = ?')
        .all(row.id) as Array<{ emoji: string }>;
      const myRow = db
        .prepare('SELECT emoji FROM anonymous_post_reactions WHERE post_id = ? AND voter_hash = ?')
        .get(row.id, voterHash) as { emoji: string } | undefined;
      const repRow = db
        .prepare('SELECT 1 FROM anonymous_post_reports WHERE post_id = ? AND voter_hash = ?')
        .get(row.id, voterHash);

      const distinctSet = new Set(
        distinctRows
          .map((r) => r.emoji)
          .filter((e): e is AllowedAnonymousEmoji =>
            (ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(e),
          ),
      );
      const orderedReactions = ALLOWED_ANONYMOUS_EMOJIS.filter((e) => distinctSet.has(e));

      postsMap.set(row.id, {
        id: row.id,
        content: row.content,
        createdAt: row.created_at,
        reactions: orderedReactions,
        myReaction:
          myRow && (ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(myRow.emoji)
            ? (myRow.emoji as AllowedAnonymousEmoji)
            : null,
        reportedByMe: Boolean(repRow),
      });
    }

    if (!sbErr && Array.isArray(sbData)) {
      for (const row of sbData as Array<{
        id: string;
        content: string;
        reaction_counts: Record<string, number> | null;
        created_at: number;
      }>) {
        if (localIds.has(row.id)) continue;
        db.prepare(
          'INSERT OR IGNORE INTO anonymous_posts (id, content, reports_count, created_at) VALUES (?, ?, 0, ?)',
        ).run(row.id, row.content, Number(row.created_at) || Date.now());

        const voterHash = getAnonymousVoterHash(currentUserId, row.id);
        const myRow = db
          .prepare('SELECT emoji FROM anonymous_post_reactions WHERE post_id = ? AND voter_hash = ?')
          .get(row.id, voterHash) as { emoji: string } | undefined;
        const repRow = db
          .prepare('SELECT 1 FROM anonymous_post_reports WHERE post_id = ? AND voter_hash = ?')
          .get(row.id, voterHash);

        const countsObj = row.reaction_counts && typeof row.reaction_counts === 'object' ? row.reaction_counts : {};
        const orderedReactions = ALLOWED_ANONYMOUS_EMOJIS.filter(
          (e) => Number(countsObj[e] || 0) > 0,
        );

        postsMap.set(row.id, {
          id: row.id,
          content: row.content,
          createdAt: Number(row.created_at) || Date.now(),
          reactions: orderedReactions,
          myReaction:
            myRow && (ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(myRow.emoji)
              ? (myRow.emoji as AllowedAnonymousEmoji)
              : null,
          reportedByMe: Boolean(repRow),
        });
      }
    }

    const posts = Array.from(postsMap.values()).sort((a, b) => b.createdAt - a.createdAt);
    res.json({
      posts,
      supabaseConnected: !sbErr,
      supabaseError: sbErr ? sbErr.message : null,
      supabaseSetupNeeded,
      supabasePermissionDenied,
    });
  });

  // Create Anonymous Post (Text ONLY, zero identity stored)
  app.post('/api/anonymous-posts', requireAuth, async (req: AuthedRequest, res) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
      res.status(400).json({ error: 'Anonymous posts support text only. No pictures or videos.' });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || content.length > 2000) {
      res.status(400).json({ error: 'Anonymous post must be 1 to 2000 characters (text only).' });
      return;
    }

    const postId = crypto.randomUUID();
    const createdAt = Date.now();

    db.prepare(
      'INSERT INTO anonymous_posts (id, content, reports_count, created_at) VALUES (?, ?, 0, ?)',
    ).run(postId, content, createdAt);

    const syncResult = await syncAnonymousPostToSupabase(postId);

    res.status(201).json({
      post: {
        id: postId,
        content,
        createdAt,
        reactions: [],
        myReaction: null,
        reportedByMe: false,
      },
      supabaseSaved: syncResult.synced,
      supabaseError: syncResult.error,
      supabaseSetupNeeded: syncResult.tableMissing,
      supabasePermissionDenied: syncResult.permissionDenied,
    });
  });

  // Anonymous WhatsApp-style Emoji Reaction (100% anonymous, returns ONLY small emoji icons, NO numbers)
  app.post('/api/anonymous-posts/:id/react', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const postId = req.params.id;
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';

    if (!(ALLOWED_ANONYMOUS_EMOJIS as readonly string[]).includes(emoji)) {
      res.status(400).json({ error: 'Choose a valid reaction emoji.' });
      return;
    }

    const post = db.prepare('SELECT id FROM anonymous_posts WHERE id = ?').get(postId) as
      | { id: string }
      | undefined;

    if (!post) {
      res.status(404).json({ error: 'Anonymous post not found.' });
      return;
    }

    const voterHash = getAnonymousVoterHash(userId, postId);
    const existing = db
      .prepare('SELECT emoji FROM anonymous_post_reactions WHERE post_id = ? AND voter_hash = ?')
      .get(postId, voterHash) as { emoji: string } | undefined;

    let myReaction: AllowedAnonymousEmoji | null = null;
    if (existing && existing.emoji === emoji) {
      db.prepare('DELETE FROM anonymous_post_reactions WHERE post_id = ? AND voter_hash = ?').run(
        postId,
        voterHash,
      );
      myReaction = null;
    } else {
      db.prepare(
        `INSERT INTO anonymous_post_reactions (post_id, voter_hash, emoji, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(post_id, voter_hash) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`,
      ).run(postId, voterHash, emoji, Date.now());
      myReaction = emoji as AllowedAnonymousEmoji;
    }

    await syncAnonymousPostToSupabase(postId);

    const distinctRows = db
      .prepare('SELECT DISTINCT emoji FROM anonymous_post_reactions WHERE post_id = ?')
      .all(postId) as Array<{ emoji: string }>;
    const distinctSet = new Set(distinctRows.map((r) => r.emoji));
    const reactions = ALLOWED_ANONYMOUS_EMOJIS.filter((e) => distinctSet.has(e));

    res.json({ reactions, myReaction });
  });

  // Report Anonymous Post (anonymous reporter hash)
  app.post('/api/anonymous-posts/:id/report', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const postId = req.params.id;
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';

    const post = db.prepare('SELECT id FROM anonymous_posts WHERE id = ?').get(postId) as
      | { id: string }
      | undefined;

    if (!post) {
      res.status(404).json({ error: 'Anonymous post not found.' });
      return;
    }

    const voterHash = getAnonymousVoterHash(userId, postId);
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO anonymous_post_reports (post_id, voter_hash, reason, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(postId, voterHash, reason, Date.now());

    if (info.changes > 0) {
      db.prepare('UPDATE anonymous_posts SET reports_count = reports_count + 1 WHERE id = ?').run(
        postId,
      );
      await syncAnonymousPostToSupabase(postId);
    }

    res.json({ ok: true, reportedByMe: true });
  });

  // =========================================================================
  // 24-Hour Campus Statuses (Instagram-style, photo or short video only)
  // =========================================================================
  const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

  function cleanupExpiredStatuses(now = Date.now()) {
    const expiredRows = db
      .prepare('SELECT id, media_url FROM user_statuses WHERE expires_at <= ?')
      .all(now) as Array<{ id: string; media_url: string }>;
    if (expiredRows.length === 0) return;
    for (const row of expiredRows) {
      removeMediaUrlFile(row.media_url);
      void deleteStatusFromSupabase(row.id);
    }
    db.prepare('DELETE FROM user_statuses WHERE expires_at <= ?').run(now);
  }

  app.get('/api/statuses', requireAuth, async (req: AuthedRequest, res) => {
    const currentUserId = req.user!.id;
    const now = Date.now();
    cleanupExpiredStatuses(now);

    try {
      const { data: sbStatuses } = await withServerTimeout(
        supabaseServer.from('statuses').select('*').gt('expires_at', now).limit(300),
        3500,
      );
      if (Array.isArray(sbStatuses)) {
        for (const st of sbStatuses as Array<Record<string, unknown>>) {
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
      }
    } catch {
      // Fallback gracefully to SQLite statuses
    }

    const blockedSet = getBlockedUserIdsFor(currentUserId);
    const rows = db
      .prepare(
        `SELECT s.id, s.user_id, s.media_type, s.media_url, s.caption, s.created_at, s.expires_at,
                u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner,
                (SELECT COUNT(*) FROM user_status_views v WHERE v.status_id = s.id) AS views_count,
                (SELECT COUNT(*) FROM user_status_views v2 WHERE v2.status_id = s.id AND v2.viewer_id = ?) AS viewed_by_me
         FROM user_statuses s
         JOIN users u ON u.id = s.user_id
         WHERE s.expires_at > ?
         ORDER BY s.created_at ASC`,
      )
      .all(currentUserId, now) as Array<{
      id: string;
      user_id: string;
      media_type: 'photo' | 'video';
      media_url: string;
      caption: string;
      created_at: number;
      expires_at: number;
      full_name: string;
      nickname: string;
      department: string;
      level: string;
      profile_photo: string | null;
      is_owner: number;
      views_count: number;
      viewed_by_me: number;
    }>;

    const groupMap = new Map<
      string,
      {
        user: {
          id: string;
          fullName: string;
          nickname: string;
          department: string;
          level: string;
          profilePhoto: string | null;
          isOwner: boolean;
        };
        items: Array<{
          id: string;
          userId: string;
          mediaType: 'photo' | 'video';
          mediaUrl: string;
          caption: string;
          createdAt: number;
          expiresAt: number;
          viewedByMe: boolean;
          viewsCount: number;
        }>;
        hasUnviewed: boolean;
        latestCreatedAt: number;
      }
    >();

    for (const r of rows) {
      if (blockedSet.has(r.user_id)) continue;
      const isMine = r.user_id === currentUserId;
      const viewedByMe = isMine ? true : r.viewed_by_me > 0;
      const item = {
        id: r.id,
        userId: r.user_id,
        mediaType: r.media_type,
        mediaUrl: r.media_url,
        caption: r.caption || '',
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
        viewedByMe,
        viewsCount: isMine ? Number(r.views_count || 0) : 0,
      };

      const existing = groupMap.get(r.user_id);
      if (existing) {
        existing.items.push(item);
        if (!viewedByMe) existing.hasUnviewed = true;
        if (item.createdAt > existing.latestCreatedAt) {
          existing.latestCreatedAt = item.createdAt;
        }
      } else {
        groupMap.set(r.user_id, {
          user: {
            id: r.user_id,
            fullName: r.full_name,
            nickname: r.nickname,
            department: r.department,
            level: r.level,
            profilePhoto: r.profile_photo ?? null,
            isOwner: Boolean(r.is_owner),
          },
          items: [item],
          hasUnviewed: !viewedByMe,
          latestCreatedAt: item.createdAt,
        });
      }
    }

    const myGroup = groupMap.get(currentUserId) ?? null;
    groupMap.delete(currentUserId);

    const groups = Array.from(groupMap.values()).sort((a, b) => {
      if (a.hasUnviewed !== b.hasUnviewed) {
        return a.hasUnviewed ? -1 : 1;
      }
      return b.latestCreatedAt - a.latestCreatedAt;
    });

    res.json({ myGroup, groups });
  });

  app.post(
    '/api/statuses',
    requireAuth,
    maybeMulter(postMediaUpload.single('media')),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const file = req.file;
      const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim() : '';

      if (!file) {
        res.status(400).json({ error: 'Select a photo or short video for your status.' });
        return;
      }

      if (caption.length > 300) {
        removeUploadedFile(file);
        res.status(400).json({ error: 'Status caption cannot exceed 300 characters.' });
        return;
      }

      const mime = getBaseMime(file.mimetype);
      let mediaType: 'photo' | 'video' | null = null;
      if (IMAGE_MIME_TO_EXT[mime]) {
        mediaType = 'photo';
      } else if (VIDEO_MIME_TO_EXT[mime]) {
        mediaType = 'video';
      }

      if (!mediaType) {
        removeUploadedFile(file);
        res.status(400).json({ error: 'Status must be a photo (JPG, PNG, WebP, GIF) or video (MP4, WebM, MOV).' });
        return;
      }

      if (mediaType === 'video') {
        const durCheck = validateVideoDurationInput(req.body?.videoDurationSeconds);
        if (durCheck.ok === false) {
          removeUploadedFile(file);
          res.status(400).json({ error: durCheck.error });
          return;
        }
      }

      const statusId = crypto.randomUUID();
      const createdAt = Date.now();
      const expiresAt = createdAt + STATUS_TTL_MS;
      const mediaUrl = await uploadFileToSupabaseStorage('statuses', file);

      db.prepare(
        `INSERT INTO user_statuses (id, user_id, media_type, media_url, caption, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(statusId, user.id, mediaType, mediaUrl, caption, createdAt, expiresAt);

      void syncStatusToSupabase(statusId);

      res.status(201).json({
        status: {
          id: statusId,
          userId: user.id,
          mediaType,
          mediaUrl,
          caption,
          createdAt,
          expiresAt,
          viewedByMe: true,
          viewsCount: 0,
        },
      });
    },
  );

  app.post('/api/statuses/:id/view', requireAuth, (req: AuthedRequest, res) => {
    const statusId = String(req.params.id || '');
    const viewerId = req.user!.id;
    const now = Date.now();

    const row = db
      .prepare('SELECT id, user_id, expires_at FROM user_statuses WHERE id = ?')
      .get(statusId) as { id: string; user_id: string; expires_at: number } | undefined;

    if (!row || Number(row.expires_at) <= now) {
      res.status(404).json({ error: 'Status not found or expired.' });
      return;
    }

    if (row.user_id !== viewerId) {
      db.prepare(
        `INSERT OR IGNORE INTO user_status_views (status_id, viewer_id, viewed_at)
         VALUES (?, ?, ?)`,
      ).run(statusId, viewerId, now);
      void syncStatusViewToSupabase(statusId, viewerId, now);
    }

    res.json({ ok: true });
  });

  app.delete('/api/statuses/:id', requireAuth, (req: AuthedRequest, res) => {
    const statusId = String(req.params.id || '');
    const currentUser = req.user!;

    const row = db
      .prepare('SELECT id, user_id, media_url FROM user_statuses WHERE id = ?')
      .get(statusId) as { id: string; user_id: string; media_url: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Status not found.' });
      return;
    }

    if (row.user_id !== currentUser.id && !currentUser.isOwner) {
      res.status(403).json({ error: 'You cannot delete this status.' });
      return;
    }

    removeMediaUrlFile(row.media_url);
    db.prepare('DELETE FROM user_statuses WHERE id = ?').run(statusId);
    void deleteStatusFromSupabase(statusId);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Artist Meet (Supabase artist_profiles, artist_follows, artist_bookings)
  // ---------------------------------------------------------------------------
  interface RawArtistRow {
    id: string;
    user_id: string;
    stage_name: string;
    category: string;
    bio: string;
    location: string;
    cover_photo_url: string | null;
    portfolio_urls: string;
    created_at: number;
    updated_at: number;
    full_name: string;
    nickname: string;
    department: string;
    level: string;
    profile_photo: string | null;
    is_owner: number;
  }

  function hydrateArtistProfiles(rows: RawArtistRow[], currentUserId: string) {
    if (rows.length === 0) return [];
    const artistIds = rows.map((r) => r.id);
    const placeholders = artistIds.map(() => '?').join(',');

    const followCountRows = db
      .prepare(
        `SELECT artist_id, COUNT(*) AS cnt FROM artist_follows WHERE artist_id IN (${placeholders}) GROUP BY artist_id`,
      )
      .all(...artistIds) as Array<{ artist_id: string; cnt: number }>;
    const followCountMap = new Map(followCountRows.map((r) => [r.artist_id, Number(r.cnt)]));

    const myFollowRows = db
      .prepare(
        `SELECT artist_id FROM artist_follows WHERE follower_id = ? AND artist_id IN (${placeholders})`,
      )
      .all(currentUserId, ...artistIds) as Array<{ artist_id: string }>;
    const myFollowSet = new Set(myFollowRows.map((r) => r.artist_id));

    const bookingCountRows = db
      .prepare(
        `SELECT artist_id, COUNT(*) AS cnt FROM artist_bookings WHERE artist_id IN (${placeholders}) GROUP BY artist_id`,
      )
      .all(...artistIds) as Array<{ artist_id: string; cnt: number }>;
    const bookingCountMap = new Map(bookingCountRows.map((r) => [r.artist_id, Number(r.cnt)]));

    return rows.map((r) => {
      const portfolioUrls = parseMediaUrls(null, r.portfolio_urls);
      return {
        id: r.id,
        userId: r.user_id,
        stageName: r.stage_name,
        category: r.category,
        bio: r.bio,
        location: r.location,
        coverPhotoUrl: r.cover_photo_url || portfolioUrls[0] || r.profile_photo || null,
        portfolioUrls,
        followersCount: followCountMap.get(r.id) ?? 0,
        bookingsCount: bookingCountMap.get(r.id) ?? 0,
        isFollowing: myFollowSet.has(r.id),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        user: {
          id: r.user_id,
          fullName: r.full_name,
          nickname: r.nickname,
          department: r.department,
          level: r.level,
          profilePhoto: r.profile_photo,
          isOwner: Boolean(r.is_owner),
        },
      };
    });
  }

  function getHydratedArtistById(artistId: string, currentUserId: string) {
    const row = db
      .prepare(
        `SELECT a.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM artist_profiles a
         JOIN users u ON u.id = a.user_id
         WHERE a.id = ?`,
      )
      .get(artistId) as RawArtistRow | undefined;
    if (!row) return null;
    return hydrateArtistProfiles([row], currentUserId)[0] ?? null;
  }

  function hydrateArtistBookings(
    rows: Array<{
      id: string;
      artist_id: string;
      artist_user_id: string;
      requester_id: string;
      booking_type: 'book' | 'collab';
      event_date: string;
      budget_note: string;
      message: string;
      status: 'pending' | 'accepted' | 'declined';
      created_at: number;
      updated_at: number;
      req_full_name: string;
      req_nickname: string;
      req_department: string;
      req_level: string;
      req_profile_photo: string | null;
      req_is_owner: number;
      artist_stage_name?: string;
      artist_category?: string;
      artist_cover_photo_url?: string | null;
    }>,
  ) {
    return rows.map((b) => ({
      id: b.id,
      artistId: b.artist_id,
      artistUserId: b.artist_user_id,
      requesterId: b.requester_id,
      bookingType: b.booking_type,
      eventDate: b.event_date,
      budgetNote: b.budget_note,
      message: b.message,
      status: b.status,
      createdAt: Number(b.created_at),
      updatedAt: Number(b.updated_at),
      requester: {
        id: b.requester_id,
        fullName: b.req_full_name,
        nickname: b.req_nickname,
        department: b.req_department,
        level: b.req_level,
        profilePhoto: b.req_profile_photo,
        isOwner: Boolean(b.req_is_owner),
      },
      artistStageName: b.artist_stage_name,
      artistCategory: b.artist_category,
      artistPhotoUrl: b.artist_cover_photo_url ?? null,
    }));
  }

  app.get('/api/artists', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const forceRefresh = req.query.refresh === '1';

    const syncState = await refreshArtistsFromSupabase(forceRefresh);

    const conditions: string[] = [
      `NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = ? AND b.blocked_id = a.user_id)
           OR (b.blocker_id = a.user_id AND b.blocked_id = ?)
      )`,
    ];
    const params: Array<string | number> = [userId, userId];

    if (category && category !== 'All' && isValidArtistCategory(category)) {
      conditions.push('a.category = ?');
      params.push(category);
    }

    if (q) {
      const likeTerm = `%${q}%`;
      conditions.push(
        '(LOWER(a.stage_name) LIKE ? OR LOWER(a.category) LIKE ? OR LOWER(a.location) LIKE ? OR LOWER(a.bio) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.nickname) LIKE ?)',
      );
      params.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const rows = db
      .prepare(
        `SELECT a.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM artist_profiles a
         JOIN users u ON u.id = a.user_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY a.updated_at DESC, a.created_at DESC
         LIMIT 300`,
      )
      .all(...params) as unknown as RawArtistRow[];

    const myRow = db
      .prepare(
        `SELECT a.*, u.full_name, u.nickname, u.department, u.level, u.profile_photo, u.is_owner
         FROM artist_profiles a
         JOIN users u ON u.id = a.user_id
         WHERE a.user_id = ?`,
      )
      .get(userId) as RawArtistRow | undefined;

    res.json({
      artists: hydrateArtistProfiles(rows, userId),
      myArtistProfile: myRow ? hydrateArtistProfiles([myRow], userId)[0] ?? null : null,
      supabaseArtistTablesMissing: syncState.tablesMissing,
    });
  });

  app.get('/api/artists/bookings/mine', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    await refreshArtistsFromSupabase(false);

    const incomingRows = db
      .prepare(
        `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                u.department AS req_department, u.level AS req_level,
                u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner,
                ap.stage_name AS artist_stage_name, ap.category AS artist_category,
                ap.cover_photo_url AS artist_cover_photo_url
         FROM artist_bookings ab
         JOIN users u ON u.id = ab.requester_id
         JOIN artist_profiles ap ON ap.id = ab.artist_id
         WHERE ab.artist_user_id = ?
         ORDER BY ab.created_at DESC
         LIMIT 100`,
      )
      .all(userId) as Parameters<typeof hydrateArtistBookings>[0];

    const outgoingRows = db
      .prepare(
        `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                u.department AS req_department, u.level AS req_level,
                u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner,
                ap.stage_name AS artist_stage_name, ap.category AS artist_category,
                ap.cover_photo_url AS artist_cover_photo_url
         FROM artist_bookings ab
         JOIN users u ON u.id = ab.requester_id
         JOIN artist_profiles ap ON ap.id = ab.artist_id
         WHERE ab.requester_id = ?
         ORDER BY ab.created_at DESC
         LIMIT 100`,
      )
      .all(userId) as Parameters<typeof hydrateArtistBookings>[0];

    res.json({
      incoming: hydrateArtistBookings(incomingRows),
      outgoing: hydrateArtistBookings(outgoingRows),
    });
  });

  app.get('/api/artists/:id', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const artistId = String(req.params.id || '');
    await refreshArtistsFromSupabase(false);

    const artist = getHydratedArtistById(artistId, userId);
    if (!artist) {
      res.status(404).json({ error: 'Artist profile not found.' });
      return;
    }

    if (isBlockedEitherWay(userId, artist.userId)) {
      res.status(404).json({ error: 'Artist profile not found.' });
      return;
    }

    const bookingRows =
      artist.userId === userId
        ? (db
            .prepare(
              `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                      u.department AS req_department, u.level AS req_level,
                      u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner
               FROM artist_bookings ab
               JOIN users u ON u.id = ab.requester_id
               WHERE ab.artist_id = ?
               ORDER BY ab.created_at DESC
               LIMIT 100`,
            )
            .all(artistId) as Parameters<typeof hydrateArtistBookings>[0])
        : (db
            .prepare(
              `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                      u.department AS req_department, u.level AS req_level,
                      u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner
               FROM artist_bookings ab
               JOIN users u ON u.id = ab.requester_id
               WHERE ab.artist_id = ? AND ab.requester_id = ?
               ORDER BY ab.created_at DESC
               LIMIT 30`,
            )
            .all(artistId, userId) as Parameters<typeof hydrateArtistBookings>[0]);

    res.json({
      artist,
      bookings: hydrateArtistBookings(bookingRows),
    });
  });

  app.post(
    '/api/artists',
    requireAuth,
    maybeMulter(postMediaUpload.array('portfolio', 6)),
    async (req: AuthedRequest, res) => {
      const user = req.user!;
      const body = req.body ?? {};
      const uploadedFiles = getUploadedFiles(req);

      const imageFiles = uploadedFiles.filter((f) => Boolean(IMAGE_MIME_TO_EXT[getBaseMime(f.mimetype)]));
      if (imageFiles.length !== uploadedFiles.length) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Portfolio items must be photos (JPG, PNG, WebP, or GIF).' });
        return;
      }

      const stageName = typeof body.stageName === 'string' ? body.stageName.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const bio = typeof body.bio === 'string' ? body.bio.trim() : '';
      const location = typeof body.location === 'string' ? body.location.trim() : '';

      let keptExistingUrls: string[] = [];
      if (typeof body.existingPortfolioUrls === 'string' && body.existingPortfolioUrls.trim()) {
        try {
          const parsed = JSON.parse(body.existingPortfolioUrls);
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
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Stage name must be 2 to 80 characters.' });
        return;
      }

      if (!isValidArtistCategory(category)) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please select a valid artist category.' });
        return;
      }

      if (location.length < 2 || location.length > 120) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please enter your campus or Bori location.' });
        return;
      }

      if (bio.length < 5 || bio.length > 1000) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Bio must be 5 to 1000 characters.' });
        return;
      }

      if (keptExistingUrls.length + imageFiles.length > 6) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'You can upload up to 6 portfolio photos.' });
        return;
      }

      if (keptExistingUrls.length === 0 && imageFiles.length === 0) {
        removeUploadedFiles(uploadedFiles);
        res.status(400).json({ error: 'Please upload at least 1 portfolio photo.' });
        return;
      }

      const newlyUploadedUrls =
        imageFiles.length > 0 ? await uploadFilesToSupabaseStorage('posts', imageFiles) : [];
      const portfolioUrls = [...keptExistingUrls, ...newlyUploadedUrls].slice(0, 6);
      const coverPhotoUrl = portfolioUrls[0] || user.profilePhoto || null;
      const now = Date.now();

      const existing = db
        .prepare('SELECT id, portfolio_urls FROM artist_profiles WHERE user_id = ?')
        .get(user.id) as { id: string; portfolio_urls: string } | undefined;

      const artistId = existing?.id ?? crypto.randomUUID();

      if (existing) {
        const previousUrls = parseMediaUrls(null, existing.portfolio_urls);
        const keptSet = new Set(keptExistingUrls);
        for (const oldUrl of previousUrls) {
          if (!keptSet.has(oldUrl)) {
            removeMediaUrlFile(oldUrl);
          }
        }
        db.prepare(
          `UPDATE artist_profiles
           SET stage_name = ?, category = ?, bio = ?, location = ?, cover_photo_url = ?, portfolio_urls = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          stageName,
          category,
          bio,
          location,
          coverPhotoUrl,
          JSON.stringify(portfolioUrls),
          now,
          artistId,
        );
      } else {
        db.prepare(
          `INSERT INTO artist_profiles (id, user_id, stage_name, category, bio, location, cover_photo_url, portfolio_urls, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          artistId,
          user.id,
          stageName,
          category,
          bio,
          location,
          coverPhotoUrl,
          JSON.stringify(portfolioUrls),
          now,
          now,
        );
      }

      const supabaseSync = await syncArtistProfileToSupabase(artistId);

      res.status(existing ? 200 : 201).json({
        artist: getHydratedArtistById(artistId, user.id),
        supabaseArtistTablesMissing: supabaseSync.tableMissing,
      });
    },
  );

  app.post('/api/artists/:id/follow', requireAuth, async (req: AuthedRequest, res) => {
    const follower = req.user!;
    const artistId = String(req.params.id || '');

    const artist = db
      .prepare('SELECT id, user_id, stage_name FROM artist_profiles WHERE id = ?')
      .get(artistId) as { id: string; user_id: string; stage_name: string } | undefined;

    if (!artist) {
      res.status(404).json({ error: 'Artist profile not found.' });
      return;
    }

    if (artist.user_id === follower.id) {
      res.status(400).json({ error: 'You cannot follow your own artist profile.' });
      return;
    }

    if (isBlockedEitherWay(follower.id, artist.user_id)) {
      res.status(403).json({ error: 'Action not allowed.' });
      return;
    }

    const existingFollow = db
      .prepare('SELECT 1 FROM artist_follows WHERE artist_id = ? AND follower_id = ?')
      .get(artistId, follower.id);

    const now = Date.now();
    let isFollowing = false;

    if (existingFollow) {
      db.prepare('DELETE FROM artist_follows WHERE artist_id = ? AND follower_id = ?').run(
        artistId,
        follower.id,
      );
      isFollowing = false;
    } else {
      db.prepare(
        'INSERT OR IGNORE INTO artist_follows (artist_id, follower_id, created_at) VALUES (?, ?, ?)',
      ).run(artistId, follower.id, now);
      isFollowing = true;

      createNotification({
        userId: artist.user_id,
        actorId: follower.id,
        type: 'artist_follow',
        entityId: artistId,
        messageText: `${follower.fullName} started following your Artist Meet profile (${artist.stage_name}).`,
      });
    }

    await syncArtistFollowToSupabase(artistId, follower.id, isFollowing, now);

    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM artist_follows WHERE artist_id = ?')
      .get(artistId) as { cnt: number };

    res.json({
      isFollowing,
      followersCount: Number(countRow.cnt),
    });
  });

  app.post('/api/artists/:id/book', requireAuth, async (req: AuthedRequest, res) => {
    const requester = req.user!;
    const artistId = String(req.params.id || '');
    const body = req.body ?? {};

    const artist = db
      .prepare('SELECT id, user_id, stage_name FROM artist_profiles WHERE id = ?')
      .get(artistId) as { id: string; user_id: string; stage_name: string } | undefined;

    if (!artist) {
      res.status(404).json({ error: 'Artist profile not found.' });
      return;
    }

    if (artist.user_id === requester.id) {
      res.status(400).json({ error: 'You cannot send a booking request to yourself.' });
      return;
    }

    if (isBlockedEitherWay(requester.id, artist.user_id)) {
      res.status(403).json({ error: 'Action not allowed.' });
      return;
    }

    const bookingType: 'book' | 'collab' = body.bookingType === 'collab' ? 'collab' : 'book';
    const eventDate = typeof body.eventDate === 'string' ? body.eventDate.trim().slice(0, 80) : '';
    const budgetNote = typeof body.budgetNote === 'string' ? body.budgetNote.trim().slice(0, 80) : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (message.length < 3 || message.length > 1000) {
      res.status(400).json({ error: 'Please write a short booking/collab message (3 to 1000 characters).' });
      return;
    }

    const now = Date.now();
    // Guard double-tap duplicate bookings within 8 seconds
    const recentDup = db
      .prepare(
        `SELECT id FROM artist_bookings
         WHERE artist_id = ? AND requester_id = ? AND booking_type = ? AND message = ? AND created_at > ?
         LIMIT 1`,
      )
      .get(artistId, requester.id, bookingType, message, now - 8000) as { id: string } | undefined;

    if (recentDup) {
      const existingRow = db
        .prepare(
          `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                  u.department AS req_department, u.level AS req_level,
                  u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner
           FROM artist_bookings ab
           JOIN users u ON u.id = ab.requester_id
           WHERE ab.id = ?`,
        )
        .get(recentDup.id) as Parameters<typeof hydrateArtistBookings>[0][number];
      const countRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM artist_bookings WHERE artist_id = ?')
        .get(artistId) as { cnt: number };
      res.json({
        booking: hydrateArtistBookings([existingRow])[0],
        bookingsCount: Number(countRow.cnt),
      });
      return;
    }

    const bookingId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO artist_bookings (id, artist_id, artist_user_id, requester_id, booking_type, event_date, budget_note, message, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      bookingId,
      artistId,
      artist.user_id,
      requester.id,
      bookingType,
      eventDate,
      budgetNote,
      message,
      now,
      now,
    );

    const label = bookingType === 'collab' ? 'Collab' : 'Booking';
    createNotification({
      userId: artist.user_id,
      actorId: requester.id,
      type: 'artist_booking',
      entityId: artistId,
      messageText: `${requester.fullName} sent a ${label} request to ${artist.stage_name}.`,
    });

    await syncArtistBookingToSupabase(bookingId);

    const createdRow = db
      .prepare(
        `SELECT ab.*, u.full_name AS req_full_name, u.nickname AS req_nickname,
                u.department AS req_department, u.level AS req_level,
                u.profile_photo AS req_profile_photo, u.is_owner AS req_is_owner
         FROM artist_bookings ab
         JOIN users u ON u.id = ab.requester_id
         WHERE ab.id = ?`,
      )
      .get(bookingId) as Parameters<typeof hydrateArtistBookings>[0][number];

    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM artist_bookings WHERE artist_id = ?')
      .get(artistId) as { cnt: number };

    res.status(201).json({
      booking: hydrateArtistBookings([createdRow])[0],
      bookingsCount: Number(countRow.cnt),
    });
  });

  app.patch('/api/artists/bookings/:bookingId', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const bookingId = String(req.params.bookingId || '');
    const status = req.body?.status === 'accepted' ? 'accepted' : req.body?.status === 'declined' ? 'declined' : null;

    if (!status) {
      res.status(400).json({ error: 'Invalid booking status.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT ab.id, ab.artist_id, ab.artist_user_id, ab.requester_id, ab.booking_type, ap.stage_name
         FROM artist_bookings ab
         JOIN artist_profiles ap ON ap.id = ab.artist_id
         WHERE ab.id = ?`,
      )
      .get(bookingId) as
      | {
          id: string;
          artist_id: string;
          artist_user_id: string;
          requester_id: string;
          booking_type: 'book' | 'collab';
          stage_name: string;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Booking request not found.' });
      return;
    }

    if (row.artist_user_id !== user.id) {
      res.status(403).json({ error: 'Only the artist can respond to this request.' });
      return;
    }

    const now = Date.now();
    db.prepare('UPDATE artist_bookings SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      now,
      bookingId,
    );

    const kindLabel = row.booking_type === 'collab' ? 'collab' : 'booking';
    createNotification({
      userId: row.requester_id,
      actorId: user.id,
      type: 'artist_booking',
      entityId: row.artist_id,
      messageText: `${row.stage_name} ${status} your ${kindLabel} request.`,
    });

    await syncArtistBookingToSupabase(bookingId);

    res.json({ ok: true, status, updatedAt: now });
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

  // Express global error safety net so bad uploads/requests never crash the server
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[Express Error]', message);
    if (!res.headersSent) {
      res.status(500).json({ error: message || 'Something went wrong. Please retry.' });
    }
  });

  // Run 1-day-before event reminders on startup and every minute
  dispatchDueEventReminders();
  setInterval(dispatchDueEventReminders, 60_000);

  // Passive SQLite WAL checkpoint every 5 minutes for high concurrency
  setInterval(() => {
    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Ignore checkpoint contention
    }
  }, 300_000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Real Kenpoly Society server running on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[UnhandledRejection]', reason);
});

startServer();
