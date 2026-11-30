import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  hashPassword,
  signShiftToken,
  verifyPassword,
  verifyShiftToken,
} from './auth-tokens.ts';
import { formatSupabaseOtpError } from './supabase-otp.ts';

test('auth-tokens rejects forged tokens signed with old public Firebase config derivation', () => {
  const firebaseConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId: string; appId: string };

  const predictableSecret = crypto
    .createHash('sha256')
    .update(`${firebaseConfig.projectId}:${firebaseConfig.appId}:shift-session`)
    .digest('hex');

  const payload = {
    uid: 'attacker-uid',
    email: 'victim@example.com',
    exp: Date.now() + 60_000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const forgedSig = crypto
    .createHmac('sha256', predictableSecret)
    .update(encoded)
    .digest('base64url');
  const forgedToken = `shift.${encoded}.${forgedSig}`;

  assert.equal(verifyShiftToken(forgedToken), null);

  const legitimate = signShiftToken({ uid: 'real-user', email: 'real@example.com' });
  const verified = verifyShiftToken(legitimate);
  assert.ok(verified);
  assert.equal(verified?.uid, 'real-user');
});

test('verifyPassword accepts correct password and rejects wrong/random passwords', () => {
  const stored = hashPassword('CorrectHorseBattery99!');
  assert.equal(verifyPassword('CorrectHorseBattery99!', stored), true);
  assert.equal(verifyPassword('WrongPassword123!', stored), false);
  assert.equal(verifyPassword('random-string-xyz', stored), false);
  assert.equal(verifyPassword('', stored), false);
});

test('formatSupabaseOtpError formats invalid credentials, non-enumerating OTP send errors, and expired OTP clearly', () => {
  assert.equal(
    formatSupabaseOtpError(new Error('Invalid login credentials'), 'login'),
    'Invalid email, username, or password.'
  );
  assert.equal(
    formatSupabaseOtpError(new Error('Signups not allowed for otp'), 'send'),
    'Unable to send a verification code right now. Please check your email address and try again.'
  );
  assert.equal(
    formatSupabaseOtpError(new Error('Token has expired or is invalid'), 'verify'),
    'This 6-digit code is invalid or expired. Please check the code or click Resend code.'
  );
});

test('service-role key is strictly confined to the Supabase Edge Function and never referenced in browser auth code', () => {
  const edgeFnPath = path.resolve(
    process.cwd(),
    'supabase/functions/resolve-username-login/index.ts'
  );
  assert.equal(fs.existsSync(edgeFnPath), true);
  const edgeSource = fs.readFileSync(edgeFnPath, 'utf8');
  assert.equal(edgeSource.includes("Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')"), true);

  for (const relPath of [
    'src/lib/supabase.ts',
    'src/lib/supabase-store.ts',
    'src/context/AuthContext.tsx',
    'src/pages/LoginPage.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.equal(src.includes('SUPABASE_SERVICE_ROLE_KEY'), false, `${relPath} must not reference service role key`);
    assert.equal(src.includes('service_role'), false, `${relPath} must not contain service_role`);
  }
});

test('vercel-store fake client-side auth file is removed and api.ts fails closed', () => {
  const legacyPath = path.resolve(process.cwd(), 'src/lib/vercel-store.ts');
  assert.equal(fs.existsSync(legacyPath), false);

  const apiSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/api.ts'),
    'utf8'
  );
  assert.equal(apiSource.includes('vercelStore'), false);
  assert.equal(apiSource.includes('requireAuthorizedSession'), true);
});
