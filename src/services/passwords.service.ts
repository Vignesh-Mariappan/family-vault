import { arrayUnion, runTransaction, updateDoc } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { encryptPassword } from "@/lib/crypto";
import { db } from "@/lib/firebase";
import type { VaultOwner } from "@/lib/vault";
import type { PasswordType } from "@/types";
import { ensureVault, vaultRef } from "./vault";

export interface PasswordInput {
  website: string;
  username: string;
  password: string;
  notes: string;
}

/** Stores a new entry in a vault's passwords (a member's or the Household's), encrypted. */
export const addPassword = async (uid: VaultOwner, input: PasswordInput): Promise<void> => {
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
  await ensureVault(uid);
  await updateDoc(vaultRef(uid), { passwords: arrayUnion(entry) });
};

/** Removes one entry; a transaction so a concurrent add isn't lost. */
export const deletePassword = (uid: VaultOwner, passwordId: string) =>
  runTransaction(db, async (tx) => {
    const ref = vaultRef(uid);
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const passwords: PasswordType[] = snap.data().passwords ?? [];
    tx.update(ref, { passwords: passwords.filter((p) => p.id !== passwordId) });
  });
