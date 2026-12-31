import type { FirebaseApp } from 'firebase/app';
import type { Auth, GoogleAuthProvider } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { isNativeApp } from '../utils/platform';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyClQKxCYvn5jYsC_SoSeKqurzwCQJbvpHw',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'shift-assist-2430c.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'shift-assist-2430c',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'shift-assist-2430c.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '828997370200',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:828997370200:web:3f34873ed27f31a1abe52d',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-S8ZBRKFDHV',
};

export const isFirebaseConfigured = (): boolean => {
  return Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.apiKey !== 'your_firebase_api_key_here' &&
    firebaseConfig.projectId !== 'your_project_id'
  );
};

let appPromise: Promise<FirebaseApp | null> | null = null;
let authPromise: Promise<Auth | null> | null = null;
let firestorePromise: Promise<Firestore | null> | null = null;
let googleProviderPromise: Promise<GoogleAuthProvider> | null = null;

export async function getFirebaseApp(): Promise<FirebaseApp | null> {
  if (!isFirebaseConfigured()) return null;
  if (!appPromise) {
    appPromise = import('firebase/app')
      .then(({ initializeApp, getApps }) =>
        getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0]
      )
      .catch((err) => {
        console.warn('Firebase app başlatılırken bir sorun oluştu:', err);
        appPromise = null;
        return null;
      });
  }
  return appPromise;
}

export async function getFirebaseAuth(): Promise<Auth | null> {
  if (!isFirebaseConfigured()) return null;
  if (!authPromise) {
    authPromise = Promise.all([getFirebaseApp(), import('firebase/auth')])
      .then(([app, { getAuth }]) => (app ? getAuth(app) : null))
      .catch((err) => {
        console.warn('Firebase auth başlatılırken bir sorun oluştu:', err);
        authPromise = null;
        return null;
      });
  }
  return authPromise;
}

export async function getFirebaseFirestore(): Promise<Firestore | null> {
  if (!isFirebaseConfigured()) return null;
  if (!firestorePromise) {
    firestorePromise = Promise.all([getFirebaseApp(), import('firebase/firestore')])
      .then(
        ([
          app,
          {
            initializeFirestore,
            getFirestore,
            persistentLocalCache,
            persistentMultipleTabManager,
          },
        ]) => {
          if (!app) return null;
          try {
            return initializeFirestore(app, {
              ignoreUndefinedProperties: true,
              experimentalAutoDetectLongPolling: true,
              localCache: isNativeApp()
                ? persistentLocalCache()
                : persistentLocalCache({
                    tabManager: persistentMultipleTabManager(),
                  }),
            });
          } catch {
            try {
              return initializeFirestore(app, {
                ignoreUndefinedProperties: true,
                experimentalAutoDetectLongPolling: true,
                localCache: persistentLocalCache(),
              });
            } catch {
              return getFirestore(app);
            }
          }
        }
      )
      .catch((err) => {
        console.warn('Firebase firestore başlatılırken bir sorun oluştu:', err);
        firestorePromise = null;
        return null;
      });
  }
  return firestorePromise;
}

export async function getGoogleAuthProvider(): Promise<GoogleAuthProvider> {
  if (!googleProviderPromise) {
    googleProviderPromise = import('firebase/auth')
      .then(({ GoogleAuthProvider }) => {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        return provider;
      })
      .catch((err) => {
        googleProviderPromise = null;
        throw err;
      });
  }
  return googleProviderPromise;
}
