/**
 * App-wide cache of live Firestore documents.
 *
 * - One `onSnapshot` listener per document path, however many components
 *   read it (reference-counted).
 * - Snapshots are structurally shared with the previous value, and a state
 *   that didn't change is not published, so subscribers only re-render when
 *   the data they select actually changed.
 * - A listener is kept for a short grace period after its last reader goes
 *   away, so navigating back and forth doesn't re-subscribe.
 *
 * React reads it through hooks/useFirestoreDoc.ts (useSyncExternalStore).
 */
import { doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { replaceEqualDeep } from "@/lib/structuralSharing";

export type DocStatus = "loading" | "ready" | "error";

export interface DocState<T> {
  status: DocStatus;
  /** null while loading, on error, or when the document doesn't exist. */
  data: T | null;
  exists: boolean;
  error: Error | null;
}

const LOADING: DocState<never> = Object.freeze({ status: "loading", data: null, exists: false, error: null });
/** State for "no document requested" (e.g. no signed-in user yet). */
export const IDLE: DocState<never> = Object.freeze({ status: "ready", data: null, exists: false, error: null });

/** How long an unused listener stays attached. */
export const RELEASE_DELAY_MS = 5_000;

interface Entry {
  state: DocState<unknown>;
  readers: Set<() => void>;
  unsubscribe: Unsubscribe | null;
  releaseTimer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();

const publish = (entry: Entry, next: DocState<unknown>) => {
  const prev = entry.state;
  if (prev.status === next.status && prev.data === next.data && prev.exists === next.exists && prev.error === next.error) return;
  entry.state = next;
  entry.readers.forEach((notify) => notify());
};

const attach = (path: string, entry: Entry) => {
  const [collection, id] = path.split("/");
  entry.unsubscribe = onSnapshot(
    doc(db, collection, id),
    (snap) => {
      const exists = snap.exists();
      const data = exists ? replaceEqualDeep(entry.state.data, snap.data()) : null;
      publish(entry, { status: "ready", data, exists, error: null });
    },
    (error) => {
      console.error(`Error listening to ${path}:`, error);
      publish(entry, { status: "error", data: null, exists: false, error });
    }
  );
};

const release = (path: string) => {
  const entry = entries.get(path);
  if (!entry || entry.readers.size > 0) return;
  entry.unsubscribe?.();
  entries.delete(path);
};

/** Start (or join) the live listener for `path` ("collection/id"). */
export const subscribeDoc = (path: string, onChange: () => void): (() => void) => {
  let entry = entries.get(path);
  if (!entry) {
    entry = { state: LOADING, readers: new Set(), unsubscribe: null, releaseTimer: null };
    entries.set(path, entry);
  }
  if (entry.releaseTimer) {
    clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
  }
  entry.readers.add(onChange);
  if (!entry.unsubscribe) attach(path, entry);

  const current = entry;
  return () => {
    current.readers.delete(onChange);
    if (current.readers.size === 0 && !current.releaseTimer) {
      current.releaseTimer = setTimeout(() => {
        current.releaseTimer = null;
        release(path);
      }, RELEASE_DELAY_MS);
    }
  };
};

export const getDocState = <T>(path: string): DocState<T> => (entries.get(path)?.state ?? LOADING) as DocState<T>;

/**
 * Drops every cached document and listener: called when the signed-in
 * account changes, so one account never sees another's cached data.
 * Documents still being read restart from "loading".
 */
export const resetDocStore = () => {
  for (const [path, entry] of entries) {
    entry.unsubscribe?.();
    entry.unsubscribe = null;
    if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
    if (entry.readers.size === 0) {
      entries.delete(path);
      continue;
    }
    publish(entry, LOADING);
    attach(path, entry);
  }
};

/** Test hook: number of attached Firestore listeners. */
export const attachedListenerCount = () => [...entries.values()].filter((e) => e.unsubscribe).length;
