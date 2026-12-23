import type {
  Post,
  PostComment,
  PostCommentReplyPreview,
  StatusViewer,
  UserStatusGroup,
  UserSummary,
} from '../../types';
import {
  generateUuid,
  isAudioMime,
  isImageFile,
  isImageMime,
  isVideoMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  COMMENT_EXTRAS_KEY,
  MSG_META_KEY,
  POST_FLAGS_KEY,
  applyArtistBadgeToUserSummary,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getArtistBadgesMap,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  getMetaStoreJson,
  isBlockedEitherWay,
  jsonResponse,
  notifyMentionedUsers,
  parseMediaUrls,
  parseRequestBody,
  setMetaStoreJson,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';

const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

interface PostFlagsStore {
  editedAtByPostId: Record<string, number>;
  pinnedPosts: Record<string, number>;
  sponsoredPostIds: Record<string, boolean>;
  reportsByPostId: Record<string, Array<{ userId: string; createdAt: number }>>;
}

interface CommentExtraMeta {
  mediaType?: 'text' | 'photo' | 'video' | 'voice';
  durationSeconds?: number | null;
  replyTo?: PostCommentReplyPreview | null;
  likedByUserIds?: string[];
  editedAt?: number | null;
}

const POST_SOCIAL_META_KEY = '__meta_post_fyp_social_v1';

interface PostRepostEntryMeta {
  userId: string;
  repostedAt: number;
}

interface PostSocialMetaStore {
  sharesByPostId: Record<string, number>;
  bookmarksByPostId: Record<string, string[]>;
  bookmarkTimestampsByUser?: Record<string, Record<string, number>>;
  repostsByPostId?: Record<string, PostRepostEntryMeta[]>;
}

async function getPostFlagsStore(): Promise<PostFlagsStore> {
  const raw = await getMetaStoreJson<Partial<PostFlagsStore>>(POST_FLAGS_KEY, {});
  return {
    editedAtByPostId: raw.editedAtByPostId && typeof raw.editedAtByPostId === 'object' ? raw.editedAtByPostId : {},
    pinnedPosts: raw.pinnedPosts && typeof raw.pinnedPosts === 'object' ? raw.pinnedPosts : {},
    sponsoredPostIds: raw.sponsoredPostIds && typeof raw.sponsoredPostIds === 'object' ? raw.sponsoredPostIds : {},
    reportsByPostId: raw.reportsByPostId && typeof raw.reportsByPostId === 'object' ? raw.reportsByPostId : {},
  };
}

async function getPostSocialMetaStore(): Promise<PostSocialMetaStore> {
  const raw = await getMetaStoreJson<Partial<PostSocialMetaStore>>(POST_SOCIAL_META_KEY, {});
  return {
    sharesByPostId:
      raw.sharesByPostId && typeof raw.sharesByPostId === 'object' ? raw.sharesByPostId : {},
    bookmarksByPostId:
      raw.bookmarksByPostId && typeof raw.bookmarksByPostId === 'object'
        ? raw.bookmarksByPostId
        : {},
    bookmarkTimestampsByUser:
      raw.bookmarkTimestampsByUser && typeof raw.bookmarkTimestampsByUser === 'object'
        ? raw.bookmarkTimestampsByUser
        : {},
    repostsByPostId:
      raw.repostsByPostId && typeof raw.repostsByPostId === 'object'
        ? raw.repostsByPostId
        : {},
  };
}

export async function hydratePostsList(
  rawPosts: Array<Record<string, unknown>>,
  currentUserId: string,
  blockedSet: Set<string>,
): Promise<Post[]> {
  const visible = rawPosts.filter((p) => !blockedSet.has(String(p.user_id)));
  if (visible.length === 0) return [];

  const postIds = visible.map((p) => String(p.id));
  const authorIds = visible.map((p) => String(p.user_id));

  const uniqueAuthorIds = Array.from(new Set(authorIds));
  const [
    { data: likesRows },
    { data: commentRows },
    { data: followRows },
    { data: followedByRows },
    flagsStore,
    socialMeta,
    commentExtras,
    badgeMap,
  ] = await Promise.all([
    supabase.from('post_likes').select('post_id, user_id').in('post_id', postIds),
    supabase
      .from('post_comments')
      .select('id, post_id, user_id, content, media_urls, created_at')
      .in('post_id', postIds)
      .order('created_at', { ascending: true }),
    uniqueAuthorIds.length > 0
      ? supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', currentUserId)
          .in('following_id', uniqueAuthorIds)
      : Promise.resolve({ data: [] as Array<{ following_id: string }> }),
    uniqueAuthorIds.length > 0
      ? supabase
          .from('follows')
          .select('follower_id')
          .eq('following_id', currentUserId)
          .in('follower_id', uniqueAuthorIds)
      : Promise.resolve({ data: [] as Array<{ follower_id: string }> }),
    getPostFlagsStore(),
    getPostSocialMetaStore(),
    getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {}),
    getArtistBadgesMap(),
  ]);

  const followingAuthorSet = new Set<string>();
  if (Array.isArray(followRows)) {
    for (const f of followRows as Array<{ following_id: string }>) {
      if (f.following_id) followingAuthorSet.add(String(f.following_id));
    }
  }
  const followedByAuthorSet = new Set<string>();
  if (Array.isArray(followedByRows)) {
    for (const f of followedByRows as Array<{ follower_id: string }>) {
      if (f.follower_id) followedByAuthorSet.add(String(f.follower_id));
    }
  }

  const commentList = Array.isArray(commentRows)
    ? (commentRows as Array<Record<string, unknown>>)
    : [];
  const commentAuthorIds = commentList.map((c) => String(c.user_id));
  const profilesMap = await fetchProfilesMap([...authorIds, ...commentAuthorIds]);

  const likesCountMap = new Map<string, number>();
  const likedByMeSet = new Set<string>();
  if (Array.isArray(likesRows)) {
    for (const l of likesRows as Array<{ post_id: string; user_id: string }>) {
      likesCountMap.set(l.post_id, (likesCountMap.get(l.post_id) || 0) + 1);
      if (l.user_id === currentUserId) likedByMeSet.add(l.post_id);
    }
  }

  const commentsByPost = new Map<string, PostComment[]>();
  for (const c of commentList) {
    const cUserId = String(c.user_id);
    if (blockedSet.has(cUserId)) continue;
    const cAuthor = profilesMap.get(cUserId);
    if (!cAuthor) continue;
    const summary = applyArtistBadgeToUserSummary(formatUserSummary(cAuthor), badgeMap);
    const pId = String(c.post_id);
    const cId = String(c.id);
    const mediaUrls = parseMediaUrls(null, c.media_urls);
    const extra = commentExtras[cId] || {};
    const likedUsers = Array.isArray(extra.likedByUserIds) ? extra.likedByUserIds : [];
    const inferredMediaType =
      extra.mediaType ||
      (mediaUrls.length > 0 ? 'photo' : 'text');
    const arr = commentsByPost.get(pId) || [];
    arr.push({
      id: cId,
      postId: pId,
      userId: cUserId,
      content: String(c.content || ''),
      mediaType: inferredMediaType,
      mediaUrls,
      durationSeconds: extra.durationSeconds ?? null,
      replyTo: extra.replyTo ?? null,
      likesCount: likedUsers.length,
      likedByMe: likedUsers.includes(currentUserId),
      editedAt: extra.editedAt ?? null,
      createdAt: Number(c.created_at),
      author: {
        id: summary.id,
        fullName: summary.fullName,
        nickname: summary.nickname,
        department: summary.department,
        level: summary.level,
        profilePhoto: summary.profilePhoto,
        artistSkill: summary.artistSkill,
        artistVerified: summary.artistVerified,
      },
    });
    commentsByPost.set(pId, arr);
  }

  const out: Post[] = [];
  for (const p of visible) {
    const uId = String(p.user_id);
    const authorRow = profilesMap.get(uId);
    if (!authorRow) continue;
    const authorSummary = applyArtistBadgeToUserSummary(formatUserSummary(authorRow), badgeMap);
    const postId = String(p.id);
    const mediaSingle =
      (typeof p.image_url === 'string' && p.image_url) ||
      (typeof p.video_url === 'string' && p.video_url) ||
      null;
    const mediaUrls = parseMediaUrls(mediaSingle, p.media_urls);
    const caption =
      typeof p.caption === 'string' && p.caption
        ? p.caption
        : typeof p.text === 'string'
          ? p.text
          : '';
    const postComments = commentsByPost.get(postId) || [];
    const pinnedAt = flagsStore.pinnedPosts[postId] ?? null;

    const bookmarkers = Array.isArray(socialMeta.bookmarksByPostId[postId])
      ? socialMeta.bookmarksByPostId[postId]
      : [];
    const repostList = Array.isArray(socialMeta.repostsByPostId?.[postId])
      ? socialMeta.repostsByPostId[postId].filter(
          (r): r is PostRepostEntryMeta =>
            Boolean(r && typeof r.userId === 'string' && typeof r.repostedAt === 'number'),
        )
      : [];
    const sharesCount =
      typeof socialMeta.sharesByPostId[postId] === 'number'
        ? Math.max(0, Math.floor(socialMeta.sharesByPostId[postId]))
        : 0;

    out.push({
      id: postId,
      userId: uId,
      type: p.type === 'photo' || p.type === 'video' ? p.type : 'text',
      caption,
      mediaUrl: mediaUrls[0] ?? mediaSingle ?? null,
      mediaUrls,
      editedAt: flagsStore.editedAtByPostId[postId] ?? null,
      isPinned: Boolean(pinnedAt),
      pinnedAt,
      isSponsored: Boolean(flagsStore.sponsoredPostIds[postId]),
      createdAt: Number(p.created_at),
      likesCount: likesCountMap.get(postId) || 0,
      likedByMe: likedByMeSet.has(postId),
      commentsCount: postComments.length,
      sharesCount,
      repostsCount: repostList.length,
      repostedByMe: repostList.some((r) => r.userId === currentUserId),
      bookmarksCount: bookmarkers.length,
      bookmarkedByMe: bookmarkers.includes(currentUserId),
      isFollowingAuthor: followingAuthorSet.has(uId),
      isFollowedByAuthor: followedByAuthorSet.has(uId),
      comments: postComments,
      author: authorSummary,
    });
  }

  return out;
}

