/**
 * LEGACY password encryption: crypto-js AES with VITE_ENCRYPTION_KEY, which
 * Vite inlines into the public bundle. Anyone with the site can decrypt this,
 * so it is not protection.
 *
 * Only decrypts, to move old data into members' vaults
 * (services/passwords.service.ts): a member's own users/{uid}.passwords on
 * first unlock, and the retired Household list (copy / retire). Nothing new
 * is encrypted with it. Only ever loaded with a dynamic import(), when there
 * is something to move. (encryptPassword is kept for tests and demo data.)
 *
 * TODO(legacy-vault): delete this module, crypto-js and VITE_ENCRYPTION_KEY
 * once the migration window closes (and a server script has deleted what's left);
 * then un-skip the bundle test in src/__tests__/vault.bundle.test.ts.
 */
import AES from "crypto-js/aes";
import NoPadding from "crypto-js/pad-nopadding";

const SECRET_KEY = import.meta.env.VITE_ENCRYPTION_KEY as string;

/** Base64 of "Salted__": AES.encrypt(text, passphrase) always starts with it. */
const OPENSSL_HEADER = "U2FsdGVkX1";
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

export function encryptPassword(password: string): string {
  return AES.encrypt(password, SECRET_KEY).toString();
}

/**
 * The plain text, or "" when the ciphertext doesn't decrypt under the legacy key.
 *
 * crypto-js alone can't say that: given text without the "Salted__" header it
 * derives a key from a random salt, and it strips PKCS#7 padding by reading
 * the last byte without checking it. Either way it can return random bytes
 * that happen to be valid UTF-8. So we require the header, check the padding
 * in full and decode strictly. (The format has no MAC, so a wrong key can
 * still pass all three, about once in hundreds of millions of tries.)
 */
export function decryptPassword(encrypted: string): string {
  if (!encrypted.startsWith(OPENSSL_HEADER)) return "";
  try {
    const { words, sigBytes } = AES.decrypt(encrypted, SECRET_KEY, { padding: NoPadding });
    if (sigBytes <= 0 || sigBytes % 16) return "";
    const bytes = Uint8Array.from({ length: sigBytes }, (_, i) => (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff);
    const pad = bytes[sigBytes - 1];
    if (pad < 1 || pad > 16 || bytes.subarray(sigBytes - pad).some((b) => b !== pad)) return "";
    return strictUtf8.decode(bytes.subarray(0, sigBytes - pad));
  } catch {
    return "";
  }
}
