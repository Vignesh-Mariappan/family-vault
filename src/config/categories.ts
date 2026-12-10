/**
 * Single source of truth for the built-in categories: routes, labels, page
 * titles and card icons all come from here (the categories grid, the
 * router, the scanner's category picker and title validation).
 */
import { BriefcaseBusiness, GraduationCap, HeartPulse, House, IdCard, TrendingUp, type LucideIcon } from "lucide-react";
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
  Icon: LucideIcon;
  /** OKLCH hue that tints the category's tile, chips and page. */
  hue: number;
}

/** Built-in categories, in the order the categories page shows them. */
export const BUILT_IN_CATEGORIES: readonly BuiltInCategory[] = [
  { key: Categories.PERSONAL, label: "Personal", route: "personal", title: "Personal Documents", Icon: IdCard, hue: 255 },
  { key: Categories.EDUCATIONAL, label: "Educational", route: "educational", title: "Educational Documents", Icon: GraduationCap, hue: 80 },
  { key: Categories.PROFESSIONAL, label: "Professional", route: "professional", title: "Professional Documents", Icon: BriefcaseBusiness, hue: 300 },
  { key: Categories.HEALTH, label: "Health", route: "health", title: "Health Documents", Icon: HeartPulse, hue: 18 },
  { key: Categories.INVESTMENTS, label: "Investments", route: "investments", title: "Investment Documents", Icon: TrendingUp, hue: 150 },
  { key: Categories.HOME, label: "Home", route: "home", title: "Home Documents", Icon: House, hue: 200 },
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

/** Hues custom categories cycle through (picked from the id, so stable). */
const CUSTOM_HUES = [330, 45, 175, 270, 110, 220, 0, 60];

export const hueForCategory = (key: string): number => {
  const builtIn = BUILT_IN_CATEGORIES.find((c) => c.key === key);
  if (builtIn) return builtIn.hue;
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return CUSTOM_HUES[Math.abs(hash) % CUSTOM_HUES.length];
};
