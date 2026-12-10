import { doc, runTransaction } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { db } from "../firebase/firebase";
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
