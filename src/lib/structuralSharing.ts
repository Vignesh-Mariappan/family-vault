/**
 * Structural sharing (the technique TanStack Query uses): returns `next`, but
 * reuses every part of `prev` that is deeply equal to it. Unchanged subtrees
 * keep their identity across Firestore snapshots, so selectors like
 * `doc.documents.PERSONAL` return the same reference when only an unrelated
 * field changed, and React can skip the re-render.
 */

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Firestore Timestamps are class instances; compare them by value. */
const isTimestamp = (value: unknown): value is { seconds: number; nanoseconds: number } =>
  !!value &&
  typeof value === "object" &&
  typeof (value as { seconds?: unknown }).seconds === "number" &&
  typeof (value as { nanoseconds?: unknown }).nanoseconds === "number";

export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return prev as T;

  const bothArrays = Array.isArray(prev) && Array.isArray(next);
  if (bothArrays || (isPlainObject(prev) && isPlainObject(next))) {
    const p = prev as Record<string | number, unknown>;
    const n = next as Record<string | number, unknown>;
    const prevKeys = bothArrays ? null : Object.keys(p);
    const nextKeys: (string | number)[] = bothArrays ? Array.from({ length: (next as unknown[]).length }, (_, i) => i) : Object.keys(n);
    const prevSize = bothArrays ? (prev as unknown[]).length : prevKeys!.length;
    const copy = (bothArrays ? [] : {}) as Record<string | number, unknown>;
    let equalItems = 0;

    for (const key of nextKeys) {
      const value = replaceEqualDeep(p[key], n[key]);
      copy[key] = value;
      const existedBefore = bothArrays ? (key as number) < prevSize : Object.prototype.hasOwnProperty.call(p, key);
      if (existedBefore && value === p[key]) equalItems++;
    }
    return (prevSize === nextKeys.length && equalItems === prevSize ? prev : copy) as T;
  }

  if (isTimestamp(prev) && isTimestamp(next) && prev.seconds === next.seconds && prev.nanoseconds === next.nanoseconds) {
    return prev as T;
  }
  return next;
}

/** One level of `Object.is` comparison, for selectors that build small objects or arrays. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && Object.is((a as never)[k], (b as never)[k]));
}
