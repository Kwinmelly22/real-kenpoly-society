import {
  isValidDepartment,
  isValidLevel,
  isValidNickname,
  isValidPin,
} from '../../constants/kenpoly';
import {
  SUPABASE_URL,
  checkSupabaseHealthDirect,
  findProfileByNickname,
  generateSessionToken,
  generateUuid,
  hashPinWeb,
  isImageFile,
  isImageMime,
  isSupabaseTableMissingError,
  removeSupabaseStorageUrls,
  sha256Hex,
  supabase,
  uploadFileToSupabaseStorage,
  verifyPinWeb,
} from '../supabase';
import {
  OWNER_BIO,
  errorResponse,
  formatPublicUser,
  getArtistBadgeForUser,
  getAuthUserFromRequest,
  getFormFiles,
  getMetaStoreJson,
  invalidateAuthCacheByTokenHash,
  invalidateAuthCacheByUserId,
  jsonResponse,
  notifyDepartmentMembersOnJoin,
  parseMediaUrls,
  parseRequestBody,
  setMetaStoreJson,
  type RawProfileRow,
} from './helpers';
import {
  ensureUserDepartmentMembershipStrict,
  getDepartmentMemberCountStrict,
} from './groups';

const SESSION_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;

async function createSupabaseSession(userId: string): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  const { error } = await supabase.from('app_sessions').insert({
    token_hash: tokenHash,
    user_id: userId,
    created_at: now,
    expires_at: expiresAt,
  });

  if (error) {
    throw new Error(error.message || 'Could not create session in Supabase.');
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('kenpoly_session_token', token);
      window.localStorage.removeItem('kenpoly_explicit_logout');
    } catch {
      // Ignore storage error
    }
  }

  return token;
}

