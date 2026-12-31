import { getFirebaseFirestore } from './firebase';
import {
  db,
  DEFAULT_PATTERNS,
  ensureDefaultShiftTypes,
  type ShiftType,
  type ShiftPattern,
  type ActivePattern,
  type ShiftException,
} from '../db/db';
import { useAppStore } from '../store/useAppStore';
import i18n from '../i18n';

export const LOCAL_MODIFIED_KEY = 'vardiya_last_local_modified';
export const LAST_SYNCED_UID_KEY = 'vardiya_last_synced_uid';

// Tracks signed-in user without importing Firebase Auth SDK for logged-out offline users
let cachedSyncUser: { uid: string; email?: string | null; displayName?: string | null } | null = null;

export function setActiveSyncUser(
  user: { uid: string; email?: string | null; displayName?: string | null } | null
): void {
  cachedSyncUser = user;
}

export function clearLastSyncedUid(): void {
  try {
    localStorage.removeItem(LAST_SYNCED_UID_KEY);
  } catch {}
}

type DataChangedListener = () => void;
const dataChangedListeners = new Set<DataChangedListener>();

export function onLocalDataChanged(cb: DataChangedListener): () => void {
  dataChangedListeners.add(cb);
  return () => dataChangedListeners.delete(cb);
}

function notifyLocalDataChanged() {
  dataChangedListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

let isRestoring = false;

/**
 * Geri yükleme işlemi sırasında otomatik arka plan senkronizasyonunun
 * kısır döngüye girmesini önlemek için durum kontrolü.
 */
export function getIsRestoring(): boolean {
  return isRestoring;
}

/**
 * Yerel veritabanında veya ayarlarda bir değişiklik yapıldığında yerel zaman damgasını günceller.
 */
export function markLocalModified(
  timestamp = new Date().toISOString(),
  notify = true
): string {
  try {
    localStorage.setItem(LOCAL_MODIFIED_KEY, timestamp);
  } catch (e) {
    console.warn('Could not save local modified timestamp:', e);
  }
  if (notify && !isRestoring) {
    notifyLocalDataChanged();
  }
  return timestamp;
}

export function getLocalLastModified(): string | null {
  try {
    return localStorage.getItem(LOCAL_MODIFIED_KEY);
  } catch {
    return null;
  }
}

export interface CloudUserData {
  version: number;
  lastModified: string;
  updatedAt: string;
  email?: string | null;
  displayName?: string | null;
  shiftTypes: ShiftType[];
  patterns: ShiftPattern[];
  activePatterns: ActivePattern[];
  exceptions: ShiftException[];
  appSettings: {
    theme: 'light' | 'dark' | 'system';
    language?: 'tr' | 'en';
    calendarTheme: string;
    shiftDisplayMode: string;
    employmentStartDate: string | null;
    annualLeaveEntitlement: number;
    hasCompletedSetup?: boolean;
    shiftSystemVersion?: number;
  };
}

/**
 * İki cihaz arasındaki istisnaları (izin, rapor vb.) tarihlerine göre kayıpsız birleştirir.
 */
export function mergeExceptions(
  local: ShiftException[],
  cloud: ShiftException[],
  preferCloud = false
): ShiftException[] {
  const map = new Map<string, ShiftException>();
  const first = preferCloud ? local : cloud;
  const second = preferCloud ? cloud : local;
  for (const item of first) {
    if (item && item.date) {
      map.set(item.date, item);
    }
  }
  for (const item of second) {
    if (item && item.date) {
      map.set(item.date, item);
    }
  }
  return Array.from(map.values());
}

/**
 * Özel vardiya şablonlarını kimliklerine göre birleştirir.
 */
export function mergePatterns(
  local: ShiftPattern[],
  cloud: ShiftPattern[],
  preferCloud = false
): ShiftPattern[] {
  const map = new Map<string, ShiftPattern>();
  const first = preferCloud ? local : cloud;
  const second = preferCloud ? cloud : local;
  for (const p of first) {
    if (p && p.id) map.set(p.id, p);
  }
  for (const p of second) {
    if (p && p.id) map.set(p.id, p);
  }
  return Array.from(map.values());
}

/**
 * Vardiya tiplerini kimliklerine göre birleştirir.
 */
export function mergeShiftTypes(
  local: ShiftType[],
  cloud: ShiftType[],
  preferCloud = false
): ShiftType[] {
  const map = new Map<string, ShiftType>();
  const first = preferCloud ? local : cloud;
  const second = preferCloud ? cloud : local;
  for (const st of first) {
    if (st && st.id) map.set(st.id, st);
  }
  for (const st of second) {
    if (st && st.id) map.set(st.id, st);
  }
  return Array.from(map.values());
}

/**
 * Toplu yerel verileri okur ve bir veri nesnesi oluşturur
 */
export async function getLocalBackupData(): Promise<Omit<CloudUserData, 'email' | 'displayName'>> {
  await ensureDefaultShiftTypes();
  const [shiftTypes, patterns, activePatterns, exceptions] = await Promise.all([
    db.shiftTypes.toArray(),
    db.patterns.toArray(),
    db.activePatterns.toArray(),
    db.exceptions.toArray(),
  ]);

  const appState = useAppStore.getState();
  const now = new Date().toISOString();
  const lastMod = getLocalLastModified() || now;

  return {
    version: 1,
    lastModified: lastMod,
    updatedAt: now,
    shiftTypes,
    patterns,
    activePatterns,
    exceptions,
    appSettings: {
      theme: appState.theme,
      language: appState.language,
      calendarTheme: appState.calendarTheme,
      shiftDisplayMode: appState.shiftDisplayMode,
      employmentStartDate: appState.employmentStartDate,
      annualLeaveEntitlement: appState.annualLeaveEntitlement,
      hasCompletedSetup: appState.hasCompletedSetup,
      shiftSystemVersion: appState.shiftSystemVersion,
    },
  };
}

/**
 * Yereldeki tüm verileri Firestore bulutuna yükler
 */
export async function uploadLocalDataToCloud(
  userId: string,
  userProfile?: { email?: string | null; displayName?: string | null }
): Promise<boolean> {
  const firestore = await getFirebaseFirestore();
  if (!firestore) return false;
  const { doc, setDoc } = await import('firebase/firestore');

  const now = new Date().toISOString();
  markLocalModified(now, false);

  const localData = await getLocalBackupData();
  const payload: CloudUserData = {
    ...localData,
    lastModified: now,
    updatedAt: now,
    email: userProfile?.email || null,
    displayName: userProfile?.displayName || null,
  };

  const userDocRef = doc(firestore, 'users', userId);
  await setDoc(userDocRef, payload, { merge: true });
  return true;
}

/**
 * Buluttaki verileri indirip yerel Dexie veritabanına ve Zustand store'a geri yükler
 */
export async function restoreCloudDataToLocal(cloudData: CloudUserData): Promise<boolean> {
  cancelAutoSync();
  isRestoring = true;
  let restored = false;

  try {
    await db.transaction('rw', [db.shiftTypes, db.patterns, db.activePatterns, db.exceptions], async () => {
      // 1. Shift Types
      if (cloudData.shiftTypes && cloudData.shiftTypes.length > 0) {
        await db.shiftTypes.clear();
        await db.shiftTypes.bulkPut(cloudData.shiftTypes);
      }

      // 2. Patterns
      if (cloudData.patterns && cloudData.patterns.length > 0) {
        await db.patterns.clear();
        await db.patterns.bulkPut(cloudData.patterns);
      }

      // 3. Active Patterns
      if (cloudData.activePatterns && cloudData.activePatterns.length > 0) {
        await db.activePatterns.clear();
        await db.activePatterns.bulkPut(cloudData.activePatterns);
      }

      // 4. Exceptions (İzinler, Raporlar, Vardiya Değişiklikleri)
      if (cloudData.exceptions) {
        await db.exceptions.clear();
        if (cloudData.exceptions.length > 0) {
          const byDate = new Map<string, ShiftException>();
          for (const ex of cloudData.exceptions) {
            if (ex && ex.date) {
              byDate.set(ex.date, ex);
            }
          }
          const deduped = Array.from(byDate.values());
          if (deduped.length > 0) {
            await db.exceptions.bulkPut(deduped);
          }
        }
      }
    });

    // 5. Ayarları Zustand store'a tek seferde aktar (isRestoring aktif olduğu için triggerAutoSync tetiklenmez)
    if (cloudData.appSettings) {
      const settingsPatch: Partial<ReturnType<typeof useAppStore.getState>> = {};
      if (cloudData.appSettings.theme) {
        settingsPatch.theme = cloudData.appSettings.theme;
      }
      if (cloudData.appSettings.language === 'tr' || cloudData.appSettings.language === 'en') {
        settingsPatch.language = cloudData.appSettings.language;
        void i18n.changeLanguage(cloudData.appSettings.language);
        if (typeof document !== 'undefined') {
          document.documentElement.lang = cloudData.appSettings.language;
        }
      }
      if (cloudData.appSettings.calendarTheme) {
        settingsPatch.calendarTheme = cloudData.appSettings.calendarTheme as any;
      }
      if (cloudData.appSettings.shiftDisplayMode) {
        settingsPatch.shiftDisplayMode = cloudData.appSettings.shiftDisplayMode as any;
      }
      if (cloudData.appSettings.employmentStartDate !== undefined) {
        settingsPatch.employmentStartDate = cloudData.appSettings.employmentStartDate;
      }
      if (typeof cloudData.appSettings.annualLeaveEntitlement === 'number') {
        settingsPatch.annualLeaveEntitlement = cloudData.appSettings.annualLeaveEntitlement;
      }
      if (cloudData.appSettings.hasCompletedSetup !== undefined) {
        settingsPatch.hasCompletedSetup = cloudData.appSettings.hasCompletedSetup;
      } else if (
        (cloudData.exceptions && cloudData.exceptions.length > 0) ||
        (cloudData.activePatterns && cloudData.activePatterns.length > 0)
      ) {
        settingsPatch.hasCompletedSetup = true;
      }
      if (typeof cloudData.appSettings.shiftSystemVersion === 'number') {
        const localVersion = useAppStore.getState().shiftSystemVersion || 0;
        settingsPatch.shiftSystemVersion = Math.max(
          localVersion,
          cloudData.appSettings.shiftSystemVersion
        );
      }
      if (Object.keys(settingsPatch).length > 0) {
        useAppStore.setState(settingsPatch);
      }
    }

    // Senkronize edilen zaman damgasını yerelde sakla
    const synctimestamp = cloudData.updatedAt || cloudData.lastModified || new Date().toISOString();
    markLocalModified(synctimestamp);

    restored = true;
    return true;
  } finally {
    isRestoring = false;
    if (restored) {
      notifyLocalDataChanged();
    }
  }
}

/**
 * Bulut ve yerel arasındaki akıllı eşitleme (Smart Sync)
 * 1. Bulutta henüz veri yoksa: Yerel verileri buluta yükler.
 * 2. Akıllı Koruma Kalkanı (Smart Guard):
 *    - Eğer yerel cihaz boş/varsayılan durumdaysa (izin yok, varsayılan şablonlar) ve bulutta dolu veri varsa;
 *      yerel cihazdaki zaman damgasına BAKILMAKSIZIN bulut verisi geri yüklenir!
 *      (Böylece yeni cihazda onboarding tıklaması buluttaki izinleri asla silemez!)
 * 3. Akıllı Birleştirme (Smart Merge):
 *    - Her iki tarafta da kayıtlı izinler varsa, iki taraf kayıpsız birleştirilir.
 * 4. Zaman damgası karşılaştırması:
 *    - Tek taraflı güncellemelerde en güncel olan korunur.
 */
let activeSyncPromise: Promise<{
  status: 'uploaded' | 'restored' | 'synced' | 'up_to_date';
  message?: string;
}> | null = null;

export async function smartSync(
  userId: string,
  userProfile?: { email?: string | null; displayName?: string | null }
): Promise<{ status: 'uploaded' | 'restored' | 'synced' | 'up_to_date'; message?: string }> {
  cancelAutoSync();

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    const firestore = await getFirebaseFirestore();
    if (!firestore) {
      return { status: 'up_to_date' as const, message: 'Firebase yapılandırılmamış.' };
    }
    const { doc, getDoc, setDoc } = await import('firebase/firestore');

    const isFirstSyncForUser = (() => {
      try {
        return localStorage.getItem(LAST_SYNCED_UID_KEY) !== userId;
      } catch {
        return true;
      }
    })();

    const markUserSynced = () => {
      try {
        localStorage.setItem(LAST_SYNCED_UID_KEY, userId);
      } catch {}
    };

    await ensureDefaultShiftTypes();

    const userDocRef = doc(firestore, 'users', userId);
    const docSnap = await getDoc(userDocRef);

    // Bulutta henüz veri yoksa doğrudan yerel verileri buluta yükle
    if (!docSnap.exists()) {
      await uploadLocalDataToCloud(userId, userProfile);
      markUserSynced();
      return { status: 'uploaded' as const, message: 'Yerel verileriniz ilk kez buluta kaydedildi.' };
    }

    const cloudData = docSnap.data() as CloudUserData;
    const localModified = getLocalLastModified();
    const cloudModified = cloudData.updatedAt || cloudData.lastModified;

    const [localExceptions, localPatterns, localActivePatterns, localShiftTypes] = await Promise.all([
      db.exceptions.toArray(),
      db.patterns.toArray(),
      db.activePatterns.toArray(),
      db.shiftTypes.toArray(),
    ]);

    const cloudExceptions = cloudData.exceptions || [];
    const cloudPatterns = cloudData.patterns || [];
    const cloudActivePatterns = cloudData.activePatterns || [];
    const cloudShiftTypes = cloudData.shiftTypes || [];

    // Bulutta gerçek kullanıcı verisi var mı?
    const cloudHasRichData =
      cloudExceptions.length > 0 ||
      cloudPatterns.length > DEFAULT_PATTERNS.length ||
      (cloudActivePatterns.length > 0 && cloudActivePatterns[0]?.patternId !== 'pattern-d1') ||
      Boolean(cloudData.appSettings?.employmentStartDate);

    // Yerel cihaz henüz taze/varsayılan kurulum durumunda mı?
    const localIsFreshDefault =
      localExceptions.length === 0 &&
      localPatterns.length <= DEFAULT_PATTERNS.length;

    // --- KRİTİK KORUMA KALKANI (SMART GUARD) ---
    // İlk cihaz girişinde veya kurulum tamamlanmamışken yerel boş ve bulutta veri varsa: bulutu ezme, geri yükle!
    if (localIsFreshDefault && cloudHasRichData && (isFirstSyncForUser || !useAppStore.getState().hasCompletedSetup)) {
      await restoreCloudDataToLocal(cloudData);
      markUserSynced();
      return { status: 'restored' as const, message: 'Buluttaki kayıtlı verileriniz bu cihaza başarıyla aktarıldı.' };
    }

    // --- AKILLI BİRLEŞTİRME (SMART MERGE) ---
    // Yalnızca bu cihazdaki ilk kullanıcı senkronizasyonunda iki taraftaki kayıtları kayıpsız birleştir.
    const bothHaveExceptions = localExceptions.length > 0 && cloudExceptions.length > 0;
    const bothHaveCustomPatterns =
      localPatterns.length > DEFAULT_PATTERNS.length &&
      cloudPatterns.length > DEFAULT_PATTERNS.length;
    if (isFirstSyncForUser && (bothHaveExceptions || bothHaveCustomPatterns)) {
      const localTime = localModified ? new Date(localModified).getTime() : 0;
      const cloudTime = cloudModified ? new Date(cloudModified).getTime() : 0;
      const preferCloudSettings = cloudTime > localTime;

      const mergedExceptions = mergeExceptions(localExceptions, cloudExceptions, preferCloudSettings);
      const mergedPatterns = mergePatterns(localPatterns, cloudPatterns, preferCloudSettings);
      const mergedShiftTypes = mergeShiftTypes(localShiftTypes, cloudShiftTypes, preferCloudSettings);

      const now = new Date().toISOString();
      const mergedData: CloudUserData = {
        version: 1,
        lastModified: now,
        updatedAt: now,
        email: userProfile?.email || cloudData.email || null,
        displayName: userProfile?.displayName || cloudData.displayName || null,
        shiftTypes: mergedShiftTypes,
        patterns: mergedPatterns,
        activePatterns: preferCloudSettings ? (cloudActivePatterns.length > 0 ? cloudActivePatterns : localActivePatterns) : localActivePatterns,
        exceptions: mergedExceptions,
        appSettings: preferCloudSettings ? (cloudData.appSettings || (await getLocalBackupData()).appSettings) : (await getLocalBackupData()).appSettings,
      };

      await restoreCloudDataToLocal(mergedData);
      await setDoc(userDocRef, mergedData, { merge: true });
      markUserSynced();
      return { status: 'synced' as const, message: 'Cihazınızdaki ve buluttaki verileriniz eksiksiz birleştirildi.' };
    }

    // 1. Cihazda yerel değişiklik geçmişi yoksa: Buluttaki verileri cihaza geri yükle
    if (!localModified) {
      const cloudHasContent =
        cloudActivePatterns.length > 0 ||
        cloudExceptions.length > 0 ||
        Boolean(cloudData.appSettings);

      if (cloudHasContent) {
        await restoreCloudDataToLocal(cloudData);
        markUserSynced();
        return { status: 'restored' as const, message: 'Buluttaki verileriniz bu cihaza başarıyla geri yüklendi.' };
      }
    }

    // 2. Zaman damgası karşılaştırması:
    const localTime = localModified ? new Date(localModified).getTime() : 0;
    const cloudTime = cloudModified ? new Date(cloudModified).getTime() : 0;

    // Buluttaki veri yerelden belirgin şekilde daha yeniyse (> 2 saniye fark)
    if (cloudTime > localTime + 2000) {
      await restoreCloudDataToLocal(cloudData);
      markUserSynced();
      return { status: 'restored' as const, message: 'Buluttaki güncel verileriniz bu cihaza aktarıldı.' };
    }

    // Aynı cihaz tekrar eşitleniyorsa ve yerel daha yeni değilse gereksiz yazma yapma
    if (!isFirstSyncForUser && localTime <= cloudTime) {
      markUserSynced();
      return { status: 'up_to_date' as const, message: 'Verileriniz güncel.' };
    }

    // Yereldeki veri daha güncel (veya ilk senkronizasyonda eşit) ise yereli buluta aktar
    await uploadLocalDataToCloud(userId, userProfile);
    markUserSynced();
    return { status: 'uploaded' as const, message: 'Verileriniz bulut ile eşitlendi.' };
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

// Otomatik senkronizasyon için gecikmeli kuyruk (Debounce Sync)
let autoSyncTimeout: any = null;

export function cancelAutoSync() {
  if (autoSyncTimeout) {
    clearTimeout(autoSyncTimeout);
    autoSyncTimeout = null;
  }
}

export function scheduleAutoSync(
  userId: string,
  userProfile?: { email?: string | null; displayName?: string | null },
  delayMs = 2000
) {
  cancelAutoSync();

  autoSyncTimeout = setTimeout(async () => {
    try {
      if (isRestoring) return;
      await uploadLocalDataToCloud(userId, userProfile);
      console.log('Otomatik bulut senkronizasyonu tamamlandı.');
    } catch (err) {
      console.warn('Otomatik senkronizasyon başarısız oldu:', err);
    }
  }, delayMs);
}

/**
 * Oturum açmış kullanıcı varsa veri değişikliklerinde (ekip, tema, izin vb.)
 * otomatik arka plan eşitlemesini sessizce tetikler.
 */
export function triggerAutoSync(delayMs = 1500, notifyWidget = true) {
  if (isRestoring) return;
  markLocalModified(new Date().toISOString(), notifyWidget);
  if (!cachedSyncUser) return;
  scheduleAutoSync(
    cachedSyncUser.uid,
    {
      email: cachedSyncUser.email,
      displayName: cachedSyncUser.displayName,
    },
    delayMs
  );
}
