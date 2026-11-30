import defaultFirebaseAppletConfig from '../../firebase-applet-config.json';
import {
  resolveFirebaseWebConfig,
  type FirebasePublicConfigInput,
} from './firebase-auth-errors.ts';

/**
 * Paste your Firebase web app `firebaseConfig` object here (or set VITE_FIREBASE_*
 * environment variables). When populated, these values take precedence over
 * firebase-applet-config.json while keeping safe defaults intact.
 */
export const customFirebaseConfig: FirebasePublicConfigInput = {};

export function getResolvedFirebaseConfig() {
  const envOverrides: FirebasePublicConfigInput = {
    apiKey: customFirebaseConfig.apiKey || import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain:
      customFirebaseConfig.authDomain || import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId:
      customFirebaseConfig.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: customFirebaseConfig.appId || import.meta.env.VITE_FIREBASE_APP_ID,
    firestoreDatabaseId:
      customFirebaseConfig.firestoreDatabaseId ||
      import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
    storageBucket:
      customFirebaseConfig.storageBucket ||
      import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId:
      customFirebaseConfig.messagingSenderId ||
      import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    measurementId:
      customFirebaseConfig.measurementId ||
      import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  };

  return resolveFirebaseWebConfig(envOverrides, defaultFirebaseAppletConfig);
}
