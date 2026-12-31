import { Capacitor } from '@capacitor/core';

export const REMOTE_WEB_ORIGIN =
  import.meta.env.VITE_PUBLIC_WEB_URL || 'https://shift-assist-ruby.vercel.app';

export const APK_DOWNLOAD_URL =
  import.meta.env.VITE_APK_DOWNLOAD_URL || '/shift-assist-latest.apk';

export const isNativeApp = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export const isNativeAndroid = (): boolean => {
  try {
    return Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
};
