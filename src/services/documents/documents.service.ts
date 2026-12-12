/**
 * Document operations on a vault's documents.<category> (a member's
 * users/{uid} or the family's households/{familyId}, see lib/vault.ts):
 * upload, edit and delete. Each is all-or-nothing: Storage and Firestore never disagree in a
 * way the user can see (see storageCleanup.ts for leftovers).
 */
import { arrayUnion, getDoc, runTransaction, updateDoc } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { db } from "@/lib/firebase";
import { isInFolder, storagePath } from "@/lib/storedFile";
import { vaultStorageRoot, type VaultOwner } from "@/lib/vault";
import type { StoredDocument, StoredFile } from "@/types";
import { ensureVault, vaultRef } from "../vault";
import { getActiveEdit, setActiveEdit } from "./activeEdit";
import { trackUpload, uniqueName, uploadFiles, type UploadOptions, type UploadResult, type UploadSource } from "./fileUpload";
import { cleanUpOrphans, deletePaths, queueForCleanup, retryPendingCleanup } from "./storageCleanup";

export type { FileUploadProgress, FileUploadStatus, UploadOptions, UploadResult, UploadSource } from "./fileUpload";
export { getActiveEdit, subscribeActiveEdit } from "./activeEdit";
export { retryPendingCleanup } from "./storageCleanup";
export type { StoredDocument, StoredFile } from "@/types";

export const uploadDocument = (
  userId: VaultOwner,
  category: string, // Categories value or a custom category id
  title: string,
  files: UploadSource[],
  options: UploadOptions = {}
) => trackUpload(() => uploadDocumentNow(userId, category, title, files, options));

const uploadDocumentNow = async (
  userId: VaultOwner,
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
    await ensureVault(userId);
    const { uploadedFiles, bytesSaved } = await uploadFiles(
      `${vaultStorageRoot(userId)}/${category}/${documentId}`,
      files,
      { compress, takenNames: new Set(), uploadedPaths, onProgress }
    );

    await updateDoc(vaultRef(userId), {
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

/**
 * The Storage paths of `files` that are inside this vault's own folder. Only
 * those are ever deleted: a record (the Household's is written by every
 * member) could name a file elsewhere, e.g. in someone's personal folder, and
 * deleting it would destroy a file the record never owned.
 */
export const ownFiles = (owner: VaultOwner, files: Pick<StoredFile, "path" | "url">[]): string[] => {
  const root = vaultStorageRoot(owner);
  return files.map(storagePath).filter((path) => {
    if (isInFolder(path, root)) return true;
    if (path) console.warn("Not deleting a file outside this vault's folder.");
    return false;
  });
};

// ---------------------------------------------------------------- edit ---

export interface DocumentEdit {
  title: string;
  /** Storage paths (`storagePath(file)`) of existing files to remove. Kept + new files must be at least one. */
  removePaths: string[];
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
  userId: VaultOwner,
  category: string,
  documentId: string,
  edit: DocumentEdit,
  options: UploadOptions = {}
): Promise<UpdateResult> => {
  // Checked and taken synchronously, so two quick clicks can't both start.
  if (getActiveEdit()) return Promise.reject(new Error(EDIT_IN_PROGRESS_MESSAGE));
  setActiveEdit(documentId);
  return trackUpload(() => updateDocumentNow(userId, category, documentId, edit, options)).finally(
    () => setActiveEdit(null)
  );
};

const updateDocumentNow = async (
  userId: VaultOwner,
  category: string,
  documentId: string,
  { title: rawTitle, removePaths, newFiles }: DocumentEdit,
  { compress = false, onProgress }: UploadOptions
): Promise<UpdateResult> => {
  const title = rawTitle.trim();
  if (!title) throw new Error("Enter a document title.");
  void retryPendingCleanup();

  const userRef = vaultRef(userId);
  const findDocument = (data: { documents?: Record<string, StoredDocument[]> } | undefined) => {
    const list = data?.documents?.[category] ?? [];
    const index = list.findIndex((d) => d.id === documentId);
    if (index === -1) throw new Error("This document no longer exists.");
    return { list, index, current: list[index] };
  };
  // A document must never end up empty. New files either all upload or the
  // whole edit is abandoned, so they count towards the total up front.
  const keptFiles = (current: StoredDocument) => {
    const kept = (current.files ?? []).filter((f) => !removePaths.includes(storagePath(f)));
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
        `${vaultStorageRoot(userId)}/${category}/${documentId}`,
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
      return (current.files ?? []).filter((f) => removePaths.includes(storagePath(f)));
    });
  } catch (error) {
    await cleanUpOrphans(uploadedPaths);
    throw error;
  }

  // Saved. Deleting the removed files can't undo that; failures are retried.
  const failed = removed.length ? await deletePaths(ownFiles(userId, removed)) : [];
  queueForCleanup(failed);
  return { bytesSaved, cleanupPending: failed.length > 0 };
};

// -------------------------------------------------------------- delete ---

/**
 * Removes a document's Firestore entry (in a transaction, so a concurrent
 * change to another document isn't overwritten), then its Storage files.
 * Files that can't be deleted yet are retried later.
 */
export const deleteDocument = async (userId: VaultOwner, category: string, documentId: string) => {
  if (getActiveEdit() === documentId) throw new Error("This document is being updated. Try again when it has finished.");
  const userRef = vaultRef(userId);
  const removed = await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) throw new Error("User not found.");
    const list: StoredDocument[] = snap.data().documents?.[category] ?? [];
    const target = list.find((d) => d.id === documentId);
    if (!target) return []; // already gone
    tx.update(userRef, { [`documents.${category}`]: list.filter((d) => d.id !== documentId) });
    return target.files ?? [];
  });
  await cleanUpOrphans(ownFiles(userId, removed));
};
