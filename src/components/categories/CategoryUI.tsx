import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  deleteDocument,
  EDIT_IN_PROGRESS_MESSAGE,
  EMPTY_DOCUMENT_MESSAGE,
  getActiveEdit,
  updateDocument,
  uploadDocument,
  type DocumentEdit,
  type StoredDocument,
} from "@/utils/uploadDocument";
import { formatBytes, getUserName } from "@/utils/utils";
import { ChevronLeft, ChevronRight, FileText, Upload } from "lucide-react";
import React, { useEffect } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { UploadDrawer } from "../UploadDrawer";
import { EditDocumentDrawer } from "../EditDocumentDrawer";
import { UploadProgressToast } from "../UploadProgressToast";
import { SearchInput } from "../SearchInput";
import { usePagination } from "@/hooks/usePagination";
import { useFamily } from "@/context/FamilyContext";
import { motion } from "framer-motion";
import { TypographyH2 } from '../ui/TypographyH2'
import { useCategoryDocuments } from "@/hooks/useCategoryDocuments";
import { useAuthState } from "react-firebase-hooks/auth";
import { auth } from "@/firebase/firebase";
import { useActiveDocumentEdit } from "@/hooks/useActiveDocumentEdit";
import { ViewModeToggle } from "../documents/ViewModeToggle";
import { DocumentGridView, DocumentListView, DocumentTableView } from "../documents/DocumentViews";
import {
  readDocumentViewMode,
  saveDocumentViewMode,
  type DocumentViewMode,
} from "@/utils/documentView";

interface CategoryUIProps {
  /** Firestore key under users/{uid}.documents: a Categories value or a custom category id */
  category: string;
  title: string;
  /** Word used in the empty state; defaults to the category key */
  emptyStateLabel?: string;
}

// Sonner sizes the title to its text; stretch it so progress bars span the toast.
const progressToastStyle = { duration: Infinity, classNames: { content: "flex-1 min-w-0", title: "w-full" } };

