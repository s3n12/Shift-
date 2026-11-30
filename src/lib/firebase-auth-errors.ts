export interface FirebasePublicConfigInput {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

function cleanValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isPlaceholder(value: string): boolean {
  return /^(default|placeholder|changeme|example|your[_-]?)/i.test(value);
}

function validApiKey(value: string | undefined): string {
  const v = cleanValue(value);
  return v.length >= 20 && !isPlaceholder(v) && /^AIza[0-9A-Za-z_-]+$/.test(v) ? v : '';
}

function validDomain(value: string | undefined): string {
  const v = cleanValue(value);
  return v.includes('.') && !v.includes(' ') && !isPlaceholder(v) ? v : '';
}

function validProjectId(value: string | undefined): string {
  const v = cleanValue(value);
  return v.length >= 4 && /^[a-z0-9-]+$/i.test(v) && !isPlaceholder(v) ? v : '';
}

function validAppId(value: string | undefined): string {
  const v = cleanValue(value);
  return /^\d+:\d+:web:[0-9a-f]+$/i.test(v) ? v : '';
}

function validDatabaseId(value: string | undefined): string {
  const v = cleanValue(value);
  if (!v || isPlaceholder(v)) return '';
  return v;
}

function validSenderId(value: string | undefined): string {
  const v = cleanValue(value);
  return /^\d{6,}$/.test(v) ? v : '';
}

function validMeasurementId(value: string | undefined): string {
  const v = cleanValue(value);
  return /^G-[A-Z0-9]+$/i.test(v) ? v : '';
}

export function resolveFirebaseWebConfig(
  envOverrides: FirebasePublicConfigInput,
  fallbackConfig: FirebasePublicConfigInput
): Required<
  Pick<
    FirebasePublicConfigInput,
    'apiKey' | 'authDomain' | 'projectId' | 'appId' | 'firestoreDatabaseId'
  >
> & {
  storageBucket: string;
  messagingSenderId: string;
  measurementId: string;
} {
  const overrideProjectId = validProjectId(envOverrides.projectId);
  const fallbackProjectId = cleanValue(fallbackConfig.projectId);
  const resolvedProjectId = overrideProjectId || fallbackProjectId;
  const usesDifferentProject =
    Boolean(overrideProjectId) &&
    Boolean(fallbackProjectId) &&
    overrideProjectId !== fallbackProjectId;

  const explicitDbId = validDatabaseId(envOverrides.firestoreDatabaseId);
  const fallbackDbId = usesDifferentProject
    ? '(default)'
    : cleanValue(fallbackConfig.firestoreDatabaseId) || '(default)';

  return {
    apiKey: validApiKey(envOverrides.apiKey) || cleanValue(fallbackConfig.apiKey),
    authDomain: validDomain(envOverrides.authDomain) || cleanValue(fallbackConfig.authDomain),
    projectId: resolvedProjectId,
    appId: validAppId(envOverrides.appId) || cleanValue(fallbackConfig.appId),
    firestoreDatabaseId: explicitDbId || fallbackDbId,
    storageBucket:
      validDomain(envOverrides.storageBucket) || cleanValue(fallbackConfig.storageBucket),
    messagingSenderId:
      validSenderId(envOverrides.messagingSenderId) ||
      cleanValue(fallbackConfig.messagingSenderId),
    measurementId:
      validMeasurementId(envOverrides.measurementId) ||
      cleanValue(fallbackConfig.measurementId),
  };
}

function extractFirebaseErrorParts(error: unknown): {
  code: string;
  rawMessage: string;
  combined: string;
} {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : '';
  return {
    code,
    rawMessage,
    combined: `${code} ${rawMessage}`.toLowerCase(),
  };
}

export function formatFirebaseEmailAuthError(
  error: unknown,
  action: 'login' | 'signup' | 'reset' = 'login'
): string {
  const { combined, rawMessage } = extractFirebaseErrorParts(error);

  if (
    combined.includes('auth/invalid-credential') ||
    combined.includes('auth/wrong-password') ||
    combined.includes('auth/user-not-found') ||
    combined.includes('auth/invalid-login-credentials')
  ) {
    return 'Invalid email or password.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Switch to Sign In instead.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Password is too weak. Please use at least 6 characters.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'This account has been disabled. Please contact support.';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (combined.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not enabled in Firebase Console yet. Enable Email/Password under Authentication → Sign-in method.';
  }
  if (
    combined.includes('auth/invalid-api-key') ||
    combined.includes('auth/api-key-not-valid')
  ) {
    return 'Firebase web API key configuration is invalid. Check your firebaseConfig values.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Network error while connecting to Firebase Authentication. Check your connection and try again.';
  }

  if (rawMessage.trim()) {
    return rawMessage.trim();
  }

  if (action === 'signup') {
    return 'Could not create your account. Please try again.';
  }
  if (action === 'reset') {
    return 'Could not send password reset email. Please try again.';
  }
  return 'Unable to sign in right now. Please try again.';
}

export function formatFirebaseGoogleError(error: unknown, hostname?: string): string {
  const { combined, rawMessage } = extractFirebaseErrorParts(error);

  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing.';
  }
  if (combined.includes('auth/cancelled-popup-request')) {
    return 'A Google sign-in window is already open. Please complete sign-in there or try again.';
  }
  if (combined.includes('auth/popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and click Login with Google again.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    const hostLabel = hostname ? `"${hostname}"` : 'this domain';
    return `Add ${hostLabel} to Authorized Domains in Firebase Console (Authentication → Settings → Authorized domains) to enable Google Sign-In here.`;
  }
  if (combined.includes('auth/operation-not-allowed')) {
    return 'Google Sign-In is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.';
  }
  if (combined.includes('auth/account-exists-with-different-credential')) {
    return 'An account already exists with this email using a different sign-in method. Sign in with your original method first.';
  }
  if (combined.includes('auth/invalid-api-key') || combined.includes('auth/api-key-not-valid')) {
    return 'Firebase web API key configuration is invalid. Check your Firebase project configuration.';
  }
  if (combined.includes('auth/web-storage-unsupported')) {
    return 'Browser storage or third-party cookies are blocked. Enable cookies/storage for this site to use Google Sign-In.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Network error while connecting to Google Sign-In. Check your internet connection and try again.';
  }
  if (combined.includes('permission-denied') || combined.includes('missing or insufficient permissions')) {
    return 'Signed in with Google, but Firestore denied profile access. Verify your Firestore security rules and try again.';
  }

  return rawMessage.trim() || 'Google sign-in failed. Please allow popups and try again.';
}
