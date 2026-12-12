import { Button } from "@/components/ui/button";
import { storagePath } from "@/lib/storedFile";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatBytes, pluralize } from "@/lib/format";
import { fetchShareableFile, shareFiles } from "@/lib/share";
import type { StoredDocument, StoredFile } from "@/types";
import { AlertCircle, Check, Loader2, Share2 } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** A selected file, fetched (or being fetched) so the share sheet opens straight from the click. */
type Prepared = { status: "loading" } | { status: "ready"; file: File } | { status: "error" };

/**
 * Share icon button plus a dialog to pick which of the document's files go to
 * the system share sheet. Rendered only where the browser can share files.
 */
export const ShareDocumentDialog = memo(function ShareDocumentDialog({
  document,
  className,
  initialPath,
}: {
  document: StoredDocument;
  className: string;
  /** Start with only this file ticked (the viewer's current file); default: all of them. */
  initialPath?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hasFiles = (document.files?.length ?? 0) > 0;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={hasFiles ? -1 : 0}>
            <DialogTrigger asChild>
              <Button variant="ghost" className={className} size="icon" aria-label="Share files" disabled={!hasFiles}>
                <Share2 className="h-4 w-4" />
              </Button>
            </DialogTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent><p>{hasFiles ? "Share files" : "No files to share"}</p></TooltipContent>
      </Tooltip>
      {/* Radix unmounts the content when closed: every opening starts fresh, and closing aborts downloads. */}
      <DialogContent className="sm:max-w-[425px]">
        <ShareBody document={document} initialPath={initialPath} onShared={close} />
      </DialogContent>
    </Dialog>
  );
});

const NO_FILES: StoredFile[] = [];

function ShareBody({ document, initialPath, onShared }: { document: StoredDocument; initialPath?: string; onShared: () => void }) {
  const files = document.files ?? NO_FILES;
  // From a row: all files, the common case. From the viewer: the file on screen.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() =>
    new Set(initialPath && files.some((f) => storagePath(f) === initialPath) ? [initialPath] : files.map((f) => storagePath(f)))
  );
  const [prepared, setPrepared] = useState<Readonly<Record<string, Prepared>>>({});
  const [sharing, setSharing] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const started = useRef(new Set<string>());

  useEffect(() => {
    const ctrl = new AbortController();
    controller.current = ctrl;
    const startedPaths = started.current;
    return () => {
      ctrl.abort();
      // StrictMode remounts: let the next mount fetch again what this one dropped.
      startedPaths.clear();
    };
  }, []);

  const prepare = useCallback((file: StoredFile) => {
    const ctrl = controller.current;
    const key = storagePath(file);
    if (!ctrl || started.current.has(key)) return;
    started.current.add(key);
    setPrepared((p) => ({ ...p, [key]: { status: "loading" } }));
    fetchShareableFile(file, ctrl.signal).then(
      (shareable) => {
        if (!ctrl.signal.aborted) setPrepared((p) => ({ ...p, [key]: { status: "ready", file: shareable } }));
      },
      (error) => {
        if (ctrl.signal.aborted) return;
        console.error("Error preparing file to share:", error);
        started.current.delete(key);
        setPrepared((p) => ({ ...p, [key]: { status: "error" } }));
      }
    );
  }, []);

  // Fetch only what's selected: unticking a 20 MB scan before it loads costs nothing more.
  useEffect(() => {
    for (const file of files) if (selected.has(storagePath(file))) prepare(file);
  }, [files, selected, prepare]);

  const toggle = (path: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const allSelected = selected.size === files.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(files.map((f) => storagePath(f))));

  const chosen = files.filter((f) => selected.has(storagePath(f)));
  const ready = chosen.flatMap((f) => {
    const p = prepared[storagePath(f)];
    return p?.status === "ready" ? [p.file] : [];
  });
  const failed = chosen.filter((f) => prepared[storagePath(f)]?.status === "error");
  const canShare = chosen.length > 0 && ready.length === chosen.length && !sharing;
  const totalSize = chosen.reduce((sum, f) => sum + (f.size || 0), 0);

  const onShare = async () => {
    setSharing(true);
    try {
      // No await before this call: the share sheet needs the click's user activation.
      const outcome = await shareFiles(ready);
      if (outcome === "shared") onShared();
      else if (outcome === "unsupported")
        toast.error("This device can't share these files.", {
          description: "Try fewer files, or download them instead.",
        });
    } catch (error) {
      console.error("Error sharing files:", error);
      toast.error("Couldn't share the files. Please try again.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display text-xl break-words pr-8">Share {document.title}</DialogTitle>
        <DialogDescription>Choose the files to send to another app.</DialogDescription>
      </DialogHeader>

      {files.length > 1 && (
        <label className="flex cursor-pointer items-center gap-3 px-1 text-sm font-medium">
          <input type="checkbox" className="h-4 w-4 cursor-pointer accent-primary" checked={allSelected} onChange={toggleAll} />
          Select all
        </label>
      )}

      <ul className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto" aria-label="Files to share">
        {files.map((file) => (
          <ShareFileRow
            key={storagePath(file)}
            file={file}
            checked={selected.has(storagePath(file))}
            state={selected.has(storagePath(file)) ? prepared[storagePath(file)] : undefined}
            onToggle={toggle}
            onRetry={prepare}
          />
        ))}
      </ul>

      {failed.length > 0 && (
        <p role="alert" className="text-sm text-destructive">
          {files.length === 1
            ? "The file couldn't be loaded. Tap the retry button to try again."
            : `${pluralize(failed.length, "file")} couldn't be loaded. Retry, or untick ${failed.length > 1 ? "them" : "it"} to share the rest.`}
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className="figure text-xs text-muted-foreground">
          {pluralize(chosen.length, "file")} · {formatBytes(totalSize, 1)}
        </span>
        <Button className="sheen cursor-pointer" disabled={!canShare} onClick={onShare}>
          {chosen.length > 0 && ready.length < chosen.length && failed.length === 0 ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Share2 className="mr-2 h-4 w-4" />
          )}
          Share
        </Button>
      </div>
    </>
  );
}

const ShareFileRow = memo(function ShareFileRow({
  file,
  checked,
  state,
  onToggle,
  onRetry,
}: {
  file: StoredFile;
  checked: boolean;
  state: Prepared | undefined;
  onToggle: (path: string) => void;
  onRetry: (file: StoredFile) => void;
}) {
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-secondary/60 py-2 pl-3 pr-2">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
          checked={checked}
          onChange={() => onToggle(storagePath(file))}
        />
        <span className="truncate text-sm font-medium">{file.name}</span>
      </label>
      <span className="figure shrink-0 text-xs opacity-60">{formatBytes(file.size || 0, 1)}</span>
      <span className="grid h-8 w-8 shrink-0 place-items-center">
        {state?.status === "loading" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label={`Preparing ${file.name}`} />}
        {state?.status === "ready" && <Check className="h-4 w-4 text-signal" aria-label={`${file.name} ready`} />}
        {state?.status === "error" && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 cursor-pointer rounded-full text-destructive"
            aria-label={`Retry ${file.name}`}
            onClick={() => onRetry(file)}
          >
            <AlertCircle className="h-4 w-4" />
          </Button>
        )}
      </span>
    </li>
  );
});
