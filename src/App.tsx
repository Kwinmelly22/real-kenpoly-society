import { useCallback, useEffect, useRef, useState } from 'react';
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
import { supabase } from './lib/supabase';
import type { ThemeMode, User } from './types';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  clearPersistedSession,
  fetchWithTimeout,
  isExplicitlyLoggedOut,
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
  const [screen, setScreen] = useState<Screen>('signin');
  const [publicLegalPage, setPublicLegalPage] = useState<LegalPageType | null>(() =>
    getLegalPageFromPath(window.location.pathname),
  );
  const [checkingSession, setCheckingSession] = useState(true);
  const [signInNotice, setSignInNotice] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const isAuthenticatedRef = useRef(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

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

  // Keep user logged in across refreshes, app restarts, and tab closes via persistent storage + Supabase session auto-refresh
  useEffect(() => {
    let active = true;

    const applyAuthenticatedSession = (nextToken: string, nextUser: User) => {
      if (!active || isExplicitlyLoggedOut()) return;
      isAuthenticatedRef.current = true;
      setToken(nextToken);
      setCurrentUser(nextUser);
      if (nextUser.theme === 'dark' || nextUser.theme === 'light') {
        setTheme(nextUser.theme);
      }
      void savePersistedSession(nextToken, nextUser);
      setScreen('home');
    };

    const forceLoggedOutToSignIn = async () => {
      await clearPersistedSession().catch(() => {});
      if (!active) return;
      isAuthenticatedRef.current = false;
      setToken(null);
      setCurrentUser(null);
      setScreen('signin');
    };

    const restoreSessionFromSupabase = async () => {
      let openedImmediately = false;
      try {
        const saved = await loadPersistedSession().catch(() => null);

        if (!saved?.token) {
          if (active) {
            setScreen('signin');
            setCheckingSession(false);
          }
          return;
        }

        // Open straight to Home Feed immediately if cached session user exists (never flash Login/Signup)
        if (saved.user) {
          applyAuthenticatedSession(saved.token, saved.user);
          openedImmediately = true;
          if (active) {
            setCheckingSession(false);
          }
        }

        // Verify and refresh silently in background (never log out on slow network or 5xx error)
        const meRes = await fetchWithTimeout(
          '/api/auth/me',
          {
            headers: { Authorization: `Bearer ${saved.token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => null);

        if (!active || isExplicitlyLoggedOut()) return;

        if (isJsonResponse(meRes)) {
          const data = await meRes!.json().catch(() => ({}));
          if (meRes!.ok && data.user && data.token) {
            applyAuthenticatedSession(data.token as string, data.user as User);
            return;
          }

          if (meRes!.status === 401 && data.accountDeleted === true) {
            await forceLoggedOutToSignIn();
            return;
          }
        }

        // If no cached user existed and network verification failed/timed out, fall back safely
        if (!openedImmediately && active) {
          setScreen('signin');
        }
      } catch {
        if (!openedImmediately && active) {
          setScreen('signin');
        }
      } finally {
        if (active) {
          setCheckingSession(false);
        }
      }
    };

    void restoreSessionFromSupabase();

    return () => {
      active = false;
    };
  }, []);

  // Silent background session auto-refresh so login persists indefinitely
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const refreshSilently = async () => {
      if (cancelled || !isAuthenticatedRef.current || isExplicitlyLoggedOut()) return;
      try {
        const res = await fetchWithTimeout(
          '/api/auth/refresh',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!cancelled && isJsonResponse(res) && res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.user && data.token && isAuthenticatedRef.current && !isExplicitlyLoggedOut()) {
            setCurrentUser(data.user as User);
            void savePersistedSession(data.token as string, data.user as User);
          }
        }
        await supabase.auth.refreshSession().catch(() => {});
      } catch {
        // Never log out on refresh network error
      }
    };

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshSilently();
    }, 30 * 60 * 1000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshSilently();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [token]);

  const handleToggleTheme = useCallback(
    async (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      setCurrentUser((prev) => {
        const updated = prev ? { ...prev, theme: nextTheme } : null;
        if (updated && token) {
          void savePersistedSession(token, updated);
        }
        return updated;
      });
      if (token) {
        try {
          await fetchWithTimeout(
            '/api/profile/theme',
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ theme: nextTheme }),
            },
            DEFAULT_FETCH_TIMEOUT_MS,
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
    void supabase.auth.signOut().catch(() => {});
    try {
      await fetchWithTimeout(
        '/api/auth/signout',
        {
          method: 'POST',
          headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
    } catch {
      // Ignore network errors during signout cleanup
    }
  }, [token]);

  const handleAccountDeleted = useCallback(async () => {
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
    void supabase.auth.signOut().catch(() => {});
  }, []);

  const offlineBanner = !isOnline ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-2 left-1/2 -translate-x-1/2 z-[120] px-3.5 py-1.5 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold shadow-lg pointer-events-none"
    >
      No internet — waiting to reconnect
    </div>
  ) : null;

  // Public standalone About Us / Contact Us / Privacy Policy access (for crawlers & logged-out visitors)
  if (publicLegalPage && screen !== 'home') {
    return (
      <>
        {offlineBanner}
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
      </>
    );
  }

  if (checkingSession) {
    return (
      <>
        {offlineBanner}
        <div className="min-h-screen bg-[#FAF8FF] dark:bg-[#0D0B14] flex flex-col items-center justify-center p-6 gap-4">
          <BrandMark />
          <div className="w-36 h-3 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
        </div>
      </>
    );
  }

  if (screen === 'signup') {
    return (
      <>
        {offlineBanner}
        <SignUpPage
          onSuccess={handleSignUpSuccess}
          onGoToSignIn={() => {
            setSignInNotice('');
            setScreen('signin');
          }}
          onOpenLegalPage={openPublicLegalPage}
        />
      </>
    );
  }

  if (screen === 'signin') {
    return (
      <>
        {offlineBanner}
        <SignInPage
          notice={signInNotice}
          onSuccess={handleSignInSuccess}
          onGoToSignUp={() => {
            setSignInNotice('');
            setScreen('signup');
          }}
          onOpenLegalPage={openPublicLegalPage}
        />
      </>
    );
  }

  if (screen === 'welcome' && currentUser) {
    return (
      <>
        {offlineBanner}
        <WelcomeScreen
          fullName={currentUser.fullName}
          onComplete={handleWelcomeComplete}
        />
      </>
    );
  }

  if (screen === 'home' && currentUser && token) {
    return (
      <>
        {offlineBanner}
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
      </>
    );
  }

  return (
    <>
      {offlineBanner}
      <SignInPage
        onSuccess={handleSignInSuccess}
        onGoToSignUp={() => setScreen('signup')}
        onOpenLegalPage={openPublicLegalPage}
      />
    </>
  );
}
