import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyLoginIdentifier,
  clearPasswordResetPendingState,
  DEFAULT_PRODUCTION_SITE_URL,
  formatSupabaseOtpError,
  GENERIC_LOGIN_ERROR,
  isPasswordResetStateMatchingUser,
  isValidSupabaseUrl,
  normalizeSupabaseUrl,
  normalizeUsername,
  parseEmailOtpTarget,
  PASSWORD_RESET_TTL_MS,
  readPasswordResetPendingState,
  resolveAuthRedirectUrl,
  resolveSupabaseConfig,
  validateNewPassword,
  validateUsername,
  writePasswordResetPendingState,
} from './supabase-otp.ts';

test('resolveSupabaseConfig reads publishable/anon/NEXT_PUBLIC keys and normalizes /rest/v1/ URLs', () => {
  const fromRestUrl = resolveSupabaseConfig({
    VITE_SUPABASE_URL: 'https://iecqsmkzivppqhfygqbx.supabase.co/rest/v1/',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example_key_123456',
  });
  assert.deepEqual(fromRestUrl, {
    url: 'https://iecqsmkzivppqhfygqbx.supabase.co',
    anonKey: 'sb_publishable_example_key_123456',
  });

  const fromNextPublic = resolveSupabaseConfig({
    VITE_SUPABASE_URL: 'default',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'https://iecqsmkzivppqhfygqbx.supabase.co/rest/v1/',
    VITE_SUPABASE_ANON_KEY: 'default',
    NEXT_PUBLIC_SUPABASE_URL: ' "https://xyzproject.supabase.co/auth/v1/" ',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '  sb_publishable_next_key_123456  ',
  });
  assert.deepEqual(fromNextPublic, {
    url: 'https://xyzproject.supabase.co',
    anonKey: 'sb_publishable_next_key_123456',
  });

  assert.equal(
    normalizeSupabaseUrl('https://abc.supabase.co/rest/v1'),
    'https://abc.supabase.co'
  );
  assert.equal(resolveSupabaseConfig({}), null);
  assert.equal(
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_valid_length_key_1234',
    }),
    null
  );
  assert.equal(
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: 'https://abc.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_never_allow_in_browser_12345',
    }),
    null
  );
  // Base64url JWT with {"role":"service_role"} must also be rejected on client
  const fakeServiceRoleJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature';
  assert.equal(
    resolveSupabaseConfig({
      VITE_SUPABASE_URL: 'https://abc.supabase.co',
      VITE_SUPABASE_ANON_KEY: fakeServiceRoleJwt,
    }),
    null
  );
  assert.equal(isValidSupabaseUrl('https://169.254.169.254'), false);
  assert.equal(isValidSupabaseUrl('https://abc.supabase.co'), true);
});

test('parseEmailOtpTarget normalizes valid emails and rejects invalid input', () => {
  const res = parseEmailOtpTarget('  Shani.User@Example.COM ');
  assert.equal(res.email, 'shani.user@example.com');
  assert.equal(res.maskedEmail, 'sh***@example.com');

  assert.throws(() => parseEmailOtpTarget('bad@email'), /valid email address/i);
  assert.throws(() => parseEmailOtpTarget('   '), /valid email address/i);
});

test('validateNewPassword enforces minimum length and matching confirmation', () => {
  assert.throws(() => validateNewPassword('short', 'short'), /at least 8 characters/i);
  assert.throws(
    () => validateNewPassword('StrongPass123!', 'DifferentPass123!'),
    /do not match/i
  );
  assert.equal(
    validateNewPassword('StrongPass123!', 'StrongPass123!'),
    'StrongPass123!'
  );
});

test('password reset pending state persists, matches user, expires, and clears cleanly', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  writePasswordResetPendingState(
    { email: '  User@Example.com ', userId: 'sb-uid-1', startedAt: Date.now() },
    mockStorage
  );
  const loaded = readPasswordResetPendingState(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded?.email, 'user@example.com');
  assert.equal(
    isPasswordResetStateMatchingUser(loaded, { id: 'sb-uid-1', email: 'user@example.com' }),
    true
  );
  assert.equal(
    isPasswordResetStateMatchingUser(loaded, { id: 'other-uid', email: 'other@example.com' }),
    false
  );

  // Expired pending state is discarded automatically
  writePasswordResetPendingState(
    {
      email: 'user@example.com',
      userId: 'sb-uid-1',
      startedAt: Date.now() - PASSWORD_RESET_TTL_MS - 1000,
    },
    mockStorage
  );
  assert.equal(readPasswordResetPendingState(mockStorage), null);

  writePasswordResetPendingState(
    { email: 'user@example.com', userId: null, startedAt: Date.now() },
    mockStorage
  );
  clearPasswordResetPendingState(mockStorage);
  assert.equal(readPasswordResetPendingState(mockStorage), null);
});

