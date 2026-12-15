import { isValidDepartment, isValidLevel } from '../../constants/kenpoly';
import type {
  CallMessageMeta,
  CallMessageStatus,
  ChatMessageType,
  MessageReplyPreview,
  User,
} from '../../types';
import {
  generateUuid,
  isImageMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  MSG_META_KEY,
  ONLINE_WINDOW_MS,
  applyArtistBadgeToUserSummary,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getArtistBadgesMap,
  getAuthUserFromRequest,
  getFormFiles,
  jsonResponse,
  makeDefaultGroupDescription,
  makeGroupKey,
  makeGroupName,
  parseMediaUrls,
  parseRequestBody,
  setMetaStoreJson,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';
import { formatCallLogMessageContent, getMsgMetaStore } from './messaging';

const DEPT_GROUP_CACHE_TTL_MS = 60_000;

const deptCountCache = new Map<string, { count: number; cachedAt: number }>();
const deptMembershipCache = new Map<
  string,
  {
    department: string;
    level: string;
    unlocked: boolean;
    notificationsMuted: boolean;
    cachedAt: number;
  }
>();
const groupMetaCache = new Map<
  string,
  {
    groupKey: string;
    name: string;
    description: string;
    groupPhoto: string | null;
    cachedAt: number;
  }
>();

export function invalidateDeptGroupCaches(userId?: string, department?: string, level?: string): void {
  if (userId) deptMembershipCache.delete(userId);
  if (department && level) {
    const key = makeGroupKey(department, level);
    deptCountCache.delete(key);
    groupMetaCache.delete(key);
  }
}

export async function getDepartmentMemberCountStrict(
  department: string,
  level: string,
): Promise<number> {
  if (!isValidDepartment(department) || !isValidLevel(level)) return 0;
  const key = makeGroupKey(department, level);
  const cached = deptCountCache.get(key);
  const now = Date.now();
  if (cached && now - cached.cachedAt < DEPT_GROUP_CACHE_TTL_MS) {
    return cached.count;
  }

  const { count } = await supabase
    .from('profiles')
    .select('id', { head: true, count: 'exact' })
    .eq('department', department)
    .eq('level', level)
    .eq('department_unlocked', false);
  const finalCount = typeof count === 'number' ? count : 0;
  deptCountCache.set(key, { count: finalCount, cachedAt: now });
  return finalCount;
}

export async function ensureUserDepartmentMembershipStrict(user: User): Promise<{
  department: string;
  level: string;
  notificationsMuted: boolean;
} | null> {
  const now = Date.now();
  const cachedMem = deptMembershipCache.get(user.id);
  if (
    cachedMem &&
    now - cachedMem.cachedAt < DEPT_GROUP_CACHE_TTL_MS &&
    cachedMem.unlocked === Boolean(user.departmentUnlocked) &&
    cachedMem.department === user.department &&
    cachedMem.level === user.level
  ) {
    if (cachedMem.unlocked) return null;
    return {
      department: cachedMem.department,
      level: cachedMem.level,
      notificationsMuted: cachedMem.notificationsMuted,
    };
  }

  if (user.departmentUnlocked) {
    await supabase.from('department_group_members').delete().eq('user_id', user.id);
    deptMembershipCache.set(user.id, {
      department: user.department,
      level: user.level,
      unlocked: true,
      notificationsMuted: false,
      cachedAt: now,
    });
    return null;
  }
  if (!isValidDepartment(user.department) || !isValidLevel(user.level)) {
    return null;
  }

  const groupKey = makeGroupKey(user.department, user.level);
  const [{ data: existing }, { data: groupMeta }] = await Promise.all([
    supabase
      .from('department_group_members')
      .select('user_id, department, level, notifications_muted')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('department_level_groups')
      .select('group_key')
      .eq('group_key', groupKey)
      .maybeSingle(),
  ]);

  let muted = false;
  if (
    !existing ||
    existing.department !== user.department ||
    existing.level !== user.level
  ) {
    muted =
      Boolean(existing?.notifications_muted) &&
      existing?.department === user.department &&
      existing?.level === user.level;
    await supabase.from('department_group_members').upsert(
      {
        user_id: user.id,
        department: user.department,
        level: user.level,
        notifications_muted: muted,
        joined_at: now,
      },
      { onConflict: 'user_id' },
    );
    deptCountCache.delete(groupKey);
  } else {
    muted = Boolean(existing.notifications_muted);
  }

  if (!groupMeta) {
    const memberCount = await getDepartmentMemberCountStrict(user.department, user.level);
    await supabase.from('department_level_groups').upsert(
      {
        group_key: groupKey,
        department: user.department,
        level: user.level,
        name: makeGroupName(user.department, user.level),
        description: makeDefaultGroupDescription(user.department, user.level),
        group_photo: null,
        member_count: memberCount,
      },
      { onConflict: 'group_key' },
    );
  }

  deptMembershipCache.set(user.id, {
    department: user.department,
    level: user.level,
    unlocked: false,
    notificationsMuted: muted,
    cachedAt: now,
  });

  return {
    department: user.department,
    level: user.level,
    notificationsMuted: muted,
  };
}

async function getGroupMetaRow(department: string, level: string) {
  const groupKey = makeGroupKey(department, level);
  const now = Date.now();
  const cached = groupMetaCache.get(groupKey);
  if (cached && now - cached.cachedAt < DEPT_GROUP_CACHE_TTL_MS) {
    return {
      groupKey: cached.groupKey,
      name: cached.name,
      description: cached.description,
      groupPhoto: cached.groupPhoto,
    };
  }

  const { data } = await supabase
    .from('department_level_groups')
    .select('*')
    .eq('group_key', groupKey)
    .maybeSingle();
  const meta = {
    groupKey,
    name: makeGroupName(department, level),
    description:
      typeof data?.description === 'string' && data.description.trim()
        ? data.description.trim()
        : makeDefaultGroupDescription(department, level),
    groupPhoto: typeof data?.group_photo === 'string' && data.group_photo ? data.group_photo : null,
  };
  groupMetaCache.set(groupKey, { ...meta, cachedAt: now });
  return meta;
}

async function getStrictMembersList(department: string, level: string) {
  const [{ data: profileRows }, { data: membershipRows }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, nickname, department, level, profile_picture_url, is_owner, last_seen_at, created_at')
      .eq('department', department)
      .eq('level', level)
      .eq('department_unlocked', false)
      .limit(500),
    supabase
      .from('department_group_members')
      .select('user_id, joined_at')
      .eq('department', department)
      .eq('level', level)
      .limit(500),
  ]);

  const joinedAtMap = new Map<string, number>();
  if (Array.isArray(membershipRows)) {
    for (const m of membershipRows as Array<{ user_id: string; joined_at: number }>) {
      joinedAtMap.set(m.user_id, Number(m.joined_at || 0));
    }
  }

  const now = Date.now();
  const list = (Array.isArray(profileRows) ? (profileRows as RawProfileRow[]) : []).map((r) => {
    const lastSeenAt = Number(r.last_seen_at || 0);
    return {
      ...formatUserSummary(r),
      lastSeenAt,
      isOnline: lastSeenAt > 0 && now - lastSeenAt <= ONLINE_WINDOW_MS,
      joinedAt: joinedAtMap.get(r.id) ?? 0,
    };
  });

  list.sort((a, b) => a.joinedAt - b.joinedAt);
  return list;
}

