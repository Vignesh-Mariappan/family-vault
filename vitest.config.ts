import { defineConfig, mergeConfig } from "vitest/config";
import path from "path";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: {
      // The CJS build would require() firebase/auth and bypass vi.mock.
      alias: [
        {
          find: /^react-firebase-hooks\/auth$/,
          replacement: path.resolve(__dirname, "node_modules/react-firebase-hooks/auth/dist/index.esm.js"),
        },
      ],
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      env: { VITE_ENCRYPTION_KEY: "test-encryption-key" },
      // Inline so vi.mock("firebase/auth") also reaches the library's own import.
      server: { deps: { inline: ["react-firebase-hooks"] } },
      restoreMocks: true,
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/test/**", "src/**/*.test.{ts,tsx}", "src/components/ui/**", "src/**/*.d.ts", "src/main.tsx"],
        reporter: ["text-summary", "json-summary"],
      },
    },
  })
);
