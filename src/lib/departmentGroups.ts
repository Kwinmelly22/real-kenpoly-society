import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { isValidDepartment, isValidLevel } from '../constants/kenpoly';
import type {
  DepartmentGroupInfo,
  DepartmentGroupMember,
  DepartmentGroupMessage,
  DepartmentGroupSharedMedia,
  DepartmentGroupSummary,
  User,
  UserSummary,
} from '../types';
import { compressImageFile } from '../utils/imageCompress';
import { fileToDataUrl, withTimeout } from '../utils/network';
import { OperationType, handleFirestoreError, initFirebase } from './firebase';
import { supabase } from './supabase';

const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export interface FirestoreDepartmentGroupDoc {
  groupId: string;
  groupKey: string;
  name: string;
  department: string;
  level: string;
  description?: string;
  groupPhoto?: string | null;
  lastMessageText?: string | null;
  lastMessageType?: 'text' | 'voice' | 'photo' | 'video' | null;
  lastMessageSenderId?: string | null;
  lastMessageSenderName?: string | null;
  lastMessageDurationSeconds?: number | null;
  lastMessageCreatedAt?: number | null;
  createdAt: number;
  updatedAt?: number;
}

export interface FirestoreDepartmentGroupMemberDoc {
  userId: string;
  groupId: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  profilePhoto?: string | null;
  isOwner?: boolean;
  notificationsMuted?: boolean;
  lastSeenAt?: number;
  joinedAt: number;
  updatedAt?: number;
}

export interface FirestoreDepartmentGroupMessageDoc {
  id: string;
  groupId: string;
  groupKey: string;
  senderId: string;
  senderFullName: string;
  senderNickname: string;
  senderDepartment: string;
  senderLevel: string;
  senderProfilePhoto?: string | null;
  senderIsOwner?: boolean;
  type: 'text' | 'voice' | 'photo' | 'video';
  content?: string;
  mediaUrl?: string | null;
  mediaUrls?: string[];
  durationSeconds?: number | null;
  createdAt: number;
}

export function makeDepartmentGroupKey(department: string, level: string): string {
  return `${department.trim()}::${level.trim()}`;
}

export function makeDepartmentGroupName(department: string, level: string): string {
  return `${department.trim()} - ${level.trim()}`;
}

export function makeDefaultDepartmentGroupDescription(
  department: string,
  level: string,
): string {
  return `Official departmental group for ${department.trim()} - ${level.trim()} students.`;
}

export function makeFirestoreGroupId(department: string, level: string): string {
  const deptSlug =
    department
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'dept';
  const levelSlug =
    level
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'level';
  return `${deptSlug}__${levelSlug}`.slice(0, 128);
}

function generateMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function sanitizeDisplayName(value: string | undefined | null, fallback: string): string {
  const trimmed = (value || '').trim().slice(0, 80);
  if (trimmed.length >= 2) return trimmed;
  const cleanFallback = fallback.trim().slice(0, 80);
  return cleanFallback.length >= 2 ? cleanFallback : 'Student';
}

function sanitizeNickname(value: string | undefined | null): string {
  const trimmed = (value || '').trim().slice(0, 30);
  return trimmed.length >= 2 ? trimmed : 'student';
}

function sanitizePhoto(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200000) return null;
  return trimmed;
}

async function ensureGroupDocument(
  firestore: Firestore,
  department: string,
  level: string,
): Promise<FirestoreDepartmentGroupDoc> {
  const groupId = makeFirestoreGroupId(department, level);
  const groupRef = doc(firestore, 'department_groups', groupId);
  const snap = await withTimeout(
    getDoc(groupRef),
    5000,
    'Loading departmental group timed out.',
  );

  if (snap.exists()) {
    return snap.data() as FirestoreDepartmentGroupDoc;
  }

  const now = Date.now();
  const payload: FirestoreDepartmentGroupDoc = {
    groupId,
    groupKey: makeDepartmentGroupKey(department, level),
    name: makeDepartmentGroupName(department, level),
    department,
    level,
    description: makeDefaultDepartmentGroupDescription(department, level),
    groupPhoto: null,
    createdAt: now,
    updatedAt: now,
  };

  await withTimeout(
    setDoc(groupRef, payload),
    5000,
    'Creating departmental group timed out.',
  );

  return payload;
}

