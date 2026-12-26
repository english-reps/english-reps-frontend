import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["favicon.svg", "reader.svg", "apple-touch-icon.png"],
      manifestFilename: "manifest.webmanifest",
      manifest: {
        id: "/",
        name: "English Reps｜多益題庫",
        short_name: "English Reps",
        description:
          "English Reps 多益單字庫、聽力與閱讀練習、計時模擬考和個人讀書計畫。",
        lang: "zh-Hant",
        start_url: "/library",
        scope: "/",
        display: "standalone",
        background_color: "#22213c",
        theme_color: "#22213c",
        categories: ["education"],
        icons: [
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        shortcuts: [
          {
            name: "單字庫",
            short_name: "單字",
            url: "/library",
          },
          {
            name: "聽力練習",
            short_name: "聽力",
            url: "/listening",
          },
          {
            name: "閱讀練習",
            short_name: "閱讀",
            url: "/reading",
          },
          {
            name: "模擬測驗",
            short_name: "模考",
            url: "/mock-exam",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,webmanifest}"],
        globIgnores: ["**/assets/part1/**"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/healthz$/,
          /^\/api-wake-config\.json$/,
          /^\/assets\//,
        ],
        runtimeCaching: [
          {
            urlPattern: ({ sameOrigin, url }) =>
              sameOrigin &&
              (url.pathname.startsWith("/api/") || url.pathname === "/healthz"),
            handler: "NetworkOnly",
          },
          {
            urlPattern: ({ sameOrigin, url }) =>
              sameOrigin && url.pathname === "/api-wake-config.json",
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "english-reps-wake-config",
              expiration: {
                maxEntries: 1,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/assets/part1/"),
            handler: "CacheFirst",
            options: {
              cacheName: "english-reps-part1-images",
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    host: "0.0.0.0",
    port: 3007,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET || "http://127.0.0.1:8000",
        changeOrigin: false,
        configure(proxy) {
          proxy.on("proxyReq", (proxyRequest, incoming) => {
            proxyRequest.setHeader(
              "X-Forwarded-For",
              incoming.socket.remoteAddress || "unknown",
            );
          });
        },
      },
    },
  },
  test: {
    environment: "happy-dom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
