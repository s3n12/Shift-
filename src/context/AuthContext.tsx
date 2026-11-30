import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  firebaseAuthPersistenceReady,
  googleAuthProvider,
} from '../lib/firebase.ts';
import { formatFirebaseGoogleError } from '../lib/firebase-auth-errors.ts';
import {
  signInWithFirebaseEmail,
  signUpWithFirebaseEmail,
} from '../lib/firebase-email-auth.ts';
import { FIRESTORE_SESSION_TOKEN, firestoreStore } from '../lib/firestore-store.ts';
import { api } from '../lib/api.ts';
import {
  getActiveSupabaseSession,
  signOutSupabase,
  subscribeSupabaseAuthChanges,
  type SupabaseAuthUser,
} from '../lib/supabase.ts';
import { SUPABASE_SESSION_TOKEN, supabaseStore } from '../lib/supabase-store.ts';
import type { UserProfile } from '../types.ts';

export type ActiveAuthProvider = 'firebase' | 'supabase' | null;

const LEGACY_STANDALONE_STORAGE_KEY = 'shift_standalone_db_v1';

function clearLegacyStandaloneStorage() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_STANDALONE_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

interface AuthContextValue {
  user: UserProfile | null;
  authProvider: ActiveAuthProvider;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  getToken: () => Promise<string | null>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<{ verificationEmailSent: boolean }>;
  loginWithGoogle: () => Promise<void>;
  completeFirebaseUserLogin: (fbUser: User) => Promise<void>;
  completeEmailOtpLogin: (token: string, profile: UserProfile) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authProvider, setAuthProvider] = useState<ActiveAuthProvider>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const activeProviderRef = useRef<ActiveAuthProvider>(null);
  const firebaseSyncInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const supabaseSyncInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const googleSignInLockRef = useRef(false);

  const syncFirebaseUser = useCallback(async (fbUser: User) => {
    const existingPromise = firebaseSyncInFlightRef.current.get(fbUser.uid);
    if (existingPromise) {
      return existingPromise;
    }

    const syncTask = (async () => {
      // Strictly isolate Firebase sessions from Supabase sessions
      activeProviderRef.current = 'firebase';
      await signOutSupabase();
      const res = await firestoreStore.syncFirebaseUser(fbUser);
      tokenRef.current = res.token || FIRESTORE_SESSION_TOKEN;
      activeProviderRef.current = 'firebase';
      setAuthProvider('firebase');
      setUser(res.user);
    })().finally(() => {
      firebaseSyncInFlightRef.current.delete(fbUser.uid);
    });

    firebaseSyncInFlightRef.current.set(fbUser.uid, syncTask);
    return syncTask;
  }, []);

  const syncSupabaseSessionUser = useCallback(
    async (sbUser: SupabaseAuthUser, providerLabel = 'supabase-otp') => {
      const existingPromise = supabaseSyncInFlightRef.current.get(sbUser.id);
      if (existingPromise) {
        return existingPromise;
      }

      const syncTask = (async () => {
        // Strictly isolate Supabase sessions from Firebase sessions
        activeProviderRef.current = 'supabase';
        if (auth.currentUser) {
          await signOut(auth).catch(() => {});
        }
        const synced = await supabaseStore.syncSupabaseUser(sbUser, providerLabel);
        tokenRef.current = synced.token || SUPABASE_SESSION_TOKEN;
        activeProviderRef.current = 'supabase';
        setAuthProvider('supabase');
        setUser(synced.user);
      })().finally(() => {
        supabaseSyncInFlightRef.current.delete(sbUser.id);
      });

      supabaseSyncInFlightRef.current.set(sbUser.id, syncTask);
      return syncTask;
    },
    []
  );

  useEffect(() => {
    let active = true;
    clearLegacyStandaloneStorage();

    // Resolve any pending Firebase OAuth redirect result cleanly without blocking initial load
    void firebaseAuthPersistenceReady
      .then(() => getRedirectResult(auth))
      .then(async (redirectResult) => {
        if (!active || !redirectResult?.user) return;
        await syncFirebaseUser(redirectResult.user);
        if (active) setAuthError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const host =
          typeof window !== 'undefined' ? window.location.hostname : undefined;
        setAuthError(formatFirebaseGoogleError(err, host));
      });

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;

      // Do not disturb an active verified Supabase session when Firebase reports no user
      if (!fbUser && activeProviderRef.current === 'supabase' && tokenRef.current) {
        setLoading(false);
        return;
      }

      if (!fbUser) {
        // Check for a server-verified Supabase Auth session (validated via auth.getUser())
        try {
          const sbSession = await getActiveSupabaseSession();
          if (active && sbSession) {
            await syncSupabaseSessionUser(sbSession.user);
            if (!active) return;
            setAuthError(null);
            setLoading(false);
            return;
          }
        } catch {
          // No valid Supabase session
        }

        if (!active) return;
        activeProviderRef.current = null;
        tokenRef.current = null;
        setAuthProvider(null);
        setUser(null);
        setLoading(false);
        return;
      }

      try {
        await syncFirebaseUser(fbUser);
        if (active) setAuthError(null);
      } catch (err) {
        console.error('Failed to sync Firebase user:', err);
        if (active) {
          activeProviderRef.current = null;
          tokenRef.current = null;
          setAuthProvider(null);
          setAuthError('Unable to sign in right now. Please try again.');
          setUser(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    });

    let unsubscribeSupabase: (() => void) | null = null;
    void subscribeSupabaseAuthChanges(async (event, sbSession) => {
      if (!active) return;

      if (!sbSession) {
        if (event === 'SIGNED_OUT' && activeProviderRef.current === 'supabase') {
          activeProviderRef.current = null;
          tokenRef.current = null;
          setAuthProvider(null);
          setUser(null);
        }
        return;
      }

      // Never overwrite an active Firebase session from a stale INITIAL_SESSION event
      if (event === 'INITIAL_SESSION' && activeProviderRef.current === 'firebase') {
        return;
      }

      try {
        // Always validate the Supabase session server-side via auth.getUser()
        const verified = await getActiveSupabaseSession();
        if (!active || !verified) {
          if (active && activeProviderRef.current === 'supabase') {
            activeProviderRef.current = null;
            tokenRef.current = null;
            setAuthProvider(null);
            setUser(null);
          }
          return;
        }

        await syncSupabaseSessionUser(verified.user);
        if (!active) return;
        setAuthError(null);
        setLoading(false);

        // Clean up PKCE / OTP callback params from URL bar after sign-in
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          const hasAuthParams =
            url.searchParams.has('code') ||
            url.searchParams.has('token_hash') ||
            url.hash.includes('access_token=');
          if (hasAuthParams) {
            url.searchParams.delete('code');
            url.searchParams.delete('token_hash');
            url.searchParams.delete('type');
            window.history.replaceState({}, document.title, url.pathname + url.search);
          }
        }
      } catch {
        // Ignore transient sync errors; user can still retry
      }
    }).then((unsub) => {
      if (active) {
        unsubscribeSupabase = unsub;
      } else {
        unsub();
      }
    });

    return () => {
      active = false;
      unsubscribe();
      if (unsubscribeSupabase) unsubscribeSupabase();
    };
  }, [syncFirebaseUser, syncSupabaseSessionUser]);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (activeProviderRef.current === 'supabase') {
      return tokenRef.current === SUPABASE_SESSION_TOKEN
        ? SUPABASE_SESSION_TOKEN
        : null;
    }
    if (activeProviderRef.current === 'firebase') {
      if (auth.currentUser) {
        tokenRef.current = FIRESTORE_SESSION_TOKEN;
        return FIRESTORE_SESSION_TOKEN;
      }
      return null;
    }
    return null;
  }, []);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      const fbUser = await signInWithFirebaseEmail({ email, password });
      await syncFirebaseUser(fbUser);
    },
    [syncFirebaseUser]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setAuthError(null);
      const result = await signUpWithFirebaseEmail({
        email,
        password,
        displayName,
      });
      await syncFirebaseUser(result.user);
      return { verificationEmailSent: result.verificationEmailSent };
    },
    [syncFirebaseUser]
  );

  const loginWithGoogle = useCallback(async () => {
    if (googleSignInLockRef.current) return;
    googleSignInLockRef.current = true;
    setAuthError(null);
    try {
      await firebaseAuthPersistenceReady;
      const result = await signInWithPopup(auth, googleAuthProvider);
      await syncFirebaseUser(result.user);
    } catch (err: unknown) {
      const host =
        typeof window !== 'undefined' ? window.location.hostname : undefined;
      setAuthError(formatFirebaseGoogleError(err, host));
      throw err;
    } finally {
      googleSignInLockRef.current = false;
    }
  }, [syncFirebaseUser]);

  const completeFirebaseUserLogin = useCallback(
    async (fbUser: User) => {
      setAuthError(null);
      await syncFirebaseUser(fbUser);
    },
    [syncFirebaseUser]
  );

  const completeEmailOtpLogin = useCallback(
    async (token: string, profile: UserProfile) => {
      if (token !== SUPABASE_SESSION_TOKEN) {
        throw new Error('Invalid Supabase session token.');
      }
      activeProviderRef.current = 'supabase';
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      tokenRef.current = SUPABASE_SESSION_TOKEN;
      setAuthProvider('supabase');
      setAuthError(null);
      setUser(profile);
    },
    []
  );

  const logout = useCallback(async () => {
    activeProviderRef.current = null;
    tokenRef.current = null;
    setAuthProvider(null);
    setUser(null);
    setAuthError(null);
    clearLegacyStandaloneStorage();

    await Promise.allSettled([
      api.logout(),
      signOut(auth),
      signOutSupabase(),
    ]);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authProvider,
        loading,
        authError,
        clearAuthError,
        getToken,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        completeFirebaseUserLogin,
        completeEmailOtpLogin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
