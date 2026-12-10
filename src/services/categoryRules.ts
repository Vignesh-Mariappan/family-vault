/** Rules for custom category titles, shared by the UI and the service (pure, no Firebase). */
import { BUILT_IN_CATEGORY_LABELS } from "@/config/categories";
import type { CustomCategory } from "@/types";

export const CATEGORY_TITLE_MAX_LENGTH = 20;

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
  const taken = [...BUILT_IN_CATEGORY_LABELS, ...existing.map((c) => c.title)]
    .some((t) => t.toLowerCase() === lower);
  if (taken) return `A category named "${title}" already exists.`;
  return null;
};
