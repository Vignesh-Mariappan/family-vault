import type { StoredFile } from "@/types";

/**
 * Fetching a stored file's bytes, for the viewer, Share and Download. Files go
 * to memory only: `cache: "no-store"` keeps them out of the browser's HTTP
 * cache (family documents must not outlive sign-out on disk) and keeps a stale
 * cached response, e.g. from when files opened as plain links, from being
 * served instead of the file.
 *
 * Two ways in, in order:
 * 1. The saved download URL. Fast, but its token is a bearer secret that can
 *    go stale: it is replaced when someone is removed from or leaves the family
 *    (revokeFileLinks), and a record that missed the rewrite keeps a dead URL.
 *    A network blip (an iOS home-screen app resuming from the background drops
 *    its connections) is retried once.
 * 2. The Storage SDK (`getBlob`), signed in as the person: the security rules
 *    decide, not the token, so a stale URL still opens for anyone allowed to
 *    see the file. Loaded only when needed.
 */

export type FileFetchFailure = "network" | "not-found" | "denied" | "server";

export class FileFetchError extends Error {
  readonly reason: FileFetchFailure;
  /** What each attempt answered, as codes only (no URL, token or path): shown small on the error screen. */
  detail: string;
  constructor(reason: FileFetchFailure, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FileFetchError";
    this.reason = reason;
    this.detail = message;
  }
}

/** The codes behind a failure, for a bug report: e.g. "link: HTTP 403 · storage: storage/unauthorized". */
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

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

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

const fromStatus = (status: number): FileFetchFailure =>
  status === 404 ? "not-found" : status === 401 || status === 403 ? "denied" : "server";

/** One request to the download URL. Throws FileFetchError (or AbortError). */
const fetchUrl = async (url: string, signal?: AbortSignal): Promise<Blob> => {
  let response: Response;
  try {
    response = await fetch(url, { signal, cache: "no-store" });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new FileFetchError("network", `network (${(error as Error | null)?.message || "failed"})`, { cause: error });
  }
  if (!response.ok) throw new FileFetchError(fromStatus(response.status), `HTTP ${response.status}`);
  try {
    const type = response.headers.get("content-type") ?? "";
    return new Blob([await response.arrayBuffer()], { type });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new FileFetchError("network", "network (cut off)", { cause: error });
  }
};

const SDK_REASONS: Record<string, FileFetchFailure> = {
  "storage/object-not-found": "not-found",
  "storage/unauthorized": "denied",
  "storage/unauthenticated": "denied",
  "storage/retry-limit-exceeded": "network",
  "storage/canceled": "network",
  "storage/server-file-wrong-size": "server",
  "storage/unknown": "server",
};

/** Through the Storage SDK, under the security rules. Throws FileFetchError. */
const fetchWithSdk = async (url: string): Promise<Blob> => {
  try {
    const [{ storage }, { getBlob, ref }] = await Promise.all([import("@/lib/firebaseStorage"), import("firebase/storage")]);
    return await getBlob(ref(storage, url));
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? "";
    // Not a Storage URL ref() understands, or no SDK route: nothing better to say than "network".
    // Codes only: an SDK message can name the file's path.
    throw new FileFetchError(SDK_REASONS[code] ?? "network", code || (error as Error | null)?.name || "error", { cause: error });
  }
};

/**
 * The bytes of `file`. Rejects with an AbortError once `signal` aborts, else
 * with a FileFetchError whose reason is the most telling of the attempts.
 */
export const fetchStoredFileBlob = async (file: Pick<StoredFile, "url">, signal?: AbortSignal): Promise<Blob> => {
  let first: FileFetchError;
  try {
    return await fetchUrl(file.url, signal);
  } catch (error) {
    if (!(error instanceof FileFetchError)) throw error;
    first = error;
  }
  if (first.reason === "network") {
    await wait(RETRY_DELAY_MS, signal);
    try {
      return await fetchUrl(file.url, signal);
    } catch (error) {
      if (!(error instanceof FileFetchError)) throw error;
      first = error;
    }
  }
  try {
    const blob = await fetchWithSdk(file.url);
    if (signal?.aborted) throw abortError();
    return blob;
  } catch (error) {
    if (signal?.aborted || isAbort(error)) throw isAbort(error) ? error : abortError();
    const second = error as FileFetchError;
    const detail = `link: ${first.message} · storage: ${second.message}`;
    console.warn(`Couldn't fetch a file (${detail}).`);
    // The SDK knows better than an opaque network failure; otherwise keep the URL's answer.
    const failure = first.reason === "network" ? second : first;
    failure.detail = detail;
    throw failure;
  }
};

/** `fetchStoredFileBlob` as a `File` with the stored name and MIME type (what Share and the viewer need). */
export const fetchStoredFile = async (file: Pick<StoredFile, "name" | "url" | "type">, signal?: AbortSignal): Promise<File> => {
  const blob = await fetchStoredFileBlob(file, signal);
  const type = file.type || blob.type || "application/octet-stream";
  return new File([blob], file.name, { type });
};