/**
 * Strictly ensures ONLY this user belongs to ONLY their exact Department + Level group.
 * Never adds users from other departments or levels.
 */
export async function ensureUserInDepartmentGroupInFirestore(
  user: User,
): Promise<{ group: FirestoreDepartmentGroupDoc; member: FirestoreDepartmentGroupMemberDoc } | null> {
  if (!user?.id || user.departmentUnlocked) {
    return null;
  }
  if (!isValidDepartment(user.department) || !isValidLevel(user.level)) {
    return null;
  }

  const { auth, firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);
  const memberPath = `department_groups/${groupId}/members/${user.id}`;

  try {
    const groupDoc = await ensureGroupDocument(firestore, user.department, user.level);
    const memberRef = doc(firestore, 'department_groups', groupId, 'members', user.id);
    const memberSnap = await withTimeout(
      getDoc(memberRef),
      5000,
      'Checking departmental group membership timed out.',
    );

    const now = Date.now();
    const cleanNick = sanitizeNickname(user.nickname);
    const cleanName = sanitizeDisplayName(user.fullName, cleanNick);
    const cleanPhoto = sanitizePhoto(user.profilePhoto);

    if (!memberSnap.exists()) {
      const memberDoc: FirestoreDepartmentGroupMemberDoc = {
        userId: user.id,
        groupId,
        fullName: cleanName,
        nickname: cleanNick,
        department: user.department,
        level: user.level,
        profilePhoto: cleanPhoto,
        isOwner: Boolean(user.isOwner),
        notificationsMuted: false,
        lastSeenAt: now,
        joinedAt: now,
        updatedAt: now,
      };
      await withTimeout(
        setDoc(memberRef, memberDoc),
        5000,
        'Joining departmental group timed out.',
      );
      return { group: groupDoc, member: memberDoc };
    }

    const existing = memberSnap.data() as FirestoreDepartmentGroupMemberDoc;
    // Double-check strict Department + Level equality
    if (existing.department !== user.department || existing.level !== user.level) {
      await deleteDoc(memberRef).catch(() => {});
      const freshDoc: FirestoreDepartmentGroupMemberDoc = {
        userId: user.id,
        groupId,
        fullName: cleanName,
        nickname: cleanNick,
        department: user.department,
        level: user.level,
        profilePhoto: cleanPhoto,
        isOwner: Boolean(user.isOwner),
        notificationsMuted: false,
        lastSeenAt: now,
        joinedAt: now,
        updatedAt: now,
      };
      await setDoc(memberRef, freshDoc);
      return { group: groupDoc, member: freshDoc };
    }

    const needsProfileSync =
      existing.fullName !== cleanName ||
      existing.nickname !== cleanNick ||
      (existing.profilePhoto ?? null) !== cleanPhoto ||
      Boolean(existing.isOwner) !== Boolean(user.isOwner);
    const needsSeenSync = !existing.lastSeenAt || now - existing.lastSeenAt > 60000;

    if (needsProfileSync || needsSeenSync) {
      const updatedFields = {
        fullName: cleanName,
        nickname: cleanNick,
        profilePhoto: cleanPhoto,
        isOwner: Boolean(user.isOwner),
        lastSeenAt: now,
        updatedAt: now,
      };
      await updateDoc(memberRef, updatedFields).catch(() => {});
      return {
        group: groupDoc,
        member: { ...existing, ...updatedFields },
      };
    }

    return { group: groupDoc, member: existing };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.WRITE, memberPath, auth);
    }
    throw err;
  }
}

