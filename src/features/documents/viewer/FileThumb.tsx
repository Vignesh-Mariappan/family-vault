import { memo, useEffect, useRef, useState } from "react";
import { FileImage, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StoredFile } from "@/types";
import { isImage } from "./fileKinds";
import type { FileEntry } from "./useFileCache";

/**
 * There are no stored previews, so a real thumbnail means downloading the
 * whole file: only images this small, and only once they scroll into view.
 * Bigger ones show their icon until they've been opened.
 */
export const THUMB_MAX_BYTES = 1_000_000;

/** A file's preview tile: the image once loaded (or small enough to load), else its type icon. */
export const FileThumb = memo(function FileThumb({
  file,
  entry,
  load,
  root,
  className,
}: {
  file: StoredFile;
  entry: FileEntry | undefined;
  load: (file: StoredFile) => void;
  /** The scrolling container, so only tiles near view load. */
  root: Element | null;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const wanted = isImage(file) && (file.size || 0) <= THUMB_MAX_BYTES;

  useEffect(() => {
    const el = ref.current;
    if (!el || !wanted || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: "50%" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, wanted]);

  useEffect(() => {
    if (near && wanted && !entry) load(file);
  }, [near, wanted, entry, load, file]);

  const Icon = isImage(file) ? FileImage : FileText;
  return (
    <span ref={ref} className={cn("grid place-items-center overflow-hidden bg-secondary", className)}>
      {entry?.status === "ready" && isImage(file) ? (
        <img src={entry.objectUrl} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
      )}
    </span>
  );
});
