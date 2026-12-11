/**
 * The production bundle must not carry the legacy encryption key once legacy
 * support is gone. Skipped while lib/legacyCrypto.ts is still needed (the
 * migration window: members' old lists, and the retired Household list):
 * until then the key is in a lazily loaded chunk, which is still public.
 *
 * TODO(legacy-vault): un-skip when lib/legacyCrypto.ts, crypto-js and
 * VITE_ENCRYPTION_KEY are removed. It builds the app (~30 s).
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MARKER = "bundle-canary-legacy-key-7f3a";

describe("production bundle", () => {
  it.skip("contains no VITE_ENCRYPTION_KEY value and no crypto-js", () => {
    const out = mkdtempSync(join(tmpdir(), "fv-bundle-"));
    try {
      execFileSync("npx", ["vite", "build", "--outDir", out, "--emptyOutDir"], {
        env: { ...process.env, VITE_ENCRYPTION_KEY: MARKER },
        stdio: "pipe",
      });
      const files = readdirSync(join(out, "assets")).filter((f) => f.endsWith(".js"));
      for (const file of files) {
        const code = readFileSync(join(out, "assets", file), "utf8");
        expect(code, file).not.toContain(MARKER);
        expect(code, file).not.toContain("VITE_ENCRYPTION_KEY");
        expect(code, file).not.toMatch(/CryptoJS|Malformed UTF-8 data/);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
