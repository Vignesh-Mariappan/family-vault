import type { StoredFile } from "@/types";
import { storagePath } from "@/lib/storedFile";

/**
 * Fetching a stored file's bytes, for the viewer, Share and Download. Files go
 * to memory only, never to a cache on disk (family documents must not
 * outlive sign-out).
 *
 * Only through the Storage SDK (`getBlob`), signed in as the person: the
 * security rules decide every read. Download URLs are never used, even when
 * an old record still has one: their token is a bearer secret that skips the
 * rules (see lib/storedFile.ts). A network failure (an iOS home-screen app
 * resuming from the background drops its connections) is retried once.
 */

export type FileFetchFailure = "network" | "not-found" | "denied" | "server";

export class FileFetchError extends Error {
  readonly reason: FileFetchFailure;
  /** What the read answered, as codes only (no path): shown small on the error screen. */
  detail: string;
  constructor(reason: FileFetchFailure, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FileFetchError";
    this.reason = reason;
    this.detail = message;
  }
}

/** The codes behind a failure, for a bug report: e.g. "storage: storage/unauthorized". */
export const fileFetchDetail = (error: unknown): string =>
  error instanceof FileFetchError ? error.detail : error instanceof Error ? error.name : "unknown";

/** What the viewer says when a file can't be fetched. */
export const describeFileFetchFailure = (error: unknown): string => {
  switch (error instanceof FileFetchError ? error.reason : "network") {
    case "not-found":
      return "This file is missing from storage. Someone may have deleted it.";
    case "denied":
      return "You don't have access to this file any more.";
    case "server":
      return "The storage server had a problem. Try again in a moment.";
    default:
      return "Check your connection and try again.";
  }
};

const RETRY_DELAY_MS = 600;

const abortError = () => new DOMException("The fetch was aborted", "AbortError");

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(abortError());
      },
      { once: true }
    );
  });

const SDK_REASONS: Record<string, FileFetchFailure> = {
  "storage/object-not-found": "not-found",
  "storage/unauthorized": "denied",
  "storage/unauthenticated": "denied",
  "storage/retry-limit-exceeded": "network",
  "storage/canceled": "network",
  "storage/server-file-wrong-size": "server",
  "storage/unknown": "server",
};

/** One read through the Storage SDK, under the security rules. Throws FileFetchError. */
const fetchWithSdk = async (path: string): Promise<Blob> => {
  // An empty path would be the bucket's root: never ask for it.
  if (!path) throw new FileFetchError("not-found", "storage: no path");
  try {
    const [{ storage }, { getBlob, ref }] = await Promise.all([import("@/lib/firebaseStorage"), import("firebase/storage")]);
    return await getBlob(ref(storage, path));
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? "";
    // Codes only: an SDK message can name the file's path.
    throw new FileFetchError(SDK_REASONS[code] ?? "network", `storage: ${code || (error as Error | null)?.name || "error"}`, { cause: error });
  }
};

/**
 * The bytes of `file`. Rejects with an AbortError once `signal` aborts, else
 * with a FileFetchError. (`getBlob` can't be cancelled: an aborted read is
 * dropped when it finishes.)
 */
export const fetchStoredFileBlob = async (file: Pick<StoredFile, "path" | "url">, signal?: AbortSignal): Promise<Blob> => {
  const path = storagePath(file);
  const attempt = async () => {
    if (signal?.aborted) throw abortError();
    const blob = await fetchWithSdk(path);
    if (signal?.aborted) throw abortError();
    return blob;
  };
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof FileFetchError) || error.reason !== "network") throw report(error);
  }
  await wait(RETRY_DELAY_MS, signal);
  try {
    return await attempt();
  } catch (error) {
    throw report(error);
  }
};

const report = (error: unknown) => {
  if (error instanceof FileFetchError) console.warn(`Couldn't fetch a file (${error.detail}).`);
  return error;
};

/** `fetchStoredFileBlob` as a `File` with the stored name and MIME type (what Share and the viewer need). */
export const fetchStoredFile = async (file: Pick<StoredFile, "name" | "path" | "url" | "type">, signal?: AbortSignal): Promise<File> => {
  const blob = await fetchStoredFileBlob(file, signal);
  const type = file.type || blob.type || "application/octet-stream";
  return new File([blob], file.name, { type });
};
