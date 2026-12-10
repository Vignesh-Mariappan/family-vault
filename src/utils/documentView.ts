import type { StoredDocument } from "./uploadDocument";

export type DocumentViewMode = "table" | "grid" | "list";
export const DOCUMENT_VIEW_MODES: DocumentViewMode[] = ["table", "grid", "list"];
export const DOCUMENT_VIEW_PREF_KEY = "documentViewMode";

/** The saved view, or "table" when none (or an unknown value) is saved. */
export const readDocumentViewMode = (): DocumentViewMode => {
  try {
    const saved = localStorage.getItem(DOCUMENT_VIEW_PREF_KEY);
    return DOCUMENT_VIEW_MODES.includes(saved as DocumentViewMode) ? (saved as DocumentViewMode) : "table";
  } catch {
    return "table";
  }
};

export const saveDocumentViewMode = (mode: DocumentViewMode) => {
  try {
    localStorage.setItem(DOCUMENT_VIEW_PREF_KEY, mode);
  } catch {
    // Private mode / storage full: the choice just isn't remembered.
  }
};

export const documentSize = (d: StoredDocument) =>
  (d.files ?? []).reduce((total, f) => total + (f.size || 0), 0);

export const formatDocumentDate = (iso: string | undefined) => {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
