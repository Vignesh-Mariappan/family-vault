/**
 * Finds a document's four corners in a photo. Pure (no browser APIs).
 *
 * Deliberately small instead of shipping OpenCV (~8 MB): documents are
 * almost always a paper-coloured region that contrasts with what is behind
 * it. The image is thresholded (Otsu), the largest region is taken, its holes
 * (text, photos on the page) are filled, and its outline is reduced to the
 * best-fitting quadrilateral. The result is only accepted when that region
 * really is quad-shaped; otherwise null is returned and the user crops by
 * hand from the full image. The crop editor always lets the user correct it.
 */
import { convexHull, isConvexQuad, orderCorners, polygonArea, reduceToQuad, type Point, type Quad } from "./geometry";

/** Size the photo is shrunk to before detection: fast, and enough for corners. */
export const DETECT_MAX_DIMENSION = 320;

const MIN_AREA = 0.08; // smaller is probably not what was meant (an ID card held at arm's length is ~10%)
const MAX_AREA = 0.985; // larger: the photo is already just the document
const MIN_FILL = 0.88; // region must fill its quad: it is quad-shaped, not a blob
const MAX_FILL = 1.06;
const MIN_SEPARATION = 0.5; // Otsu between-class / total variance: below, no clear document

/** 3×3 box blur, applied twice: removes noise and thin text strokes. */
const blur = (src: Uint8Array, w: number, h: number) => {
  let a = src;
  for (let pass = 0; pass < 2; pass++) {
    const b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += a[yy * w + xx];
            n++;
          }
        }
        b[y * w + x] = sum / n;
      }
    }
    a = b;
  }
  return a;
};

/** Otsu's threshold, plus how cleanly it splits the image into two groups (0..1). */
export const otsu = (gray: Uint8Array) => {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  const mean = sumAll / total;
  let totalVar = 0;
  for (let i = 0; i < 256; i++) totalVar += hist[i] * (i - mean) ** 2;
  totalVar /= total;

  let wB = 0;
  let sumB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = (wB / total) * (wF / total) * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return { threshold, separation: totalVar > 0 ? best / totalVar : 0 };
};

/** Labels of the largest 4-connected region of `mask`, with how many image edges it touches. */
const largestRegion = (mask: Uint8Array, w: number, h: number) => {
  const labels = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  let bestLabel = -1;
  let bestSize = 0;
  let bestEdges = 0;
  let label = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = label;
    let top = false, bottom = false, left = false, right = false;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      const y = (i - x) / w;
      if (y === 0) top = true;
      if (y === h - 1) bottom = true;
      if (x === 0) left = true;
      if (x === w - 1) right = true;
      const neighbours = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const n of neighbours) {
        if (n >= 0 && mask[n] && labels[n] === -1) {
          labels[n] = label;
          queue[tail++] = n;
        }
      }
    }
    if (tail > bestSize) {
      bestSize = tail;
      bestLabel = label;
      bestEdges = +top + +bottom + +left + +right;
    }
    label++;
  }
  return { labels, label: bestLabel, size: bestSize, edgesTouched: bestEdges };
};

