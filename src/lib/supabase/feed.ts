import type { Post, PostComment, UserStatusGroup } from '../../types';
import {
  generateUuid,
  isImageMime,
  isVideoMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  isBlockedEitherWay,
  jsonResponse,
  notifyMentionedUsers,
  parseMediaUrls,
  parseRequestBody,
  validatePostMediaSelection,
  validateVideoDurationInput,
} from './helpers';

const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export async function hydratePostsList(
  rawPosts: Array<Record<string, unknown>>,
  currentUserId: string,
  blockedSet: Set<string>,
): Promise<Post[]> {
  const visible = rawPosts.filter((p) => !blockedSet.has(String(p.user_id)));
  if (visible.length === 0) return [];

  const postIds = visible.map((p) => String(p.id));
  const authorIds = visible.map((p) => String(p.user_id));

  const [{ data: likesRows }, { data: commentRows }] = await Promise.all([
    supabase.from('post_likes').select('post_id, user_id').in('post_id', postIds),
    supabase
      .from('post_comments')
      .select('id, post_id, user_id, content, media_urls, created_at')
      .in('post_id', postIds)
      .order('created_at', { ascending: true }),
  ]);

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
    const summary = formatUserSummary(cAuthor);
    const pId = String(c.post_id);
    const arr = commentsByPost.get(pId) || [];
    arr.push({
      id: String(c.id),
      postId: pId,
      userId: cUserId,
      content: String(c.content || ''),
      mediaUrls: parseMediaUrls(null, c.media_urls),
      createdAt: Number(c.created_at),
      author: {
        id: summary.id,
        fullName: summary.fullName,
        nickname: summary.nickname,
        department: summary.department,
        level: summary.level,
        profilePhoto: summary.profilePhoto,
      },
    });
    commentsByPost.set(pId, arr);
  }

  const out: Post[] = [];
  for (const p of visible) {
    const uId = String(p.user_id);
    const authorRow = profilesMap.get(uId);
    if (!authorRow) continue;
    const authorSummary = formatUserSummary(authorRow);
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

    out.push({
      id: postId,
      userId: uId,
      type: p.type === 'photo' || p.type === 'video' ? p.type : 'text',
      caption,
      mediaUrl: mediaUrls[0] ?? mediaSingle ?? null,
      mediaUrls,
      createdAt: Number(p.created_at),
      likesCount: likesCountMap.get(postId) || 0,
      likedByMe: likedByMeSet.has(postId),
      commentsCount: postComments.length,
      comments: postComments,
      author: authorSummary,
    });
  }

  return out;
}

