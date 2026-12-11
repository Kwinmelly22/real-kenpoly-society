import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { isValidPin } from '../constants/kenpoly';
import {
  checkNicknameExistsInFirestore,
  getUserFromFirestore,
  initFirebase,
  legacyPinToFirebasePassword,
  nicknameToAuthEmail,
  pinToFirebasePassword,
  saveUserToFirestore,
  setInteractiveAuthInProgress,
} from '../lib/firebase';
import { supabase } from '../lib/supabase';
import type { User } from '../types';
import { fetchWithTimeout, withTimeout } from '../utils/network';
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

      let fbUser: import('firebase/auth').User | null = null;
      try {
        const cred = await signInWithEmailAndPassword(auth, syntheticEmail, firebasePassword);
        fbUser = cred.user;
      } catch (fbErr) {
        const code = (fbErr as { code?: string })?.code || '';

        if (code === 'auth/user-not-found') {
          setError('Account no exist, please Create Account first');
          return;
        }

        // Silent compatibility fallback if account was created with legacy prefix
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
            // Continue checking legacy DB / existence
          }
        }

        if (!fbUser) {
          if (code === 'auth/wrong-password') {
            setError('Wrong PIN for this nickname');
            return;
          }

          if (code === 'auth/invalid-credential') {
            const [legacyRes, existsInFirestore, backendCheck] = await Promise.all([
              fetchWithTimeout(
                '/api/auth/verify-legacy-credentials',
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ nickname: trimmedNick, pin }),
                },
                6000,
              ).catch(() => null),
              checkNicknameExistsInFirestore(trimmedNick),
              fetchWithTimeout(
                `/api/auth/check-nickname?nickname=${encodeURIComponent(trimmedNick)}`,
                {},
                5000,
              )
                .then((r) => r.json().catch(() => ({ exists: false })))
                .catch(() => ({ exists: false })),
            ]);

            if (legacyRes) {
              const legacyData = (await legacyRes.json().catch(() => ({}))) as {
                status?: string;
                error?: string;
                user?: {
                  fullName?: string;
                  nickname?: string;
                  department?: string;
                  level?: string;
                  profilePhoto?: string | null;
                };
              };

              if (!legacyRes.ok) {
                setError(legacyData.error || 'Too many failed attempts. Please wait a moment.');
                return;
              }

              if (legacyData.status === 'legacy_match' && legacyData.user) {
                const createdCred = await createUserWithEmailAndPassword(
                  auth,
                  syntheticEmail,
                  firebasePassword,
                );
                fbUser = createdCred.user;
                const canonicalNick = legacyData.user.nickname || trimmedNick;
                await updateProfile(fbUser, { displayName: canonicalNick }).catch(() => {});
                await saveUserToFirestore(fbUser.uid, {
                  uid: fbUser.uid,
                  nickname: canonicalNick,
                  nicknameLower: canonicalNick.toLowerCase(),
                  fullName: legacyData.user.fullName || canonicalNick,
                  department: legacyData.user.department || '',
                  level: legacyData.user.level || '',
                  profilePhoto: legacyData.user.profilePhoto ?? null,
                });
              } else if (
                legacyData.status === 'wrong_pin' ||
                legacyData.status === 'already_migrated' ||
                existsInFirestore ||
                Boolean((backendCheck as { exists?: boolean }).exists)
              ) {
                setError('Wrong PIN for this nickname');
                return;
              } else {
                setError('Account no exist, please Create Account first');
                return;
              }
            } else if (
              existsInFirestore ||
              Boolean((backendCheck as { exists?: boolean }).exists)
            ) {
              setError('Wrong PIN for this nickname');
              return;
            } else {
              setError('Account no exist, please Create Account first');
              return;
            }
          } else {
            throw fbErr;
          }
        }
      }

      if (!fbUser) {
        setError('Could not sign in. Please try again.');
        return;
      }

      const [idToken, fsProfile] = await Promise.all([
        fbUser.getIdToken(),
        getUserFromFirestore(fbUser.uid),
      ]);

      // Ensure Firestore "users" document exists on login as well
      if (!fsProfile) {
        await saveUserToFirestore(fbUser.uid, {
          uid: fbUser.uid,
          nickname: trimmedNick,
          nicknameLower: trimmedNick.toLowerCase(),
        });
      }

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
            nickname: fsProfile?.nickname || trimmedNick,
            fullName: fsProfile?.fullName,
            department: fsProfile?.department,
            level: fsProfile?.level,
            profilePhoto: fsProfile?.profilePhoto,
            pin,
          }),
        },
        8000,
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.user) {
        setError(
          typeof data.error === 'string' ? data.error : 'Could not sign in. Please try again.',
        );
        return;
      }

      onSuccess(data.token as string, data.user as User);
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
      const { error: updateErr } = await withTimeout(
        supabase.from('profiles').update({ pin: newPin }).ilike('nickname', trimmedNick),
        5000,
      );

      if (updateErr) {
        setError(updateErr.message || 'Could not update PIN.');
        return;
      }

      await fetchWithTimeout(
        '/api/auth/reset-pin',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: trimmedNick, newPin }),
        },
        5000,
      ).catch(() => {});

      setNickname(trimmedNick);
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