async function listExactGroupMembers(
  firestore: Firestore,
  groupId: string,
  department: string,
  level: string,
): Promise<FirestoreDepartmentGroupMemberDoc[]> {
  const snap = await withTimeout(
    getDocs(query(collection(firestore, 'department_groups', groupId, 'members'), limit(100))),
    6000,
    'Loading group members timed out.',
  );

  // Strict client-side filter guarantees zero cross-department or cross-level leakage
  return snap.docs
    .map((d) => d.data() as FirestoreDepartmentGroupMemberDoc)
    .filter((m) => m.department === department && m.level === level)
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

function mapMemberDocToPublic(
  m: FirestoreDepartmentGroupMemberDoc,
  now: number,
): DepartmentGroupMember {
  const lastSeen = m.lastSeenAt ?? 0;
  return {
    id: m.userId,
    fullName: m.fullName,
    nickname: m.nickname,
    department: m.department,
    level: m.level,
    profilePhoto: m.profilePhoto ?? null,
    isOwner: Boolean(m.isOwner),
    lastSeenAt: lastSeen,
    isOnline: lastSeen > 0 && now - lastSeen <= ONLINE_WINDOW_MS,
  };
}

function mapMessageDocToPublic(m: FirestoreDepartmentGroupMessageDoc): DepartmentGroupMessage {
  const urls = Array.isArray(m.mediaUrls) ? m.mediaUrls.filter(Boolean) : [];
  return {
    id: m.id,
    groupKey: m.groupKey,
    senderId: m.senderId,
    type: m.type,
    content: m.content ?? '',
    mediaUrl: urls[0] ?? m.mediaUrl ?? null,
    mediaUrls: urls.length > 0 ? urls : m.mediaUrl ? [m.mediaUrl] : [],
    durationSeconds: m.durationSeconds ?? null,
    createdAt: m.createdAt,
    sender: {
      id: m.senderId,
      fullName: m.senderFullName,
      nickname: m.senderNickname,
      department: m.senderDepartment,
      level: m.senderLevel,
      profilePhoto: m.senderProfilePhoto ?? null,
      isOwner: Boolean(m.senderIsOwner),
    },
  };
}

export async function getDepartmentGroupSummaryFromFirestore(
  user: User,
): Promise<DepartmentGroupSummary> {
  const { auth, firestore } = await initFirebase();
  const validDept = isValidDepartment(user.department);
  const validLevel = isValidLevel(user.level);

  if (!validDept || !validLevel) {
    return {
      groupKey: makeDepartmentGroupKey(user.department || 'Department', user.level || 'Level'),
      name: makeDepartmentGroupName(user.department || 'Department', user.level || 'Level'),
      department: user.department || '',
      level: user.level || '',
      description: 'Complete your Department and Level in Settings > Edit Profile to join your group.',
      groupPhoto: null,
      memberCount: 0,
      isMember: false,
      lastMessage: null,
    };
  }

  const groupId = makeFirestoreGroupId(user.department, user.level);
  const groupPath = `department_groups/${groupId}`;

  try {
    if (user.departmentUnlocked) {
      const groupDoc = await ensureGroupDocument(firestore, user.department, user.level);
      const members = await listExactGroupMembers(
        firestore,
        groupId,
        user.department,
        user.level,
      );
      return {
        groupKey: groupDoc.groupKey,
        name: groupDoc.name,
        department: groupDoc.department,
        level: groupDoc.level,
        description:
          groupDoc.description ||
          makeDefaultDepartmentGroupDescription(groupDoc.department, groupDoc.level),
        groupPhoto: groupDoc.groupPhoto ?? null,
        memberCount: members.length,
        isMember: false,
        lastMessage: null,
      };
    }

    const ensured = await ensureUserInDepartmentGroupInFirestore(user);
    if (!ensured) {
      throw new Error('Could not verify your Department and Level group.');
    }

    const { group } = ensured;
    const members = await listExactGroupMembers(
      firestore,
      groupId,
      user.department,
      user.level,
    );

    let lastMessage: DepartmentGroupMessage | null = null;
    if (group.lastMessageCreatedAt && group.lastMessageSenderName) {
      lastMessage = {
        id: `last-${group.lastMessageCreatedAt}`,
        groupKey: group.groupKey,
        senderId: group.lastMessageSenderId || user.id,
        type: group.lastMessageType || 'text',
        content: group.lastMessageText || '',
        mediaUrl: null,
        mediaUrls: [],
        durationSeconds: group.lastMessageDurationSeconds ?? null,
        createdAt: group.lastMessageCreatedAt,
        sender: {
          id: group.lastMessageSenderId || user.id,
          fullName: group.lastMessageSenderName,
          nickname: '',
          department: group.department,
          level: group.level,
          profilePhoto: null,
          isOwner: false,
        },
      };
    } else {
      const lastSnap = await getDocs(
        query(
          collection(firestore, 'department_groups', groupId, 'messages'),
          orderBy('createdAt', 'desc'),
          limit(1),
        ),
      ).catch(() => null);
      if (lastSnap && !lastSnap.empty) {
        const msgData = lastSnap.docs[0].data() as FirestoreDepartmentGroupMessageDoc;
        if (
          msgData.senderDepartment === group.department &&
          msgData.senderLevel === group.level
        ) {
          lastMessage = mapMessageDocToPublic(msgData);
        }
      }
    }

    return {
      groupKey: group.groupKey,
      name: group.name,
      department: group.department,
      level: group.level,
      description:
        group.description ||
        makeDefaultDepartmentGroupDescription(group.department, group.level),
      groupPhoto: group.groupPhoto ?? null,
      memberCount: Math.max(1, members.length),
      isMember: true,
      lastMessage,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.GET, groupPath, auth);
    }
    throw err;
  }
}

