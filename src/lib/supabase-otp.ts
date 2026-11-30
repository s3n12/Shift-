export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface ParsedEmailTarget {
  email: string;
  maskedEmail: string;
}

function cleanEnv(raw: string | undefined): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value.replace(/[\r\n]+/g, '').trim();
}

export function normalizeSupabaseUrl(rawUrl: string): string {
  const cleaned = cleanEnv(rawUrl);
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    // Users often copy the REST or Auth endpoint (e.g. https://<ref>.supabase.co/rest/v1/)
    const normalizedPath = parsed.pathname
      .replace(/\/+(rest|auth|realtime|storage)\/v1\/?$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return cleaned.replace(/\/+(rest|auth)\/v1\/?$/i, '').replace(/\/+$/, '');
  }
}

export const DEFAULT_PRODUCTION_SITE_URL = 'https://shift-s-nova1.vercel.app';

function isLocalhostHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local')
  );
}

function parseSafeOrigin(raw: string | undefined): string | null {
  const cleaned = cleanEnv(raw);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (isLocalhostHostname(parsed.hostname)) {
      return null;
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveAuthRedirectUrl(params: {
  windowOrigin?: string;
  VITE_SITE_URL?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}): string {
  return (
    parseSafeOrigin(params.windowOrigin) ||
    parseSafeOrigin(params.VITE_SITE_URL) ||
    parseSafeOrigin(params.NEXT_PUBLIC_SITE_URL) ||
    DEFAULT_PRODUCTION_SITE_URL
  );
}

export function isValidSupabaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      isLocalhostHostname(host) ||
      host === '169.254.169.254' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return host.includes('.');
  } catch {
    return false;
  }
}

function isServiceRoleJwt(key: string): boolean {
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(decoded) as { role?: unknown };
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

export function isLikelySupabaseKey(key: string): boolean {
  const cleaned = cleanEnv(key);
  if (cleaned.length < 20) return false;
  if (/^sb_secret_/i.test(cleaned)) return false;
  if (isServiceRoleJwt(cleaned)) return false;
  if (/^https?:\/\//i.test(cleaned) || /\s/.test(cleaned)) return false;
  if (/^(your|replace|placeholder|example|changeme|default)/i.test(cleaned)) {
    return false;
  }
  return true;
}

export function resolveSupabaseConfig(env: {
  VITE_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
}): SupabaseConfig | null {
  const urlCandidates = [
    env.VITE_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_URL,
  ]
    .map((v) => normalizeSupabaseUrl(v || ''))
    .filter((v) => v.length > 0);

  const url = urlCandidates.find((candidate) => isValidSupabaseUrl(candidate));

  const keyCandidates = [
    env.VITE_SUPABASE_PUBLISHABLE_KEY,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    env.SUPABASE_PUBLISHABLE_KEY,
    env.VITE_SUPABASE_ANON_KEY,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    env.SUPABASE_ANON_KEY,
  ]
    .map((v) => cleanEnv(v))
    .filter((v) => v.length > 0);

  const anonKey = keyCandidates.find((candidate) => isLikelySupabaseKey(candidate));

  if (!url || !anonKey) return null;

  return {
    url,
    anonKey,
  };
}

export function maskEmailTarget(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  const visible = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}

export const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
export const GENERIC_LOGIN_ERROR = 'Invalid email, username, or password.';

export function normalizeUsername(rawInput: string): string {
  return (rawInput || '').trim().toLowerCase();
}

export function validateUsername(rawInput: string): string {
  const normalized = normalizeUsername(rawInput);
  if (!normalized) {
    throw new Error('Please choose a username.');
  }
  if (normalized.includes('@')) {
    throw new Error('Username cannot contain "@". Use letters, numbers, or underscores.');
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    throw new Error(
      'Username must be 3–30 characters using only lowercase letters, numbers, and underscores.'
    );
  }
  return normalized;
}

export type LoginIdentifier =
  | { type: 'email'; email: string }
  | { type: 'username'; username: string };

export function classifyLoginIdentifier(rawInput: string): LoginIdentifier {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Please enter your email address or username.');
  }
  if (trimmed.includes('@')) {
    const { email } = parseEmailOtpTarget(trimmed);
    return { type: 'email', email };
  }
  const username = normalizeUsername(trimmed);
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error(GENERIC_LOGIN_ERROR);
  }
  return { type: 'username', username };
}

export function parseEmailOtpTarget(rawInput: string): ParsedEmailTarget {
  const email = (rawInput || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid email address.');
  }

  return {
    email,
    maskedEmail: maskEmailTarget(email),
  };
}

export const MIN_RESET_PASSWORD_LENGTH = 8;
export const PASSWORD_RESET_PENDING_KEY = 'shift_password_reset_pending_v1';
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

export interface PasswordResetPendingState {
  email: string;
  userId: string | null;
  startedAt: number;
}

export function validateNewPassword(
  password: string,
  confirmPassword: string
): string {
  if (!password || password.length < MIN_RESET_PASSWORD_LENGTH) {
    throw new Error(
      `New password must be at least ${MIN_RESET_PASSWORD_LENGTH} characters.`
    );
  }
  if (password !== confirmPassword) {
    throw new Error('Passwords do not match. Please enter the same password in both fields.');
  }
  return password;
}

