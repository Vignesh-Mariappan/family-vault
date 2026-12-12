/**
 * PDF rendering for the document viewer, on pdf.js (legacy build: it carries
 * the polyfills older iOS Safari needs). Only ever `import()`ed by the viewer's
 * PdfView, so pdf.js and its worker load the first time someone opens a PDF.
 *
 * Pages are rendered one at a time to an offscreen canvas and handed back as an
 * image Blob; the canvas is freed right away. A canvas per page would hold
 * ~20 MB each and crash iOS Safari (it caps total canvas memory) on long PDFs.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Served by the pdfjsAssets plugin in vite.config.ts; the worker needs absolute URLs. */
const assetUrl = (dir: string) => new URL(`/pdfjs/${pdfjs.version}/${dir}/`, window.location.origin).href;

/** iOS Safari refuses canvases above 16.7 M pixels; stay well under. */
const MAX_PAGE_PIXELS = 12_000_000;

export type PdfPageSize = { width: number; height: number };

export interface PdfDocument {
  /** Size of each page at scale 1 (PDF points), in order. */
  pages: PdfPageSize[];
  /**
   * Renders page `index` (0-based) about `pixelWidth` wide. Renders run one
   * after another; one aborted before its turn is skipped (rejects).
   */
  renderPage: (index: number, pixelWidth: number, signal?: AbortSignal) => Promise<Blob>;
  destroy: () => void;
}

/** The PDF needs a password: the viewer can't show it; the person can still download it. */
export class PdfPasswordError extends Error {
  constructor() {
    super("This PDF is password-protected");
    this.name = "PdfPasswordError";
  }
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    // WebP is smaller and faster to encode; browsers that can't encode it (Safari) return PNG.
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the page"))), "image/webp", 0.92)
  );

export const openPdf = async (data: ArrayBuffer): Promise<PdfDocument> => {
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    wasmUrl: assetUrl("wasm"),
    standardFontDataUrl: assetUrl("standard_fonts"),
    enableXfa: false,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "PasswordException") throw new PdfPasswordError();
    throw error;
  }

  const pages: PdfPageSize[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { width, height } = (await doc.getPage(i)).getViewport({ scale: 1 });
    pages.push({ width, height });
  }

  let destroyed = false;
  let queue: Promise<unknown> = Promise.resolve();

  const render = async (index: number, pixelWidth: number) => {
    if (destroyed) throw new Error("The PDF was closed");
    const page = await doc.getPage(index + 1);
    const { width, height } = pages[index];
    let scale = pixelWidth / width;
    if (width * height * scale * scale > MAX_PAGE_PIXELS) scale = Math.sqrt(MAX_PAGE_PIXELS / (width * height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    try {
      await page.render({ canvas, viewport }).promise;
      return await toBlob(canvas);
    } finally {
      // Give the memory back now, not at the next GC (iOS counts it until then).
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
  };

  return {
    pages,
    renderPage: (index, pixelWidth, signal) => {
      const next = queue.then(() => {
        if (signal?.aborted) throw new DOMException("Not needed any more", "AbortError");
        return render(index, pixelWidth);
      });
      queue = next.catch(() => {});
      return next;
    },
    destroy: () => {
      destroyed = true;
      void task.destroy();
    },
  };
};
