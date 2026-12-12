import type { StoredFile } from "@/types";

/**
 * Sharing files to other apps through the system share sheet (Web Share API
 * level 2). Shares the files themselves, never their download URLs: a Storage
 * download URL is a bearer token that bypasses the security rules and lives
 * until the file's token is replaced, so a link sent to a chat would outlive
 * any later removal from the family.
 */

/** Android/iOS browsers, installed PWAs, Safari and Chromium on Windows/ChromeOS. Not Firefox desktop. */
export const canShareFiles = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function";

/** Downloads one stored file into a `File` the share sheet accepts (name and MIME type kept). */
export const fetchShareableFile = async (file: Pick<StoredFile, "name" | "url" | "type">, signal?: AbortSignal) => {
  const response = await fetch(file.url, { signal });
  if (!response.ok) throw new Error(`Failed to fetch ${file.name}: ${response.status}`);
  const type = file.type || response.headers.get("content-type") || "application/octet-stream";
  return new File([await response.arrayBuffer()], file.name, { type });
};

export type ShareOutcome = "shared" | "cancelled" | "unsupported";

/**
 * Opens the share sheet with `files`. Must run inside the click handler with
 * the files already fetched: Safari refuses `share()` once an `await` has
 * consumed the click's user activation.
 * Throws on any failure other than the person dismissing the sheet.
 */
export const shareFiles = async (files: File[]): Promise<ShareOutcome> => {
  if (!canShareFiles() || !navigator.canShare({ files })) return "unsupported";
  try {
    // Files only: a title or text becomes a separate message in some apps (WhatsApp, Mail).
    await navigator.share({ files });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    throw error;
  }
};