export async function handleFeedRoutes(
  method: string,
  path: string,
  _url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  // POSTS
  if (path === '/api/posts' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const { data, error } = await supabase
      .from('posts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(60);

    if (error) return errorResponse(error.message || 'Could not load feed.', 500);
    const posts = await hydratePostsList(
      Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [],
      auth.user.id,
      blockedSet,
    );
    return jsonResponse({ posts });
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

    return jsonResponse(
      {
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
      },
      201,
    );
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
    const { json } = await parseRequestBody(init);
    const caption = typeof json.caption === 'string' ? json.caption.trim() : '';

    const { data: post } = await supabase
      .from('posts')
      .select('id, user_id, type')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return errorResponse('Post not found.', 404);
    if (post.user_id !== auth.user.id) {
      return errorResponse('Only the post owner can edit this post.', 403);
    }
    if (post.type === 'text' && !caption) {
      return errorResponse('Text post cannot be empty.', 400);
    }
    if (caption.length > 2000) {
      return errorResponse('Post caption cannot exceed 2000 characters.', 400);
    }

    await supabase.from('posts').update({ caption, text: caption }).eq('id', postId);
    return jsonResponse({ ok: true, caption });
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
    if (post.user_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('You do not have permission to delete this post.', 403);
    }

    const { data: commentMediaRows } = await supabase
      .from('post_comments')
      .select('media_urls')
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
    if (Array.isArray(commentMediaRows)) {
      for (const cm of commentMediaRows as Array<{ media_urls?: unknown }>) {
        toDelete.push(...parseMediaUrls(null, cm.media_urls));
      }
    }
    void removeSupabaseStorageUrls(toDelete);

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

  const commentMatch = path.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (commentMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const postId = decodeURIComponent(commentMatch[1]);

    const { json, formData } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    const uploadedFiles = getFormFiles(formData, 'media');

    if (content.length > 500) {
      return errorResponse('Comment cannot exceed 500 characters.', 400);
    }
    if (!content && uploadedFiles.length === 0) {
      return errorResponse('Comment text or photo is required.', 400);
    }

    if (uploadedFiles.length > 0) {
      const check = validatePostMediaSelection('photo', uploadedFiles);
      if (check.ok === false) return errorResponse(check.error, 400);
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

    return jsonResponse(
      {
        comment: {
          id: commentId,
          postId,
          userId: user.id,
          content,
          mediaUrls,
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
        commentsCount: count ?? 1,
      },
      201,
    );
  }

  // 24-HOUR STATUSES
  if (path === '/api/statuses' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const now = Date.now();
    const blockedSet = await getBlockedUserIdsFor(currentUserId);

    // Opportunistic cleanup of expired statuses
    const { data: expired } = await supabase
      .from('statuses')
      .select('id, media_url')
      .lte('expires_at', now)
      .limit(50);
    if (Array.isArray(expired) && expired.length > 0) {
      const expIds = expired.map((e: { id: string }) => e.id);
      const expUrls = expired.map((e: { media_url: string }) => e.media_url);
      void Promise.allSettled([
        supabase.from('status_views').delete().in('status_id', expIds),
        supabase.from('statuses').delete().in('id', expIds),
        removeSupabaseStorageUrls(expUrls),
      ]);
    }

    const { data: statusRows } = await supabase
      .from('statuses')
      .select('*')
      .gt('expires_at', now)
      .order('created_at', { ascending: true })
      .limit(300);

    const rows = Array.isArray(statusRows)
      ? (statusRows as Array<Record<string, unknown>>).filter(
          (r) => !blockedSet.has(String(r.user_id)),
        )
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

    const viewsCountMap = new Map<string, number>();
    const viewedByMeSet = new Set<string>();
    if (Array.isArray(viewsRows)) {
      for (const v of viewsRows as Array<{ status_id: string; viewer_id: string }>) {
        viewsCountMap.set(v.status_id, (viewsCountMap.get(v.status_id) || 0) + 1);
        if (v.viewer_id === currentUserId) viewedByMeSet.add(v.status_id);
      }
    }

    const groupMap = new Map<string, UserStatusGroup>();
    for (const r of rows) {
      const uId = String(r.user_id);
      const prof = profilesMap.get(uId);
      if (!prof) continue;
      const stId = String(r.id);
      const isMine = uId === currentUserId;
      const viewedByMe = isMine ? true : viewedByMeSet.has(stId);
      const item = {
        id: stId,
        userId: uId,
        mediaType: (r.media_type === 'video' ? 'video' : 'photo') as 'photo' | 'video',
        mediaUrl: String(r.media_url),
        caption: String(r.caption || ''),
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
        viewedByMe,
        viewsCount: isMine ? viewsCountMap.get(stId) || 0 : 0,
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

  if (path === '/api/statuses' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const file = getFormFiles(formData, 'media')[0];
    const caption = typeof json.caption === 'string' ? json.caption.trim() : '';

    if (!file) {
      return errorResponse('Select a photo or short video for your status.', 400);
    }
    if (caption.length > 300) {
      return errorResponse('Status caption cannot exceed 300 characters.', 400);
    }

    let mediaType: 'photo' | 'video' | null = null;
    if (isImageMime(file.type)) mediaType = 'photo';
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

    let mediaUrl = '';
    try {
      mediaUrl = await uploadFileToSupabaseStorage('statuses', file);
    } catch (err) {
      return errorResponse(err instanceof Error ? err.message : 'Status upload failed.', 400);
    }

    const statusId = generateUuid();
    const createdAt = Date.now();
    const expiresAt = createdAt + STATUS_TTL_MS;

    const { error: insertErr } = await supabase.from('statuses').insert({
      id: statusId,
      user_id: auth.user.id,
      media_type: mediaType,
      media_url: mediaUrl,
      caption,
      created_at: createdAt,
      expires_at: expiresAt,
    });

    if (insertErr) {
      void removeSupabaseStorageUrls([mediaUrl]);
      return errorResponse(insertErr.message || 'Could not post status.', 500);
    }

    return jsonResponse(
      {
        status: {
          id: statusId,
          userId: auth.user.id,
          mediaType,
          mediaUrl,
          caption,
          createdAt,
          expiresAt,
          viewedByMe: true,
          viewsCount: 0,
        },
      },
      201,
    );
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

    if (row.user_id !== auth.user.id) {
      await supabase
        .from('status_views')
        .upsert(
          { status_id: statusId, viewer_id: auth.user.id, viewed_at: now },
          { onConflict: 'status_id,viewer_id' },
        );
    }
    return jsonResponse({ ok: true });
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
    if (row.user_id !== auth.user.id && !auth.user.isOwner) {
      return errorResponse('You cannot delete this status.', 403);
    }

    await Promise.all([
      supabase.from('status_views').delete().eq('status_id', statusId),
      supabase.from('statuses').delete().eq('id', statusId),
    ]);
    void removeSupabaseStorageUrls([row.media_url]);
    return jsonResponse({ ok: true });
  }

  return null;
}
