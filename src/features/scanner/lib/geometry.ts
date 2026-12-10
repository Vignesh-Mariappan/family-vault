/**
 * Geometry for the document scanner. Pure functions, no browser APIs, so
 * they can be tested in Node.
 *
 * A Quad is the four corners of a document in normalized coordinates
 * (0..1 of the image's width/height), always in the order
 * top-left, top-right, bottom-right, bottom-left.
 */

export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];

export const FULL_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Shoelace area of a polygon (absolute value). */
export const polygonArea = (pts: Point[]) => {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
};

/** True when the corners form a convex shape with no edges crossing. */
export const isConvexQuad = (q: Quad) => {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (Math.abs(c) < 1e-9) return false; // three corners on one line
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
};

export const isFullQuad = (q: Quad, tolerance = 0.005) =>
  q.every((p, i) => Math.abs(p.x - FULL_QUAD[i].x) <= tolerance && Math.abs(p.y - FULL_QUAD[i].y) <= tolerance);

/** Smallest corner area (in normalized units) a crop may have. */
export const MIN_CROP_AREA = 0.02;

/** Why a quad can't be used as a crop, or null when it can. */
export const quadProblem = (q: Quad): string | null => {
  if (!isConvexQuad(q)) return "The corners cross over each other. Drag them back to the document's corners.";
  if (polygonArea(q) < MIN_CROP_AREA) return "The selected area is too small.";
  return null;
};

/** Andrew's monotone chain. Returns the hull counter-clockwise (in y-down coordinates: clockwise on screen). */
export const convexHull = (points: Point[]): Point[] => {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length <= 2) return pts;
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
};

/**
 * Reduces a convex polygon to 4 vertices by repeatedly dropping the vertex
 * whose removal loses the least area. Works for any rotation of the document.
 */
export const reduceToQuad = (hull: Point[]): Point[] | null => {
  if (hull.length < 4) return null;
  const pts = [...hull];
  while (pts.length > 4) {
    let minArea = Infinity;
    let minIndex = 0;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const next = pts[(i + 1) % pts.length];
      const area = Math.abs(cross(prev, pts[i], next)) / 2;
      if (area < minArea) {
        minArea = area;
        minIndex = i;
      }
    }
    pts.splice(minIndex, 1);
  }
  return pts;
};

/** Puts 4 corners in top-left, top-right, bottom-right, bottom-left order. */
export const orderCorners = (pts: Point[]): Quad => {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  // y grows downwards, so ascending angle goes clockwise on screen.
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) {
    if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i;
  }
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]) as Quad;
};

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pixel size of the flattened document: the longer of each pair of opposite
 * edges (so nothing is squashed), scaled down to fit maxDimension.
 */
export const outputSize = (q: Quad, imageWidth: number, imageHeight: number, maxDimension: number) => {
  const px = q.map((p) => ({ x: p.x * imageWidth, y: p.y * imageHeight }));
  const width = Math.max(dist(px[0], px[1]), dist(px[3], px[2]));
  const height = Math.max(dist(px[0], px[3]), dist(px[1], px[2]));
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

/**
 * Projective map from the unit square to the quad (Heckbert's closed form):
 * (u, v) = (0,0) → TL, (1,0) → TR, (1,1) → BR, (0,1) → BL.
 * Returns a function mapping (u, v) to a point in the quad's coordinates.
 */
export const squareToQuad = (q: Quad) => {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;

  let a: number, b: number, d: number, e: number, g: number, h: number;
  const c = p0.x;
  const f = p0.y;
  if (Math.abs(dx3) < 1e-12 && Math.abs(dy3) < 1e-12) {
    // Parallelogram: the map is affine.
    a = p1.x - p0.x;
    b = p3.x - p0.x;
    d = p1.y - p0.y;
    e = p3.y - p0.y;
    g = 0;
    h = 0;
  } else {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
    a = p1.x - p0.x + g * p1.x;
    b = p3.x - p0.x + h * p3.x;
    d = p1.y - p0.y + g * p1.y;
    e = p3.y - p0.y + h * p3.y;
  }
  return { a, b, c, d, e, f, g, h };
};

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Flattens the quad of `src` (RGBA) into a width × height rectangle with
 * bilinear sampling. When the output is much smaller than the source, the
 * source should be pre-scaled first to avoid aliasing (callers do).
 */
export const warpPerspective = (src: PixelBuffer, q: Quad, width: number, height: number): PixelBuffer => {
  const quadPx = q.map((p) => ({ x: p.x * src.width - 0.5, y: p.y * src.height - 0.5 })) as Quad;
  const { a, b, c, d, e, f, g, h } = squareToQuad(quadPx);
  const out = new Uint8ClampedArray(width * height * 4);
  const s = src.data;
  const sw = src.width;
  const maxX = src.width - 1;
  const maxY = src.height - 1;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const w = g * u + h * v + 1;
      let sx = (a * u + b * v + c) / w;
      let sy = (d * u + e * v + f) / w;
      sx = sx < 0 ? 0 : sx > maxX ? maxX : sx;
      sy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 < maxX ? x0 + 1 : x0;
      const y1 = y0 < maxY ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const o = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) {
        const top = s[i00 + k] + (s[i10 + k] - s[i00 + k]) * fx;
        const bottom = s[i01 + k] + (s[i11 + k] - s[i01 + k]) * fx;
        out[o + k] = top + (bottom - top) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width, height };
};
