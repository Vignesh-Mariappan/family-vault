/**
 * `npm run demo`: the real app with Firebase replaced by the in-memory fake
 * from the test suite and seeded with a fictional family. No network, no
 * Firebase project, nothing persisted. For UI work and reviews only.
 */
import path from "path";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import baseConfig from "./vite.config";

const demoEntry = (): Plugin => ({
  name: "family-vault-demo-entry",
  transformIndexHtml: (html) => html.replace("/src/main.tsx", "/demo/main.tsx"),
});

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [demoEntry()],
    define: { "import.meta.env.VITE_ENCRYPTION_KEY": JSON.stringify("demo-key") },
    resolve: {
      alias: [
        { find: /^firebase\/app$/, replacement: path.resolve(__dirname, "demo/firebase-app.ts") },
        { find: /^firebase\/auth$/, replacement: path.resolve(__dirname, "demo/firebase-auth.ts") },
        { find: /^firebase\/firestore$/, replacement: path.resolve(__dirname, "demo/firebase-firestore.ts") },
        { find: /^firebase\/storage$/, replacement: path.resolve(__dirname, "demo/firebase-storage.ts") },
      ],
    },
    build: { target: "es2022", outDir: "dist-demo" },
  })
);
