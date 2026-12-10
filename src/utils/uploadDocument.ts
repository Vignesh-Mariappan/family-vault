import { storage, db } from "../firebase/firebase";
import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
  type StorageReference,
} from "firebase/storage";
import { doc, updateDoc, arrayUnion } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { compressFile } from "./compressFile";

// ------------------------------------------------------------ progress ---

export type FileUploadStatus = "waiting" | "compressing" | "uploading" | "done" | "failed";

export interface FileUploadProgress {
  name: string;
  status: FileUploadStatus;
  bytesTransferred: number;
  /** Original size until compression finishes, then the size actually uploaded. */
  totalBytes: number;
}

export interface UploadResult {
  documentId: string;
  bytesSaved: number;
}

export interface UploadOptions {
  compress?: boolean;
  onProgress?: (files: FileUploadProgress[]) => void;
}

// ----------------------------------------------- leave-page protection ---

/** Uploads continue in the background after the drawer closes; closing the
 *  tab would silently drop them, so ask the browser to confirm first. */
let uploadsInFlight = 0;
const warnBeforeUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = ""; // required by some browsers to show the prompt
};
const trackUpload = async <T>(work: () => Promise<T>): Promise<T> => {
  if (uploadsInFlight++ === 0) window.addEventListener("beforeunload", warnBeforeUnload);
  try {
    return await work();
  } finally {
    if (--uploadsInFlight === 0) window.removeEventListener("beforeunload", warnBeforeUnload);
  }
};

// ------------------------------------------------------ orphan cleanup ---

/**
 * When an upload fails partway, the files already uploaded have no Firestore
 * record: invisible, undeletable from the app, but still readable via their
 * URL. We delete them. The usual cause of failure is a lost connection,
 * which makes those deletes fail too, so failed deletes are remembered in
 * localStorage and retried when the connection returns or the app reloads.
 */
const PENDING_CLEANUP_KEY = "pendingStorageCleanup";

const readPendingCleanup = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_CLEANUP_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
};

const writePendingCleanup = (paths: string[]) => {
  if (paths.length) localStorage.setItem(PENDING_CLEANUP_KEY, JSON.stringify(paths));
  else localStorage.removeItem(PENDING_CLEANUP_KEY);
};

/** Delete these storage paths; returns the ones that could not be deleted yet. */
const deletePaths = async (paths: string[]): Promise<string[]> => {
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

const cleanUpOrphans = async (paths: string[]) => {
  if (!paths.length) return;
  const failed = await deletePaths(paths);
  if (failed.length) {
    writePendingCleanup([...new Set([...readPendingCleanup(), ...failed])]);
    console.warn(`Will retry deleting ${failed.length} partially uploaded file(s) later.`);
  }
};

window.addEventListener("online", () => void retryPendingCleanup());
void retryPendingCleanup(); // leftovers from a previous session

// -------------------------------------------------------------- upload ---

/** Two files in one upload can share a name (e.g. scan.png and scan.jpg both
 *  become scan.jpg after compression): suffix duplicates so neither is overwritten. */
const uniqueName = (name: string, taken: Set<string>) => {
  let candidate = name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 1; taken.has(candidate); i++) candidate = `${base} (${i})${ext}`;
  taken.add(candidate);
  return candidate;
};

const uploadWithProgress = (
  fileRef: StorageReference,
  file: File,
  onBytes: (transferred: number, total: number) => void
) =>
  new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(fileRef, file, { contentType: file.type || undefined });
    task.on(
      "state_changed",
      (snap) => onBytes(snap.bytesTransferred, snap.totalBytes),
      reject,
      () => resolve()
    );
  });

export const uploadDocument = (
  userId: string,
  category: string, // Categories value or a custom category id
  title: string,
  files: File[],
  options: UploadOptions = {}
) => trackUpload(() => uploadDocumentNow(userId, category, title, files, options));

const uploadDocumentNow = async (
  userId: string,
  category: string,
  title: string,
  files: File[],
  { compress = false, onProgress }: UploadOptions
): Promise<UploadResult> => {
  if (!files || files.length === 0) throw new Error("No files selected");
  void retryPendingCleanup();

  const progress: FileUploadProgress[] = files.map((f) => ({
    name: f.name,
    status: "waiting",
    bytesTransferred: 0,
    totalBytes: f.size,
  }));
  const emit = () => onProgress?.(progress.map((p) => ({ ...p })));
  const report = (i: number, patch: Partial<FileUploadProgress>) => {
    progress[i] = { ...progress[i], ...patch };
    emit();
  };
  emit();

  // The document id is the storage folder, so two documents with the same
  // title can no longer overwrite each other's files.
  const documentId = uuidv4();
  const uploadedFiles = [];
  const uploadedPaths: string[] = [];
  const takenNames = new Set<string>();
  let bytesSaved = 0;
  let current = 0;

  try {
    for (; current < files.length; current++) {
      const i = current;
      const original = files[i];

      let file = original;
      let compressed = false;
      if (compress) {
        report(i, { status: "compressing" });
        const result = await compressFile(original);
        file = result.file;
        compressed = result.compressed;
      }
      const name = uniqueName(file.name, takenNames);
      report(i, { name, status: "uploading", totalBytes: file.size });

      const path = `documents/${userId}/${category}/${documentId}/${name}`;
      const fileRef = ref(storage, path);
      // Record the path before uploading: a failure late in the upload can
      // still leave a finished object behind on the server.
      uploadedPaths.push(path);
      await uploadWithProgress(fileRef, file, (bytesTransferred, totalBytes) =>
        report(i, { bytesTransferred, totalBytes })
      );
      const url = await getDownloadURL(fileRef);
      report(i, { status: "done", bytesTransferred: file.size });

      bytesSaved += original.size - file.size;
      uploadedFiles.push({
        name,
        url,
        type: file.type,
        size: file.size,
        ...(compressed && { originalSize: original.size }),
      });
    }

    await updateDoc(doc(db, "users", userId), {
      [`documents.${category}`]: arrayUnion({
        id: documentId,
        title,
        files: uploadedFiles,
        uploadedAt: new Date().toISOString(),
      }),
    });
  } catch (error) {
    if (current < files.length) report(current, { status: "failed" });
    // All-or-nothing: without the Firestore record these files would be orphans.
    await cleanUpOrphans(uploadedPaths);
    throw error;
  }

  return { documentId, bytesSaved };
};
