/**
 * LEGACY password encryption: crypto-js AES with VITE_ENCRYPTION_KEY, which
 * Vite inlines into the public bundle. Anyone with the site can decrypt this,
 * so it is not protection.
 *
 * Still used for:
 *  - moving a member's old users/{uid}.passwords into their vault on first
 *    unlock (services/passwords.service.ts migrateLegacyPasswords);
 *  - the Household's shared passwords, which have no per-user key yet
 *    (PLAN.md, section 2).
 * Only ever loaded with a dynamic import(), when one of those is on screen.
 *
 * TODO(legacy-vault): delete this module, crypto-js and VITE_ENCRYPTION_KEY
 * once the migration window closes and the Household has real encryption;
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
