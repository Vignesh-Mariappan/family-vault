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
import Utf8 from "crypto-js/enc-utf8";

const SECRET_KEY = import.meta.env.VITE_ENCRYPTION_KEY as string;

export function encryptPassword(password: string): string {
  return AES.encrypt(password, SECRET_KEY).toString();
}

/** The plain text, or "" when the ciphertext doesn't decrypt under the legacy key. */
export function decryptPassword(encrypted: string): string {
  try {
    return AES.decrypt(encrypted, SECRET_KEY).toString(Utf8);
  } catch {
    return "";
  }
}
