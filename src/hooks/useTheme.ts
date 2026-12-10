import { useSyncExternalStore } from "react";
import { getTheme, setTheme, subscribeTheme, type Theme } from "@/lib/theme";

const getServerTheme = (): Theme => "dark";

/** The active theme and a setter; every reader updates when it changes. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
  return { theme, setTheme, toggle: () => setTheme(theme === "dark" ? "light" : "dark") } as const;
}
