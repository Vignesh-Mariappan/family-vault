/**
 * Password vault helpers for tests: a real vault (real WebCrypto, the test
 * iteration count) written straight into the fake Firestore.
 */
import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { createVaultKeys, encryptEntry, VAULT_VERSION, type EntryFields } from "@/lib/vaultCrypto";
import type { VaultDoc, VaultEntry } from "@/types";
import { db } from "./fakeFirebase";

export const PASSPHRASE = "correct horse battery staple";

export interface SeededVault {
  recoveryKey: string;
  /** The data key, non-extractable, as an unlock would give it. */
  dek: CryptoKey;
}

/** vaults/{uid}, locked, with `logins` encrypted in it (ids "e1", "e2", ...). */
export async function seedVault(uid: string, logins: Partial<EntryFields>[] = [], passphrase = PASSPHRASE): Promise<SeededVault> {
  const { keys, recoveryKey, dek } = await createVaultKeys(uid, passphrase);
  const entries: VaultEntry[] = [];
  for (const [i, login] of logins.entries()) {
    const id = `e${i + 1}`;
    const fields = { website: "", username: "", password: "", notes: "", ...login };
    entries.push({ id, ...(await encryptEntry(dek, uid, id, fields)), createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z" });
  }
  const vault: VaultDoc = { version: VAULT_VERSION, ...keys, entries };
  db.set(`vaults/${uid}`, vault);
  return { recoveryKey, dek };
}

/**
 * Unlocks through the real Unlock screen. (Unlocking before render doesn't
 * stick: the sign-in on page load is an account change, which locks the vault.)
 */
export async function unlockInUi(user: ReturnType<typeof userEvent.setup>, passphrase = PASSPHRASE) {
  await user.type(await screen.findByLabelText("Vault passphrase"), passphrase);
  await user.click(screen.getByRole("button", { name: "Unlock" }));
  await screen.findByRole("heading", { name: "Passwords" });
}
