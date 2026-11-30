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
  isSupabaseConfigured,
  markSupabasePasswordResetPending,
  signInWithSupabaseIdentifier,
  signInWithSupabasePassword,
  signOutSupabase,
  signUpWithSupabasePassword,
  subscribeSupabaseAuthChanges,
  type SupabaseAuthSessionResult,
  type SupabaseAuthUser,
} from '../lib/supabase.ts';
import {
  classifyLoginIdentifier,
  clearPasswordResetPendingState,
  GENERIC_LOGIN_ERROR,
  isPasswordResetStateMatchingUser,
  readPasswordResetPendingState,
  validateUsername,
  writePasswordResetPendingState,
} from '../lib/supabase-otp.ts';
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
  passwordResetPending: boolean;
  pendingResetEmail: string | null;
  clearAuthError: () => void;
  getToken: () => Promise<string | null>;
  loginWithEmail: (identifier: string, password: string) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    displayName?: string,
    username?: string
  ) => Promise<{
    verificationEmailSent: boolean;
    needsEmailConfirmation?: boolean;
  }>;
  loginWithGoogle: () => Promise<void>;
  completeFirebaseUserLogin: (fbUser: User) => Promise<void>;
  completeEmailOtpLogin: (token: string, profile: UserProfile) => Promise<void>;
  beginPasswordResetVerification: (email: string) => void;
  confirmPasswordResetPending: (
    session: SupabaseAuthSessionResult
  ) => Promise<void>;
  abortPasswordResetVerification: () => void;
  completePasswordReset: (updatedUser: SupabaseAuthUser) => Promise<void>;
  cancelPasswordReset: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialPending = readPasswordResetPendingState();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [authProvider, setAuthProvider] = useState<ActiveAuthProvider>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [passwordResetPending, setPasswordResetPending] = useState<boolean>(
    Boolean(initialPending)
  );
  const [pendingResetEmail, setPendingResetEmail] = useState<string | null>(
    initialPending?.email ?? null
  );

  const tokenRef = useRef<string | null>(null);
  const activeProviderRef = useRef<ActiveAuthProvider>(null);
  const passwordResetPendingRef = useRef<boolean>(Boolean(initialPending));
  const pendingVerificationInFlightRef = useRef<boolean>(false);
  const firebaseSyncInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const supabaseSyncInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const googleSignInLockRef = useRef(false);

  const isSessionLockedForReset = useCallback((sbUser: SupabaseAuthUser): boolean => {
    if (pendingVerificationInFlightRef.current || passwordResetPendingRef.current) {
      return true;
    }
    if (sbUser.passwordResetPending === true) {
      return true;
    }
    const stored = readPasswordResetPendingState();
    return isPasswordResetStateMatchingUser(stored, sbUser);
  }, []);

  const holdSessionInResetPending = useCallback((sbUser: SupabaseAuthUser) => {
    const existing = readPasswordResetPendingState();
    const email =
      sbUser.email?.trim().toLowerCase() || existing?.email || '';
    passwordResetPendingRef.current = true;
    tokenRef.current = null;
    activeProviderRef.current = null;
    if (email) {
      writePasswordResetPendingState({
        email,
        userId: sbUser.id,
        startedAt: existing?.startedAt ?? Date.now(),
      });
    }
    setUser(null);
    setAuthProvider(null);
    setPasswordResetPending(true);
    setPendingResetEmail(email || null);
  }, []);

  const syncFirebaseUser = useCallback(async (fbUser: User) => {
    const existingPromise = firebaseSyncInFlightRef.current.get(fbUser.uid);
    if (existingPromise) {
      return existingPromise;
    }

    const syncTask = (async () => {
      // Strictly isolate Firebase sessions from Supabase sessions
      activeProviderRef.current = 'firebase';
      passwordResetPendingRef.current = false;
      pendingVerificationInFlightRef.current = false;
      clearPasswordResetPendingState();
      setPasswordResetPending(false);
      setPendingResetEmail(null);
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
            // CRITICAL: Protect temporary password-reset sessions across refreshes & direct routes
            if (isSessionLockedForReset(sbSession.user)) {
              holdSessionInResetPending(sbSession.user);
              setAuthError(null);
              setLoading(false);
              return;
            }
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
        // If no valid Supabase session exists, clear any stale pending reset marker so user restarts OTP
        passwordResetPendingRef.current = false;
        pendingVerificationInFlightRef.current = false;
        clearPasswordResetPendingState();
        setPasswordResetPending(false);
        setPendingResetEmail(null);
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
        if (event === 'SIGNED_OUT') {
          if (activeProviderRef.current === 'supabase') {
            activeProviderRef.current = null;
            tokenRef.current = null;
            setAuthProvider(null);
            setUser(null);
          }
          if (passwordResetPendingRef.current && !pendingVerificationInFlightRef.current) {
            passwordResetPendingRef.current = false;
            clearPasswordResetPendingState();
            setPasswordResetPending(false);
            setPendingResetEmail(null);
          }
        }
        return;
      }

      // Never unlock the planner while OTP password-reset verification or password update is pending
      if (isSessionLockedForReset(sbSession.user)) {
        if (!pendingVerificationInFlightRef.current) {
          holdSessionInResetPending(sbSession.user);
        }
        setLoading(false);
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

        if (isSessionLockedForReset(verified.user)) {
          holdSessionInResetPending(verified.user);
          setLoading(false);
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
  }, [
    holdSessionInResetPending,
    isSessionLockedForReset,
    syncFirebaseUser,
    syncSupabaseSessionUser,
  ]);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (passwordResetPendingRef.current || pendingVerificationInFlightRef.current) {
      return null;
    }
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

  const beginPasswordResetVerification = useCallback((email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    pendingVerificationInFlightRef.current = true;
    passwordResetPendingRef.current = true;
    tokenRef.current = null;
    writePasswordResetPendingState({
      email: cleanEmail,
      userId: null,
      startedAt: Date.now(),
    });
  }, []);

  const confirmPasswordResetPending = useCallback(
    async (session: SupabaseAuthSessionResult) => {
      const email =
        session.user.email?.trim().toLowerCase() ||
        readPasswordResetPendingState()?.email ||
        '';
      pendingVerificationInFlightRef.current = false;
      passwordResetPendingRef.current = true;
      tokenRef.current = null;
      activeProviderRef.current = null;
      writePasswordResetPendingState({
        email,
        userId: session.user.id,
        startedAt: Date.now(),
      });
      setUser(null);
      setAuthProvider(null);
      setPasswordResetPending(true);
      setPendingResetEmail(email || null);
      setAuthError(null);
      await markSupabasePasswordResetPending();
    },
    []
  );

  const abortPasswordResetVerification = useCallback(() => {
    pendingVerificationInFlightRef.current = false;
    const stored = readPasswordResetPendingState();
    // Only clear unconfirmed pre-verify marker; never sign out an unrelated session
    if (!stored || !stored.userId) {
      passwordResetPendingRef.current = false;
      clearPasswordResetPendingState();
      setPasswordResetPending(false);
      setPendingResetEmail(null);
    }
  }, []);

  const completePasswordReset = useCallback(
    async (updatedUser: SupabaseAuthUser) => {
      pendingVerificationInFlightRef.current = false;
      passwordResetPendingRef.current = false;
      clearPasswordResetPendingState();
      setPasswordResetPending(false);
      setPendingResetEmail(null);
      setAuthError(null);
      await syncSupabaseSessionUser(
        { ...updatedUser, passwordResetPending: false },
        'supabase-password'
      );
    },
    [syncSupabaseSessionUser]
  );

  const cancelPasswordReset = useCallback(async () => {
    const hadPendingReset =
      passwordResetPendingRef.current ||
      pendingVerificationInFlightRef.current ||
      Boolean(readPasswordResetPendingState());
    pendingVerificationInFlightRef.current = false;
    passwordResetPendingRef.current = false;
    clearPasswordResetPendingState();
    setPasswordResetPending(false);
    setPendingResetEmail(null);
    setAuthError(null);

    // Only sign out the temporary Supabase reset session; never disturb an unrelated authenticated session
    if (hadPendingReset && activeProviderRef.current === null) {
      tokenRef.current = null;
      setAuthProvider(null);
      setUser(null);
      await signOutSupabase();
    }
  }, []);

  const loginWithEmail = useCallback(
    async (identifier: string, password: string) => {
      setAuthError(null);

      // Clear any stale reset pending state before attempting fresh password login
      pendingVerificationInFlightRef.current = false;
      passwordResetPendingRef.current = false;
      clearPasswordResetPendingState();
      setPasswordResetPending(false);
      setPendingResetEmail(null);

      const classified = classifyLoginIdentifier(identifier);

      // Username login: resolve exclusively via Supabase Edge Function + signInWithPassword
      if (classified.type === 'username') {
        if (!(await isSupabaseConfigured())) {
          throw new Error(
            'Supabase is not configured. Please configure Supabase or sign in with your email address.'
          );
        }
        const sbRes = await signInWithSupabaseIdentifier({
          identifier: classified.username,
          password,
        });
        await syncSupabaseSessionUser(
          { ...sbRes.user, passwordResetPending: false },
          'supabase-password'
        );
        return;
      }

      // Email login: validate against Supabase Auth first, then fall back to Firebase
      // Email/Password for accounts originally registered in Firebase Auth
      if (await isSupabaseConfigured()) {
        try {
          const sbRes = await signInWithSupabasePassword({
            email: classified.email,
            password,
          });
          await syncSupabaseSessionUser(
            { ...sbRes.user, passwordResetPending: false },
            'supabase-password'
          );
          return;
        } catch (sbErr: unknown) {
          const msg =
            sbErr instanceof Error ? sbErr.message.toLowerCase() : '';
          const isCredentialMismatch =
            msg.includes('invalid email, username, or password') ||
            msg.includes('invalid email or password') ||
            msg.includes('invalid login credentials');
          if (!isCredentialMismatch) {
            throw sbErr;
          }
        }
      }

      try {
        const fbUser = await signInWithFirebaseEmail({
          email: classified.email,
          password,
        });
        await syncFirebaseUser(fbUser);
      } catch (fbErr: unknown) {
        const msg =
          fbErr instanceof Error ? fbErr.message.toLowerCase() : '';
        if (
          msg.includes('not enabled in firebase console') ||
          msg.includes('invalid email or password') ||
          msg.includes('invalid credential')
        ) {
          throw new Error(GENERIC_LOGIN_ERROR);
        }
        throw fbErr;
      }
    },
    [syncFirebaseUser, syncSupabaseSessionUser]
  );

  const registerWithEmail = useCallback(
    async (
      email: string,
      password: string,
      displayName?: string,
      username?: string
    ) => {
      setAuthError(null);
      const normalizedUsername =
        username !== undefined ? validateUsername(username) : undefined;

      if (await isSupabaseConfigured()) {
        const res = await signUpWithSupabasePassword({
          email,
          password,
          displayName,
          username: normalizedUsername,
        });

        if (res.needsEmailConfirmation) {
          return {
            verificationEmailSent: true,
            needsEmailConfirmation: true,
          };
        }

        try {
          await syncSupabaseSessionUser(
            {
              ...res.user,
              username: normalizedUsername || res.user.username || null,
              passwordResetPending: false,
            },
            'supabase-password'
          );
        } catch (syncErr: unknown) {
          // If profile sync fails (e.g. duplicate username constraint), do not leave an un-synced session open
          await signOutSupabase();
          throw syncErr;
        }

        return {
          verificationEmailSent: false,
          needsEmailConfirmation: false,
        };
      }

      const result = await signUpWithFirebaseEmail({
        email,
        password,
        displayName,
      });
      await syncFirebaseUser(result.user);
      return {
        verificationEmailSent: result.verificationEmailSent,
        needsEmailConfirmation: false,
      };
    },
    [syncFirebaseUser, syncSupabaseSessionUser]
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
      if (passwordResetPendingRef.current) {
        throw new Error('Please set your new password to complete sign-in.');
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
    pendingVerificationInFlightRef.current = false;
    passwordResetPendingRef.current = false;
    clearPasswordResetPendingState();
    setPasswordResetPending(false);
    setPendingResetEmail(null);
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
        passwordResetPending,
        pendingResetEmail,
        clearAuthError,
        getToken,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        completeFirebaseUserLogin,
        completeEmailOtpLogin,
        beginPasswordResetVerification,
        confirmPasswordResetPending,
        abortPasswordResetVerification,
        completePasswordReset,
        cancelPasswordReset,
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
