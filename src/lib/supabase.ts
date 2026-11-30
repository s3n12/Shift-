import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import supabasePublicConfig from '../../supabase-config.json';
import {
  formatSupabaseOtpError,
  MIN_RESET_PASSWORD_LENGTH,
  parseEmailOtpTarget,
  resolveAuthRedirectUrl,
  resolveSupabaseConfig,
  type ParsedEmailTarget,
  type SupabaseConfig,
} from './supabase-otp.ts';

export interface SupabaseAuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  displayName: string | null;
  passwordResetPending?: boolean;
}

export interface SupabaseAuthSessionResult {
  accessToken: string;
  user: SupabaseAuthUser;
}

function getEnvConfig(): SupabaseConfig | null {
  return (
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_URL: import.meta.env.NEXT_PUBLIC_SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
        import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    }) ||
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: supabasePublicConfig?.url,
      VITE_SUPABASE_PUBLISHABLE_KEY: supabasePublicConfig?.publishableKey,
    })
  );
}

function buildSupabaseClient(config: SupabaseConfig): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

function extractUser(
  sbUser: {
    id: string;
    email?: string | null;
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  },
  fallbackEmail?: string | null
): SupabaseAuthUser {
  const metadataName =
    typeof sbUser.user_metadata?.full_name === 'string'
      ? sbUser.user_metadata.full_name
      : typeof sbUser.user_metadata?.name === 'string'
        ? sbUser.user_metadata.name
        : null;

  return {
    id: sbUser.id,
    email: sbUser.email || fallbackEmail || null,
    phone: sbUser.phone || null,
    displayName: metadataName,
    passwordResetPending:
      sbUser.user_metadata?.shift_password_reset_pending === true,
  };
}

const initialEnvConfig = getEnvConfig();
export const supabase: SupabaseClient | null = initialEnvConfig
  ? buildSupabaseClient(initialEnvConfig)
  : null;

let cachedClient: SupabaseClient | null = supabase;
let cachedConfig: SupabaseConfig | null = initialEnvConfig;
let cachedConfigKey = initialEnvConfig
  ? `${initialEnvConfig.url}::${initialEnvConfig.anonKey}`
  : '';
let runtimeConfigChecked = Boolean(initialEnvConfig);

async function fetchRuntimeConfig(): Promise<SupabaseConfig | null> {
  try {
    const res = await fetch('/api/auth/supabase-config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) return null;
    const data = (await res.json()) as {
      url?: string;
      anonKey?: string;
      publishableKey?: string;
    };
    return resolveSupabaseConfig({
      VITE_SUPABASE_URL: data.url,
      VITE_SUPABASE_PUBLISHABLE_KEY: data.publishableKey,
      VITE_SUPABASE_ANON_KEY: data.anonKey,
    });
  } catch {
    return null;
  }
}

async function resolveActiveSupabaseConfig(): Promise<SupabaseConfig | null> {
  if (cachedConfig) return cachedConfig;

  const envConfig = getEnvConfig();
  const config =
    envConfig || (!runtimeConfigChecked ? await fetchRuntimeConfig() : null);
  runtimeConfigChecked = true;

  if (!config) return null;
  cachedConfig = config;
  return config;
}

export async function getOptionalSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) return cachedClient;

  const config = await resolveActiveSupabaseConfig();
  if (!config) return null;

  const key = `${config.url}::${config.anonKey}`;
  if (!cachedClient || cachedConfigKey !== key) {
    cachedClient = buildSupabaseClient(config);
    cachedConfigKey = key;
  }

  return cachedClient;
}

export async function isSupabaseConfigured(): Promise<boolean> {
  const client = await getOptionalSupabaseClient();
  return client !== null;
}

export async function getSupabaseClient(): Promise<SupabaseClient> {
  const client = await getOptionalSupabaseClient();
  if (!client) {
    throw new Error(
      'Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY) to your environment variables and redeploy.'
    );
  }
  return client;
}

