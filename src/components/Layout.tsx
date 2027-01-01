import { useEffect, useRef, lazy, Suspense } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2 } from 'lucide-react';
import { useAppStore, CURRENT_SHIFT_SYSTEM_VERSION } from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import { isNativeApp } from '../utils/platform';
import { popAndRunBackHandler } from '../utils/backButton';
import { getPwaState, closePwaInstallGuide, usePwa } from '../utils/pwa';
import { initNativeWidgetSyncListener, setNativeSystemBars } from '../services/nativeBridge';
import ReloadPrompt from './ReloadPrompt';
import FloatingNavMenu from './FloatingNavMenu';
import { PwaInstallPrompt } from './PwaInstallPrompt';
import { IosInstallBanner } from './IosInstallBanner';
import { InstallGateScreen } from './InstallGateScreen';
import ConfirmDialog from './ConfirmDialog';

const OnboardingWizard = lazy(() =>
  import('./OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const AuthModal = lazy(() =>
  import('./AuthModal').then((m) => ({ default: m.AuthModal }))
);
const LeavePlanningModal = lazy(() =>
  import('./LeavePlanningModal').then((m) => ({ default: m.LeavePlanningModal }))
);
const FlightDutyModal = lazy(() =>
  import('./FlightDutyModal').then((m) => ({ default: m.FlightDutyModal }))
);
const VersionUpdateModal = lazy(() =>
  import('./VersionUpdateModal').then((m) => ({ default: m.VersionUpdateModal }))
);
const QuickTeamSelectorSheet = lazy(() =>
  import('./QuickTeamSelectorSheet').then((m) => ({ default: m.QuickTeamSelectorSheet }))
);

const GlobalToast = () => {
  const globalToastMessage = useAppStore((s) => s.globalToastMessage);
  return (
    <AnimatePresence>
      {globalToastMessage && (
        <motion.div
          initial={{ opacity: 0, y: -20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -20, scale: 0.95 }}
          className="fixed top-[calc(0.75rem+var(--sat))] left-1/2 -translate-x-1/2 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-2xl shadow-xl border border-slate-800 dark:border-slate-200 flex items-center space-x-2 text-xs sm:text-sm font-bold pointer-events-none"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{globalToastMessage}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const Layout = () => {
  const { isStandalone } = usePwa();
  const theme = useAppStore((state) => state.theme);
  const hasCompletedSetup = useAppStore((state) => state.hasCompletedSetup);
  const shiftSystemVersion = useAppStore((state) => state.shiftSystemVersion);
  const setShiftSystemVersion = useAppStore((state) => state.setShiftSystemVersion);
  const showGlobalToast = useAppStore((state) => state.showGlobalToast);
  const isSetupModalOpen = useAppStore((state) => state.isSetupModalOpen);
  const isLeavePlanningOpen = useAppStore((state) => state.isLeavePlanningOpen);
  const isLeavePlanningMinimized = useAppStore((state) => state.isLeavePlanningMinimized);
  const isFlightDutyModalOpen = useAppStore((state) => state.isFlightDutyModalOpen);
  const isUpdateModalOpen = useAppStore((state) => state.isUpdateModalOpen);
  const needsShiftMigration = hasCompletedSetup && shiftSystemVersion < CURRENT_SHIFT_SYSTEM_VERSION;
  const isAuthModalOpen = useAuthStore((state) => state.isAuthModalOpen);
  const location = useLocation();
  const navigate = useNavigate();
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;
  const isCalendarPage = location.pathname === '/';

  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => {
        void useAuthStore.getState().initAuth();
      });
      return () => {
        win.cancelIdleCallback?.(id);
      };
    }
    const timer = window.setTimeout(() => {
      void useAuthStore.getState().initAuth();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const root = window.document.documentElement;

    const applyTheme = () => {
      root.classList.remove('light', 'dark');
      const isDark =
        theme === 'dark' ||
        (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

      root.classList.add(isDark ? 'dark' : 'light');
      root.style.colorScheme = isDark ? 'dark' : 'light';

      const themeColor = isDark ? '#0f172a' : '#f8fafc';
      const metas = document.querySelectorAll('meta[name="theme-color"]');
      if (metas.length > 0) {
        metas.forEach((meta) => meta.setAttribute('content', themeColor));
      } else {
        const meta = document.createElement('meta');
        meta.setAttribute('name', 'theme-color');
        meta.setAttribute('content', themeColor);
        document.head.appendChild(meta);
      }

      void setNativeSystemBars(isDark);
    };

    applyTheme();

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => applyTheme();
      mediaQuery.addEventListener('change', listener);
      return () => mediaQuery.removeEventListener('change', listener);
    }
  }, [theme]);

  useEffect(() => {
    return initNativeWidgetSyncListener();
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;

    let disposed = false;
    let listenerHandle: PluginListenerHandle | null = null;

    App.addListener('backButton', () => {
      if (popAndRunBackHandler()) return;

      const appState = useAppStore.getState();
      if (appState.isUpdateModalOpen) {
        appState.setIsUpdateModalOpen(false);
        return;
      }
      if (getPwaState().isInstallGuideOpen) {
        closePwaInstallGuide();
        return;
      }
      if (useAuthStore.getState().isAuthModalOpen) {
        useAuthStore.getState().closeAuthModal();
        return;
      }
      if (appState.isSetupModalOpen && appState.hasCompletedSetup) {
        appState.setIsSetupModalOpen(false);
        return;
      }
      if (appState.isFlightDutyModalOpen) {
        appState.closeFlightDutyModal();
        return;
      }
      if (appState.isLeavePlanningOpen && !appState.isLeavePlanningMinimized) {
        appState.closeLeavePlanning();
        return;
      }
      if (pathnameRef.current === '/' && appState.isDayDetailOpen) {
        appState.setIsDayDetailOpen(false);
        return;
      }
      if (pathnameRef.current === '/' && (appState.leavePreview || appState.holidayHighlight)) {
        appState.clearLeavePreview();
        appState.clearHolidayHighlight();
        return;
      }
      if (pathnameRef.current !== '/') {
        navigate('/');
        return;
      }
      void App.minimizeApp();
    })
      .then((handle) => {
        if (disposed) {
          void handle.remove();
        } else {
          listenerHandle = handle;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (listenerHandle) {
        void listenerHandle.remove();
      }
    };
  }, [navigate]);

  if (!isNativeApp() && !isStandalone) {
    return <InstallGateScreen />;
  }

  return (
    <div className="flex flex-col h-[100dvh] bg-background text-foreground overflow-hidden pt-[var(--sat)] pl-[var(--sal)] pr-[var(--sar)]">
      {/* Main Content Area: Maximum full-screen height for calendar and views */}
      <main
        className={`flex-1 ${
          isCalendarPage ? 'overflow-hidden' : 'overflow-y-auto'
        } overflow-x-hidden overscroll-y-none`}
        style={{ overscrollBehaviorY: 'none' }}
      >
        <div
          className={`w-full ${
            isCalendarPage ? 'max-w-3xl lg:max-w-6xl' : 'max-w-3xl'
          } mx-auto h-full flex flex-col min-w-0`}
        >
          <Outlet />
        </div>
      </main>

      {!isNativeApp() && <ReloadPrompt />}
      {(!hasCompletedSetup || isSetupModalOpen) && (
        <Suspense fallback={null}>
          <OnboardingWizard />
        </Suspense>
      )}
      {needsShiftMigration && !isSetupModalOpen && (
        <Suspense fallback={null}>
          <QuickTeamSelectorSheet
            isOpen={true}
            migrationMode={true}
            onClose={() => {}}
            onConfirmMigration={() => {
              setShiftSystemVersion(CURRENT_SHIFT_SYSTEM_VERSION);
              showGlobalToast('Yeni ekip seçiminiz kaydedildi.');
            }}
          />
        </Suspense>
      )}
      {isAuthModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}

      {/* Persistent Global Leave Planning Wizard Modal (rendered on demand) */}
      {isLeavePlanningOpen && !isLeavePlanningMinimized && (
        <Suspense fallback={null}>
          <LeavePlanningModal />
        </Suspense>
      )}

      {/* Global Flight Duty Entry Modal */}
      {isFlightDutyModalOpen && (
        <Suspense fallback={null}>
          <FlightDutyModal />
        </Suspense>
      )}

      {/* Global PWA Mobile Installation Guide */}
      {!isNativeApp() && <PwaInstallPrompt />}

      {/* Floating Apple iOS Installation Hint Banner */}
      {!isNativeApp() && <IosInstallBanner />}

      {/* Global App Version & Update Modal */}
      {isUpdateModalOpen && (
        <Suspense fallback={null}>
          <VersionUpdateModal />
        </Suspense>
      )}

      {/* Global Toast Notification */}
      <GlobalToast />

      {/* Global In-App Confirmation Dialog */}
      <ConfirmDialog />

      {/* Floating Action Burger / Speed-Dial Menu */}
      <FloatingNavMenu />
    </div>
  );
};

export default Layout;

