import { useCallback, useEffect, useRef, useState } from "react";
import { storagePath } from "@/lib/storedFile";
import { describeFileFetchFailure, fetchStoredFile, fileFetchDetail } from "@/lib/fileFetch";
import type { StoredFile } from "@/types";

export type FileEntry =
  | { status: "loading" }
  /** `objectUrl` points at `file` and lives until the viewer closes. */
  | { status: "ready"; file: File; objectUrl: string }
  /** `message` says why, for the person (missing, no access, offline). */
  | { status: "error"; message: string; detail: string };

/**
 * The viewer's files, fetched once per opening and kept in memory only (never
 * in a cache that could outlive sign-out). Closing the viewer aborts what is
 * still downloading and frees every object URL.
 */
export function useFileCache() {
  const [entries, setEntries] = useState<Readonly<Record<string, FileEntry>>>({});
  const controller = useRef<AbortController | null>(null);
  const started = useRef(new Set<string>());
  const objectUrls = useRef<string[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    controller.current = ctrl;
    const startedPaths = started.current;
    const urls = objectUrls.current;
    return () => {
      ctrl.abort();
      startedPaths.clear(); // StrictMode remounts: fetch again what this mount dropped
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.length = 0;
    };
  }, []);

  /** Starts fetching `file` unless it's loaded or loading. A failed file is fetched again. */
  const load = useCallback((file: StoredFile) => {
    const ctrl = controller.current;
    const key = storagePath(file);
    if (!ctrl || started.current.has(key)) return;
    started.current.add(key);
    setEntries((e) => ({ ...e, [key]: { status: "loading" } }));
    fetchStoredFile(file, ctrl.signal).then(
      (fetched) => {
        if (ctrl.signal.aborted) return;
        const objectUrl = URL.createObjectURL(fetched);
        objectUrls.current.push(objectUrl);
        setEntries((e) => ({ ...e, [key]: { status: "ready", file: fetched, objectUrl } }));
      },
      (error) => {
        if (ctrl.signal.aborted) return;
        console.error("Error loading file to view:", error);
        started.current.delete(key);
        setEntries((e) => ({ ...e, [key]: { status: "error", message: describeFileFetchFailure(error), detail: fileFetchDetail(error) } }));
      }
    );
  }, []);

  return { entries, load };
}
