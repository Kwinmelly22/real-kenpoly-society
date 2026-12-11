import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { isValidPin } from '../constants/kenpoly';
import { ensureUserInDepartmentGroupInFirestore } from '../lib/departmentGroups';
import {
  firestoreRecordToPublicUser,
  getUserByNicknameFromFirestore,
  getUserFromFirestore,
  hashPinForFirestore,
  initFirebase,
  legacyPinToFirebasePassword,
  nicknameToAuthEmail,
  pinToFirebasePassword,
  saveUserToFirestore,
  setInteractiveAuthInProgress,
  updateUserPinInFirestore,
  updateUserProfileInFirestore,
  verifyPinForFirestore,
  type FirestoreUserRecord,
} from '../lib/firebase';
import { supabase } from '../lib/supabase';
import type { User } from '../types';
import { fetchWithTimeout, isJsonResponse, withTimeout } from '../utils/network';
import { BrandMark } from './BrandMark';
import { SiteFooter, type LegalPageType } from './SiteFooter';

interface SignInPageProps {
  notice?: string;
  onSuccess: (token: string, user: User) => void;
  onGoToSignUp: () => void;
  onOpenLegalPage?: (page: LegalPageType) => void;
}

export function SignInPage({
  notice,
  onSuccess,
  onGoToSignUp,
  onOpenLegalPage,
}: SignInPageProps) {
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [localNotice, setLocalNotice] = useState(notice || '');
  const [submitting, setSubmitting] = useState(false);

  // Forgot PIN? Reset state (Nickname + PIN only, no email)
  const [resetMode, setResetMode] = useState(false);
  const [resetNickname, setResetNickname] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmNewPin, setShowConfirmNewPin] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    setLocalNotice(notice || '');
  }, [notice]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLocalNotice('');

    const trimmedNick = nickname.trim();
    if (!trimmedNick) {
      setError('Account no exist, please Create Account first');
      return;
    }

    if (!isValidPin(pin)) {
      setError('PIN must be at least 6 digits.');
      return;
    }

    setSubmitting(true);
    setInteractiveAuthInProgress(true);
    try {
      const { auth } = await initFirebase();
      const syntheticEmail = nicknameToAuthEmail(trimmedNick);
      const firebasePassword = pinToFirebasePassword(pin);

      // 1. Read user record from Firestore "users" collection
      let fsProfile = await getUserByNicknameFromFirestore(trimmedNick);
      let fbUser: import('firebase/auth').User | null = null;
      let authenticatedViaFirestorePin = false;

      // 2. Verify via Firestore PIN hash if record exists in Firestore
      if (fsProfile?.pinHash) {
        authenticatedViaFirestorePin = await verifyPinForFirestore(pin, fsProfile.pinHash);
      }

      // 3. Also attempt Firebase Auth sign-in when Email/Password provider is enabled
      try {
        const cred = await signInWithEmailAndPassword(auth, syntheticEmail, firebasePassword);
        fbUser = cred.user;
      } catch (fbErr) {
        const code = (fbErr as { code?: string })?.code || '';

        if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
          try {
            const legacyPrefixedCred = await signInWithEmailAndPassword(
              auth,
              syntheticEmail,
              legacyPinToFirebasePassword(pin),
            );
            fbUser = legacyPrefixedCred.user;
            await updatePassword(fbUser, firebasePassword).catch(() => {});
          } catch {
            // Continue with Firestore PIN check or legacy fallback
          }
        }

        if (
          !fbUser &&
          !authenticatedViaFirestorePin &&
          code !== 'auth/operation-not-allowed' &&
          code !== 'auth/admin-restricted-operation' &&
          code !== 'auth/user-not-found' &&
          code !== 'auth/wrong-password' &&
          code !== 'auth/invalid-credential'
        ) {
          throw fbErr;
        }
      }

      // 4. If neither Firebase Auth nor Firestore PIN succeeded yet, check legacy Express backend (preview) or report accurate error
      if (!fbUser && !authenticatedViaFirestorePin) {
        if (fsProfile) {
          setError('Wrong PIN for this nickname');
          return;
        }

        const legacyRes = await fetchWithTimeout(
          '/api/auth/verify-legacy-credentials',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nickname: trimmedNick, pin }),
          },
          5000,
        ).catch(() => null);

        if (isJsonResponse(legacyRes)) {
          const legacyData = (await legacyRes!.json().catch(() => ({}))) as {
            status?: string;
            error?: string;
            user?: {
              id?: string;
              fullName?: string;
              nickname?: string;
              department?: string;
              level?: string;
              profilePhoto?: string | null;
            };
          };

          if (!legacyRes!.ok) {
            setError(legacyData.error || 'Too many failed attempts. Please wait a moment.');
            return;
          }

          if (legacyData.status === 'legacy_match' && legacyData.user) {
            const canonicalNick = legacyData.user.nickname || trimmedNick;
            let uid = legacyData.user.id || `legacy_${canonicalNick.toLowerCase()}`;
            try {
              const createdCred = await createUserWithEmailAndPassword(
                auth,
                syntheticEmail,
                firebasePassword,
              );
              fbUser = createdCred.user;
              uid = fbUser.uid;
              await updateProfile(fbUser, { displayName: canonicalNick }).catch(() => {});
            } catch {
              // Email/Password disabled or already exists — migrate directly to Firestore
            }

            const newRecord: FirestoreUserRecord = {
              uid,
              nickname: canonicalNick,
              nicknameLower: canonicalNick.toLowerCase(),
              fullName: legacyData.user.fullName || canonicalNick,
              department: legacyData.user.department || '',
              level: legacyData.user.level || '',
              profilePhoto: legacyData.user.profilePhoto ?? null,
              pinHash: await hashPinForFirestore(pin),
              createdAt: Date.now(),
              updatedAt: Date.now(),
              lastLoginAt: Date.now(),
            };
            await saveUserToFirestore(uid, newRecord);
            fsProfile = newRecord;
            authenticatedViaFirestorePin = true;
          } else if (
            legacyData.status === 'wrong_pin' ||
            legacyData.status === 'already_migrated'
          ) {
            setError('Wrong PIN for this nickname');
            return;
          } else {
            setError('Account no exist, please Create Account first');
            return;
          }
        } else {
          setError('Account no exist, please Create Account first');
          return;
        }
      }

      // 5. Ensure Firestore "users" document exists and stays updated
      if (fbUser) {
        if (!fsProfile) {
          fsProfile = await getUserFromFirestore(fbUser.uid);
        }
        const resolvedNick = fsProfile?.nickname || fbUser.displayName || trimmedNick;
        if (!fsProfile || !fsProfile.pinHash) {
          const updatedRecord: FirestoreUserRecord = {
            uid: fsProfile?.uid || fbUser.uid,
            nickname: resolvedNick,
            nicknameLower: resolvedNick.toLowerCase(),
            fullName: fsProfile?.fullName || resolvedNick,
            department: fsProfile?.department || '',
            level: fsProfile?.level || '',
            profilePhoto: fsProfile?.profilePhoto ?? null,
            bio: fsProfile?.bio ?? '',
            pinHash: await hashPinForFirestore(pin),
            createdAt: fsProfile?.createdAt ?? Date.now(),
            updatedAt: Date.now(),
            lastLoginAt: Date.now(),
          };
          await saveUserToFirestore(updatedRecord.uid, updatedRecord);
          fsProfile = updatedRecord;
        } else {
          void updateUserProfileInFirestore(fsProfile.uid, { lastLoginAt: Date.now() });
        }

        // Optional Express backend session exchange (works in preview; skipped cleanly on Netlify)
        const idToken = await fbUser.getIdToken().catch(() => '');
        if (idToken) {
          const res = await fetchWithTimeout(
            '/api/auth/firebase-session',
            {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                idToken,
                firebaseUid: fbUser.uid,
                email: fbUser.email,
                nickname: fsProfile.nickname || trimmedNick,
                fullName: fsProfile.fullName,
                department: fsProfile.department,
                level: fsProfile.level,
                profilePhoto: fsProfile.profilePhoto,
                pin,
              }),
            },
            7000,
          ).catch(() => null);

          if (isJsonResponse(res)) {
            const data = await res!.json().catch(() => ({}));
            if (res!.ok && data.token && data.user) {
              const signedInUser = data.user as User;
              void ensureUserInDepartmentGroupInFirestore(signedInUser).catch(() => {});
              onSuccess(data.token as string, signedInUser);
              return;
            }
          }
        }
      } else if (fsProfile) {
        void updateUserProfileInFirestore(fsProfile.uid, { lastLoginAt: Date.now() });

        // Optional Express backend session sync when running in preview
        const signinRes = await fetchWithTimeout(
          '/api/auth/signin',
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nickname: fsProfile.nickname || trimmedNick, pin }),
          },
          5000,
        ).catch(() => null);

        if (isJsonResponse(signinRes)) {
          const data = await signinRes!.json().catch(() => ({}));
          if (signinRes!.ok && data.token && data.user) {
            const signedInUser = data.user as User;
            void ensureUserInDepartmentGroupInFirestore(signedInUser).catch(() => {});
            onSuccess(data.token as string, signedInUser);
            return;
          }
        }
      }

      if (!fsProfile) {
        setError('Could not load your profile from Firebase. Please try again.');
        return;
      }

      // Live Netlify static path: authenticate directly from Firestore user record
      const publicUser = firestoreRecordToPublicUser(fsProfile);
      await ensureUserInDepartmentGroupInFirestore(publicUser).catch(() => {});
      const localToken = `fb_fs_${fsProfile.uid}_${Math.random().toString(36).slice(2, 12)}`;
      onSuccess(localToken, publicUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setInteractiveAuthInProgress(false);
      setSubmitting(false);
    }
  }

  async function handleResetPinSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const trimmedNick = resetNickname.trim();
    if (!trimmedNick) {
      setError('Account no exist, please Create Account first');
      return;
    }
    if (!isValidPin(newPin)) {
      setError('New PIN must be at least 6 digits.');
      return;
    }
    if (newPin !== confirmNewPin) {
      setError('New PINs do not match.');
      return;
    }

    setResetBusy(true);
    try {
      // 1. Find user in Firestore "users" collection
      let fsProfile = await getUserByNicknameFromFirestore(trimmedNick);

      // 2. Fallback check in Supabase / Express if user existed prior to Firestore migration
      if (!fsProfile) {
        const sbRes = await withTimeout(
          supabase
            .from('profiles')
            .select('id, nickname, full_name, department, level, bio, profile_picture_url, created_at')
            .ilike('nickname', trimmedNick)
            .limit(1)
            .maybeSingle(),
          4500,
        ).catch(() => null);

        if (sbRes && !sbRes.error && sbRes.data) {
          const row = sbRes.data as {
            id: string;
            nickname: string;
            full_name?: string | null;
            department?: string | null;
            level?: string | null;
            bio?: string | null;
            profile_picture_url?: string | null;
            created_at?: string | null;
          };
          const createdTs = row.created_at ? Date.parse(row.created_at) : Date.now();
          const migrated: FirestoreUserRecord = {
            uid: row.id,
            nickname: row.nickname,
            nicknameLower: row.nickname.trim().toLowerCase(),
            fullName: row.full_name || row.nickname,
            department: row.department || '',
            level: row.level || '',
            bio: row.bio || '',
            profilePhoto: row.profile_picture_url ?? null,
            pinHash: await hashPinForFirestore(newPin),
            createdAt: Number.isFinite(createdTs) && createdTs > 0 ? createdTs : Date.now(),
            updatedAt: Date.now(),
          };
          await saveUserToFirestore(migrated.uid, migrated, { throwOnError: true });
          fsProfile = migrated;
        }
      }

      if (!fsProfile) {
        setError('Account no exist, please Create Account first');
        return;
      }

      // 3. Update PIN hash directly in Firestore "users" document
      await updateUserPinInFirestore(fsProfile.uid, newPin);

      // 4. Best-effort sync to Supabase & Express preview backend (never blocks Netlify reset)
      await withTimeout(
        supabase.from('profiles').update({ pin: newPin }).ilike('nickname', trimmedNick),
        3500,
      ).catch(() => {});

      await fetchWithTimeout(
        '/api/auth/reset-pin',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: trimmedNick, newPin }),
        },
        3500,
      ).catch(() => {});

      setNickname(fsProfile.nickname || trimmedNick);
      setPin('');
      setNewPin('');
      setConfirmNewPin('');
      setResetMode(false);
      setLocalNotice('PIN updated. Sign in with your Nickname and PIN.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md mx-auto bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-sm p-6 sm:p-8">
        <div className="text-center mb-7">
          <div className="flex justify-center mb-3">
            <BrandMark />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#2E1065] dark:text-white tracking-tight">
            Real Kenpoly Society
          </h1>
          <p className="text-sm text-[#5B4B75] dark:text-[#B8AECB] mt-1">
            {resetMode ? 'Reset Your PIN' : 'Welcome Back'}
          </p>
        </div>

        {localNotice && !error && !resetMode && (
          <div
            role="status"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-medium text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {localNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-4 py-3 text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {error}
          </div>
        )}

        {resetMode ? (
          <form onSubmit={handleResetPinSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="reset-nickname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Nickname
              </label>
              <input
                id="reset-nickname"
                type="text"
                required
                autoComplete="username"
                placeholder="Enter your nickname"
                value={resetNickname}
                onChange={(e) => {
                  setResetNickname(e.target.value);
                  setError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
              />
            </div>

            <div>
              <label htmlFor="reset-new-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                New PIN (min 6 digits)
              </label>
              <div className="relative">
                <input
                  id="reset-new-pin"
                  type={showNewPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="new-password"
                  placeholder="Min 6 digits"
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-sm text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPin((prev) => !prev)}
                  aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {showNewPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="reset-confirm-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Confirm New PIN
              </label>
              <div className="relative">
                <input
                  id="reset-confirm-pin"
                  type={showConfirmNewPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter new PIN"
                  value={confirmNewPin}
                  onChange={(e) => {
                    setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-sm text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmNewPin((prev) => !prev)}
                  aria-label={showConfirmNewPin ? 'Hide confirm PIN' : 'Show confirm PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
                >
                  {showConfirmNewPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={resetBusy}
              className="w-full min-h-[52px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-base transition-all active:scale-[0.99] cursor-pointer mt-2"
            >
              {resetBusy ? 'Updating PIN...' : 'Update PIN'}
            </button>

            <button
              type="button"
              onClick={() => {
                setResetMode(false);
                setError('');
              }}
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft size={16} />
              <span>Back to Sign In</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {/* Nickname ONLY (no email field) */}
            <div>
              <label htmlFor="signin-nickname" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                Nickname
              </label>
              <input
                id="signin-nickname"
                type="text"
                required
                autoComplete="username"
                placeholder="Enter your nickname"
                value={nickname}
                onChange={(e) => {
                  setNickname(e.target.value);
                  setError('');
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] px-3.5 py-2.5 text-sm text-[#1E1035] dark:text-white placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
              />
            </div>

            {/* PIN */}
            <div>
              <label htmlFor="signin-pin" className="block text-sm font-semibold text-[#2E1065] dark:text-white mb-1.5">
                PIN
              </label>
              <div className="relative">
                <input
                  id="signin-pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={12}
                  required
                  autoComplete="current-password"
                  placeholder="Enter PIN (min 6 digits)"
                  value={pin}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 12);
                    setPin(digitsOnly);
                    setError('');
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] pl-3.5 pr-12 py-2.5 text-sm text-[#1E1035] dark:text-white tracking-widest placeholder:tracking-normal placeholder:text-[#8E7FA8] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] hover:text-[#2E1065] dark:hover:text-white"
                >
                  {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <div className="flex justify-end mt-1">
                <button
                  type="button"
                  onClick={() => {
                    setResetNickname(nickname.trim());
                    setNewPin('');
                    setConfirmNewPin('');
                    setError('');
                    setLocalNotice('');
                    setResetMode(true);
                  }}
                  className="min-h-[36px] px-1 text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] underline underline-offset-2 cursor-pointer"
                >
                  Forgot PIN? Reset
                </button>
              </div>
            </div>

            {/* Sign In button - purple, large */}
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[52px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white font-semibold text-base transition-all active:scale-[0.99] cursor-pointer mt-2"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-[#5B4B75] dark:text-[#B8AECB]">
          New here?{' '}
          <button
            type="button"
            onClick={onGoToSignUp}
            className="font-semibold text-[#6D28D9] dark:text-[#C4B5FD] hover:text-[#4C1D95] underline underline-offset-2 cursor-pointer py-2 px-1"
          >
            Create Account
          </button>
        </p>

        {onOpenLegalPage && <SiteFooter compact onOpenLegalPage={onOpenLegalPage} />}
      </div>
    </div>
  );
}
