/**
 * Browser-side image work for the scanner: decoding photos, cropping and
 * flattening them, rotating, and encoding JPEGs. Main thread, one page at a
 * time, and every canvas is released right after use: phones (iOS Safari in
 * particular) kill the tab when too much canvas memory is held.
 */
import { detectDocumentQuad, DETECT_MAX_DIMENSION } from "./detectDocument";
import { isFullQuad, outputSize, warpPerspective, type Quad } from "./geometry";

export type Rotation = 0 | 90 | 180 | 270;

/** Long edge of a saved page: about 250 dpi for an A4 sheet, matching compressCore. */
export const PAGE_MAX_DIMENSION = 3000;
/** Pixels decoded from a photo before cropping. iOS refuses canvases over ~16.7 MP. */
const SOURCE_MAX_PIXELS = 12_000_000;
/** Long edge of the copy kept in memory for previews and the crop editor. */
export const PREVIEW_MAX_DIMENSION = 1400;
/** Visually lossless for photographed pages; the source was already JPEG. */
export const PAGE_JPEG_QUALITY = 0.88;

export const releaseCanvas = (canvas: HTMLCanvasElement) => {
  canvas.width = 0;
  canvas.height = 0;
};

const newCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

const context2d = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  if (!ctx) throw new Error("Canvas is not available");
  return ctx;
};

const loadWithImageElement = (blob: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image format can't be read on this device."));
    };
    img.src = url;
  });

/**
 * Decodes a photo, upright (EXIF orientation applied), scaled so its long
 * edge is at most maxDimension and its area at most SOURCE_MAX_PIXELS.
 */
export async function decodeImage(blob: Blob, maxDimension: number): Promise<HTMLCanvasElement> {
  let source: ImageBitmap | HTMLImageElement;
  let width: number;
  let height: number;
  try {
    source = await createImageBitmap(blob, { imageOrientation: "from-image" });
    width = source.width;
    height = source.height;
  } catch {
    // Older Safari: no createImageBitmap for blobs. <img> applies EXIF too.
    source = await loadWithImageElement(blob);
    width = source.naturalWidth;
    height = source.naturalHeight;
  }
  try {
    if (!width || !height) throw new Error("This image is empty.");
    const scale = Math.min(1, maxDimension / Math.max(width, height), Math.sqrt(SOURCE_MAX_PIXELS / (width * height)));
    const canvas = newCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const ctx = context2d(canvas);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    if ("close" in source) source.close();
  }
}

export const canvasToJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the image (the device may be low on memory)."))),
      "image/jpeg",
      quality
    );
  });

/** Corners of the document in the photo, or null if none stands out. */
export function detectQuad(source: HTMLCanvasElement): Quad | null {
  const scale = Math.min(1, DETECT_MAX_DIMENSION / Math.max(source.width, source.height));
  const small = newCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  try {
    const ctx = context2d(small);
    ctx.drawImage(source, 0, 0, small.width, small.height);
    const { data } = ctx.getImageData(0, 0, small.width, small.height);
    return detectDocumentQuad(data, small.width, small.height);
  } finally {
    releaseCanvas(small);
  }
}

/**
 * Crops `source` to the quad (flattening perspective), then rotates.
 * Returns a new canvas; the source is not modified.
 */
export function renderPage(
  source: HTMLCanvasElement,
  quad: Quad | null,
  rotation: Rotation,
  maxDimension: number
): HTMLCanvasElement {
  let page: HTMLCanvasElement;
  if (quad && !isFullQuad(quad)) {
    const { width, height } = outputSize(quad, source.width, source.height, maxDimension);
    const pixels = context2d(source).getImageData(0, 0, source.width, source.height);
    const warped = warpPerspective(pixels, quad, width, height);
    page = newCanvas(width, height);
    context2d(page).putImageData(new ImageData(warped.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  } else {
    const scale = Math.min(1, maxDimension / Math.max(source.width, source.height));
    page = newCanvas(Math.round(source.width * scale), Math.round(source.height * scale));
    const ctx = context2d(page);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, page.width, page.height);
  }
  if (rotation === 0) return page;

  const turned = rotation === 90 || rotation === 270;
  const rotated = newCanvas(turned ? page.height : page.width, turned ? page.width : page.height);
  const ctx = context2d(rotated);
  ctx.translate(rotated.width / 2, rotated.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(page, -page.width / 2, -page.height / 2);
  releaseCanvas(page);
  return rotated;
}
