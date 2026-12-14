import {
  isValidDepartment,
  isValidLevel,
  isValidNickname,
  isValidPin,
} from '../../constants/kenpoly';
import {
  SUPABASE_URL,
  findProfileByNickname,
  hashPinWeb,
  isImageFile,
  isImageMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  verifyPinWeb,
} from '../supabase';
import {
  OWNER_BIO,
  applyArtistBadgeToUserSummary,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatPublicUser,
  formatUserSummary,
  getArtistBadgesMap,
  getAuthUserFromRequest,
  getBlockedUserIdsFor,
  getFormFiles,
  invalidateAuthCacheByUserId,
  isBlockedEitherWay,
  jsonResponse,
  notifyDepartmentMembersOnJoin,
  parseCreatedAtMs,
  parseRequestBody,
  type RawProfileRow,
} from './helpers';
import { hydratePostsList } from './feed';
import {
  ensureUserDepartmentMembershipStrict,
  getDepartmentMemberCountStrict,
  invalidateDeptGroupCaches,
} from './groups';

export async function handleSocialRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/users/search' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) return jsonResponse({ users: [] });

    const blockedSet = await getBlockedUserIdsFor(auth.user.id);
    const [{ data }, badgeMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner')
        .limit(400),
      getArtistBadgesMap(),
    ]);

    const users = (Array.isArray(data) ? (data as RawProfileRow[]) : [])
      .filter((r) => !blockedSet.has(r.id))
      .filter((r) => {
        const fn = (r.full_name || r.nickname || '').toLowerCase();
        const nn = (r.nickname || '').toLowerCase();
        const dp = (r.department || '').toLowerCase();
        const sk = (badgeMap.get(r.id)?.skill || '').toLowerCase();
        return fn.includes(q) || nn.includes(q) || dp.includes(q) || sk.includes(q);
      })
      .sort((a, b) =>
        (a.full_name || a.nickname || '').localeCompare(b.full_name || b.nickname || ''),
      )
      .slice(0, 30)
      .map((r) => applyArtistBadgeToUserSummary(formatUserSummary(r), badgeMap));

    return jsonResponse({ users });
  }

  if (path === '/api/explore' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const blockedSet = await getBlockedUserIdsFor(auth.user.id);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : 10;

    const [{ data: usersRows }, { data: postRows }, badgeMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, created_at')
        .order('created_at', { ascending: false })
        .limit(limit + 8),
      supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .order('created_at', { ascending: false })
        .limit(limit + 4),
      getArtistBadgesMap(),
    ]);

    const users = (Array.isArray(usersRows) ? (usersRows as RawProfileRow[]) : [])
      .filter((u) => !blockedSet.has(u.id))
      .slice(0, limit)
      .map((u) => applyArtistBadgeToUserSummary(formatUserSummary(u), badgeMap));

    const posts = (
      await hydratePostsList(
        Array.isArray(postRows) ? (postRows as Array<Record<string, unknown>>) : [],
        auth.user.id,
        blockedSet,
      )
    ).slice(0, limit);

    return jsonResponse({ users, posts });
  }

  const userProfileMatch = path.match(/^\/api\/users\/([^/]+)$/);
  if (userProfileMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const targetId = decodeURIComponent(userProfileMatch[1]);

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 20) : 10;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const postsOnly = url.searchParams.get('postsOnly') === '1';

    if (postsOnly) {
      if (targetId !== currentUserId && (await isBlockedEitherWay(currentUserId, targetId))) {
        return errorResponse('You cannot view this profile.', 403);
      }
      const blockedSet = await getBlockedUserIdsFor(currentUserId);
      const { data: targetPosts } = await supabase
        .from('posts')
        .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
        .eq('user_id', targetId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit);

      const rawList = Array.isArray(targetPosts) ? (targetPosts as Array<Record<string, unknown>>) : [];
      const hasMorePosts = rawList.length > limit;
      const pageList = hasMorePosts ? rawList.slice(0, limit) : rawList;
      const posts = await hydratePostsList(pageList, currentUserId, blockedSet);
      return jsonResponse({ posts, hasMorePosts });
    }

    const { data: targetRow } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', targetId)
      .maybeSingle();

    if (!targetRow) return errorResponse('User not found.', 404);
    const target = targetRow as RawProfileRow;

    if (targetId !== currentUserId) {
      const { data: blockedMe } = await supabase
        .from('blocks')
        .select('blocker_id')
        .eq('blocker_id', targetId)
        .eq('blocked_id', currentUserId)
        .maybeSingle();
      if (blockedMe) {
        return errorResponse('You cannot view this profile.', 403);
      }
    }

    let isBlockedByMe = false;
    if (targetId !== currentUserId) {
      const { data: myBlock } = await supabase
        .from('blocks')
        .select('blocker_id')
        .eq('blocker_id', currentUserId)
        .eq('blocked_id', targetId)
        .maybeSingle();
      isBlockedByMe = Boolean(myBlock);
    }

    const [
      { count: postsCount },
      { count: followersCount },
      { count: followingCount },
      { data: followCheck },
      departmentMemberCount,
      blockedSet,
      targetPostsRes,
    ] = await Promise.all([
      supabase.from('posts').select('id', { head: true, count: 'exact' }).eq('user_id', targetId),
      supabase
        .from('follows')
        .select('follower_id', { head: true, count: 'exact' })
        .eq('following_id', targetId),
      supabase
        .from('follows')
        .select('following_id', { head: true, count: 'exact' })
        .eq('follower_id', targetId),
      supabase
        .from('follows')
        .select('follower_id')
        .eq('follower_id', currentUserId)
        .eq('following_id', targetId)
        .maybeSingle(),
      getDepartmentMemberCountStrict(target.department, target.level),
      getBlockedUserIdsFor(currentUserId),
      isBlockedByMe
        ? Promise.resolve({ data: [] as Array<Record<string, unknown>> })
        : supabase
            .from('posts')
            .select('id, user_id, type, text, caption, image_url, video_url, media_urls, created_at')
            .eq('user_id', targetId)
            .order('created_at', { ascending: false })
            .range(offset, offset + limit),
    ]);

    const rawPosts = Array.isArray(targetPostsRes.data)
      ? (targetPostsRes.data as Array<Record<string, unknown>>)
      : [];
    const hasMorePosts = rawPosts.length > limit;
    const pagePosts = hasMorePosts ? rawPosts.slice(0, limit) : rawPosts;
    const posts = isBlockedByMe
      ? []
      : await hydratePostsList(pagePosts, currentUserId, blockedSet);

    const [summaryBase, badgeMap] = await Promise.all([
      Promise.resolve(formatUserSummary(target)),
      getArtistBadgesMap(),
    ]);
    const summary = applyArtistBadgeToUserSummary(summaryBase, badgeMap);
    return jsonResponse({
      profile: {
        ...summary,
        bio: summary.isOwner ? OWNER_BIO : typeof target.bio === 'string' ? target.bio : '',
        postsCount: postsCount ?? 0,
        followersCount: followersCount ?? 0,
        followingCount: followingCount ?? 0,
        isFollowing: Boolean(followCheck),
        isBlockedByMe,
        departmentMemberCount,
        createdAt: parseCreatedAtMs(target.created_at),
      },
      posts,
      hasMorePosts,
    });
  }

  const followersMatch = path.match(/^\/api\/users\/([^/]+)\/followers$/);
  if (followersMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(followersMatch[1]);
    if (targetId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetId))) {
      return errorResponse('Unavailable.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [blockedSet, { data: followRows }] = await Promise.all([
      getBlockedUserIdsFor(auth.user.id),
      supabase
        .from('follows')
        .select('follower_id')
        .eq('following_id', targetId)
        .order('created_at', { ascending: false }),
    ]);

    const filteredIds = (Array.isArray(followRows) ? (followRows as Array<{ follower_id: string }>) : [])
      .map((r) => r.follower_id)
      .filter((id) => !blockedSet.has(id));
    const pagedIds = filteredIds.slice(offset, offset + limit);
    const hasMore = offset + pagedIds.length < filteredIds.length;

    const profilesMap = await fetchProfilesMap(pagedIds);
    const users = pagedIds
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);

    return jsonResponse({ users, hasMore });
  }

  const followingMatch = path.match(/^\/api\/users\/([^/]+)\/following$/);
  if (followingMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(followingMatch[1]);
    if (targetId !== auth.user.id && (await isBlockedEitherWay(auth.user.id, targetId))) {
      return errorResponse('Unavailable.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const [blockedSet, { data: followRows }] = await Promise.all([
      getBlockedUserIdsFor(auth.user.id),
      supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', targetId)
        .order('created_at', { ascending: false }),
    ]);

    const filteredIds = (Array.isArray(followRows) ? (followRows as Array<{ following_id: string }>) : [])
      .map((r) => r.following_id)
      .filter((id) => !blockedSet.has(id));
    const pagedIds = filteredIds.slice(offset, offset + limit);
    const hasMore = offset + pagedIds.length < filteredIds.length;

    const profilesMap = await fetchProfilesMap(pagedIds);
    const users = pagedIds
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);

    return jsonResponse({ users, hasMore });
  }

  const followToggleMatch = path.match(/^\/api\/users\/([^/]+)\/follow$/);
  if (followToggleMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const currentUserId = auth.user.id;
    const targetId = decodeURIComponent(followToggleMatch[1]);

    if (targetId === currentUserId) return errorResponse('You cannot follow yourself.', 400);

    const { data: targetExists } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', targetId)
      .maybeSingle();
    if (!targetExists) return errorResponse('User not found.', 404);
    if (await isBlockedEitherWay(currentUserId, targetId)) {
      return errorResponse('Cannot follow a blocked user.', 403);
    }

    const { data: existing } = await supabase
      .from('follows')
      .select('follower_id')
      .eq('follower_id', currentUserId)
      .eq('following_id', targetId)
      .maybeSingle();

    let following = false;
    if (existing) {
      await supabase
        .from('follows')
        .delete()
        .eq('follower_id', currentUserId)
        .eq('following_id', targetId);
      following = false;
    } else {
      await supabase.from('follows').insert({
        follower_id: currentUserId,
        following_id: targetId,
        created_at: Date.now(),
      });
      following = true;
      void createNotification({
        userId: targetId,
        actorId: currentUserId,
        type: 'follow',
        entityId: currentUserId,
        messageText: 'started following you',
      });
    }

    const { count } = await supabase
      .from('follows')
      .select('follower_id', { head: true, count: 'exact' })
      .eq('following_id', targetId);

    return jsonResponse({ following, followersCount: count ?? 0 });
  }

  if (path === '/api/blocks' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { data: rows } = await supabase
      .from('blocks')
      .select('blocked_id')
      .eq('blocker_id', auth.user.id)
      .order('created_at', { ascending: false });

    const ids = (Array.isArray(rows) ? (rows as Array<{ blocked_id: string }>) : []).map(
      (r) => r.blocked_id,
    );
    const profilesMap = await fetchProfilesMap(ids);
    const users = ids
      .map((id) => profilesMap.get(id))
      .filter((p): p is RawProfileRow => Boolean(p))
      .map(formatUserSummary);
    return jsonResponse({ users });
  }

  const blockMatch = path.match(/^\/api\/users\/([^/]+)\/block$/);
  if (blockMatch && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(blockMatch[1]);
    if (targetId === auth.user.id) return errorResponse('You cannot block yourself.', 400);

    const { data: targetExists } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', targetId)
      .maybeSingle();
    if (!targetExists) return errorResponse('User not found.', 404);

    await Promise.all([
      supabase
        .from('blocks')
        .upsert(
          { blocker_id: auth.user.id, blocked_id: targetId, created_at: Date.now() },
          { onConflict: 'blocker_id,blocked_id' },
        ),
      supabase
        .from('follows')
        .delete()
        .or(
          `and(follower_id.eq.${auth.user.id},following_id.eq.${targetId}),and(follower_id.eq.${targetId},following_id.eq.${auth.user.id})`,
        ),
    ]);
    return jsonResponse({ blocked: true });
  }

  if (blockMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const targetId = decodeURIComponent(blockMatch[1]);
    await supabase
      .from('blocks')
      .delete()
      .eq('blocker_id', auth.user.id)
      .eq('blocked_id', targetId);
    return jsonResponse({ blocked: false });
  }

  if (path === '/api/profile/photo' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json, formData } = await parseRequestBody(init);
    const file = getFormFiles(formData, 'profilePhoto')[0];
    const providedUrl =
      typeof json.profilePhotoUrl === 'string' &&
      json.profilePhotoUrl.startsWith(`${SUPABASE_URL}/storage/v1/object/public/avatars/`)
        ? json.profilePhotoUrl.trim()
        : '';

    let newPhotoUrl = '';
    if (providedUrl) {
      newPhotoUrl = providedUrl;
    } else if (file && (isImageFile(file) || isImageMime(file.type))) {
      try {
        newPhotoUrl = await uploadFileToSupabaseStorage('avatars', file);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Photo upload failed.', 400);
      }
    } else {
      return errorResponse('Please select a valid photo to upload.', 400);
    }

    const oldPhotoUrl = auth.user.profilePhoto;
    const { data: updated, error } = await supabase
      .from('profiles')
      .update({ profile_picture_url: newPhotoUrl })
      .eq('id', auth.user.id)
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      void removeSupabaseStorageUrls([newPhotoUrl]);
      return errorResponse(error?.message || 'Could not update photo.', 500);
    }

    if (oldPhotoUrl && oldPhotoUrl !== newPhotoUrl) {
      void removeSupabaseStorageUrls([oldPhotoUrl]);
    }

    invalidateAuthCacheByUserId(auth.user.id);
    return jsonResponse({
      profilePhoto: newPhotoUrl,
      user: formatPublicUser(updated as RawProfileRow),
    });
  }

  if (path === '/api/profile/exit-department' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);

    await supabase.from('department_group_members').delete().eq('user_id', auth.user.id);
    const { data: updated, error } = await supabase
      .from('profiles')
      .update({ department_unlocked: true })
      .eq('id', auth.user.id)
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      return errorResponse(error?.message || 'Could not exit department.', 500);
    }

    const formatted = formatPublicUser(updated as RawProfileRow);
    invalidateAuthCacheByUserId(auth.user.id);
    invalidateDeptGroupCaches(auth.user.id, formatted.department, formatted.level);
    const departmentMemberCount = await getDepartmentMemberCountStrict(
      formatted.department,
      formatted.level,
    );

    return jsonResponse({
      user: formatted,
      departmentMemberCount,
    });
  }

  if (path === '/api/profile' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const { json, formData } = await parseRequestBody(init);
    const photoFile = getFormFiles(formData, 'profilePhoto')[0];

    const fullName = typeof json.fullName === 'string' ? json.fullName.trim() : user.fullName;
    const nicknameRaw = typeof json.nickname === 'string' ? json.nickname.trim() : user.nickname;
    const department = typeof json.department === 'string' ? json.department : user.department;
    const level = typeof json.level === 'string' ? json.level : user.level;
    const bioRaw = typeof json.bio === 'string' ? json.bio.trim() : user.bio;

    const oldPin = typeof json.oldPin === 'string' ? json.oldPin : '';
    const newPin = typeof json.newPin === 'string' ? json.newPin : '';
    const confirmNewPin = typeof json.confirmNewPin === 'string' ? json.confirmNewPin : '';

    if (fullName.length < 2 || fullName.length > 80) {
      return errorResponse('Full Name must be 2 to 80 characters.', 400);
    }
    if (/\s/.test(nicknameRaw)) {
      return errorResponse('Nickname cannot contain spaces.', 400);
    }
    if (!isValidNickname(nicknameRaw)) {
      return errorResponse(
        'Nickname must be 2–30 characters using only letters, numbers, underscores, dots, or hyphens.',
        400,
      );
    }

    const dupLookup = await findProfileByNickname(nicknameRaw);
    if (dupLookup.profile && dupLookup.profile.id !== user.id) {
      return errorResponse('Nickname is already taken. Please choose another.', 409);
    }

    if (bioRaw.length > 300) {
      return errorResponse('Bio cannot exceed 300 characters.', 400);
    }

    const isChangingDeptOrLevel = department !== user.department || level !== user.level;
    if (isChangingDeptOrLevel && !user.departmentUnlocked) {
      return errorResponse('You must exit your current department and level before changing them.', 400);
    }
    if (!isValidDepartment(department)) {
      return errorResponse('Please select a valid department.', 400);
    }
    if (!isValidLevel(level)) {
      return errorResponse('Please select a valid level.', 400);
    }

    let nextPinStored = String(auth.profileRow.pin || '');
    const wantsPinChange = Boolean(oldPin || newPin || confirmNewPin);
    if (wantsPinChange) {
      if (!oldPin || !newPin || !confirmNewPin) {
        return errorResponse('Enter old PIN, new PIN, and confirm new PIN.', 400);
      }
      if (!isValidPin(oldPin) || !(await verifyPinWeb(oldPin, nextPinStored))) {
        return errorResponse('Old PIN is incorrect.', 400);
      }
      if (!isValidPin(newPin)) {
        return errorResponse('New PIN must be at least 6 digits.', 400);
      }
      if (newPin !== confirmNewPin) {
        return errorResponse('New PINs do not match.', 400);
      }
      nextPinStored = await hashPinWeb(newPin);
    }

    const providedPhotoUrl =
      typeof json.profilePhotoUrl === 'string' &&
      json.profilePhotoUrl.startsWith(`${SUPABASE_URL}/storage/v1/object/public/avatars/`)
        ? json.profilePhotoUrl.trim()
        : '';

    let nextPhotoUrl = user.profilePhoto;
    const photoUpdated = Boolean(photoFile || providedPhotoUrl);
    if (providedPhotoUrl) {
      nextPhotoUrl = providedPhotoUrl;
    } else if (photoFile) {
      if (!isImageFile(photoFile) && !isImageMime(photoFile.type)) {
        return errorResponse('Profile photo must be a JPG, PNG, WebP, or GIF image.', 400);
      }
      try {
        nextPhotoUrl = await uploadFileToSupabaseStorage('avatars', photoFile);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Photo upload failed.', 400);
      }
    }

    const finalBio = user.isOwner ? OWNER_BIO : bioRaw;
    const { data: updated, error: updErr } = await supabase
      .from('profiles')
      .update({
        full_name: fullName,
        nickname: nicknameRaw,
        department,
        level,
        bio: finalBio,
        department_unlocked: false,
        pin: nextPinStored,
        profile_picture_url: nextPhotoUrl,
      })
      .eq('id', user.id)
      .select('*')
      .maybeSingle();

    if (updErr || !updated) {
      if (photoUpdated && nextPhotoUrl && nextPhotoUrl !== user.profilePhoto) {
        void removeSupabaseStorageUrls([nextPhotoUrl]);
      }
      return errorResponse(updErr?.message || 'Could not save profile.', 409);
    }

    if (photoUpdated && user.profilePhoto && user.profilePhoto !== nextPhotoUrl) {
      void removeSupabaseStorageUrls([user.profilePhoto]);
    }

    const formatted = formatPublicUser(updated as RawProfileRow);
    invalidateAuthCacheByUserId(user.id);
    invalidateDeptGroupCaches(user.id, user.department, user.level);
    invalidateDeptGroupCaches(user.id, department, level);
    const wasUnlocked = user.departmentUnlocked;
    await ensureUserDepartmentMembershipStrict(formatted);
    if (wasUnlocked) {
      void notifyDepartmentMembersOnJoin({ department, level, joiningUserId: user.id });
    }

    const departmentMemberCount = await getDepartmentMemberCountStrict(department, level);
    return jsonResponse({
      user: formatted,
      departmentMemberCount,
    });
  }

  if (path === '/api/profile/theme' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json } = await parseRequestBody(init);
    const theme = json.theme === 'dark' ? 'dark' : json.theme === 'light' ? 'light' : null;
    if (!theme) return errorResponse('Invalid theme.', 400);
    await supabase.from('profiles').update({ theme }).eq('id', auth.user.id);
    invalidateAuthCacheByUserId(auth.user.id);
    return jsonResponse({ theme });
  }

  return null;
}
