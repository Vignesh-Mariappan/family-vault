/**
 * Image work for the scanner: decoding photos, cropping and flattening them,
 * rotating, and encoding JPEGs.
 *
 * Runs in a Web Worker (OffscreenCanvas) when the browser allows it, and on
 * the main thread otherwise (iOS before 16.4), so nothing here may touch the
 * DOM except behind a check. Every canvas is released right after use:
 * phones (iOS Safari in particular) kill the tab when too much canvas
 * memory is held.
 */
import { detectDocumentQuad, DETECT_MAX_DIMENSION } from "./detectDocument";
import { isFullQuad, outputSize, warpPerspective, type Quad } from "./geometry";
import { warpOnGpu } from "./gpuWarp";

export type Rotation = 0 | 90 | 180 | 270;
type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
type Drawable = ImageBitmap | HTMLImageElement | AnyCanvas;

/**
 * Long edge of a saved page: ~205 dpi for an A4 sheet, the usual quality
 * for scanned documents; small print stays sharp. (A 3000px page is over
 * twice the bytes for no visible gain on paper.)
 */
export const PAGE_MAX_DIMENSION = 2400;
export const PAGE_JPEG_QUALITY = 0.8;
/** A page bigger than this after encoding (very busy or noisy photo) is re-encoded once at PAGE_JPEG_MIN_QUALITY. */
export const PAGE_TARGET_BYTES = 900 * 1024;
export const PAGE_JPEG_MIN_QUALITY = 0.72;
/** Pixels decoded from a photo before cropping. iOS refuses canvases over ~16.7 MP. */
const SOURCE_MAX_PIXELS = 12_000_000;
/** Long edge of the copy kept in memory for previews and the crop editor. */
export const PREVIEW_MAX_DIMENSION = 1400;