export async function fetchActiveStatusGroupForUser(
  targetUserId: string,
  currentUserId: string,
  targetProfile?: RawProfileRow | null,
): Promise<UserStatusGroup | null> {
  const now = Date.now();
  const { data: statusRows } = await supabase
    .from('statuses')
    .select('*')
    .eq('user_id', targetUserId)
    .gt('expires_at', now)
    .order('created_at', { ascending: true })
    .limit(100);

  const rows = Array.isArray(statusRows)
    ? (statusRows as Array<Record<string, unknown>>).filter(
        (r) => Number(r.expires_at) > now,
      )
    : [];

  if (rows.length === 0) return null;

  const statusIds = rows.map((r) => String(r.id));
  const [resolvedProfile, { data: viewsRows }, statusSocialMeta] = await Promise.all([
    targetProfile
      ? Promise.resolve(targetProfile)
      : fetchProfilesMap([targetUserId]).then((m) => m.get(targetUserId) ?? null),
    supabase.from('status_views').select('status_id, viewer_id').in('status_id', statusIds),
    getMetaStoreJson<{
      likes?: Record<string, string[]>;
      reshared?: Record<
        string,
        {
          fromName: string;
          fromUserId?: string;
          originalStatusId?: string;
          originalPostId?: string;
        }
      >;
      textStatusIds?: Record<string, boolean>;
    }>('__meta_status_social_v1', {}),
  ]);

  if (!resolvedProfile) return null;

  const viewsCountMap = new Map<string, number>();
  const viewedByMeSet = new Set<string>();
  if (Array.isArray(viewsRows)) {
    for (const v of viewsRows as Array<{ status_id: string; viewer_id: string }>) {
      if (v.viewer_id !== targetUserId) {
        viewsCountMap.set(v.status_id, (viewsCountMap.get(v.status_id) || 0) + 1);
      }
      if (v.viewer_id === currentUserId) viewedByMeSet.add(v.status_id);
    }
  }

  const likesMap =
    statusSocialMeta.likes && typeof statusSocialMeta.likes === 'object'
      ? statusSocialMeta.likes
      : {};
  const resharedMap =
    statusSocialMeta.reshared && typeof statusSocialMeta.reshared === 'object'
      ? statusSocialMeta.reshared
      : {};
  const textStatusIdsMap =
    statusSocialMeta.textStatusIds && typeof statusSocialMeta.textStatusIds === 'object'
      ? statusSocialMeta.textStatusIds
      : {};

  const items = rows.map((r) => {
    const stId = String(r.id);
    const viewedByMe = viewedByMeSet.has(stId);
    const rawLikers = Array.isArray(likesMap[stId]) ? likesMap[stId] : [];
    const likerSet = new Set(
      rawLikers.map((id) => String(id)).filter((id) => id && id !== targetUserId),
    );
    const resharedInfo = resharedMap[stId] || null;
    return {
      id: stId,
      userId: targetUserId,
      mediaType: (r.media_type === 'video' ? 'video' : 'photo') as 'photo' | 'video',
      mediaUrl: String(r.media_url),
      caption: String(r.caption || ''),
      isTextStatus: Boolean(textStatusIdsMap[stId]),
      createdAt: Number(r.created_at),
      expiresAt: Number(r.expires_at),
      viewedByMe,
      viewsCount: viewsCountMap.get(stId) || 0,
      isReshared: Boolean(resharedInfo),
      resharedFromName: resharedInfo?.fromName ?? null,
      resharedFromUserId: resharedInfo?.fromUserId ?? null,
      originalStatusId: resharedInfo?.originalStatusId ?? null,
      originalPostId: resharedInfo?.originalPostId ?? null,
      likedByMe: likerSet.has(currentUserId),
      likesCount: likerSet.size,
    };
  });

  const latestCreatedAt = items.reduce((max, it) => (it.createdAt > max ? it.createdAt : max), 0);
  return {
    user: formatUserSummary(resolvedProfile),
    items,
    hasUnviewed: items.some((it) => !it.viewedByMe),
    latestCreatedAt,
  };
}

