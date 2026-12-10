import { storage, db } from "../firebase/firebase";
import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
  type StorageReference,
} from "firebase/storage";
import { doc, getDoc, updateDoc, arrayUnion, runTransaction } from "firebase/firestore";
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

/** A file as stored in users/{uid}.documents.<category>[].files */
export interface StoredFile {
  name: string;
  url: string;
  type: string;
  size: number;
  originalSize?: number;
}

/** One entry of users/{uid}.documents.<category> */
export interface StoredDocument {
  id: string;
  title: string;
  uploadedAt: string;
  updatedAt?: string;
  files: StoredFile[];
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
 * Storage objects nothing in Firestore points to any more get deleted here:
 * files removed from a document by an edit, and the files of a deleted
 * document. Also, when an upload fails partway, the files already uploaded have no Firestore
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

/** Delete these storage paths (or download URLs); returns the ones that could not be deleted yet. */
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
    console.warn(`Will retry deleting ${failed.length} file(s) later.`);
  }
};

window.addEventListener("online", () => void retryPendingCleanup());
void retryPendingCleanup(); // leftovers from a previous session

// -------------------------------------------------------------- upload ---

/** Two files in one document can share a name (e.g. scan.png and scan.jpg both
 *  become scan.jpg after compression): suffix duplicates so neither is
 *  overwritten and both survive "Download as zip". Case-insensitive, since
 *  zip tools on Windows and macOS are. */
const uniqueName = (name: string, taken: Set<string>) => {
  let candidate = name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 1; taken.has(candidate.toLowerCase()); i++) candidate = `${base} (${i})${ext}`;
  taken.add(candidate.toLowerCase());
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

/**
 * Something to upload: a File, or a file still being produced (e.g. a
 * scanned page being processed), so uploading can start before every file
 * is ready.
 */
export type UploadSource =
  | File
  | { name: string; /** Size used for progress until the file exists. */ estimatedSize: number; load: () => Promise<File> };

/** Files uploaded at the same time: hides per-request latency on mobile without starving any one upload. */
const UPLOAD_CONCURRENCY = 3;

const sourceName = (s: UploadSource) => s.name;
const sourceSize = (s: UploadSource) => (s instanceof File ? s.size : s.estimatedSize);

/**
 * Compresses (optionally) and uploads files into `folder`, up to
 * UPLOAD_CONCURRENCY at a time, reporting per-file progress. Results keep
 * the input order. Every path is pushed to `uploadedPaths` before its upload
 * starts, so the caller can clean up on failure; on the first failure no
 * new file is started, and the ones already running are awaited (so their
 * paths are known) before the error is thrown.
 */
const uploadFiles = async (
  folder: string,
  sources: UploadSource[],
  {
    compress,
    takenNames,
    uploadedPaths,
    storageName = (name) => name,
    onProgress,
  }: {
    compress: boolean;
    /** Lower-cased names already used in the document. */
    takenNames: Set<string>;
    uploadedPaths: string[];
    /** Object name in Storage for a file's display name. */
    storageName?: (name: string) => string;
    onProgress?: (files: FileUploadProgress[]) => void;
  }
): Promise<{ uploadedFiles: StoredFile[]; bytesSaved: number }> => {
  const progress: FileUploadProgress[] = sources.map((s) => ({
    name: sourceName(s),
    status: "waiting",
    bytesTransferred: 0,
    totalBytes: sourceSize(s),
  }));
  const emit = () => onProgress?.(progress.map((p) => ({ ...p })));
  const report = (i: number, patch: Partial<FileUploadProgress>) => {
    progress[i] = { ...progress[i], ...patch };
    emit();
  };
  emit();

  const results: StoredFile[] = new Array(sources.length);
  let bytesSaved = 0;
  let next = 0;
  let failure: { error: unknown } | null = null;

  const uploadOne = async (i: number) => {
    const source = sources[i];
    report(i, { status: "compressing" });
    const original = source instanceof File ? source : await source.load();
    let file = original;
    let compressed = false;
    if (compress) {
      const result = await compressFile(original);
      file = result.file;
      compressed = result.compressed;
    }
    if (failure) return; // another file failed meanwhile: don't start uploading this one
    const name = uniqueName(file.name, takenNames);
    report(i, { name, status: "uploading", totalBytes: file.size });

    const path = `${folder}/${storageName(name)}`;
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
    results[i] = {
      name,
      url,
      type: file.type,
      size: file.size,
      ...(compressed && { originalSize: original.size }),
    };
  };

  const lane = async () => {
    while (!failure && next < sources.length) {
      const i = next++;
      try {
        await uploadOne(i);
      } catch (error) {
        report(i, { status: "failed" });
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, sources.length) }, lane));
  if (failure) throw (failure as { error: unknown }).error;
  return { uploadedFiles: results, bytesSaved };
};

