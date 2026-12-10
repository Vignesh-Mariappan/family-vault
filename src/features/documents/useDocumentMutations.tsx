import { useCallback } from "react";
import { toast } from "sonner";
import { formatBytes } from "@/lib/format";
import {
  deleteDocument,
  EDIT_IN_PROGRESS_MESSAGE,
  EMPTY_DOCUMENT_MESSAGE,
  updateDocument,
  uploadDocument,
  type DocumentEdit,
} from "@/services/documents/documents.service";
import type { StoredDocument } from "@/types";
import { UploadProgressToast } from "./UploadProgressToast";

// Sonner sizes the title to its text; stretch it so progress bars span the toast.
const progressToastStyle = { duration: Infinity, classNames: { content: "flex-1 min-w-0", title: "w-full" } };
const finalToastStyle = { classNames: {}, description: undefined };

/** Our own validation errors are worth showing; Firebase internals aren't. */
const KNOWN_EDIT_ERRORS = [EDIT_IN_PROGRESS_MESSAGE, "This document no longer exists.", EMPTY_DOCUMENT_MESSAGE];

/**
 * Upload / edit / delete for one member's category, with progress and result
 * toasts. Callbacks are stable for a given member and category.
 */
export function useDocumentMutations(memberId: string | undefined, category: string) {
  const upload = useCallback(
    async (title: string, files: File[], compress: boolean): Promise<boolean> => {
      if (!memberId) return false;
      const toastId = toast.loading(<UploadProgressToast title={title} files={[]} />, progressToastStyle);
      try {
        const { bytesSaved } = await uploadDocument(memberId, category, title, files, {
          compress,
          onProgress: (progress) =>
            toast.loading(<UploadProgressToast title={title} files={progress} />, { ...progressToastStyle, id: toastId }),
        });
        toast.success("Your document is safe in the vault! 🚀", {
          ...finalToastStyle,
          id: toastId,
          duration: 4000,
          description: bytesSaved > 0 ? `Compression saved ${formatBytes(bytesSaved, 1)}` : undefined,
        });
        return true;
      } catch (error) {
        console.error("Upload failed:", error);
        toast.error("Upload failed, nothing was saved. Please try again.", { ...finalToastStyle, id: toastId, duration: 8000 });
        return false;
      }
    },
    [memberId, category]
  );

  const edit = useCallback(
    async (documentId: string, change: DocumentEdit, compress: boolean) => {
      if (!memberId) return;
      const label = change.title;
      const toastId =
        change.newFiles.length > 0
          ? toast.loading(<UploadProgressToast title={label} files={[]} verb="Updating" />, progressToastStyle)
          : toast.loading(`Saving changes to “${label}”…`);
      try {
        const { bytesSaved, cleanupPending } = await updateDocument(memberId, category, documentId, change, {
          compress,
          onProgress: (progress) =>
            toast.loading(<UploadProgressToast title={label} files={progress} verb="Updating" />, { ...progressToastStyle, id: toastId }),
        });
        const notes = [
          bytesSaved > 0 && `Compression saved ${formatBytes(bytesSaved, 1)}`,
          cleanupPending && "Removed files will finish deleting when you're back online.",
        ].filter(Boolean);
        toast.success("Your document has been updated! ✅", {
          ...finalToastStyle,
          id: toastId,
          duration: 4000,
          description: notes.length ? notes.join(" ") : undefined,
        });
      } catch (error) {
        console.error("Update failed:", error);
        const message = error instanceof Error ? error.message : "";
        toast.error("Update failed, nothing was changed. Please try again.", {
          ...finalToastStyle,
          id: toastId,
          duration: 8000,
          description: KNOWN_EDIT_ERRORS.includes(message) ? message : undefined,
        });
      }
    },
    [memberId, category]
  );

  const remove = useCallback(
    async (document: StoredDocument) => {
      if (!memberId) return;
      try {
        await deleteDocument(memberId, category, document.id);
        toast.success("Document removed from the vault successfully!");
      } catch (error) {
        console.error("Error deleting document:", error);
        toast.error("Error removing the document from the vault!");
      }
    },
    [memberId, category]
  );

  return { upload, edit, remove };
}
