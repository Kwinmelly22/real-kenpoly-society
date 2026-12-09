import { useCallback, useEffect, useState } from 'react';
import { HomePage } from './components/HomePage';
import { SignInPage } from './components/SignInPage';
import { SignUpPage } from './components/SignUpPage';
import { WelcomeScreen } from './components/WelcomeScreen';
import type { ThemeMode, User } from './types';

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

  const handleToggleTheme = useCallback(
    async (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      setCurrentUser((prev) => (prev ? { ...prev, theme: nextTheme } : null));
      if (token) {
        try {
          await fetch('/api/profile/theme', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ theme: nextTheme }),
          });
        } catch {
          // Ignore offline theme sync error; local UI updates immediately
        }
      }
    },
    [token],
  );

  const handleSignUpSuccess = useCallback((message: string) => {
    setSignInNotice(message);
    setScreen('signin');
  }, []);

  const handleSignInSuccess = useCallback((nextToken: string, user: User) => {
    setToken(nextToken);
    setCurrentUser(user);
    if (user.theme === 'dark' || user.theme === 'light') {
      setTheme(user.theme);
    }
    setSignInNotice('');
    setScreen('welcome');
  }, []);

  const handleWelcomeComplete = useCallback(() => {
    setScreen('home');
  }, []);

  const handleSignOut = useCallback(async () => {
    const activeToken = token;
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setScreen('signin');
    if (activeToken) {
      try {
        await fetch('/api/auth/signout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeToken}` },
        });
      } catch {
        // Ignore network errors during signout cleanup
      }
    }
  }, [token]);

  const handleAccountDeleted = useCallback(() => {
    setToken(null);
    setCurrentUser(null);
    setSignInNotice('');
    setScreen('signup');
  }, []);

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
        onUserUpdated={setCurrentUser}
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
