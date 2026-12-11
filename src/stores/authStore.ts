/**
 * The signed-in Firebase user, shared by the whole app through one
 * onAuthStateChanged listener (read with hooks/useAuth.ts).
 *
 * When the account changes (sign-out included), the document cache is
 * cleared and the password vault locked, so nothing from the previous
 * account is shown or usable.
 */
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { resetDocStore } from "./docStore";
import { lockVault } from "./vaultKeyStore";

export interface AuthState {
  user: User | null;
  /** True until Firebase has restored (or ruled out) a session on page load. */
  loading: boolean;
}

const INITIAL: AuthState = Object.freeze({ user: null, loading: true });
/** Keeps the listener through brief gaps (e.g. Login unmounting as Home mounts). */
const RELEASE_DELAY_MS = 1_000;

let state: AuthState = INITIAL;
const readers = new Set<() => void>();
let unsubscribe: (() => void) | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

const setState = (next: AuthState) => {
  if (next.user === state.user && next.loading === state.loading) return;
  const accountChanged = next.user?.uid !== state.user?.uid;
  state = next;
  if (accountChanged) {
    lockVault("account");
    resetDocStore();
  }
  readers.forEach((notify) => notify());
};

export const subscribeAuth = (onChange: () => void) => {
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  readers.add(onChange);
  unsubscribe ??= onAuthStateChanged(auth, (user) => setState({ user, loading: false }));
  return () => {
    readers.delete(onChange);
    if (readers.size === 0 && !releaseTimer) {
      releaseTimer = setTimeout(() => {
        releaseTimer = null;
        if (readers.size > 0) return;
        unsubscribe?.();
        unsubscribe = null;
        state = INITIAL;
      }, RELEASE_DELAY_MS);
    }
  };
};

export const getAuthState = () => state;

/** Test hook: forget everything, as on a fresh page load. */
export const resetAuthStore = () => {
  unsubscribe?.();
  unsubscribe = null;
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = null;
  readers.clear();
  state = INITIAL;
};