export const uploadDocument = (
  userId: string,
  category: string, // Categories value or a custom category id
  title: string,
  files: UploadSource[],
  options: UploadOptions = {}
) => trackUpload(() => uploadDocumentNow(userId, category, title, files, options));

const uploadDocumentNow = async (
  userId: string,
  category: string,
  title: string,
  files: UploadSource[],
  { compress = false, onProgress }: UploadOptions
): Promise<UploadResult> => {
  if (!files || files.length === 0) throw new Error("No files selected");
  void retryPendingCleanup();

  // The document id is the storage folder, so two documents with the same
  // title can no longer overwrite each other's files.
  const documentId = uuidv4();
  const uploadedPaths: string[] = [];

  try {
    const { uploadedFiles, bytesSaved } = await uploadFiles(
      `documents/${userId}/${category}/${documentId}`,
      files,
      { compress, takenNames: new Set(), uploadedPaths, onProgress }
    );

    await updateDoc(doc(db, "users", userId), {
      [`documents.${category}`]: arrayUnion({
        id: documentId,
        title,
        files: uploadedFiles,
        uploadedAt: new Date().toISOString(),
      }),
    });
    return { documentId, bytesSaved };
  } catch (error) {
    // All-or-nothing: without the Firestore record these files would be orphans.
    await cleanUpOrphans(uploadedPaths);
    throw error;
  }
};

// ---------------------------------------------------------------- edit ---

/**
 * Only one document is edited at a time, app-wide: a second edit is refused
 * until the first has saved (or failed). Components subscribe to show which
 * document is being saved and to disable the other Edit buttons.
 */
let activeEdit: string | null = null;
const editListeners = new Set<() => void>();
const setActiveEdit = (documentId: string | null) => {
  activeEdit = documentId;
  editListeners.forEach((listener) => listener());
};
export const getActiveEdit = () => activeEdit;
export const subscribeActiveEdit = (listener: () => void) => {
  editListeners.add(listener);
  return () => void editListeners.delete(listener);
};

export interface DocumentEdit {
  title: string;
  /** URLs of existing files to remove. Kept + new files must be at least one. */
  removeUrls: string[];
  /** Files to add. */
  newFiles: File[];
}

export interface UpdateResult {
  bytesSaved: number;
  /** Removed files whose Storage objects couldn't be deleted yet (retried later). */
  cleanupPending: boolean;
}

export const EMPTY_DOCUMENT_MESSAGE =
  "A document needs at least one file. Add a file before removing the last one.";

export const EDIT_IN_PROGRESS_MESSAGE =
  "Another document is still being updated. Try again when it has finished.";

/**
 * Renames a document, removes some of its files and/or adds new ones.
 * All-or-nothing like uploadDocument: new files are uploaded first, then the
 * Firestore entry is rewritten in a transaction (against the latest data, so
 * a concurrent change in another tab is not overwritten). If anything fails,
 * the new uploads are deleted and the document is left exactly as it was.
 * Removed files are deleted from Storage only after the change is saved.
 */
export const updateDocument = (
  userId: string,
  category: string,
  documentId: string,
  edit: DocumentEdit,
  options: UploadOptions = {}
): Promise<UpdateResult> => {
  // Checked and taken synchronously, so two quick clicks can't both start.
  if (activeEdit) return Promise.reject(new Error(EDIT_IN_PROGRESS_MESSAGE));
  setActiveEdit(documentId);
  return trackUpload(() => updateDocumentNow(userId, category, documentId, edit, options)).finally(
    () => setActiveEdit(null)
  );
};

