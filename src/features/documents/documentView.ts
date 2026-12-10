import { readLocal, STORAGE_KEYS, writeLocal } from "@/lib/localStore";
import type { StoredDocument } from "@/types";

export type DocumentViewMode = "table" | "grid" | "list";
export const DOCUMENT_VIEW_MODES: readonly DocumentViewMode[] = ["table", "grid", "list"];

/** The saved view, or "table" when none (or an unknown value) is saved. */
export const readDocumentViewMode = (): DocumentViewMode => {
  const saved = readLocal(STORAGE_KEYS.documentViewMode);
  return DOCUMENT_VIEW_MODES.includes(saved as DocumentViewMode) ? (saved as DocumentViewMode) : "table";
};

export const saveDocumentViewMode = (mode: DocumentViewMode) => writeLocal(STORAGE_KEYS.documentViewMode, mode);

export const documentSize = (d: StoredDocument) => (d.files ?? []).reduce((total, f) => total + (f.size || 0), 0);

/** The "Compress documents" checkbox, shared by the upload and edit drawers (on unless turned off). */
export const readCompressPreference = () => readLocal(STORAGE_KEYS.compressUploads) !== "false";
export const saveCompressPreference = (compress: boolean) => writeLocal(STORAGE_KEYS.compressUploads, String(compress));
