import { ref, uploadBytesResumable, type StorageReference } from "firebase/storage";
import { storage } from "@/lib/firebaseStorage";
import { compressFile } from "@/services/compression/compressFile";
import type { StoredFile } from "@/types";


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


/** Uploads continue in the background after the drawer closes; closing the
 *  tab would silently drop them, so ask the browser to confirm first. */
let uploadsInFlight = 0;
const warnBeforeUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = ""; // required by some browsers to show the prompt
};
export const trackUpload = async <T>(work: () => Promise<T>): Promise<T> => {
  if (uploadsInFlight++ === 0) window.addEventListener("beforeunload", warnBeforeUnload);
  try {
    return await work();
  } finally {
    if (--uploadsInFlight === 0) window.removeEventListener("beforeunload", warnBeforeUnload);
  }
};


/** Two files in one document can share a name (e.g. scan.png and scan.jpg both
 *  become scan.jpg after compression): suffix duplicates so neither is
 *  overwritten and both survive "Download as zip". Case-insensitive, since
 *  zip tools on Windows and macOS are. */
export const uniqueName = (name: string, taken: Set<string>) => {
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
export const uploadFiles = async (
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
    // No getDownloadURL: a download URL carries a token that bypasses the
    // security rules. The path is saved, and files are read through the SDK.
    report(i, { status: "done", bytesTransferred: file.size });

    bytesSaved += original.size - file.size;
    results[i] = {
      name,
      path,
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
