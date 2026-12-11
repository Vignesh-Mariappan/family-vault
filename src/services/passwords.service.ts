/**
 * Password writes.
 *
 * A member's passwords live in their own vault, vaults/{uid} (only they can
 * read or write it), encrypted client-side with a data key that never leaves
 * memory (lib/vaultCrypto.ts, stores/vaultKeyStore.ts). Every write here is a
 * transaction on that one document.
 *
 * The Household's old shared list is being retired (bottom of this file).
 */
import { deleteDoc, deleteField, doc, runTransaction, updateDoc, type Transaction } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { db } from "@/lib/firebase";
import { toDate } from "@/lib/format";
import {
  VAULT_VERSION,
  createVaultKeys,
  encryptEntry,
  needsKdfUpgrade,
  nonExtractable,
  openWithPassphrase,
  openWithRecoveryKey,
  wrapForPassphrase,
  type EntryFields,
} from "@/lib/vaultCrypto";
import type { PasswordType, TimestampLike, UserDoc, VaultDoc, VaultEntry, VaultKeys } from "@/types";

export type PasswordInput = EntryFields;

const passwordVaultRef = (uid: string) => doc(db, "vaults", uid);
const userRef = (uid: string) => doc(db, "users", uid);

/** Someone (another device, another tab) set this vault up first. */
export class VaultExistsError extends Error {
  constructor() {
    super("A password vault was already set up for this account, maybe on another device. Unlock it with its passphrase.");
    this.name = "VaultExistsError";
  }
}

export class VaultMissingError extends Error {
  constructor() {
    super("This password vault no longer exists.");
    this.name = "VaultMissingError";
  }
}

/** A legacy entry that didn't decrypt: nothing is moved or deleted. */
export class LegacyMigrationError extends Error {
  constructor(id: string) {
    super(`An old saved password (${id}) couldn't be read, so nothing was moved. Your old passwords are untouched.`);
    this.name = "LegacyMigrationError";
  }
}

const readVault = async (tx: Transaction, uid: string): Promise<VaultDoc> => {
  const snap = await tx.get(passwordVaultRef(uid));
  if (!snap.exists()) throw new VaultMissingError();
  return snap.data() as VaultDoc;
};

const keysOf = (vault: VaultDoc): VaultKeys => ({
  kdf: vault.kdf,
  salt: vault.salt,
  wrappedDekByPassphrase: vault.wrappedDekByPassphrase,
  wrappedDekByRecovery: vault.wrappedDekByRecovery,
});

// --------------------------------------------------------------- setup ---

/**
 * Step 1 of setup, nothing saved yet: a new data key wrapped by the
 * passphrase and by a new recovery key. Show `recoveryKey`, then call
 * saveNewVault once the user confirms they saved it.
 */
export const prepareVault = (uid: string, passphrase: string) => createVaultKeys(uid, passphrase);

/** Step 2: writes vaults/{uid}, unless one already exists (VaultExistsError). */
export const saveNewVault = (uid: string, keys: VaultKeys) =>
  runTransaction(db, async (tx) => {
    const ref = passwordVaultRef(uid);
    if ((await tx.get(ref)).exists()) throw new VaultExistsError();
    const vault: VaultDoc = { version: VAULT_VERSION, ...keys, entries: [] };
    tx.set(ref, vault);
  });

// -------------------------------------------------------------- unlock ---

/**
 * The vault's data key (non-extractable), or WrongSecretError. If the vault
 * was wrapped with fewer PBKDF2 rounds than the app now uses, it is re-wrapped
 * on the way (best effort: unlocking doesn't depend on it).
 */
