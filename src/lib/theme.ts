import { readLocal, STORAGE_KEYS, writeLocal } from "./localStore";

/**
 * Applies the saved theme before the first render (so there is no flash).
 * Without a saved choice, the class index.html ships with decides.
 */
export function applyStoredTheme(root: HTMLElement = document.documentElement) {
  const stored = readLocal(STORAGE_KEYS.theme);
  const dark = stored ? stored === "dark" : root.classList.contains("dark");
  root.classList.toggle("dark", dark);
  writeLocal(STORAGE_KEYS.theme, dark ? "dark" : "light");
}
