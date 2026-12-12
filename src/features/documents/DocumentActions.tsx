import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { downloadDocumentAsZip, downloadFile } from "@/lib/download";
import { formatBytes, pluralize } from "@/lib/format";
import { canShareFiles } from "@/lib/share";
import type { StoredDocument } from "@/types";
import { CloudDownload, Download, Eye, House, Loader2, Pencil, Trash2 } from "lucide-react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import { ShareDocumentDialog } from "./ShareDocumentDialog";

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
 * View / Edit / Download / Share / Delete buttons for one document, shared by every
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
  const files = document.files ?? [];
  const isSaving = activeEditId === document.id;
  const editBlocked = activeEditId !== null;

  return (
    <div className="flex justify-end gap-1 shrink-0">
      <Dialog>
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button variant="ghost" className={ACTION} size="icon" aria-label="View files">
                <Eye className="h-4 w-4" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent><p>View files</p></TooltipContent>
        </Tooltip>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle className="font-display text-xl break-words pr-8">{document.title} - Files</DialogTitle>
            <DialogDescription>
              {pluralize(files.length, "file")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 max-h-[50vh] overflow-y-auto">
            {files.map((file) => (
              <div key={file.url} className="flex justify-between items-center gap-2 rounded-2xl bg-secondary/60 py-2 pl-4 pr-2">
                <a
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-signal text-sm font-medium hover:underline underline-offset-4 truncate"
                >
                  {file.name}
                </a>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs opacity-60">{formatBytes(file.size || 0, 1)}</span>
                  <Button
                    variant="outline"
                    className="cursor-pointer"
                    size="icon"
                    aria-label={`Download ${file.name}`}
                    onClick={() => downloadFile(file)}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <Separator />
          <div className="flex justify-end">
            {files.length > 0 && (
              <Button className="cursor-pointer" onClick={() => downloadDocumentAsZip(document)}>
                <CloudDownload className="h-4 w-4 mr-2" />
                Download All
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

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
