import { deleteField, getDoc, runTransaction } from "firebase/firestore";
import { deleteObject, ref } from "firebase/storage";
import { v4 as uuidv4 } from "uuid";
import { CATEGORY_ICONS } from "@/config/categoryIcons";
import { db } from "@/lib/firebase";
import { storage } from "@/lib/firebaseStorage";
import type { VaultOwner } from "@/lib/vault";
import type { CustomCategory, StoredDocument } from "@/types";
import { ownFiles } from "./documents/documents.service";
import { ensureVault, vaultRef } from "./vault";
import { normalizeCategoryTitle, validateCategoryTitle } from "./categoryRules";

export { CATEGORY_TITLE_MAX_LENGTH, normalizeCategoryTitle, validateCategoryTitle } from "./categoryRules";

/**
 * Creates a category on one user's record only (users/{uid}.customCategories).
 * Its documents live at users/{uid}.documents.<id> and in Storage under
 * documents/{uid}/<id>/ — the generated id is used instead of the title so
 * titles with "/" or "." can't break Storage paths or Firestore field paths.
 * Runs in a transaction so two tabs can't create the same title at once.
 */
export const addCustomCategory = async (
  userId: VaultOwner,
  rawTitle: string,
  icon: string
): Promise<CustomCategory> => {
  if (!userId) throw new Error("No user selected.");
  if (!CATEGORY_ICONS[icon]) throw new Error("Choose an icon.");
  const title = normalizeCategoryTitle(rawTitle);
  await ensureVault(userId);
  const userRef = vaultRef(userId);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) throw new Error("User not found.");
    const existing: CustomCategory[] = snap.data().customCategories ?? [];
    const error = validateCategoryTitle(title, existing);
    if (error) throw new Error(error);

    const category: CustomCategory = {
      id: `c_${uuidv4().replace(/-/g, "")}`,
      title,
      icon,
      createdAt: new Date().toISOString(),
    };
    tx.update(userRef, { customCategories: [...existing, category] });
    return category;
  });
};

/**
 * Renames a custom category and/or changes its icon. The id (and so the
 * documents key and Storage folder) never changes, so its files stay put.
 */
export const updateCustomCategory = async (
  userId: VaultOwner,
  categoryId: string,
  rawTitle: string,
  icon: string
): Promise<CustomCategory> => {
  if (!CATEGORY_ICONS[icon]) throw new Error("Choose an icon.");
  const title = normalizeCategoryTitle(rawTitle);
  const userRef = vaultRef(userId);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) throw new Error("User not found.");
    const existing: CustomCategory[] = snap.data().customCategories ?? [];
    const current = existing.find((c) => c.id === categoryId);
    if (!current) throw new Error("This category no longer exists.");
    const error = validateCategoryTitle(title, existing.filter((c) => c.id !== categoryId));
    if (error) throw new Error(error);

    const updated: CustomCategory = { ...current, title, icon, updatedAt: new Date().toISOString() };
    tx.update(userRef, {
      customCategories: existing.map((c) => (c.id === categoryId ? updated : c)),
    });
    return updated;
  });
};

const filePaths = (owner: VaultOwner, docs: Partial<Pick<StoredDocument, "files">>[] | undefined) =>
  ownFiles(owner, (docs ?? []).flatMap((d) => d.files ?? []));

/** Deletes Storage objects; already-missing ones count as deleted. Returns the paths that failed. */
const deleteFiles = async (paths: string[]): Promise<string[]> => {
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      try {
        await deleteObject(ref(storage, path));
      } catch (error) {
        if ((error as { code?: string })?.code === "storage/object-not-found") return;
        console.error("Error deleting a file:", (error as { code?: string })?.code ?? error);
        throw error;
      }
    })
  );
  return paths.filter((_, i) => results[i].status === "rejected");
};

/**
 * Deletes a custom category and every file uploaded to it.
 * Files go first: if any can't be deleted, nothing in Firestore changes and
 * the user can retry (already-deleted files are skipped). Only then are the
 * category and its documents.<id> entry removed, in a transaction. Files from
 * an upload that landed in between are cleaned up afterwards.
 */
export const deleteCustomCategory = async (userId: VaultOwner, categoryId: string): Promise<void> => {
  const userRef = vaultRef(userId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User not found.");
  const data = snap.data();
  if (!(data.customCategories ?? []).some((c: CustomCategory) => c.id === categoryId))
    throw new Error("This category no longer exists.");

  const initialPaths = filePaths(userId, data.documents?.[categoryId]);
  const failed = await deleteFiles(initialPaths);
  if (failed.length > 0)
    throw new Error(`${failed.length} file(s) couldn't be deleted. Nothing else was removed; please try again.`);

  const latePaths = await runTransaction(db, async (tx) => {
    const fresh = await tx.get(userRef);
    if (!fresh.exists()) throw new Error("User not found.");
    const d = fresh.data();
    tx.update(userRef, {
      customCategories: (d.customCategories ?? []).filter((c: CustomCategory) => c.id !== categoryId),
      [`documents.${categoryId}`]: deleteField(),
    });
    return filePaths(userId, d.documents?.[categoryId]).filter((p) => !initialPaths.includes(p));
  });
  if (latePaths.length > 0) await deleteFiles(latePaths);
};