const updateDocumentNow = async (
  userId: string,
  category: string,
  documentId: string,
  { title: rawTitle, removeUrls, newFiles }: DocumentEdit,
  { compress = false, onProgress }: UploadOptions
): Promise<UpdateResult> => {
  const title = rawTitle.trim();
  if (!title) throw new Error("Enter a document title.");
  void retryPendingCleanup();

  const userRef = doc(db, "users", userId);
  const findDocument = (data: { documents?: Record<string, StoredDocument[]> } | undefined) => {
    const list = data?.documents?.[category] ?? [];
    const index = list.findIndex((d) => d.id === documentId);
    if (index === -1) throw new Error("This document no longer exists.");
    return { list, index, current: list[index] };
  };
  // A document must never end up empty. New files either all upload or the
  // whole edit is abandoned, so they count towards the total up front.
  const keptFiles = (current: StoredDocument) => {
    const kept = (current.files ?? []).filter((f) => !removeUrls.includes(f.url));
    if (kept.length + newFiles.length === 0) throw new Error(EMPTY_DOCUMENT_MESSAGE);
    return kept;
  };

  const uploadedPaths: string[] = [];
  let removed: StoredFile[];
  let bytesSaved = 0;
  try {
    let uploadedFiles: StoredFile[] = [];
    if (newFiles.length > 0) {
      // Check before spending time on uploads that would be thrown away.
      const snap = await getDoc(userRef);
      if (!snap.exists()) throw new Error("User not found.");
      const { current } = findDocument(snap.data());
      const kept = keptFiles(current);
      ({ uploadedFiles, bytesSaved } = await uploadFiles(
        `documents/${userId}/${category}/${documentId}`,
        newFiles,
        {
          compress,
          takenNames: new Set(kept.map((f) => f.name.toLowerCase())),
          uploadedPaths,
          // A random prefix keeps every new object's path unique, so it can
          // never collide with an old file of the same name that is still
          // waiting to be deleted (here or on another device).
          storageName: (name) => `${uuidv4().slice(0, 8)}_${name}`,
          onProgress,
        }
      ));
    }

    removed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) throw new Error("User not found.");
      const { list, index, current } = findDocument(snap.data());
      const kept = keptFiles(current);
      // Names were made unique against the data read before uploading;
      // re-check against the latest in case another tab added files since.
      const taken = new Set(kept.map((f) => f.name.toLowerCase()));
      const added = uploadedFiles.map((f) => ({ ...f, name: uniqueName(f.name, taken) }));
      const updated: StoredDocument = {
        ...current,
        title,
        files: [...kept, ...added],
        updatedAt: new Date().toISOString(),
      };
      tx.update(userRef, {
        [`documents.${category}`]: list.map((d, i) => (i === index ? updated : d)),
      });
      return (current.files ?? []).filter((f) => removeUrls.includes(f.url));
    });
  } catch (error) {
    await cleanUpOrphans(uploadedPaths);
    throw error;
  }

  // Saved. Deleting the removed files can't undo that; failures are retried.
  const failed = removed.length ? await deletePaths(removed.map((f) => f.url)) : [];
  if (failed.length) writePendingCleanup([...new Set([...readPendingCleanup(), ...failed])]);
  return { bytesSaved, cleanupPending: failed.length > 0 };
};

// -------------------------------------------------------------- delete ---

/**
 * Removes a document's Firestore entry (in a transaction, so a concurrent
 * change to another document isn't overwritten), then its Storage files.
 * Files that can't be deleted yet are retried later.
 */
export const deleteDocument = async (userId: string, category: string, documentId: string) => {
  if (activeEdit === documentId) throw new Error("This document is being updated. Try again when it has finished.");
  const userRef = doc(db, "users", userId);
  const removed = await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) throw new Error("User not found.");
    const list: StoredDocument[] = snap.data().documents?.[category] ?? [];
    const target = list.find((d) => d.id === documentId);
    if (!target) return []; // already gone
    tx.update(userRef, { [`documents.${category}`]: list.filter((d) => d.id !== documentId) });
    return target.files ?? [];
  });
  await cleanUpOrphans(removed.map((f) => f.url).filter(Boolean));
};
