import type {
  ActiveAdvert,
  AdvertComment,
  AdvertConfig,
  AdvertDurationDays,
  AdvertRequest,
  AdvertStatus,
  AdvertType,
  UserSummary,
} from '../../types';
import {
  generateUuid,
  isImageFile,
  isVideoMime,
  supabase,
  uploadFileToSupabaseStorage,
} from '../supabase';
import {
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatNaira,
  formatUserSummary,
  getAuthUserFromRequest,
  getFormFiles,
  getMetaStoreJson,
  jsonResponse,
  parseRequestBody,
  setMetaStoreJson,
} from './helpers';

const ADVERT_CONFIG_KEY = '__meta_advert_config_v1';
const ADVERT_REQUESTS_KEY = '__meta_advert_requests_v1';
const ADVERT_ENGAGEMENT_KEY = '__meta_advert_engagement_v1';

const DEFAULT_ADVERT_CONFIG: AdvertConfig = {
  prices: {
    '1': 2000,
    '3': 5000,
    '7': 10000,
  },
  bankName: '',
  accountNumber: '',
  accountName: '',
  updatedAt: 0,
};

interface StoredAdvertRecord {
  id: string;
  userId: string;
  brandName: string;
  description: string;
  advertType: AdvertType;
  durationDays: AdvertDurationDays;
  priceNgn: number;
  contactLink: string;
  bannerUrl: string;
  bannerMediaType: 'image' | 'video';
  paymentScreenshotUrl: string;
  status: AdvertStatus;
  rejectionReason: string | null;
  createdAt: number;
  reviewedAt: number | null;
  approvedAt: number | null;
  expiresAt: number | null;
}

interface StoredAdvertComment {
  id: string;
  userId: string;
  content: string;
  createdAt: number;
}

interface StoredAdvertEngagement {
  likesUserIds: string[];
  comments: StoredAdvertComment[];
  sharesCount: number;
  repostsUserIds: string[];
  bookmarksUserIds: string[];
  viewedUserIds: string[];
  viewsCount: number;
}

type AdvertEngagementMap = Record<string, StoredAdvertEngagement>;

function emptyEngagement(): StoredAdvertEngagement {
  return {
    likesUserIds: [],
    comments: [],
    sharesCount: 0,
    repostsUserIds: [],
    bookmarksUserIds: [],
    viewedUserIds: [],
    viewsCount: 0,
  };
}

function normalizeEngagement(raw: Partial<StoredAdvertEngagement> | undefined): StoredAdvertEngagement {
  return {
    likesUserIds: Array.isArray(raw?.likesUserIds) ? raw.likesUserIds.filter(Boolean) : [],
    comments: Array.isArray(raw?.comments) ? raw.comments : [],
    sharesCount: typeof raw?.sharesCount === 'number' && raw.sharesCount >= 0 ? raw.sharesCount : 0,
    repostsUserIds: Array.isArray(raw?.repostsUserIds) ? raw.repostsUserIds.filter(Boolean) : [],
    bookmarksUserIds: Array.isArray(raw?.bookmarksUserIds) ? raw.bookmarksUserIds.filter(Boolean) : [],
    viewedUserIds: Array.isArray(raw?.viewedUserIds) ? raw.viewedUserIds.filter(Boolean) : [],
    viewsCount: typeof raw?.viewsCount === 'number' && raw.viewsCount >= 0 ? raw.viewsCount : 0,
  };
}

async function getEngagementMap(): Promise<AdvertEngagementMap> {
  const stored = await getMetaStoreJson<AdvertEngagementMap>(ADVERT_ENGAGEMENT_KEY, {});
  return stored && typeof stored === 'object' ? stored : {};
}

async function saveEngagementMap(map: AdvertEngagementMap): Promise<void> {
  await setMetaStoreJson(ADVERT_ENGAGEMENT_KEY, 'Advert Engagement Data', map);
}

function fallbackUserSummary(userId: string): UserSummary {
  return {
    id: userId,
    fullName: 'Kenpoly Student',
    nickname: 'student',
    department: '',
    level: '',
    profilePhoto: null,
    isOwner: false,
  };
}

