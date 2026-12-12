import { isValidDepartment, isValidLevel } from '../../constants/kenpoly';
import type { User } from '../../types';
import {
  generateUuid,
  isImageMime,
  removeSupabaseStorageUrls,
  supabase,
  uploadFileToSupabaseStorage,
  uploadFilesToSupabaseStorage,
} from '../supabase';
import {
  ONLINE_WINDOW_MS,
  createNotification,
  errorResponse,
  fetchProfilesMap,
  formatUserSummary,
  getAuthUserFromRequest,
  getFormFiles,
  jsonResponse,
  makeDefaultGroupDescription,
  makeGroupKey,
  makeGroupName,
  parseMediaUrls,
  parseRequestBody,
  validatePostMediaSelection,
  validateVideoDurationInput,
  type RawProfileRow,
} from './helpers';

export async function getDepartmentMemberCountStrict(
  department: string,
  level: string,
): Promise<number> {
  if (!isValidDepartment(department) || !isValidLevel(level)) return 0;
  const { count } = await supabase
    .from('profiles')
    .select('id', { head: true, count: 'exact' })
    .eq('department', department)
    .eq('level', level)
    .eq('department_unlocked', false);
  return typeof count === 'number' ? count : 0;
}

export async function ensureUserDepartmentMembershipStrict(user: User): Promise<{
  department: string;
  level: string;
  notificationsMuted: boolean;
} | null> {
  if (user.departmentUnlocked) {
    await supabase.from('department_group_members').delete().eq('user_id', user.id);
    return null;
  }
  if (!isValidDepartment(user.department) || !isValidLevel(user.level)) {
    return null;
  }

  const groupKey = makeGroupKey(user.department, user.level);
  const { data: existing } = await supabase
    .from('department_group_members')
    .select('user_id, department, level, notifications_muted')
    .eq('user_id', user.id)
    .maybeSingle();

  let muted = false;
  if (
    !existing ||
    existing.department !== user.department ||
    existing.level !== user.level
  ) {
    muted = Boolean(existing?.notifications_muted) && existing?.department === user.department && existing?.level === user.level;
    await supabase.from('department_group_members').upsert(
      {
        user_id: user.id,
        department: user.department,
        level: user.level,
        notifications_muted: muted,
        joined_at: Date.now(),
      },
      { onConflict: 'user_id' },
    );
  } else {
    muted = Boolean(existing.notifications_muted);
  }

  // Ensure group metadata row exists
  const { data: groupMeta } = await supabase
    .from('department_level_groups')
    .select('group_key')
    .eq('group_key', groupKey)
    .maybeSingle();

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

  return {
    department: user.department,
    level: user.level,
    notificationsMuted: muted,
  };
}

