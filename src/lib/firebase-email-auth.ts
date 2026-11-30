import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, firebaseAuthPersistenceReady } from './firebase.ts';
import { formatFirebaseEmailAuthError } from './firebase-auth-errors.ts';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(rawEmail: string): string {
  const cleanEmail = (rawEmail || '').trim().toLowerCase();
  if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  return cleanEmail;
}

function validatePassword(password: string, mode: 'login' | 'signup'): string {
  if (!password || password.length < 6) {
    throw new Error(
      mode === 'signup'
        ? 'Password must be at least 6 characters.'
        : 'Please enter your password (at least 6 characters).'
    );
  }
  return password;
}

export async function signInWithFirebaseEmail(params: {
  email: string;
  password: string;
}): Promise<User> {
  const email = normalizeEmail(params.email);
  const password = validatePassword(params.password, 'login');

  await firebaseAuthPersistenceReady;

  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return credential.user;
  } catch (err: unknown) {
    throw new Error(formatFirebaseEmailAuthError(err, 'login'));
  }
}

export async function signUpWithFirebaseEmail(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: User; verificationEmailSent: boolean }> {
  const email = normalizeEmail(params.email);
  const password = validatePassword(params.password, 'signup');
  const cleanName = params.displayName?.trim().slice(0, 120) || '';

  await firebaseAuthPersistenceReady;

  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    if (cleanName) {
      await updateProfile(credential.user, { displayName: cleanName }).catch(
        () => {}
      );
    }

    let verificationEmailSent = false;
    try {
      await sendEmailVerification(credential.user);
      verificationEmailSent = true;
    } catch {
      // Non-fatal: email verification can be retried later
    }

    return {
      user: credential.user,
      verificationEmailSent,
    };
  } catch (err: unknown) {
    throw new Error(formatFirebaseEmailAuthError(err, 'signup'));
  }
}

export async function sendFirebasePasswordReset(rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err: unknown) {
    throw new Error(formatFirebaseEmailAuthError(err, 'reset'));
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}
