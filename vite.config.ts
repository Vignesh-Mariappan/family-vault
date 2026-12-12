import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";
import fs from "fs";

const INK = "#0b0b10";

/**
 * pdf.js loads two kinds of files at runtime, by URL, from its worker: wasm image
 * decoders (JBIG2 and JPEG 2000, common in scanned PDFs: without them those
 * pages render blank) and the 14 standard PDF fonts. They are served from
 * /pdfjs/<version>/ (lib/pdf.ts builds the same path from pdfjs.version): from
 * node_modules in dev, emitted into the build otherwise. Not precached: viewing
 * a document needs the network anyway.
 */
const PDFJS_DIR = path.resolve(__dirname, "node_modules/pdfjs-dist");
const PDFJS_ASSET_DIRS = ["wasm", "standard_fonts"];
/** PDF JavaScript runs in this sandbox; the viewer never enables scripting, so it isn't shipped. */
const isPdfjsScripting = (name: string) => name.startsWith("quickjs") || name === "LICENSE_QUICKJS" || name === "LICENSE_PDFJS_QUICKJS";
const pdfjsAssets = (): Plugin => {
  const { version } = JSON.parse(fs.readFileSync(path.join(PDFJS_DIR, "package.json"), "utf8")) as { version: string };
  const base = `pdfjs/${version}/`;
  return {
    name: "family-vault-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use(`/${base}`, (req, res, next) => {
        const relative = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
        const [dir] = relative.split("/");
        const file = path.join(PDFJS_DIR, relative);
        if (!PDFJS_ASSET_DIRS.includes(dir) || isPdfjsScripting(path.basename(file)) || !file.startsWith(PDFJS_DIR + path.sep) || !fs.existsSync(file)) return next();
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of PDFJS_ASSET_DIRS)
        for (const name of fs.readdirSync(path.join(PDFJS_DIR, dir)))
          if (!isPdfjsScripting(name)) this.emitFile({ type: "asset", fileName: `${base}${dir}/${name}`, source: fs.readFileSync(path.join(PDFJS_DIR, dir, name)) });
    },
  };
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pdfjsAssets(),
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
        globPatterns: ["**/*.{js,mjs,css,html,woff2,svg,png,webmanifest}"], // mjs: the pdf.js worker
        // Every chunk the shell can lazy-load is precached on purpose: an installed app
        // keeps running its cached version until the user accepts an update, and by
        // then the old hashed chunks are gone from the server. Only extra font
        // subsets are left out; if one is missing the browser falls back.
        // pdf.js's decoders and fonts (pdfjsAssets above) load on demand, from the network.
        globIgnores: ["**/*-{latin-ext,cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2", "pdfjs/**"],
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
