import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { m } from "framer-motion";
import { ChevronLeft, ChevronRight, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { SearchInput } from "@/components/SearchInput";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TypographyH2 } from "@/components/ui/TypographyH2";
import { useActiveDocumentEdit } from "@/hooks/useActiveDocumentEdit";
import { useAuthUser } from "@/hooks/useAuth";
import { useMemberName } from "@/hooks/useFamily";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { usePagination } from "@/hooks/usePagination";
import { getActiveEdit } from "@/services/documents/activeEdit";
import { EDIT_IN_PROGRESS_MESSAGE, type DocumentEdit } from "@/services/documents/documents.service";
import type { StoredDocument, UserDoc } from "@/types";
import { DocumentGridView, DocumentListView, DocumentTableView, type DocumentViewProps } from "./DocumentViews";
import { readDocumentViewMode, saveDocumentViewMode, type DocumentViewMode } from "./documentView";
import { EditDocumentDrawer } from "./EditDocumentDrawer";
import { UploadDrawer } from "./UploadDrawer";
import { useDocumentMutations } from "./useDocumentMutations";
import { ViewModeToggle } from "./ViewModeToggle";

const PAGE_SIZE = 10;
const EMPTY: StoredDocument[] = [];
const FADE_IN = { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.2 } };

const VIEWS: Record<DocumentViewMode, (props: DocumentViewProps) => React.ReactNode> = {
  table: DocumentTableView,
  grid: DocumentGridView,
  list: DocumentListView,
};

interface CategoryDocumentsPageProps {
  /** Firestore key under users/{uid}.documents: a Categories value or a custom category id */
  category: string;
  title: string;
  /** Word used in the empty state; defaults to the category key */
  emptyStateLabel?: string;
}

const byTitle = (a: StoredDocument, b: StoredDocument) => (a.title || "").localeCompare(b.title || "");

export default function CategoryDocumentsPage({ category, title, emptyStateLabel }: CategoryDocumentsPageProps) {
  const { memberid } = useParams<{ memberid: string }>();
  const userDisplayName = useMemberName(memberid);
  // Only this category's list: changes elsewhere in the record (passwords,
  // other categories, nickname) don't re-render the page.
  const { docs, loading } = useDocSelector(
    userPath(memberid),
    useCallback(
      (s: { status: string; data: UserDoc | null }) => ({ docs: s.data?.documents?.[category] ?? EMPTY, loading: s.status === "loading" }),
      [category]
    ),
    (a, b) => a.docs === b.docs && a.loading === b.loading
  );
  const activeEditId = useActiveDocumentEdit();
  // Only the owner may change their documents: Firestore rules let a user
  // write their own record only, so for anyone else (Admins included) Edit
  // and Delete would just fail. Viewing and downloading stay available.
  const uid = useAuthUser()?.uid;
  const canModify = !!uid && !!memberid && uid === memberid;
  const { upload, edit, remove } = useDocumentMutations(memberid, category);

  const [viewMode, setViewMode] = useState<DocumentViewMode>(readDocumentViewMode);
  const handleViewModeChange = useCallback((mode: DocumentViewMode) => {
    setViewMode(mode);
    saveDocumentViewMode(mode);
  }, []);

  const [uploadOpen, setUploadOpen] = useState(false);
  // The drawer keeps the document while it animates closed; editOpen drives it.
  const [editOpen, setEditOpen] = useState(false);
  const [editingSnapshot, setEditingSnapshot] = useState<StoredDocument | null>(null);
  // Follow live updates of the document being edited (e.g. from another tab).
  const editingDoc = useMemo(
    () => (editingSnapshot && docs.find((d) => d.id === editingSnapshot.id)) ?? editingSnapshot,
    [docs, editingSnapshot]
  );

  const [search, setSearch] = useState("");
  const filteredDocs = useMemo(() => {
    const q = search.toLowerCase();
    return docs.filter((d) => !q || (d?.title || "").toLowerCase().includes(q)).sort(byTitle);
  }, [docs, search]);
  const { page, setPage, pageCount, paginatedData } = usePagination(filteredDocs, PAGE_SIZE, search);

  // The document being edited was deleted (e.g. in another tab): close the drawer.
  const editedDocDeleted = editOpen && !loading && !!editingSnapshot && !docs.some((d) => d.id === editingSnapshot.id);
  useEffect(() => {
    if (!editedDocDeleted) return;
    setEditOpen(false);
    toast.warning("This document was deleted, so it can no longer be edited.");
  }, [editedDocDeleted]);

  const openEditor = useCallback(
    (document: StoredDocument) => {
      if (!canModify) return;
      if (getActiveEdit()) {
        toast.warning(EDIT_IN_PROGRESS_MESSAGE);
        return;
      }
      setEditingSnapshot(document);
      setEditOpen(true);
    },
    [canModify]
  );
  const handleDelete = useCallback((document: StoredDocument) => canModify && void remove(document), [canModify, remove]);
  // The drawer has already closed when this runs.
  const handleEdit = useCallback(
    (change: DocumentEdit, compress: boolean) => {
      if (canModify && editingDoc) void edit(editingDoc.id, change, compress);
    },
    [canModify, editingDoc, edit]
  );
  const closeUpload = useCallback(() => setUploadOpen(false), []);
  const closeEdit = useCallback(() => setEditOpen(false), []);

  const View = VIEWS[viewMode];

  return (
    <div className="px-4">
      <m.div {...FADE_IN}>
        <Button className="cursor-pointer mb-4" onClick={() => window.history.back()}>
          <ChevronLeft className="h-4 w-4 mr-1" />
          Back to categories
        </Button>
      </m.div>

      {userDisplayName && <TypographyH2 additionalClasses="text-center mx-auto w-full my-4" text={userDisplayName} />}

      <m.h2 className="text-xl font-semibold mb-4" {...FADE_IN}>
        {title}
      </m.h2>

      <m.div {...FADE_IN}>
        <Button
          onClick={() => setUploadOpen(true)}
          className="flex items-center gap-2 rounded-lg bg-indigo-600 border border-indigo-600 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer transition-all duration-200 hover:bg-indigo-700 hover:border-indigo-700"
        >
          <Upload className="h-4 w-4" />
          Upload Document
        </Button>
      </m.div>

      <div className="max-w-sm">
        <UploadDrawer open={uploadOpen} onClose={closeUpload} onSubmit={upload} />
      </div>

      {canModify && (
        <EditDocumentDrawer
          open={editOpen}
          document={editingDoc}
          onClose={closeEdit}
          onSubmit={handleEdit}
          editInProgress={activeEditId !== null}
        />
      )}

      <m.div className="my-4 flex flex-wrap items-center justify-between gap-3" {...FADE_IN}>
        <div className="w-full max-w-sm">
          <SearchInput value={search} onChange={setSearch} placeholder="Search your document by name..." />
        </div>
        <ViewModeToggle value={viewMode} onChange={handleViewModeChange} />
      </m.div>

      <div className="mt-6">
        {paginatedData.length > 0 ? (
          <TooltipProvider>
            <View documents={paginatedData} onEdit={openEditor} onDelete={handleDelete} activeEditId={activeEditId} canModify={canModify} />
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
        ) : loading ? null : (
          <div className="flex flex-col items-center justify-center py-8 bg-muted rounded-lg border border-dashed border-gray-300">
            <FileText className="h-8 w-8 text-muted-foreground mb-2" />
            <p className="text-muted-foreground text-base font-medium">
              {search && docs.length > 0
                ? `No documents match “${search}”.`
                : `No ${emptyStateLabel ?? category.toLowerCase()} documents uploaded yet.`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