async function getGroupMetaRow(department: string, level: string) {
  const groupKey = makeGroupKey(department, level);
  const { data } = await supabase
    .from('department_level_groups')
    .select('*')
    .eq('group_key', groupKey)
    .maybeSingle();
  return {
    groupKey,
    name: makeGroupName(department, level),
    description:
      typeof data?.description === 'string' && data.description.trim()
        ? data.description.trim()
        : makeDefaultGroupDescription(department, level),
    groupPhoto: typeof data?.group_photo === 'string' && data.group_photo ? data.group_photo : null,
  };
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

    const { data: lastRows } = await supabase
      .from('group_messages')
      .select('*')
      .eq('group_key', meta.groupKey)
      .order('created_at', { ascending: false })
      .limit(1);

    let lastMessage = null;
    if (Array.isArray(lastRows) && lastRows[0]) {
      const r = lastRows[0] as Record<string, unknown>;
      const senderId = String(r.sender_id);
      const profilesMap = await fetchProfilesMap([senderId]);
      const senderProfile = profilesMap.get(senderId);
      if (senderProfile) {
        const mediaUrls = parseMediaUrls(
          typeof r.media_url === 'string' ? r.media_url : null,
          r.media_urls,
        );
        lastMessage = {
          id: String(r.id),
          groupKey: String(r.group_key),
          senderId,
          type: String(r.type || 'text'),
          content: String(r.content || ''),
          mediaUrl: mediaUrls[0] ?? (typeof r.media_url === 'string' ? r.media_url : null),
          mediaUrls,
          durationSeconds:
            r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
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

    const meta = await getGroupMetaRow(membership.department, membership.level);
    const members = await getStrictMembersList(membership.department, membership.level);

    const { data: msgRows } = await supabase
      .from('group_messages')
      .select('id, type, content, media_url, media_urls, sender_id, created_at')
      .eq('group_key', meta.groupKey)
      .in('type', ['photo', 'video'])
      .order('created_at', { ascending: false })
      .limit(100);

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
        memberCount: members.length,
        isMember: true,
        notificationsMuted: membership.notificationsMuted,
      },
      members: members.map(({ joinedAt: _j, ...m }) => m),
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
    const [allMembers, { data: msgRows }] = await Promise.all([
      getStrictMembersList(membership.department, membership.level),
      supabase
        .from('group_messages')
        .select('id, type, content, media_url, sender_id, created_at')
        .eq('group_key', groupKey)
        .order('created_at', { ascending: false })
        .limit(200),
    ]);

    const matchingMembers = allMembers
      .filter(
        (m) =>
          m.fullName.toLowerCase().includes(q) || m.nickname.toLowerCase().includes(q),
      )
      .slice(0, 25);

    const matchingMsgs = (Array.isArray(msgRows) ? (msgRows as Array<Record<string, unknown>>) : [])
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

  if (path === '/api/department-group/members' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const membership = await ensureUserDepartmentMembershipStrict(auth.user);
    if (!membership || auth.user.departmentUnlocked) {
      return errorResponse('Only active members of this departmental group can view members.', 403);
    }

    const members = await getStrictMembersList(membership.department, membership.level);
    return jsonResponse({
      members: members.map(({ joinedAt: _j, lastSeenAt: _l, ...m }) => m),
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

    const [meta, memberCount, { data: msgRows }] = await Promise.all([
      getGroupMetaRow(membership.department, membership.level),
      getDepartmentMemberCountStrict(membership.department, membership.level),
      supabase
        .from('group_messages')
        .select('*')
        .eq('group_key', groupKey)
        .order('created_at', { ascending: true })
        .limit(300),
    ]);

    const rows = Array.isArray(msgRows) ? (msgRows as Array<Record<string, unknown>>) : [];
    const profilesMap = await fetchProfilesMap(rows.map((r) => String(r.sender_id)));

    const messages = rows
      .map((r) => {
        const sender = profilesMap.get(String(r.sender_id));
        if (!sender) return null;
        const mediaUrls = parseMediaUrls(
          typeof r.media_url === 'string' ? r.media_url : null,
          r.media_urls,
        );
        return {
          id: String(r.id),
          groupKey: String(r.group_key),
          senderId: String(r.sender_id),
          type: String(r.type || 'text'),
          content: String(r.content || ''),
          mediaUrl: mediaUrls[0] ?? (typeof r.media_url === 'string' ? r.media_url : null),
          mediaUrls,
          durationSeconds:
            r.duration_seconds !== null && r.duration_seconds !== undefined
              ? Number(r.duration_seconds)
              : null,
          createdAt: Number(r.created_at),
          sender: formatUserSummary(sender),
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
    const rawDuration = Number(json.durationSeconds);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.min(3600, Math.round(rawDuration))
        : null;

    if (type !== 'text' && type !== 'voice' && type !== 'photo' && type !== 'video') {
      return errorResponse('Message type must be text, voice, photo, or video.', 400);
    }
    if (content.length > 1000) {
      return errorResponse('Message cannot exceed 1000 characters.', 400);
    }
    if (type === 'text' && !content) {
      return errorResponse('Message cannot be empty.', 400);
    }

    const mediaCheck = validatePostMediaSelection(type, uploadedFiles);
    if (mediaCheck.ok === false) {
      return errorResponse(mediaCheck.error, 400);
    }
    if (type === 'video') {
      const durCheck = validateVideoDurationInput(json.videoDurationSeconds);
      if (durCheck.ok === false) {
        return errorResponse(durCheck.error, 400);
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
    const savedDuration = type === 'voice' ? durationSeconds ?? 0 : null;
    const groupName = makeGroupName(membership.department, membership.level);

    const { error: insertErr } = await supabase.from('group_messages').insert({
      id: msgId,
      group_key: groupKey,
      department: membership.department,
      level: membership.level,
      sender_id: user.id,
      type,
      content,
      media_url: finalPrimaryUrl,
      media_urls: finalMediaUrls,
      duration_seconds: savedDuration,
      created_at: createdAt,
    });

    if (insertErr) {
      return errorResponse(insertErr.message || 'Could not send group message.', 500);
    }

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

    return jsonResponse(
      {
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
      },
      201,
    );
  }

  return null;
}
