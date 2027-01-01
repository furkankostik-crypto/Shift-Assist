import React, { useState } from 'react';
import {
  Download,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  MoreVertical,
  Smartphone,
  Menu,
  Monitor,
} from 'lucide-react';
import { usePwa, isAndroidUserAgent } from '../utils/pwa';
import { hapticTap, hapticSuccess } from '../utils/haptics';
import { AppleShareIcon, AppleAddToHomeScreenIcon } from './PwaInstallPrompt';

function getBrowserKind() {
  if (typeof navigator === 'undefined') return 'other' as const;
  const ua = navigator.userAgent || '';
  if (/SamsungBrowser/i.test(ua)) return 'samsung' as const;
  if (/Firefox|FxiOS/i.test(ua)) return 'firefox' as const;
  if (/Edg/i.test(ua)) return 'edge' as const;
  if (/Chrome|CriOS/i.test(ua)) return 'chrome' as const;
  if (/Safari/i.test(ua)) return 'safari' as const;
  return 'other' as const;
}

export const InstallGateScreen: React.FC = () => {
  const {
    canInstallAndroid,
    isApple,
    isIosSafari,
    isInAppBrowser,
    promptInstall,
  } = usePwa();

  const isAndroid = isAndroidUserAgent();
  const browser = getBrowserKind();

  const [installSuccess, setInstallSuccess] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showManualHint, setShowManualHint] = useState(false);

  const handleInstallClick = async () => {
    hapticTap();
    if (!canInstallAndroid) {
      setShowManualHint(true);
      return;
    }
    const ok = await promptInstall();
    if (ok) {
      setInstallSuccess(true);
      hapticSuccess();
    }
  };

  const handleCopyLink = async () => {
    hapticTap();
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // Fallback: still give visual confirmation
    }
    setCopiedLink(true);
    hapticSuccess();
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const CopyLinkButton = () => (
    <button
      type="button"
      onClick={handleCopyLink}
      className="w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
    >
      {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      <span>{copiedLink ? 'Bağlantı Kopyalandı!' : 'Bağlantıyı Kopyala'}</span>
    </button>
  );

  const AndroidBrowserSteps = () => (
    <ol className="space-y-2.5 text-sm text-left text-slate-800 dark:text-slate-200">
      <li className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs">
        <div className="w-10 h-10 rounded-xl bg-primary-500/15 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
          {browser === 'samsung' ? <Menu className="w-5 h-5" /> : <MoreVertical className="w-5 h-5" />}
        </div>
        <span>
          {browser === 'samsung' ? (
            <>
              <strong>1.</strong> Alt menüdeki <strong>≡</strong> simgesine dokunun
            </>
          ) : (
            <>
              <strong>1.</strong> Sağ üstteki <strong>üç nokta (⋮)</strong> menüsüne dokunun
            </>
          )}
        </span>
      </li>
      <li className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs">
        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <Smartphone className="w-5 h-5" />
        </div>
        <span>
          {browser === 'samsung' ? (
            <>
              <strong>2.</strong> <strong>&quot;Sayfayı şuraya ekle&quot;</strong> → <strong>&quot;Ana ekran&quot;</strong> seçin
            </>
          ) : browser === 'firefox' ? (
            <>
              <strong>2.</strong> <strong>&quot;Yükle&quot;</strong> seçeneğine dokunun
            </>
          ) : (
            <>
              <strong>2.</strong> <strong>&quot;Uygulamayı Yükle&quot;</strong> veya <strong>&quot;Ana Ekrana Ekle&quot;</strong> seçin
            </>
          )}
        </span>
      </li>
    </ol>
  );

  return (
    <div className="min-h-[100dvh] w-full bg-background text-foreground flex flex-col items-center justify-center pt-[calc(var(--sat)+1.5rem)] pb-[calc(var(--sab)+1.5rem)] px-5">
      <div className="w-full max-w-sm space-y-6 text-center">
        {/* App Icon & Heading */}
        <div className="space-y-3">
          <img
            src="/pwa-192x192.png"
            alt="Shift Assist"
            className="w-20 h-20 rounded-3xl mx-auto shadow-xl shadow-primary-500/20 border border-slate-200/80 dark:border-slate-700/80"
          />
          <div className="space-y-1">
            <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-slate-100">
              Shift Assist&apos;i Yükleyin
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Başlamak için uygulamayı ana ekranınıza ekleyin.
            </p>
          </div>
        </div>

        {/* Platform & Browser-specific Install UI */}
        {installSuccess ? (
          <div className="p-5 rounded-3xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
            <div className="text-base font-black text-emerald-700 dark:text-emerald-300">
              Uygulama Yüklendi!
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Ana ekranınızdaki <strong>Shift Assist</strong> simgesine dokunarak uygulamayı açabilirsiniz.
            </p>
          </div>
        ) : isApple ? (
          <div className="space-y-3 text-left">
            {(isInAppBrowser || !isIosSafari) && (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    {isInAppBrowser
                      ? 'Uygulama içi tarayıcıdasınız. Yüklemek için bağlantıyı kopyalayıp Safari ile açın.'
                      : "iPhone/iPad'de yükleme için bağlantıyı kopyalayıp Safari ile açın."}
                  </span>
                </div>
                <CopyLinkButton />
              </div>
            )}

            <ol className="space-y-2.5 text-sm text-slate-800 dark:text-slate-200">
              <li className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs">
                <div className="w-10 h-10 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <AppleShareIcon className="w-5 h-5" />
                </div>
                <span>
                  <strong>1.</strong> Safari alt menüdeki <strong>Paylaş</strong> simgesine dokunun
                </span>
              </li>
              <li className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AppleAddToHomeScreenIcon className="w-5 h-5" />
                </div>
                <span>
                  <strong>2.</strong> <strong>&quot;Ana Ekrana Ekle&quot;</strong> seçeneğini seçin
                </span>
              </li>
              <li className="flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <span>
                  <strong>3.</strong> Sağ üstteki <strong>&quot;Ekle&quot;</strong> butonuna basın
                </span>
              </li>
            </ol>
          </div>
        ) : isAndroid ? (
          <div className="space-y-3">
            {isInAppBrowser ? (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3 text-left">
                <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Uygulama içi tarayıcıdasınız. Yüklemek için bağlantıyı kopyalayıp <strong>Chrome</strong> ile açın.
                  </span>
                </div>
                <CopyLinkButton />
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="w-full min-h-[56px] py-4 px-6 rounded-2xl bg-gradient-to-r from-primary-600 to-indigo-600 hover:from-primary-500 hover:to-indigo-500 text-white font-black text-base shadow-lg shadow-primary-500/25 flex items-center justify-center gap-2.5 transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Download className="w-5 h-5" />
                  <span>Uygulamayı Yükle</span>
                </button>
                {(showManualHint || !canInstallAndroid) && <AndroidBrowserSteps />}
              </>
            )}
          </div>
        ) : canInstallAndroid ? (
          <button
            type="button"
            onClick={handleInstallClick}
            className="w-full min-h-[56px] py-4 px-6 rounded-2xl bg-gradient-to-r from-primary-600 to-indigo-600 hover:from-primary-500 hover:to-indigo-500 text-white font-black text-base shadow-lg shadow-primary-500/25 flex items-center justify-center gap-2.5 transition-all active:scale-[0.98] cursor-pointer"
          >
            <Download className="w-5 h-5" />
            <span>Uygulamayı Yükle</span>
          </button>
        ) : (
          <div className="p-4 rounded-2xl bg-card border border-slate-200/80 dark:border-slate-800 shadow-2xs text-left flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary-500/15 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
              <Monitor className="w-5 h-5" />
            </div>
            <div className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
              {browser === 'safari' ? (
                <>
                  Mac Safari&apos;de üst menüden <strong>Dosya → Dock&apos;a Ekle</strong> seçin.
                </>
              ) : browser === 'firefox' ? (
                <>
                  Bilgisayarda uygulama kurulumu için bu bağlantıyı <strong>Chrome</strong> veya <strong>Edge</strong> ile açın.
                </>
              ) : (
                <>
                  Adres çubuğunun sağındaki <strong>Yükle</strong> simgesine veya <strong>⋮ → Uygulamayı Yükle</strong> seçeneğine tıklayın.
                </>
              )}
            </div>
          </div>
        )}

        <p className="text-xs text-slate-400 dark:text-slate-500">
          Yükledikten sonra ana ekranınızdaki simgeden açın; ekip seçimi orada başlayacaktır.
        </p>
      </div>
    </div>
  );
};

export default InstallGateScreen;