export async function unlockWithPassphrase(uid: string, vault: VaultDoc, passphrase: string): Promise<CryptoKey> {
  if (!needsKdfUpgrade(vault)) return openWithPassphrase(uid, keysOf(vault), passphrase);
  const dek = await openWithPassphrase(uid, keysOf(vault), passphrase, { extractable: true });
  try {
    const rewrapped = await wrapForPassphrase(uid, dek, passphrase);
    await runTransaction(db, async (tx) => {
      const current = await readVault(tx, uid);
      // Changed meanwhile (another device): leave it alone.
      if (current.salt === vault.salt) tx.update(passwordVaultRef(uid), rewrapped);
    });
  } catch (error) {
    console.error("Couldn't upgrade the vault's key derivation:", error);
  }
  return nonExtractable(dek);
}

/**
 * Forgot the passphrase: the recovery key opens the data key, which is
 * re-wrapped with `newPassphrase`. Returns the data key (non-extractable).
 * Throws InvalidRecoveryKeyError / WrongSecretError, and writes nothing then.
 */
export async function recoverVault(uid: string, recoveryKey: string, newPassphrase: string): Promise<CryptoKey> {
  let key: CryptoKey | null = null;
  await runTransaction(db, async (tx) => {
    const vault = await readVault(tx, uid);
    const dek = await openWithRecoveryKey(uid, keysOf(vault), recoveryKey, { extractable: true });
    tx.update(passwordVaultRef(uid), await wrapForPassphrase(uid, dek, newPassphrase));
    key = await nonExtractable(dek);
  });
  return key!;
}

/** Re-wraps the data key with `next`. The entries are untouched. WrongSecretError for a wrong `current`. */
export const changePassphrase = (uid: string, current: string, next: string) =>
  runTransaction(db, async (tx) => {
    const vault = await readVault(tx, uid);
    const dek = await openWithPassphrase(uid, keysOf(vault), current, { extractable: true });
    tx.update(passwordVaultRef(uid), await wrapForPassphrase(uid, dek, next));
  });

/** Forgot the passphrase and lost the recovery key: delete the vault for good, to start a new one. */
export const eraseVault = (uid: string) => deleteDoc(passwordVaultRef(uid));

// ------------------------------------------------------------- entries ---

/** Encrypts `input` (all of it) and appends it to the vault. */
export async function addVaultEntry(uid: string, key: CryptoKey, input: PasswordInput): Promise<void> {
  const id = uuidv4();
  const now = new Date().toISOString();
  const entry: VaultEntry = { id, ...(await encryptEntry(key, uid, id, input)), createdAt: now, updatedAt: now };
  await runTransaction(db, async (tx) => {
    const vault = await readVault(tx, uid);
    tx.update(passwordVaultRef(uid), { entries: [...(vault.entries ?? []), entry] });
  });
}

export const deleteVaultEntry = (uid: string, entryId: string) =>
  runTransaction(db, async (tx) => {
    const vault = await readVault(tx, uid);
    tx.update(passwordVaultRef(uid), { entries: (vault.entries ?? []).filter((e) => e.id !== entryId) });
  });

export const dismissLegacyNotice = (uid: string) => updateDoc(passwordVaultRef(uid), { legacyNotice: deleteField() });

// ----------------------------------------------------------- migration ---

const toIso = (value: TimestampLike | string | undefined, fallback: string) => {
  if (!value) return fallback;
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
};

/**
 * Encrypts legacy (public-key) entries for `uid`'s vault, skipping ids it
 * already has. A missing or repeated id gets a new one (the id is part of the
 * entry's AAD). Throws LegacyMigrationError, before anything is written, if
 * one doesn't decrypt.
 */
async function sealLegacy(legacy: PasswordType[], entries: VaultEntry[], uid: string, key: CryptoKey): Promise<VaultEntry[]> {
  if (!legacy.length) return [];
  const inVault = new Set(entries.map((e) => e.id));
  const used = new Set(inVault);
  // Only loaded when there is something to decrypt.
  const { decryptPassword } = await import("@/lib/legacyCrypto");
  const now = new Date().toISOString();
  const sealed: VaultEntry[] = [];
  for (const old of legacy) {
    if (old.id && inVault.has(old.id)) continue; // already there
    const id = old.id && !used.has(old.id) ? old.id : uuidv4();
    used.add(id);
    const password = old.password ? decryptPassword(old.password) : "";
    if (old.password && !password) throw new LegacyMigrationError(id);
    const fields = { website: old.website ?? "", username: old.username ?? "", password, notes: old.notes ?? "" };
    const createdAt = toIso(old.createdAt, now);
    sealed.push({ id, ...(await encryptEntry(key, uid, id, fields)), createdAt, updatedAt: toIso(old.updatedAt, createdAt) });
  }
  return sealed;
}

