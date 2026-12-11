/**
 * Password vault cryptography: envelope encryption with WebCrypto only.
 *
 * - The data key (DEK) is a random AES-GCM 256 key. Every entry is encrypted
 *   with it: a fresh 12-byte IV per encryption, and the owner's uid plus the
 *   entry id as additional data, so an entry can't be moved to another id or
 *   another person's vault without failing to decrypt.
 * - The DEK is stored twice, wrapped (AES-GCM) by:
 *   (a) a key derived from the vault passphrase: PBKDF2-SHA256, a random
 *       16-byte salt, the iteration count stored next to it so it can be raised;
 *   (b) a key derived (HKDF-SHA256) from a random 160-bit recovery key that is
 *       shown once, as a code to print or copy.
 * - Changing the passphrase re-wraps the DEK; entries are never re-encrypted.
 *
 * Nothing here persists anything. Keys handed to the rest of the app are
 * non-extractable; an extractable DEK only exists for the length of a
 * re-wrap (setup, passphrase change, recovery, iteration upgrade).
 */
import type { KdfParams, VaultEntry, VaultKeys, WrappedKey } from "@/types";

export const VAULT_VERSION = 1;
/** OWASP 2023 guidance for PBKDF2-HMAC-SHA256. firestore.rules refuses less. */
export const KDF_ITERATIONS = 600_000;
/**
 * The count new wraps use. Only the tests lower it (src/test/setup.ts):
 * 600,000 rounds cost ~150 ms per derivation. Unlocking always uses the
 * count stored with the vault.
 */
export const kdfSettings = { iterations: KDF_ITERATIONS };

const SALT_BYTES = 16;
const IV_BYTES = 12;
const RECOVERY_BYTES = 20;
const AES = { name: "AES-GCM", length: 256 } as const;

const subtle = () => globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The passphrase or recovery key doesn't open this vault (or its wrapped key was altered). */
export class WrongSecretError extends Error {
  constructor(message = "That passphrase doesn't unlock this vault.") {
    super(message);
    this.name = "WrongSecretError";
  }
}

/** An entry that fails authentication: tampered with, moved, or not ours. */
export class DamagedEntryError extends Error {
  constructor(id: string) {
    super(`Vault entry ${id} could not be decrypted.`);
    this.name = "DamagedEntryError";
  }
}

/** Text that isn't a recovery key at all (wrong length or characters). */
export class InvalidRecoveryKeyError extends Error {
  constructor() {
    super("That doesn't look like a recovery key: it has 32 letters and digits, in groups of four.");
    this.name = "InvalidRecoveryKeyError";
  }
}

// ------------------------------------------------------------ encoding ---

const randomBytes = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export const toBase64 = (bytes: ArrayBuffer | Uint8Array): string => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary);
};

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/** Crockford base32: no I, L, O or U, so it reads back without ambiguity. */
const BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** "ABCD-EFGH-..." : 20 random bytes as 32 characters in 8 groups. */
export const formatRecoveryKey = (bytes: Uint8Array): string => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
};

/** Accepts any case, spaces or dashes, and the look-alikes O→0, I/L→1. */
export const parseRecoveryKey = (text: string): Uint8Array<ArrayBuffer> => {
  const clean = text
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (clean.length !== 32 || [...clean].some((ch) => !BASE32.includes(ch))) throw new InvalidRecoveryKeyError();
  const bytes = new Uint8Array(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let i = 0;
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes[i++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return bytes;
};

// ---------------------------------------------------------------- keys ---

/** Additional data: binds a wrapped key or an entry to its owner and purpose. */
const aad = (...parts: string[]) => encoder.encode(JSON.stringify(["familyvault", VAULT_VERSION, ...parts]));

const passphraseKek = async (passphrase: string, salt: Uint8Array<ArrayBuffer>, kdf: KdfParams) => {
  const material = await subtle().importKey("raw", encoder.encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: kdf.hash, salt, iterations: kdf.iterations }, material, AES, false, ["wrapKey", "unwrapKey"]);
};

/** The recovery key is already 160 random bits: HKDF only shapes it into an AES key. */
const recoveryKek = async (recovery: Uint8Array<ArrayBuffer>) => {
  const material = await subtle().importKey("raw", recovery, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode("familyvault/recovery/v1") },
    material,
    AES,
    false,
    ["wrapKey", "unwrapKey"]
  );
};

const wrap = async (dek: CryptoKey, kek: CryptoKey, additionalData: Uint8Array<ArrayBuffer>): Promise<WrappedKey> => {
  const iv = randomBytes(IV_BYTES);
  const data = await subtle().wrapKey("raw", dek, kek, { name: "AES-GCM", iv, additionalData });
  return { iv: toBase64(iv), data: toBase64(data) };
};

