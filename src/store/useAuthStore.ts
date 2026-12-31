import { create } from 'zustand';
import type { User } from 'firebase/auth';
import {
  getFirebaseAuth,
  getFirebaseFirestore,
  getGoogleAuthProvider,
  isFirebaseConfigured,
} from '../services/firebase';
import { isNativeApp } from '../utils/platform';
import { db, ensureDefaultPatterns, ensureDefaultShiftTypes } from '../db/db';
import { useAppStore } from './useAppStore';
import {
  smartSync,
  uploadLocalDataToCloud,
  restoreCloudDataToLocal,
  cancelAutoSync,
  clearLastSyncedUid,
  setActiveSyncUser,
  LAST_SYNCED_UID_KEY,
  LOCAL_MODIFIED_KEY,
  type CloudUserData,
} from '../services/syncService';

export type AuthModalView = 'login' | 'register' | 'forgot_password';
export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface AuthState {
  user: User | null;
  loading: boolean;
  isConfigured: boolean;
  syncStatus: SyncStatus;
  syncMessage: string | null;
  lastSyncedAt: string | null;

  // Modal State
  isAuthModalOpen: boolean;
  authModalView: AuthModalView;
  openAuthModal: (view?: AuthModalView) => void;
  closeAuthModal: () => void;
  setAuthModalView: (view: AuthModalView) => void;

  // Lifecycle
  initAuth: () => Promise<void>;

  // Auth Actions
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, name?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;

  // Sync Actions
  syncNow: () => Promise<void>;
  restoreNow: () => Promise<void>;
}

export const getTurkishAuthError = (errorCode: string): string => {
  switch (errorCode) {
    case 'auth/unauthorized-domain':
      return 'Bu alan adı veya IP adresi Firebase tarafından henüz yetkilendirilmemiş. Firebase Console > Authentication > Settings > Authorized domains (Yetkili alan adları) bölümüne bu adresi (örn. shift-assist-ruby.vercel.app) eklemelisiniz.';
    case 'auth/popup-blocked':
      return 'Tarayıcınız açılır pencereyi engelledi. Lütfen pop-up pencerelere izin verin.';
    case 'auth/operation-not-allowed':
      return 'Bu giriş yöntemi Firebase Console üzerinde henüz etkinleştirilmemiş (Authentication > Sign-in method kontrol edin).';
    case 'auth/invalid-email':
      return 'Geçerli bir e-posta adresi giriniz.';
    case 'auth/user-disabled':
      return 'Bu hesap devre dışı bırakılmıştır.';
    case 'auth/user-not-found':
      return 'Bu e-posta adresine ait bir hesap bulunamadı. Hesabınız yoksa lütfen aşağıdaki "Hemen Ücretsiz Kayıt Olun" bağlantısını kullanın.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'E-posta veya şifre hatalı. (Henüz hesabınız yoksa lütfen aşağıdaki "Hemen Ücretsiz Kayıt Olun" seçeneğini kullanın).';
    case 'auth/email-already-in-use':
      return 'Bu e-posta adresiyle kayıtlı bir hesap zaten var. Lütfen "Giriş Yap" seçeneğini kullanın.';
    case 'auth/weak-password':
      return 'Şifre çok zayıf. En az 6 karakter olmalıdır.';
    case 'auth/popup-closed-by-user':
      return 'Google giriş penceresi kapatıldı.';
    case 'auth/network-request-failed':
      return 'İnternet bağlantınızı kontrol edin.';
    case 'auth/too-many-requests':
      return 'Çok fazla başarısız deneme yapıldı. Lütfen biraz sonra tekrar deneyin.';
    default: {
      const normalized = (errorCode || '').toLowerCase();
      if (
        normalized.includes('12501') ||
        normalized.includes('canceled') ||
        normalized.includes('cancelled')
      ) {
        return 'Google girişi iptal edildi.';
      }
      if (
        normalized.includes('10:') ||
        normalized.includes('developer_error') ||
        normalized.includes('12500') ||
        normalized.includes('default_web_client_id')
      ) {
        return 'Android Google Giriş yapılandırması (SHA-1) Firebase Console üzerinde henüz eksik. Şimdilik E-posta / Şifre ile giriş yapabilirsiniz.';
      }
      return errorCode
        ? `İşlem hatası [${errorCode}]. Lütfen tekrar deneyin.`
        : 'İşlem sırasında bir hata oluştu. Lütfen tekrar deneyin.';
    }
  }
};

