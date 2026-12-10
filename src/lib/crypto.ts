/**
 * Password vault encryption. Only the AES module of crypto-js is imported
 * (not the whole library); the ciphertext format (OpenSSL-compatible,
 * passphrase-derived key) is unchanged, so existing entries still decrypt.
 *
 * SECURITY: the passphrase is a VITE_ env variable, which Vite inlines into
 * the public JavaScript bundle. This obscures passwords from casual reads of
 * Firestore but is NOT real protection against anyone who has the bundle.
 * See PLAN.md ("Password vault encryption") for the proper fix.
 */
import AES from "crypto-js/aes";
import Utf8 from "crypto-js/enc-utf8";

const SECRET_KEY = import.meta.env.VITE_ENCRYPTION_KEY as string;

export function encryptPassword(password: string): string {
  return AES.encrypt(password, SECRET_KEY).toString();
}

export function decryptPassword(encrypted: string): string {
  return AES.decrypt(encrypted, SECRET_KEY).toString(Utf8);
}
