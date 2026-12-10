import { Categories, type CustomCategory } from "../types";

export interface CategoryOption {
  /** Key under users/{uid}.documents: a Categories value or a custom category id. */
  key: string;
  label: string;
  /** Path below /categories/:memberid/ */
  route: string;
}

/** Built-in categories, in the order the categories page shows them. */
export const DEFAULT_CATEGORY_OPTIONS: CategoryOption[] = [
  { key: Categories.PERSONAL, label: "Personal", route: "personal" },
  { key: Categories.EDUCATIONAL, label: "Educational", route: "educational" },
  { key: Categories.PROFESSIONAL, label: "Professional", route: "professional" },
  { key: Categories.HEALTH, label: "Health", route: "health" },
  { key: Categories.INVESTMENTS, label: "Investments", route: "investments" },
  { key: Categories.HOME, label: "Home", route: "home" },
];

export const customCategoryOptions = (categories: CustomCategory[]): CategoryOption[] =>
  [...categories]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((c) => ({ key: c.id, label: c.title, route: `custom/${c.id}` }));

export const findCategoryOption = (key: string, categories: CustomCategory[]) =>
  [...DEFAULT_CATEGORY_OPTIONS, ...customCategoryOptions(categories)].find((o) => o.key === key);
