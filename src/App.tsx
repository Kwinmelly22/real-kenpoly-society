import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteUser, onAuthStateChanged, signOut } from 'firebase/auth';
import { BrandMark } from './components/BrandMark';
import { HomePage } from './components/HomePage';
import { LegalInfoPage } from './components/LegalInfoPage';
import { SignInPage } from './components/SignInPage';
import { SignUpPage } from './components/SignUpPage';
import {
  SiteFooter,
  getLegalPageFromPath,
  getPathForLegalPage,
  type LegalPageType,
} from './components/SiteFooter';
import { WelcomeScreen } from './components/WelcomeScreen';
import { ensureUserInDepartmentGroupInFirestore } from './lib/departmentGroups';
import {
  deleteUserFromFirestore,
  firestoreRecordToPublicUser,
  getUserByNicknameFromFirestore,
  getUserFromFirestore,
  initFirebase,
  isInteractiveAuthInProgress,
  testFirestoreConnection,
  updateUserProfileInFirestore,
} from './lib/firebase';
import { verifyCrushAndAnonymousSupabase } from './lib/supabase';
import type { ThemeMode, User } from './types';
import {
  clearPersistedSession,
  fetchWithTimeout,
  isJsonResponse,
  loadPersistedSession,
  savePersistedSession,
} from './utils/network';

type Screen = 'signup' | 'signin' | 'welcome' | 'home';

