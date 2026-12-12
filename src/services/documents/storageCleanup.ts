import { deleteObject, ref } from "firebase/storage";
import { storage } from "@/lib/firebaseStorage";
import { readLocal, removeLocal, STORAGE_KEYS, writeLocal } from "@/lib/localStore";
import { toStoragePath } from "@/lib/storedFile";

/**
 * Storage objects nothing in Firestore points to any more get deleted here:
 * files removed from a document by an edit, and the files of a deleted
 * document. Also, when an upload fails partway, the files already uploaded have no Firestore
 * record: invisible, undeletable from the app, but still readable via their
 * path. We delete them. The usual cause of failure is a lost connection,
 * which makes those deletes fail too, so failed deletes are remembered in
 * localStorage and retried when the connection returns or the app reloads.
 */
const PENDING_CLEANUP_KEY = STORAGE_KEYS.pendingStorageCleanup;

/**
 * Paths waiting to be deleted. Older versions queued download URLs, whose
 * token is a secret that skips the security rules: they come back as paths
 * here, and the first write replaces them on disk.
 */
export const readPendingCleanup = (): string[] => {
  try {
    const value = JSON.parse(readLocal(PENDING_CLEANUP_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((p): p is string => typeof p === "string").map(toStoragePath).filter(Boolean))];
  } catch {
    return [];
  }
};

export const writePendingCleanup = (paths: string[]) => {
  if (paths.length) writeLocal(PENDING_CLEANUP_KEY, JSON.stringify(paths));
  else removeLocal(PENDING_CLEANUP_KEY);
};

/** Delete these storage paths; returns the ones that could not be deleted yet. */
export const deletePaths = async (paths: string[]): Promise<string[]> => {
  const results = await Promise.allSettled(paths.map((path) => deleteObject(ref(storage, path))));
  return paths.filter((_, i) => {
    const r = results[i];
    if (r.status === "fulfilled") return false;
    const code = (r.reason as { code?: string })?.code;
    if (code === "storage/object-not-found") return false; // never finished uploading, or already gone
    // Not ours to delete (e.g. another account signed in now): give up rather than retry forever.
    if (code === "storage/unauthorized") return false;
    return true;
  });
};

let cleanupRunning = false;
export const retryPendingCleanup = async () => {
  if (cleanupRunning || !navigator.onLine) return;
  const pending = readPendingCleanup();
  if (!pending.length) return;
  cleanupRunning = true;
  try {
    const stillPending = await deletePaths(pending);
    // Re-read: a failed upload may have added paths while we were deleting.
    const added = readPendingCleanup().filter((p) => !pending.includes(p));
    writePendingCleanup([...stillPending, ...added]);
  } finally {
    cleanupRunning = false;
  }
};

export const cleanUpOrphans = async (paths: string[]) => {
  if (!paths.length) return;
  const failed = await deletePaths(paths);
  if (failed.length) {
    queueForCleanup(failed);
    console.warn(`Will retry deleting ${failed.length} file(s) later.`);
  }
};

let listening = false;
/** Retry whenever the connection returns (failed deletes are usually caused by going offline). */
const retryWhenOnline = () => {
  if (listening) return;
  listening = true;
  window.addEventListener("online", () => void retryPendingCleanup());
};

/** Remember paths whose deletion failed, to retry later. */
export const queueForCleanup = (paths: string[]) => {
  if (!paths.length) return;
  writePendingCleanup([...new Set([...readPendingCleanup(), ...paths])]);
  retryWhenOnline();
};

/**
 * Retries leftovers from a previous session now, and again whenever the
 * connection returns. main.tsx calls this at startup only when something is
 * pending, so Cloud Storage isn't loaded otherwise.
 */
export const startStorageCleanup = () => {
  retryWhenOnline();
  // Rewrite a queue saved by an older version, so no download URL stays on disk.
  writePendingCleanup(readPendingCleanup());
  void retryPendingCleanup();
};
