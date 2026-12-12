import type { StoredFile } from "@/types";

/**
 * Where a stored file lives in Cloud Storage. Files are always reached by
 * path through the Storage SDK, so the security rules decide every read.
 *
 * Records written before paths were saved have only `url`, a download URL
 * whose token is a bearer secret (it skips the rules). We never use the
 * token: the path is read out of the URL, and the URL itself is ignored.
 * `scripts/migrate-storage-paths.mjs` rewrites those records.
 */

/** "documents/uid/..." from a Firebase download URL (any host: production or emulator), or null. */
export const pathFromDownloadUrl = (url: string): string | null => {
  try {
    const match = /^\/v0\/b\/[^/]+\/o\/([^/]+)$/.exec(new URL(url).pathname);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
};

/**
 * A storage path, or a legacy download URL turned into its path. Anything
 * else (including a URL that isn't a Storage download URL) gives "".
 */
export const toStoragePath = (pathOrUrl: string): string =>
  /^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl) ? pathFromDownloadUrl(pathOrUrl) ?? "" : pathOrUrl;

/** The file's Storage path ("" if the record has neither a path nor a usable URL). Also its identity within a document. */
export const storagePath = (file: Pick<StoredFile, "path" | "url">): string =>
  (typeof file.path === "string" && file.path) || (typeof file.url === "string" ? toStoragePath(file.url) : "");

/** True when `path` is inside the vault folder `root` (no trailing slash) and has no "." or ".." segment. */
export const isInFolder = (path: string, root: string): boolean =>
  path.startsWith(`${root}/`) && !path.split("/").some((segment) => segment === "." || segment === "..");
