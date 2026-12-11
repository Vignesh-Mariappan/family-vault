import { useEffect, useState, useSyncExternalStore } from "react";
import { passwordVaultPath } from "@/lib/vault";
import { shallowEqual } from "@/lib/structuralSharing";
import { DamagedEntryError } from "@/lib/vaultCrypto";
import { decryptCached, getVaultKey, getVaultKeyState, subscribeVaultKey } from "@/stores/vaultKeyStore";
import type { DocState } from "@/stores/docStore";
import type { PasswordType, UserDoc, VaultDoc, VaultEntry } from "@/types";
import { useDocSelector, userPath } from "./useFirestoreDoc";

export interface PasswordVaultState {
  loading: boolean;
  /** null while loading, on error, or before the vault is set up. */
  vault: VaultDoc | null;
  error: Error | null;
}

const selectVault = (s: DocState<VaultDoc>): PasswordVaultState => ({ loading: s.status === "loading", vault: s.data, error: s.error });

/**
 * The signed-in member's own vaults/{uid} (encrypted). Pass only your own uid:
 * the rules refuse anyone else's, and no screen should ask.
 */
export const usePasswordVault = (uid: string | null | undefined) => useDocSelector(passwordVaultPath(uid), selectVault, shallowEqual);

const selectLegacyCount = (s: DocState<UserDoc>) => (Array.isArray(s.data?.passwords) ? s.data.passwords.length : null);

/** How many passwords still sit in users/{uid}.passwords (legacy), or null when that field is gone. */
export const useLegacyPasswordCount = (uid: string | null | undefined) => useDocSelector(userPath(uid), selectLegacyCount);

/** The unlocked data key for `uid`'s vault, or null while locked. */
export const useVaultKey = (uid: string | null | undefined) => useSyncExternalStore(subscribeVaultKey, () => getVaultKey(uid));

/** Why the vault last locked itself ("idle", "hidden", ...), or null. */
export const useVaultLockReason = () => useSyncExternalStore(subscribeVaultKey, () => getVaultKeyState().lockedBy);

/** A login as the screen shows it, decrypted. `damaged`: it failed to authenticate. */
export interface LoginItem {
  id: string;
  website: string;
  username: string;
  password: string;
  notes: string;
  updatedAt: string;
  damaged?: boolean;
}

const damagedItem = (entry: VaultEntry): LoginItem => ({
  id: entry.id,
  website: "Unreadable entry",
  username: "It was changed outside the app, or is damaged",
  password: "",
  notes: "",
  updatedAt: entry.updatedAt,
  damaged: true,
});

/**
 * The vault's entries, decrypted for the screen that shows them (null until
 * the first batch is ready). Each entry is decrypted once per unlock
 * (vaultKeyStore caches it) and forgotten when the vault locks.
 */
export function useDecryptedEntries(uid: string, key: CryptoKey | null, entries: readonly VaultEntry[] | undefined): LoginItem[] | null {
  const [result, setResult] = useState<{ source: readonly VaultEntry[]; key: CryptoKey; items: LoginItem[] } | null>(null);

  useEffect(() => {
    if (!key || !entries) return;
    let cancelled = false;
    Promise.all(
      entries.map((entry) =>
        decryptCached(key, uid, entry).then(
          (fields): LoginItem => ({ id: entry.id, ...fields, updatedAt: entry.updatedAt }),
          (error: unknown) => {
            if (!(error instanceof DamagedEntryError)) console.error("Couldn't decrypt a vault entry:", error);
            return damagedItem(entry);
          }
        )
      )
    ).then((items) => {
      // Locked, or the list changed, meanwhile: drop it.
      if (!cancelled && getVaultKey(uid) === key) setResult({ source: entries, key, items });
    });
    return () => {
      cancelled = true;
    };
  }, [uid, key, entries]);

  // Never show items decrypted under a key that is gone.
  if (!key || !result || result.key !== key) return null;
  return result.items;
}

/** Store actions for the vault screens (features don't import stores directly). */
export { lockVault, unlockVault, IDLE_LOCK_MS, HIDDEN_LOCK_MS } from "@/stores/vaultKeyStore";

const NO_SHARED: readonly PasswordType[] = Object.freeze([]);
const selectShared = (s: DocState<UserDoc>) => s.data?.passwords ?? NO_SHARED;

/** The Household's retired shared logins (households/{id}.passwords), or [] once an Admin removed them. */
export const useHouseholdPasswords = (familyId: string | null | undefined) =>
  useDocSelector(familyId ? `households/${familyId}` : null, selectShared);
