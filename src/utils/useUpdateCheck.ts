import { useState, useEffect, useCallback } from 'react';
import {
  APP_VERSION,
  STORAGE_KEY_LAST_CHECK,
  compareVersions,
  fetchRemoteVersion,
  triggerServiceWorkerUpdate,
  forceAppReload,
  CURRENT_RELEASE_HIGHLIGHTS,
} from './version';
import { isNativeAndroid, APK_DOWNLOAD_URL, REMOTE_WEB_ORIGIN } from './platform';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'offline'
  | 'error';

export interface UpdateCheckResult {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string;
  lastCheckedTime: number | null;
  newFeatures: string[];
  errorMessage: string | null;
  checkForUpdates: (manual?: boolean) => Promise<void>;
  applyUpdate: () => Promise<void>;
}

// Global update listeners so all components stay in sync
type Listener = () => void;
const listeners = new Set<Listener>();

let globalStatus: UpdateStatus = 'idle';
let globalLatestVersion: string = APP_VERSION;
let globalNewFeatures: string[] = CURRENT_RELEASE_HIGHLIGHTS;
let globalErrorMessage: string | null = null;
let globalApkUrl: string | null = null;
let globalLastCheckedTime: number | null = (() => {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_LAST_CHECK);
      return saved ? parseInt(saved, 10) : null;
    } catch {
      return null;
    }
  }
  return null;
})();

function notify() {
  listeners.forEach((l) => l());
}

export function notifyUpdateAvailable(newVersion?: string) {
  globalStatus = 'update-available';
  if (newVersion) {
    globalLatestVersion = newVersion;
  }
  notify();
}

// Register a single global online listener instead of per-component listeners
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (globalStatus === 'offline') {
      globalStatus = 'idle';
      notify();
    }
  });
}

export function useUpdateCheck(): UpdateCheckResult {
  const [, setTick] = useState(0);

  useEffect(() => {
    const handleUpdate = () => setTick((t) => t + 1);
    listeners.add(handleUpdate);
    return () => {
      listeners.delete(handleUpdate);
    };
  }, []);

  const checkForUpdates = useCallback(async (manual: boolean = true) => {
    if (typeof window === 'undefined') return;

    globalStatus = 'checking';
    globalErrorMessage = null;
    notify();

    // Minimum delay for better UI perception if manually triggered
    const delayPromise = manual ? new Promise((r) => setTimeout(r, 650)) : Promise.resolve();

    try {
      const isAndroidNative = isNativeAndroid();

      // 1. Check Service Worker for updates (skip on native Android)
      const swHasUpdate = isAndroidNative ? false : await triggerServiceWorkerUpdate();

      // 2. Fetch remote version.json (also acts as real connectivity check on mobile data-saver modes)
      const remoteInfo = await fetchRemoteVersion();

      await delayPromise;

      if (!remoteInfo && !swHasUpdate) {
        if (!navigator.onLine) {
          globalStatus = 'offline';
          globalErrorMessage = 'İnternet bağlantısı yok. Güncellemeler denetlenemedi.';
        } else {
          globalStatus = 'error';
          globalErrorMessage =
            'Güncelleme sunucusuna ulaşılamadı. Mobil veri kısıtlaması veya bağlantı sorunu olabilir.';
        }
        return;
      }

      const now = Date.now();
      globalLastCheckedTime = now;
      try {
        localStorage.setItem(STORAGE_KEY_LAST_CHECK, String(now));
      } catch {}

      let isNewerAvailable = false;
      let targetVersion = APP_VERSION;

      if (isAndroidNative) {
        if (remoteInfo?.apkUrl) {
          globalApkUrl = remoteInfo.apkUrl;
        }
        const remoteApkVersion = remoteInfo?.apkVersion || remoteInfo?.version;
        if (remoteApkVersion) {
          targetVersion = remoteApkVersion;
          if (compareVersions(remoteApkVersion, APP_VERSION) > 0) {
            isNewerAvailable = true;
            if (remoteInfo.features && remoteInfo.features.length > 0) {
              globalNewFeatures = remoteInfo.features;
            }
          }
        }
      } else {
        if (remoteInfo?.version) {
          targetVersion = remoteInfo.version;
          if (compareVersions(remoteInfo.version, APP_VERSION) > 0) {
            isNewerAvailable = true;
            if (remoteInfo.features && remoteInfo.features.length > 0) {
              globalNewFeatures = remoteInfo.features;
            }
          }
        }

        if (swHasUpdate) {
          isNewerAvailable = true;
        }
      }

      globalLatestVersion = targetVersion;

      if (isNewerAvailable) {
        globalStatus = 'update-available';
      } else {
        globalStatus = 'up-to-date';
      }
    } catch (err: any) {
      console.error('[useUpdateCheck] Error checking for updates:', err);
      globalStatus = 'error';
      globalErrorMessage = err?.message || 'Güncellemeler denetlenirken bir sorun oluştu.';
    } finally {
      notify();
    }
  }, []);

  const applyUpdate = useCallback(async () => {
    if (isNativeAndroid()) {
      const rawUrl = globalApkUrl || APK_DOWNLOAD_URL;
      const url = rawUrl.startsWith('/') ? `${REMOTE_WEB_ORIGIN}${rawUrl}` : rawUrl;
      window.open(url, '_blank');
      return;
    }
    await forceAppReload();
  }, []);

  return {
    status: globalStatus,
    currentVersion: APP_VERSION,
    latestVersion: globalLatestVersion,
    lastCheckedTime: globalLastCheckedTime,
    newFeatures: globalNewFeatures,
    errorMessage: globalErrorMessage,
    checkForUpdates,
    applyUpdate,
  };
}
