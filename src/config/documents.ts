/**
 * Most files one document may hold. Every document of a vault lives in one
 * Firestore record (1 MB at most), and past a few dozen files a document is
 * really a folder: start another one instead. Enforced by the Upload and Edit
 * drawers (and the scanner); the rules don't check it.
 */
export const MAX_FILES_PER_DOCUMENT = 50;

/** The message both drawers show when a document would go over the limit. */
export const tooManyFilesMessage = (total: number) =>
  `A document can hold ${MAX_FILES_PER_DOCUMENT} files; this would make ${total}. Remove ${total - MAX_FILES_PER_DOCUMENT}, or put the rest in a new document.`;
