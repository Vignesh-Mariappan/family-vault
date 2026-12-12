import { memo, useCallback, useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { LayoutGrid, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { StoredFile } from "@/types";
import { FileThumb } from "./FileThumb";
import { isPdf } from "./fileKinds";
import type { FileEntry } from "./useFileCache";

/** Above this many files the strip alone gets hard to search: offer the grid. */
export const ALL_FILES_FROM = 8;

/**
 * Every file of the document as a grid of name + size + thumbnail, filterable
 * by name. Picking one jumps the viewer to it. Opens scrolled to the current file.
 */
export const AllFilesDialog = memo(function AllFilesDialog({
  title,
  files,
  index,
  entries,
  load,
  onSelect,
}: {
  title: string;
  files: StoredFile[];
  index: number;
  entries: Readonly<Record<string, FileEntry>>;
  load: (file: StoredFile) => void;
  onSelect: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = useCallback(
    (i: number) => {
      onSelect(i);
      setOpen(false);
    },
    [onSelect]
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-14 shrink-0 cursor-pointer flex-col gap-0.5 rounded-xl px-3 text-[11px] font-semibold">
          <LayoutGrid className="h-4 w-4" aria-hidden />
          All {files.length}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex h-[85dvh] max-w-[calc(100%-1.5rem)] flex-col gap-4 p-5 sm:max-w-3xl"
        // Not the search box: on a phone that opens the keyboard over the grid.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <AllFilesBody title={title} files={files} index={index} entries={entries} load={load} onPick={pick} />
      </DialogContent>
    </Dialog>
  );
});

function AllFilesBody({
  title,
  files,
  index,
  entries,
  load,
  onPick,
}: {
  title: string;
  files: StoredFile[];
  index: number;
  entries: Readonly<Record<string, FileEntry>>;
  load: (file: StoredFile) => void;
  onPick: (index: number) => void;
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim().toLowerCase());
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const scrolled = useRef(false);

  const shown = files.map((file, i) => ({ file, i })).filter(({ file }) => !deferred || file.name.toLowerCase().includes(deferred));

  // Open on the current file, not at the top of a long list.
  useEffect(() => {
    if (!scroller || scrolled.current) return;
    scrolled.current = true;
    scroller.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView?.({ block: "center" });
  }, [scroller, index]);

  return (
    <>
      <div className="pr-10">
        <DialogTitle className="font-display text-xl font-semibold">All files</DialogTitle>
        <DialogDescription className="truncate text-sm text-muted-foreground">
          {title} · {files.length} files
        </DialogDescription>
      </div>
      <label htmlFor={searchId} className="relative block">
        <span className="sr-only">Find a file</span>
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={searchId}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a file by name"
          className="h-11 rounded-full pl-10"
          autoComplete="off"
        />
      </label>
      <div ref={setScroller} className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">No files match “{query.trim()}”.</p>
        ) : (
          <ul aria-label="All files" className="grid grid-cols-2 gap-3 pb-2 sm:grid-cols-4 md:grid-cols-5">
            {shown.map(({ file, i }) => (
              <GridItem key={file.url} file={file} index={i} active={i === index} entry={entries[file.url]} load={load} root={scroller} onPick={onPick} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

const GridItem = memo(function GridItem({
  file,
  index,
  active,
  entry,
  load,
  root,
  onPick,
}: {
  file: StoredFile;
  index: number;
  active: boolean;
  entry: FileEntry | undefined;
  load: (file: StoredFile) => void;
  root: Element | null;
  onPick: (index: number) => void;
}) {
  return (
    <li data-index={index}>
      <button
        type="button"
        aria-label={`Show ${file.name}`}
        aria-current={active ? "true" : undefined}
        onClick={() => onPick(index)}
        className={cn(
          "group flex w-full cursor-pointer flex-col gap-2 rounded-2xl border-2 p-2 text-left transition-colors",
          active ? "border-primary bg-secondary/60" : "border-transparent hover:bg-secondary/60"
        )}
      >
        <span className="relative block">
          <FileThumb file={file} entry={entry} load={load} root={root} className="aspect-[4/3] w-full rounded-xl" />
          <span className="figure absolute top-1.5 left-1.5 rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-semibold">{index + 1}</span>
          {active && <span className="absolute top-1.5 right-1.5 rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">Viewing</span>}
        </span>
        {/* Breaks at hyphens and dots first, mid-word only if it must. */}
        <span className="line-clamp-2 text-xs font-medium leading-snug [overflow-wrap:anywhere]">{file.name}</span>
        <span className="figure text-[11px] text-muted-foreground">
          {isPdf(file) ? "PDF" : "Image"} · {formatBytes(file.size || 0, 1)}
        </span>
      </button>
    </li>
  );
});
