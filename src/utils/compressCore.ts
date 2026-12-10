/**
 * Client-side compression run before a file is uploaded.
 *
 * Rules (each exists to keep the vault's copy trustworthy):
 * - Images are re-encoded "visually lossless": downscaled only when larger than
 *   MAX_IMAGE_DIMENSION (about 250 dpi for an A4 page), then saved as JPEG at high quality.
 * - PDFs are only rewritten losslessly: uncompressed streams get Flate (zip)
 *   compression and objects are packed into object streams. Page content,
 *   images and fonts are byte-for-byte untouched.
 * - Signed or encrypted PDFs are never touched: rewriting them would
 *   invalidate the signature or fail.
 * - The compressed file is kept only if it is at least MIN_SAVINGS smaller;
 *   on any error the original is uploaded unchanged.
 */

const MAX_IMAGE_DIMENSION = 3000;
const JPEG_QUALITY_FROM_JPEG = 0.85; // source was already lossy
const JPEG_QUALITY_FROM_LOSSLESS = 0.92; // PNG etc.: often sharp text edges
const MIN_SAVINGS = 0.1; // keep the result only if >= 10% smaller
const MIN_IMAGE_BYTES = 150 * 1024; // smaller images aren't worth re-encoding
const MAX_PDF_BYTES = 50 * 1024 * 1024; // avoid freezing the tab on huge PDFs

/** Image types the browser can decode and that are safe to flatten to JPEG. */
const COMPRESSIBLE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/bmp",
  "image/tiff",
  "image/heic",
  "image/heif",
]);

export interface CompressionResult {
  file: File;
  originalSize: number;
  compressed: boolean;
}

const unchanged = (file: File): CompressionResult => ({
  file,
  originalSize: file.size,
  compressed: false,
});

const isWorthKeeping = (original: number, result: number) =>
  result <= original * (1 - MIN_SAVINGS);

/**
 * Compress one file. Runs in a Web Worker or on the main thread.
 * Throws on failure; the caller (compressFile.ts) decides the fallback.
 */
export async function compressFileUnsafe(file: File): Promise<CompressionResult> {
  if (isPdf(file)) return compressPdf(file);
  if (isCompressibleImage(file)) return compressImage(file);
  return unchanged(file);
}

export const isCompressibleImage = (file: File) => COMPRESSIBLE_IMAGE_TYPES.has(file.type);

export const isPdf = (file: File) =>
  file.type === "application/pdf" || /\.pdf$/i.test(file.name);

// ---------------------------------------------------------------- images ---

async function compressImage(file: File): Promise<CompressionResult> {
  if (file.size < MIN_IMAGE_BYTES) return unchanged(file);

  // Throws for formats the browser can't decode (e.g. HEIC on desktop
  // Chrome); the caller then falls back to the original.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const quality =
      file.type === "image/jpeg" ? JPEG_QUALITY_FROM_JPEG : JPEG_QUALITY_FROM_LOSSLESS;
    const blob = await drawAsJpeg(bitmap, width, height, quality);

    if (!blob || !isWorthKeeping(file.size, blob.size)) return unchanged(file);

    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return {
      file: new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified }),
      originalSize: file.size,
      compressed: true,
    };
  } finally {
    bitmap.close();
  }
}

/** OffscreenCanvas in a worker (or modern main thread); <canvas> otherwise. */
async function drawAsJpeg(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  quality: number
): Promise<Blob | null> {
  const paint = (ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D) => {
    // JPEG has no transparency: put transparent areas on white, not black.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
  };

  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
    paint(ctx);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    canvas.width = canvas.height = 0; // release memory promptly (iOS Safari)
    return blob;
  }

  if (typeof document === "undefined") throw new Error("No canvas available in this context");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  paint(ctx);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  );
  canvas.width = canvas.height = 0;
  return blob;
}

// ------------------------------------------------------------------ PDFs ---

async function compressPdf(file: File): Promise<CompressionResult> {
  if (file.size > MAX_PDF_BYTES) return unchanged(file);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const optimized = await optimizePdfBytes(bytes);
  if (!optimized || !isWorthKeeping(bytes.length, optimized.length)) return unchanged(file);

  return {
    file: new File([optimized as BlobPart], file.name, {
      type: "application/pdf",
      lastModified: file.lastModified,
    }),
    originalSize: file.size,
    compressed: true,
  };
}

/** Quick check on the raw bytes: signature dictionaries carry /ByteRange. */
function rawBytesLookSigned(bytes: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return /\/ByteRange\s*\[/.test(text) || /\/Type\s*\/Sig\b/.test(text);
}

/**
 * Lossless PDF rewrite. Returns null when the PDF must not be touched
 * (signed, encrypted, unparsable).
 * Exported separately so it can be tested without browser APIs.
 */
export async function optimizePdfBytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (rawBytesLookSigned(bytes)) return null;

  const { PDFDocument, PDFDict, PDFName, PDFRawStream } = await import("pdf-lib");

  // Throws EncryptedPDFError for encrypted files: caller keeps the original.
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const context = pdf.context;

  // Signatures can hide inside compressed object streams, invisible to the
  // raw byte check; once parsed they are plain dictionaries.
  const acroForm = pdf.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (acroForm?.get(PDFName.of("SigFlags"))) return null;

  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream ? obj.dict : null;
    if (!dict) continue;
    if (dict.get(PDFName.of("ByteRange")) || dict.get(PDFName.of("Type")) === PDFName.of("Sig")) {
      return null;
    }

    // Deflate streams that were stored uncompressed: same bytes after decode.
    if (obj instanceof PDFRawStream && !dict.has(PDFName.of("Filter"))) {
      if (dict.get(PDFName.of("Type")) === PDFName.of("Metadata")) continue; // XMP should stay readable
      const deflated = await deflate(obj.contents);
      if (deflated.length >= obj.contents.length) continue;
      const newDict = dict.clone(context);
      newDict.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
      newDict.set(PDFName.of("Length"), context.obj(deflated.length));
      newDict.delete(PDFName.of("DecodeParms"));
      context.assign(ref, PDFRawStream.of(newDict, deflated));
    }
  }
  return pdf.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
}

/** zlib-wrapped deflate, which is exactly what PDF's FlateDecode expects. */
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
