import { readLocal, STORAGE_KEYS, writeLocal } from "./localStore";

export type Theme = "dark" | "light";

/** Browser chrome / status bar colour per theme (matches --background). */
export const THEME_COLORS: Record<Theme, string> = { dark: "#0b0b10", light: "#f7f6f1" };

const listeners = new Set<() => void>();

const currentTheme = (root: HTMLElement = document.documentElement): Theme =>
  root.classList.contains("dark") ? "dark" : "light";

const syncThemeColor = (theme: Theme) => {
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.content = THEME_COLORS[theme];
  });
};

/**
 * Applies the saved theme before the first render (so there is no flash).
 * Dark is the default: without a saved choice the class index.html ships with decides.
 */
export function applyStoredTheme(root: HTMLElement = document.documentElement) {
  const stored = readLocal(STORAGE_KEYS.theme);
  const dark = stored ? stored === "dark" : root.classList.contains("dark");
  root.classList.toggle("dark", dark);
  writeLocal(STORAGE_KEYS.theme, dark ? "dark" : "light");
  syncThemeColor(dark ? "dark" : "light");
}

export function setTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  if (theme === currentTheme(root)) return;
  // Colours cross-fade for one switch only, so hovers stay instant.
  root.classList.add("theme-transition");
  root.classList.toggle("dark", theme === "dark");
  writeLocal(STORAGE_KEYS.theme, theme);
  syncThemeColor(theme);
  window.setTimeout(() => root.classList.remove("theme-transition"), 400);
  listeners.forEach((notify) => notify());
}

export const subscribeTheme = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

export const getTheme = () => currentTheme();