export function readPasswordResetPendingState(
  storage?: Pick<Storage, 'getItem' | 'removeItem'> | null
): PasswordResetPendingState | null {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!targetStorage) return null;
  try {
    const raw = targetStorage.getItem(PASSWORD_RESET_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PasswordResetPendingState>;
    if (
      typeof parsed.email !== 'string' ||
      !parsed.email.trim() ||
      typeof parsed.startedAt !== 'number'
    ) {
      targetStorage.removeItem(PASSWORD_RESET_PENDING_KEY);
      return null;
    }
    if (Date.now() - parsed.startedAt > PASSWORD_RESET_TTL_MS) {
      targetStorage.removeItem(PASSWORD_RESET_PENDING_KEY);
      return null;
    }
    return {
      email: parsed.email.trim().toLowerCase(),
      userId: typeof parsed.userId === 'string' && parsed.userId ? parsed.userId : null,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

export function writePasswordResetPendingState(
  state: PasswordResetPendingState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!targetStorage) return;
  try {
    targetStorage.setItem(
      PASSWORD_RESET_PENDING_KEY,
      JSON.stringify({
        email: state.email.trim().toLowerCase(),
        userId: state.userId || null,
        startedAt: state.startedAt,
      })
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearPasswordResetPendingState(
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!targetStorage) return;
  try {
    targetStorage.removeItem(PASSWORD_RESET_PENDING_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function isPasswordResetStateMatchingUser(
  pending: PasswordResetPendingState | null,
  user: { id: string; email: string | null }
): boolean {
  if (!pending) return false;
  if (pending.userId && pending.userId === user.id) return true;
  if (
    !pending.userId &&
    user.email &&
    pending.email.trim().toLowerCase() === user.email.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

export function formatSupabaseOtpError(
  error: unknown,
  action: 'send' | 'verify' | 'login' | 'signup' | 'update-password'
): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : '';

  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('vite_supabase_url') ||
    lower.includes('supabase is not configured')
  ) {
    return 'Supabase is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY) to your environment variables and redeploy.';
  }
  if (lower.includes('invalid api key') || lower.includes('invalid jwt')) {
    if (action === 'update-password') {
      return 'Your verification session expired. Please request a new verification code.';
    }
    return 'Supabase rejected the API key. Check your VITE_SUPABASE_PUBLISHABLE_KEY or VITE_SUPABASE_ANON_KEY.';
  }
  if (
    lower.includes('invalid login credentials') ||
    lower.includes('invalid_credentials')
  ) {
    return GENERIC_LOGIN_ERROR;
  }
  if (
    lower.includes('profiles_username_lower_unique_idx') ||
    (lower.includes('duplicate key') && lower.includes('username')) ||
    lower.includes('username_already_taken') ||
    (action === 'signup' && lower.includes('database error saving new user'))
  ) {
    return 'That username is already taken. Please choose a different username.';
  }
  if (
    action === 'signup' &&
    (lower.includes('user already registered') ||
      lower.includes('already been registered'))
  ) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address before signing in.';
  }
  if (
    action === 'send' &&
    (lower.includes('signups not allowed') ||
      lower.includes('otp_disabled') ||
      lower.includes('user not found') ||
      lower.includes('signup_disabled'))
  ) {
    // Neutral message: never expose raw backend error or confirm/deny account existence
    return 'Unable to send a verification code right now. Please check your email address and try again.';
  }
  if (lower.includes('email logins are disabled') || lower.includes('signups not allowed')) {
    return 'Email sign-in is disabled in your Supabase project. Enable Email authentication in Supabase Dashboard → Authentication → Providers.';
  }
  if (lower.includes('captcha')) {
    return 'Security verification failed. Please complete the CAPTCHA challenge and try again.';
  }
  if (
    lower.includes('rate limit') ||
    lower.includes('too many') ||
    lower.includes('security purposes')
  ) {
    return 'Too many code requests. Please wait a minute before requesting another 6-digit code.';
  }
  if (
    lower.includes('token has expired') ||
    lower.includes('otp_expired') ||
    lower.includes('invalid otp') ||
    lower.includes('token is invalid')
  ) {
    return 'This 6-digit code is invalid or expired. Please check the code or click Resend code.';
  }
  if (action === 'update-password') {
    if (
      lower.includes('same_password') ||
      lower.includes('different from the old password') ||
      lower.includes('should be different')
    ) {
      return 'Your new password must be different from your current password.';
    }
    if (lower.includes('weak_password') || lower.includes('password should be at least')) {
      return `Please choose a stronger password with at least ${MIN_RESET_PASSWORD_LENGTH} characters.`;
    }
    if (
      lower.includes('session_not_found') ||
      lower.includes('auth session missing') ||
      lower.includes('not authenticated')
    ) {
      return 'Your verification session expired. Please request a new verification code.';
    }
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Could not reach Supabase. Check your VITE_SUPABASE_URL and network connection.';
  }

  if (action === 'send') {
    return 'Unable to send a verification code right now. Please check your email address and try again.';
  }
  if (action === 'verify') {
    return 'Verification failed. Please check the 6-digit code and try again.';
  }
  if (action === 'update-password') {
    return 'Could not update your password right now. Please try again.';
  }
  if (rawMessage.trim()) {
    return rawMessage.trim();
  }
  if (action === 'signup') {
    return 'Could not create your account. Please try again.';
  }
  return 'Unable to sign in right now. Please try again.';
}