export async function handleGroupsRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/department-group' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const membership = await ensureUserDepartmentMembershipStrict(user);
    const meta = await getGroupMetaRow(user.department, user.level);
    const memberCount = await getDepartmentMemberCountStrict(user.department, user.level);

    if (!membership || user.departmentUnlocked) {
      return jsonResponse({
        group: {
          groupKey: meta.groupKey,
          name: meta.name,
          department: user.department,
          level: user.level,
          description: meta.description,
          groupPhoto: meta.groupPhoto,
          memberCount,
          isMember: false,
          lastMessage: null,
        },
      });
    }

    const [{ data: lastRows }, msgMeta] = await Promise.all([
      supabase
        .from('group_messages')
        .select('*')
        .eq('group_key', meta.groupKey)
        .order('created_at', { ascending: false })
        .limit(1),
      getMsgMetaStore(),
    ]);

    let lastMessage = null;
    if (Array.isArray(lastRows) && lastRows[0]) {
      const r = lastRows[0] as Record<string, unknown>;
      const senderId = String(r.sender_id);
      const profilesMap = await fetchProfilesMap([senderId]);
      const senderProfile = profilesMap.get(senderId);
      if (senderProfile) {
        const mId = String(r.id);
        const mMeta = msgMeta.group[mId] || {};
        const isDeleted = Boolean(mMeta.isDeleted);
        const mediaUrls = isDeleted
          ? []
          : parseMediaUrls(typeof r.media_url === 'string' ? r.media_url : null, r.media_urls);
        lastMessage = {
          id: mId,
          groupKey: String(r.group_key),
          senderId,
          type: isDeleted ? 'text' : String(r.type || 'text'),
          content: isDeleted ? 'This message was deleted' : String(r.content || ''),
          mediaUrl: isDeleted ? null : mediaUrls[0] ?? (typeof r.media_url === 'string' ? r.media_url : null),
          mediaUrls,
          durationSeconds: isDeleted
            ? null
            : r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
          editedAt: isDeleted ? null : mMeta.editedAt ?? null,
          isDeleted,
          createdAt: Number(r.created_at),
          sender: formatUserSummary(senderProfile),
        };
      }
    }

    return jsonResponse({
      group: {
        groupKey: meta.groupKey,
        name: meta.name,
        department: membership.department,
        level: membership.level,
        description: meta.description,
        groupPhoto: meta.groupPhoto,
        memberCount,
        isMember: true,
        lastMessage,
      },
    });
  }

  if (path === '/api/department-group/info' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse('Only active members of this departmental group can view Group Info.', 403);
    }

    const rawMembersLimit = Number(url.searchParams.get('membersLimit'));
    const membersLimit =
      Number.isFinite(rawMembersLimit) && rawMembersLimit > 0
        ? Math.min(Math.floor(rawMembersLimit), 40)
        : 20;
    const rawMembersOffset = Number(url.searchParams.get('membersOffset'));
    const membersOffset =
      Number.isFinite(rawMembersOffset) && rawMembersOffset >= 0
        ? Math.floor(rawMembersOffset)
        : 0;

    const meta = await getGroupMetaRow(membership.department, membership.level);
    const [allMembers, { data: msgRows }] = await Promise.all([
      getStrictMembersList(membership.department, membership.level),
      supabase
        .from('group_messages')
        .select('id, type, content, media_url, media_urls, sender_id, created_at')
        .eq('group_key', meta.groupKey)
        .in('type', ['photo', 'video'])
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    const totalMembers = allMembers.length;
    const pagedMembers = allMembers.slice(membersOffset, membersOffset + membersLimit);
    const hasMoreMembers = membersOffset + pagedMembers.length < totalMembers;

    const mediaRows = Array.isArray(msgRows) ? (msgRows as Array<Record<string, unknown>>) : [];
    const senderIds = mediaRows.map((m) => String(m.sender_id));
    const profilesMap = await fetchProfilesMap(senderIds);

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
      const senderId = String(m.sender_id);
      const sender = profilesMap.get(senderId);
      if (!sender) continue;
      const summary = formatUserSummary(sender);
      const urls = parseMediaUrls(
        typeof m.media_url === 'string' ? m.media_url : null,
        m.media_urls,
      );
      urls.forEach((mediaUrl, idx) => {
        sharedMedia.push({
          id: `${String(m.id)}-${idx}`,
          type: m.type === 'video' ? 'video' : 'photo',
          content: String(m.content || ''),
          mediaUrl,
          createdAt: Number(m.created_at),
          senderId,
          senderName: summary.fullName,
          senderNickname: summary.nickname,
        });
      });
    }

    return jsonResponse({
      group: {
        groupKey: meta.groupKey,
        name: meta.name,
        department: membership.department,
        level: membership.level,
        description: meta.description,
        groupPhoto: meta.groupPhoto,
        memberCount: totalMembers,
        isMember: true,
        notificationsMuted: membership.notificationsMuted,
      },
      members: pagedMembers.map(({ joinedAt: _j, ...m }) => m),
      hasMoreMembers,
      totalMembers,
      sharedMedia,
    });
  }

  if (path === '/api/department-group/info' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;

    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse('Only active group members can update this group.', 403);
    }
    if (!user.isOwner) {
      return errorResponse('Only the App Owner can update Group Info.', 403);
    }

    const { json, formData } = await parseRequestBody(init);
    const files = getFormFiles(formData, 'groupPhoto');
    const photoFile = files[0];
    if (photoFile && !isImageMime(photoFile.type)) {
      return errorResponse('Group photo must be a JPG, PNG, WebP, or GIF image.', 400);
    }

    const meta = await getGroupMetaRow(membership.department, membership.level);
    const hasDescription = typeof json.description === 'string';
    const nextDescription = hasDescription
      ? (json.description as string).trim()
      : meta.description;

    if (nextDescription.length > 300) {
      return errorResponse('Group description cannot exceed 300 characters.', 400);
    }

    let nextPhoto = meta.groupPhoto;
    if (photoFile) {
      try {
        nextPhoto = await uploadFileToSupabaseStorage('avatars', photoFile);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Photo upload failed.', 400);
      }
    }

    const memberCount = await getDepartmentMemberCountStrict(membership.department, membership.level);
    await supabase.from('department_level_groups').upsert(
      {
        group_key: meta.groupKey,
        department: membership.department,
        level: membership.level,
        name: meta.name,
        description: nextDescription,
        group_photo: nextPhoto,
        member_count: memberCount,
      },
      { onConflict: 'group_key' },
    );

    invalidateDeptGroupCaches(user.id, membership.department, membership.level);

    if (photoFile && meta.groupPhoto && meta.groupPhoto !== nextPhoto) {
      void removeSupabaseStorageUrls([meta.groupPhoto]);
    }

    return jsonResponse({
      description: nextDescription,
      groupPhoto: nextPhoto,
    });
  }

  if (path === '/api/department-group/mute' && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active group members can change notification settings.', 403);
    }
    const { json } = await parseRequestBody(init);
    const muted = json.muted === true;

    await supabase
      .from('department_group_members')
      .update({ notifications_muted: muted })
      .eq('user_id', auth.user.id);

    invalidateDeptGroupCaches(auth.user.id);
    return jsonResponse({ notificationsMuted: muted });
  }

  if (path === '/api/department-group/search' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active members can search in this group.', 403);
    }

    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!q) return jsonResponse({ messages: [], members: [] });

    const groupKey = makeGroupKey(membership.department, membership.level);
    const [allMembers, { data: msgRows }, msgMeta] = await Promise.all([
      getStrictMembersList(membership.department, membership.level),
      supabase
        .from('group_messages')
        .select('id, type, content, media_url, sender_id, created_at')
        .eq('group_key', groupKey)
        .order('created_at', { ascending: false })
        .limit(200),
      getMsgMetaStore(),
    ]);

    const matchingMembers = allMembers
      .filter(
        (m) =>
          m.fullName.toLowerCase().includes(q) || m.nickname.toLowerCase().includes(q),
      )
      .slice(0, 25);

    const matchingMsgs = (Array.isArray(msgRows) ? (msgRows as Array<Record<string, unknown>>) : [])
      .filter((m) => !msgMeta.group[String(m.id)]?.isDeleted)
      .filter((m) => String(m.content || '').toLowerCase().includes(q))
      .slice(0, 40);

    const profilesMap = await fetchProfilesMap(matchingMsgs.map((m) => String(m.sender_id)));

    const messages = matchingMsgs
      .map((m) => {
        const sender = profilesMap.get(String(m.sender_id));
        if (!sender) return null;
        const summary = formatUserSummary(sender);
        return {
          id: String(m.id),
          type: String(m.type || 'text'),
          content: String(m.content || ''),
          mediaUrl: typeof m.media_url === 'string' ? m.media_url : null,
          createdAt: Number(m.created_at),
          senderId: summary.id,
          senderName: summary.fullName,
          senderNickname: summary.nickname,
          senderPhoto: summary.profilePhoto,
        };
      })
      .filter(Boolean);

    return jsonResponse({
      messages,
      members: matchingMembers.map(({ joinedAt: _j, lastSeenAt: _l, isOnline: _o, ...m }) => m),
    });
  }

  if (path === '/api/department-group/call-targets' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active members of this departmental group can start a call.', 403);
    }

    const groupKey = makeGroupKey(membership.department, membership.level);
    const groupName = makeGroupName(membership.department, membership.level);
    const allMembers = await getStrictMembersList(membership.department, membership.level);
    const otherMembers = allMembers
      .filter((m) => m.id !== auth.user.id)
      .map(({ joinedAt: _j, ...m }) => m);

    return jsonResponse({
      groupKey,
      groupName,
      totalMembers: allMembers.length,
      members: otherMembers,
      memberIds: otherMembers.map((m) => m.id),
    });
  }

  if (path === '/api/department-group/members' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active members of this departmental group can view members.', 403);
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 40) : 20;
    const rawOffset = Number(url.searchParams.get('offset'));
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const allMembers = await getStrictMembersList(membership.department, membership.level);
    const paged = allMembers.slice(offset, offset + limit);
    const hasMore = offset + paged.length < allMembers.length;

    return jsonResponse({
      members: paged.map(({ joinedAt: _j, lastSeenAt: _l, ...m }) => m),
      hasMore,
      total: allMembers.length,
    });
  }

  if (path === '/api/department-group/messages' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse(
        'Only members of this department and level can view and chat in this group.',
        403,
      );
    }

    const groupKey = makeGroupKey(membership.department, membership.level);
    const requestedKey = (url.searchParams.get('groupKey') || '').trim();
    if (requestedKey && requestedKey !== groupKey) {
      return errorResponse(
        'You can only view and chat in your own department and level group.',
        403,
      );
    }

    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 50) : 30;
    const rawBefore = Number(url.searchParams.get('before'));
    const before = Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : null;

    let msgQuery = supabase
      .from('group_messages')
      .select('id, group_key, sender_id, type, content, media_url, media_urls, duration_seconds, created_at')
      .eq('group_key', groupKey)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (before !== null) {
      msgQuery = msgQuery.lt('created_at', before);
    }

    const [meta, memberCount, { data: msgRows }, msgMeta, badgeMap] = await Promise.all([
      getGroupMetaRow(membership.department, membership.level),
      getDepartmentMemberCountStrict(membership.department, membership.level),
      msgQuery,
      getMsgMetaStore(),
      getArtistBadgesMap(),
    ]);

    const rawDesc = Array.isArray(msgRows) ? (msgRows as Array<Record<string, unknown>>) : [];
    const hasMore = rawDesc.length > limit;
    const rows = (hasMore ? rawDesc.slice(0, limit) : rawDesc).reverse();
    const oldestCursor = rows[0] ? Number(rows[0].created_at) || null : null;

    const profilesMap = await fetchProfilesMap(rows.map((r) => String(r.sender_id)));

    const messages = rows
      .map((r) => {
        const sender = profilesMap.get(String(r.sender_id));
        if (!sender) return null;
        const mId = String(r.id);
        const mMeta = msgMeta.group[mId] || {};
        const isDeleted = Boolean(mMeta.isDeleted);
        const mediaUrls = isDeleted
          ? []
          : parseMediaUrls(typeof r.media_url === 'string' ? r.media_url : null, r.media_urls);
        return {
          id: mId,
          groupKey: String(r.group_key),
          senderId: String(r.sender_id),
          type: isDeleted ? 'text' : String(r.type || 'text'),
          content: isDeleted ? 'This message was deleted' : String(r.content || ''),
          mediaUrl: isDeleted ? null : mediaUrls[0] ?? (typeof r.media_url === 'string' ? r.media_url : null),
          mediaUrls,
          durationSeconds: isDeleted
            ? null
            : r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
          editedAt: isDeleted ? null : mMeta.editedAt ?? null,
          isDeleted,
          replyTo: isDeleted ? null : mMeta.replyTo ?? null,
          callMeta: isDeleted ? null : mMeta.callMeta ?? null,
          createdAt: Number(r.created_at),
          sender: applyArtistBadgeToUserSummary(formatUserSummary(sender), badgeMap),
        };
      })
      .filter(Boolean);

    return jsonResponse({
      group: {
        groupKey: meta.groupKey,
        name: meta.name,
        department: membership.department,
        level: membership.level,
        description: meta.description,
        groupPhoto: meta.groupPhoto,
        memberCount,
        isMember: true,
      },
      messages,
      hasMore,
      oldestCursor,
    });
  }

  if (path === '/api/department-group/messages' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse(
        'Only members of this department and level can chat in this group.',
        403,
      );
    }

    const { json, formData } = await parseRequestBody(init);
    const uploadedFiles = getFormFiles(formData, 'media');
    const requestedKey = typeof json.groupKey === 'string' ? json.groupKey.trim() : '';
    const groupKey = makeGroupKey(membership.department, membership.level);
    if (requestedKey && requestedKey !== groupKey) {
      return errorResponse('You can only post in your own department and level group.', 403);
    }

    const type =
      typeof json.type === 'string'
        ? json.type.trim()
        : uploadedFiles.length > 0
          ? ''
          : 'text';
    const content = typeof json.content === 'string' ? json.content.trim() : '';
    const replyToMessageId =
      typeof json.replyToMessageId === 'string' && json.replyToMessageId.trim()
        ? json.replyToMessageId.trim()
        : null;
    const rawDuration = Number(json.durationSeconds);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.min(3600, Math.round(rawDuration))
        : null;

    if (
      type !== 'text' &&
      type !== 'voice' &&
      type !== 'photo' &&
      type !== 'video' &&
      type !== 'call'
    ) {
      return errorResponse('Message type must be text, voice, photo, video, or call.', 400);
    }
    if (content.length > 1000) {
      return errorResponse('Message cannot exceed 1000 characters.', 400);
    }
    if (type === 'text' && !content) {
      return errorResponse('Message cannot be empty.', 400);
    }

    const mediaCheck =
      type === 'call'
        ? ({ ok: true as const, selectedFiles: [] as File[] })
        : validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) {
      return errorResponse(mediaCheck.error, 400);
    }
    if (type === 'video') {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) {
        return errorResponse(durCheck.error, 400);
      }
    }

    let replyTo: MessageReplyPreview | null = null;
    if (replyToMessageId) {
      const [{ data: parentMsg }, msgMeta] = await Promise.all([
        supabase
          .from('group_messages')
          .select('id, sender_id, type, content')
          .eq('id', replyToMessageId)
          .eq('group_key', groupKey)
          .maybeSingle(),
        getMsgMetaStore(),
      ]);
      if (parentMsg && !msgMeta.group[String(parentMsg.id)]?.isDeleted) {
        const senderProfMap = await fetchProfilesMap([String(parentMsg.sender_id)]);
        const sProf = senderProfMap.get(String(parentMsg.sender_id));
        const pType = String(parentMsg.type || 'text') as ChatMessageType;
        replyTo = {
          id: String(parentMsg.id),
          senderId: String(parentMsg.sender_id),
          senderName: sProf ? formatUserSummary(sProf).fullName : 'Student',
          type: pType,
          content:
            String(parentMsg.content || '').trim() ||
            (pType === 'voice' ? 'Voice note' : pType === 'photo' ? 'Photo' : pType === 'video' ? 'Video' : 'Message'),
        };
      }
    }

    let finalMediaUrls: string[] = [];
    if (mediaCheck.selectedFiles.length > 0) {
      try {
        finalMediaUrls = await uploadFilesToSupabaseStorage('chat-media', mediaCheck.selectedFiles);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Media upload failed.', 400);
      }
    }
    const finalPrimaryUrl = finalMediaUrls[0] ?? null;

    const msgId = generateUuid();
    const createdAt = Date.now();
    const groupName = makeGroupName(membership.department, membership.level);

    let callMeta: CallMessageMeta | null = null;
    let finalContent = content;
    let savedDuration: number | null = type === 'voice' ? durationSeconds ?? 0 : null;

    if (type === 'call') {
      const callType: 'audio' | 'video' = json.callType === 'video' ? 'video' : 'audio';
      const rawStatus = typeof json.callStatus === 'string' ? json.callStatus.trim() : 'calling';
      const callStatus: CallMessageStatus =
        rawStatus === 'connected' ||
        rawStatus === 'ended' ||
        rawStatus === 'missed' ||
        rawStatus === 'declined'
          ? rawStatus
          : 'calling';
      savedDuration =
        callStatus === 'ended' && durationSeconds !== null && durationSeconds > 0
          ? durationSeconds
          : null;
      callMeta = {
        callId:
          typeof json.callId === 'string' && json.callId.trim() ? json.callId.trim() : msgId,
        callType,
        status: callStatus,
        durationSeconds: savedDuration,
        mode: 'group',
      };
      if (!finalContent) {
        finalContent = formatCallLogMessageContent(callType, callStatus, savedDuration, true);
      }
    }

    const { error: insertErr } = await supabase.from('group_messages').insert({
      id: msgId,
      group_key: groupKey,
      department: membership.department,
      level: membership.level,
      sender_id: user.id,
      type,
      content: finalContent,
      media_url: finalPrimaryUrl,
      media_urls: finalMediaUrls,
      duration_seconds: savedDuration,
      created_at: createdAt,
    });

    if (insertErr) {
      return errorResponse(insertErr.message || 'Could not send group message.', 500);
    }

    if (replyTo || callMeta) {
      const msgMeta = await getMsgMetaStore();
      msgMeta.group[msgId] = {
        ...(replyTo ? { replyTo } : {}),
        ...(callMeta ? { callMeta } : {}),
      };
      await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);
    }

    if (type !== 'call') {
      // Notify unmuted classmates in the exact same Department + Level
      const [{ data: classmates }, { data: memberSettings }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id')
          .eq('department', membership.department)
          .eq('level', membership.level)
          .eq('department_unlocked', false)
          .neq('id', user.id),
        supabase
          .from('department_group_members')
          .select('user_id, notifications_muted')
          .eq('department', membership.department)
          .eq('level', membership.level),
      ]);

      const mutedMap = new Map<string, boolean>();
      if (Array.isArray(memberSettings)) {
        for (const m of memberSettings as Array<{ user_id: string; notifications_muted: boolean }>) {
          mutedMap.set(m.user_id, Boolean(m.notifications_muted));
        }
      }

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

      if (Array.isArray(classmates)) {
        await Promise.allSettled(
          (classmates as Array<{ id: string }>)
            .filter((c) => !mutedMap.get(c.id))
            .map((c) =>
              createNotification({
                userId: c.id,
                actorId: user.id,
                type: 'group_message',
                entityId: groupKey,
                messageText: notifAction,
              }),
            ),
        );
      }
    }

    return jsonResponse(
      {
        message: {
          id: msgId,
          groupKey,
          senderId: user.id,
          type,
          content: finalContent,
          mediaUrl: finalPrimaryUrl,
          mediaUrls: finalMediaUrls,
          durationSeconds: savedDuration,
          callMeta,
          editedAt: null,
          isDeleted: false,
          replyTo,
          createdAt,
          sender: {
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
      },
      201,
    );
  }

  const groupCallUpdateMatch = path.match(/^\/api\/department-group\/messages\/([^/]+)\/call$/);
  if (groupCallUpdateMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse('Only active group members can update group call logs.', 403);
    }
    const groupKey = makeGroupKey(membership.department, membership.level);
    const groupName = makeGroupName(membership.department, membership.level);
    const messageId = decodeURIComponent(groupCallUpdateMatch[1]);
    const { json } = await parseRequestBody(init);

    const [{ data: msgRow }, msgMeta, badgeMap] = await Promise.all([
      supabase
        .from('group_messages')
        .select('*')
        .eq('id', messageId)
        .eq('group_key', groupKey)
        .maybeSingle(),
      getMsgMetaStore(),
      getArtistBadgesMap(),
    ]);
    if (!msgRow) return errorResponse('Group call message not found.', 404);

    const existingMeta = msgMeta.group[messageId] || {};
    const prevCallMeta = existingMeta.callMeta;
    const rawStatus = typeof json.status === 'string' ? json.status.trim() : 'ended';
    const nextStatus: CallMessageStatus =
      rawStatus === 'calling' ||
      rawStatus === 'connected' ||
      rawStatus === 'ended' ||
      rawStatus === 'missed' ||
      rawStatus === 'declined'
        ? rawStatus
        : 'ended';
    const nextCallType: 'audio' | 'video' =
      json.callType === 'video' || prevCallMeta?.callType === 'video' ? 'video' : 'audio';
    const rawDur = Number(json.durationSeconds);
    const nextDuration =
      nextStatus === 'ended' && Number.isFinite(rawDur) && rawDur > 0
        ? Math.min(86400, Math.round(rawDur))
        : nextStatus === 'ended'
          ? prevCallMeta?.durationSeconds ?? null
          : null;

    const nextCallMeta: CallMessageMeta = {
      callId:
        typeof json.callId === 'string' && json.callId.trim()
          ? json.callId.trim()
          : prevCallMeta?.callId || messageId,
      callType: nextCallType,
      status: nextStatus,
      durationSeconds: nextDuration,
      mode: 'group',
    };
    const nextContent = formatCallLogMessageContent(nextCallType, nextStatus, nextDuration, true);

    await supabase
      .from('group_messages')
      .update({
        content: nextContent,
        duration_seconds: nextDuration,
      })
      .eq('id', messageId);

    msgMeta.group[messageId] = { ...existingMeta, callMeta: nextCallMeta };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);

    if (nextStatus === 'missed' && prevCallMeta?.status !== 'missed') {
      const [{ data: classmates }, { data: memberSettings }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id')
          .eq('department', membership.department)
          .eq('level', membership.level)
          .eq('department_unlocked', false)
          .neq('id', String(msgRow.sender_id)),
        supabase
          .from('department_group_members')
          .select('user_id, notifications_muted')
          .eq('department', membership.department)
          .eq('level', membership.level),
      ]);

      const mutedMap = new Map<string, boolean>();
      if (Array.isArray(memberSettings)) {
        for (const m of memberSettings as Array<{ user_id: string; notifications_muted: boolean }>) {
          mutedMap.set(m.user_id, Boolean(m.notifications_muted));
        }
      }

      if (Array.isArray(classmates)) {
        await Promise.allSettled(
          (classmates as Array<{ id: string }>)
            .filter((c) => !mutedMap.get(c.id))
            .map((c) =>
              createNotification({
                userId: c.id,
                actorId: String(msgRow.sender_id),
                type: 'missed_call',
                entityId: groupKey,
                messageText: `missed a group ${nextCallType === 'video' ? 'video' : 'audio'} call in ${groupName}`,
              }),
            ),
        );
      }
    }

    const senderMap = await fetchProfilesMap([String(msgRow.sender_id)]);
    const sProf = senderMap.get(String(msgRow.sender_id));
    return jsonResponse({
      ok: true,
      message: {
        id: messageId,
        groupKey,
        senderId: String(msgRow.sender_id),
        type: 'call',
        content: nextContent,
        mediaUrl: null,
        mediaUrls: [],
        durationSeconds: nextDuration,
        callMeta: nextCallMeta,
        editedAt: null,
        isDeleted: false,
        replyTo: existingMeta.replyTo ?? null,
        createdAt: Number(msgRow.created_at),
        sender: sProf
          ? applyArtistBadgeToUserSummary(formatUserSummary(sProf), badgeMap)
          : {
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

  const singleGroupMsgMatch = path.match(/^\/api\/department-group\/messages\/([^/]+)$/);
  const singleGroupMsgFetchMatch = path.match(/^\/api\/department-group\/messages\/single\/([^/]+)$/);
  if (singleGroupMsgFetchMatch && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active members of this departmental group can view messages.', 403);
    }
    const groupKey = makeGroupKey(membership.department, membership.level);
    const msgId = decodeURIComponent(singleGroupMsgFetchMatch[1]);
    const [{ data: r }, msgMeta, badgeMap] = await Promise.all([
      supabase
        .from('group_messages')
        .select('id, group_key, sender_id, type, content, media_url, media_urls, duration_seconds, created_at')
        .eq('id', msgId)
        .eq('group_key', groupKey)
        .maybeSingle(),
      getMsgMetaStore(),
      getArtistBadgesMap(),
    ]);
    if (!r) return errorResponse('Group message not found.', 404);
    const profilesMap = await fetchProfilesMap([String(r.sender_id)]);
    const sender = profilesMap.get(String(r.sender_id));
    if (!sender) return errorResponse('Sender not found.', 404);
    const mMeta = msgMeta.group[msgId] || {};
    const isDeleted = Boolean(mMeta.isDeleted);
    const mediaUrls = isDeleted
      ? []
      : parseMediaUrls(typeof r.media_url === 'string' ? r.media_url : null, r.media_urls);
    return jsonResponse({
      message: {
        id: msgId,
        groupKey: String(r.group_key),
        senderId: String(r.sender_id),
        type: isDeleted ? 'text' : String(r.type || 'text'),
        content: isDeleted ? 'This message was deleted' : String(r.content || ''),
        mediaUrl: isDeleted ? null : mediaUrls[0] ?? (typeof r.media_url === 'string' ? r.media_url : null),
        mediaUrls,
        durationSeconds: isDeleted
          ? null
          : r.duration_seconds !== null && r.duration_seconds !== undefined
            ? Number(r.duration_seconds)
            : null,
        editedAt: isDeleted ? null : mMeta.editedAt ?? null,
        isDeleted,
        replyTo: isDeleted ? null : mMeta.replyTo ?? null,
        callMeta: isDeleted ? null : mMeta.callMeta ?? null,
        createdAt: Number(r.created_at),
        sender: applyArtistBadgeToUserSummary(formatUserSummary(sender), badgeMap),
      },
    });
  }

  if (singleGroupMsgMatch && method === 'PATCH') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const membership = await ensureUserDepartmentMembershipStrict(user);
    if (!membership || user.departmentUnlocked) {
      return errorResponse('Only active group members can edit group messages.', 403);
    }
    const groupKey = makeGroupKey(membership.department, membership.level);
    const messageId = decodeURIComponent(singleGroupMsgMatch[1]);
    const { json } = await parseRequestBody(init);
    const content = typeof json.content === 'string' ? json.content.trim() : '';

    if (!content || content.length > 1000) {
      return errorResponse('Message must be 1 to 1000 characters.', 400);
    }

    const [{ data: msgRow }, msgMeta] = await Promise.all([
      supabase
        .from('group_messages')
        .select('*')
        .eq('id', messageId)
        .eq('group_key', groupKey)
        .maybeSingle(),
      getMsgMetaStore(),
    ]);
    if (!msgRow) return errorResponse('Group message not found.', 404);
    if (msgRow.sender_id !== user.id) {
      return errorResponse('You can only edit your own message.', 403);
    }
    const existingMeta = msgMeta.group[messageId] || {};
    if (existingMeta.isDeleted) {
      return errorResponse('Deleted messages cannot be edited.', 400);
    }

    const editedAt = Date.now();
    await supabase.from('group_messages').update({ content }).eq('id', messageId);
    msgMeta.group[messageId] = { ...existingMeta, editedAt };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);

    const mediaUrls = parseMediaUrls(
      typeof msgRow.media_url === 'string' ? msgRow.media_url : null,
      msgRow.media_urls,
    );
    return jsonResponse({
      ok: true,
      message: {
        id: String(msgRow.id),
        groupKey: String(msgRow.group_key),
        senderId: String(msgRow.sender_id),
        type: String(msgRow.type || 'text'),
        content,
        mediaUrl: mediaUrls[0] ?? (typeof msgRow.media_url === 'string' ? msgRow.media_url : null),
        mediaUrls,
        durationSeconds:
          msgRow.duration_seconds !== null && msgRow.duration_seconds !== undefined
            ? Number(msgRow.duration_seconds)
            : null,
        editedAt,
        isDeleted: false,
        replyTo: existingMeta.replyTo ?? null,
        callMeta: existingMeta.callMeta ?? null,
        createdAt: Number(msgRow.created_at),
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
  }

  if (singleGroupMsgMatch && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const user = auth.user;
    const membership = await ensureUserDepartmentMembershipStrict(user);
    if ((!membership || user.departmentUnlocked) && !user.isOwner) {
      return errorResponse('Only active group members or App Owner can delete messages.', 403);
    }
    const messageId = decodeURIComponent(singleGroupMsgMatch[1]);
    const [{ data: msgRow }, msgMeta] = await Promise.all([
      supabase.from('group_messages').select('*').eq('id', messageId).maybeSingle(),
      getMsgMetaStore(),
    ]);
    if (!msgRow) return errorResponse('Group message not found.', 404);

    if (!user.isOwner) {
      const groupKey = makeGroupKey(membership!.department, membership!.level);
      if (msgRow.group_key !== groupKey || msgRow.sender_id !== user.id) {
        return errorResponse('You can only delete your own messages in your group.', 403);
      }
    }

    const mediaToRemove = [
      typeof msgRow.media_url === 'string' ? msgRow.media_url : null,
      ...parseMediaUrls(null, msgRow.media_urls),
    ];

    await supabase
      .from('group_messages')
      .update({
        type: 'text',
        content: 'This message was deleted',
        media_url: null,
        media_urls: [],
        duration_seconds: null,
      })
      .eq('id', messageId);

    const prevMeta = msgMeta.group[messageId] || {};
    msgMeta.group[messageId] = { ...prevMeta, isDeleted: true };
    await setMetaStoreJson(MSG_META_KEY, 'Messages Metadata', msgMeta);
    void removeSupabaseStorageUrls(mediaToRemove);

    const senderMap = await fetchProfilesMap([String(msgRow.sender_id)]);
    const sProf = senderMap.get(String(msgRow.sender_id));
    return jsonResponse({
      ok: true,
      message: {
        id: String(msgRow.id),
        groupKey: String(msgRow.group_key),
        senderId: String(msgRow.sender_id),
        type: 'text',
        content: 'This message was deleted',
        mediaUrl: null,
        mediaUrls: [],
        durationSeconds: null,
        editedAt: null,
        isDeleted: true,
        replyTo: null,
        createdAt: Number(msgRow.created_at),
        sender: sProf
          ? formatUserSummary(sProf)
          : {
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

  return null;
}