const THEME_STORAGE_KEY = 'kenpoly_theme';

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('signup');
  const [publicLegalPage, setPublicLegalPage] = useState<LegalPageType | null>(() =>
    getLegalPageFromPath(window.location.pathname),
  );
  const [checkingSession, setCheckingSession] = useState(true);
  const [signInNotice, setSignInNotice] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const isAuthenticatedRef = useRef(false);

  const openPublicLegalPage = useCallback((page: LegalPageType) => {
    setPublicLegalPage(page);
    const nextPath = getPathForLegalPage(page);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closePublicLegalPage = useCallback(() => {
    setPublicLegalPage(null);
    if (getLegalPageFromPath(window.location.pathname)) {
      window.history.pushState(null, '', '/');
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setPublicLegalPage(getLegalPageFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Verify Firestore & Supabase connectivity on app load
  useEffect(() => {
    void testFirestoreConnection();
    void verifyCrushAndAnonymousSupabase();
  }, []);

  // Keep user logged in forever via Firebase + Firestore + persisted session until explicit logout
  useEffect(() => {
    let active = true;
    let unsubscribeFirebase: (() => void) | null = null;
    let initialResolved = false;

    const applyAuthenticatedSession = (nextToken: string, nextUser: User) => {
      if (!active) return;
      isAuthenticatedRef.current = true;
      setToken(nextToken);
      setCurrentUser(nextUser);
      if (nextUser.theme === 'dark' || nextUser.theme === 'light') {
        setTheme(nextUser.theme);
      }
      void savePersistedSession(nextToken, nextUser);
      void ensureUserInDepartmentGroupInFirestore(nextUser).catch(() => {});
      setScreen('home');
    };

    const refreshUserFromFirestore = async (fallbackUser: User): Promise<User> => {
      try {
        const fsRec =
          (await getUserFromFirestore(fallbackUser.id)) ??
          (await getUserByNicknameFromFirestore(fallbackUser.nickname));
        if (!fsRec) return fallbackUser;
        const fromFs = firestoreRecordToPublicUser(fsRec);
        return {
          ...fallbackUser,
          ...fromFs,
          isOwner: fallbackUser.isOwner || fromFs.isOwner,
        };
      } catch {
        return fallbackUser;
      }
    };

    const restoreSessionFromBackendOrFirebase = async (
      fbUser: import('firebase/auth').User | null,
    ) => {
      let saved: Awaited<ReturnType<typeof loadPersistedSession>> = null;
      try {
        saved = await loadPersistedSession().catch(() => null);

        if (saved?.token) {
          if (saved.token.startsWith('fb_fs_') && saved.user) {
            const latestUser = await refreshUserFromFirestore(saved.user);
            if (active) {
              applyAuthenticatedSession(saved.token, latestUser);
              return;
            }
          }

          const meRes = await fetchWithTimeout(
            '/api/auth/me',
            {
              credentials: 'include',
              headers: { Authorization: `Bearer ${saved.token}` },
            },
            5000,
          ).catch(() => null);

          if (isJsonResponse(meRes)) {
            if (meRes!.ok) {
              const data = await meRes!.json().catch(() => ({}));
              if (active && data.user && data.token) {
                applyAuthenticatedSession(data.token as string, data.user as User);
                return;
              }
            }

            if (meRes!.status === 401 && !fbUser) {
              await clearPersistedSession().catch(() => {});
              return;
            }
          } else if (saved.user) {
            // Static Netlify deployment: restore directly from Firestore + persisted session
            const latestUser = await refreshUserFromFirestore(saved.user);
            if (active) {
              applyAuthenticatedSession(saved.token, latestUser);
              return;
            }
          }
        }

        // If Firebase user is logged in (onAuthStateChanged), seamlessly restore backend or Firestore session
        if (fbUser) {
          try {
            const [idToken, fsProfile] = await Promise.all([
              fbUser.getIdToken(),
              getUserFromFirestore(fbUser.uid),
            ]);
            const emailNick = fbUser.email?.includes('@') ? fbUser.email.split('@')[0] : '';
            const derivedNick = fsProfile?.nickname || fbUser.displayName || emailNick;
            if (derivedNick) {
              const fbRes = await fetchWithTimeout(
                '/api/auth/firebase-session',
                {
                  method: 'POST',
                  credentials: 'include',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    idToken,
                    firebaseUid: fbUser.uid,
                    email: fbUser.email,
                    nickname: derivedNick,
                    fullName: fsProfile?.fullName,
                    department: fsProfile?.department,
                    level: fsProfile?.level,
                    profilePhoto: fsProfile?.profilePhoto,
                  }),
                },
                8000,
              ).catch(() => null);

              if (isJsonResponse(fbRes) && fbRes!.ok) {
                const fbData = await fbRes!.json().catch(() => ({}));
                if (active && fbData.token && fbData.user) {
                  applyAuthenticatedSession(fbData.token as string, fbData.user as User);
                  return;
                }
              }

              // Static Netlify fallback: restore directly from Firestore profile
              const resolvedRecord =
                fsProfile ?? (await getUserByNicknameFromFirestore(derivedNick));
              if (resolvedRecord && active) {
                const publicUser = firestoreRecordToPublicUser(resolvedRecord);
                const localToken = `fb_fs_${resolvedRecord.uid}_${Math.random().toString(36).slice(2, 12)}`;
                applyAuthenticatedSession(localToken, publicUser);
                return;
              }
            }
          } catch {
            // Fall through to saved offline cache if network is unreachable
          }
        }

        if (!fbUser) {
          const cookieRes = await fetchWithTimeout(
            '/api/auth/me',
            { credentials: 'include' },
            5000,
          ).catch(() => null);
          if (isJsonResponse(cookieRes) && cookieRes!.ok) {
            const data = await cookieRes!.json().catch(() => ({}));
            if (active && data.user && data.token) {
              applyAuthenticatedSession(data.token as string, data.user as User);
              return;
            }
          }
        }

        if (active && saved?.token && saved?.user && fbUser) {
          applyAuthenticatedSession(saved.token, saved.user);
        }
      } catch {
        if (active && saved?.token && saved?.user && fbUser) {
          applyAuthenticatedSession(saved.token, saved.user);
        }
      } finally {
        if (active) {
          initialResolved = true;
          setCheckingSession(false);
        }
      }
    };

    (async () => {
      try {
        const { auth } = await initFirebase();
        if (!active) return;

        unsubscribeFirebase = onAuthStateChanged(auth, (fbUser) => {
          if (!active) return;
          if (!initialResolved) {
            void restoreSessionFromBackendOrFirebase(fbUser);
            return;
          }
          // Avoid racing SignUpPage / SignInPage while avatar upload or legacy exchange is in flight
          if (isInteractiveAuthInProgress()) return;

          if (fbUser && !isAuthenticatedRef.current) {
            void restoreSessionFromBackendOrFirebase(fbUser);
          }
        });
      } catch {
        // If Firebase init fails, gracefully fall back to persisted session check
        await restoreSessionFromBackendOrFirebase(null);
      }
    })();

    return () => {
      active = false;
      if (unsubscribeFirebase) unsubscribeFirebase();
    };
  }, []);

  const handleToggleTheme = useCallback(
    async (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      let userIdForFirestore = '';
      setCurrentUser((prev) => {
        const updated = prev ? { ...prev, theme: nextTheme } : null;
        if (updated) {
          userIdForFirestore = updated.id;
          if (token) {
            void savePersistedSession(token, updated);
          }
        }
        return updated;
      });
      if (userIdForFirestore) {
        void updateUserProfileInFirestore(userIdForFirestore, { theme: nextTheme });
      }
      if (token) {
        try {
          await fetchWithTimeout(
            '/api/profile/theme',
            {
              method: 'PATCH',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ theme: nextTheme }),
            },
            5000,
          );
        } catch {
          // Ignore offline theme sync error; local UI updates immediately
        }
      }
    },
    [token],
  );

  const handleSignUpSuccess = useCallback((nextToken: string, user: User) => {
    isAuthenticatedRef.current = true;
    setToken(nextToken);
    setCurrentUser(user);
    if (user.theme === 'dark' || user.theme === 'light') {
      setTheme(user.theme);
    }
    setSignInNotice('');
    setPublicLegalPage(null);
    void savePersistedSession(nextToken, user);
    setScreen('welcome');
  }, []);

  const handleSignInSuccess = useCallback((nextToken: string, user: User) => {
    isAuthenticatedRef.current = true;
    setToken(nextToken);
    setCurrentUser(user);
    if (user.theme === 'dark' || user.theme === 'light') {
      setTheme(user.theme);
    }
    setSignInNotice('');
    setPublicLegalPage(null);
    void savePersistedSession(nextToken, user);
    setScreen('welcome');
  }, []);

  const handleWelcomeComplete = useCallback(() => {
    setScreen('home');
  }, []);

  const handleUserUpdated = useCallback(
    (updated: User) => {
      setCurrentUser(updated);
      if (token) {
        void savePersistedSession(token, updated);
      }
    },
    [token],
  );

  const handleSignOut = useCallback(async () => {
    const activeToken = token;
    isAuthenticatedRef.current = false;
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setPublicLegalPage(null);
    setScreen('signin');
    if (getLegalPageFromPath(window.location.pathname)) {
      window.history.pushState(null, '', '/');
    }
    await clearPersistedSession().catch(() => {});
    try {
      const { auth } = await initFirebase();
      await signOut(auth);
    } catch {
      // Ignore Firebase signout error if unconfigured
    }
    try {
      await fetchWithTimeout(
        '/api/auth/signout',
        {
          method: 'POST',
          credentials: 'include',
          headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
        },
        4000,
      );
    } catch {
      // Ignore network errors during signout cleanup
    }
  }, [token]);

  const handleAccountDeleted = useCallback(async () => {
    const deletedId = currentUser?.id;
    isAuthenticatedRef.current = false;
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setPublicLegalPage(null);
    setScreen('signup');
    if (getLegalPageFromPath(window.location.pathname)) {
      window.history.pushState(null, '', '/');
    }
    await clearPersistedSession().catch(() => {});
    try {
      const { auth } = await initFirebase();
      const targetUid = auth.currentUser?.uid || deletedId;
      if (targetUid) {
        await deleteUserFromFirestore(targetUid).catch(() => {});
      }
      if (auth.currentUser) {
        await deleteUser(auth.currentUser).catch(async () => {
          await signOut(auth).catch(() => {});
        });
      }
    } catch {
      // Ignore Firebase delete cleanup error
    }
  }, [currentUser?.id]);

  // Public standalone About Us / Contact Us / Privacy Policy access (for crawlers & logged-out visitors)
  if (publicLegalPage && screen !== 'home') {
    return (
      <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] py-6 px-4 sm:px-6 lg:px-8">
        <div className="w-full max-w-2xl mx-auto">
          <LegalInfoPage
            page={publicLegalPage}
            standalone
            onBack={closePublicLegalPage}
            onSelectPage={openPublicLegalPage}
          />
          <SiteFooter activePage={publicLegalPage} onOpenLegalPage={openPublicLegalPage} />
        </div>
      </div>
    );
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col items-center justify-center p-6 gap-4">
        <BrandMark />
        <p className="text-sm font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
          Loading your session...
        </p>
      </div>
    );
  }

  if (screen === 'signup') {
    return (
      <SignUpPage
        onSuccess={handleSignUpSuccess}
        onGoToSignIn={() => {
          setSignInNotice('');
          setScreen('signin');
        }}
        onOpenLegalPage={openPublicLegalPage}
      />
    );
  }

  if (screen === 'signin') {
    return (
      <SignInPage
        notice={signInNotice}
        onSuccess={handleSignInSuccess}
        onGoToSignUp={() => {
          setSignInNotice('');
          setScreen('signup');
        }}
        onOpenLegalPage={openPublicLegalPage}
      />
    );
  }

  if (screen === 'welcome' && currentUser) {
    return (
      <WelcomeScreen
        fullName={currentUser.fullName}
        onComplete={handleWelcomeComplete}
      />
    );
  }

  if (screen === 'home' && currentUser && token) {
    return (
      <HomePage
        user={currentUser}
        token={token}
        theme={theme}
        initialLegalPage={publicLegalPage}
        onToggleTheme={handleToggleTheme}
        onUserUpdated={handleUserUpdated}
        onSignOut={handleSignOut}
        onAccountDeleted={handleAccountDeleted}
      />
    );
  }

  return (
    <SignInPage
      onSuccess={handleSignInSuccess}
      onGoToSignUp={() => setScreen('signup')}
      onOpenLegalPage={openPublicLegalPage}
    />
  );
}
