/**
 * Scanned pages: adding photos, and turning the reviewed pages into the
 * files that get uploaded (JPEGs, or one PDF).
 */
import { v4 as uuidv4 } from "uuid";
import { isFullQuad, type Quad } from "./geometry";
import {
  PAGE_MAX_DIMENSION,
  PAGE_TARGET_BYTES,
  renderThumbnail as renderThumbnailFromPreview,
  type Rotation,
} from "./imageOps";
import { prepareInBackground, processInBackground, type Job, type Priority } from "./scanWorkerClient";

/** More pages than this in one document risks running a phone out of memory. */
export const MAX_SCAN_PAGES = 30;

export interface ScanPage {
  id: string;
  /** The photo as taken. */
  file: File;
  /** Upright size of the photo. */
  width: number;
  height: number;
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

/** Reads a photo into a page (in the background). Throws a user-readable error if it can't be decoded. */
export async function createScanPage(file: File): Promise<ScanPage> {
  if (file.type && !file.type.startsWith("image/")) throw new Error(`“${file.name}” is not an image.`);
  try {
    const prepared = await prepareInBackground(file);
    return { id: uuidv4(), file, ...prepared, manualQuad: null, rotation: 0 };
  } catch (error) {
    console.error("Reading photo failed:", error);
    // Typically HEIC on Android / desktop Chrome.
    throw new Error(`“${file.name}” can't be read on this device. Try taking the photo again, or use a JPEG or PNG.`);
  }
}

/** Small JPEG of the page as it will be saved, for the review screen. */
export const renderThumbnail = (page: ScanPage, removeBackground: boolean, enhance: boolean, maxDimension = 600): Promise<Blob> =>
  renderThumbnailFromPreview(page.preview, effectiveQuad(page, removeBackground), page.rotation, enhance, maxDimension);

/** Characters that break file names on some systems or Storage paths. */
export const safeFileName = (title: string) =>
  title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|#[\]\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "Scan";

/** A page that couldn't be processed; its message is meant for the user. */
export class ScanPageError extends Error {}

const isEmbeddable = (file: File) => file.type === "image/jpeg" || file.type === "image/png";

const canUploadAsIs = (page: ScanPage, quad: Quad | null, enhance: boolean) =>
  !quad &&
  !enhance &&
  page.rotation === 0 &&
  isEmbeddable(page.file) &&
  page.file.size <= PAGE_TARGET_BYTES &&
  Math.max(page.width, page.height) <= PAGE_MAX_DIMENSION;

/**
 * Processed pages, by page id, for the settings they were made with. Pages
 * are processed ahead of time while the user reviews and types (prefetchPages),
 * so Save usually only has to upload.
 */
const processed = new Map<string, { settings: string; job: Job<Blob> }>();

const settingsKey = (page: ScanPage, quad: Quad | null, enhance: boolean) =>
  `${page.rotation}|${enhance}|${JSON.stringify(quad)}`;

/** The processed page; reuses (and hurries) work already started for the same settings. */
function processedBlob(page: ScanPage, removeBackground: boolean, enhance: boolean, priority: Priority): Promise<Blob> {
  const quad = effectiveQuad(page, removeBackground);
  const settings = settingsKey(page, quad, enhance);
  const cached = processed.get(page.id);
  if (cached && cached.settings !== settings) cached.job.cancel(); // outdated, if not started yet
  if (cached && cached.settings === settings) {
    if (priority === "high") cached.job.promote();
    return cached.job.result;
  }
  const job = processInBackground(
    page.file,
    { quad, rotation: page.rotation, enhance, width: page.width, height: page.height },
    priority
  );
  job.result.catch(() => {
    // A failed attempt isn't kept: Save tries again (and reports the error).
    if (processed.get(page.id)?.job === job) processed.delete(page.id);
  });
  processed.set(page.id, { settings, job });
  return job.result;
}

/**
 * Starts processing pages in the background (low priority) with the current
 * settings, and forgets results for pages that are gone. Call whenever the
 * pages or settings change (debounced: crop dragging shouldn't thrash).
 */
export function prefetchPages(pages: ScanPage[], removeBackground: boolean, enhance: boolean) {
  const ids = new Set(pages.map((p) => p.id));
  for (const [id, entry] of processed) {
    if (!ids.has(id)) {
      entry.job.cancel(); // don't spend the phone's CPU on a page that's gone
      processed.delete(id);
    }
  }
  for (const page of pages) {
    if (canUploadAsIs(page, effectiveQuad(page, removeBackground), enhance)) continue;
    void processedBlob(page, removeBackground, enhance, "low").catch(() => {});
  }
}

/** One page as a compressed image file, ready to upload. */
async function pageToFile(page: ScanPage, removeBackground: boolean, enhance: boolean, name: string): Promise<File> {
  const quad = effectiveQuad(page, removeBackground);
  // Already small enough and nothing to change: upload as is, without a lossy re-encode.
  if (canUploadAsIs(page, quad, enhance)) {
    const ext = page.file.type === "image/png" ? "png" : "jpg";
    return new File([page.file], `${name}.${ext}`, { type: page.file.type, lastModified: Date.now() });
  }
  const blob = await processedBlob(page, removeBackground, enhance, "high");
  return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
}

export interface PendingPageFile {
  name: string;
  /** For progress until the file exists: a typical processed page. */
  estimatedSize: number;
  file: Promise<File>;
}

/**
 * Starts processing every page right away (one at a time, in the
 * background) and returns a promise per page, so uploading can begin as soon
 * as the first page is ready. A failed page rejects with a ScanPageError.
 * Images are named <document name>.jpg for one page, else <document name>-1.jpg, -2.jpg…
 */
export function startPageFiles(
  pages: ScanPage[],
  { title, removeBackground, enhance }: { title: string; removeBackground: boolean; enhance: boolean }
): PendingPageFile[] {
  const base = safeFileName(title);
  return pages.map((page, i) => {
    const name = pages.length === 1 ? base : `${base}-${i + 1}`;
    const file = pageToFile(page, removeBackground, enhance, name).catch((error) => {
      console.error(`Processing page ${i + 1} failed:`, error);
      throw new ScanPageError(`Page ${i + 1} couldn't be processed. Remove it or take it again.`);
    });
    file.catch(() => {}); // handled by whoever awaits it; never an unhandled rejection
    return { name: `${name}.jpg`, estimatedSize: Math.min(page.file.size, 600 * 1024), file };
  });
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

/** All pages in one PDF named <document name>.pdf. */
export async function pagesToPdf(files: File[], title: string): Promise<File> {
  const bytes = await imagesToPdf(files, title);
  return new File([bytes as BlobPart], `${safeFileName(title)}.pdf`, { type: "application/pdf", lastModified: Date.now() });
}
