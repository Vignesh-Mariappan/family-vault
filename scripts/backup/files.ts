/**
 * Pure logic shared by the backup scripts (verify.ts, relink.ts). No SDK
 * imports here, so it is unit-tested with the app's tests
 * (src/__tests__/backup.scripts.test.ts).
 *
 * A vault record (users/{uid} or households/{familyId}) keeps each file as a
 * Firebase download URL: bucket + object path + download token. After a
 * restore those three can all be wrong:
 *   - the bucket, if the files were restored into another bucket/project;
 *   - the token, if the record and the object come from different days (the
 *     nightly file copy doesn't copy metadata-only changes, such as the new
 *     tokens issued when someone leaves the family);
 *   - worse, a restored object can bring back a token that was revoked on
 *     purpose (api/membership.ts revokeFileLinks), re-opening old links.
 * So every restore ends with relink.ts: a fresh token on every object and the
 * saved URLs rewritten to match.
 */
import { downloadUrl, rewriteUrls } from "../../api/membership.ts";

export { downloadUrl, rewriteUrls };

const STORAGE_HOST = "firebasestorage.googleapis.com";

export interface ParsedUrl {
  bucket: string;
  path: string;
  token: string | null;
}

/** Bucket, object path and token of a Firebase download URL, any bucket; null for anything else. */
export function parseDownloadUrl(url: string): ParsedUrl | null {
  try {
    const u = new URL(url);
    const match = /^\/v0\/b\/([^/]+)\/o\/([^/]+)$/.exec(u.pathname);
    if (u.hostname !== STORAGE_HOST || !match) return null;
    return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]), token: u.searchParams.get("token") };
  } catch {
    return null;
  }
}

export interface VaultRecord {
  /** Firestore path: users/{uid} or households/{familyId}. */
  path: string;
  /** The vault's own Storage folder, with a trailing slash. */
  folder: string;
  documents: unknown;
}

/** The Storage folder a vault's files must live in (see src/lib/vault.ts). */
export const vaultFolder = (collection: "users" | "households", id: string) =>
  collection === "users" ? `documents/${id}/` : `household/${id}/`;

export interface FileRef {
  url: string;
  /** Size saved in the record, if any. */
  size: number | null;
  parsed: ParsedUrl | null;
  /** True when the object path is inside the vault's own folder. */
  inFolder: boolean;
}

/** Every file of a vault record, malformed entries included (parsed: null). */
export function fileRefs(vault: VaultRecord): FileRef[] {
  const out: FileRef[] = [];
  const documents = (vault.documents ?? {}) as Record<string, unknown>;
  for (const docs of Object.values(documents)) {
    if (!Array.isArray(docs)) continue;
    for (const doc of docs as { files?: unknown }[]) {
      if (!Array.isArray(doc?.files)) continue;
      for (const file of doc.files as { url?: unknown; size?: unknown }[]) {
        if (typeof file?.url !== "string") continue;
        const parsed = parseDownloadUrl(file.url);
        out.push({
          url: file.url,
          size: typeof file.size === "number" ? file.size : null,
          parsed,
          inFolder: !!parsed && parsed.path.startsWith(vault.folder),
        });
      }
    }
  }
  return out;
}

/** What a Storage object looks like to these scripts; null when it doesn't exist. */
export interface ObjectInfo {
  size: number;
  tokens: string[];
}

export interface VerifyReport {
  files: number;
  present: number;
  missing: string[];
  unparseable: string[];
  outsideFolder: string[];
  sizeMismatch: string[];
  /** Present, but the saved URL's token isn't on the object: needs relink.ts after a restore. */
  staleToken: number;
}

export const emptyReport = (): VerifyReport => ({
  files: 0,
  present: 0,
  missing: [],
  unparseable: [],
  outsideFolder: [],
  sizeMismatch: [],
  staleToken: 0,
});

/** Checks one vault's files against a bucket (read only). Adds to `report`. */
export async function verifyVault(
  vault: VaultRecord,
  stat: (path: string) => Promise<ObjectInfo | null>,
  report: VerifyReport
): Promise<void> {
  for (const ref of fileRefs(vault)) {
    report.files++;
    const label = `${vault.path}: ${ref.parsed?.path ?? ref.url}`;
    if (!ref.parsed) {
      report.unparseable.push(label);
      continue;
    }
    if (!ref.inFolder) report.outsideFolder.push(label);
    const info = await stat(ref.parsed.path);
    if (!info) {
      report.missing.push(label);
      continue;
    }
    report.present++;
    if (ref.size !== null && ref.size !== info.size) report.sizeMismatch.push(`${label} (record ${ref.size}, object ${info.size})`);
    if (!ref.parsed.token || !info.tokens.includes(ref.parsed.token)) report.staleToken++;
  }
}

export interface RelinkDeps {
  stat: (path: string) => Promise<ObjectInfo | null>;
  /** Replaces the object's download token(s) with `token`. */
  setToken: (path: string, token: string) => Promise<void>;
  newToken: () => string;
  /** Rewrites the vault record's documents in one transaction (re-reading it). */
  commit: (vaultPath: string, replacements: Map<string, string>) => Promise<boolean>;
}

export interface RelinkResult {
  relinked: number;
  missing: string[];
  skipped: string[];
  committed: boolean;
}

/**
 * Gives every file of the vault that exists in `bucket` a fresh token and
 * points its saved URL at `bucket` with that token. Files outside the vault's
 * own folder, unparseable URLs and missing objects are left alone and reported.
 * With apply: false nothing is written (dry run).
 */
export async function relinkVault(vault: VaultRecord, bucket: string, deps: RelinkDeps, apply: boolean): Promise<RelinkResult> {
  const result: RelinkResult = { relinked: 0, missing: [], skipped: [], committed: false };
  const replacements = new Map<string, string>();
  // One token per object: two saved URLs for the same object must both keep working.
  const tokenByPath = new Map<string, string>();
  for (const ref of fileRefs(vault)) {
    if (replacements.has(ref.url)) continue;
    if (!ref.parsed || !ref.inFolder) {
      result.skipped.push(`${vault.path}: ${ref.parsed?.path ?? ref.url}`);
      continue;
    }
    const path = ref.parsed.path;
    let token = tokenByPath.get(path);
    if (!token) {
      if (!(await deps.stat(path))) {
        result.missing.push(`${vault.path}: ${path}`);
        continue;
      }
      token = deps.newToken();
      if (apply) await deps.setToken(path, token);
      tokenByPath.set(path, token);
    }
    replacements.set(ref.url, downloadUrl(bucket, path, token));
    result.relinked++;
  }
  if (apply && replacements.size) result.committed = await deps.commit(vault.path, replacements);
  return result;
}

/** "--key value" and "--flag" arguments. */
export function parseArgs(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}
