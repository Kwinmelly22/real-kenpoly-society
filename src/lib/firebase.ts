import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { KENPOLY_DEPARTMENTS, KENPOLY_LEVELS } from '../constants/kenpoly';
import type { User } from '../types';
import { withTimeout } from '../utils/network';

export interface FirestoreUserRecord {
  uid: string;
  nickname: string;
  nicknameLower: string;
  fullName?: string;
  department?: string;
  level?: string;
  profilePhoto?: string | null;
  bio?: string;
  pinHash?: string;
  isOwner?: boolean;
  departmentUnlocked?: boolean;
  theme?: 'light' | 'dark';
  createdAt?: number;
  updatedAt?: number;
  lastLoginAt?: number;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  firestore: Firestore;
}

let cachedServicesPromise: Promise<FirebaseServices> | null = null;
let connectionTested = false;

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  auth?: Auth,
): never {
  const activeAuth = auth ?? (getApps().length > 0 ? getAuth(getApp()) : undefined);
  const current = activeAuth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: current?.uid ?? null,
      email: current?.email ?? null,
      emailVerified: current?.emailVerified ?? null,
      isAnonymous: current?.isAnonymous ?? null,
      tenantId: current?.tenantId ?? null,
      providerInfo:
        current?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function nicknameToAuthEmail(nickname: string): string {
  return `${nickname.trim().toLowerCase()}@realkenpoly.app`;
}

export function pinToFirebasePassword(pin: string): string {
  return pin;
}

export function legacyPinToFirebasePassword(pin: string): string {
  return `rks_pin_${pin}`;
}

export function generateFirestoreUserId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const rnd = Math.random().toString(36).slice(2, 12);
  return `usr_${Date.now()}_${rnd}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

async function digestSha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const buf = await crypto.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(buf));
  }
  // Fallback deterministic mixing if SubtleCrypto is unavailable (e.g., non-HTTPS local preview)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `fb_${(h1 >>> 0).toString(16).padStart(8, '0')}_${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function hashPinForFirestore(pin: string): Promise<string> {
  const salt = randomHex(8);
  const hash = await digestSha256Hex(`${salt}:${pin}`);
  return `sha256$${salt}$${hash}`;
}

export async function verifyPinForFirestore(
  pin: string,
  storedPinHash?: string,
): Promise<boolean> {
  if (!storedPinHash || typeof storedPinHash !== 'string') return false;
  if (storedPinHash.startsWith('sha256$')) {
    const parts = storedPinHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHash] = parts;
    const computed = await digestSha256Hex(`${salt}:${pin}`);
    return computed === expectedHash;
  }
  return storedPinHash === pin;
}

export async function testFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    const { firestore } = await initFirebase();
    await withTimeout(
      getDocFromServer(doc(firestore, 'test', 'connection')),
      5000,
      'Firestore connection test timed out.',
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function initFirebase(): Promise<FirebaseServices> {
  if (cachedServicesPromise) {
    return cachedServicesPromise;
  }

  cachedServicesPromise = (async () => {
    const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    const auth = getAuth(app);
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const firestore = firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app);
    return { app, auth, firestore };
  })().catch((err) => {
    cachedServicesPromise = null;
    throw err;
  });

  return cachedServicesPromise;
}

export async function saveUserToFirestore(
  uid: string,
  userData: FirestoreUserRecord,
  options?: { throwOnError?: boolean; plainPin?: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const { auth, firestore } = await initFirebase();
    const now = Date.now();
    const cleanProfilePhoto =
      typeof userData.profilePhoto === 'string' && userData.profilePhoto.length <= 200000
        ? userData.profilePhoto
        : null;

    let pinHash = userData.pinHash;
    if (!pinHash && options?.plainPin) {
      pinHash = await hashPinForFirestore(options.plainPin);
    }

    const existingSnap = await withTimeout(
      getDoc(doc(firestore, 'users', uid)),
      4500,
      'Checking Firestore user record timed out.',
    ).catch(() => null);

    const existingData = existingSnap?.exists()
      ? (existingSnap.data() as FirestoreUserRecord)
      : null;

    const payload: Record<string, unknown> = {
      uid,
      nickname: (userData.nickname || existingData?.nickname || '').trim().slice(0, 30),
      nicknameLower: (
        userData.nicknameLower ||
        userData.nickname ||
        existingData?.nicknameLower ||
        ''
      )
        .trim()
        .toLowerCase()
        .slice(0, 30),
      fullName: (userData.fullName ?? existingData?.fullName ?? '').slice(0, 80),
      department: (userData.department ?? existingData?.department ?? '').slice(0, 120),
      level: (userData.level ?? existingData?.level ?? '').slice(0, 40),
      profilePhoto: cleanProfilePhoto ?? existingData?.profilePhoto ?? null,
      bio: (userData.bio ?? existingData?.bio ?? '').slice(0, 500),
      pinHash: pinHash ?? existingData?.pinHash ?? (await hashPinForFirestore('000000')),
      isOwner: Boolean(existingData?.isOwner ?? userData.isOwner ?? false),
      departmentUnlocked: Boolean(
        userData.departmentUnlocked ?? existingData?.departmentUnlocked ?? false,
      ),
      theme: userData.theme ?? existingData?.theme ?? 'light',
      createdAt: existingData?.createdAt ?? userData.createdAt ?? now,
      updatedAt: userData.updatedAt ?? now,
      lastLoginAt: userData.lastLoginAt ?? existingData?.lastLoginAt ?? now,
    };

    try {
      await withTimeout(
        setDoc(doc(firestore, 'users', uid), payload, { merge: true }),
        7000,
        'Saving user to Firestore timed out.',
      );
    } catch (writeErr) {
      const msg = writeErr instanceof Error ? writeErr.message : String(writeErr);
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(writeErr, OperationType.WRITE, path, auth);
      }
      throw writeErr;
    }
  } catch (err) {
    if (options?.throwOnError) {
      throw err;
    }
  }
}

