import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { downloadDocumentAsZip } from "@/lib/download";
import { canShareFiles } from "@/lib/share";
import type { StoredDocument } from "@/types";
import { CloudDownload, Eye, House, Loader2, Pencil, Trash2 } from "lucide-react";
import { lazy, memo, Suspense, useState } from "react";
import { cn } from "@/lib/utils";
import { ShareDocumentDialog } from "./ShareDocumentDialog";

const loadViewer = () => import("./viewer/DocumentViewer");
const DocumentViewer = lazy(loadViewer);
/** Hovering or focusing View starts loading the viewer, so the click opens it at once. */
const preloadViewer = () => void loadViewer();

const ACTION = "h-8 w-8 sm:h-9 sm:w-9 cursor-pointer rounded-full bg-secondary/70 hover:bg-accent";

export interface DocumentActionHandlers {
  onEdit: (document: StoredDocument) => void;
  onDelete: (document: StoredDocument) => void;
  /** Id of the document being saved right now (app-wide), or null. */
  activeEditId: string | null;
  /** The signed-in user owns these documents: show Edit and Delete. */
  canModify: boolean;
  /** Given only on the signed-in user's own vault: show Move to Household. */
  onMove?: (document: StoredDocument) => void;
}

/**
 * View (full-screen viewer) / Edit / Download / Share / Delete buttons for one document, shared by every
 * view. Memoized: with stable handlers, a row re-renders only when its own
 * document (or the app-wide edit state) changes.
 */
export const DocumentActions = memo(function DocumentActions({
  document,
  onEdit,
  onDelete,
  activeEditId,
  canModify,
  onMove,
}: { document: StoredDocument } & DocumentActionHandlers) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [viewer, setViewer] = useState<"never" | "open" | "closed">("never");
  const isSaving = activeEditId === document.id;
  const editBlocked = activeEditId !== null;

  return (
    <div className="flex justify-end gap-1 shrink-0">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            className={ACTION}
            size="icon"
            aria-label="View files"
            onPointerEnter={preloadViewer}
            onFocus={preloadViewer}
            onClick={() => setViewer("open")}
          >
            <Eye className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent><p>View files</p></TooltipContent>
      </Tooltip>
      {/* Mounted from the first opening on, so it can animate closed. */}
      {viewer !== "never" && (
        <Suspense fallback={null}>
          <DocumentViewer document={document} open={viewer === "open"} onOpenChange={(open) => setViewer(open ? "open" : "closed")} />
        </Suspense>
      )}

      {canModify && <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events; the span keeps the tooltip working. */}
          <span tabIndex={editBlocked ? 0 : -1}>
            <Button
              variant="ghost"
              className={ACTION}
              size="icon"
              aria-label={isSaving ? "Saving changes" : "Edit document"}
              disabled={editBlocked}
              onClick={() => onEdit(document)}
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <p>
            {isSaving
              ? "Saving changes…"
              : editBlocked
                ? "Another document is being updated"
                : "Edit document"}
          </p>
        </TooltipContent>
      </Tooltip>}

      {canModify && onMove && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={editBlocked ? 0 : -1}>
              <Button variant="ghost" className={ACTION} size="icon" aria-label="Move to Household" disabled={editBlocked} onClick={() => onMove(document)}>
                <House className="h-4 w-4" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{editBlocked ? "Another document is being updated" : "Move to Household"}</p>
          </TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            className={ACTION}
            size="icon"
            aria-label="Download as zip"
            onClick={() => downloadDocumentAsZip(document)}
          >
            <CloudDownload className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent><p>Download as zip</p></TooltipContent>
      </Tooltip>

      {/* Anyone who can see a document can download it, so anyone may share it too. */}
      {canShareFiles() && <ShareDocumentDialog document={document} className={ACTION} />}

      {canModify && <Popover open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={isSaving ? 0 : -1}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  className={cn(ACTION, "text-destructive hover:bg-destructive hover:text-white")}
                  size="icon"
                  aria-label="Delete document"
                  disabled={isSaving}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{isSaving ? "Can't delete while it's being updated" : "Delete document"}</p>
          </TooltipContent>
        </Tooltip>
        <PopoverContent className="w-48">
          <p className="font-display font-semibold mb-3">Are you sure?</p>
          <Button
            variant="destructive"
            size="sm"
            className="cursor-pointer"
            onClick={() => {
              setConfirmOpen(false);
              onDelete(document);
            }}
          >
            Yes, delete
          </Button>
        </PopoverContent>
      </Popover>}
    </div>
  );
});
