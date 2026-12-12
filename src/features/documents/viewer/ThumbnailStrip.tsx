import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { StoredFile } from "@/types";
import { FileThumb } from "./FileThumb";
import type { FileEntry } from "./useFileCache";

const FADE = "48px";

/**
 * One row of thumbnails that scrolls sideways. Keeps the current file in view
 * as you swipe or use the arrows, turns a mouse wheel into sideways scrolling,
 * and fades the edge that has more beyond it.
 */
export const ThumbnailStrip = memo(function ThumbnailStrip({
  files,
  index,
  entries,
  load,
  onSelect,
}: {
  files: StoredFile[];
  index: number;
  entries: Readonly<Record<string, FileEntry>>;
  load: (file: StoredFile) => void;
  onSelect: (index: number) => void;
}) {
  const stripRef = useRef<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLElement | null) => {
    stripRef.current = el;
    setStrip(el);
  }, []);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  // The current thumbnail, centred whenever the file changes (swipe, arrows, keys).
  useLayoutEffect(() => {
    const el = stripRef.current;
    const active = el?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!el || !active) return;
    const left = active.offsetLeft - el.clientWidth / 2 + active.offsetWidth / 2;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo?.({ left, behavior: reduce ? "auto" : "smooth" });
  }, [index]);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // A mouse wheel only scrolls up and down: turn that into sideways here.
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [measure]);

  const mask = `linear-gradient(to right, ${edges.left ? "transparent" : "#000"}, #000 ${FADE}, #000 calc(100% - ${FADE}), ${edges.right ? "transparent" : "#000"})`;

  return (
    <nav
      ref={attach}
      aria-label="Files"
      onScroll={measure}
      className="relative flex min-w-0 max-w-full gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={{ maskImage: mask, WebkitMaskImage: mask }}
    >
      {files.map((file, i) => (
        <StripThumb key={file.url} file={file} index={i} active={i === index} entry={entries[file.url]} load={load} root={strip} onSelect={onSelect} />
      ))}
    </nav>
  );
});

const StripThumb = memo(function StripThumb({
  file,
  index,
  active,
  entry,
  load,
  root,
  onSelect,
}: {
  file: StoredFile;
  index: number;
  active: boolean;
  entry: FileEntry | undefined;
  load: (file: StoredFile) => void;
  root: Element | null;
  onSelect: (index: number) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-index={index}
          aria-label={`Show ${file.name}`}
          aria-current={active ? "true" : undefined}
          onClick={() => onSelect(index)}
          className={cn(
            "relative h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 transition-[opacity,border-color]",
            active ? "border-primary" : "border-transparent opacity-60 hover:opacity-100"
          )}
        >
          <FileThumb file={file} entry={entry} load={load} root={root} className="h-full w-full" />
          <span className="figure absolute right-1 bottom-0.5 rounded bg-background/70 px-0.5 text-[10px] font-semibold text-muted-foreground">{index + 1}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent><p>{file.name}</p></TooltipContent>
    </Tooltip>
  );
});
