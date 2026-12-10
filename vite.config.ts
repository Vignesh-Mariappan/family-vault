import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

const INK = "#0b0b10";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Installable PWA. The service worker caches only the app's own build files
    // (the shell), never Firestore, Storage or Google responses: family documents
    // and passwords must not sit in a cache that outlives sign-out.
    VitePWA({
      registerType: "prompt", // a new version waits for the user's "Reload" (see lib/pwa.ts)
      injectRegister: false,
      manifest: {
        id: "/",
        name: "FamilyVault",
        short_name: "FamilyVault",
        description: "Your family's documents and passwords, in one private vault.",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: INK,
        theme_color: INK,
        categories: ["productivity", "utilities"],
        icons: [
          { src: "/icons/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,woff2,svg,png,webmanifest}"],
        // Every chunk the shell can lazy-load is precached on purpose: an installed app
        // keeps running its cached version until the user accepts an update, and by
        // then the old hashed chunks are gone from the server. Only extra font
        // subsets are left out; if one is missing the browser falls back.
        globIgnores: ["**/*-{latin-ext,cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: "/index.html",
        // Firebase's auth handler and reserved URLs must always reach the network.
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  // ES module workers, so the compression worker can lazy-load pdf-lib.
  worker: { format: "es" },
  build: {
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: app deploys don't invalidate the cached Firebase/React bytes.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](@firebase|firebase)[\\/](app|auth|firestore|component|logger|util|webchannel-wrapper)/.test(id) && !id.includes("storage")) return "firebase";
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/.test(id)) return "react";
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