test('username validation normalizes lowercase and rejects invalid formats', () => {
  assert.equal(normalizeUsername('  Alex_Rivera99  '), 'alex_rivera99');
  assert.equal(validateUsername('  Alex_Rivera99  '), 'alex_rivera99');
  assert.throws(() => validateUsername('ab'), /3–30 characters/i);
  assert.throws(() => validateUsername('a'.repeat(31)), /3–30 characters/i);
  assert.throws(() => validateUsername('bad@name'), /cannot contain "@"/i);
  assert.throws(() => validateUsername('bad name'), /3–30 characters/i);
  assert.throws(() => validateUsername('bad-name!'), /3–30 characters/i);
});

test('classifyLoginIdentifier distinguishes email addresses from usernames', () => {
  assert.deepEqual(classifyLoginIdentifier('  User@Example.COM '), {
    type: 'email',
    email: 'user@example.com',
  });
  assert.deepEqual(classifyLoginIdentifier('  Alex_99 '), {
    type: 'username',
    username: 'alex_99',
  });
  // Malformed username on login returns generic non-enumerating error
  assert.throws(
    () => classifyLoginIdentifier('bad!user'),
    new RegExp(GENERIC_LOGIN_ERROR.replace('.', '\\.'))
  );
  assert.throws(() => classifyLoginIdentifier('   '), /email address or username/i);
});

test('formatSupabaseOtpError produces clear actionable and non-enumerating messages', () => {
  assert.match(
    formatSupabaseOtpError(new Error('Token has expired or is invalid'), 'verify'),
    /invalid or expired/i
  );
  // Duplicate username during signup returns actionable conflict message
  assert.match(
    formatSupabaseOtpError(
      new Error('duplicate key value violates unique constraint "profiles_username_lower_unique_idx"'),
      'signup'
    ),
    /already taken/i
  );
  assert.match(
    formatSupabaseOtpError(new Error('Database error saving new user'), 'signup'),
    /already taken/i
  );
  // Unknown account error must not reveal account existence or raw backend string
  const sendUnknown = formatSupabaseOtpError(
    new Error('Signups not allowed for otp'),
    'send'
  );
  assert.equal(/signups not allowed/i.test(sendUnknown), false);
  assert.equal(/no registered account/i.test(sendUnknown), false);
  assert.match(sendUnknown, /unable to send a verification code/i);

  assert.match(
    formatSupabaseOtpError(new Error('Email logins are disabled'), 'send'),
    /Enable Email authentication/i
  );
  assert.match(
    formatSupabaseOtpError(
      new Error('For security purposes, you can only request this after 60 seconds'),
      'send'
    ),
    /wait a minute/i
  );
  assert.match(
    formatSupabaseOtpError(
      new Error('New password should be different from the old password'),
      'update-password'
    ),
    /different from your current password/i
  );
  assert.match(
    formatSupabaseOtpError(new Error('Auth session missing!'), 'update-password'),
    /session expired/i
  );
  assert.match(
    formatSupabaseOtpError(new Error('VITE_SUPABASE_URL missing'), 'send'),
    /VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY/i
  );
});

test('resolveAuthRedirectUrl dynamically uses deployed origin and never redirects to localhost', () => {
  assert.equal(
    resolveAuthRedirectUrl({ windowOrigin: 'https://shift-s-nova1.vercel.app/' }),
    'https://shift-s-nova1.vercel.app'
  );
  assert.equal(
    resolveAuthRedirectUrl({ windowOrigin: 'https://preview-shift.vercel.app' }),
    'https://preview-shift.vercel.app'
  );
  // Localhost origins fall back to VITE_SITE_URL or production Vercel URL
  assert.equal(
    resolveAuthRedirectUrl({
      windowOrigin: 'http://localhost:3000',
      VITE_SITE_URL: 'https://shift-s-nova1.vercel.app/',
    }),
    'https://shift-s-nova1.vercel.app'
  );
  assert.equal(
    resolveAuthRedirectUrl({ windowOrigin: 'http://127.0.0.1:3000' }),
    DEFAULT_PRODUCTION_SITE_URL
  );
  assert.equal(
    resolveAuthRedirectUrl({
      windowOrigin: 'javascript:alert(1)',
      VITE_SITE_URL: 'http://localhost:3000',
    }),
    DEFAULT_PRODUCTION_SITE_URL
  );
});
