import { existsSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const REACT_VENDOR_RE =
  /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/;

const CAPACITOR_PRUNED_ASSETS = [
  'favicon.svg',
  'favicon.ico',
  'favicon-48x48.png',
  'logo.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'apple-touch-icon.png',
  'mask-icon.svg',
  'icons.svg',
  'robots.txt',
  'sitemap.xml',
  '_redirects',
  'version.json',
];

function pruneCapacitorWebAssets() {
  let outDir = resolve(process.cwd(), 'dist');
  return {
    name: 'prune-capacitor-web-assets',
    apply: 'build' as const,
    configResolved(config: { root: string; build: { outDir: string } }) {
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml(html: string) {
      return html.replace(
        /^\s*<link\b[^>]*\bhref="\/(?:favicon\.svg|apple-touch-icon\.png|mask-icon\.svg)"[^>]*>\r?\n?/gm,
        ''
      );
    },
    closeBundle() {
      for (const file of CAPACITOR_PRUNED_ASSETS) {
        const target = resolve(outDir, file);
        if (existsSync(target)) {
          unlinkSync(target);
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isCapacitor = mode === 'capacitor' || process.env.CAPACITOR_BUILD === 'true';

  return {
    base: '/',
    server: {
      host: true,
      port: 5180,
      allowedHosts: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        disable: isCapacitor,
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'mask-icon.svg'],
        manifest: {
          id: '/',
          name: 'Shift Assist',
          short_name: 'Shift Assist',
          description: 'Shift Assist - Kişisel Vardiya ve İzin Takip Uygulaması',
          theme_color: '#0f172a',
          background_color: '#0f172a',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          categories: ['productivity', 'utilities', 'lifestyle'],
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ],
          shortcuts: [
            {
              name: 'Takvim',
              url: '/',
              description: 'Vardiya Takvimini Aç'
            },
            {
              name: 'İzin Planlayıcı',
              url: '/leave-planner',
              description: 'İzin ve Tatil Fırsatları'
            }
          ]
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/version\.json/, /^\/api\//, /^\/\.well-known\//, /\.apk$/],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,woff2}'],
          globIgnores: ['**/version.json', '**/*.apk'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            }
          ]
        }
      }),
      ...(isCapacitor ? [pruneCapacitorWebAssets()] : []),
    ],
    build: {
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('@capacitor/core')) {
                return 'capacitor-core';
              }
              if (REACT_VENDOR_RE.test(id)) {
                return 'react-vendor';
              }
              if (id.includes('date-fns')) {
                return 'date-vendor';
              }
              if (id.includes('dexie')) {
                return 'db-vendor';
              }
              if (id.includes('lucide') || id.includes('framer-motion')) {
                return 'ui-vendor';
              }
            }
          }
        }
      }
    }
  };
});
