import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import {
  Moon,
  Sun,
  Monitor,
  CheckCircle2,
  Upload,
  Download,
  FileJson,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Smartphone,
  RefreshCw,
  Cloud,
  User as UserIcon,
  LogOut,
  LogIn,
  ShieldCheck,
  CalendarPlus,
  AlarmClock,
  Vibrate,
  LayoutGrid,
} from 'lucide-react';
import { Link } from 'react-router-dom';

import { db } from '../db/db';
import {
  getLocalBackupData,
  restoreCloudDataToLocal,
  markLocalModified,
  uploadLocalDataToCloud,
  type CloudUserData,
} from '../services/syncService';
import { shareOrDownloadFile, syncAndroidWidgetSnapshot } from '../services/nativeBridge';
import { generateScheduleIcs, type IcsExportRange } from '../utils/icsExport';
import { usePwa } from '../utils/pwa';
import { isNativeApp, isNativeAndroid } from '../utils/platform';
import { APP_VERSION, APP_BUILD_DATE } from '../utils/version';
import { useUpdateCheck } from '../utils/useUpdateCheck';

const SettingsPage = () => {
  const { t } = useTranslation();
  const {
    theme,
    setTheme,
    language,
    setLanguage,
    setIsSetupModalOpen,
    setIsUpdateModalOpen,
    alarmLeadMinutes,
    setAlarmLeadMinutes,
    hapticsEnabled,
    setHapticsEnabled,
    employmentStartDate,
    setEmploymentStartDate,
    annualLeaveEntitlement,
    setAnnualLeaveEntitlement,
  } = useAppStore(
    useShallow((s) => ({
      theme: s.theme,
      setTheme: s.setTheme,
      language: s.language,
      setLanguage: s.setLanguage,
      setIsSetupModalOpen: s.setIsSetupModalOpen,
      setIsUpdateModalOpen: s.setIsUpdateModalOpen,
      alarmLeadMinutes: s.alarmLeadMinutes,
      setAlarmLeadMinutes: s.setAlarmLeadMinutes,
      hapticsEnabled: s.hapticsEnabled,
      setHapticsEnabled: s.setHapticsEnabled,
      employmentStartDate: s.employmentStartDate,
      setEmploymentStartDate: s.setEmploymentStartDate,
      annualLeaveEntitlement: s.annualLeaveEntitlement,
      setAnnualLeaveEntitlement: s.setAnnualLeaveEntitlement,
    }))
  );

  const {
    user,
    openAuthModal,
    logout,
    syncNow,
    restoreNow,
    syncStatus,
    lastSyncedAt,
  } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      openAuthModal: s.openAuthModal,
      logout: s.logout,
      syncNow: s.syncNow,
      restoreNow: s.restoreNow,
      syncStatus: s.syncStatus,
      lastSyncedAt: s.lastSyncedAt,
    }))
  );

  const { status: updateStatus } = useUpdateCheck();
  const hasUpdate = updateStatus === 'update-available';

  const [jsonBackupStatus, setJsonBackupStatus] = useState<string | null>(null);
  const [icsRange, setIcsRange] = useState<IcsExportRange>('this-month');
  const [icsOnlyWork, setIcsOnlyWork] = useState(true);
  const [icsStatus, setIcsStatus] = useState<string | null>(null);
  const [widgetStatus, setWidgetStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const scheduleTimeout = (cb: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((tId) => tId !== id);
      cb();
    }, ms);
    timersRef.current.push(id);
  };

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  const { isInstalled, isStandalone, openGuide, isApple } = usePwa();
  const nativeApp = isNativeApp();
  const nativeAndroid = isNativeAndroid();

  const handleExportIcs = async () => {
    try {
      const [patterns, activePatterns, shiftTypes, exceptions] = await Promise.all([
        db.patterns.toArray(),
        db.activePatterns.toArray(),
        db.shiftTypes.toArray(),
        db.exceptions.toArray(),
      ]);
      const active = activePatterns[0];
      const pattern = patterns.find((p) => p.id === active?.patternId) || null;
      const result = generateScheduleIcs({
        range: icsRange,
        referenceDate: new Date(),
        onlyWorkShifts: icsOnlyWork,
        pattern,
        patternStartDate: active?.startDate || null,
        shiftTypes,
        exceptions,
        teamName: pattern?.name,
      });

      if (result.eventCount === 0) {
        setIcsStatus('Seçilen aralıkta aktarılacak vardiya veya izin bulunamadı.');
        scheduleTimeout(() => setIcsStatus(null), 3500);
        return;
      }

      await shareOrDownloadFile({
        filename: result.filename,
        mimeType: 'text/calendar;charset=utf-8',
        content: result.content,
        title: 'Shift Assist Takvim (.ics)',
      });
      setIcsStatus(`${result.eventCount} etkinlik dışa aktarıldı.`);
      scheduleTimeout(() => setIcsStatus(null), 3500);
    } catch (err) {
      console.error(err);
      setIcsStatus('Takvim dosyası oluşturulamadı.');
      scheduleTimeout(() => setIcsStatus(null), 3500);
    }
  };

  const handleSyncWidgetNow = async () => {
    const ok = await syncAndroidWidgetSnapshot();
    setWidgetStatus(ok ? '5 günlük ana ekran widget\'ı güncellendi.' : 'Widget senkronizasyonu başarısız oldu.');
    scheduleTimeout(() => setWidgetStatus(null), 3000);
  };

  const handleExportJson = async () => {
    try {
      const data = await getLocalBackupData();
      const jsonStr = JSON.stringify(data, null, 2);
      const mode = await shareOrDownloadFile({
        filename: `vardiya-takip-yedek-${new Date().toISOString().slice(0, 10)}.json`,
        mimeType: 'application/json',
        content: jsonStr,
        title: 'Shift Assist Yedek Dosyası',
        preferShareSheet: nativeAndroid,
      });
      setJsonBackupStatus(
        mode === 'native' || mode === 'share'
          ? 'Yedek dosyası paylaşıma hazırlandı.'
          : 'Yedek dosyası başarıyla indirildi.'
      );
      scheduleTimeout(() => setJsonBackupStatus(null), 3000);
    } catch (err) {
      console.error(err);
      setJsonBackupStatus('Yedek indirilirken bir hata oluştu.');
      scheduleTimeout(() => setJsonBackupStatus(null), 3000);
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as CloudUserData;
      if (!parsed || !Array.isArray(parsed.shiftTypes) || !Array.isArray(parsed.patterns)) {
        throw new Error('Geçersiz yedek dosyası.');
      }
      await restoreCloudDataToLocal(parsed);
      // Mark setup complete if imported backup has patterns/exceptions, stamp current time, and push if signed in
      markLocalModified(new Date().toISOString());
      if (user) {
        try {
          await uploadLocalDataToCloud(user.uid, {
            email: user.email,
            displayName: user.displayName,
          });
        } catch (uploadErr) {
          console.warn('Could not push imported backup to cloud immediately:', uploadErr);
        }
      }
      setJsonBackupStatus('Yedek başarıyla geri yüklendi!');
      scheduleTimeout(() => {
        setJsonBackupStatus(null);
      }, 3000);
    } catch (err: any) {
      console.error(err);
      setJsonBackupStatus(err.message || 'Yedek yüklenemedi. Dosyayı kontrol edin.');
      scheduleTimeout(() => setJsonBackupStatus(null), 4000);
    } finally {
      if (e.target) e.target.value = '';
    }
  };



  return (
    <div className="pt-4 px-4 pb-[calc(5rem+var(--sab))] animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-2xl mx-auto space-y-4">
      {/* Top Quick Back Navigation */}
      <div>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-card hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 border border-slate-200/80 dark:border-slate-800 shadow-2xs transition-all text-xs font-bold active:scale-95 group cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4 text-slate-500 dark:text-slate-400 group-hover:-translate-x-0.5 transition-transform" />
          <span>Takvime Dön</span>
        </Link>
      </div>

      <h1 className="text-2xl font-bold">{t('settings')}</h1>

      <div className="space-y-6">
        {/* Cloud Account & Synchronization Management */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-xl bg-primary-100 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400 flex items-center justify-center shadow-2xs">
                <Cloud className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>Bulut Hesabı & Eşitleme</span>
                  {user && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      Aktif
                    </span>
                  )}
                </h2>
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  {user
                    ? 'Verileriniz bulut hesabınızla gerçek zamanlı eşitleniyor.'
                    : 'Tüm cihazlarınızdan erişmek için hesabınızı bağlayın.'}
                </p>
              </div>
            </div>

            {user && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await useAppStore.getState().requestConfirm({
                    title: 'Oturumu Kapat',
                    message: 'Oturumu kapatmak istediğinize emin misiniz?',
                    confirmLabel: 'Çıkış Yap',
                    cancelLabel: 'Vazgeç',
                    variant: 'danger',
                  });
                  if (ok) {
                    await logout();
                  }
                }}
                className="min-h-[44px] text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-3 py-2 rounded-xl font-bold flex items-center gap-1 transition-colors cursor-pointer"
                title="Oturumu Kapat"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Çıkış</span>
              </button>
            )}
          </div>

          {user ? (
            <div className="space-y-3 pt-1">
              {/* User profile banner */}
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-3">
                <div className="flex items-center space-x-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Profil'}
                      className="w-10 h-10 rounded-full object-cover ring-2 ring-primary-500/30 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-primary-600 text-white flex items-center justify-center font-bold text-sm shrink-0">
                      {user.displayName ? user.displayName.slice(0, 1).toUpperCase() : <UserIcon className="w-5 h-5" />}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                      {user.displayName || 'Vardiya Kullanıcısı'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate font-medium">
                      {user.email}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="flex items-center space-x-1.5 text-xs text-slate-600 dark:text-slate-300 font-bold">
                    <span className={`w-2 h-2 rounded-full ${syncStatus === 'syncing' ? 'bg-amber-500 ring-2 ring-amber-500/25' : syncStatus === 'error' ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                    <span>{syncStatus === 'syncing' ? 'Eşitleniyor...' : syncStatus === 'error' ? 'Hata Oluştu' : 'Eşitlendi'}</span>
                  </div>
                  {lastSyncedAt && (
                    <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                      Son: {lastSyncedAt}
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => syncNow()}
                  disabled={syncStatus === 'syncing'}
                  className="min-h-[44px] py-2.5 px-3 rounded-xl bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white font-bold text-xs flex items-center justify-center space-x-1.5 transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                  <span>{syncStatus === 'syncing' ? 'Eşitleniyor...' : 'Şimdi Buluta Eşitle'}</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const ok = await useAppStore.getState().requestConfirm({
                      title: 'Buluttan Geri Yükle',
                      message: 'Buluttaki verileri bu cihaza geri yüklemek istediğinize emin misiniz?',
                      confirmLabel: 'Geri Yükle',
                      cancelLabel: 'Vazgeç',
                      variant: 'primary',
                    });
                    if (ok) {
                      await restoreNow();
                    }
                  }}
                  disabled={syncStatus === 'syncing'}
                  className="min-h-[44px] py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100/90 dark:bg-slate-900/60 hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center justify-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Buluttan Geri Yükle</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <div className="p-3 bg-amber-500/10 dark:bg-amber-500/5 rounded-xl border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Oturum açmadığınızda verileriniz yalnızca bu tarayıcının yerel hafızasında tutulur. Telefonunuz ve bilgisayarınız arasında otomatik eşitleme için giriş yapabilirsiniz.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="min-h-[44px] py-2.5 px-3 rounded-xl bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white font-bold text-xs flex items-center justify-center space-x-2 transition-all shadow-xs cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Google / E-posta ile Giriş Yap</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="min-h-[44px] py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-xs flex items-center justify-center space-x-2 transition-all cursor-pointer"
                >
                  <span>Ücretsiz Hesap Oluştur</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Compact Setup Wizard & PWA Launcher Cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {/* Setup Wizard Re-run Card */}
          <button
            type="button"
            onClick={() => setIsSetupModalOpen(true)}
            className="bg-gradient-to-br from-primary-500/10 via-indigo-500/10 to-purple-500/10 dark:from-primary-950/40 dark:via-indigo-950/40 dark:to-purple-950/40 rounded-2xl p-3 sm:p-4 border border-primary-200/80 dark:border-primary-800/60 shadow-xs flex flex-col justify-between text-left hover:scale-[1.01] active:scale-95 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between w-full mb-2.5">
              <div className="w-8 h-8 rounded-xl bg-primary-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-primary-500/30">
                <Sparkles className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-bold text-primary-600 dark:text-primary-400 flex items-center group-hover:translate-x-0.5 transition-transform">
                Başlat <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
              </span>
            </div>
            <div>
              <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                Kurulum Sihirbazı
              </h2>
              <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-tight">
                Vardiya ve tema tercihlerini baştan yapılandırın.
              </p>
            </div>
          </button>

          {/* Mobile PWA / Native Android Status Card */}
          {nativeAndroid ? (
            <button
              type="button"
              onClick={handleSyncWidgetNow}
              className="bg-gradient-to-br from-emerald-500/10 via-teal-500/10 to-emerald-500/10 dark:from-emerald-950/40 dark:via-teal-950/40 dark:to-emerald-950/40 rounded-2xl p-3 sm:p-4 border border-emerald-200/80 dark:border-emerald-800/60 shadow-xs flex flex-col justify-between text-left hover:scale-[1.01] active:scale-95 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between w-full mb-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-emerald-500/30">
                  <LayoutGrid className="w-4 h-4" />
                </div>
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                  Native APK
                </span>
              </div>
              <div>
                <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                  Android Widget & Alarm
                </h2>
                <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-tight">
                  {widgetStatus || "Widget'ı güncellemek için dokunun."}
                </p>
              </div>
            </button>
          ) : isStandalone || isInstalled ? (
            <button
              type="button"
              onClick={() => openGuide()}
              className="bg-gradient-to-br from-emerald-500/10 via-teal-500/10 to-emerald-500/10 dark:from-emerald-950/40 dark:via-teal-950/40 dark:to-emerald-950/40 rounded-2xl p-3 sm:p-4 border border-emerald-200/80 dark:border-emerald-800/60 shadow-xs flex flex-col justify-between text-left hover:scale-[1.01] active:scale-95 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between w-full mb-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-sm shadow-emerald-500/30">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                  Yüklü
                </span>
              </div>
              <div>
                <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                  Uygulama Hazır
                </h2>
                <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-tight">
                  Çevrimdışı ve tam ekran olarak çalışıyor.
                </p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openGuide()}
              className="bg-gradient-to-br from-blue-500/10 via-sky-500/10 to-indigo-500/10 dark:from-blue-950/40 dark:via-sky-950/40 dark:to-indigo-950/40 rounded-2xl p-3 sm:p-4 border border-blue-200/80 dark:border-blue-800/60 shadow-xs flex flex-col justify-between text-left hover:scale-[1.01] active:scale-95 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between w-full mb-2.5">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-500/30">
                  <Smartphone className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 flex items-center group-hover:translate-x-0.5 transition-transform">
                  Rehber <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
                </span>
              </div>
              <div>
                <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                  {isApple ? "iPhone'a Yükle" : "Telefona Yükle"}
                </h2>
                <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-tight">
                  Ana ekrana ekleyip internetsiz tam ekran kullanın.
                </p>
              </div>
            </button>
          )}
        </div>

        {/* Web App Install Card (Web only when not installed) / Widget Tip (Native Android) */}
        {!nativeApp && !isStandalone && !isInstalled ? (
          <div className="bg-gradient-to-br from-primary-500/10 via-card to-indigo-500/10 dark:from-primary-950/35 dark:via-slate-900 dark:to-indigo-950/30 rounded-2xl p-3.5 sm:p-4 border border-primary-300/60 dark:border-primary-700/50 shadow-2xs flex items-center justify-between gap-3">
            <div className="flex items-center space-x-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-primary-600/15 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100 leading-tight">
                  {t('web_app_install_title', 'Web Uygulaması (Ana Ekrana Ekle)')}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
                  {t('web_app_install_desc', 'İnternetsiz tam ekran kullanım için tarayıcıdan kurun.')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openGuide()}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-extrabold whitespace-nowrap shrink-0 active:scale-95 transition-all cursor-pointer"
            >
              {t('install_guide_btn', 'Kurulum Rehberi')}
            </button>
          </div>
        ) : nativeAndroid ? (
          <div className="bg-emerald-500/10 dark:bg-emerald-950/30 rounded-2xl p-3.5 border border-emerald-500/25 flex items-start space-x-2.5">
            <LayoutGrid className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
              <strong>Ana Ekran Widget'ı:</strong> Telefonunuzun ana ekranında boş bir alana basılı tutun → <em>Widget'lar</em> → <em>Shift Assist (5 Gün)</em> seçerek vardiyalarınızı ana ekrana ekleyin.
            </div>
          </div>
        ) : null}


        {/* Personnel Info Settings */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">
              {t('personnel_info', 'Personel Bilgileri')}
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
              İzin haklarınızın doğru hesaplanması için işe giriş tarihinizi ve yıllık izin hakkınızı belirtin.
            </p>
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                İşe Giriş Tarihiniz
              </label>
              <input
                type="date"
                value={employmentStartDate || ''}
                onChange={(e) => setEmploymentStartDate(e.target.value || null)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-primary-500 text-sm font-medium"
              />
            </div>
            
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 truncate" title="Bu Yılki Senelik İzin Hakkınız (Gün)">
                Bu Yılki İzin (Gün)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                value={annualLeaveEntitlement}
                onChange={(e) => setAnnualLeaveEntitlement(Number(e.target.value) || 0)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-primary-500 text-sm font-medium"
              />
            </div>
          </div>
        </section>

        {/* App Theme Settings */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">
            {t('theme', 'Uygulama Teması')}
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <ThemeOption 
              active={theme === 'light'} 
              onClick={() => setTheme('light')} 
              icon={<Sun className="w-4 h-4" />} 
              label={t('theme_light')} 
            />
            <ThemeOption 
              active={theme === 'dark'} 
              onClick={() => setTheme('dark')} 
              icon={<Moon className="w-4 h-4" />} 
              label={t('theme_dark')} 
            />
            <ThemeOption 
              active={theme === 'system'} 
              onClick={() => setTheme('system')} 
              icon={<Monitor className="w-4 h-4" />} 
              label={t('theme_system')} 
            />
          </div>
        </section>

        {/* Application Language Settings */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">
            {t('app_language', 'Uygulama Dili')}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {([
              { id: 'tr', label: 'Türkçe' },
              { id: 'en', label: 'English' },
            ] as const).map((lang) => {
              const active = language === lang.id;
              return (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => setLanguage(lang.id)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer active:scale-95 ${
                    active
                      ? 'bg-primary-600 text-white border-2 border-primary-500 shadow-md shadow-primary-500/25 ring-2 ring-primary-500/20'
                      : 'bg-slate-100/90 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                  }`}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Alarm & Haptics Settings */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider flex items-center space-x-2">
              <AlarmClock className="w-4 h-4 text-primary-500" />
              <span>Alarm ve Dokunsal Geri Bildirim</span>
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
              Vardiya başlangıcından kaç dakika önce alarm kurulacağını seçin.
            </p>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {[30, 45, 60, 90].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setAlarmLeadMinutes(mins)}
                className={`min-h-[44px] py-2 px-1 rounded-xl text-xs font-extrabold transition-all cursor-pointer active:scale-95 ${
                  alarmLeadMinutes === mins
                    ? 'bg-primary-600 text-white shadow-sm shadow-primary-500/25'
                    : 'bg-slate-100/90 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                }`}
              >
                {mins} dk
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center space-x-2">
              <Vibrate className="w-4 h-4 text-slate-500" />
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">Dokunsal Titreşim</div>
                <div className="text-[11px] text-slate-400">Gün seçimi ve kayıtlarda hafif titreşim.</div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hapticsEnabled}
              onClick={() => setHapticsEnabled(!hapticsEnabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                hapticsEnabled ? 'bg-primary-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  hapticsEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>

        {/* Calendar Export (.ics) */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider flex items-center space-x-2">
              <CalendarPlus className="w-4 h-4 text-primary-500" />
              <span>Takvime Aktar (.ics)</span>
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
              Vardiyalarınızı ve izinlerinizi Google, Apple veya Samsung Takvim'e aktarın.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {([
              { id: 'this-month', label: 'Bu Ay' },
              { id: 'next-3-months', label: '3 Ay' },
              { id: 'planned-leaves', label: 'İzinler' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setIcsRange(opt.id)}
                className={`min-h-[44px] py-2 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-95 ${
                  icsRange === opt.id
                    ? 'bg-primary-600 text-white shadow-sm shadow-primary-500/25'
                    : 'bg-slate-100/90 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/80'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {icsRange !== 'planned-leaves' && (
            <label className="flex items-center space-x-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={icsOnlyWork}
                onChange={(e) => setIcsOnlyWork(e.target.checked)}
                className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              <span>Sadece çalışma vardiyalarını ve izinleri aktar (Off günlerini gizle)</span>
            </label>
          )}

          {icsStatus && (
            <div className="p-2.5 rounded-xl bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 text-xs font-medium">
              {icsStatus}
            </div>
          )}

          <button
            type="button"
            onClick={handleExportIcs}
            className="min-h-[44px] w-full flex items-center justify-center space-x-2 py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-xs transition-all active:scale-[0.98] cursor-pointer"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>Takvime Aktar (.ics)</span>
          </button>
        </section>

        {/* Local File Backup & Restore (JSON) */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider flex items-center space-x-2">
              <FileJson className="w-4 h-4 text-primary-500" />
              <span>Çevrimdışı Dosya Yedeği (JSON)</span>
            </h2>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
              İnternet bağlantınız olmasa bile verilerinizi tek tıkla dosya olarak bilgisayarınıza/telefonunuza indirebilir ve geri yükleyebilirsiniz.
            </p>
          </div>

          {jsonBackupStatus && (
            <div className="mb-3 p-2.5 rounded-xl bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 text-xs font-medium animate-in fade-in">
              {jsonBackupStatus}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              className="min-h-[44px] flex items-center justify-center space-x-2 py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100/90 dark:bg-slate-900/60 hover:bg-slate-200/80 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-bold text-xs transition-all active:scale-95 shadow-2xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Yedek İndir (.json)</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] flex items-center justify-center space-x-2 py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100/90 dark:bg-slate-900/60 hover:bg-slate-200/80 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-bold text-xs transition-all active:scale-95 shadow-2xs cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Yedek Yükle</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={handleImportJson}
              className="hidden"
            />
          </div>
        </section>

        {/* App Version & Updates Section */}
        <section className="bg-card rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider flex items-center space-x-2">
                <RefreshCw className={`w-4 h-4 text-primary-500 ${updateStatus === 'checking' ? 'animate-spin' : ''}`} />
                <span>Sürüm ve Güncellemeler</span>
              </h2>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
                Shift Assist sürüm durumunu kontrol edin ve en yeni özellikleri kullanın.
              </p>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${
              hasUpdate
                ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 ring-1 ring-amber-400/40'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}>
              {hasUpdate ? 'Yeni Sürüm Var' : `v${APP_VERSION}`}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 mb-3 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Mevcut Sürüm: v{APP_VERSION}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Son Güncelleme Paketi: {APP_BUILD_DATE}
              </div>
            </div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {hasUpdate ? 'Güncelleme Bekliyor' : 'En Son Sürüm'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsUpdateModalOpen(true)}
            className="min-h-[44px] w-full flex items-center justify-center space-x-2 py-2.5 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 active:scale-[0.98] text-white font-bold text-xs transition-all shadow-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Güncellemeleri Denetle</span>
          </button>
        </section>
      </div>

      {/* Mobile Bottom Navigation Safe Clearance */}
      <div className="h-8 md:hidden pointer-events-none" aria-hidden="true" />


    </div>
  );
};

interface ThemeOptionProps {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}

const ThemeOption = ({ active, onClick, icon, label }: ThemeOptionProps) => {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[44px] group relative flex items-center justify-center space-x-1.5 py-2.5 px-2 rounded-xl font-bold transition-all duration-150 cursor-pointer select-none active:scale-95 text-[11px] sm:text-xs ${
        active 
          ? 'bg-primary-600 text-white border-2 border-primary-500 shadow-md shadow-primary-500/25 ring-2 ring-primary-500/20' 
          : 'bg-slate-100/90 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-900 dark:hover:text-white shadow-2xs'
      }`}
    >
      <span
        className={`shrink-0 transition-transform duration-150 group-hover:scale-110 ${
          active ? 'text-white' : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
        }`}
      >
        {icon}
      </span>
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
};

export default SettingsPage;


