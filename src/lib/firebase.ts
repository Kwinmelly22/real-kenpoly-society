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
  getDocs,
  getFirestore,
  limit,
  query,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { withTimeout } from '../utils/network';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCRO1fpC_ncCq39srwxpJemmE6MT_ZLiG8',
  authDomain: 'realkenpolysociety-1a505.firebaseapp.com',
  projectId: 'realkenpolysociety-1a505',
  storageBucket: 'realkenpolysociety-1a505.firebasestorage.app',
  messagingSenderId: '439609739504',
  appId: '1:439609739504:web:0af007a46dd68ec2179a35',
  measurementId: 'G-T1WGH4Y1PT',
} as const;

export interface FirestoreUserRecord {
  uid: string;
  nickname: string;
  nicknameLower: string;
  fullName?: string;
  department?: string;
  level?: string;
  profilePhoto?: string | null;
  bio?: string;
  createdAt?: number;
}

interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  firestore: Firestore;
}

let cachedServicesPromise: Promise<FirebaseServices> | null = null;

export function nicknameToAuthEmail(nickname: string): string {
  return `${nickname.trim().toLowerCase()}@realkenpoly.app`;
}

export function pinToFirebasePassword(pin: string): string {
  return pin;
}

export function legacyPinToFirebasePassword(pin: string): string {
  return `rks_pin_${pin}`;
}

export async function initFirebase(): Promise<FirebaseServices> {
  if (cachedServicesPromise) {
    return cachedServicesPromise;
  }

  cachedServicesPromise = (async () => {
    const app = getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);
    const auth = getAuth(app);
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const firestore = getFirestore(app);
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
  options?: { throwOnError?: boolean },
): Promise<void> {
  try {
    const { firestore } = await initFirebase();
    await withTimeout(
      setDoc(
        doc(firestore, 'users', uid),
        {
          uid,
          nickname: userData.nickname,
          nicknameLower: userData.nicknameLower,
          fullName: userData.fullName ?? '',
          department: userData.department ?? '',
          level: userData.level ?? '',
          profilePhoto: userData.profilePhoto ?? null,
          bio: userData.bio ?? '',
          createdAt: userData.createdAt ?? Date.now(),
        },
        { merge: true },
      ),
      6000,
      'Saving user to Firestore timed out.',
    );
  } catch (err) {
    if (options?.throwOnError) {
      throw err;
    }
  }
}

export async function getUserFromFirestore(uid: string): Promise<FirestoreUserRecord | null> {
  try {
    const { firestore } = await initFirebase();
    const snap = await withTimeout(
      getDoc(doc(firestore, 'users', uid)),
      4500,
      'Reading user from Firestore timed out.',
    );
    if (!snap.exists()) return null;
    return snap.data() as FirestoreUserRecord;
  } catch {
    return null;
  }
}

export async function checkNicknameExistsInFirestore(nickname: string): Promise<boolean> {
  const target = nickname.trim().toLowerCase();
  if (!target) return false;
  try {
    const { firestore } = await initFirebase();
    const q = query(
      collection(firestore, 'users'),
      where('nicknameLower', '==', target),
      limit(1),
    );
    const snap = await withTimeout(getDocs(q), 4000, 'Firestore nickname lookup timed out.');
    return !snap.empty;
  } catch {
    return false;
  }
}

export async function deleteUserFromFirestore(uid: string): Promise<void> {
  try {
    const { firestore } = await initFirebase();
    await withTimeout(
      deleteDoc(doc(firestore, 'users', uid)),
      4000,
      'Deleting Firestore user timed out.',
    );
  } catch {
    // Best-effort cleanup
  }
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