export const newCanvas = (width: number, height: number): AnyCanvas => {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") throw new Error("No canvas available in this context");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

export const releaseCanvas = (canvas: AnyCanvas) => {
  canvas.width = 0;
  canvas.height = 0;
};

const context2d = (canvas: AnyCanvas): Ctx => {
  const ctx = canvas.getContext("2d") as Ctx | null;
  if (!ctx) throw new Error("Canvas is not available");
  return ctx;
};

export const encodeJpeg = async (canvas: AnyCanvas, quality: number): Promise<Blob> => {
  const blob =
    "convertToBlob" in canvas
      ? await canvas.convertToBlob({ type: "image/jpeg", quality })
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("Couldn't encode the image (the device may be low on memory).");
  return blob;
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

interface Decoded {
  image: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  close: () => void;
}

/**
 * Decodes a photo upright (EXIF orientation applied). With `resize`, asks the
 * browser to decode straight to that size, which is much faster and lighter
 * than decoding 12 MP and shrinking. Browsers that ignore the hint (or apply
 * it before rotating) are detected and decoded at full size instead.
 */
async function decode(blob: Blob, resize?: { width: number; height: number }): Promise<Decoded> {
  if (typeof createImageBitmap !== "undefined") {
    try {
      if (resize) {
        const bitmap = await createImageBitmap(blob, {
          imageOrientation: "from-image",
          resizeWidth: resize.width,
          resizeHeight: resize.height,
          resizeQuality: "high",
        });
        // Same aspect ratio as asked: the hint was honoured (or harmlessly ignored at full size).
        const asked = resize.width / resize.height;
        if (Math.abs(bitmap.width / bitmap.height - asked) < 0.02 * asked) {
          return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
        }
        bitmap.close();
      }
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch (error) {
      if (typeof document === "undefined") throw error;
    }
  }
  // Older Safari: no createImageBitmap for blobs. <img> applies EXIF too.
  const img = await loadWithImageElement(blob);
  return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
}

const drawScaled = (image: Drawable, width: number, height: number) => {
  const canvas = newCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const ctx = context2d(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/** Corners of the document in the photo, or null if none stands out. */
function detectQuad(source: AnyCanvas): Quad | null {
  const scale = Math.min(1, DETECT_MAX_DIMENSION / Math.max(source.width, source.height));
  const small = drawScaled(source, source.width * scale, source.height * scale);
  try {
    const { data } = context2d(small).getImageData(0, 0, small.width, small.height);
    return detectDocumentQuad(data, small.width, small.height);
  } finally {
    releaseCanvas(small);
  }
}

export interface PreparedPage {
  preview: Blob;
  previewWidth: number;
  previewHeight: number;
  /** Upright size of the original photo. */
  width: number;
  height: number;
  detected: Quad | null;
}

/** Reads a new photo: a preview copy, its size, and the document's corners. */
export async function preparePage(file: Blob): Promise<PreparedPage> {
  const decoded = await decode(file);
  try {
    const { width, height } = decoded;
    if (!width || !height) throw new Error("This image is empty.");
    const scale = Math.min(1, PREVIEW_MAX_DIMENSION / Math.max(width, height));
    const preview = drawScaled(decoded.image, width * scale, height * scale);
    try {
      return {
        detected: detectQuad(preview),
        preview: await encodeJpeg(preview, 0.9),
        previewWidth: preview.width,
        previewHeight: preview.height,
        width,
        height,
      };
    } finally {
      releaseCanvas(preview);
    }
  } finally {
    decoded.close();
  }
}

/**
 * "Enhance": evens out lighting and whitens the paper, like a flatbed scan.
 * Paper noise and shadows are most of a phone photo's JPEG size, so pages
 * come out several times smaller, and text gets crisper.
 *
 * 1. Estimate the paper's brightness everywhere: shrink 16x, keep only
 *    cells that look like paper (neutral colour, not dark, and surrounded
 *    by paper) and fill the rest
 *    (photos, stamps, logos) from the paper around them, take a local
 *    maximum (wipes out text), blur, scale back up. Never below 70% of the
 *    overall paper level.
 * 2. Divide the page by it (canvas "color-dodge" with the inverted estimate:
 *    page / estimate), so paper becomes ~white even under a shadow.
 * 3. Push near-white to white and deepen text a little.
 * Steps 2-3 are canvas blend modes, done by the browser's graphics engine.
 */
export function enhanceDocument(page: AnyCanvas): void {
  const { width, height } = page;
  const sw = Math.max(4, Math.round(width / 16));
  const sh = Math.max(4, Math.round(height / 16));
  const small = drawScaled(page, sw, sh);
  try {
    const sctx = context2d(small);
    const img = sctx.getImageData(0, 0, sw, sh);
    const d = img.data;

    // Overall paper level: 90th percentile of brightness.
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
    let seen = 0;
    let paper = 255;
    for (let v = 255; v >= 0; v--) {
      seen += hist[v];
      if (seen >= sw * sh * 0.1) {
        paper = v;
        break;
      }
    }
    const floor = paper * 0.7;

    // Only paper may set the paper level. Paper is neutral grey/white (even
    // in shadow) and not very dark; photos, colour stamps and black blocks
    // are not, and get the level of the paper around them instead, so they
    // keep their colours.
    const n = sw * sh;
    const looksLikePaper = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = d[j], g = d[j + 1], b = d[j + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      looksLikePaper[i] = max - min <= max * 0.15 + 8 && max >= paper * 0.6 ? 1 : 0;
    }
    // Shrinking blends colours at the edges of photos (orange + blue = grey,
    // which "looks like paper"): only trust cells whose neighbours are paper too.
    const isPaper = new Uint8Array(n);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let all = 1;
        for (let dy = -1; dy <= 1 && all; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(sw - 1, Math.max(0, x + dx));
            const yy = Math.min(sh - 1, Math.max(0, y + dy));
            if (!looksLikePaper[yy * sw + xx]) {
              all = 0;
              break;
            }
          }
        }
        isPaper[y * sw + x] = all;
      }
    }
    // Hardly any paper (a photo, or a colourful card filling the frame):
    // there is nothing to whiten, so leave the page exactly as it is.
    let paperCells = 0;
    for (let i = 0; i < n; i++) paperCells += isPaper[i];
    if (paperCells < n * 0.05) return;

    // Fill non-paper cells from paper neighbours, ring by ring.
    for (let round = 0, missing = n; missing > 0 && round < sw + sh; round++) {
      const next = isPaper.slice();
      missing = 0;
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const i = y * sw + x;
          if (isPaper[i]) continue;
          let r = 0, g = 0, b = 0, count = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx, yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= sw || yy >= sh) continue;
              const k = yy * sw + xx;
              if (!isPaper[k]) continue;
              r += d[k * 4]; g += d[k * 4 + 1]; b += d[k * 4 + 2];
              count++;
            }
          }
          if (count) {
            d[i * 4] = r / count; d[i * 4 + 1] = g / count; d[i * 4 + 2] = b / count;
            next[i] = 1;
          } else missing++;
        }
      }
      isPaper.set(next);
      if (round === sw + sh - 1 || missing === n) break;
    }

    // Separable max filter (removes remaining text), then box blur, per channel.
    const pass = (radius: number, op: "max" | "mean", horizontal: boolean) => {
      const src = new Uint8ClampedArray(d);
      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          for (let k = 0; k < 3; k++) {
            let acc = 0;
            let count = 0;
            for (let t = -radius; t <= radius; t++) {
              const xx = horizontal ? x + t : x;
              const yy = horizontal ? y : y + t;
              if (xx < 0 || yy < 0 || xx >= sw || yy >= sh) continue;
              const v = src[(yy * sw + xx) * 4 + k];
              if (op === "max") acc = v > acc ? v : acc;
              else acc += v;
              count++;
            }
            d[(y * sw + x) * 4 + k] = op === "max" ? acc : acc / count;
          }
        }
      }
    };
    pass(2, "max", true);
    pass(2, "max", false);
    pass(3, "mean", true);
    pass(3, "mean", false);
    for (let i = 0; i < d.length; i += 4) {
      for (let k = 0; k < 3; k++) if (d[i + k] < floor) d[i + k] = floor;
    }
    sctx.putImageData(img, 0, 0);

    // Inverted estimate at full size: 255 - background.
    const background = drawScaled(small, width, height);
    try {
      const bctx = context2d(background);
      bctx.globalCompositeOperation = "difference";
      bctx.fillStyle = "#ffffff";
      bctx.fillRect(0, 0, width, height);

      const ctx = context2d(page);
      ctx.save();
      ctx.globalCompositeOperation = "color-dodge"; // page / (1 - inverted) = page / background
      ctx.drawImage(background, 0, 0);
      ctx.fillStyle = "rgb(30,30,30)"; // page / 0.88: paper noise near white clips to white
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } finally {
      releaseCanvas(background);
    }

    // Deepen text: multiply the page with itself once (white stays white).
    const copy = drawScaled(page, width, height);
    try {
      const ctx = context2d(page);
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = 0.5;
      ctx.drawImage(copy, 0, 0);
      ctx.restore();
    } finally {
      releaseCanvas(copy);
    }
  } finally {
    releaseCanvas(small);
  }
}