function normalizeConfig(raw: Partial<AdvertConfig> | null | undefined): AdvertConfig {
  const p = raw?.prices;
  const p1 = Number(p?.['1']);
  const p3 = Number(p?.['3']);
  const p7 = Number(p?.['7']);
  return {
    prices: {
      '1': Number.isFinite(p1) && p1 >= 0 ? Math.round(p1) : DEFAULT_ADVERT_CONFIG.prices['1'],
      '3': Number.isFinite(p3) && p3 >= 0 ? Math.round(p3) : DEFAULT_ADVERT_CONFIG.prices['3'],
      '7': Number.isFinite(p7) && p7 >= 0 ? Math.round(p7) : DEFAULT_ADVERT_CONFIG.prices['7'],
    },
    bankName: typeof raw?.bankName === 'string' ? raw.bankName.trim() : '',
    accountNumber: typeof raw?.accountNumber === 'string' ? raw.accountNumber.trim() : '',
    accountName: typeof raw?.accountName === 'string' ? raw.accountName.trim() : '',
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

function normalizeContactLinkInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 300) return '';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return '';
  }
  return trimmed;
}

async function getAdvertConfig(): Promise<AdvertConfig> {
  const stored = await getMetaStoreJson<Partial<AdvertConfig> | null>(ADVERT_CONFIG_KEY, null);
  return normalizeConfig(stored);
}