/** Appends `sealed` to the vault; they came from the public key, so the vault shows the one-time notice. */
const appendSealed = (tx: Transaction, uid: string, entries: VaultEntry[], sealed: VaultEntry[]) =>
  tx.update(passwordVaultRef(uid), { entries: [...entries, ...sealed], ...(sealed.length ? { legacyNotice: true } : {}) });

/**
 * Moves users/{uid}.passwords (legacy, public key) into the unlocked vault.
 * One transaction writes the encrypted entries and deletes the old field, so
 * an interruption leaves either both or neither; running it again is a no-op
 * once the field is gone, and never duplicates an entry already in the vault.
 * If any old entry fails to decrypt, nothing changes (LegacyMigrationError).
 * Returns how many entries were moved.
 */
export async function migrateLegacyPasswords(uid: string, key: CryptoKey): Promise<number> {
  return runTransaction(db, async (tx) => {
    const user = await tx.get(userRef(uid));
    const legacy = (user.data() as UserDoc | undefined)?.passwords;
    if (!Array.isArray(legacy)) return 0;
    const vault = await readVault(tx, uid);
    const entries = vault.entries ?? [];
    const moved = await sealLegacy(legacy, entries, uid, key);
    appendSealed(tx, uid, entries, moved);
    tx.update(userRef(uid), { passwords: deleteField() });
    return moved.length;
  });
}

// ------------------------------------------ retiring Household passwords ---
//
// The Household's shared list (households/{id}.passwords) was on the public
// legacy key and has no private replacement: a per-person passphrase can't
// give the family a shared key. So it's retired. Nobody can add to it any
// more (firestore.rules); each member copies what they use into their own
// vault, then an Admin moves the rest into theirs and deletes the list.

const householdRef = (familyId: string) => doc(db, "households", familyId);

/**
 * Copies Household logins (all, or just `ids`) into `uid`'s unlocked vault,
 * keeping their ids, so copying twice does nothing. The Household is left as
 * it is. Returns how many were copied.
 */
export const copyHouseholdPasswords = (uid: string, key: CryptoKey, familyId: string, ids?: readonly string[]) =>
  runTransaction(db, async (tx) => {
    const household = (await tx.get(householdRef(familyId))).data() as UserDoc | undefined;
    const vault = await readVault(tx, uid);
    const wanted = (household?.passwords ?? []).filter((p) => !ids || ids.includes(p.id));
    const entries = vault.entries ?? [];
    const copied = await sealLegacy(wanted, entries, uid, key);
    if (copied.length) appendSealed(tx, uid, entries, copied);
    return copied.length;
  });

/**
 * Admin only (firestore.rules): moves every Household login not already in
 * the Admin's vault into it, and deletes the Household's list, in one
 * transaction. Returns how many were moved.
 */
export const retireHouseholdPasswords = (uid: string, key: CryptoKey, familyId: string) =>
  runTransaction(db, async (tx) => {
    const ref = householdRef(familyId);
    const household = (await tx.get(ref)).data() as UserDoc | undefined;
    const vault = await readVault(tx, uid);
    if (!Array.isArray(household?.passwords)) return 0;
    const entries = vault.entries ?? [];
    const moved = await sealLegacy(household.passwords, entries, uid, key);
    appendSealed(tx, uid, entries, moved);
    tx.update(ref, { passwords: deleteField() });
    return moved.length;
  });