function buildEphemeralSupabaseClient(config: SupabaseConfig): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'shift-ephemeral-credential-check',
    },
  });
}

export function getAuthRedirectUrl(): string {
  const windowOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  return resolveAuthRedirectUrl({
    windowOrigin,
    VITE_SITE_URL: import.meta.env.VITE_SITE_URL,
    NEXT_PUBLIC_SITE_URL: import.meta.env.NEXT_PUBLIC_SITE_URL,
  });
}

/**
 * Validates email + password strictly server-side via Supabase Auth using a
 * non-persisting ephemeral client so the user is NOT logged into the app
 * until the subsequent 6-digit OTP verification step succeeds.
 */
export async function verifySupabasePasswordCredentials(params: {
  email: string;
  password: string;
}): Promise<SupabaseAuthUser> {
  const { email } = parseEmailOtpTarget(params.email);
  if (!params.password || params.password.length < 6) {
    throw new Error('Please enter your password (at least 6 characters).');
  }

  const config = await resolveActiveSupabaseConfig();
  if (!config) {
    throw new Error(
      'Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY) to your environment variables and redeploy.'
    );
  }

  const ephemeralClient = buildEphemeralSupabaseClient(config);
  const { data, error } = await ephemeralClient.auth.signInWithPassword({
    email,
    password: params.password,
  });

  if (error || !data.session || !data.user) {
    throw new Error(
      formatSupabaseOtpError(
        error || new Error('Invalid login credentials'),
        'login'
      )
    );
  }

  const verifiedUser = extractUser(data.user, email);

  try {
    await ephemeralClient.auth.signOut({ scope: 'local' });
  } catch {
    // Ephemeral client has persistSession: false
  }

  return verifiedUser;
}

export async function sendSupabaseEmailOtp(
  rawEmail: string,
  options?: { shouldCreateUser?: boolean; captchaToken?: string }
): Promise<ParsedEmailTarget> {
  const target = parseEmailOtpTarget(rawEmail);
  const client = await getSupabaseClient();

  const { error } = await client.auth.signInWithOtp({
    email: target.email,
    options: {
      shouldCreateUser: options?.shouldCreateUser ?? false,
      ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
    },
  });

  if (error) {
    throw new Error(formatSupabaseOtpError(error, 'send'));
  }

  return target;
}

export async function verifySupabaseEmailOtp(params: {
  email: string;
  token: string;
  type?: 'email' | 'signup';
}): Promise<SupabaseAuthSessionResult> {
  const { email } = parseEmailOtpTarget(params.email);
  const cleanToken = (params.token || '').trim();
  if (!/^\d{6}$/.test(cleanToken)) {
    throw new Error('Please enter the 6-digit verification code.');
  }

  const client = await getSupabaseClient();
  const { data, error } = await client.auth.verifyOtp({
    email,
    token: cleanToken,
    type: params.type || 'email',
  });

  if (error || !data.session || !data.user) {
    throw new Error(
      formatSupabaseOtpError(
        error || new Error('Invalid or expired verification code.'),
        'verify'
      )
    );
  }

  return {
    accessToken: data.session.access_token,
    user: extractUser(data.user, email),
  };
}

/**
 * Records the pending password-reset marker on the Supabase Auth user record
 * so page reloads, new tabs, or cleared localStorage cannot bypass the
 * "Set your new password" gate.
 */
export async function markSupabasePasswordResetPending(): Promise<void> {
  const client = await getOptionalSupabaseClient();
  if (!client) return;
  try {
    await client.auth.updateUser({
      data: { shift_password_reset_pending: true },
    });
  } catch {
    // Local storage + AuthContext pending lock remain enforced
  }
}