/** The region plus everything it encloses (text, photos, stamps on the page). */
const fillHoles = (region: Uint8Array, w: number, h: number) => {
  // Flood the outside from the border through non-region pixels; whatever
  // isn't reached is inside the region.
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let tail = 0;
  const push = (i: number) => {
    if (!region[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  let head = 0;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  const solid = new Uint8Array(w * h);
  let count = 0;
  for (let i = 0; i < solid.length; i++) {
    if (!outside[i]) {
      solid[i] = 1;
      count++;
    }
  }
  return { solid, count };
};

type Line = { px: number; py: number; dx: number; dy: number };

/** Total-least-squares line through points (robust to the edge's angle). */
const fitLine = (pts: Point[]): Line | null => {
  if (pts.length < 5) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx, dy = p.y - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { px: mx, py: my, dx: Math.cos(angle), dy: Math.sin(angle) };
};

const intersect = (a: Line, b: Line): Point | null => {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-6) return null; // parallel
  const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / den;
  return { x: a.px + t * a.dx, y: a.py + t * a.dy };
};

const distToSegment = (p: Point, a: Point, b: Point) => {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
};

/**
 * Cutting the hull down to 4 of its vertices clips rounded or blurred
 * corners. Fit a straight line to the boundary pixels along each edge
 * instead (ignoring the 15% nearest each corner) and intersect neighbouring
 * lines: corners land where the edges actually meet.
 */
const refineCorners = (rough: Quad, solid: Uint8Array, w: number, h: number): Quad | null => {
  const tolerance = Math.max(2, 0.03 * Math.hypot(w, h));
  const edgePoints: Point[][] = [[], [], [], []];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!solid[i]) continue;
      const boundary =
        x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
        !solid[i - 1] || !solid[i + 1] || !solid[i - w] || !solid[i + w];
      if (!boundary) continue;
      // Outer side of the boundary pixel, so a full-frame page spans 0..w.
      const p = {
        x: x + 0.5 + (x === 0 || !solid[i - 1] ? -0.5 : x === w - 1 || !solid[i + 1] ? 0.5 : 0),
        y: y + 0.5 + (y === 0 || !solid[i - w] ? -0.5 : y === h - 1 || !solid[i + w] ? 0.5 : 0),
      };
      let best = -1;
      let bestDist = tolerance;
      for (let e = 0; e < 4; e++) {
        const a = rough[e], b = rough[(e + 1) % 4];
        const d = distToSegment(p, a, b);
        if (d < bestDist) {
          // Skip the ends of each edge, where the corner's rounding lives.
          const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
          const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2;
          if (t < 0.15 || t > 0.85) continue;
          bestDist = d;
          best = e;
        }
      }
      if (best >= 0) edgePoints[best].push(p);
    }
  }
  const lines = edgePoints.map(fitLine);
  if (lines.some((l) => !l)) return null;
  const refined: Point[] = [];
  for (let e = 0; e < 4; e++) {
    // Corner e is where edge e-1 (ending at it) meets edge e (starting at it).
    const p = intersect(lines[(e + 3) % 4]!, lines[e]!);
    if (!p) return null;
    // A refined corner far from the rough one means a bad fit: keep the rough quad.
    if (Math.hypot(p.x - rough[e].x, p.y - rough[e].y) > 2 * tolerance) return null;
    refined.push({ x: Math.max(0, Math.min(w, p.x)), y: Math.max(0, Math.min(h, p.y)) });
  }
  return refined as Quad;
};

/** Fits a quad to a region; null if the region isn't document-shaped. */
const quadFromMask = (mask: Uint8Array, w: number, h: number, allowEdgeHugging: boolean): Quad | null => {
  const { labels, label, size, edgesTouched } = largestRegion(mask, w, h);
  if (label < 0 || size < w * h * MIN_AREA) return null;
  // A region touching 3+ edges is usually the background (table, wall), not the document.
  if (!allowEdgeHugging && edgesTouched >= 3) return null;

  const region = new Uint8Array(w * h);
  for (let i = 0; i < region.length; i++) if (labels[i] === label) region[i] = 1;
  const { solid, count } = fillHoles(region, w, h);

  // The leftmost and rightmost pixel of each row are enough for the convex hull.
  // Pixel edges (not centres) so a full-frame region spans exactly 0..1.
  const outline: Point[] = [];
  for (let y = 0; y < h; y++) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < w; x++) {
      if (solid[y * w + x]) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first >= 0) {
      outline.push({ x: first, y }, { x: first, y: y + 1 }, { x: last + 1, y }, { x: last + 1, y: y + 1 });
    }
  }
  const corners = reduceToQuad(convexHull(outline));
  if (!corners) return null;
  const quadArea = polygonArea(corners);
  const fill = count / quadArea;
  if (fill < MIN_FILL || fill > MAX_FILL) return null;

  const rough = orderCorners(corners);
  const quad = (refineCorners(rough, solid, w, h) ?? rough).map((p) => ({ x: p.x / w, y: p.y / h })) as Quad;
  const area = polygonArea(quad);
  if (area < MIN_AREA || area > MAX_AREA || !isConvexQuad(quad)) return null;
  return quad;
};

/**
 * @param rgba  pixels of the (already downscaled) photo
 * @returns the document's corners, or null when no document stands out clearly
 */
export const detectDocumentQuad = (rgba: Uint8ClampedArray, w: number, h: number): Quad | null => {
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
  }
  const smooth = blur(gray, w, h);
  const { threshold, separation } = otsu(smooth);
  if (separation < MIN_SEPARATION) return null;

  const bright = new Uint8Array(w * h);
  const dark = new Uint8Array(w * h);
  for (let i = 0; i < smooth.length; i++) {
    if (smooth[i] > threshold) bright[i] = 1;
    else dark[i] = 1;
  }
  // Paper is usually lighter than what it lies on. A bright region may hug
  // the edges when the page fills most of the frame, as long as it's still
  // quad-shaped. Failing that, try a darker document on a light surface.
  return quadFromMask(bright, w, h, true) ?? quadFromMask(dark, w, h, false);
};
