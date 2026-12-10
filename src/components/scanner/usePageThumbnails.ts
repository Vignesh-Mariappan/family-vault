import { useEffect, useRef, useState } from "react";
import { effectiveQuad, renderThumbnail, type ScanPage } from "@/utils/scan/scanPages";

const signature = (page: ScanPage, removeBackground: boolean, enhance: boolean) =>
  `${page.rotation}|${enhance}|${JSON.stringify(effectiveQuad(page, removeBackground))}`;

/**
 * Object URLs of each page as it will be saved (cropped and rotated).
 * Rendered one at a time, only for pages whose crop or rotation changed;
 * URLs of replaced or removed pages are revoked.
 */
export function usePageThumbnails(pages: ScanPage[], removeBackground: boolean, enhance: boolean) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const rendered = useRef(new Map<string, { sig: string; url: string }>());
  const generation = useRef(0);

  useEffect(() => {
    const run = ++generation.current;
    const cache = rendered.current;

    // Forget pages that are gone.
    const ids = new Set(pages.map((p) => p.id));
    for (const [id, entry] of cache) {
      if (!ids.has(id)) {
        URL.revokeObjectURL(entry.url);
        cache.delete(id);
      }
    }
    setUrls(Object.fromEntries([...cache].map(([id, e]) => [id, e.url])));

    void (async () => {
      for (const page of pages) {
        const sig = signature(page, removeBackground, enhance);
        if (cache.get(page.id)?.sig === sig) continue;
        let blob: Blob;
        try {
          blob = await renderThumbnail(page, removeBackground, enhance);
        } catch (error) {
          console.error("Thumbnail failed:", error);
          continue;
        }
        if (run !== generation.current) return; // pages changed meanwhile; a newer run takes over
        const old = cache.get(page.id);
        if (old) URL.revokeObjectURL(old.url);
        cache.set(page.id, { sig, url: URL.createObjectURL(blob) });
        setUrls(Object.fromEntries([...cache].map(([id, e]) => [id, e.url])));
      }
    })();
  }, [pages, removeBackground, enhance]);

  // Revoke everything when the scanner unmounts.
  useEffect(() => {
    const cache = rendered.current;
    return () => {
      for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
      cache.clear();
    };
  }, []);

  return urls;
}

