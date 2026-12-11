import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { SearchInput } from "@/components/SearchInput";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageHeader } from "@/components/layout/PageHeader";
import { hueForCategory } from "@/config/categories";
import { formatBytes, pluralize } from "@/lib/format";
import { useActiveDocumentEdit } from "@/hooks/useActiveDocumentEdit";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import { useRouteVault } from "@/hooks/useRouteVault";
import { vaultPath } from "@/lib/vault";
import { usePagination } from "@/hooks/usePagination";
import { getActiveEdit } from "@/services/documents/activeEdit";
import { EDIT_IN_PROGRESS_MESSAGE, type DocumentEdit } from "@/services/documents/documents.service";
import type { StoredDocument, UserDoc } from "@/types";
import { DocumentGridView, DocumentListView, DocumentTableView, type DocumentViewProps } from "./DocumentViews";
import { documentSize, readDocumentViewMode, saveDocumentViewMode, type DocumentViewMode } from "./documentView";
import { EditDocumentDrawer } from "./EditDocumentDrawer";
import { MoveToHouseholdDialog } from "./MoveToHouseholdDialog";
import { UploadDrawer } from "./UploadDrawer";
import { useDocumentMutations } from "./useDocumentMutations";
import { ViewModeToggle } from "./ViewModeToggle";

const PAGE_SIZE = 10;
const EMPTY: StoredDocument[] = [];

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
  const { owner, name: userDisplayName, canModify: mayModify, isHousehold } = useRouteVault();
  // Only this category's list: changes elsewhere in the record (passwords,
  // other categories, nickname) don't re-render the page.
  const { docs, loading: docsLoading } = useDocSelector(
    vaultPath(owner),
    useCallback(
      (s: { status: string; data: UserDoc | null }) => ({ docs: s.data?.documents?.[category] ?? EMPTY, loading: s.status === "loading" }),
      [category]
    ),
    (a, b) => a.docs === b.docs && a.loading === b.loading
  );
  const loading = docsLoading || !owner; // the Household's owner needs the family id first
  const activeEditId = useActiveDocumentEdit();
  // Only the owner may change their documents, and anyone in the family the
  // Household's: the rules refuse the rest, so for anyone else (Admins
  // included) Upload, Edit and Delete would just fail. Viewing and downloading stay.
  const canModify = mayModify && !!owner;
  const { upload, edit, remove } = useDocumentMutations(owner ?? undefined, category);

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
  // Only from your own vault into the Household.
  const [moveTarget, setMoveTarget] = useState<StoredDocument | null>(null);
  const canMove = canModify && !isHousehold;
  const openMove = useCallback((document: StoredDocument) => setMoveTarget(document), []);
  const closeMove = useCallback(() => setMoveTarget(null), []);
  const closeUpload = useCallback(() => setUploadOpen(false), []);
  const closeEdit = useCallback(() => setEditOpen(false), []);

  const View = VIEWS[viewMode];
  const hue = hueForCategory(category);
  const totalBytes = useMemo(() => docs.reduce((sum, d) => sum + documentSize(d), 0), [docs]);

  return (
    <div className="flex flex-col gap-6" style={{ "--hue": hue } as React.CSSProperties}>
      {/* Category glow behind the header. */}
      <div className="pointer-events-none absolute -inset-x-40 -top-40 -z-10 h-[34rem] bg-[radial-gradient(closest-side,oklch(0.75_0.17_var(--hue)/0.2),transparent)] [background-size:70%_100%] bg-no-repeat bg-[position:20%_0]" aria-hidden />

      <PageHeader
        back={{ onClick: () => window.history.back(), label: "Categories" }}
        hue={hue}
        kicker={userDisplayName ? <h2 className="font-[inherit]">{userDisplayName}</h2> : "Documents"}
        title={title}
        meta={loading ? null : `${pluralize(docs.length, "document")} · ${formatBytes(totalBytes, 1)}`}
        actions={
          canModify && (
            <Button onClick={() => setUploadOpen(true)} className="sheen cursor-pointer" aria-label="Upload Document">
              <Upload className="h-4 w-4" aria-hidden />
              Upload
            </Button>
          )
        }
      />

      {canModify && <UploadDrawer open={uploadOpen} onClose={closeUpload} onSubmit={upload} />}

      {canModify && (
        <EditDocumentDrawer
          open={editOpen}
          document={editingDoc}
          onClose={closeEdit}
          onSubmit={handleEdit}
          editInProgress={activeEditId !== null}
        />
      )}

      {canMove && <MoveToHouseholdDialog document={moveTarget} category={category} categoryLabel={emptyStateLabel ?? title} onClose={closeMove} />}

      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder="Search by name" />
        </div>
        <ViewModeToggle value={viewMode} onChange={handleViewModeChange} />
      </div>

      {paginatedData.length > 0 ? (
        <TooltipProvider>
          <View
            documents={paginatedData}
            onEdit={openEditor}
            onDelete={handleDelete}
            activeEditId={activeEditId}
            canModify={canModify}
            onMove={canMove ? openMove : undefined}
          />
          {pageCount > 1 && (
            <nav aria-label="Pages" className="mx-auto flex items-center gap-1 rounded-full border bg-surface p-1 backdrop-blur">
              <Button
                variant="ghost"
                className="cursor-pointer"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
                size="icon"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="figure px-3 text-sm">
                Page {page} of {pageCount || 1}
              </span>
              <Button
                variant="ghost"
                className="cursor-pointer"
                disabled={page === pageCount || pageCount === 0}
                onClick={() => setPage(page + 1)}
                size="icon"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </nav>
          )}
        </TooltipProvider>
      ) : loading ? null : (
        <div className="flex flex-col items-center justify-center gap-4 rounded-[2rem] border border-dashed border-foreground/15 px-6 py-14 text-center">
          <span className="hue-chip grid h-16 w-16 place-items-center rounded-3xl">
            <FileText className="h-7 w-7" aria-hidden />
          </span>
          <p className="max-w-xs text-base font-medium text-muted-foreground">
            {search && docs.length > 0
              ? `No documents match “${search}”.`
              : `No ${emptyStateLabel ?? category.toLowerCase()} documents uploaded yet.`}
          </p>
          {!search && canModify && (
            <Button variant="outline" className="cursor-pointer" onClick={() => setUploadOpen(true)}>
              <Upload className="h-4 w-4" aria-hidden /> Add the first one
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