export async function handleFeedRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  // POSTS
  if (path === '/api/posts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 20) : 10;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;
    const tabParam = (url.searchParams.get('tab') || '').toLowerCase();
    const isFollowingTab = tabParam === 'following';
    const isMutualsTab = tabParam === 'mutuals';

    let followingIds: string[] | null = null;
    if (isFollowingTab) {
      const { data: myFollowRows } = await supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', auth.user.id);
      followingIds = Array.isArray(myFollowRows)
        ? (myFollowRows as Array<{ following_id: string }>)
            .map((r) => String(r.following_id))
            .filter(Boolean)
        : [];
    } else if (isMutualsTab) {
      const [{ data: iFollowRows }, { data: followsMeRows }] = await Promise.all([
        supabase.from('follows').select('following_id').eq('follower_id', auth.user.id),
        supabase.from('follows').select('follower_id').eq('following_id', auth.user.id),
      ]);
      const iFollowSet = new Set(
        Array.isArray(iFollowRows)
          ? (iFollowRows as Array<{ following_id: string }>)
              .map((r) => String(r.following_id))
              .filter(Boolean)
          : [],
      );
      const followsMeSet = new Set(
        Array.isArray(followsMeRows)
          ? (followsMeRows as Array<{ follower_id: string }>)
              .map((r) => String(r.follower_id))
              .filter(Boolean)
          : [],
      );
      followingIds = Array.from(iFollowSet).filter(
        (id) => followsMeSet.has(id) && !blockedSet.has(id),
      );
      if (followingIds.length === 0) {
        return jsonResponse({ posts: [], hasMore: false, nextCursor: null });
      }
    }

    const socialMeta = await getPostSocialMetaStore();
    const repostEntriesForFirstPage: Array<{ postId: string; userId: string; repostedAt: number }> = [];
    if (before === null && !isMutualsTab && socialMeta.repostsByPostId) {
      const followingSet = followingIds ? new Set(followingIds) : null;
      const latestRepostByPostId = new Map<string, { postId: string; userId: string; repostedAt: number }>();
      for (const [pId, list] of Object.entries(socialMeta.repostsByPostId)) {
        if (!Array.isArray(list)) continue;
        for (const rec of list) {
          if (!rec || typeof rec.userId !== 'string' || typeof rec.repostedAt !== 'number') continue;
          if (blockedSet.has(rec.userId)) continue;
          if (followingSet && !followingSet.has(rec.userId) && rec.userId !== auth.user.id) continue;
          // Prefer current user's own repost if they reposted it, otherwise most recent repost
          const prev = latestRepostByPostId.get(pId);
          if (
            !prev ||
            (rec.userId === auth.user.id && prev.userId !== auth.user.id) ||
            (prev.userId !== auth.user.id && rec.repostedAt > prev.repostedAt) ||
            (rec.userId === auth.user.id && prev.userId === auth.user.id && rec.repostedAt > prev.repostedAt)
          ) {
            latestRepostByPostId.set(pId, {
              postId: pId,
              userId: rec.userId,
              repostedAt: rec.repostedAt,
            });
          }
        }
      }
      repostEntriesForFirstPage.push(
        ...Array.from(latestRepostByPostId.values())
          .sort((a, b) => b.repostedAt - a.repostedAt)
          .slice(0, 20),
      );
    }

    if (isFollowingTab && (!followingIds || followingIds.length === 0) && repostEntriesForFirstPage.length === 0) {
      return jsonResponse({ posts: [], hasMore: false, nextCursor: null });
    }

    let pageRows: Array<Record<string, unknown>> = [];
    let hasMore = false;
    let nextCursor: number | null = null;
    const flagsStore = await getPostFlagsStore();

    if (!isFollowingTab && !isMutualsTab || (followingIds && followingIds.length > 0)) {
      let query = supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(limit + 1);

      if (followingIds !== null) {
        query = query.in('user_id', followingIds);
      }

      if (before !== null) {
        query = query.lt('created_at', before);
      }

      const { data, error } = await query;
      if (error) return errorResponse(error.message || 'Could not load feed.', 500);

      const rawRows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
      hasMore = rawRows.length > limit;
      pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
      const lastRow = pageRows[pageRows.length - 1];
      nextCursor = lastRow ? Number(lastRow.created_at) || null : null;
    }

    const pinnedIds = isFollowingTab || isMutualsTab ? [] : Object.keys(flagsStore.pinnedPosts);
    let combinedRows = [...pageRows];
    const presentIds = new Set(combinedRows.map((r) => String(r.id)));

    if (before === null && pinnedIds.length > 0) {
      const missingPinnedIds = pinnedIds.filter((id) => !presentIds.has(id));
      if (missingPinnedIds.length > 0) {
        const { data: pinnedRows } = await supabase
          .from('posts')
          .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
          .in('id', missingPinnedIds);
        if (Array.isArray(pinnedRows)) {
          for (const row of pinnedRows as Array<Record<string, unknown>>) {
            presentIds.add(String(row.id));
          }
          combinedRows = [...(pinnedRows as Array<Record<string, unknown>>), ...combinedRows];
        }
      }
    } else if (before !== null && pinnedIds.length > 0) {
      const pinnedSet = new Set(pinnedIds);
      combinedRows = combinedRows.filter((r) => !pinnedSet.has(String(r.id)));
    }

    // Fetch original posts for repost entries not already in combinedRows
    if (before === null && repostEntriesForFirstPage.length > 0) {
      const missingRepostPostIds = repostEntriesForFirstPage
        .map((r) => r.postId)
        .filter((id) => !presentIds.has(id));
      if (missingRepostPostIds.length > 0) {
        const { data: repostedPostRows } = await supabase
          .from('posts')
          .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
          .in('id', missingRepostPostIds);
        if (Array.isArray(repostedPostRows)) {
          for (const row of repostedPostRows as Array<Record<string, unknown>>) {
            presentIds.add(String(row.id));
            combinedRows.push(row);
          }
        }
      }
    }

    const hydrated = await hydratePostsList(combinedRows, auth.user.id, blockedSet);
    const repostByPostId = new Map<string, { postId: string; userId: string; repostedAt: number }>();
    for (const r of repostEntriesForFirstPage) {
      repostByPostId.set(r.postId, r);
    }

    let reposterProfiles = new Map<string, RawProfileRow>();
    if (before === null && repostEntriesForFirstPage.length > 0) {
      const reposterIds = Array.from(new Set(repostEntriesForFirstPage.map((r) => r.userId)));
      reposterProfiles = await fetchProfilesMap(reposterIds);
    }

    const posts: Post[] = hydrated.map((p) => {
      const rep = repostByPostId.get(p.id);
      if (rep && !p.isPinned) {
        const reposterRow = reposterProfiles.get(rep.userId);
        if (reposterRow) {
          const repSummary = formatUserSummary(reposterRow);
          return {
            ...p,
            feedEntryId: `repost-${rep.userId}-${p.id}`,
            repostedBy: {
              id: repSummary.id,
              fullName: repSummary.fullName,
              nickname: repSummary.nickname,
              profilePhoto: repSummary.profilePhoto,
              repostedAt: rep.repostedAt,
            },
          };
        }
      }
      return p;
    });

    if (before === null) {
      posts.sort((a, b) => {
        if (!isFollowingTab) {
          const aPin = a.isPinned ? 1 : 0;
          const bPin = b.isPinned ? 1 : 0;
          if (aPin !== bPin) return bPin - aPin;
          if (aPin === 1 && bPin === 1) {
            return (b.pinnedAt || 0) - (a.pinnedAt || 0);
          }
        }
        const aTime = a.repostedBy ? a.repostedBy.repostedAt : a.createdAt;
        const bTime = b.repostedBy ? b.repostedBy.repostedAt : b.createdAt;
        return bTime - aTime;
      });
    }

    return jsonResponse({ posts, hasMore, nextCursor });
  }

  if (path === '/api/posts' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const type = json.type;
    const caption =
      typeof json.caption === 'string'
        ? json.caption.trim()
        : typeof json.text === 'string'
          ? json.text.trim()
          : '';
    const uploadedFiles = getFormFiles(formData, 'media');

    if (type !== 'text' && type !== 'photo' && type !== 'video') {
      return errorResponse('Post type must be text, photo, or video.', 400);
    }
    if (caption.length > 2000) {
      return errorResponse('Caption cannot exceed 2000 characters.', 400);
    }
    if (type === 'text' && !caption) {
      return errorResponse('Please write something for your post.', 400);
    }

    const mediaCheck = validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) {
      return errorResponse(mediaCheck.error, 400);
    }
    if (type === 'video') {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
    }

    // Prevent double-tap duplicates
    if (type !== 'video' && uploadedFiles.length === 0) {
      const { data: recentDup } = await supabase
        .from('posts')
        .select('id')
        .eq('user_id', user.id)
        .eq('type', type)
        .eq('caption', caption)
        .gt('created_at', Date.now() - 4000)
        .order('created_at', { ascending: false })
        .limit(1);
      if (Array.isArray(recentDup) && recentDup[0]?.id) {
        return jsonResponse({
          duplicatePrevented: true,
          post: {
            id: recentDup[0].id,
            userId: user.id,
            type,
            caption,
            mediaUrl: null,
            mediaUrls: [],
            editedAt: null,
            isPinned: false,
            pinnedAt: null,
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
              artistSkill: user.artistSkill,
              artistVerified: user.artistVerified,
            },
          },
        });
      }
    }

    let finalMediaUrls: string[] = [];
    if (mediaCheck.selectedFiles.length > 0) {
      try {
        finalMediaUrls = await uploadFilesToSupabaseStorage('posts', mediaCheck.selectedFiles);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Upload failed.', 400);
      }
    }
    const finalPrimaryUrl = finalMediaUrls[0] ?? null;

    const postId = generateUuid();
    const createdAt = Date.now();
    const { error: insertErr } = await supabase.from('posts').insert({
      id: postId,
      user_id: user.id,
      type,
      text: caption,
      caption,
      image_url: type === 'photo' ? finalPrimaryUrl : null,
      video_url: type === 'video' ? finalPrimaryUrl : null,
      media_urls: finalMediaUrls,
      created_at: createdAt,
    });

    if (insertErr) {
      if (finalMediaUrls.length > 0) void removeSupabaseStorageUrls(finalMediaUrls);
      return errorResponse(insertErr.message || 'Could not create post.', 500);
    }

    if (caption) {
      void notifyMentionedUsers({
        text: caption,
        actorId: user.id,
        postId,
        messageText: 'mentioned you in a post',
      });
    }

    const badgeMap = await getArtistBadgesMap();
    const authorWithBadge = applyArtistBadgeToUserSummary(
      {
        id: user.id,
        fullName: user.fullName,
        nickname: user.nickname,
        department: user.department,
        level: user.level,
        profilePhoto: user.profilePhoto,
        isOwner: user.isOwner,
      },
      badgeMap,
    );

    return jsonResponse(
      {
        post: {
          id: postId,
          userId: user.id,
          type,
          caption,
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
          editedAt: null,
          isPinned: false,
          pinnedAt: null,
          createdAt,
          likesCount: 0,
          likedByMe: false,
          commentsCount: 0,
          comments: [],
          author: authorWithBadge,
        },
      },
      201,
    );
  }

  // Private Saved / Bookmarked posts for the authenticated user only
  if (path === '/api/posts/saved' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const blockedSet = await getBlockedUserIdsFor(userId);
    const socialMeta = await getPostSocialMetaStore();

    const savedIds: string[] = [];
    for (const [postId, users] of Object.entries(socialMeta.bookmarksByPostId)) {
      if (Array.isArray(users) && users.includes(userId)) {
        savedIds.push(postId);
      }
    }
    if (savedIds.length === 0) {
      return jsonResponse({ posts: [] });
    }

    const { data, error } = await supabase
      .from('posts')
      .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
      .in('id', savedIds);
    if (error) return errorResponse(error.message || 'Could not load saved posts.', 500);

    const rawRows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const hydrated = await hydratePostsList(rawRows, userId, blockedSet);
    const userTsMap = socialMeta.bookmarkTimestampsByUser?.[userId] ?? {};
    hydrated.sort((a, b) => {
      const aSavedAt = typeof userTsMap[a.id] === 'number' ? userTsMap[a.id] : a.createdAt;
      const bSavedAt = typeof userTsMap[b.id] === 'number' ? userTsMap[b.id] : b.createdAt;
      return bSavedAt - aSavedAt;
    });
    return jsonResponse({ posts: hydrated });
  }

  // Public Reposts tab for any profile (visible to everyone)
  const userRepostsMatch = path.match(/^\/api\/users\/([^/]+)\/reposts$/);
  if (userRepostsMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetUserId = decodeURIComponent(userRepostsMatch[1]);
    if (targetUserId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetUserId))) {
      return jsonResponse({ posts: [] });
    }
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const socialMeta = await getPostSocialMetaStore();

    const repostEntries: Array<{ postId: string; repostedAt: number }> = [];
    for (const [postId, list] of Object.entries(socialMeta.repostsByPostId ?? {})) {
      if (!Array.isArray(list)) continue;
      const hit = list.find((r) => r && r.userId === targetUserId);
      if (hit && typeof hit.repostedAt === 'number') {
        repostEntries.push({ postId, repostedAt: hit.repostedAt });
      }
    }
    if (repostEntries.length === 0) {
      return jsonResponse({ posts: [] });
    }

    const postIds = repostEntries.map((r) => r.postId);
    const [{ data, error }, profilesMap] = await Promise.all([
      supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .in('id', postIds),
      fetchProfilesMap([targetUserId]),
    ]);
    if (error) return errorResponse(error.message || 'Could not load reposts.', 500);

    const targetProfileRow = profilesMap.get(targetUserId);
    const reposterSummary = targetProfileRow ? formatUserSummary(targetProfileRow) : null;
    const rawRows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const hydrated = await hydratePostsList(rawRows, auth.user.id, blockedSet);
    const repostedAtMap = new Map(repostEntries.map((r) => [r.postId, r.repostedAt]));

    const result: Post[] = hydrated
      .map((p) => {
        const repostedAt = repostedAtMap.get(p.id) ?? p.createdAt;
        return {
          ...p,
          feedEntryId: `repost-${targetUserId}-${p.id}`,
          repostedBy: reposterSummary
            ? {
                id: reposterSummary.id,
                fullName: reposterSummary.fullName,
                nickname: reposterSummary.nickname,
                profilePhoto: reposterSummary.profilePhoto,
                repostedAt,
              }
            : null,
        };
      })
      .sort((a, b) => (b.repostedBy?.repostedAt ?? b.createdAt) - (a.repostedBy?.repostedAt ?? a.createdAt));

    return jsonResponse({ posts: result });
  }

  const singlePostMatch = path.match(/^\/api\/posts\/([^/]+)$/);
  if (singlePostMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singlePostMatch[1]);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const { data } = await supabase.from('posts').select('*').eq('id', postId).maybeSingle();
    if (!data) return errorResponse('Post not found.', 404);
    const hydrated = await hydratePostsList([data as Record<string, unknown>], auth.user.id, blockedSet);
    if (hydrated.length === 0) return errorResponse('Post not found.', 404);
    return jsonResponse({ post: hydrated[0] });
  }

  if (singlePostMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singlePostMatch[1]);
    const { json, formData, isMultipart } = await parseRequestBody(init);
    const caption = typeof json.caption === 'string' ? json.caption.trim() : '';

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id, type, caption, text, image_url, video_url, media_urls')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post author can edit this post.', 403);
    }

    if (caption.length > 2000) {
      return errorResponse('Post caption cannot exceed 2000 characters.', 400);
    }

    const oldUrls = parseMediaUrls(
      (typeof post.image_url === 'string' && post.image_url) ||
        (typeof post.video_url === 'string' && post.video_url) ||
        null,
      post.media_urls,
    );

    let nextType: 'text' | 'photo' | 'video' =
      json.type === 'photo' || json.type === 'video' || json.type === 'text'
        ? json.type
        : post.type === 'photo' || post.type === 'video'
          ? post.type
          : 'text';
    let finalMediaUrls = oldUrls;

    const hasMediaField = isMultipart || 'existingMediaUrls' in json || 'type' in json;
    if (hasMediaField) {
      let keptExistingUrls: string[] = [];
      if (Array.isArray(json.existingMediaUrls)) {
        keptExistingUrls = json.existingMediaUrls.filter((u): u is string => typeof u === 'string' && u.length > 0);
      } else if (typeof json.existingMediaUrls === 'string' && json.existingMediaUrls.trim()) {
        try {
          const parsed = JSON.parse(json.existingMediaUrls);
          if (Array.isArray(parsed)) {
            keptExistingUrls = parsed.filter((u): u is string => typeof u === 'string' && u.length > 0);
          }
        } catch {
          keptExistingUrls = [];
        }
      } else if (!('existingMediaUrls' in json) && !isMultipart) {
        keptExistingUrls = oldUrls;
      }

      const uploadedFiles = getFormFiles(formData, 'media');
      if (nextType === 'text') {
        keptExistingUrls = [];
        if (uploadedFiles.length > 0) {
          return errorResponse('Text posts cannot contain uploaded media.', 400);
        }
      } else if (nextType === 'photo') {
        if (uploadedFiles.some((f) => !isImageMime(f.type))) {
          return errorResponse('Photos must be JPG, PNG, WebP, or GIF images.', 400);
        }
        if (keptExistingUrls.length + uploadedFiles.length > 5) {
          return errorResponse('You can only keep up to 5 photos.', 400);
        }
        if (keptExistingUrls.length + uploadedFiles.length === 0) {
          nextType = 'text';
        }
      } else if (nextType === 'video') {
        if (uploadedFiles.length > 0) {
          if (uploadedFiles.length > 1 || !isVideoMime(uploadedFiles[0].type)) {
            return errorResponse('Please select 1 valid video (MP4, WebM, MOV).', 400);
          }
          const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
          if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
          keptExistingUrls = [];
        } else if (keptExistingUrls.length === 0) {
          nextType = 'text';
        } else {
          keptExistingUrls = keptExistingUrls.slice(0, 1);
        }
      }

      if (nextType === 'text' && !caption) {
        return errorResponse('Post cannot be empty. Write something or attach media.', 400);
      }

      const uploadedUrls =
        uploadedFiles.length > 0 ? await uploadFilesToSupabaseStorage('posts', uploadedFiles) : [];
      finalMediaUrls = [...keptExistingUrls, ...uploadedUrls];

      const finalSet = new Set(finalMediaUrls);
      const removed = oldUrls.filter((u) => !finalSet.has(u));
      if (removed.length > 0) void removeSupabaseStorageUrls(removed);
    } else if (nextType === 'text' && !caption) {
      return errorResponse('Text post cannot be empty.', 400);
    }

    const primaryUrl = finalMediaUrls[0] ?? null;
    await supabase
      .from('posts')
      .update({
        type: nextType,
        caption,
        text: caption,
        image_url: nextType === 'photo' ? primaryUrl : null,
        video_url: nextType === 'video' ? primaryUrl : null,
        media_urls: finalMediaUrls,
      })
      .eq('id', postId);

    const editedAt = Date.now();
    const flagsStore = await getPostFlagsStore();
    flagsStore.editedAtByPostId[postId] = editedAt;
    await setMetaStoreJson(POST_FLAGS_KEY, 'Post Flags Metadata', flagsStore);

    const { data: updatedRow } = await supabase.from('posts').select('*').eq('id', postId).maybeSingle();
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const hydrated = updatedRow
      ? await hydratePostsList([updatedRow as Record<string, unknown>], auth.user.id, blockedSet)
      : [];

    return jsonResponse({ ok: true, caption, editedAt, post: hydrated[0] ?? null });
  }

  const pinPostMatch = path.match(/^\/api\/posts\/([^/]+)\/pin$/);
  if (pinPostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(pinPostMatch[1]);

    const { data: post } = await supabase.from('posts').select('id, user_id').eq('id', postId).maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post author can pin or unpin this post.', 403);
    }

    const flagsStore = await getPostFlagsStore();
    const currentlyPinned = Boolean(flagsStore.pinnedPosts[postId]);
    let isPinned = false;
    let pinnedAt: number | null = null;
    if (currentlyPinned) {
      delete flagsStore.pinnedPosts[postId];
      isPinned = false;
      pinnedAt = null;
    } else {
      pinnedAt = Date.now();
      flagsStore.pinnedPosts[postId] = pinnedAt;
      isPinned = true;
    }
    await setMetaStoreJson(POST_FLAGS_KEY, 'Post Flags Metadata', flagsStore);
    return jsonResponse({ ok: true, isPinned, pinnedAt });
  }

  const sponsorPostMatch = path.match(/^\/api\/posts\/([^/]+)\/sponsor$/);
  if (sponsorPostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    if (!auth.user.isOwner) {
      return errorResponse('Only the App Owner can approve or remove sponsored adverts.', 403);
    }
    const postId = decodeURIComponent(sponsorPostMatch[1]);

    const { data: post } = await supabase.from('posts').select('id').eq('id', postId).maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    const { json } = await parseRequestBody(init);
    const flagsStore = await getPostFlagsStore();
    const nextSponsored =
      typeof json.isSponsored === 'boolean'
        ? json.isSponsored
        : !Boolean(flagsStore.sponsoredPostIds[postId]);

    if (nextSponsored) {
      flagsStore.sponsoredPostIds[postId] = true;
    } else {
      delete flagsStore.sponsoredPostIds[postId];
    }
    await setMetaStoreJson(POST_FLAGS_KEY, 'Post Flags Metadata', flagsStore);
    return jsonResponse({ ok: true, postId, isSponsored: nextSponsored });
  }

  const reportPostMatch = path.match(/^\/api\/posts\/([^/]+)\/report$/);
  if (reportPostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(reportPostMatch[1]);
    const { data: post } = await supabase.from('posts').select('id').eq('id', postId).maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    const flagsStore = await getPostFlagsStore();
    const list = Array.isArray(flagsStore.reportsByPostId[postId]) ? flagsStore.reportsByPostId[postId] : [];
    if (!list.some((r) => r.userId === auth.user.id)) {
      list.push({ userId: auth.user.id, createdAt: Date.now() });
      flagsStore.reportsByPostId[postId] = list;
      await setMetaStoreJson(POST_FLAGS_KEY, 'Post Flags Metadata', flagsStore);
    }
    return jsonResponse({ ok: true });
  }

  if (singlePostMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singlePostMatch[1]);

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id, image_url, video_url, media_urls')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post author can delete this post.', 403);
    }

    const { data: commentMediaRows } = await supabase
      .from('post_comments')
      .select('id, media_urls')
      .eq('post_id', postId);

    await Promise.all([
      supabase.from('post_likes').delete().eq('post_id', postId),
      supabase.from('post_comments').delete().eq('post_id', postId),
      supabase.from('posts').delete().eq('id', postId),
    ]);

    const toDelete = [
      typeof post.image_url === 'string' ? post.image_url : null,
      typeof post.video_url === 'string' ? post.video_url : null,
      ...parseMediaUrls(null, post.media_urls),
    ];
    const deletedCommentIds: string[] = [];
    if (Array.isArray(commentMediaRows)) {
      for (const cm of commentMediaRows as Array<{ id?: string; media_urls?: unknown }>) {
        if (cm.id) deletedCommentIds.push(String(cm.id));
        toDelete.push(...parseMediaUrls(null, cm.media_urls));
      }
    }
    void removeSupabaseStorageUrls(toDelete);

    // Clean metadata maps asynchronously
    void (async () => {
      const [flagsStore, commentExtras] = await Promise.all([
        getPostFlagsStore(),
        getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {}),
      ]);
      let dirtyFlags = false;
      if (flagsStore.editedAtByPostId[postId]) {
        delete flagsStore.editedAtByPostId[postId];
        dirtyFlags = true;
      }
      if (flagsStore.pinnedPosts[postId]) {
        delete flagsStore.pinnedPosts[postId];
        dirtyFlags = true;
      }
      if (flagsStore.sponsoredPostIds[postId]) {
        delete flagsStore.sponsoredPostIds[postId];
        dirtyFlags = true;
      }
      if (flagsStore.reportsByPostId[postId]) {
        delete flagsStore.reportsByPostId[postId];
        dirtyFlags = true;
      }
      if (dirtyFlags) {
        await setMetaStoreJson(POST_FLAGS_KEY, 'Post Flags Metadata', flagsStore);
      }
      if (deletedCommentIds.length > 0) {
        let dirtyExtras = false;
        for (const cid of deletedCommentIds) {
          if (commentExtras[cid]) {
            delete commentExtras[cid];
            dirtyExtras = true;
          }
        }
        if (dirtyExtras) {
          await setMetaStoreJson(COMMENT_EXTRAS_KEY, 'Comment Extras Metadata', commentExtras);
        }
      }
    })();

    return jsonResponse({ ok: true });
  }

  const likeMatch = path.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (likeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(likeMatch[1]);
    const userId = auth.user.id;

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== userId && (await isBlockedEitherWay(userId, String(post.user_id)))) {
      return errorResponse('Action unavailable.', 403);
    }

    const { data: existing } = await supabase
      .from('post_likes')
      .select('post_id')
      .eq('post_id', postId)
      .eq('user_id', userId)
      .maybeSingle();

    let liked = false;
    if (existing) {
      await supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId);
      liked = false;
    } else {
      await supabase.from('post_likes').insert({
        post_id: postId,
        user_id: userId,
        created_at: Date.now(),
      });
      liked = true;
      void createNotification({
        userId: String(post.user_id),
        actorId: userId,
        type: 'like',
        entityId: postId,
        messageText: 'liked your post',
      });
    }

    const { count } = await supabase
      .from('post_likes')
      .select('post_id', { head: true, count: 'exact' })
      .eq('post_id', postId);

    return jsonResponse({ liked, likesCount: count ?? 0 });
  }

  const shareMatch = path.match(/^\/api\/posts\/([^/]+)\/share$/);
  if (shareMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(shareMatch[1]);

    const { data: post } = await supabase
      .from('posts')
      .select('id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    const socialMeta = await getPostSocialMetaStore();
    const nextShares = (socialMeta.sharesByPostId[postId] || 0) + 1;
    socialMeta.sharesByPostId[postId] = nextShares;
    await setMetaStoreJson(POST_SOCIAL_META_KEY, 'Post FYP Social Metadata', socialMeta);
    return jsonResponse({ sharesCount: nextShares });
  }

  const repostMatch = path.match(/^\/api\/posts\/([^/]+)\/repost$/);
  if (repostMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(repostMatch[1]);
    const userId = auth.user.id;

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (String(post.user_id) !== userId && (await isBlockedEitherWay(userId, String(post.user_id)))) {
      return errorResponse('Action unavailable.', 403);
    }

    const socialMeta = await getPostSocialMetaStore();
    const allReposts = { ...(socialMeta.repostsByPostId ?? {}) };
    const list = Array.isArray(allReposts[postId])
      ? [...allReposts[postId]].filter(
          (r): r is PostRepostEntryMeta =>
            Boolean(r && typeof r.userId === 'string' && typeof r.repostedAt === 'number'),
        )
      : [];
    const idx = list.findIndex((r) => r.userId === userId);
    let reposted = false;
    let repostedAt: number | null = null;
    if (idx >= 0) {
      list.splice(idx, 1);
      reposted = false;
    } else {
      repostedAt = Date.now();
      list.push({ userId, repostedAt });
      reposted = true;
      if (String(post.user_id) !== userId) {
        void createNotification({
          userId: String(post.user_id),
          actorId: userId,
          type: 'like',
          entityId: postId,
          messageText: 'reposted your post',
        });
      }
    }
    allReposts[postId] = list;
    socialMeta.repostsByPostId = allReposts;
    await setMetaStoreJson(POST_SOCIAL_META_KEY, 'Post FYP Social Metadata', socialMeta);
    return jsonResponse({ reposted, repostsCount: list.length, repostedAt });
  }

  const bookmarkMatch = path.match(/^\/api\/posts\/([^/]+)\/bookmark$/);
  if (bookmarkMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(bookmarkMatch[1]);
    const userId = auth.user.id;

    const { data: post } = await supabase
      .from('posts')
      .select('id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);

    const socialMeta = await getPostSocialMetaStore();
    const list = Array.isArray(socialMeta.bookmarksByPostId[postId])
      ? [...socialMeta.bookmarksByPostId[postId]]
      : [];
    const userTsMap = {
      ...(socialMeta.bookmarkTimestampsByUser?.[userId] ?? {}),
    };
    const idx = list.indexOf(userId);
    let bookmarked = false;
    if (idx >= 0) {
      list.splice(idx, 1);
      delete userTsMap[postId];
      bookmarked = false;
    } else {
      list.push(userId);
      userTsMap[postId] = Date.now();
      bookmarked = true;
    }
    socialMeta.bookmarksByPostId[postId] = list;
    socialMeta.bookmarkTimestampsByUser = {
      ...(socialMeta.bookmarkTimestampsByUser ?? {}),
      [userId]: userTsMap,
    };
    await setMetaStoreJson(POST_SOCIAL_META_KEY, 'Post FYP Social Metadata', socialMeta);
    return jsonResponse({ bookmarked, bookmarksCount: list.length });
  }

  const commentMatch = path.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (commentMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(commentMatch[1]);

    const { json, formData } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    const uploadedFiles = getFormFiles(formData, 'media');
    const requestedTypeRaw = typeof json.mediaType === 'string' ? json.mediaType.trim() : '';
    const replyToCommentId =
      typeof json.replyToCommentId === 'string' && json.replyToCommentId.trim()
        ? json.replyToCommentId.trim()
        : null;
    const rawDuration = Number(json.durationSeconds);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.min(3600, Math.round(rawDuration))
        : null;

    let mediaType: 'text' | 'photo' | 'video' | 'voice' = 'text';
    if (uploadedFiles.length > 0) {
      if (requestedTypeRaw === 'voice' || uploadedFiles.some((f) => isAudioMime(f.type))) {
        mediaType = 'voice';
      } else if (requestedTypeRaw === 'video' || uploadedFiles.some((f) => isVideoMime(f.type))) {
        mediaType = 'video';
      } else {
        mediaType = 'photo';
      }
      const check = validatePostMediaSelection(mediaType, uploadedFiles);
      if (check.ok === false) return errorResponse(check.error, 400);
      if (mediaType === 'video') {
        const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
        if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
      }
    }

    if (content.length > 500) {
      return errorResponse('Comment cannot exceed 500 characters.', 400);
    }
    if (!content && uploadedFiles.length === 0) {
      return errorResponse('Write a comment or attach a photo, video, or voice note.', 400);
    }

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== user.id && (await isBlockedEitherWay(user.id, String(post.user_id)))) {
      return errorResponse('Action unavailable.', 403);
    }

    let replyTo: PostCommentReplyPreview | null = null;
    if (replyToCommentId) {
      const { data: parentComment } = await supabase
        .from('post_comments')
        .select('id, user_id, content, media_urls')
        .eq('id', replyToCommentId)
        .eq('post_id', postId)
        .maybeSingle();
      if (parentComment) {
        const profMap = await fetchProfilesMap([String(parentComment.user_id)]);
        const pAuthor = profMap.get(String(parentComment.user_id));
        const pSummary = pAuthor ? formatUserSummary(pAuthor) : null;
        const pMedia = parseMediaUrls(null, parentComment.media_urls);
        replyTo = {
          id: String(parentComment.id),
          authorName: pSummary?.fullName || 'Student',
          authorNickname: pSummary?.nickname || '',
          content:
            String(parentComment.content || '').trim() ||
            (pMedia.length > 0 ? '[Media comment]' : 'Comment'),
        };
      }
    }

    let mediaUrls: string[] = [];
    if (uploadedFiles.length > 0) {
      try {
        mediaUrls = await uploadFilesToSupabaseStorage('posts', uploadedFiles);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Upload failed.', 400);
      }
    }

    const commentId = generateUuid();
    const createdAt = Date.now();
    await supabase.from('post_comments').insert({
      id: commentId,
      post_id: postId,
      user_id: user.id,
      content,
      media_urls: mediaUrls,
      created_at: createdAt,
    });

    if (mediaType !== 'text' || replyTo) {
      const extras = await getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {});
      extras[commentId] = {
        mediaType,
        durationSeconds: mediaType === 'voice' ? durationSeconds ?? 0 : null,
        replyTo,
      };
      await setMetaStoreJson(COMMENT_EXTRAS_KEY, 'Comment Extras Metadata', extras);
    }

    void createNotification({
      userId: String(post.user_id),
      actorId: user.id,
      type: 'comment',
      entityId: postId,
      messageText: 'commented on your post',
    });

    if (content) {
      void notifyMentionedUsers({
        text: content,
        actorId: user.id,
        postId,
        messageText: 'mentioned you in a comment',
        excludeUserIds: [String(post.user_id)],
      });
    }

    const { count } = await supabase
      .from('post_comments')
      .select('id', { head: true, count: 'exact' })
      .eq('post_id', postId);

    const badgeMap = await getArtistBadgesMap();
    const authorSummary = applyArtistBadgeToUserSummary(
      {
        id: user.id,
        fullName: user.fullName,
        nickname: user.nickname,
        department: user.department,
        level: user.level,
        profilePhoto: user.profilePhoto,
        isOwner: user.isOwner,
      },
      badgeMap,
    );

    return jsonResponse(
      {
        comment: {
          id: commentId,
          postId,
          userId: user.id,
          content,
          mediaType,
          mediaUrls,
          durationSeconds: mediaType === 'voice' ? durationSeconds ?? 0 : null,
          replyTo,
          likesCount: 0,
          likedByMe: false,
          editedAt: null,
          createdAt,
          author: {
            id: authorSummary.id,
            fullName: authorSummary.fullName,
            nickname: authorSummary.nickname,
            department: authorSummary.department,
            level: authorSummary.level,
            profilePhoto: authorSummary.profilePhoto,
            artistSkill: authorSummary.artistSkill,
            artistVerified: authorSummary.artistVerified,
          },
        },
        commentsCount: count ?? 1,
      },
      201,
    );
  }

  const commentLikeMatch = path.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)\/like$/);
  if (commentLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(commentLikeMatch[1]);
    const commentId = decodeURIComponent(commentLikeMatch[2]);
    const userId = auth.user.id;

    const { data: commentRow } = await supabase
      .from('post_comments')
      .select('id, post_id, user_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!commentRow) return errorResponse('Comment not found.', 404);

    const extras = await getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {});
    const current = extras[commentId] || {};
    const list = Array.isArray(current.likedByUserIds) ? [...current.likedByUserIds] : [];
    const idx = list.indexOf(userId);
    let liked = false;
    if (idx >= 0) {
      list.splice(idx, 1);
      liked = false;
    } else {
      list.push(userId);
      liked = true;
      void createNotification({
        userId: String(commentRow.user_id),
        actorId: userId,
        type: 'like',
        entityId: postId,
        messageText: 'liked your comment',
      });
    }
    extras[commentId] = { ...current, likedByUserIds: list };
    await setMetaStoreJson(COMMENT_EXTRAS_KEY, 'Comment Extras Metadata', extras);
    return jsonResponse({ ok: true, liked, likesCount: list.length });
  }

  const singleCommentMatch = path.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)$/);
  if (singleCommentMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleCommentMatch[1]);
    const commentId = decodeURIComponent(singleCommentMatch[2]);

    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    if (!content || content.length > 500) {
      return errorResponse('Comment must be 1 to 500 characters.', 400);
    }

    const { data: commentRow } = await supabase
      .from('post_comments')
      .select('id, post_id, user_id')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!commentRow) return errorResponse('Comment not found.', 404);
    if (commentRow.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can edit this comment.', 403);
    }

    const editedAt = Date.now();
    await supabase.from('post_comments').update({ content }).eq('id', commentId);
    const extras = await getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {});
    const current = extras[commentId] || {};
    extras[commentId] = { ...current, editedAt };
    await setMetaStoreJson(COMMENT_EXTRAS_KEY, 'Comment Extras Metadata', extras);

    return jsonResponse({ ok: true, commentId, content, editedAt });
  }

  if (singleCommentMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const postId = decodeURIComponent(singleCommentMatch[1]);
    const commentId = decodeURIComponent(singleCommentMatch[2]);

    const { data: commentRow } = await supabase
      .from('post_comments')
      .select('id, post_id, user_id, media_urls')
      .eq('id', commentId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!commentRow) return errorResponse('Comment not found.', 404);
    if (commentRow.user_id !== auth.user.id) {
      return errorResponse('Only the comment author can delete this comment.', 403);
    }

    await supabase.from('post_comments').delete().eq('id', commentId);
    const mediaToRemove = parseMediaUrls(null, commentRow.media_urls);
    if (mediaToRemove.length > 0) void removeSupabaseStorageUrls(mediaToRemove);

    const extras = await getMetaStoreJson<Record<string, CommentExtraMeta>>(COMMENT_EXTRAS_KEY, {});
    if (extras[commentId]) {
      delete extras[commentId];
      await setMetaStoreJson(COMMENT_EXTRAS_KEY, 'Comment Extras Metadata', extras);
    }

    const { count } = await supabase
      .from('post_comments')
      .select('id', { head: true, count: 'exact' })
      .eq('post_id', postId);

    return jsonResponse({ ok: true, commentId, commentsCount: count ?? 0 });
  }

  // 24-HOUR STATUSES
  if (path === '/api/statuses' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const now = Date.now();
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    // Opportunistic cleanup of expired statuses (keep storage files still referenced by DM reply snapshots)
    const { data: expired } = await supabase
      .from('statuses')
      .select('id, media_url')
      .lte('expires_at', now)
      .limit(50);
    if (Array.isArray(expired) && expired.length > 0) {
      const expIds = expired.map((e: { id: string }) => e.id);
      const expUrls = expired.map((e: { media_url: string }) => e.media_url).filter(Boolean);
      void (async () => {
        try {
          const [msgMetaRaw, otherActiveRes] = await Promise.all([
            getMetaStoreJson<{
              dm?: Record<
                string,
                {
                  isDeleted?: boolean;
                  statusReply?: { statusId?: string; mediaUrl?: string } | null;
                }
              >;
            }>(MSG_META_KEY, {}),
            expUrls.length > 0
              ? supabase
                  .from('statuses')
                  .select('media_url')
                  .gt('expires_at', now)
                  .in('media_url', expUrls)
              : Promise.resolve({ data: [] as Array<{ media_url: string }> }),
          ]);
          const protectedUrls = new Set<string>();
          if (msgMetaRaw.dm && typeof msgMetaRaw.dm === 'object') {
            for (const meta of Object.values(msgMetaRaw.dm)) {
              if (!meta || meta.isDeleted || !meta.statusReply) continue;
              if (typeof meta.statusReply.mediaUrl === 'string' && meta.statusReply.mediaUrl) {
                protectedUrls.add(meta.statusReply.mediaUrl);
              }
            }
          }
          if (Array.isArray(otherActiveRes.data)) {
            for (const row of otherActiveRes.data as Array<{ media_url: string }>) {
              if (row.media_url) protectedUrls.add(String(row.media_url));
            }
          }
          const deletableUrls = expUrls.filter((u) => !protectedUrls.has(u));
          await Promise.allSettled([
            supabase.from('status_views').delete().in('status_id', expIds),
            supabase.from('statuses').delete().in('id', expIds),
            deletableUrls.length > 0 ? removeSupabaseStorageUrls(deletableUrls) : Promise.resolve(),
          ]);
        } catch {
          // Ignore non-critical cleanup errors
        }
      })();
    }

    const { data: statusRows } = await supabase
      .from('statuses')
      .select('*')
      .gt('expires_at', now)
      .order('created_at', { ascending: false })
      .limit(300);

    const rows = Array.isArray(statusRows)
      ? (statusRows as Array<Record<string, unknown>>)
          .filter((r) => !blockedSet.has(String(r.user_id)) && Number(r.expires_at) > now)
          .reverse()
      : [];

    if (rows.length === 0) {
      return jsonResponse({ myGroup: null, groups: [] });
    }

    const statusIds = rows.map((r) => String(r.id));
    const userIds = rows.map((r) => String(r.user_id));

    const [profilesMap, { data: viewsRows }] = await Promise.all([
      fetchProfilesMap(userIds),
      supabase.from('status_views').select('status_id, viewer_id').in('status_id', statusIds),
    ]);

    const statusOwnerMap = new Map<string, string>();
    for (const r of rows) {
      statusOwnerMap.set(String(r.id), String(r.user_id));
    }

    const viewsCountMap = new Map<string, number>();
    const viewedByMeSet = new Set<string>();
    if (Array.isArray(viewsRows)) {
      for (const v of viewsRows as Array<{ status_id: string; viewer_id: string }>) {
        const ownerId = statusOwnerMap.get(v.status_id);
        if (v.viewer_id !== ownerId) {
          viewsCountMap.set(v.status_id, (viewsCountMap.get(v.status_id) || 0) + 1);
        }
        if (v.viewer_id === currentUserId) viewedByMeSet.add(v.status_id);
      }
    }

    const statusSocialMeta = await getMetaStoreJson<{
      likes?: Record<string, string[]>;
      reshared?: Record<
        string,
        {
          fromName: string;
          fromUserId?: string;
          originalStatusId?: string;
          originalPostId?: string;
        }
      >;
      textStatusIds?: Record<string, boolean>;
    }>('__meta_status_social_v1', {});
    const likesMap = statusSocialMeta.likes && typeof statusSocialMeta.likes === 'object' ? statusSocialMeta.likes : {};
    const resharedMap =
      statusSocialMeta.reshared && typeof statusSocialMeta.reshared === 'object'
        ? statusSocialMeta.reshared
        : {};
    const textStatusIdsMap =
      statusSocialMeta.textStatusIds && typeof statusSocialMeta.textStatusIds === 'object'
        ? statusSocialMeta.textStatusIds
        : {};

    const groupMap = new Map<string, UserStatusGroup>();
    for (const r of rows) {
      const uId = String(r.user_id);
      const prof = profilesMap.get(uId);
      if (!prof) continue;
      const stId = String(r.id);
      const viewedByMe = viewedByMeSet.has(stId);
      const rawLikers = Array.isArray(likesMap[stId]) ? likesMap[stId] : [];
      const likerSet = new Set(
        rawLikers.map((id) => String(id)).filter((id) => id && id !== uId),
      );
      const resharedInfo = resharedMap[stId] || null;
      const item = {
        id: stId,
        userId: uId,
        mediaType: (r.media_type === 'video' ? 'video' : 'photo') as 'photo' | 'video',
        mediaUrl: String(r.media_url),
        caption: String(r.caption || ''),
        isTextStatus: Boolean(textStatusIdsMap[stId]),
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
        viewedByMe,
        viewsCount: viewsCountMap.get(stId) || 0,
        isReshared: Boolean(resharedInfo),
        resharedFromName: resharedInfo?.fromName ?? null,
        resharedFromUserId: resharedInfo?.fromUserId ?? null,
        originalStatusId: resharedInfo?.originalStatusId ?? null,
        originalPostId: resharedInfo?.originalPostId ?? null,
        likedByMe: likerSet.has(currentUserId),
        likesCount: likerSet.size,
      };

      const existing = groupMap.get(uId);
      if (existing) {
        existing.items.push(item);
        if (!viewedByMe) existing.hasUnviewed = true;
        if (item.createdAt > existing.latestCreatedAt) existing.latestCreatedAt = item.createdAt;
      } else {
        groupMap.set(uId, {
          user: formatUserSummary(prof),
          items: [item],
          hasUnviewed: !viewedByMe,
          latestCreatedAt: item.createdAt,
        });
      }
    }

    const myGroup = groupMap.get(currentUserId) ?? null;
    groupMap.delete(currentUserId);
    const groups = Array.from(groupMap.values()).sort((a, b) => {
      if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
      return b.latestCreatedAt - a.latestCreatedAt;
    });

    return jsonResponse({ myGroup, groups });
  }

  const userStatusMatch = path.match(/^\/api\/statuses\/user\/([^/]+)$/);
  if (userStatusMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetUserId = decodeURIComponent(userStatusMatch[1]);
    if (targetUserId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetUserId))) {
      return jsonResponse({ statusGroup: null, hasActiveStatus: false });
    }
    const statusGroup = await fetchActiveStatusGroupForUser(targetUserId, auth.user.id);
    return jsonResponse({
      statusGroup,
      hasActiveStatus: Boolean(statusGroup && statusGroup.items.length > 0),
    });
  }

  if (path === '/api/statuses' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const file = getFormFiles(formData, 'media')[0];
    const caption = typeof json.caption === 'string' ? json.caption.trim() : '';
    const isTextStatusInput =
      json.isTextStatus === '1' || json.isTextStatus === 'true' || json.isTextStatus === true;
    const reshareStatusId =
      typeof json.reshareStatusId === 'string' && json.reshareStatusId.trim()
        ? json.reshareStatusId.trim()
        : '';
    const resharePostId =
      typeof json.resharePostId === 'string' && json.resharePostId.trim()
        ? json.resharePostId.trim()
        : '';

    let mediaType: 'photo' | 'video' | null = null;
    let mediaUrl = '';
    let finalCaption = caption;
    let isTextStatus = isTextStatusInput;
    let resharedFromName: string | null = null;
    let resharedFromUserId: string | null = null;
    let originalStatusId: string | null = null;
    let originalPostId: string | null = null;
    let uploadedFreshMedia = false;

    if (reshareStatusId) {
      const { data: srcStatus } = await supabase
        .from('statuses')
        .select('id, user_id, media_type, media_url, caption')
        .eq('id', reshareStatusId)
        .maybeSingle();
      if (!srcStatus) {
        return errorResponse('Original status is no longer available.', 404);
      }
      const { data: srcAuthor } = await supabase
        .from('profiles')
        .select('id, full_name, nickname')
        .eq('id', String(srcStatus.user_id))
        .maybeSingle();
      mediaType = srcStatus.media_type === 'video' ? 'video' : 'photo';
      mediaUrl = String(srcStatus.media_url);
      finalCaption = caption || String(srcStatus.caption || '');
      resharedFromName = String(srcAuthor?.full_name || srcAuthor?.nickname || 'Campus User');
      resharedFromUserId = String(srcAuthor?.id || srcStatus.user_id);
      originalStatusId = reshareStatusId;
      const prevMeta = await getMetaStoreJson<{
        textStatusIds?: Record<string, boolean>;
        reshared?: Record<
          string,
          {
            fromName: string;
            fromUserId?: string;
            originalStatusId?: string;
            originalPostId?: string;
          }
        >;
      }>('__meta_status_social_v1', {});
      if (prevMeta.textStatusIds && prevMeta.textStatusIds[reshareStatusId]) {
        isTextStatus = true;
      }
      // Preserve root original attribution if resharing an already-reshared status
      const prevReshare = prevMeta.reshared?.[reshareStatusId];
      if (prevReshare?.originalPostId) {
        originalPostId = prevReshare.originalPostId;
      }
    } else if (resharePostId) {
      const { data: srcPost } = await supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls')
        .eq('id', resharePostId)
        .maybeSingle();
      if (!srcPost) {
        return errorResponse('Original post is no longer available.', 404);
      }
      const srcAuthorId = String(srcPost.user_id);
      if (srcAuthorId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, srcAuthorId))) {
        return errorResponse('Original post is no longer available.', 404);
      }
      const { data: srcAuthor } = await supabase
        .from('profiles')
        .select('id, full_name, nickname')
        .eq('id', srcAuthorId)
        .maybeSingle();

      resharedFromName = String(srcAuthor?.full_name || srcAuthor?.nickname || 'Campus User');
      resharedFromUserId = srcAuthorId;
      originalPostId = resharePostId;
      const postCaption =
        typeof srcPost.caption === 'string' && srcPost.caption
          ? srcPost.caption
          : typeof srcPost.text === 'string'
            ? srcPost.text
            : '';
      finalCaption = (caption || postCaption).slice(0, 300);

      const postMediaUrls = parseMediaUrls(
        (typeof srcPost.image_url === 'string' && srcPost.image_url) ||
          (typeof srcPost.video_url === 'string' && srcPost.video_url) ||
          null,
        srcPost.media_urls,
      );
      if (srcPost.type === 'video' && postMediaUrls[0]) {
        mediaType = 'video';
        mediaUrl = postMediaUrls[0];
      } else if (srcPost.type === 'photo' && postMediaUrls[0]) {
        mediaType = 'photo';
        mediaUrl = postMediaUrls[0];
      } else if (file && (isImageFile(file) || isImageMime(file.type))) {
        mediaType = 'photo';
        isTextStatus = true;
        try {
          mediaUrl = await uploadFileToSupabaseStorage('statuses', file);
          uploadedFreshMedia = true;
        } catch (err) {
          return errorResponse(err instanceof Error ? err.message : 'Status upload failed.', 400);
        }
      } else {
        return errorResponse('Could not prepare this post for status reshare.', 400);
      }
    } else {
      if (!file) {
        return errorResponse('Select a photo or short video for your status.', 400);
      }
      if (caption.length > 300) {
        return errorResponse('Status caption cannot exceed 300 characters.', 400);
      }

      if (isImageFile(file) || isImageMime(file.type)) mediaType = 'photo';
      else if (isVideoMime(file.type)) mediaType = 'video';

      if (!mediaType) {
        return errorResponse(
          'Status must be a photo (JPG, PNG, WebP, GIF) or video (MP4, WebM, MOV).',
          400,
        );
      }

      if (mediaType === 'video') {
        const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
        if (durCheck.ok === false) return errorResponse(durCheck.error, 400);
      }

      try {
        mediaUrl = await uploadFileToSupabaseStorage('statuses', file);
        uploadedFreshMedia = true;
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Status upload failed.', 400);
      }
    }

    const statusId = generateUuid();
    const createdAt = Date.now();
    const expiresAt = createdAt + STATUS_TTL_MS;

    const { error: insertErr } = await supabase.from('statuses').insert({
      id: statusId,
      user_id: auth.user.id,
      media_type: mediaType,
      media_url: mediaUrl,
      caption: finalCaption,
      created_at: createdAt,
      expires_at: expiresAt,
    });

    if (insertErr) {
      if (uploadedFreshMedia) void removeSupabaseStorageUrls([mediaUrl]);
      return errorResponse(insertErr.message || 'Could not post status.', 500);
    }

    if (resharedFromName || isTextStatus) {
      const socialMeta = await getMetaStoreJson<{
        likes?: Record<string, string[]>;
        reshared?: Record<
          string,
          {
            fromName: string;
            fromUserId?: string;
            originalStatusId?: string;
            originalPostId?: string;
          }
        >;
        textStatusIds?: Record<string, boolean>;
        resharedBy?: Record<string, string[]>;
        replies?: Record<
          string,
          Record<
            string,
            {
              text: string;
              replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
              repliedAt: number;
            }
          >
        >;
      }>('__meta_status_social_v1', {});
      const reshared =
        socialMeta.reshared && typeof socialMeta.reshared === 'object'
          ? { ...socialMeta.reshared }
          : {};
      const textStatusIds =
        socialMeta.textStatusIds && typeof socialMeta.textStatusIds === 'object'
          ? { ...socialMeta.textStatusIds }
          : {};
      const resharedBy =
        socialMeta.resharedBy && typeof socialMeta.resharedBy === 'object'
          ? { ...socialMeta.resharedBy }
          : {};
      const replies =
        socialMeta.replies && typeof socialMeta.replies === 'object'
          ? { ...socialMeta.replies }
          : {};
      if (resharedFromName) {
        reshared[statusId] = {
          fromName: resharedFromName,
          ...(resharedFromUserId ? { fromUserId: resharedFromUserId } : {}),
          ...(originalStatusId ? { originalStatusId } : {}),
          ...(originalPostId ? { originalPostId } : {}),
        };
      }
      // Track who reshared a status so ONLY the status creator's Viewers List shows "Reshared" (NO DM sent)
      if (reshareStatusId && resharedFromUserId !== auth.user.id) {
        const existingResharers = Array.isArray(resharedBy[reshareStatusId])
          ? resharedBy[reshareStatusId].map((id) => String(id)).filter(Boolean)
          : [];
        if (!existingResharers.includes(auth.user.id)) {
          existingResharers.push(auth.user.id);
        }
        resharedBy[reshareStatusId] = existingResharers;
      }
      if (isTextStatus) textStatusIds[statusId] = true;
      await setMetaStoreJson('__meta_status_social_v1', 'Status Social Metadata', {
        likes: socialMeta.likes && typeof socialMeta.likes === 'object' ? socialMeta.likes : {},
        reshared,
        textStatusIds,
        resharedBy,
        replies,
      });
    }

    return jsonResponse(
      {
        status: {
          id: statusId,
          userId: auth.user.id,
          mediaType,
          mediaUrl,
          caption: finalCaption,
          isTextStatus,
          createdAt,
          expiresAt,
          viewedByMe: false,
          viewsCount: 0,
          isReshared: Boolean(resharedFromName),
          resharedFromName,
          resharedFromUserId,
          originalStatusId,
          originalPostId,
          likedByMe: false,
          likesCount: 0,
        },
      },
      201,
    );
  }

  const statusLikeMatch = path.match(/^\/api\/statuses\/([^/]+)\/like$/);
  if (statusLikeMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const statusId = decodeURIComponent(statusLikeMatch[1]);
    const { data: statusRow } = await supabase
      .from('statuses')
      .select('id, user_id')
      .eq('id', statusId)
      .maybeSingle();
    if (!statusRow) return errorResponse('Status not found.', 404);

    const socialMeta = await getMetaStoreJson<{
      likes?: Record<string, string[]>;
      reshared?: Record<
        string,
        {
          fromName: string;
          fromUserId?: string;
          originalStatusId?: string;
          originalPostId?: string;
        }
      >;
      textStatusIds?: Record<string, boolean>;
      resharedBy?: Record<string, string[]>;
      replies?: Record<
        string,
        Record<
          string,
          {
            text: string;
            replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
            repliedAt: number;
          }
        >
      >;
    }>('__meta_status_social_v1', {});
    const likes =
      socialMeta.likes && typeof socialMeta.likes === 'object' ? { ...socialMeta.likes } : {};
    const ownerId = String(statusRow.user_id);
    const currentSet = new Set(
      (Array.isArray(likes[statusId]) ? likes[statusId] : [])
        .map((id) => String(id))
        .filter((id) => id && id !== ownerId),
    );
    let likedByMe = false;
    if (currentSet.has(auth.user.id)) {
      currentSet.delete(auth.user.id);
      likedByMe = false;
    } else if (auth.user.id !== ownerId) {
      currentSet.add(auth.user.id);
      likedByMe = true;
    }
    const nextList = Array.from(currentSet);
    likes[statusId] = nextList;
    try {
      await setMetaStoreJson('__meta_status_social_v1', 'Status Social Metadata', {
        likes,
        reshared:
          socialMeta.reshared && typeof socialMeta.reshared === 'object' ? socialMeta.reshared : {},
        textStatusIds:
          socialMeta.textStatusIds && typeof socialMeta.textStatusIds === 'object'
            ? socialMeta.textStatusIds
            : {},
        resharedBy:
          socialMeta.resharedBy && typeof socialMeta.resharedBy === 'object'
            ? socialMeta.resharedBy
            : {},
        replies:
          socialMeta.replies && typeof socialMeta.replies === 'object' ? socialMeta.replies : {},
      });
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : 'Could not save like.', 500);
    }

    // Strictly do NOT send a DM or create a notification for status likes.
    return jsonResponse({ likedByMe, likesCount: nextList.length });
  }

  const statusViewMatch = path.match(/^\/api\/statuses\/([^/]+)\/view$/);
  if (statusViewMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const statusId = decodeURIComponent(statusViewMatch[1]);
    const now = Date.now();

    const { data: row } = await supabase
      .from('statuses')
      .select('id, user_id, expires_at')
      .eq('id', statusId)
      .maybeSingle();

    if (!row || Number(row.expires_at) <= now) {
      return errorResponse('Status not found or expired.', 404);
    }

    await supabase
      .from('status_views')
      .upsert(
        { status_id: statusId, viewer_id: auth.user.id, viewed_at: now },
        { onConflict: 'status_id,viewer_id' },
      );
    return jsonResponse({ ok: true });
  }

  const statusViewersMatch = path.match(/^\/api\/statuses\/([^/]+)\/viewers$/);
  if (statusViewersMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const statusId = decodeURIComponent(statusViewersMatch[1]);

    const { data: row } = await supabase
      .from('statuses')
      .select('id, user_id, expires_at')
      .eq('id', statusId)
      .maybeSingle();
    if (!row) return errorResponse('Status not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('Only the status creator can see who viewed this status.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [{ data: viewRows }, socialMeta, msgMetaRaw] = await Promise.all([
      supabase
        .from('status_views')
        .select('viewer_id, viewed_at')
        .eq('status_id', statusId)
        .neq('viewer_id', row.user_id)
        .order('viewed_at', { ascending: false }),
      getMetaStoreJson<{
        likes?: Record<string, string[]>;
        reshared?: Record<
          string,
          {
            fromName: string;
            fromUserId?: string;
            originalStatusId?: string;
            originalPostId?: string;
          }
        >;
        resharedBy?: Record<string, string[]>;
        replies?: Record<
          string,
          Record<
            string,
            {
              text: string;
              replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
              repliedAt: number;
            }
          >
        >;
      }>('__meta_status_social_v1', {}),
      getMetaStoreJson<{
        dm?: Record<
          string,
          {
            isDeleted?: boolean;
            statusReply?: {
              statusId?: string;
              statusAuthorId?: string;
              replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
              stickerEmoji?: string | null;
              stickerLabel?: string | null;
            } | null;
          }
        >;
      }>(MSG_META_KEY, {}),
    ]);

    const ownerId = String(row.user_id);

    const likerSet = new Set<string>(
      (socialMeta.likes && Array.isArray(socialMeta.likes[statusId])
        ? socialMeta.likes[statusId]
        : []
      )
        .map((id) => String(id))
        .filter((id) => id && id !== ownerId),
    );

    const resharerSet = new Set<string>(
      (socialMeta.resharedBy && Array.isArray(socialMeta.resharedBy[statusId])
        ? socialMeta.resharedBy[statusId]
        : []
      )
        .map((id) => String(id))
        .filter((id) => id && id !== ownerId),
    );

    // Backfill resharers from existing reshared status records targeting this statusId
    const derivedReshareStatusIds: string[] = [];
    if (socialMeta.reshared && typeof socialMeta.reshared === 'object') {
      for (const [newStId, info] of Object.entries(socialMeta.reshared)) {
        if (info && info.originalStatusId === statusId) {
          derivedReshareStatusIds.push(newStId);
        }
      }
    }
    if (derivedReshareStatusIds.length > 0) {
      const { data: reshareRows } = await supabase
        .from('statuses')
        .select('id, user_id')
        .in('id', derivedReshareStatusIds);
      if (Array.isArray(reshareRows)) {
        for (const r of reshareRows as Array<{ id: string; user_id: string }>) {
          const rUid = String(r.user_id);
          if (rUid && rUid !== ownerId) resharerSet.add(rUid);
        }
      }
    }

    type ViewerReplyRecord = {
      text: string;
      replyKind: 'text' | 'emoji' | 'sticker' | 'photo';
      repliedAt: number;
    };
    const replyByViewer = new Map<string, ViewerReplyRecord>();

    // Backfill replies from DM metadata for replies sent directly to this status's owner
    const dmReplyMsgIds: Array<{
      msgId: string;
      replyKind: 'text' | 'emoji' | 'sticker' | 'photo';
      stickerEmoji?: string | null;
      stickerLabel?: string | null;
    }> = [];
    if (msgMetaRaw.dm && typeof msgMetaRaw.dm === 'object') {
      for (const [mId, meta] of Object.entries(msgMetaRaw.dm)) {
        if (!meta || meta.isDeleted || !meta.statusReply) continue;
        if (
          meta.statusReply.statusId === statusId &&
          (!meta.statusReply.statusAuthorId || meta.statusReply.statusAuthorId === ownerId)
        ) {
          dmReplyMsgIds.push({
            msgId: mId,
            replyKind:
              meta.statusReply.replyKind === 'emoji' ||
              meta.statusReply.replyKind === 'sticker' ||
              meta.statusReply.replyKind === 'photo'
                ? meta.statusReply.replyKind
                : 'text',
            stickerEmoji: meta.statusReply.stickerEmoji,
            stickerLabel: meta.statusReply.stickerLabel,
          });
        }
      }
    }
    if (dmReplyMsgIds.length > 0) {
      const metaById = new Map(dmReplyMsgIds.map((x) => [x.msgId, x]));
      const { data: replyMsgRows } = await supabase
        .from('messages')
        .select('id, sender_id, receiver_id, type, content, created_at')
        .in(
          'id',
          dmReplyMsgIds.map((x) => x.msgId),
        )
        .eq('receiver_id', ownerId);
      if (Array.isArray(replyMsgRows)) {
        for (const m of replyMsgRows as Array<{
          id: string;
          sender_id: string;
          receiver_id: string;
          type: string;
          content: string;
          created_at: number;
        }>) {
          const senderId = String(m.sender_id);
          if (!senderId || senderId === ownerId) continue;
          const mMeta = metaById.get(String(m.id));
          const mCreatedAt = Number(m.created_at) || 0;
          const prev = replyByViewer.get(senderId);
          if (prev && prev.repliedAt >= mCreatedAt) continue;
          const rawContent = String(m.content || '').trim();
          const kind: ViewerReplyRecord['replyKind'] =
            m.type === 'photo' ? 'photo' : mMeta?.replyKind ?? 'text';
          const text =
            rawContent ||
            (kind === 'photo'
              ? 'Photo'
              : mMeta?.stickerLabel
                ? `${mMeta.stickerEmoji || ''} ${mMeta.stickerLabel}`.trim()
                : mMeta?.stickerEmoji || '');
          if (text) {
            replyByViewer.set(senderId, { text, replyKind: kind, repliedAt: mCreatedAt });
          }
        }
      }
    }

    // Apply latest direct replies saved in __meta_status_social_v1.replies
    const directReplies = socialMeta.replies?.[statusId];
    if (directReplies && typeof directReplies === 'object') {
      for (const [viewerId, rec] of Object.entries(directReplies)) {
        if (!viewerId || viewerId === ownerId || !rec || typeof rec.text !== 'string') continue;
        const rAt = Number(rec.repliedAt) || 0;
        const prev = replyByViewer.get(viewerId);
        if (!prev || rAt >= prev.repliedAt) {
          replyByViewer.set(viewerId, {
            text: rec.text,
            replyKind:
              rec.replyKind === 'emoji' ||
              rec.replyKind === 'sticker' ||
              rec.replyKind === 'photo'
                ? rec.replyKind
                : 'text',
            repliedAt: rAt,
          });
        }
      }
    }

    const viewRowsList = Array.isArray(viewRows)
      ? (viewRows as Array<{ viewer_id: string; viewed_at: number }>).filter(
          (v) => v.viewer_id !== ownerId,
        )
      : [];
    const seenViewerIds = new Set(viewRowsList.map((v) => String(v.viewer_id)));
    const allViews = [...viewRowsList];
    // Guarantee every user who liked, reshared, or replied appears in the viewers list
    const guaranteedIds = new Set<string>([
      ...likerSet,
      ...resharerSet,
      ...replyByViewer.keys(),
    ]);
    for (const uid of guaranteedIds) {
      if (!seenViewerIds.has(uid)) {
        seenViewerIds.add(uid);
        const replyAt = replyByViewer.get(uid)?.repliedAt;
        allViews.unshift({ viewer_id: uid, viewed_at: replyAt || Date.now() });
      }
    }

    const totalViews = allViews.length;
    const pagedViews = allViews.slice(offset, offset + limit);
    const hasMore = offset + pagedViews.length < totalViews;

    const profilesMap = await fetchProfilesMap(pagedViews.map((v) => v.viewer_id));
    const viewers: StatusViewer[] = pagedViews.map((v) => {
      const prof = profilesMap.get(v.viewer_id);
      const summary = prof
        ? formatUserSummary(prof)
        : {
            id: v.viewer_id,
            fullName: 'Kenpoly Student',
            nickname: 'student',
            department: '',
            level: '',
            profilePhoto: null,
            isOwner: false,
          };
      const reply = replyByViewer.get(summary.id) ?? null;
      return {
        id: summary.id,
        fullName: summary.fullName,
        nickname: summary.nickname,
        department: summary.department,
        level: summary.level,
        profilePhoto: summary.profilePhoto,
        viewedAt: Number(v.viewed_at) || Date.now(),
        liked: likerSet.has(summary.id),
        reshared: resharerSet.has(summary.id),
        replyText: reply ? reply.text : null,
        replyKind: reply ? reply.replyKind : null,
        repliedAt: reply ? reply.repliedAt : null,
      };
    });

    return jsonResponse({
      viewers,
      totalViews,
      hasMore,
      totalLikes: likerSet.size,
      totalReshares: resharerSet.size,
    });
  }

  const statusDeleteMatch = path.match(/^\/api\/statuses\/([^/]+)$/);
  if (statusDeleteMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const statusId = decodeURIComponent(statusDeleteMatch[1]);

    const { data: row } = await supabase
      .from('statuses')
      .select('id, user_id, media_url')
      .eq('id', statusId)
      .maybeSingle();
    if (!row) return errorResponse('Status not found.', 404);
    if (row.user_id !== auth.user.id) {
      return errorResponse('You cannot delete this status.', 403);
    }

    await Promise.all([
      supabase.from('status_views').delete().eq('status_id', statusId),
      supabase.from('statuses').delete().eq('id', statusId),
    ]);
    // Keep storage media if any DM status reply snapshot or other active status still references it
    if (row.media_url) {
      void (async () => {
        try {
          const [msgMetaRaw, otherStatusRes] = await Promise.all([
            getMetaStoreJson<{
              dm?: Record<
                string,
                {
                  isDeleted?: boolean;
                  statusReply?: { statusId?: string; mediaUrl?: string } | null;
                }
              >;
            }>(MSG_META_KEY, {}),
            supabase
              .from('statuses')
              .select('id')
              .eq('media_url', row.media_url)
              .limit(1),
          ]);
          const usedInOtherStatus =
            Array.isArray(otherStatusRes.data) && otherStatusRes.data.length > 0;
          let usedInDmReply = false;
          if (msgMetaRaw.dm && typeof msgMetaRaw.dm === 'object') {
            for (const meta of Object.values(msgMetaRaw.dm)) {
              if (!meta || meta.isDeleted || !meta.statusReply) continue;
              if (
                meta.statusReply.statusId === statusId ||
                meta.statusReply.mediaUrl === row.media_url
              ) {
                usedInDmReply = true;
                break;
              }
            }
          }
          if (!usedInOtherStatus && !usedInDmReply) {
            await removeSupabaseStorageUrls([row.media_url]);
          }
        } catch {
          // Safe: leave file intact rather than breaking DM snapshots
        }
      })();
    }
    return jsonResponse({ ok: true });
  }

  return null;
}
