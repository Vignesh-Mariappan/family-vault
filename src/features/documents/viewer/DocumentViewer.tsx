import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { storagePath } from "@/lib/storedFile";
import { ChevronLeft, ChevronRight, CloudDownload, Download, FileImage, FileQuestion, FileText, FileWarning, Loader2, Minus, Plus, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { downloadDocumentAsZip, downloadFile } from "@/lib/download";
import { formatBytes } from "@/lib/format";
import { canShareFiles } from "@/lib/share";
import { cn } from "@/lib/utils";
import type { StoredDocument, StoredFile } from "@/types";
import { ShareDocumentDialog } from "../ShareDocumentDialog";
import { useFileCache, type FileEntry } from "./useFileCache";
import { MAX_ZOOM, MIN_ZOOM, useElementSize, useZoom } from "./useZoom";
import { isImage, isPdf } from "./fileKinds";
import { DownloadButton, ImageView, PdfView, StageMessage, type StageSize } from "./views";

const BAR_BUTTON = "h-10 w-10 shrink-0 cursor-pointer rounded-full bg-secondary/70 hover:bg-accent";
const NO_FILES: StoredFile[] = [];

/**
 * Full-screen viewer for one document's files: images and PDFs (pdf.js) with
 * zoom, swipe/arrows/thumbnails between files, and download/share. Lazy-loaded
 * by DocumentActions; the content unmounts on close, which aborts downloads and
 * frees everything it held.
 */
export default function DocumentViewer({
  document,
  open,
  onOpenChange,
}: {
  document: StoredDocument;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // Full screen, not the centred card the other dialogs use.
        className="top-0 left-0 flex h-dvh max-h-none w-screen max-w-none overflow-visible translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background/95 p-0 shadow-none sm:max-w-none"
        // Keep focus off the first toolbar button: its tooltip would pop up on open.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <ViewerBody document={document} />
      </DialogContent>
    </Dialog>
  );
}

function ViewerBody({ document }: { document: StoredDocument }) {
  const files = document.files ?? NO_FILES;
  const [index, setIndex] = useState(0);
  const current = files[Math.min(index, files.length - 1)] as StoredFile | undefined;
  const { entries, load } = useFileCache();
  const entry = current ? entries[storagePath(current)] : undefined;
  const [undecodable, setUndecodable] = useState<ReadonlySet<string>>(new Set());

  const stageRef = useRef<HTMLDivElement>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  // Stable, or React would detach and re-attach it (and set state) on every render.
  const attachStage = useCallback((el: HTMLDivElement | null) => {
    stageRef.current = el;
    setStageEl(el);
  }, []);
  const stage = useElementSize(stageRef);
  const go = useCallback(
    (to: number) => setIndex((i) => (to >= 0 && to < files.length ? to : i)),
    [files.length]
  );
  const { zoom, zoomIn, zoomOut, reset } = useZoom(stageRef, (direction) => go(index + direction));

  // Each file opens at fit.
  useEffect(() => reset(), [index, reset]);

  // The file on screen first, then the next one, so paging forward is instant.
  const next = files[index + 1];
  const currentReady = entry?.status === "ready";
  useEffect(() => {
    if (current) load(current);
  }, [current, load]);
  useEffect(() => {
    if (currentReady && next) load(next);
  }, [currentReady, next, load]);

  // On the window, not a wrapper: when the focused button disappears (Next on the
  // last-but-one file) focus falls to <body>, and the keys must still work.
  const rootRef = useRef<HTMLDivElement>(null);
  const keys = useRef({ index, go, zoomIn, zoomOut, reset });
  useLayoutEffect(() => {
    keys.current = { index, go, zoomIn, zoomOut, reset };
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return; // ⌘+ is the browser's zoom
      const content = rootRef.current?.closest('[data-slot="dialog-content"]');
      const target = e.target as Node;
      // Keys typed in the share dialog (its own content element) aren't ours.
      if (!content || (target !== window.document.body && !content.contains(target))) return;
      const k = keys.current;
      if (e.key === "ArrowRight") k.go(k.index + 1);
      else if (e.key === "ArrowLeft") k.go(k.index - 1);
      else if (e.key === "+" || e.key === "=") k.zoomIn();
      else if (e.key === "-") k.zoomOut();
      else if (e.key === "0") k.reset();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const download = useCallback(() => {
    if (current) void downloadFile(current);
  }, [current]);
  const markUndecodable = useCallback(() => {
    if (current) setUndecodable((s) => new Set(s).add(storagePath(current)));
  }, [current]);

  const previewable =
    current && entry?.status === "ready" && !undecodable.has(storagePath(current)) && (isPdf(current) || isImage(current));

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      {/* Clear of the status bar / Dynamic Island (portrait) and the notch side (landscape). */}
      <header className="flex items-center gap-2 border-b border-foreground/10 pt-safe-2 pr-safe-3 pb-2 pl-safe-3 sm:gap-3 sm:pt-safe-3 sm:pr-safe-5 sm:pb-3 sm:pl-safe-5">
        <div className="min-w-0 flex-1">
          <DialogTitle className="truncate font-display text-base font-semibold sm:text-lg">{document.title}</DialogTitle>
          <DialogDescription className="truncate text-xs text-muted-foreground">
            {current ? (
              <>
                {current.name} · <span className="figure">{formatBytes(current.size || 0, 1)}</span>
                {files.length > 1 && (
                  <>
                    {" · "}
                    <span className="figure">
                      {index + 1} of {files.length}
                    </span>
                  </>
                )}
              </>
            ) : (
              "No files"
            )}
          </DialogDescription>
        </div>
        {current && <BarButton label="Download file" onClick={download} icon={<Download className="h-4 w-4" />} />}
        {current && canShareFiles() && <ShareDocumentDialog document={document} className={BAR_BUTTON} initialPath={storagePath(current)} />}
        {files.length > 1 && (
          <BarButton
            label="Download all as zip"
            onClick={() => void downloadDocumentAsZip(document)}
            icon={<CloudDownload className="h-4 w-4" />}
          />
        )}
        <DialogClose asChild>
          <Button variant="ghost" size="icon" className={BAR_BUTTON} aria-label="Close viewer">
            <X className="h-4 w-4" />
          </Button>
        </DialogClose>
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={attachStage}
          role="region"
          aria-label="Preview"
          className={cn(
            "h-full w-full overflow-auto overscroll-contain [touch-action:pan-x_pan-y]",
            zoom > MIN_ZOOM && "cursor-grab data-[dragging]:cursor-grabbing"
          )}
        >
          {!current ? (
            <StageMessage icon={<FileQuestion className="h-6 w-6" />} title="This document has no files" />
          ) : (
            <Stage
              file={current}
              entry={entry}
              undecodable={undecodable.has(storagePath(current))}
              stage={stage}
              zoom={zoom}
              stageEl={stageEl}
              onRetry={load}
              onDownload={download}
              onUndecodable={markUndecodable}
            />
          )}
        </div>
        {index > 0 && <SideArrow direction={-1} onClick={() => go(index - 1)} />}
        {index < files.length - 1 && <SideArrow direction={1} onClick={() => go(index + 1)} />}
      </div>

      <footer className="safe-bottom flex flex-col items-center gap-3 border-t border-foreground/10 pt-3 pr-safe-3 pl-safe-3">
        {previewable && (
          <div role="group" aria-label="Zoom" className="flex items-center gap-1 rounded-full border bg-surface-2/70 p-1">
            <Button variant="ghost" size="icon" className="h-9 w-9 cursor-pointer rounded-full" aria-label="Zoom out" disabled={zoom <= MIN_ZOOM + 0.001} onClick={zoomOut}>
              <Minus className="h-4 w-4" />
            </Button>
            <Button variant="ghost" className="figure h-9 min-w-16 cursor-pointer rounded-full px-3 text-xs" aria-label="Zoom to fit" onClick={reset}>
              {Math.round(zoom * 100)}%
            </Button>
            <Button variant="ghost" size="icon" className="h-9 w-9 cursor-pointer rounded-full" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM - 0.001} onClick={zoomIn}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        )}
        {files.length > 1 && (
          <nav aria-label="Files" className="flex max-w-full gap-2 overflow-x-auto px-1 pb-1">
            {files.map((file, i) => (
              <Thumbnail key={storagePath(file)} file={file} index={i} active={i === index} entry={entries[storagePath(file)]} onSelect={go} />
            ))}
          </nav>
        )}
      </footer>
    </div>
  );
}

/** What the stage shows for the current file. */
function Stage({
  file,
  entry,
  undecodable,
  stage,
  zoom,
  stageEl,
  onRetry,
  onDownload,
  onUndecodable,
}: {
  file: StoredFile;
  entry: FileEntry | undefined;
  undecodable: boolean;
  stage: StageSize;
  zoom: number;
  stageEl: HTMLElement | null;
  onRetry: (file: StoredFile) => void;
  onDownload: () => void;
  onUndecodable: () => void;
}) {
  if (!entry || entry.status === "loading")
    return <StageMessage icon={<Loader2 className="h-6 w-6 animate-spin" />} title={`Loading ${file.name}…`} />;
  if (entry.status === "error")
    return (
      <StageMessage icon={<FileWarning className="h-6 w-6" />} title="Couldn't load this file">
        <p className="max-w-xs text-sm text-muted-foreground">{entry.message}</p>
        {/* Codes only, so a screenshot says exactly what failed. */}
        <p className="max-w-xs font-mono text-[11px] text-muted-foreground/70">{entry.detail}</p>
        <Button variant="outline" className="mt-1 cursor-pointer" onClick={() => onRetry(file)}>
          <RotateCw className="mr-2 h-4 w-4" />
          Retry
        </Button>
      </StageMessage>
    );
  if (!undecodable && isPdf(file))
    return <PdfView file={entry.file} stage={stage} zoom={zoom} root={stageEl} onDownload={onDownload} />;
  if (!undecodable && isImage(file))
    return <ImageView src={entry.objectUrl} name={file.name} stage={stage} zoom={zoom} onUnsupported={onUndecodable} />;
  return (
    <StageMessage icon={<FileQuestion className="h-6 w-6" />} title="Preview isn't available for this file">
      <p className="max-w-xs text-sm text-muted-foreground">Download it to open it in another app.</p>
      <DownloadButton onClick={onDownload} />
    </StageMessage>
  );
}

function BarButton({ label, onClick, icon, className }: { label: string; onClick: () => void; icon: React.ReactNode; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className={cn(BAR_BUTTON, className)} aria-label={label} onClick={onClick}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent><p>{label}</p></TooltipContent>
    </Tooltip>
  );
}

function SideArrow({ direction, onClick }: { direction: 1 | -1; onClick: () => void }) {
  const Icon = direction < 0 ? ChevronLeft : ChevronRight;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={direction < 0 ? "Previous file" : "Next file"}
      onClick={onClick}
      className={cn(
        // Phones swipe (and have the thumbnails): arrows there would sit on the document.
        "panel absolute top-1/2 hidden h-11 w-11 -translate-y-1/2 cursor-pointer rounded-full shadow-xl sm:inline-flex",
        // Clear of the notch in landscape.
        direction < 0 ? "left-[max(1rem,env(safe-area-inset-left))]" : "right-[max(1rem,env(safe-area-inset-right))]"
      )}
    >
      <Icon className="h-5 w-5" />
    </Button>
  );
}

const Thumbnail = memo(function Thumbnail({
  file,
  index,
  active,
  entry,
  onSelect,
}: {
  file: StoredFile;
  index: number;
  active: boolean;
  entry: FileEntry | undefined;
  onSelect: (index: number) => void;
}) {
  const Icon = isImage(file) ? FileImage : FileText;
  return (
    <button
      type="button"
      aria-label={`Show ${file.name}`}
      aria-current={active ? "true" : undefined}
      onClick={() => onSelect(index)}
      className={cn(
        "relative grid h-14 w-14 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 bg-secondary transition-colors",
        active ? "border-primary" : "border-transparent opacity-70 hover:opacity-100"
      )}
    >
      {entry?.status === "ready" && isImage(file) ? (
        <img src={entry.objectUrl} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
      )}
      <span className="figure absolute right-1 bottom-0.5 text-[10px] font-semibold text-muted-foreground">{index + 1}</span>
    </button>
  );
});