const CategoryUI: React.FC<CategoryUIProps> = ({ category, title, emptyStateLabel }) => {
  const { memberid } = useParams<{ memberid: string }>();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const { users } = useFamily();
  const userDisplayName = getUserName(memberid, users);
  const { docs } = useCategoryDocuments(memberid, category);
  const activeEditId = useActiveDocumentEdit();
  // Only the owner may change their documents: Firestore rules let a user
  // write their own record only, so for anyone else (Admins included) Edit
  // and Delete would just fail. Viewing and downloading stay available.
  const [loggedInUser] = useAuthState(auth);
  const canModify = !!loggedInUser && !!memberid && loggedInUser.uid === memberid;

  const [viewMode, setViewMode] = React.useState<DocumentViewMode>(readDocumentViewMode);
  const handleViewModeChange = (mode: DocumentViewMode) => {
    setViewMode(mode);
    saveDocumentViewMode(mode);
  };

  // The drawer keeps the document while it animates closed; editOpen drives it.
  const [editOpen, setEditOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] = React.useState<StoredDocument | null>(null);
  // Follow live updates of the document being edited (e.g. from another tab).
  const editingDoc = React.useMemo(
    () => (docs as StoredDocument[] | null)?.find((d) => d.id === editingId) ?? editingSnapshot,
    [docs, editingId, editingSnapshot]
  );

  const [search, setSearch] = React.useState("");

  const filteredDocs = React.useMemo(() => {
    const all: StoredDocument[] = docs ?? [];
    const q = search.toLowerCase();
    return all
      .filter((d) => !q || (d?.title || "").toLowerCase().includes(q))
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  }, [docs, search]);

  const { page, setPage, pageCount, paginatedData: paginatedDocs } = usePagination(filteredDocs, 10)

  // Reset to first page if search changes
  useEffect(() => {
    setPage(1);
  }, [search, setPage]);

  // Deleting the last document on the last page would leave an empty page.
  useEffect(() => {
    if (pageCount > 0 && page > pageCount) setPage(pageCount);
  }, [page, pageCount, setPage]);

  // The document being edited was deleted (e.g. in another tab): close the drawer.
  useEffect(() => {
    if (editOpen && docs && editingId && !docs.some((d: StoredDocument) => d.id === editingId)) {
      setEditOpen(false);
      toast.warning("This document was deleted, so it can no longer be edited.");
    }
  }, [docs, editOpen, editingId]);

  const handleDeleteDocument = async (document: StoredDocument) => {
    if (!memberid || !canModify) return;
    try {
      await deleteDocument(memberid, category, document.id);
      toast.success("Document removed from the vault successfully!");
    } catch (error) {
      console.error("Error deleting document:", error);
      toast.error("Error removing the document from the vault!");
    }
  };

  const openEditor = (document: StoredDocument) => {
    if (!canModify) return;
    if (getActiveEdit()) {
      toast.warning(EDIT_IN_PROGRESS_MESSAGE);
      return;
    }
    setEditingId(document.id);
    setEditingSnapshot(document);
    setEditOpen(true);
  };

  // ✅ Handle submit from UploadDrawer
  const handleUpload = async (title: string, files: File[], compress: boolean) => {
    if (!memberid) return;

    const toastId = toast.loading(<UploadProgressToast title={title} files={[]} />, progressToastStyle);
    try {
      const { bytesSaved } = await uploadDocument(memberid, category, title, files, {
        compress,
        onProgress: (progress) =>
          toast.loading(<UploadProgressToast title={title} files={progress} />, {
            ...progressToastStyle,
            id: toastId,
          }),
      });
      setDrawerOpen(false);
      toast.success("Your document is safe in the vault! 🚀", {
        id: toastId,
        duration: 4000,
        classNames: {},
        description: bytesSaved > 0 ? `Compression saved ${formatBytes(bytesSaved, 1)}` : undefined,
      });
    } catch (error) {
      console.error("Upload failed:", error);
      toast.error("Upload failed, nothing was saved. Please try again.", {
        id: toastId,
        duration: 8000,
        classNames: {},
        description: undefined,
      });
    }
  };

  // ✅ Handle submit from EditDocumentDrawer (the drawer has already closed)
  const handleEdit = async (edit: DocumentEdit, compress: boolean) => {
    if (!memberid || !editingDoc || !canModify) return;
    const documentId = editingDoc.id;
    const label = edit.title;

    const toastId =
      edit.newFiles.length > 0
        ? toast.loading(<UploadProgressToast title={label} files={[]} verb="Updating" />, progressToastStyle)
        : toast.loading(`Saving changes to “${label}”…`);
    try {
      const { bytesSaved, cleanupPending } = await updateDocument(memberid, category, documentId, edit, {
        compress,
        onProgress: (progress) =>
          toast.loading(<UploadProgressToast title={label} files={progress} verb="Updating" />, {
            ...progressToastStyle,
            id: toastId,
          }),
      });
      const notes = [
        bytesSaved > 0 && `Compression saved ${formatBytes(bytesSaved, 1)}`,
        cleanupPending && "Removed files will finish deleting when you're back online.",
      ].filter(Boolean);
      toast.success("Your document has been updated! ✅", {
        id: toastId,
        duration: 4000,
        classNames: {},
        description: notes.length ? notes.join(" ") : undefined,
      });
    } catch (error) {
      console.error("Update failed:", error);
      const message = error instanceof Error ? error.message : "";
      // Our own validation errors are worth showing; Firebase internals aren't.
      const known = [EDIT_IN_PROGRESS_MESSAGE, "This document no longer exists.", EMPTY_DOCUMENT_MESSAGE];
      toast.error("Update failed, nothing was changed. Please try again.", {
        id: toastId,
        duration: 8000,
        classNames: {},
        description: known.includes(message) ? message : undefined,
      });
    }
  };

  const viewProps = {
    documents: paginatedDocs as StoredDocument[],
    onEdit: openEditor,
    onDelete: handleDeleteDocument,
    activeEditId,
    canModify,
  };

  return (
    <div className="px-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        <Button
          className="cursor-pointer mb-4"
          onClick={() => window.history.back()}
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          Back to categories
        </Button>
      </motion.div>

      { userDisplayName && <TypographyH2 additionalClasses="text-center mx-auto w-full my-4" text={userDisplayName} /> }

      <motion.h2
        className="text-xl font-semibold mb-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        {title}
      </motion.h2>

      {/* ✅ Upload Button */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        <Button
          onClick={() => setDrawerOpen(true)}
          className="
            flex items-center gap-2
            rounded-lg
            bg-indigo-600
            border border-indigo-600
            px-5 py-2.5
            text-sm font-semibold text-white
            cursor-pointer
            transition-all duration-200
            hover:bg-indigo-700 hover:border-indigo-700
          "
        >
          <Upload className="h-4 w-4" />
          Upload Document
        </Button>
      </motion.div>

      {/* ✅ Upload Drawer */}
      <div className="max-w-sm">
        <UploadDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onSubmit={handleUpload} // pass handler
        />
      </div>

      {canModify && <EditDocumentDrawer
        open={editOpen}
        document={editingDoc}
        onClose={() => setEditOpen(false)}
        onSubmit={handleEdit}
        editInProgress={activeEditId !== null}
      />}

      <motion.div
        className="my-4 flex flex-wrap items-center justify-between gap-3"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        <div className="w-full max-w-sm">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={`Search your document by name...`}
          />
        </div>
        <ViewModeToggle value={viewMode} onChange={handleViewModeChange} />
      </motion.div>

      {/* ✅ Show Uploaded Documents */}
      <div className="mt-6">
        {paginatedDocs.length > 0 ? (
          <TooltipProvider>
            {viewMode === "grid" ? (
              <DocumentGridView {...viewProps} />
            ) : viewMode === "list" ? (
              <DocumentListView {...viewProps} />
            ) : (
              <DocumentTableView {...viewProps} />
            )}
            {/* Pagination Controls */}
            <div className="flex items-center justify-center gap-4 mt-4">
              <Button
                variant="outline"
                className="cursor-pointer"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
                size="icon"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span>
                Page {page} of {pageCount || 1}
              </span>
              <Button
                variant="outline"
                className="cursor-pointer"
                disabled={page === pageCount || pageCount === 0}
                onClick={() => setPage(page + 1)}
                size="icon"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </TooltipProvider>
        ) : (
          <div className="flex flex-col items-center justify-center py-8 bg-muted rounded-lg border border-dashed border-gray-300">
            <FileText className="h-8 w-8 text-muted-foreground mb-2" />
            <p className="text-muted-foreground text-base font-medium">
              {search && docs && docs.length > 0
                ? `No documents match “${search}”.`
                : `No ${emptyStateLabel ?? category.toLowerCase()} documents uploaded yet.`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default CategoryUI;
