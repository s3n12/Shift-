import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFirebaseEmailAuthError,
  formatFirebaseGoogleError,
  resolveFirebaseWebConfig,
} from './firebase-auth-errors.ts';

test('resolveFirebaseWebConfig prefers VITE_FIREBASE env overrides and falls back cleanly', () => {
  const fallback = {
    apiKey: 'fallback-key',
    authDomain: 'sublime-rite-4xq1s.firebaseapp.com',
    projectId: 'sublime-rite-4xq1s',
    appId: '1:278311230007:web:abc',
    firestoreDatabaseId: 'ai-studio-shift-1c77ffce-aad2-4e03-a84a-dfb2e7492123',
    storageBucket: 'sublime-rite-4xq1s.firebasestorage.app',
    messagingSenderId: '278311230007',
  };

  const resolvedFallback = resolveFirebaseWebConfig({}, fallback);
  assert.equal(resolvedFallback.authDomain, 'sublime-rite-4xq1s.firebaseapp.com');
  assert.equal(
    resolvedFallback.firestoreDatabaseId,
    'ai-studio-shift-1c77ffce-aad2-4e03-a84a-dfb2e7492123'
  );

  // Switching to a custom project defaults Firestore DB to (default) unless explicitly specified
  const resolvedOverride = resolveFirebaseWebConfig(
    {
      apiKey: 'default',
      authDomain: ' custom.firebaseapp.com ',
      projectId: 'custom-project',
      appId: 'default',
      firestoreDatabaseId: 'default',
    },
    fallback
  );
  assert.equal(resolvedOverride.authDomain, 'custom.firebaseapp.com');
  assert.equal(resolvedOverride.projectId, 'custom-project');
  assert.equal(resolvedOverride.apiKey, 'fallback-key');
  assert.equal(resolvedOverride.appId, '1:278311230007:web:abc');
  assert.equal(resolvedOverride.firestoreDatabaseId, '(default)');
});

test('formatFirebaseEmailAuthError maps Firebase Email/Password error codes cleanly', () => {
  assert.equal(
    formatFirebaseEmailAuthError({ code: 'auth/invalid-credential' }, 'login'),
    'Invalid email or password.'
  );
  assert.equal(
    formatFirebaseEmailAuthError({ code: 'auth/wrong-password' }, 'login'),
    'Invalid email or password.'
  );
  assert.equal(
    formatFirebaseEmailAuthError({ code: 'auth/user-not-found' }, 'login'),
    'Invalid email or password.'
  );
  assert.match(
    formatFirebaseEmailAuthError({ code: 'auth/email-already-in-use' }, 'signup'),
    /already exists/i
  );
  assert.match(
    formatFirebaseEmailAuthError({ code: 'auth/weak-password' }, 'signup'),
    /at least 6 characters/i
  );
  assert.match(
    formatFirebaseEmailAuthError({ code: 'auth/operation-not-allowed' }, 'login'),
    /Authentication → Sign-in method/i
  );
});

test('formatFirebaseGoogleError maps Firebase Auth error codes to actionable messages', () => {
  assert.match(
    formatFirebaseGoogleError(
      { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
      'ais-dev-elbxprpqcfi5v73cp3xabx-895350689791.asia-northeast1.run.app'
    ),
    /"ais-dev-elbxprpqcfi5v73cp3xabx-895350689791\.asia-northeast1\.run\.app".*Authorized Domains/i
  );
  assert.match(
    formatFirebaseGoogleError({ code: 'auth/popup-blocked' }),
    /blocked the Google sign-in popup/i
  );
  assert.match(
    formatFirebaseGoogleError({ code: 'auth/popup-closed-by-user' }),
    /closed before completing/i
  );
  assert.match(
    formatFirebaseGoogleError({ code: 'auth/operation-not-allowed' }),
    /Authentication → Sign-in method/i
  );
  assert.match(
    formatFirebaseGoogleError({ code: 'auth/account-exists-with-different-credential' }),
    /different sign-in method/i
  );
  assert.match(
    formatFirebaseGoogleError(new Error('Missing or insufficient permissions.')),
    /Firestore denied profile access/i
  );
});
