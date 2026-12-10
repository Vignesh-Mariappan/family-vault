/** True when running as an installed app (home screen / app window), not a browser tab. */
export const isStandalone = (): boolean =>
  typeof window !== "undefined" &&
  ((typeof window.matchMedia === "function" &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.matchMedia("(display-mode: minimal-ui)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches)) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

/**
 * Firebase authDomain for this page.
 *
 * In a browser tab the configured domain (<project>.firebaseapp.com) and a
 * popup work. An installed app can't receive a popup's result, so it signs in
 * by redirect, which needs the auth handler on this same origin (served by
 * api/firebase-auth.ts through vercel.json). Local hosts have no such proxy.
 */
export function resolveAuthDomain(configured: string | undefined, standalone: boolean, loc: Pick<Location, "protocol" | "hostname" | "host">): string | undefined {
  const local = loc.hostname === "localhost" || loc.hostname === "127.0.0.1" || loc.hostname === "[::1]";
  return standalone && loc.protocol === "https:" && !local ? loc.host : configured;
}
