import { useCallback, useEffect, useState } from 'react';
import { BrandMark } from './components/BrandMark';
import { HomePage } from './components/HomePage';
import { SignInPage } from './components/SignInPage';
import { SignUpPage } from './components/SignUpPage';
import { WelcomeScreen } from './components/WelcomeScreen';
import { supabase, verifyCrushAndAnonymousSupabase } from './lib/supabase';
import type { ThemeMode, User } from './types';
import {
  clearPersistedSession,
  fetchWithTimeout,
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
  const [checkingSession, setCheckingSession] = useState(true);
  const [signInNotice, setSignInNotice] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Verify Supabase crush_posts & anonymous_posts connectivity on app load (logs real SELECT errors)
  useEffect(() => {
    void verifyCrushAndAnonymousSupabase();
  }, []);

  // Keep user logged in forever across refresh, closing browser, or server restarts until explicit logout
  useEffect(() => {
    let active = true;

    const { data: authSubscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token && active) {
        void supabase.auth.getSession().catch(() => null);
      }
    });

    (async () => {
      let saved: Awaited<ReturnType<typeof loadPersistedSession>> = null;
      try {
        const [, persisted] = await Promise.all([
          supabase.auth.getSession().catch(() => null),
          loadPersistedSession().catch(() => null),
        ]);
        saved = persisted;

        const res = await fetchWithTimeout(
          '/api/auth/me',
          {
            credentials: 'include',
            headers: saved?.token ? { Authorization: `Bearer ${saved.token}` } : undefined,
          },
          5000,
        );

        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (active && data.user && data.token) {
            const nextToken = data.token as string;
            const nextUser = data.user as User;
            setToken(nextToken);
            setCurrentUser(nextUser);
            if (nextUser.theme === 'dark' || nextUser.theme === 'light') {
              setTheme(nextUser.theme);
            }
            void savePersistedSession(nextToken, nextUser);
            setScreen('home');
            return;
          }
        }

        if (res.status === 401 && saved) {
          // Session was explicitly logged out or account deleted
          await clearPersistedSession().catch(() => {});
          return;
        }

        if (active && saved?.token && saved?.user) {
          setToken(saved.token);
          setCurrentUser(saved.user);
          if (saved.user.theme === 'dark' || saved.user.theme === 'light') {
            setTheme(saved.user.theme);
          }
          setScreen('home');
        }
      } catch {
        // Offline or 5s timeout: restore IndexedDB persistent session cleanly so user stays logged in
        if (active && saved?.token && saved?.user) {
          setToken(saved.token);
          setCurrentUser(saved.user);
          if (saved.user.theme === 'dark' || saved.user.theme === 'light') {
            setTheme(saved.user.theme);
          }
          setScreen('home');
        }
      } finally {
        if (active) setCheckingSession(false);
      }
    })();

    const handleOnline = () => {
      void supabase.auth.getSession().catch(() => null);
    };
    window.addEventListener('online', handleOnline);

    return () => {
      active = false;
      authSubscription?.subscription?.unsubscribe();
      window.removeEventListener('online', handleOnline);
    };
  }, []);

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
    setToken(nextToken);
    setCurrentUser(user);
    if (user.theme === 'dark' || user.theme === 'light') {
      setTheme(user.theme);
    }
    setSignInNotice('');
    void savePersistedSession(nextToken, user);
    setScreen('welcome');
  }, []);

  const handleSignInSuccess = useCallback((nextToken: string, user: User) => {
    setToken(nextToken);
    setCurrentUser(user);
    if (user.theme === 'dark' || user.theme === 'light') {
      setTheme(user.theme);
    }
    setSignInNotice('');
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
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setScreen('signin');
    await clearPersistedSession().catch(() => {});
    await supabase.auth.signOut().catch(() => {});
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

  const handleAccountDeleted = useCallback(() => {
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setScreen('signup');
    void clearPersistedSession().catch(() => {});
    void supabase.auth.signOut().catch(() => {});
  }, []);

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
    />
  );
}