export async function getDepartmentGroupMessagesFromFirestore(user: User): Promise<{
  group: DepartmentGroupSummary;
  messages: DepartmentGroupMessage[];
}> {
  if (user.departmentUnlocked) {
    throw new Error('Only members of this department and level can view and chat in this group.');
  }
  const { auth, firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);
  const path = `department_groups/${groupId}/messages`;

  try {
    const summary = await getDepartmentGroupSummaryFromFirestore(user);
    if (!summary.isMember) {
      throw new Error('Only members of this department and level can view and chat in this group.');
    }

    const snap = await withTimeout(
      getDocs(
        query(
          collection(firestore, 'department_groups', groupId, 'messages'),
          orderBy('createdAt', 'desc'),
          limit(100),
        ),
      ),
      6000,
      'Loading group messages timed out.',
    );

    const messages = snap.docs
      .map((d) => d.data() as FirestoreDepartmentGroupMessageDoc)
      .filter(
        (m) =>
          m.senderDepartment === user.department && m.senderLevel === user.level,
      )
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(mapMessageDocToPublic);

    return { group: summary, messages };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.LIST, path, auth);
    }
    throw err;
  }
}

export function subscribeDepartmentGroupMessagesInFirestore(
  user: User,
  onMessages: (messages: DepartmentGroupMessage[]) => void,
  onError?: (err: Error) => void,
): () => void {
  if (user.departmentUnlocked || !isValidDepartment(user.department) || !isValidLevel(user.level)) {
    return () => {};
  }

  let unsub: (() => void) | null = null;
  let cancelled = false;

  void initFirebase().then(({ auth, firestore }) => {
    if (cancelled) return;
    const groupId = makeFirestoreGroupId(user.department, user.level);
    const path = `department_groups/${groupId}/messages`;
    const q = query(
      collection(firestore, 'department_groups', groupId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    unsub = onSnapshot(
      q,
      (snap) => {
        const msgs = snap.docs
          .map((d) => d.data() as FirestoreDepartmentGroupMessageDoc)
          .filter(
            (m) =>
              m.senderDepartment === user.department && m.senderLevel === user.level,
          )
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(mapMessageDocToPublic);
        onMessages(msgs);
      },
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission')) {
          try {
            handleFirestoreError(err, OperationType.LIST, path, auth);
          } catch (wrapped) {
            onError?.(wrapped instanceof Error ? wrapped : new Error(msg));
          }
          return;
        }
        onError?.(err instanceof Error ? err : new Error(msg));
      },
    );
  });

  return () => {
    cancelled = true;
    unsub?.();
  };
}

