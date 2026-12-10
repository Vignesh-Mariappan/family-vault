import { useCallback, useRef, useSyncExternalStore } from "react";
import { getDocState, IDLE, subscribeDoc, type DocState } from "@/stores/docStore";

const noopUnsubscribe = () => () => {};

/**
 * Reads a slice of a live Firestore document. The component re-renders only
 * when `selector`'s result changes (by `isEqual`, Object.is by default).
 * Thanks to structural sharing, selecting a nested object or array returns
 * the same reference while it is unchanged, so Object.is is usually enough;
 * pass `shallowEqual` for selectors that build a new object.
 *
 * @param path "collection/id", or null to read nothing (returns IDLE state).
 */
export function useDocSelector<T, S>(
  path: string | null,
  selector: (state: DocState<T>) => S,
  isEqual: (a: S, b: S) => boolean = Object.is
): S {
  const subscribe = useCallback((onChange: () => void) => (path ? subscribeDoc(path, onChange) : noopUnsubscribe()), [path]);
  const cache = useRef<{ state: DocState<T>; selector: typeof selector; selected: S } | null>(null);

  const getSelection = () => {
    const state = path ? getDocState<T>(path) : (IDLE as DocState<T>);
    const cached = cache.current;
    if (cached && cached.state === state && cached.selector === selector) return cached.selected;
    const selected = selector(state);
    const result = cached && isEqual(cached.selected, selected) ? cached.selected : selected;
    cache.current = { state, selector, selected: result };
    return result;
  };

  return useSyncExternalStore(subscribe, getSelection, getSelection);
}

const identity = <T,>(state: T) => state;

/** The whole state of a live document. Prefer useDocSelector for a slice. */
export const useDocState = <T,>(path: string | null): DocState<T> => useDocSelector<T, DocState<T>>(path, identity);

export const userPath = (uid: string | null | undefined) => (uid ? `users/${uid}` : null);
export const familyPath = (familyId: string | null | undefined) => (familyId ? `families/${familyId}` : null);
