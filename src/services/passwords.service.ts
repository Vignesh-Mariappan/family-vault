/**
 * Password writes.
 *
 * A member's passwords live in their own vault, vaults/{uid} (only they can
 * read or write it), encrypted client-side with a data key that never leaves
 * memory (lib/vaultCrypto.ts, stores/vaultKeyStore.ts). Every write here is a
 * transaction on that one document.
 *
 * The Household's shared passwords are still on households/{id}.passwords,
 * under the legacy public key (bottom of this file).
 */
import { deleteDoc, deleteField, doc, runTransaction, updateDoc, type Transaction } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { db } from "@/lib/firebase";
import { householdFamilyId, type VaultOwner } from "@/lib/vault";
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
import { ensureVault, vaultRef } from "./vault";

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
    const inVault = new Set(entries.map((e) => e.id));
    const used = new Set(inVault);
    // Only loaded when there is something to decrypt.
    const { decryptPassword } = legacy.length ? await import("@/lib/legacyCrypto") : { decryptPassword: () => "" };
    const now = new Date().toISOString();
    const moved: VaultEntry[] = [];
    for (const old of legacy) {
      if (old.id && inVault.has(old.id)) continue; // already moved
      // A missing or repeated id gets a new one: the id is part of the entry's AAD.
      const id = old.id && !used.has(old.id) ? old.id : uuidv4();
      used.add(id);
      const password = old.password ? decryptPassword(old.password) : "";
      if (old.password && !password) throw new LegacyMigrationError(id);
      const fields = { website: old.website ?? "", username: old.username ?? "", password, notes: old.notes ?? "" };
      const createdAt = toIso(old.createdAt, now);
      moved.push({ id, ...(await encryptEntry(key, uid, id, fields)), createdAt, updatedAt: toIso(old.updatedAt, createdAt) });
    }
    tx.update(passwordVaultRef(uid), { entries: [...entries, ...moved], ...(moved.length ? { legacyNotice: true } : {}) });
    tx.update(userRef(uid), { passwords: deleteField() });
    return moved.length;
  });
}

// ---------------------------------------------------- Household (legacy) ---

const assertHousehold = (owner: VaultOwner) => {
  if (!householdFamilyId(owner)) throw new Error("Only the Household keeps shared passwords; a member's go in their vault.");
};

/**
 * Adds a login to the Household's shared list. Still encrypted with the
 * legacy public key: the Household has no shared key yet (PLAN.md, section 2).
 */
export const addHouseholdPassword = async (owner: VaultOwner, input: PasswordInput): Promise<void> => {
  assertHousehold(owner);
  const { encryptPassword } = await import("@/lib/legacyCrypto");
  const now = new Date();
  const entry: PasswordType = {
    id: uuidv4(),
    website: input.website,
    username: input.username,
    password: encryptPassword(input.password),
    notes: input.notes,
    createdAt: now,
    updatedAt: now,
  };
  await ensureVault(owner);
  await runTransaction(db, async (tx) => {
    const ref = vaultRef(owner);
    const passwords: PasswordType[] = (await tx.get(ref)).data()?.passwords ?? [];
    tx.update(ref, { passwords: [...passwords, entry] });
  });
};

/** Removes one Household entry; a transaction so a concurrent add isn't lost. */
export const deleteHouseholdPassword = (owner: VaultOwner, passwordId: string) => {
  assertHousehold(owner);
  return runTransaction(db, async (tx) => {
    const ref = vaultRef(owner);
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const passwords: PasswordType[] = snap.data().passwords ?? [];
    tx.update(ref, { passwords: passwords.filter((p) => p.id !== passwordId) });
  });
};