const unwrap = async (wrapped: WrappedKey, kek: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, extractable: boolean, error: () => Error) => {
  try {
    return await subtle().unwrapKey(
      "raw",
      fromBase64(wrapped.data),
      kek,
      { name: "AES-GCM", iv: fromBase64(wrapped.iv), additionalData },
      AES,
      extractable,
      ["encrypt", "decrypt"]
    );
  } catch {
    throw error();
  }
};

const passphraseAad = (uid: string) => aad("dek", uid, "passphrase");
const recoveryAad = (uid: string) => aad("dek", uid, "recovery");

/** A non-extractable copy of an extractable DEK; the raw bytes are zeroed. */
export const nonExtractable = async (dek: CryptoKey): Promise<CryptoKey> => {
  if (!dek.extractable) return dek;
  const raw = new Uint8Array(await subtle().exportKey("raw", dek));
  try {
    return await subtle().importKey("raw", raw, AES, false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
};

const newKdf = (): KdfParams => ({ name: "PBKDF2", hash: "SHA-256", iterations: kdfSettings.iterations });

/** The passphrase half of VaultKeys, for `dek` (which must be extractable). */
export async function wrapForPassphrase(uid: string, dek: CryptoKey, passphrase: string): Promise<Pick<VaultKeys, "kdf" | "salt" | "wrappedDekByPassphrase">> {
  const salt = randomBytes(SALT_BYTES);
  const kdf = newKdf();
  const wrappedDekByPassphrase = await wrap(dek, await passphraseKek(passphrase, salt, kdf), passphraseAad(uid));
  return { kdf, salt: toBase64(salt), wrappedDekByPassphrase };
}

/** A new vault: a fresh DEK, wrapped by the passphrase and by a new recovery key (returned for display, once). */
export async function createVaultKeys(uid: string, passphrase: string): Promise<{ keys: VaultKeys; recoveryKey: string; dek: CryptoKey }> {
  const dek = await subtle().generateKey(AES, true, ["encrypt", "decrypt"]);
  const recovery = randomBytes(RECOVERY_BYTES);
  try {
    const byPassphrase = await wrapForPassphrase(uid, dek, passphrase);
    const wrappedDekByRecovery = await wrap(dek, await recoveryKek(recovery), recoveryAad(uid));
    return { keys: { ...byPassphrase, wrappedDekByRecovery }, recoveryKey: formatRecoveryKey(recovery), dek: await nonExtractable(dek) };
  } finally {
    recovery.fill(0);
  }
}

/** The DEK, or WrongSecretError. Extractable only when the caller is about to re-wrap it. */
export async function openWithPassphrase(uid: string, keys: VaultKeys, passphrase: string, { extractable = false } = {}) {
  const kek = await passphraseKek(passphrase, fromBase64(keys.salt), keys.kdf);
  return unwrap(keys.wrappedDekByPassphrase, kek, passphraseAad(uid), extractable, () => new WrongSecretError());
}

/** The DEK from the recovery key, or InvalidRecoveryKeyError / WrongSecretError. */
export async function openWithRecoveryKey(uid: string, keys: VaultKeys, recoveryKey: string, { extractable = false } = {}) {
  const recovery = parseRecoveryKey(recoveryKey);
  try {
    return await unwrap(keys.wrappedDekByRecovery, await recoveryKek(recovery), recoveryAad(uid), extractable, () => new WrongSecretError("That recovery key doesn't unlock this vault."));
  } finally {
    recovery.fill(0);
  }
}

/** Whether the vault's passphrase wrap uses fewer rounds than new wraps do. */
export const needsKdfUpgrade = (keys: VaultKeys) => keys.kdf.iterations < kdfSettings.iterations;

// ------------------------------------------------------------- entries ---

/** What one entry holds; all of it is encrypted, the site name included. */
export interface EntryFields {
  website: string;
  username: string;
  password: string;
  notes: string;
}

const entryAad = (uid: string, id: string) => aad("entry", uid, id);

export async function encryptEntry(dek: CryptoKey, uid: string, id: string, fields: EntryFields): Promise<Pick<VaultEntry, "iv" | "ciphertext">> {
  const iv = randomBytes(IV_BYTES);
  const plain = encoder.encode(JSON.stringify({ website: fields.website, username: fields.username, password: fields.password, notes: fields.notes }));
  const ciphertext = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: entryAad(uid, id) }, dek, plain);
  return { iv: toBase64(iv), ciphertext: toBase64(ciphertext) };
}

export async function decryptEntry(dek: CryptoKey, uid: string, entry: Pick<VaultEntry, "id" | "iv" | "ciphertext">): Promise<EntryFields> {
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(entry.iv), additionalData: entryAad(uid, entry.id) }, dek, fromBase64(entry.ciphertext));
  } catch {
    throw new DamagedEntryError(entry.id);
  }
  const value: unknown = JSON.parse(decoder.decode(plain));
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const record = (value ?? {}) as Record<string, unknown>;
  return { website: text(record.website), username: text(record.username), password: text(record.password), notes: text(record.notes) };
}