export async function handleAuthRoutes(
  method: string,
  path: string,
  url: URL,
  init?: RequestInit,
): Promise<Response | null> {
  if (path === '/api/health' && method === 'GET') {
    return jsonResponse({ ok: true });
  }

  if (path === '/api/supabase/health' && method === 'GET') {
    const health = await checkSupabaseHealthDirect();
    return jsonResponse(health);
  }

  if (path === '/api/contact' && method === 'POST') {
    const { json } = await parseRequestBody(init);
    const name = typeof json.name === 'string' ? json.name.trim() : '';
    const email = typeof json.email === 'string' ? json.email.trim() : '';
    const message = typeof json.message === 'string' ? json.message.trim() : '';

    if (name.length < 2 || name.length > 100) {
      return errorResponse('Please enter your name.', 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return errorResponse('Please enter a valid email address.', 400);
    }
    if (message.length < 5 || message.length > 3000) {
      return errorResponse('Please enter your message (at least 5 characters).', 400);
    }

    const id = generateUuid();
    const createdAt = Date.now();
    const { error } = await supabase.from('contact_messages').insert({
      id,
      name,
      email,
      message,
      created_at: createdAt,
    });

    if (error && isSupabaseTableMissingError(error)) {
      const existing = await getMetaStoreJson<Array<Record<string, unknown>>>('__meta_contact', []);
      existing.unshift({ id, name, email, message, created_at: createdAt });
      await setMetaStoreJson('__meta_contact', 'Contact Messages Fallback', existing.slice(0, 200));
    } else if (error) {
      return errorResponse(error.message || 'Could not send message.', 500);
    }

    return jsonResponse(
      {
        ok: true,
        id,
        message: 'Message sent! Thank you for contacting Real Kenpoly Society.',
      },
      201,
    );
  }

  if (path === '/api/auth/check-nickname' && method === 'GET') {
    const raw = (url.searchParams.get('nickname') || '').trim();
    if (!raw) return jsonResponse({ exists: false });

    const lookup = await findProfileByNickname(raw);
    if (lookup.errorMessage && !lookup.profile) {
      return jsonResponse({ exists: false, error: lookup.errorMessage });
    }
    return jsonResponse({ exists: Boolean(lookup.profile) });
  }

  if (path === '/api/auth/signup' && method === 'POST') {
    const { json, formData } = await parseRequestBody(init);
    const fullName = typeof json.fullName === 'string' ? json.fullName.trim() : '';
    const nicknameRaw = typeof json.nickname === 'string' ? json.nickname.trim() : '';
    const department = json.department;
    const level = json.level;
    const pin = typeof json.pin === 'string' ? json.pin : '';
    const confirmPin = typeof json.confirmPin === 'string' ? json.confirmPin : '';

    if (fullName.length < 2 || fullName.length > 80) {
      return errorResponse('Please enter your full name (2 to 80 characters).', 400);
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
    if (!isValidDepartment(department)) {
      return errorResponse('Please select a valid department.', 400);
    }
    if (!isValidLevel(level)) {
      return errorResponse('Please select a valid level.', 400);
    }
    if (!isValidPin(pin)) {
      return errorResponse('PIN must be at least 6 digits.', 400);
    }
    if (pin !== confirmPin) {
      return errorResponse('PINs do not match.', 400);
    }

    const existingLookup = await findProfileByNickname(nicknameRaw);
    if (existingLookup.errorMessage && !existingLookup.profile) {
      return errorResponse(existingLookup.errorMessage, 502);
    }
    if (existingLookup.profile) {
      return errorResponse('Nickname don already exist', 409);
    }

    // Upload optional avatar photo to Supabase Storage (or accept pre-uploaded avatar URL)
    const preUploadedPhotoUrlRaw = formData ? formData.get('profilePhotoUrl') : null;
    const preUploadedPhotoUrl =
      typeof preUploadedPhotoUrlRaw === 'string' &&
      preUploadedPhotoUrlRaw.startsWith(`${SUPABASE_URL}/storage/v1/object/public/avatars/`)
        ? preUploadedPhotoUrlRaw
        : null;

    const files = getFormFiles(formData, 'profilePhoto');
    const photoFile = files[0];
    let profilePhotoUrl: string | null = preUploadedPhotoUrl;
    if (!profilePhotoUrl && photoFile) {
      if (!isImageFile(photoFile) && !isImageMime(photoFile.type)) {
        return errorResponse('Profile photo must be a JPG, PNG, WebP, GIF, or HEIC image.', 400);
      }
      if (photoFile.size > 15 * 1024 * 1024) {
        return errorResponse('Profile photo must be 15MB or smaller.', 400);
      }
      try {
        profilePhotoUrl = await uploadFileToSupabaseStorage('avatars', photoFile);
      } catch (err) {
        return errorResponse(err instanceof Error ? err.message : 'Photo upload failed.', 400);
      }
    }

    // First ever real account becomes owner if none exists yet
    const { count: existingCount } = await supabase
      .from('profiles')
      .select('id', { head: true, count: 'exact' });
    const isOwner = existingCount === 0;
    const initialBio = isOwner ? OWNER_BIO : '';

    const userId = generateUuid();
    const createdAtMs = Date.now();
    const pinHash = await hashPinWeb(pin);

    const profilePayload: RawProfileRow & { created_at: string } = {
      id: userId,
      full_name: fullName,
      nickname: nicknameRaw,
      pin: pinHash,
      department,
      level,
      bio: initialBio,
      profile_picture_url: profilePhotoUrl,
      is_owner: isOwner,
      department_unlocked: false,
      theme: 'light',
      last_seen_at: createdAtMs,
      created_at: new Date(createdAtMs).toISOString(),
    };

    const { error: insertErr } = await supabase.from('profiles').insert(profilePayload);
    if (insertErr) {
      if (profilePhotoUrl) void removeSupabaseStorageUrls([profilePhotoUrl]);
      if (
        insertErr.code === '23505' ||
        insertErr.message.toLowerCase().includes('duplicate')
      ) {
        return errorResponse('Nickname don already exist', 409);
      }
      return errorResponse(insertErr.message || 'Could not create account.', 500);
    }

    const publicUser = formatPublicUser(profilePayload);
    await ensureUserDepartmentMembershipStrict(publicUser);
    void notifyDepartmentMembersOnJoin({ department, level, joiningUserId: userId });

    const token = await createSupabaseSession(userId);
    return jsonResponse(
      {
        token,
        user: publicUser,
        message: 'Account created!',
      },
      201,
    );
  }

  if (path === '/api/auth/signin' && method === 'POST') {
    const { json } = await parseRequestBody(init);
    const nickname = typeof json.nickname === 'string' ? json.nickname.trim() : '';
    const pin = typeof json.pin === 'string' ? json.pin : '';

    if (!nickname || !isValidPin(pin)) {
      return errorResponse('Nickname and PIN (min 6 digits) are required.', 400);
    }

    const lookup = await findProfileByNickname(nickname);
    if (lookup.errorMessage && !lookup.profile) {
      return errorResponse(lookup.errorMessage, 502);
    }
    if (!lookup.profile) {
      return errorResponse('Account no exist, please Create Account first', 401);
    }

    const storedPin = String(lookup.profile.pin || '');
    const pinOk = await verifyPinWeb(pin, storedPin);
    if (!pinOk) {
      return errorResponse('Wrong PIN for this nickname', 401);
    }

    // Upgrade legacy plain PIN to PBKDF2-SHA256 cleanly upon login
    if (!storedPin.startsWith('pbkdf2_sha256$')) {
      const upgradedHash = await hashPinWeb(pin);
      void supabase.from('profiles').update({ pin: upgradedHash }).eq('id', lookup.profile.id);
    }

    const now = Date.now();
    await supabase.from('profiles').update({ last_seen_at: now }).eq('id', lookup.profile.id);

    const publicUser = formatPublicUser(lookup.profile as RawProfileRow);
    await ensureUserDepartmentMembershipStrict(publicUser);
    const [token, artistBadge] = await Promise.all([
      createSupabaseSession(publicUser.id),
      getArtistBadgeForUser(publicUser.id),
    ]);

    return jsonResponse({
      token,
      user: {
        ...publicUser,
        artistRole: artistBadge.role,
        artistSkill: artistBadge.skill,
        artistVerified: artistBadge.verified,
      },
    });
  }

  if (path === '/api/auth/reset-pin' && method === 'POST') {
    const { json } = await parseRequestBody(init);
    const nickname = typeof json.nickname === 'string' ? json.nickname.trim() : '';
    const newPin = typeof json.newPin === 'string' ? json.newPin : '';

    if (!nickname || !isValidPin(newPin)) {
      return errorResponse('Nickname and PIN (min 6 digits) are required.', 400);
    }

    const lookup = await findProfileByNickname(nickname);
    if (lookup.errorMessage && !lookup.profile) {
      return errorResponse(lookup.errorMessage, 502);
    }
    if (!lookup.profile) {
      return errorResponse('Account no exist, please Create Account first', 404);
    }

    const newPinHash = await hashPinWeb(newPin);
    const { error: updateErr } = await supabase
      .from('profiles')
      .update({ pin: newPinHash })
      .eq('id', lookup.profile.id);

    if (updateErr) {
      return errorResponse(updateErr.message || 'Could not reset PIN.', 500);
    }

    invalidateAuthCacheByUserId(String(lookup.profile.id));
    return jsonResponse({ ok: true, nickname: lookup.profile.nickname });
  }

  if (path === '/api/auth/signout' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers).catch(() => null);
    if (auth) {
      const tokenHash = await sha256Hex(auth.token);
      invalidateAuthCacheByTokenHash(tokenHash);
      invalidateAuthCacheByUserId(auth.user.id);
      await Promise.all([
        supabase.from('app_sessions').delete().eq('token_hash', tokenHash),
        supabase.from('profiles').update({ last_seen_at: 0 }).eq('id', auth.user.id),
      ]);
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/api/auth/refresh' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) {
      return jsonResponse({ error: 'Session not found.', accountDeleted: true }, 401);
    }
    const tokenHash = await sha256Hex(auth.token);
    const now = Date.now();
    await Promise.allSettled([
      supabase
        .from('app_sessions')
        .update({ expires_at: now + SESSION_TTL_MS })
        .eq('token_hash', tokenHash),
      supabase.from('profiles').update({ last_seen_at: now }).eq('id', auth.user.id),
    ]);
    const artistBadge = await getArtistBadgeForUser(auth.user.id);
    return jsonResponse({
      ok: true,
      token: auth.token,
      user: {
        ...auth.user,
        artistRole: artistBadge.role,
        artistSkill: artistBadge.skill,
        artistVerified: artistBadge.verified,
      },
    });
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) {
      return jsonResponse(
        { error: 'Session not found. Please sign in again.', accountDeleted: true },
        401,
      );
    }
    await ensureUserDepartmentMembershipStrict(auth.user);
    const [departmentMemberCount, artistBadge] = await Promise.all([
      getDepartmentMemberCountStrict(auth.user.department, auth.user.level),
      getArtistBadgeForUser(auth.user.id),
    ]);
    return jsonResponse({
      token: auth.token,
      user: {
        ...auth.user,
        artistRole: artistBadge.role,
        artistSkill: artistBadge.skill,
        artistVerified: artistBadge.verified,
      },
      departmentMemberCount,
    });
  }

  if (path === '/api/profile/verify-pin' && method === 'POST') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const { json } = await parseRequestBody(init);
    const pin = typeof json.pin === 'string' ? json.pin : '';
    const storedPin = String(auth.profileRow.pin || '');
    if (!isValidPin(pin) || !(await verifyPinWeb(pin, storedPin))) {
      return errorResponse('Wrong PIN. Please try again.', 401);
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/api/profile' && method === 'DELETE') {
    const auth = await getAuthUserFromRequest(init?.headers);
    if (!auth) return errorResponse('Authentication required.', 401);
    const userId = auth.user.id;
    const { json } = await parseRequestBody(init);
    const pin = typeof json.pin === 'string' ? json.pin : '';
    const storedPin = String(auth.profileRow.pin || '');

    if (!isValidPin(pin) || !(await verifyPinWeb(pin, storedPin))) {
      return errorResponse('Wrong PIN. Account was not deleted.', 401);
    }

    // Gather media URLs to remove from Supabase Storage
    const mediaToDelete: Array<string | null | undefined> = [auth.user.profilePhoto];
    const [
      { data: postsRows },
      { data: commentsRows },
      { data: dmRows },
      { data: gmRows },
      { data: statusRows },
      { data: marketRows },
      { data: artistRows },
    ] = await Promise.all([
      supabase.from('posts').select('image_url, video_url, media_urls').eq('user_id', userId),
      supabase.from('post_comments').select('media_urls').eq('user_id', userId),
      supabase.from('messages').select('media_url, media_urls').eq('sender_id', userId),
      supabase.from('group_messages').select('media_url, media_urls').eq('sender_id', userId),
      supabase.from('statuses').select('media_url').eq('user_id', userId),
      supabase.from('marketplace_items').select('media_urls').eq('seller_id', userId),
      supabase.from('artist_profiles').select('id, cover_photo_url, portfolio_urls').eq('user_id', userId),
    ]);

    if (Array.isArray(postsRows)) {
      for (const r of postsRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(
          typeof r.image_url === 'string' ? r.image_url : null,
          typeof r.video_url === 'string' ? r.video_url : null,
          ...parseMediaUrls(null, r.media_urls),
        );
      }
    }
    if (Array.isArray(commentsRows)) {
      for (const r of commentsRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(...parseMediaUrls(null, r.media_urls));
      }
    }
    if (Array.isArray(dmRows)) {
      for (const r of dmRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(
          typeof r.media_url === 'string' ? r.media_url : null,
          ...parseMediaUrls(null, r.media_urls),
        );
      }
    }
    if (Array.isArray(gmRows)) {
      for (const r of gmRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(
          typeof r.media_url === 'string' ? r.media_url : null,
          ...parseMediaUrls(null, r.media_urls),
        );
      }
    }
    if (Array.isArray(statusRows)) {
      for (const r of statusRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(typeof r.media_url === 'string' ? r.media_url : null);
      }
    }
    if (Array.isArray(marketRows)) {
      for (const r of marketRows as Array<Record<string, unknown>>) {
        mediaToDelete.push(...parseMediaUrls(null, r.media_urls));
      }
    }
    const ownedArtistIds: string[] = [];
    if (Array.isArray(artistRows)) {
      for (const r of artistRows as Array<Record<string, unknown>>) {
        ownedArtistIds.push(String(r.id));
        mediaToDelete.push(
          typeof r.cover_photo_url === 'string' ? r.cover_photo_url : null,
          ...parseMediaUrls(null, r.portfolio_urls),
        );
      }
    }

    await Promise.allSettled([
      supabase.from('app_sessions').delete().eq('user_id', userId),
      supabase.from('department_group_members').delete().eq('user_id', userId),
      supabase.from('posts').delete().eq('user_id', userId),
      supabase.from('post_likes').delete().eq('user_id', userId),
      supabase.from('post_comments').delete().eq('user_id', userId),
      supabase.from('statuses').delete().eq('user_id', userId),
      supabase.from('status_views').delete().eq('viewer_id', userId),
      supabase.from('follows').delete().or(`follower_id.eq.${userId},following_id.eq.${userId}`),
      supabase.from('blocks').delete().or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
      supabase.from('notifications').delete().or(`user_id.eq.${userId},actor_id.eq.${userId}`),
      supabase.from('messages').delete().or(`sender_id.eq.${userId},receiver_id.eq.${userId}`),
      supabase.from('group_messages').delete().eq('sender_id', userId),
      supabase.from('marketplace_items').delete().eq('seller_id', userId),
      supabase.from('marketplace_orders').delete().or(`buyer_id.eq.${userId},seller_id.eq.${userId}`),
      supabase.from('marketplace_boost_requests').delete().eq('seller_id', userId),
      supabase.from('real_gist_posts').delete().eq('user_id', userId),
      supabase.from('real_gist_likes').delete().eq('user_id', userId),
      supabase.from('real_gist_comments').delete().eq('user_id', userId),
      supabase.from('crush_posts').delete().eq('user_id', userId),
      supabase.from('events').delete().eq('organizer_id', userId),
      supabase.from('event_rsvps').delete().eq('user_id', userId),
      supabase.from('artist_follows').delete().eq('follower_id', userId),
      ...ownedArtistIds.map((aid) => supabase.from('artist_follows').delete().eq('artist_id', aid)),
      supabase.from('artist_bookings').delete().or(`artist_user_id.eq.${userId},requester_id.eq.${userId}`),
      supabase.from('artist_profiles').delete().eq('user_id', userId),
      supabase.from('profiles').delete().eq('id', userId),
    ]);

    invalidateAuthCacheByUserId(userId);
    void removeSupabaseStorageUrls(mediaToDelete);
    return jsonResponse({ ok: true });
  }

  return null;
}