export async function updateSupabaseUserPassword(
  newPassword: string
): Promise<SupabaseAuthUser> {
  if (!newPassword || newPassword.length < MIN_RESET_PASSWORD_LENGTH) {
    throw new Error(
      `New password must be at least ${MIN_RESET_PASSWORD_LENGTH} characters.`
    );
  }

  const client = await getSupabaseClient();
  const { data: sessionData, error: sessionError } =
    await client.auth.getSession();
  if (sessionError || !sessionData.session) {
    throw new Error(
      'Your verification session expired. Please request a new verification code.'
    );
  }

  const { data, error } = await client.auth.updateUser({
    password: newPassword,
    data: { shift_password_reset_pending: false },
  });

  if (error || !data.user) {
    throw new Error(
      formatSupabaseOtpError(
        error || new Error('Could not update password.'),
        'update-password'
      )
    );
  }

  return {
    ...extractUser(data.user),
    passwordResetPending: false,
  };
}

export async function signInWithSupabasePassword(params: {
  email: string;
  password: string;
}): Promise<SupabaseAuthSessionResult> {
  const { email } = parseEmailOtpTarget(params.email);
  if (!params.password || params.password.length < 6) {
    throw new Error('Please enter your password (at least 6 characters).');
  }

  const client = await getSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: params.password,
  });

  if (error) {
    throw new Error(formatSupabaseOtpError(error, 'login'));
  }

  if (!data.session || !data.user) {
    throw new Error('Unable to start your session. Please try again.');
  }

  const extracted = extractUser(data.user, email);
  if (extracted.passwordResetPending) {
    await client.auth
      .updateUser({ data: { shift_password_reset_pending: false } })
      .catch(() => {});
  }

  return {
    accessToken: data.session.access_token,
    user: { ...extracted, passwordResetPending: false },
  };
}

export async function signUpWithSupabasePassword(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<
  | ({ needsEmailConfirmation: false } & SupabaseAuthSessionResult)
  | { needsEmailConfirmation: true; target: ParsedEmailTarget }
> {
  const target = parseEmailOtpTarget(params.email);
  if (!params.password || params.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const client = await getSupabaseClient();
  const cleanName = params.displayName?.trim() || undefined;
  const emailRedirectTo = getAuthRedirectUrl();

  const { data, error } = await client.auth.signUp({
    email: target.email,
    password: params.password,
    options: {
      emailRedirectTo,
      ...(cleanName ? { data: { full_name: cleanName } } : {}),
    },
  });

  if (error) {
    throw new Error(formatSupabaseOtpError(error, 'signup'));
  }

  if (data.session && data.user) {
    return {
      needsEmailConfirmation: false,
      accessToken: data.session.access_token,
      user: extractUser(data.user, target.email),
    };
  }

  return {
    needsEmailConfirmation: true,
    target,
  };
}

/**
 * Validates any cached Supabase session server-side via auth.getUser() so
 * expired, revoked, or tampered localStorage tokens are rejected immediately.
 */
export async function getActiveSupabaseSession(): Promise<SupabaseAuthSessionResult | null> {
  const client = await getOptionalSupabaseClient();
  if (!client) return null;
  try {
    const { data: sessionData, error: sessionError } =
      await client.auth.getSession();
    if (sessionError || !sessionData.session?.access_token) return null;

    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) {
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      return null;
    }

    return {
      accessToken: sessionData.session.access_token,
      user: extractUser(userData.user),
    };
  } catch {
    return null;
  }
}

export async function subscribeSupabaseAuthChanges(
  onSession: (
    event: string,
    session: SupabaseAuthSessionResult | null
  ) => void
): Promise<() => void> {
  const client = await getOptionalSupabaseClient();
  if (!client) return () => {};
  const { data } = client.auth.onAuthStateChange((event, session) => {
    if (session && session.user) {
      onSession(event, {
        accessToken: session.access_token,
        user: extractUser(session.user),
      });
    } else {
      onSession(event, null);
    }
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

export async function signOutSupabase(): Promise<void> {
  const client = await getOptionalSupabaseClient();
  if (!client) return;
  try {
    await client.auth.signOut();
  } catch {
    try {
      await client.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore local cleanup errors
    }
  }
}