async function getStoredAdvertRequests(): Promise<StoredAdvertRecord[]> {
  const list = await getMetaStoreJson<StoredAdvertRecord[]>(ADVERT_REQUESTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

async function saveStoredAdvertRequests(list: StoredAdvertRecord[]): Promise<void> {
  await setMetaStoreJson(ADVERT_REQUESTS_KEY, 'In-App Advert Requests', list.slice(0, 500));
}

function toAdvertRequest(record: StoredAdvertRecord, user?: UserSummary): AdvertRequest {
  return {
    id: record.id,
    userId: record.userId,
    brandName: record.brandName,
    description: record.description,
    advertType: record.advertType,
    durationDays: record.durationDays,
    priceNgn: record.priceNgn,
    contactLink: record.contactLink,
    bannerUrl: record.bannerUrl,
    bannerMediaType: record.bannerMediaType === 'video' ? 'video' : 'image',
    paymentScreenshotUrl: record.paymentScreenshotUrl,
    status: record.status,
    rejectionReason: record.rejectionReason ?? null,
    createdAt: record.createdAt,
    reviewedAt: record.reviewedAt ?? null,
    approvedAt: record.approvedAt ?? null,
    expiresAt: record.expiresAt ?? null,
    user,
  };
}

function hydrateAdvertComments(
  advertId: string,
  rawComments: StoredAdvertComment[],
  profilesMap: Map<string, { id: string; full_name?: string | null; nickname: string; department: string; level: string; profile_picture_url?: string | null; is_owner?: boolean | null; last_seen_at?: number | null }>,
): AdvertComment[] {
  return rawComments
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((c) => {
      const prof = profilesMap.get(c.userId);
      return {
        id: c.id,
        advertId,
        userId: c.userId,
        content: c.content,
        createdAt: c.createdAt,
        author: prof ? formatUserSummary(prof) : fallbackUserSummary(c.userId),
      };
    });
}

async function notifyAllAdmins(params: {
  actorId: string;
  entityId: string;
  messageText: string;
}): Promise<void> {
  try {
    const { data: owners } = await supabase
      .from('profiles')
      .select('id')
      .eq('is_owner', true)
      .limit(20);
    if (!Array.isArray(owners)) return;
    await Promise.allSettled(
      (owners as Array<{ id: string }>).map((owner) =>
        createNotification({
          userId: String(owner.id),
          actorId: params.actorId,
          type: 'advert_request',
          entityId: params.entityId,
          messageText: params.messageText,
        }),
      ),
    );
  } catch {
    // Non-blocking notification failure
  }
}

export async function handleAdvertRoutes(
  method: string,
  path: string,
  _url: URL,
  init: RequestInit = {},
): Promise<Response | null> {
  // Public/User: get live advert prices & payment account details
  if (path === '/api/adverts/config' && method === 'GET') {
    const config = await getAdvertConfig();
    return jsonResponse({ config });
  }

  // Public/User: get all currently active (approved & unexpired) adverts with LIVE author profiles & engagement
  if (path === '/api/adverts/active' && method === 'GET') {
    const now = Date.now();
    const auth = await getAuthUserFromRequest(init.headers).catch(() => null);
    const viewerId = auth?.user.id ?? null;

    const [list, engagementMap] = await Promise.all([
      getStoredAdvertRequests(),
      getEngagementMap(),
    ]);

    const activeRecords = list
      .filter((r) => r.status === 'approved' && typeof r.expiresAt === 'number' && r.expiresAt > now)
      .sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0));

    // Collect advertiser user IDs AND all comment user IDs for live hydration
    const userIdsToFetch: string[] = [];
    for (const r of activeRecords) {
      userIdsToFetch.push(r.userId);
      const eng = engagementMap[r.id];
      if (eng && Array.isArray(eng.comments)) {
        for (const c of eng.comments) {
          userIdsToFetch.push(c.userId);
        }
      }
    }

    const profilesMap = await fetchProfilesMap(userIdsToFetch);

    const active: ActiveAdvert[] = activeRecords.map((record) => {
      const eng = normalizeEngagement(engagementMap[record.id]);
      const prof = profilesMap.get(record.userId);
      const author = prof ? formatUserSummary(prof) : fallbackUserSummary(record.userId);
      const comments = hydrateAdvertComments(record.id, eng.comments, profilesMap);

      return {
        id: record.id,
        userId: record.userId,
        brandName: record.brandName,
        description: record.description,
        advertType: record.advertType,
        durationDays: record.durationDays,
        contactLink: record.contactLink,
        bannerUrl: record.bannerUrl,
        bannerMediaType: record.bannerMediaType === 'video' ? 'video' : 'image',
        approvedAt: record.approvedAt ?? record.reviewedAt ?? record.createdAt,
        expiresAt: record.expiresAt ?? 0,
        author,
        likesCount: eng.likesUserIds.length,
        likedByMe: viewerId ? eng.likesUserIds.includes(viewerId) : false,
        commentsCount: comments.length,
        comments,
        sharesCount: eng.sharesCount,
        repostsCount: eng.repostsUserIds.length,
        repostedByMe: viewerId ? eng.repostsUserIds.includes(viewerId) : false,
        bookmarksCount: eng.bookmarksUserIds.length,
        bookmarkedByMe: viewerId ? eng.bookmarksUserIds.includes(viewerId) : false,
        viewsCount: Math.max(eng.viewsCount, eng.viewedUserIds.length),
      };
    });

    return jsonResponse({ adverts: active });
  }

  // User: get my submitted adverts
  if (path === '/api/adverts/mine' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const list = await getStoredAdvertRequests();
    const mine = list
      .filter((r) => r.userId === auth.user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => toAdvertRequest(r));
    return jsonResponse({ adverts: mine });
  }

  // User: submit a new advert request (banner + payment screenshot)
  if (path === '/api/adverts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);

    const { json, formData } = await parseRequestBody(init);
    const brandName = String(json.brandName ?? '').trim().slice(0, 100);
    const description = String(json.description ?? '').trim().slice(0, 1000);
    const rawType = String(json.advertType ?? 'banner').trim().toLowerCase();
    const advertType: AdvertType =
      rawType === 'post' ? 'post' : rawType === 'video' ? 'video' : 'banner';
    const rawDays = Number(json.durationDays);
    const durationDays: AdvertDurationDays = rawDays === 7 ? 7 : rawDays === 3 ? 3 : 1;
    const contactLink = normalizeContactLinkInput(String(json.contactLink ?? ''));

    if (!brandName || brandName.length < 2) {
      return errorResponse('Please enter your business or brand name.');
    }
    if (!description || description.length < 5) {
      return errorResponse('Please describe what you want to advertise.');
    }

    const bannerFiles = getFormFiles(formData, 'bannerMedia', 'banner');
    const proofFiles = getFormFiles(formData, 'paymentProof', 'paymentScreenshot');

    if (bannerFiles.length === 0) {
      return errorResponse('Please upload your banner image or flyer.');
    }
    if (proofFiles.length === 0) {
      return errorResponse('Please upload your payment screenshot / proof of payment.');
    }

    const bannerFile = bannerFiles[0];
    const proofFile = proofFiles[0];
    const isBannerVideo = isVideoMime(bannerFile.type);
    const isBannerImage = isImageFile(bannerFile);

    if (!isBannerImage && !(advertType === 'video' && isBannerVideo)) {
      return errorResponse(
        advertType === 'video'
          ? 'Please upload a valid image or video file for your advert.'
          : 'Please upload a valid image file for your banner / flyer.',
      );
    }
    if (!isImageFile(proofFile)) {
      return errorResponse('Please upload a valid image for your payment screenshot.');
    }
    if (bannerFile.size > 25 * 1024 * 1024) {
      return errorResponse('Banner file is too large. Max size is 25MB.');
    }
    if (proofFile.size > 10 * 1024 * 1024) {
      return errorResponse('Payment screenshot is too large. Max size is 10MB.');
    }

    const config = await getAdvertConfig();
    const priceNgn = config.prices[String(durationDays) as '1' | '3' | '7'] ?? 0;

    const [bannerUrl, paymentScreenshotUrl] = await Promise.all([
      uploadFileToSupabaseStorage('posts', bannerFile),
      uploadFileToSupabaseStorage('posts', proofFile),
    ]);

    const now = Date.now();
    const record: StoredAdvertRecord = {
      id: generateUuid(),
      userId: auth.user.id,
      brandName,
      description,
      advertType,
      durationDays,
      priceNgn,
      contactLink,
      bannerUrl,
      bannerMediaType: isBannerVideo ? 'video' : 'image',
      paymentScreenshotUrl,
      status: 'pending',
      rejectionReason: null,
      createdAt: now,
      reviewedAt: null,
      approvedAt: null,
      expiresAt: null,
    };

    const existing = await getStoredAdvertRequests();
    existing.unshift(record);
    await saveStoredAdvertRequests(existing);

    const dayLabel = durationDays === 1 ? '1 Day' : `${durationDays} Days`;
    await notifyAllAdmins({
      actorId: auth.user.id,
      entityId: record.id,
      messageText: `submitted a ${advertType} advert for "${brandName}" (${dayLabel} · ${formatNaira(priceNgn)})`,
    });

    return jsonResponse(
      {
        message: 'Your advert has been submitted. Wait for approval.',
        advert: toAdvertRequest(record, formatUserSummary(auth.profileRow)),
      },
      201,
    );
  }

  // Advert Engagement: Like / Unlike
  const likeMatch = path.match(/^\/api\/adverts\/([^/]+)\/like$/);
  if (likeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const advertId = decodeURIComponent(likeMatch[1]);

    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    const idx = eng.likesUserIds.indexOf(auth.user.id);
    let liked = false;
    if (idx === -1) {
      eng.likesUserIds.push(auth.user.id);
      liked = true;
    } else {
      eng.likesUserIds.splice(idx, 1);
      liked = false;
    }
    map[advertId] = eng;
    await saveEngagementMap(map);
    return jsonResponse({ liked, likesCount: eng.likesUserIds.length });
  }

  // Advert Engagement: Add Comment
  const commentMatch = path.match(/^\/api\/adverts\/([^/]+)\/comments$/);
  if (commentMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const advertId = decodeURIComponent(commentMatch[1]);

    const { json } = await parseRequestBody(init);
    const content = String(json.content ?? '').trim().slice(0, 1000);
    if (!content) {
      return errorResponse('Please write a comment.');
    }

    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    const newComment: StoredAdvertComment = {
      id: generateUuid(),
      userId: auth.user.id,
      content,
      createdAt: Date.now(),
    };
    eng.comments.push(newComment);
    map[advertId] = eng;
    await saveEngagementMap(map);

    const hydrated: AdvertComment = {
      id: newComment.id,
      advertId,
      userId: newComment.userId,
      content: newComment.content,
      createdAt: newComment.createdAt,
      author: formatUserSummary(auth.profileRow),
    };
    return jsonResponse({ comment: hydrated, commentsCount: eng.comments.length }, 201);
  }

  // Advert Engagement: Delete Comment
  const delCommentMatch = path.match(/^\/api\/adverts\/([^/]+)\/comments\/([^/]+)$/);
  if (delCommentMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const advertId = decodeURIComponent(delCommentMatch[1]);
    const commentId = decodeURIComponent(delCommentMatch[2]);

    const [list, map] = await Promise.all([getStoredAdvertRequests(), getEngagementMap()]);
    const advert = list.find((r) => r.id === advertId);
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    const target = eng.comments.find((c) => c.id === commentId);
    if (!target) {
      return errorResponse('Comment not found.', 404);
    }

    const canDelete =
      target.userId === auth.user.id ||
      advert?.userId === auth.user.id ||
      auth.user.isOwner;
    if (!canDelete) {
      return errorResponse('You cannot delete this comment.', 403);
    }

    eng.comments = eng.comments.filter((c) => c.id !== commentId);
    map[advertId] = eng;
    await saveEngagementMap(map);

    const profilesMap = await fetchProfilesMap(eng.comments.map((c) => c.userId));
    return jsonResponse({
      comments: hydrateAdvertComments(advertId, eng.comments, profilesMap),
      commentsCount: eng.comments.length,
    });
  }

  // Advert Engagement: Share count increment
  const shareMatch = path.match(/^\/api\/adverts\/([^/]+)\/share$/);
  if (shareMatch && method === 'POST') {
    const advertId = decodeURIComponent(shareMatch[1]);
    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    eng.sharesCount += 1;
    map[advertId] = eng;
    await saveEngagementMap(map);
    return jsonResponse({ sharesCount: eng.sharesCount });
  }

  // Advert Engagement: Repost toggle
  const repostMatch = path.match(/^\/api\/adverts\/([^/]+)\/repost$/);
  if (repostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const advertId = decodeURIComponent(repostMatch[1]);

    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    const idx = eng.repostsUserIds.indexOf(auth.user.id);
    let reposted = false;
    if (idx === -1) {
      eng.repostsUserIds.push(auth.user.id);
      reposted = true;
    } else {
      eng.repostsUserIds.splice(idx, 1);
      reposted = false;
    }
    map[advertId] = eng;
    await saveEngagementMap(map);
    return jsonResponse({ reposted, repostsCount: eng.repostsUserIds.length });
  }

  // Advert Engagement: Bookmark / Save toggle
  const bookmarkMatch = path.match(/^\/api\/adverts\/([^/]+)\/bookmark$/);
  if (bookmarkMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    const advertId = decodeURIComponent(bookmarkMatch[1]);

    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());
    const idx = eng.bookmarksUserIds.indexOf(auth.user.id);
    let bookmarked = false;
    if (idx === -1) {
      eng.bookmarksUserIds.push(auth.user.id);
      bookmarked = true;
    } else {
      eng.bookmarksUserIds.splice(idx, 1);
      bookmarked = false;
    }
    map[advertId] = eng;
    await saveEngagementMap(map);
    return jsonResponse({ bookmarked, bookmarksCount: eng.bookmarksUserIds.length });
  }

  // Advert Engagement: Record View (deduplicated per signed-in user)
  const viewMatch = path.match(/^\/api\/adverts\/([^/]+)\/view$/);
  if (viewMatch && method === 'POST') {
    const advertId = decodeURIComponent(viewMatch[1]);
    const auth = await getAuthUserFromRequest(init.headers).catch(() => null);
    const map = await getEngagementMap();
    const eng = normalizeEngagement(map[advertId] ?? emptyEngagement());

    if (auth?.user.id) {
      if (!eng.viewedUserIds.includes(auth.user.id)) {
        eng.viewedUserIds.push(auth.user.id);
        eng.viewsCount = Math.max(eng.viewsCount + 1, eng.viewedUserIds.length);
        map[advertId] = eng;
        await saveEngagementMap(map);
      }
    } else {
      eng.viewsCount += 1;
      map[advertId] = eng;
      await saveEngagementMap(map);
    }

    return jsonResponse({ viewsCount: Math.max(eng.viewsCount, eng.viewedUserIds.length) });
  }

  // Admin: update advert prices & payment account details
  if (path === '/api/admin/adverts/config' && (method === 'PUT' || method === 'POST')) {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can update advert settings.', 403);
    }

    const { json } = await parseRequestBody(init);
    const rawPrices = (json.prices as Record<string, unknown> | undefined) ?? json;
    const p1 = Number(rawPrices['1'] ?? json.price1Day);
    const p3 = Number(rawPrices['3'] ?? json.price3Days);
    const p7 = Number(rawPrices['7'] ?? json.price7Days);

    if (
      !Number.isFinite(p1) ||
      p1 < 0 ||
      !Number.isFinite(p3) ||
      p3 < 0 ||
      !Number.isFinite(p7) ||
      p7 < 0
    ) {
      return errorResponse('Please enter valid prices for all plans.');
    }

    const bankName = String(json.bankName ?? '').trim().slice(0, 100);
    const accountNumber = String(json.accountNumber ?? '').trim().slice(0, 40);
    const accountName = String(json.accountName ?? '').trim().slice(0, 120);

    const nextConfig: AdvertConfig = {
      prices: {
        '1': Math.round(p1),
        '3': Math.round(p3),
        '7': Math.round(p7),
      },
      bankName,
      accountNumber,
      accountName,
      updatedAt: Date.now(),
    };

    await setMetaStoreJson(ADVERT_CONFIG_KEY, 'Advert Prices & Payment Settings', nextConfig);
    return jsonResponse({ config: nextConfig, message: 'Advert settings saved.' });
  }

  // Admin: list all advert requests
  if (path === '/api/admin/adverts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can view advert requests.', 403);
    }

    const list = await getStoredAdvertRequests();
    const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
    const profilesMap = await fetchProfilesMap(sorted.map((r) => r.userId));
    const adverts = sorted.map((r) => {
      const prof = profilesMap.get(r.userId);
      const userSummary: UserSummary = prof
        ? formatUserSummary(prof)
        : fallbackUserSummary(r.userId);
      return toAdvertRequest(r, userSummary);
    });
    const pendingCount = adverts.filter((a) => a.status === 'pending').length;
    const config = await getAdvertConfig();
    return jsonResponse({ adverts, pendingCount, config });
  }

  // Admin: approve or reject an advert request
  const reviewMatch = path.match(/^\/api\/admin\/adverts\/([^/]+)\/review$/);
  if (reviewMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can review advert requests.', 403);
    }

    const advertId = decodeURIComponent(reviewMatch[1]);
    const { json } = await parseRequestBody(init);
    const action = String(json.action ?? '').trim().toLowerCase();
    const reason = typeof json.reason === 'string' ? json.reason.trim().slice(0, 400) : '';

    if (action !== 'approve' && action !== 'reject') {
      return errorResponse('Invalid review action.');
    }

    const list = await getStoredAdvertRequests();
    const idx = list.findIndex((r) => r.id === advertId);
    if (idx === -1) {
      return errorResponse('Advert request not found.', 404);
    }

    const existing = list[idx];
    const now = Date.now();

    if (action === 'approve') {
      const durationMs = existing.durationDays * 24 * 60 * 60 * 1000;
      const updated: StoredAdvertRecord = {
        ...existing,
        status: 'approved',
        reviewedAt: now,
        approvedAt: now,
        expiresAt: now + durationMs,
        rejectionReason: null,
      };
      list[idx] = updated;
      await saveStoredAdvertRequests(list);

      await createNotification({
        userId: existing.userId,
        actorId: auth.user.id,
        type: 'advert_update',
        entityId: updated.id,
        messageText: 'Your advert was approved and is now live',
      });

      const profilesMap = await fetchProfilesMap([updated.userId]);
      const prof = profilesMap.get(updated.userId);
      return jsonResponse({
        advert: toAdvertRequest(updated, prof ? formatUserSummary(prof) : undefined),
        message: 'Advert approved and is now live on the Home feed.',
      });
    }

    const updated: StoredAdvertRecord = {
      ...existing,
      status: 'rejected',
      reviewedAt: now,
      approvedAt: null,
      expiresAt: null,
      rejectionReason: reason || null,
    };
    list[idx] = updated;
    await saveStoredAdvertRequests(list);

    await createNotification({
      userId: existing.userId,
      actorId: auth.user.id,
      type: 'advert_update',
      entityId: updated.id,
      messageText: reason ? `Your advert was rejected: ${reason}` : 'Your advert was rejected',
    });

    const profilesMap = await fetchProfilesMap([updated.userId]);
    const prof = profilesMap.get(updated.userId);
    return jsonResponse({
      advert: toAdvertRequest(updated, prof ? formatUserSummary(prof) : undefined),
      message: 'Advert rejected and user notified.',
    });
  }

  // Admin: delete an advert request
  const deleteMatch = path.match(/^\/api\/admin\/adverts\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init.headers);
    if (!auth) return errorResponse('Please sign in first.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can delete adverts.', 403);
    }

    const advertId = decodeURIComponent(deleteMatch[1]);
    const list = await getStoredAdvertRequests();
    const next = list.filter((r) => r.id !== advertId);
    if (next.length === list.length) {
      return errorResponse('Advert not found.', 404);
    }
    await saveStoredAdvertRequests(next);
    return jsonResponse({ ok: true });
  }

  return null;
}
