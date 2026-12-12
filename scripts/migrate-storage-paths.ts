/**
 * One-off migration for "files by path, never by download URL" (PLAN.md §2.6).
 * Run it on your own machine with a service-account key. It never runs by itself.
 *
 *   node scripts/migrate-storage-paths.ts --key ./service-account.json --bucket <bucket> [--step tokens|records|all] [--apply]
 *
 * Without --apply it only reports what it would change (dry run).
 *
 * Steps (run them in this order, see README → "Securing file links"):
 *  1. tokens:  every object under documents/ and household/ gets a new
 *              download token that nobody is given. Every download URL ever
 *              made (saved in a record, pasted in a chat, kept in a browser
 *              history) stops working. Safe while older app versions are
 *              still open: when a link fails they read through the SDK.
 *  2. records: every file entry in users/* and households/* gets `path`
 *              (read from its download URL) and loses `url`. Run it once
 *              everyone has the new app version (it shows "Reload" when an
 *              update is waiting): older versions need `url` to open files.
 *
 * Both steps are idempotent: run them again any time (e.g. after someone
 * used an old version to upload).
 *
 * Firebase keeps at least one download token per object, and makes a new one
 * when an allowed user reads an object that has none: tokens can only be
 * replaced, never removed for good. What protects files is that nobody is
 * ever handed one: the app reads by path through the security rules.
 */
import { readFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

type Data = Record<string, unknown>;

const STORAGE_HOST = "firebasestorage.googleapis.com";

/** The Storage path inside a download URL of `bucket`, or null for anything else. */
export function pathFromUrl(url: string, bucket: string): string | null {
  try {
    const u = new URL(url);
    const match = /^\/v0\/b\/([^/]+)\/o\/([^/]+)$/.exec(u.pathname);
    if (u.hostname !== STORAGE_HOST || !match || decodeURIComponent(match[1]) !== bucket) return null;
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}

export interface RecordMigration {
  /** The new `documents` map, or null if nothing changes. */
  documents: Data | null;
  /** File entries that got a path (or just lost a redundant url). */
  migrated: number;
  /** File entries left as they are: a url that isn't one of this bucket's download URLs. */
  unresolved: number;
}

/** `documents` with every file entry keyed by path and no download URL. Pure. */
export function migrateDocuments(documents: unknown, bucket: string): RecordMigration {
  let migrated = 0;
  let unresolved = 0;
  if (!documents || typeof documents !== "object") return { documents: null, migrated, unresolved };
  const out: Data = {};
  for (const [category, list] of Object.entries(documents as Data)) {
    out[category] = !Array.isArray(list)
      ? list
      : list.map((doc: Data) =>
          !doc || !Array.isArray(doc.files)
            ? doc
            : {
                ...doc,
                files: (doc.files as Data[]).map((file) => {
                  if (!file || typeof file.url !== "string") return file;
                  const path = typeof file.path === "string" && file.path ? file.path : pathFromUrl(file.url, bucket);
                  if (!path) {
                    unresolved++;
                    return file;
                  }
                  migrated++;
                  const rest = Object.fromEntries(Object.entries(file).filter(([key]) => key !== "url"));
                  return { ...rest, path };
                }),
              }
        );
  }
  return { documents: migrated ? out : null, migrated, unresolved };
}

// ------------------------------------------------------------------ cli ---

const FOLDERS = ["documents/", "household/"];
const COLLECTIONS = ["users", "households"];
const CONCURRENCY = 8;

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const keyFile = arg("key");
  const bucketName = arg("bucket")?.trim();
  const step = arg("step") ?? "all";
  const apply = process.argv.includes("--apply");
  if (!keyFile || !bucketName || !["tokens", "records", "all"].includes(step)) {
    console.error("Usage: node scripts/migrate-storage-paths.ts --key <service-account.json> --bucket <bucket> [--step tokens|records|all] [--apply]");
    process.exit(2);
  }

  const { cert, initializeApp } = await import("firebase-admin/app");
  const key = JSON.parse(readFileSync(keyFile, "utf8"));
  const app = initializeApp({ credential: cert(key), projectId: key.project_id });
  console.log(`${apply ? "APPLYING" : "DRY RUN (add --apply to change anything)"}: project ${key.project_id}, bucket ${bucketName}, step ${step}`);

  let failures = 0;

  if (step === "tokens" || step === "all") {
    const { getStorage } = await import("firebase-admin/storage");
    const bucket = getStorage(app).bucket(bucketName);
    for (const prefix of FOLDERS) {
      const [files] = await bucket.getFiles({ prefix });
      let done = 0;
      let next = 0;
      const lane = async () => {
        while (next < files.length) {
          const file = files[next++];
          if (!apply) continue;
          try {
            // Clear, then set: setting alone can add to the token list instead of replacing it.
            await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
            await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: crypto.randomUUID() } });
            done++;
          } catch (error) {
            if ((error as { code?: number }).code === 404) continue; // deleted meanwhile
            failures++;
            console.error(`  token of an object under ${prefix} failed:`, (error as Error).message);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, lane));
      console.log(`tokens: ${prefix} ${files.length} object(s)${apply ? `, ${done} replaced` : " would get a new token"}`);
    }
  }

  if (step === "records" || step === "all") {
    const { getFirestore } = await import("firebase-admin/firestore");
    const db = getFirestore(app);
    for (const collection of COLLECTIONS) {
      let records = 0;
      let files = 0;
      let unresolved = 0;
      for (const ref of await db.collection(collection).listDocuments()) {
        try {
          // A transaction per record, so an upload or edit happening now isn't lost.
          const result = await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const migration = migrateDocuments(snap.get("documents"), bucketName);
            if (apply && migration.documents) tx.update(ref, { documents: migration.documents });
            return migration;
          });
          if (result.documents) records++;
          files += result.migrated;
          unresolved += result.unresolved;
          if (result.unresolved) console.warn(`  ${collection}/${ref.id}: ${result.unresolved} file(s) with a URL that isn't this bucket's, left as is`);
        } catch (error) {
          failures++;
          console.error(`  ${collection}/${ref.id} failed:`, (error as Error).message);
        }
      }
      console.log(`records: ${collection} ${records} record(s), ${files} file entr${files === 1 ? "y" : "ies"} ${apply ? "migrated" : "to migrate"}${unresolved ? `, ${unresolved} unresolved` : ""}`);
    }
  }

  if (failures) {
    console.error(`${failures} failure(s): run the same command again.`);
    process.exit(1);
  }
  console.log(apply ? "Done." : "Dry run finished: nothing was changed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
