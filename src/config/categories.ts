/**
 * Single source of truth for the built-in categories: routes, labels, page
 * titles and card icons all come from here (the categories grid, the
 * router, the scanner's category picker and title validation).
 */
import type { IconType } from "react-icons";
import { FaBriefcase, FaGraduationCap, FaHeart, FaHome, FaIdCard, FaWallet } from "react-icons/fa";
import { Categories, type BuiltInCategoryKey, type CustomCategory } from "@/types";

export interface CategoryOption {
  /** Key under users/{uid}.documents: a Categories value or a custom category id. */
  key: string;
  label: string;
  /** Path below /categories/:memberid/ */
  route: string;
}

export interface BuiltInCategory extends CategoryOption {
  key: BuiltInCategoryKey;
  /** Heading of the category's documents page. */
  title: string;
  Icon: IconType;
}

/** Built-in categories, in the order the categories page shows them. */
export const BUILT_IN_CATEGORIES: readonly BuiltInCategory[] = [
  { key: Categories.PERSONAL, label: "Personal", route: "personal", title: "Personal Documents", Icon: FaIdCard },
  { key: Categories.EDUCATIONAL, label: "Educational", route: "educational", title: "Educational Documents", Icon: FaGraduationCap },
  { key: Categories.PROFESSIONAL, label: "Professional", route: "professional", title: "Professional Documents", Icon: FaBriefcase },
  { key: Categories.HEALTH, label: "Health", route: "health", title: "Health Documents", Icon: FaHeart },
  { key: Categories.INVESTMENTS, label: "Investments", route: "investments", title: "Investment Documents", Icon: FaWallet },
  { key: Categories.HOME, label: "Home", route: "home", title: "Home Documents", Icon: FaHome },
];

/** Plain options (no icons) for pickers. */
export const DEFAULT_CATEGORY_OPTIONS: CategoryOption[] = BUILT_IN_CATEGORIES.map(({ key, label, route }) => ({ key, label, route }));

/** Labels custom category titles may not reuse. */
export const BUILT_IN_CATEGORY_LABELS: readonly string[] = BUILT_IN_CATEGORIES.map((c) => c.label);

export const customCategoryOptions = (categories: CustomCategory[]): CategoryOption[] =>
  [...categories]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((c) => ({ key: c.id, label: c.title, route: `custom/${c.id}` }));

export const findCategoryOption = (key: string, categories: CustomCategory[]) =>
  DEFAULT_CATEGORY_OPTIONS.find((o) => o.key === key) ??
  customCategoryOptions(categories).find((o) => o.key === key);