async function uploadMediaFileForGroup(
  groupId: string,
  file: File | Blob,
  filename: string,
  type: 'voice' | 'photo' | 'video',
): Promise<string | null> {
  // 1. Try Supabase public storage bucket first for crisp quality and minimal Firestore doc size
  try {
    const ext = (filename.split('.').pop() || (type === 'voice' ? 'webm' : type === 'video' ? 'mp4' : 'jpg'))
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 8) || 'bin';
    const objectPath = `department-groups/${groupId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const uploadRes = await withTimeout(
      supabase.storage.from('chat-media').upload(objectPath, file, {
        contentType: file.type || undefined,
        upsert: false,
      }),
      7000,
      'Media upload timed out.',
    );
    if (!uploadRes.error && uploadRes.data?.path) {
      const { data: pub } = supabase.storage.from('chat-media').getPublicUrl(uploadRes.data.path);
      if (pub?.publicUrl) {
        return pub.publicUrl;
      }
    }
  } catch {
    // Fallback below for photos / compact voice notes
  }

  // 2. Fallback: compact data URL for photos & short voice clips
  if (type === 'photo' && file instanceof File) {
    const compressed = await compressImageFile(file, { maxDimension: 520, quality: 0.68 });
    return fileToDataUrl(compressed, 160000);
  }
  if (type === 'voice' && file.size <= 160000) {
    return await new Promise<string | null>((resolve) => {
      try {
        const reader = new FileReader();
        reader.onload = () => {
          resolve(
            typeof reader.result === 'string' && reader.result.length <= 240000
              ? reader.result
              : null,
          );
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      } catch {
        resolve(null);
      }
    });
  }
  return null;
}

export async function sendDepartmentGroupMessageInFirestore(params: {
  user: User;
  type: 'text' | 'voice' | 'photo' | 'video';
  content?: string;
  files?: Array<File | Blob>;
  filenames?: string[];
  durationSeconds?: number | null;
}): Promise<DepartmentGroupMessage> {
  const { user, type } = params;
  if (user.departmentUnlocked) {
    throw new Error('Only members of this department and level can chat in this group.');
  }
  if (!isValidDepartment(user.department) || !isValidLevel(user.level)) {
    throw new Error('Invalid department or level.');
  }

  const content = (params.content || '').trim().slice(0, 1000);
  if (type === 'text' && !content) {
    throw new Error('Message cannot be empty.');
  }

  const ensured = await ensureUserInDepartmentGroupInFirestore(user);
  if (!ensured) {
    throw new Error('Only active members of this group can post messages.');
  }

  const { auth, firestore } = await initFirebase();
  const groupId = ensured.group.groupId;
  const messageId = generateMessageId();
  const path = `department_groups/${groupId}/messages/${messageId}`;

  const uploadedUrls: string[] = [];
  if (type !== 'text' && params.files && params.files.length > 0) {
    const cappedFiles = params.files.slice(0, 5);
    for (let i = 0; i < cappedFiles.length; i++) {
      const f = cappedFiles[i];
      const fname = params.filenames?.[i] || `media-${i}`;
      const url = await uploadMediaFileForGroup(groupId, f, fname, type);
      if (url) uploadedUrls.push(url);
    }
    if (uploadedUrls.length === 0) {
      throw new Error(
        type === 'video'
          ? 'Could not upload video right now. Please try a shorter clip.'
          : 'Could not upload media right now. Please try a smaller file.',
      );
    }
  }

  const now = Date.now();
  const cleanNick = sanitizeNickname(user.nickname);
  const cleanName = sanitizeDisplayName(user.fullName, cleanNick);
  const cleanPhoto = sanitizePhoto(user.profilePhoto);
  const durationSeconds =
    type === 'voice' && typeof params.durationSeconds === 'number' && Number.isFinite(params.durationSeconds)
      ? Math.min(3600, Math.max(0, Math.round(params.durationSeconds)))
      : null;

  const docPayload: FirestoreDepartmentGroupMessageDoc = {
    id: messageId,
    groupId,
    groupKey: ensured.group.groupKey,
    senderId: user.id,
    senderFullName: cleanName,
    senderNickname: cleanNick,
    senderDepartment: user.department,
    senderLevel: user.level,
    senderProfilePhoto: cleanPhoto,
    senderIsOwner: Boolean(user.isOwner),
    type,
    content,
    mediaUrl: uploadedUrls[0] ?? null,
    mediaUrls: uploadedUrls,
    durationSeconds,
    createdAt: now,
  };

  try {
    await withTimeout(
      setDoc(doc(firestore, 'department_groups', groupId, 'messages', messageId), docPayload),
      6000,
      'Sending group message timed out.',
    );

    await updateDoc(doc(firestore, 'department_groups', groupId), {
      lastMessageText: content,
      lastMessageType: type,
      lastMessageSenderId: user.id,
      lastMessageSenderName: cleanName,
      lastMessageDurationSeconds: durationSeconds,
      lastMessageCreatedAt: now,
      updatedAt: now,
    }).catch(() => {});

    return mapMessageDocToPublic(docPayload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.CREATE, path, auth);
    }
    throw err;
  }
}

export async function getDepartmentGroupInfoFromFirestore(user: User): Promise<{
  group: DepartmentGroupInfo;
  members: DepartmentGroupMember[];
  sharedMedia: DepartmentGroupSharedMedia[];
}> {
  if (user.departmentUnlocked) {
    throw new Error('Only active members of this departmental group can view Group Info.');
  }
  const ensured = await ensureUserInDepartmentGroupInFirestore(user);
  if (!ensured) {
    throw new Error('Only active members of this departmental group can view Group Info.');
  }

  const { auth, firestore } = await initFirebase();
  const groupId = ensured.group.groupId;
  const now = Date.now();

  try {
    const [memberDocs, msgSnap] = await Promise.all([
      listExactGroupMembers(firestore, groupId, user.department, user.level),
      getDocs(
        query(
          collection(firestore, 'department_groups', groupId, 'messages'),
          orderBy('createdAt', 'desc'),
          limit(100),
        ),
      ),
    ]);

    const sharedMedia: DepartmentGroupSharedMedia[] = [];
    for (const d of msgSnap.docs) {
      const m = d.data() as FirestoreDepartmentGroupMessageDoc;
      if (m.senderDepartment !== user.department || m.senderLevel !== user.level) continue;
      if (m.type !== 'photo' && m.type !== 'video') continue;
      const urls =
        Array.isArray(m.mediaUrls) && m.mediaUrls.length > 0
          ? m.mediaUrls
          : m.mediaUrl
            ? [m.mediaUrl]
            : [];
      urls.forEach((url, idx) => {
        if (!url) return;
        sharedMedia.push({
          id: `${m.id}-${idx}`,
          type: m.type as 'photo' | 'video',
          content: m.content ?? '',
          mediaUrl: url,
          createdAt: m.createdAt,
          senderId: m.senderId,
          senderName: m.senderFullName,
          senderNickname: m.senderNickname,
        });
      });
    }

    const members = memberDocs.map((m) => mapMemberDocToPublic(m, now));

    return {
      group: {
        groupKey: ensured.group.groupKey,
        name: ensured.group.name,
        department: ensured.group.department,
        level: ensured.group.level,
        description:
          ensured.group.description ||
          makeDefaultDepartmentGroupDescription(
            ensured.group.department,
            ensured.group.level,
          ),
        groupPhoto: ensured.group.groupPhoto ?? null,
        memberCount: members.length,
        isMember: true,
        notificationsMuted: Boolean(ensured.member.notificationsMuted),
      },
      members,
      sharedMedia,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.GET, `department_groups/${groupId}`, auth);
    }
    throw err;
  }
}

export async function toggleDepartmentGroupMuteInFirestore(
  user: User,
  muted: boolean,
): Promise<boolean> {
  const { auth, firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);
  const path = `department_groups/${groupId}/members/${user.id}`;
  try {
    await updateDoc(doc(firestore, 'department_groups', groupId, 'members', user.id), {
      notificationsMuted: muted,
      updatedAt: Date.now(),
    });
    return muted;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.UPDATE, path, auth);
    }
    throw err;
  }
}

export async function updateDepartmentGroupInfoInFirestore(
  user: User,
  updates: { description?: string; groupPhotoFile?: File | null },
): Promise<{ description?: string; groupPhoto?: string | null }> {
  if (!user.isOwner) {
    throw new Error('Only the App Owner can update Group Info.');
  }
  const { auth, firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);
  const path = `department_groups/${groupId}`;

  const payload: Record<string, unknown> = {
    updatedAt: Date.now(),
  };
  const result: { description?: string; groupPhoto?: string | null } = {};

  if (typeof updates.description === 'string') {
    const trimmed = updates.description.trim().slice(0, 300);
    payload.description = trimmed;
    result.description = trimmed;
  }
  if (updates.groupPhotoFile) {
    const compressed = await compressImageFile(updates.groupPhotoFile, {
      maxDimension: 280,
      quality: 0.72,
    });
    const compact = await fileToDataUrl(compressed, 180000);
    if (!compact) {
      throw new Error('Group photo is too large. Please pick a smaller image.');
    }
    payload.groupPhoto = compact;
    result.groupPhoto = compact;
  }

  try {
    await updateDoc(doc(firestore, 'department_groups', groupId), payload);
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.UPDATE, path, auth);
    }
    throw err;
  }
}

export async function searchDepartmentGroupInFirestore(
  user: User,
  queryText: string,
): Promise<{
  messages: Array<{
    id: string;
    type: string;
    content: string;
    mediaUrl: string | null;
    createdAt: number;
    senderId: string;
    senderName: string;
    senderNickname: string;
    senderPhoto: string | null;
  }>;
  members: UserSummary[];
}> {
  const needle = queryText.trim().toLowerCase();
  if (!needle || user.departmentUnlocked) {
    return { messages: [], members: [] };
  }

  const { firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);

  const [memberDocs, msgSnap] = await Promise.all([
    listExactGroupMembers(firestore, groupId, user.department, user.level),
    getDocs(
      query(
        collection(firestore, 'department_groups', groupId, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(100),
      ),
    ),
  ]);

  const members: UserSummary[] = memberDocs
    .filter(
      (m) =>
        m.fullName.toLowerCase().includes(needle) ||
        m.nickname.toLowerCase().includes(needle),
    )
    .slice(0, 25)
    .map((m) => ({
      id: m.userId,
      fullName: m.fullName,
      nickname: m.nickname,
      department: m.department,
      level: m.level,
      profilePhoto: m.profilePhoto ?? null,
      isOwner: Boolean(m.isOwner),
    }));

  const messages = msgSnap.docs
    .map((d) => d.data() as FirestoreDepartmentGroupMessageDoc)
    .filter(
      (m) =>
        m.senderDepartment === user.department &&
        m.senderLevel === user.level &&
        (m.content || '').toLowerCase().includes(needle),
    )
    .slice(0, 40)
    .map((m) => ({
      id: m.id,
      type: m.type,
      content: m.content ?? '',
      mediaUrl: m.mediaUrl ?? m.mediaUrls?.[0] ?? null,
      createdAt: m.createdAt,
      senderId: m.senderId,
      senderName: m.senderFullName,
      senderNickname: m.senderNickname,
      senderPhoto: m.senderProfilePhoto ?? null,
    }));

  return { messages, members };
}

export async function exitDepartmentGroupInFirestore(user: User): Promise<User> {
  const { auth, firestore } = await initFirebase();
  const groupId = makeFirestoreGroupId(user.department, user.level);
  const memberPath = `department_groups/${groupId}/members/${user.id}`;
  const now = Date.now();

  try {
    await deleteDoc(doc(firestore, 'department_groups', groupId, 'members', user.id)).catch(
      () => {},
    );
    await updateDoc(doc(firestore, 'users', user.id), {
      departmentUnlocked: true,
      updatedAt: now,
    });
    return {
      ...user,
      departmentUnlocked: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.DELETE, memberPath, auth);
    }
    throw err;
  }
}

export async function removeMemberFromDepartmentGroupInFirestore(
  userId: string,
  department: string,
  level: string,
): Promise<void> {
  if (!userId || !isValidDepartment(department) || !isValidLevel(level)) return;
  try {
    const { firestore } = await initFirebase();
    const groupId = makeFirestoreGroupId(department, level);
    await deleteDoc(doc(firestore, 'department_groups', groupId, 'members', userId)).catch(
      () => {},
    );
  } catch {
    // Non-blocking cleanup
  }
}
