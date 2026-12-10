import { deleteField, doc, getDoc, runTransaction } from "firebase/firestore";
import { deleteObject, ref } from "firebase/storage";
import { v4 as uuidv4 } from "uuid";
import { db, storage } from "../firebase/firebase";
import { CATEGORY_ICONS } from "./categoryIcons";
import type { CustomCategory } from "./types";

export const CATEGORY_TITLE_MAX_LENGTH = 20;

/** Labels of the built-in categories (DefaultCategories) — custom titles may not reuse them. */
export const DEFAULT_CATEGORY_LABELS = [
  "Personal", "Educational", "Professional", "Health", "Investments", "Home",
];

export const normalizeCategoryTitle = (title: string) => title.trim().replace(/\s+/g, " ");

/** Returns an error message, or null when the title is acceptable. */
export const validateCategoryTitle = (
  rawTitle: string,
  existing: Pick<CustomCategory, "title">[] = []
): string | null => {
  const title = normalizeCategoryTitle(rawTitle);
  if (!title) return "Enter a category name.";
  if (title.length > CATEGORY_TITLE_MAX_LENGTH)
    return `Use at most ${CATEGORY_TITLE_MAX_LENGTH} characters.`;
  const lower = title.toLowerCase();
  const taken = [...DEFAULT_CATEGORY_LABELS, ...existing.map((c) => c.title)]
    .some((t) => t.toLowerCase() === lower);
  if (taken) return `A category named "${title}" already exists.`;
  return null;
};

/**
 * Creates a category on one user's record only (users/{uid}.customCategories).
 * Its documents live at users/{uid}.documents.<id> and in Storage under
 * documents/{uid}/<id>/ — the generated id is used instead of the title so
 * titles with "/" or "." can't break Storage paths or Firestore field paths.
 * Runs in a transaction so two tabs can't create the same title at once.
 */
export const addCustomCategory = async (
  userId: string,
  rawTitle: string,
  icon: string
): Promise<CustomCategory> => {
  if (!userId) throw new Error("No user selected.");
  if (!CATEGORY_ICONS[icon]) throw new Error("Choose an icon.");
  const title = normalizeCategoryTitle(rawTitle);
  const userRef = doc(db, "users", userId);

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
  userId: string,
  categoryId: string,
  rawTitle: string,
  icon: string
): Promise<CustomCategory> => {
  if (!CATEGORY_ICONS[icon]) throw new Error("Choose an icon.");
  const title = normalizeCategoryTitle(rawTitle);
  const userRef = doc(db, "users", userId);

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

type StoredFile = { url?: string };
type StoredDoc = { files?: StoredFile[] };

const fileUrls = (docs: StoredDoc[] | undefined) =>
  (docs ?? []).flatMap((d) => (d.files ?? []).map((f) => f.url).filter((u): u is string => !!u));

/** Deletes Storage objects; already-missing ones count as deleted. Returns the URLs that failed. */
const deleteFiles = async (urls: string[]): Promise<string[]> => {
  const results = await Promise.allSettled(
    urls.map(async (url) => {
      try {
        await deleteObject(ref(storage, url));
      } catch (error) {
        if ((error as { code?: string })?.code === "storage/object-not-found") return;
        console.error("Error deleting file:", url, error);
        throw error;
      }
    })
  );
  return urls.filter((_, i) => results[i].status === "rejected");
};

/**
 * Deletes a custom category and every file uploaded to it.
 * Files go first: if any can't be deleted, nothing in Firestore changes and
 * the user can retry (already-deleted files are skipped). Only then are the
 * category and its documents.<id> entry removed, in a transaction. Files from
 * an upload that landed in between are cleaned up afterwards.
 */
export const deleteCustomCategory = async (userId: string, categoryId: string): Promise<void> => {
  const userRef = doc(db, "users", userId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("User not found.");
  const data = snap.data();
  if (!(data.customCategories ?? []).some((c: CustomCategory) => c.id === categoryId))
    throw new Error("This category no longer exists.");

  const initialUrls = fileUrls(data.documents?.[categoryId]);
  const failed = await deleteFiles(initialUrls);
  if (failed.length > 0)
    throw new Error(`${failed.length} file(s) couldn't be deleted. Nothing else was removed; please try again.`);

  const lateUrls = await runTransaction(db, async (tx) => {
    const fresh = await tx.get(userRef);
    if (!fresh.exists()) throw new Error("User not found.");
    const d = fresh.data();
    tx.update(userRef, {
      customCategories: (d.customCategories ?? []).filter((c: CustomCategory) => c.id !== categoryId),
      [`documents.${categoryId}`]: deleteField(),
    });
    return fileUrls(d.documents?.[categoryId]).filter((u) => !initialUrls.includes(u));
  });
  if (lateUrls.length > 0) await deleteFiles(lateUrls);
};
