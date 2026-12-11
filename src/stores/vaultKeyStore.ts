/**
 * The unlocked password vault: its data key, in memory only.
 *
 * - Holds at most one non-extractable CryptoKey, for one uid. It is never
 *   written to localStorage, sessionStorage, IndexedDB or Firestore, so a
 *   reload locks the vault.
 * - Locks itself after IDLE_LOCK_MS without input, after the tab has been
 *   hidden for HIDDEN_LOCK_MS, and when authStore sees the account change
 *   (sign-out included). Times are measured with Date.now() and checked
 *   again whenever the page becomes visible, because phones suspend timers
 *   in the background.
 * - Decrypted entries are cached here too (decryptCached), and dropped on lock.
 *
 * Framework-free; React reads it through hooks/useVault.ts.
 */
import { decryptEntry, type EntryFields } from "@/lib/vaultCrypto";
import type { VaultEntry } from "@/types";

export const IDLE_LOCK_MS = 15 * 60_000;
export const HIDDEN_LOCK_MS = 5 * 60_000;
/** How often the timers are checked while unlocked. */
const CHECK_EVERY_MS = 15_000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

export type LockReason = "manual" | "idle" | "hidden" | "account";

export interface VaultKeyState {
  uid: string | null;
  key: CryptoKey | null;
  /** Why the vault last locked itself (null after an unlock, or before any). */
  lockedBy: LockReason | null;
}

const LOCKED: VaultKeyState = Object.freeze({ uid: null, key: null, lockedBy: null });

let state: VaultKeyState = LOCKED;
const readers = new Set<() => void>();
const decrypted = new Map<string, Promise<EntryFields>>();

let lastActivity = 0;
let hiddenSince: number | null = null;
let checkTimer: ReturnType<typeof setInterval> | null = null;

const setState = (next: VaultKeyState) => {
  state = next;
  readers.forEach((notify) => notify());
};

const onActivity = () => {
  lastActivity = Date.now();
};

const check = () => {
  if (!state.key) return;
  const now = Date.now();
  if (hiddenSince !== null && now - hiddenSince >= HIDDEN_LOCK_MS) lockVault("hidden");
  else if (now - lastActivity >= IDLE_LOCK_MS) lockVault("idle");
};

const onVisibility = () => {
  if (document.visibilityState === "hidden") {
    hiddenSince ??= Date.now();
  } else {
    check(); // timers may not have run while hidden
    hiddenSince = null;
    if (state.key) onActivity();
  }
};

const startWatching = () => {
  if (checkTimer) return;
  lastActivity = Date.now();
  hiddenSince = typeof document !== "undefined" && document.visibilityState === "hidden" ? Date.now() : null;
  if (typeof window !== "undefined") {
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, onActivity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisibility);
  }
  checkTimer = setInterval(check, CHECK_EVERY_MS);
};

const stopWatching = () => {
  if (checkTimer) clearInterval(checkTimer);
  checkTimer = null;
  hiddenSince = null;
  if (typeof window !== "undefined") {
    for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, onActivity, { capture: true });
    document.removeEventListener("visibilitychange", onVisibility);
  }
};

/** Keep `key` (non-extractable) as `uid`'s unlocked vault. */
export const unlockVault = (uid: string, key: CryptoKey) => {
  if (key.extractable) throw new Error("The vault key must be non-extractable.");
  decrypted.clear();
  setState({ uid, key, lockedBy: null });
  startWatching();
};

/** Forget the key and every decrypted entry. Safe to call when already locked. */
export const lockVault = (reason: LockReason = "manual") => {
  stopWatching();
  decrypted.clear();
  if (state.key) setState({ uid: null, key: null, lockedBy: reason });
};

export const getVaultKeyState = () => state;

/** The key if `uid`'s vault is unlocked, else null. */
export const getVaultKey = (uid: string | null | undefined): CryptoKey | null => (uid && state.uid === uid ? state.key : null);

export const subscribeVaultKey = (onChange: () => void) => {
  readers.add(onChange);
  return () => void readers.delete(onChange);
};

/**
 * One entry's plain fields, decrypted once per unlock and shared by every
 * reader. A new iv (the entry was re-encrypted) is a new cache entry.
 */
export const decryptCached = (key: CryptoKey, uid: string, entry: VaultEntry): Promise<EntryFields> => {
  const id = `${uid}/${entry.id}/${entry.iv}`;
  let pending = decrypted.get(id);
  if (!pending) {
    pending = decryptEntry(key, uid, entry);
    decrypted.set(id, pending);
  }
  return pending;
};

/** Test hook: locked, no reason, nothing cached, no listeners. */
export const resetVaultKeyStore = () => {
  stopWatching();
  decrypted.clear();
  readers.clear();
  state = LOCKED;
};
