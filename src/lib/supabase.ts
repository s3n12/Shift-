import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import supabasePublicConfig from '../../supabase-config.json';
import {
  classifyLoginIdentifier,
  formatSupabaseOtpError,
  GENERIC_LOGIN_ERROR,
  MIN_RESET_PASSWORD_LENGTH,
  normalizeUsername,
  parseEmailOtpTarget,
  resolveAuthRedirectUrl,
  resolveSupabaseConfig,
  USERNAME_PATTERN,
  validateUsername,
  type ParsedEmailTarget,
  type SupabaseConfig,
} from './supabase-otp.ts';

export interface SupabaseAuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  username?: string | null;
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

  const rawMetadataUsername =
    typeof sbUser.user_metadata?.username === 'string'
      ? normalizeUsername(sbUser.user_metadata.username)
      : '';
  const metadataUsername = USERNAME_PATTERN.test(rawMetadataUsername)
    ? rawMetadataUsername
    : null;

  return {
    id: sbUser.id,
    email: sbUser.email || fallbackEmail || null,
    phone: sbUser.phone || null,
    username: metadataUsername,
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

const DEFAULT_USERNAME_EDGE_FUNCTION = 'resolve-username-login';

function getUsernameEdgeFunctionName(): string {
  const configured =
    typeof import.meta.env.VITE_SUPABASE_USERNAME_FUNCTION === 'string'
      ? import.meta.env.VITE_SUPABASE_USERNAME_FUNCTION.trim()
      : '';
  return /^[a-z0-9-]+$/i.test(configured)
    ? configured
    : DEFAULT_USERNAME_EDGE_FUNCTION;
}

/**
 * Resolves a username to its account email strictly via the Supabase Edge
 * Function (server-side lookup with credential check before returning the
 * email). Never performs public DB lookups or exposes account existence.
 */
export async function resolveUsernameEmailViaEdgeFunction(params: {
  username: string;
  password: string;
}): Promise<string> {
  const normalizedUsername = normalizeUsername(params.username);
  if (
    !USERNAME_PATTERN.test(normalizedUsername) ||
    !params.password ||
    params.password.length < 6
  ) {
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  const client = await getSupabaseClient();
  const functionName = getUsernameEdgeFunctionName();

  const { data, error } = await client.functions.invoke<{
    email?: unknown;
    error?: unknown;
  }>(functionName, {
    body: {
      username: normalizedUsername,
      password: params.password,
    },
  });

  if (error) {
    const status = (error as { context?: { status?: number } })?.context?.status;
    if (status === 401 || status === 400 || status === 403) {
      throw new Error(GENERIC_LOGIN_ERROR);
    }
    if (status === 404) {
      throw new Error(
        'Username login Edge Function is not deployed yet. Sign in with your email address or deploy resolve-username-login in Supabase.'
      );
    }
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  const resolvedEmail =
    typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (!resolvedEmail || !resolvedEmail.includes('@')) {
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  return resolvedEmail;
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
    throw new Error(GENERIC_LOGIN_ERROR);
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

/**
 * Authenticates using either an email address (contains "@") or a username.
 * Usernames are resolved exclusively through the Supabase Edge Function,
 * then authenticated via supabase.auth.signInWithPassword({ email, password }).
 */
export async function signInWithSupabaseIdentifier(params: {
  identifier: string;
  password: string;
}): Promise<SupabaseAuthSessionResult> {
  if (!params.password || params.password.length < 6) {
    throw new Error('Please enter your password (at least 6 characters).');
  }

  const classified = classifyLoginIdentifier(params.identifier);
  if (classified.type === 'email') {
    return signInWithSupabasePassword({
      email: classified.email,
      password: params.password,
    });
  }

  const resolvedEmail = await resolveUsernameEmailViaEdgeFunction({
    username: classified.username,
    password: params.password,
  });

  const client = await getSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: resolvedEmail,
    password: params.password,
  });

  if (error || !data.session || !data.user) {
    throw new Error(GENERIC_LOGIN_ERROR);
  }

  const extracted = extractUser(data.user, resolvedEmail);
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
  username?: string;
}): Promise<
  | ({ needsEmailConfirmation: false } & SupabaseAuthSessionResult)
  | { needsEmailConfirmation: true; target: ParsedEmailTarget; username?: string }
> {
  const target = parseEmailOtpTarget(params.email);
  const normalizedUsername =
    params.username !== undefined ? validateUsername(params.username) : undefined;
  if (!params.password || params.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const client = await getSupabaseClient();
  const cleanName = params.displayName?.trim() || undefined;
  const emailRedirectTo = getAuthRedirectUrl();

  const metadata: Record<string, string> = {};
  if (cleanName) metadata.full_name = cleanName;
  if (normalizedUsername) metadata.username = normalizedUsername;

  const { data, error } = await client.auth.signUp({
    email: target.email,
    password: params.password,
    options: {
      emailRedirectTo,
      ...(Object.keys(metadata).length > 0 ? { data: metadata } : {}),
    },
  });

  if (error) {
    throw new Error(formatSupabaseOtpError(error, 'signup'));
  }

  if (data.session && data.user) {
    return {
      needsEmailConfirmation: false,
      accessToken: data.session.access_token,
      user: {
        ...extractUser(data.user, target.email),
        ...(normalizedUsername ? { username: normalizedUsername } : {}),
      },
    };
  }

  return {
    needsEmailConfirmation: true,
    target,
    ...(normalizedUsername ? { username: normalizedUsername } : {}),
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