export async function getUserFromFirestore(uid: string): Promise<FirestoreUserRecord | null> {
  const path = `users/${uid}`;
  try {
    const { auth, firestore } = await initFirebase();
    try {
      const snap = await withTimeout(
        getDoc(doc(firestore, 'users', uid)),
        5000,
        'Reading user from Firestore timed out.',
      );
      if (!snap.exists()) return null;
      return snap.data() as FirestoreUserRecord;
    } catch (readErr) {
      const msg = readErr instanceof Error ? readErr.message : String(readErr);
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(readErr, OperationType.GET, path, auth);
      }
      throw readErr;
    }
  } catch {
    return null;
  }
}

export async function getUserByNicknameFromFirestore(
  nickname: string,
): Promise<FirestoreUserRecord | null> {
  const target = nickname.trim().toLowerCase();
  if (!target) return null;
  const path = 'users';
  try {
    const { auth, firestore } = await initFirebase();
    const q = query(
      collection(firestore, 'users'),
      where('nicknameLower', '==', target),
      limit(1),
    );
    try {
      const snap = await withTimeout(
        getDocs(q),
        6000,
        'Reading user from Firestore timed out.',
      );
      if (snap.empty) return null;
      const docSnap = snap.docs[0];
      const data = docSnap.data() as FirestoreUserRecord;
      return { ...data, uid: data.uid || docSnap.id };
    } catch (queryErr) {
      const msg = queryErr instanceof Error ? queryErr.message : String(queryErr);
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(queryErr, OperationType.LIST, path, auth);
      }
      throw queryErr;
    }
  } catch {
    return null;
  }
}

export async function checkNicknameExistsInFirestore(nickname: string): Promise<boolean> {
  const existing = await getUserByNicknameFromFirestore(nickname);
  return existing !== null;
}

