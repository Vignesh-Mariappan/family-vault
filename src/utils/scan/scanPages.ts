/**
 * Scanned pages: adding photos, and turning the reviewed pages into the
 * files that get uploaded (JPEGs, or one PDF).
 */
import { v4 as uuidv4 } from "uuid";
import { compressFile } from "../compressFile";
import { isFullQuad, type Quad } from "./geometry";
import {
  canvasToJpeg,
  decodeImage,
  detectQuad,
  PAGE_JPEG_QUALITY,
  PAGE_MAX_DIMENSION,
  PREVIEW_MAX_DIMENSION,
  releaseCanvas,
  renderPage,
  type Rotation,
} from "./imageOps";

/** More pages than this in one document risks running a phone out of memory. */
export const MAX_SCAN_PAGES = 30;

export interface ScanPage {
  id: string;
  /** The photo as taken. */
  file: File;
  /** Upright, downscaled copy (JPEG) for previews and the crop editor. */
  preview: Blob;
  previewWidth: number;
  previewHeight: number;
  /** Document corners found automatically, if any. */
  detected: Quad | null;
  /** Corners set by hand in the crop editor; FULL_QUAD means "don't crop this page". */
  manualQuad: Quad | null;
  rotation: Rotation;
}

export type ScanOutputFormat = "pdf" | "images";

/** The crop applied to a page, or null for the whole photo. */
export const effectiveQuad = (page: ScanPage, removeBackground: boolean): Quad | null => {
  if (!removeBackground) return null;
  const quad = page.manualQuad ?? page.detected;
  return quad && !isFullQuad(quad) ? quad : null;
};

/** Reads a photo into a page. Throws a user-readable error if it can't be decoded. */
export async function createScanPage(file: File): Promise<ScanPage> {
  if (file.type && !file.type.startsWith("image/")) throw new Error(`“${file.name}” is not an image.`);
  let source: HTMLCanvasElement;
  try {
    source = await decodeImage(file, PREVIEW_MAX_DIMENSION);
  } catch {
    // Typically HEIC on Android / desktop Chrome.
    throw new Error(`“${file.name}” can't be read on this device. Try taking the photo again, or use a JPEG or PNG.`);
  }
  try {
    const detected = detectQuad(source);
    const preview = await canvasToJpeg(source, 0.9);
    return {
      id: uuidv4(),
      file,
      preview,
      previewWidth: source.width,
      previewHeight: source.height,
      detected,
      manualQuad: null,
      rotation: 0,
    };
  } finally {
    releaseCanvas(source);
  }
}

/** Small JPEG of the page as it will be saved, for the review screen. */
export async function renderThumbnail(page: ScanPage, removeBackground: boolean, maxDimension = 600): Promise<Blob> {
  const source = await decodeImage(page.preview, PREVIEW_MAX_DIMENSION);
  try {
    const out = renderPage(source, effectiveQuad(page, removeBackground), page.rotation, maxDimension);
    try {
      return await canvasToJpeg(out, 0.8);
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(source);
  }
}

/** Characters that break file names on some systems or Storage paths. */
export const safeFileName = (title: string) =>
  title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|#[\]\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "Scan";

const isEmbeddable = (file: File) => file.type === "image/jpeg" || file.type === "image/png";

/** One page as a compressed image file, ready to upload. */
async function processPage(page: ScanPage, removeBackground: boolean, name: string): Promise<File> {
  const quad = effectiveQuad(page, removeBackground);

  if (!quad && page.rotation === 0) {
    // Untouched photo: the regular upload compressor (resize to print size,
    // keep the original if compressing doesn't save at least 10%).
    const { file } = await compressFile(page.file);
    if (isEmbeddable(file)) {
      const ext = file.type === "image/png" ? "png" : "jpg";
      return new File([file], `${name}.${ext}`, { type: file.type, lastModified: Date.now() });
    }
    // Otherwise (e.g. a WebP or HEIC that wasn't converted) fall through and
    // re-encode, so every device can open it and it can go into a PDF.
  }

  const source = await decodeImage(page.file, Number.MAX_SAFE_INTEGER);
  try {
    const out = renderPage(source, quad, page.rotation, PAGE_MAX_DIMENSION);
    try {
      const blob = await canvasToJpeg(out, PAGE_JPEG_QUALITY);
      return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(source);
  }
}

const A4_SHORT_PT = 595.28;
const A4_LONG_PT = 841.89;

/**
 * One PDF page per image, sized to A4 width (portrait) or A4 height
 * (landscape) at the image's aspect ratio. The JPEGs are embedded as they
 * are: no second round of compression.
 */
async function imagesToPdf(images: File[], title: string): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator("FamilyVault");
  pdf.setProducer("FamilyVault scanner");
  for (const image of images) {
    const bytes = new Uint8Array(await image.arrayBuffer());
    const embedded = image.type === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    const landscape = embedded.width > embedded.height;
    const width = landscape ? A4_LONG_PT : A4_SHORT_PT;
    const height = (width * embedded.height) / embedded.width;
    const page = pdf.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }
  return pdf.save();
}

export interface BuildProgress {
  done: number;
  total: number;
}

/** Turns reviewed pages into the files to upload. */
export async function buildScanFiles(
  pages: ScanPage[],
  {
    title,
    removeBackground,
    format,
    onProgress,
  }: {
    title: string;
    removeBackground: boolean;
    format: ScanOutputFormat;
    onProgress?: (progress: BuildProgress) => void;
  }
): Promise<File[]> {
  if (pages.length === 0) throw new Error("Add at least one page.");
  const base = safeFileName(title);
  const images: File[] = [];
  for (let i = 0; i < pages.length; i++) {
    onProgress?.({ done: i, total: pages.length });
    // Let the progress text paint before the (blocking) pixel work.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Images: <document name>.jpg for one page, else <document name>-1.jpg,
    // -2.jpg… (the PDF is <document name>.pdf; these names are never seen then).
    const name = pages.length === 1 ? base : `${base}-${i + 1}`;
    try {
      images.push(await processPage(pages[i], removeBackground, name));
    } catch (error) {
      console.error(`Processing page ${i + 1} failed:`, error);
      throw new Error(`Page ${i + 1} couldn't be processed. Remove it or take it again.`);
    }
  }
  onProgress?.({ done: pages.length, total: pages.length });
  if (format === "images") return images;

  const bytes = await imagesToPdf(images, title);
  return [new File([bytes as BlobPart], `${base}.pdf`, { type: "application/pdf", lastModified: Date.now() })];
}