/** Rotates a canvas clockwise; releases the input. */
function rotate(page: AnyCanvas, rotation: Rotation): AnyCanvas {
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

/**
 * Crops `source` to the quad (flattening perspective), then rotates.
 * The source is not modified or released.
 */
function renderFrom(source: AnyCanvas, quad: Quad | null, rotation: Rotation, maxDimension: number, enhance: boolean): AnyCanvas {
  let page: AnyCanvas;
  if (quad && !isFullQuad(quad)) {
    const { width, height } = outputSize(quad, source.width, source.height, maxDimension);
    const onGpu = warpOnGpu(source, quad, width, height);
    if (onGpu) {
      page = onGpu;
    } else {
      const pixels = context2d(source).getImageData(0, 0, source.width, source.height);
      const warped = warpPerspective(pixels, quad, width, height);
      page = newCanvas(width, height);
      context2d(page).putImageData(new ImageData(warped.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    }
  } else {
    const scale = Math.min(1, maxDimension / Math.max(source.width, source.height));
    page = drawScaled(source, source.width * scale, source.height * scale);
  }
  if (enhance) enhanceDocument(page);
  return rotate(page, rotation);
}

export interface ProcessOptions {
  quad: Quad | null;
  rotation: Rotation;
  enhance: boolean;
  /** Upright size of the photo, from preparePage: lets it decode straight to the needed size. */
  width?: number;
  height?: number;
  maxDimension?: number;
}

/** One page as it will be saved: cropped, rotated, resized and compressed. */
export async function processPage(file: Blob, options: ProcessOptions): Promise<Blob> {
  const { quad, rotation, enhance, maxDimension = PAGE_MAX_DIMENSION } = options;
  const crop = quad && !isFullQuad(quad) ? quad : null;

  // Work with only as many pixels as the output needs: for a crop, enough
  // that the flattened page comes out at maxDimension; otherwise maxDimension itself.
  let resize: { width: number; height: number } | undefined;
  if (options.width && options.height) {
    const { width: W, height: H } = options;
    const needed = crop ? outputSize(crop, W, H, Infinity) : { width: W, height: H };
    // Only for photos too big to decode whole (48 MP iPhone shots): decoding
    // to a smaller size is slower than a full decode plus a GPU downscale,
    // but it keeps memory in check.
    if (W * H > SOURCE_MAX_PIXELS) {
      const scale = Math.min(1, maxDimension / Math.max(needed.width, needed.height), Math.sqrt(SOURCE_MAX_PIXELS / (W * H)));
      resize = { width: Math.round(W * scale), height: Math.round(H * scale) };
    }
  }

  const decoded = await decode(file, resize);
  let source: AnyCanvas;
  try {
    const { width: W, height: H } = decoded;
    if (!W || !H) throw new Error("This image is empty.");
    const needed = crop ? outputSize(crop, W, H, Infinity) : { width: W, height: H };
    const scale = Math.min(1, maxDimension / Math.max(needed.width, needed.height), Math.sqrt(SOURCE_MAX_PIXELS / (W * H)));
    source = drawScaled(decoded.image, W * scale, H * scale);
  } finally {
    decoded.close();
  }

  let out: AnyCanvas;
  try {
    out = renderFrom(source, crop, rotation, maxDimension, enhance);
  } finally {
    releaseCanvas(source);
  }
  try {
    const blob = await encodeJpeg(out, PAGE_JPEG_QUALITY);
    if (blob.size <= PAGE_TARGET_BYTES) return blob;
    const smaller = await encodeJpeg(out, PAGE_JPEG_MIN_QUALITY);
    return smaller.size < blob.size ? smaller : blob;
  } finally {
    releaseCanvas(out);
  }
}

/** Small JPEG of a page from its preview copy, for the review screen. */
export async function renderThumbnail(
  preview: Blob,
  quad: Quad | null,
  rotation: Rotation,
  enhance: boolean,
  maxDimension: number
): Promise<Blob> {
  const decoded = await decode(preview);
  let source: AnyCanvas;
  try {
    source = drawScaled(decoded.image, decoded.width, decoded.height);
  } finally {
    decoded.close();
  }
  try {
    const out = renderFrom(source, quad, rotation, maxDimension, enhance);
    try {
      return await encodeJpeg(out, 0.8);
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(source);
  }
}
