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

export function formatSupabaseOtpError(
  error: unknown,
  action: 'send' | 'verify' | 'login' | 'signup'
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
    return 'Supabase rejected the API key. Check your VITE_SUPABASE_PUBLISHABLE_KEY or VITE_SUPABASE_ANON_KEY.';
  }
  if (
    lower.includes('invalid login credentials') ||
    lower.includes('invalid_credentials')
  ) {
    return 'Invalid email or password.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address before signing in.';
  }
  if (lower.includes('signups not allowed for otp')) {
    return 'No registered account found for this email. Switch to Sign Up to create one.';
  }
  if (lower.includes('email logins are disabled') || lower.includes('signups not allowed')) {
    return 'Email sign-in is disabled in your Supabase project. Enable Email authentication in Supabase Dashboard → Authentication → Providers.';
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
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Could not reach Supabase. Check your VITE_SUPABASE_URL and network connection.';
  }

  if (rawMessage.trim()) {
    return rawMessage.trim();
  }

  if (action === 'send') {
    return 'Could not send the 6-digit code. Please try again.';
  }
  if (action === 'verify') {
    return 'Verification failed. Please check the 6-digit code and try again.';
  }
  if (action === 'signup') {
    return 'Could not create your account. Please try again.';
  }
  return 'Unable to sign in right now. Please try again.';
}