export const useAuthStore = create<AuthState>((set, get) => {
  const configured = isFirebaseConfigured();
  let isManualAuthInProgress = false;
  let initAuthPromise: Promise<void> | null = null;

  const initAuth = async (): Promise<void> => {
    if (!configured) {
      set({ loading: false });
      return;
    }
    if (initAuthPromise) return initAuthPromise;

    initAuthPromise = (async () => {
      const [auth, { getRedirectResult, onAuthStateChanged }] = await Promise.all([
        getFirebaseAuth(),
        import('firebase/auth'),
      ]);

      if (!auth) {
        set({ loading: false });
        initAuthPromise = null;
        return;
      }

      if (!isNativeApp()) {
        getRedirectResult(auth).catch((err) => {
          if (err?.code !== 'auth/operation-not-supported-in-this-environment') {
            console.warn('Redirect auth result error:', err);
          }
        });
      }

      onAuthStateChanged(auth, async (currentUser) => {
        setActiveSyncUser(
          currentUser
            ? {
                uid: currentUser.uid,
                email: currentUser.email,
                displayName: currentUser.displayName,
              }
            : null
        );
        set({ user: currentUser, loading: false });

        if (currentUser) {
          if (isManualAuthInProgress) return;
          set({ syncStatus: 'syncing', syncMessage: 'Veriler eşitleniyor...' });
          try {
            const res = await smartSync(currentUser.uid, {
              email: currentUser.email,
              displayName: currentUser.displayName,
            });
            set({
              syncStatus: 'synced',
              syncMessage: res.message || 'Senkronize edildi',
              lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit',
              }),
            });
          } catch (err: any) {
            console.error('İlk eşitleme hatası:', err);
            set({ syncStatus: 'error', syncMessage: 'Eşitleme yapılamadı' });
          }
        } else {
          set({ syncStatus: 'idle', syncMessage: null, lastSyncedAt: null });
        }
      });
    })().catch((err) => {
      console.warn('Auth başlatılırken bir sorun oluştu:', err);
      initAuthPromise = null;
      set({ loading: false });
    });

    return initAuthPromise;
  };

  return {
    user: null,
    loading: configured,
    isConfigured: configured,
    syncStatus: 'idle',
    syncMessage: null,
    lastSyncedAt: null,

    isAuthModalOpen: false,
    authModalView: 'login',

    openAuthModal: (view = 'login') => set({ isAuthModalOpen: true, authModalView: view }),
    closeAuthModal: () => set({ isAuthModalOpen: false }),
    setAuthModalView: (authModalView) => set({ authModalView }),

    initAuth,

    loginWithGoogle: async () => {
      if (!configured) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }
      await initAuth();
      const [auth, { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect }] =
        await Promise.all([getFirebaseAuth(), import('firebase/auth')]);
      if (!auth) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }

      isManualAuthInProgress = true;
      try {
        if (isNativeApp()) {
          try {
            const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
            const nativeRes = await FirebaseAuthentication.signInWithGoogle();
            const idToken = nativeRes.credential?.idToken;
            if (!idToken) {
              throw new Error('Google kimlik doğrulama belirteci alınamadı.');
            }
            const credential = GoogleAuthProvider.credential(idToken);
            const result = await signInWithCredential(auth, credential);
            const user = result.user;
            setActiveSyncUser({
              uid: user.uid,
              email: user.email,
              displayName: user.displayName,
            });
            set({
              user,
              loading: false,
              isAuthModalOpen: false,
              syncStatus: 'syncing',
              syncMessage: 'Veriler eşitleniyor...',
            });

            try {
              const res = await smartSync(user.uid, {
                email: user.email,
                displayName: user.displayName,
              });
              set({
                syncStatus: 'synced',
                syncMessage: res.message || 'Senkronize edildi',
                lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              });
            } catch (syncErr) {
              console.warn('Post-login smartSync failed:', syncErr);
              set({
                syncStatus: 'error',
                syncMessage: 'Giriş yapıldı ancak eşitleme başarısız oldu.',
              });
            }
            return;
          } catch (error: any) {
            console.error('Native Google login error:', error);
            const rawCode = error?.code || error?.message || '';
            throw new Error(getTurkishAuthError(String(rawCode)));
          }
        }

        const googleProvider = await getGoogleAuthProvider();
        try {
          const result = await signInWithPopup(auth, googleProvider);
          const user = result.user;
          setActiveSyncUser({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
          });
          set({
            user,
            loading: false,
            isAuthModalOpen: false,
            syncStatus: 'syncing',
            syncMessage: 'Veriler eşitleniyor...',
          });

          try {
            const res = await smartSync(user.uid, {
              email: user.email,
              displayName: user.displayName,
            });
            set({
              syncStatus: 'synced',
              syncMessage: res.message || 'Senkronize edildi',
              lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit',
              }),
            });
          } catch (syncErr) {
            console.warn('Post-login smartSync failed:', syncErr);
            set({
              syncStatus: 'error',
              syncMessage: 'Giriş yapıldı ancak eşitleme başarısız oldu.',
            });
          }
        } catch (error: any) {
          console.error('Google login error:', error);
          if (error.code === 'auth/popup-blocked') {
            try {
              await signInWithRedirect(auth, googleProvider);
              return;
            } catch (redErr: any) {
              throw new Error(getTurkishAuthError(redErr.code || ''));
            }
          }
          throw new Error(getTurkishAuthError(error.code || ''));
        }
      } finally {
        isManualAuthInProgress = false;
      }
    },

    loginWithEmail: async (email: string, pass: string) => {
      if (!configured) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }
      await initAuth();
      const [auth, { signInWithEmailAndPassword }] = await Promise.all([
        getFirebaseAuth(),
        import('firebase/auth'),
      ]);
      if (!auth) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }

      isManualAuthInProgress = true;
      try {
        const result = await signInWithEmailAndPassword(auth, email, pass);
        const user = result.user;
        setActiveSyncUser({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
        });
        set({
          user,
          loading: false,
          isAuthModalOpen: false,
          syncStatus: 'syncing',
          syncMessage: 'Veriler eşitleniyor...',
        });

        try {
          const res = await smartSync(user.uid, {
            email: user.email,
            displayName: user.displayName,
          });
          set({
            syncStatus: 'synced',
            syncMessage: res.message || 'Senkronize edildi',
            lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          });
        } catch (syncErr) {
          console.warn('Post-login smartSync failed:', syncErr);
          set({
            syncStatus: 'error',
            syncMessage: 'Giriş yapıldı ancak eşitleme başarısız oldu.',
          });
        }
      } catch (error: any) {
        throw new Error(getTurkishAuthError(error.code || ''));
      } finally {
        isManualAuthInProgress = false;
      }
    },

    registerWithEmail: async (email: string, pass: string, name?: string) => {
      if (!configured) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }
      await initAuth();
      const [auth, { createUserWithEmailAndPassword, updateProfile }] = await Promise.all([
        getFirebaseAuth(),
        import('firebase/auth'),
      ]);
      if (!auth) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }

      isManualAuthInProgress = true;
      try {
        const result = await createUserWithEmailAndPassword(auth, email, pass);
        const user = result.user;

        if (name && name.trim()) {
          await updateProfile(user, { displayName: name.trim() });
        }

        setActiveSyncUser({
          uid: user.uid,
          email: user.email,
          displayName: name || user.displayName,
        });
        set({
          user,
          loading: false,
          isAuthModalOpen: false,
          syncStatus: 'syncing',
          syncMessage: 'Veriler buluta aktarılıyor...',
        });

        try {
          await uploadLocalDataToCloud(user.uid, {
            email: user.email,
            displayName: name || user.displayName,
          });
          try {
            localStorage.setItem(LAST_SYNCED_UID_KEY, user.uid);
          } catch {
            // ignore storage errors
          }
          set({
            syncStatus: 'synced',
            syncMessage: 'Tüm verileriniz yeni hesabınıza yedeklendi.',
            lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          });
        } catch (syncErr) {
          console.warn('Initial upload after registration failed:', syncErr);
          set({
            syncStatus: 'error',
            syncMessage: 'Hesap oluşturuldu ancak bulut yedeklemesi başarısız oldu.',
          });
        }
      } catch (error: any) {
        throw new Error(getTurkishAuthError(error.code || ''));
      } finally {
        isManualAuthInProgress = false;
      }
    },

    resetPassword: async (email: string) => {
      if (!configured) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }
      await initAuth();
      const [auth, { sendPasswordResetEmail }] = await Promise.all([
        getFirebaseAuth(),
        import('firebase/auth'),
      ]);
      if (!auth) {
        throw new Error('Firebase henüz yapılandırılmamış. Lütfen .env dosyasını kontrol edin.');
      }
      try {
        await sendPasswordResetEmail(auth, email);
      } catch (error: any) {
        throw new Error(getTurkishAuthError(error.code || ''));
      }
    },

    logout: async () => {
      cancelAutoSync();
      clearLastSyncedUid();
      setActiveSyncUser(null);
      if (configured) {
        await initAuth();
        const [auth, { signOut }] = await Promise.all([
          getFirebaseAuth(),
          import('firebase/auth'),
        ]);
        if (auth) {
          await signOut(auth);
        }
      }
      try {
        await db.transaction(
          'rw',
          [db.exceptions, db.patterns, db.activePatterns, db.shiftTypes],
          async () => {
            await db.exceptions.clear();
            await db.activePatterns.clear();
            await db.patterns.clear();
            await db.shiftTypes.clear();
          }
        );
        localStorage.removeItem(LOCAL_MODIFIED_KEY);
        await ensureDefaultShiftTypes();
        await ensureDefaultPatterns();
        useAppStore.setState({
          employmentStartDate: null,
          annualLeaveEntitlement: 14,
          hasCompletedSetup: false,
        });
      } catch (clearErr) {
        console.warn('Could not fully clear local data on logout:', clearErr);
      }
      set({
        user: null,
        syncStatus: 'idle',
        syncMessage: null,
        lastSyncedAt: null,
      });
    },

    syncNow: async () => {
      await initAuth();
      const user = get().user;
      if (!user) return;

      set({ syncStatus: 'syncing', syncMessage: 'Buluta yedekleniyor...' });
      try {
        await uploadLocalDataToCloud(user.uid, {
          email: user.email,
          displayName: user.displayName,
        });
        set({
          syncStatus: 'synced',
          syncMessage: 'Bulut yedeği güncellendi',
          lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
      } catch (err) {
        console.error('Manuel eşitleme hatası:', err);
        set({ syncStatus: 'error', syncMessage: 'Yedekleme başarısız oldu' });
      }
    },

    restoreNow: async () => {
      await initAuth();
      const user = get().user;
      if (!user) return;
      const [firestore, { doc, getDoc }] = await Promise.all([
        getFirebaseFirestore(),
        import('firebase/firestore'),
      ]);
      if (!firestore) return;

      set({ syncStatus: 'syncing', syncMessage: 'Buluttan geri yükleniyor...' });
      try {
        const userDocRef = doc(firestore, 'users', user.uid);
        const docSnap = await getDoc(userDocRef);
        if (docSnap.exists()) {
          await restoreCloudDataToLocal(docSnap.data() as CloudUserData);
          set({
            syncStatus: 'synced',
            syncMessage: 'Bulut verileri başarıyla geri yüklendi',
            lastSyncedAt: new Date().toLocaleTimeString('tr-TR', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          });
        } else {
          set({ syncStatus: 'error', syncMessage: 'Bulutta kayıtlı veri bulunamadı' });
        }
      } catch (err) {
        console.error('Geri yükleme hatası:', err);
        set({ syncStatus: 'error', syncMessage: 'Geri yükleme başarısız' });
      }
    },
  };
});
