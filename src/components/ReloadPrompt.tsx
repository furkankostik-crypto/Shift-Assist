import { useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { X } from 'lucide-react';
import { notifyUpdateAvailable } from '../utils/useUpdateCheck';

const UPDATE_CHECK_COOLDOWN_MS = 60 * 1000;

function ReloadPrompt() {
  const [swRegistration, setSwRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const lastUpdateCheckRef = useRef<number>(0);

  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(r) {
      if (r) {
        lastUpdateCheckRef.current = Date.now();
        setSwRegistration(r);
      }
    },
    onRegisterError(error) {
      console.warn('SW registration error', error);
    },
  });

  useEffect(() => {
    if (!swRegistration) return;
    const triggerCheck = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastUpdateCheckRef.current < UPDATE_CHECK_COOLDOWN_MS) return;
      lastUpdateCheckRef.current = now;
      swRegistration.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', triggerCheck);
    window.addEventListener('focus', triggerCheck);
    return () => {
      document.removeEventListener('visibilitychange', triggerCheck);
      window.removeEventListener('focus', triggerCheck);
    };
  }, [swRegistration]);

  useEffect(() => {
    if (needRefresh) {
      notifyUpdateAvailable();
    }
  }, [needRefresh]);

  const close = () => {
    setOfflineReady(false);
    setNeedRefresh(false);
  };

  if (!offlineReady && !needRefresh) return null;

  return (
    <div className="fixed top-[calc(0.65rem+var(--sat))] left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-auto sm:min-w-[360px] sm:max-w-lg z-50 animate-in fade-in slide-in-from-top-3">
      <div className="bg-card/95 dark:bg-slate-900/95 backdrop-blur-sm border border-primary-300/70 dark:border-primary-700/70 shadow-xl rounded-2xl px-3.5 py-2 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              needRefresh ? 'bg-primary-500 ring-4 ring-primary-500/20' : 'bg-emerald-500'
            }`}
          />
          <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-slate-100 truncate">
            {offlineReady ? 'Çevrimdışı kullanıma hazır' : 'Yeni sürüm hazır'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {needRefresh && (
            <button
              type="button"
              className="px-3 py-1.5 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-extrabold transition-colors cursor-pointer active:scale-95"
              onClick={() => updateServiceWorker(true)}
            >
              Yenile
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="Kapat"
            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default ReloadPrompt;
