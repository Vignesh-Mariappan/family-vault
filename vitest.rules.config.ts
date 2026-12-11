import { defineConfig } from "vitest/config";

/**
 * Security-rules tests: real Firestore and Storage emulators, real rules
 * engine. Standalone on purpose (no app setup file: it fakes Firebase).
 * Run with `npm run test:rules` (needs Java 11+; downloads the emulators once).
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["rules-tests/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
