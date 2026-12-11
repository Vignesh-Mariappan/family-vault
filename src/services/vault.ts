import { doc, runTransaction } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { householdFamilyId, vaultPath, type VaultOwner } from "@/lib/vault";

/** The Firestore reference of a vault (a user record or a Household). */
export const vaultRef = (owner: VaultOwner) => doc(db, vaultPath(owner)!);

/**
 * A Household record is created by the first write to it. Call before
 * writing to a vault; does nothing for a member, whose record always exists.
 */
export const ensureVault = async (owner: VaultOwner): Promise<void> => {
  if (!householdFamilyId(owner)) return;
  const ref = vaultRef(owner);
  await runTransaction(db, async (tx) => {
    if (!(await tx.get(ref)).exists()) tx.set(ref, {});
  });
};
