/**
 * Who a vault belongs to. A member's vault is their user record
 * (users/{uid}) and their Storage folder (documents/{uid}/). The family's
 * Household is a vault every member can add to and change: households/{familyId}
 * (same content fields as a user record) and household/{familyId}/ in Storage.
 *
 * A VaultOwner is a member's uid, or "household:<familyId>". In URLs the
 * Household's :memberid is just "household" (resolved to the signed-in
 * user's family). Firebase uids never contain ":".
 */
export type VaultOwner = string;

/** The :memberid of the Household's pages: /categories/household, /password-vault/household. */
export const HOUSEHOLD_ROUTE_ID = "household";

const HOUSEHOLD_PREFIX = "household:";

export const householdOwner = (familyId: string): VaultOwner => `${HOUSEHOLD_PREFIX}${familyId}`;

/** The family id of a Household owner, or null for a member. */
export const householdFamilyId = (owner: VaultOwner): string | null =>
  owner.startsWith(HOUSEHOLD_PREFIX) ? owner.slice(HOUSEHOLD_PREFIX.length) || null : null;

/** The vault's Firestore document path, or null for no owner. */
export const vaultPath = (owner: VaultOwner | null | undefined): string | null => {
  if (!owner) return null;
  const familyId = householdFamilyId(owner);
  return familyId ? `households/${familyId}` : `users/${owner}`;
};

/** The vault's Storage folder (no trailing slash). */
export const vaultStorageRoot = (owner: VaultOwner): string => {
  const familyId = householdFamilyId(owner);
  return familyId ? `household/${familyId}` : `documents/${owner}`;
};

/**
 * A member's password vault: vaults/{uid}, readable and writable only by
 * them. (Unrelated to the document vaults above, which the family shares.)
 */
export const passwordVaultPath = (uid: string | null | undefined): string | null => (uid ? `vaults/${uid}` : null);