export async function updateUserPinInFirestore(
  uid: string,
  newPin: string,
): Promise<void> {
  const path = `users/${uid}`;
  const { auth, firestore } = await initFirebase();
  const pinHash = await hashPinForFirestore(newPin);
  try {
    await withTimeout(
      updateDoc(doc(firestore, 'users', uid), {
        pinHash,
        updatedAt: Date.now(),
      }),
      6000,
      'Updating PIN in Firestore timed out.',
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(err, OperationType.UPDATE, path, auth);
    }
    throw err;
  }
}

export async function updateUserProfileInFirestore(
  uid: string,
  updates: Partial<
    Pick<
      FirestoreUserRecord,
      | 'fullName'
      | 'department'
      | 'level'
      | 'departmentUnlocked'
      | 'bio'
      | 'profilePhoto'
      | 'theme'
      | 'lastLoginAt'
    >
  > & { newPin?: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const { auth, firestore } = await initFirebase();
    const payload: Record<string, unknown> = {
      updatedAt: Date.now(),
    };
    if (typeof updates.fullName === 'string') payload.fullName = updates.fullName.slice(0, 80);
    if (typeof updates.department === 'string') payload.department = updates.department.slice(0, 120);
    if (typeof updates.level === 'string') payload.level = updates.level.slice(0, 40);
    if (typeof updates.departmentUnlocked === 'boolean') {
      payload.departmentUnlocked = updates.departmentUnlocked;
    }
    if (typeof updates.bio === 'string') payload.bio = updates.bio.slice(0, 500);
    if (updates.profilePhoto !== undefined) {
      payload.profilePhoto =
        typeof updates.profilePhoto === 'string' && updates.profilePhoto.length <= 200000
          ? updates.profilePhoto
          : null;
    }
    if (updates.theme === 'light' || updates.theme === 'dark') payload.theme = updates.theme;
    if (typeof updates.lastLoginAt === 'number') payload.lastLoginAt = updates.lastLoginAt;
    if (updates.newPin) {
      payload.pinHash = await hashPinForFirestore(updates.newPin);
    }

    try {
      await withTimeout(
        updateDoc(doc(firestore, 'users', uid), payload),
        6000,
        'Updating profile in Firestore timed out.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(err, OperationType.UPDATE, path, auth);
      }
      throw err;
    }
  } catch {
    // Non-blocking fallback when updating non-critical fields
  }
}

export async function deleteUserFromFirestore(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const { auth, firestore } = await initFirebase();
    try {
      await withTimeout(
        deleteDoc(doc(firestore, 'users', uid)),
        5000,
        'Deleting Firestore user timed out.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(err, OperationType.DELETE, path, auth);
      }
      throw err;
    }
  } catch {
    // Best-effort cleanup
  }
}

export function firestoreRecordToPublicUser(record: FirestoreUserRecord): User {
  const cleanNick = (record.nickname || 'student').trim();
  const cleanFullName =
    typeof record.fullName === 'string' && record.fullName.trim().length >= 2
      ? record.fullName.trim()
      : cleanNick;
  const dept =
    record.department && (KENPOLY_DEPARTMENTS as readonly string[]).includes(record.department)
      ? record.department
      : KENPOLY_DEPARTMENTS[0];
  const lvl =
    record.level && (KENPOLY_LEVELS as readonly string[]).includes(record.level)
      ? record.level
      : KENPOLY_LEVELS[0];

  return {
    id: record.uid,
    fullName: cleanFullName,
    nickname: cleanNick,
    department: dept,
    level: lvl,
    bio: record.bio ?? '',
    isOwner: Boolean(record.isOwner),
    departmentUnlocked: Boolean(record.departmentUnlocked),
    theme: record.theme === 'dark' ? 'dark' : 'light',
    profilePhoto: record.profilePhoto ?? null,
    createdAt: record.createdAt ?? Date.now(),
  };
}

let interactiveAuthDepth = 0;

export function setInteractiveAuthInProgress(active: boolean): void {
  if (active) {
    interactiveAuthDepth += 1;
  } else {
    interactiveAuthDepth = Math.max(0, interactiveAuthDepth - 1);
  }
}

export function isInteractiveAuthInProgress(): boolean {
  return interactiveAuthDepth > 0;
}
