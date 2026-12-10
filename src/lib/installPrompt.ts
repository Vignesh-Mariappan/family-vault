/**
 * Home-screen install state, framework-free.
 *
 * Chrome/Edge/Samsung Internet fire `beforeinstallprompt` once, early, often
 * before React mounts, so `captureInstallPrompt()` runs from main.tsx and
 * keeps the event until the user taps "Install". Safari never fires it: iOS
 * users install from the Share sheet, which the UI explains instead.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallPlatform = "installed" | "prompt" | "ios" | "ios-other-browser" | "android-manual" | "unsupported";

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const isStandalone = () =>
  typeof window !== "undefined" &&
  ((typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

export function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // keep Chrome's mini-infobar quiet; we offer our own button
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    emit();
  });
}

export function getInstallPlatform(): InstallPlatform {
  if (installed || isStandalone()) return "installed";
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac; touch points give it away.
  const iOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (iOS) {
    // Since iOS 16.4 every iOS browser can add to the home screen, but only Safari
    // reliably; others hide it in their own menus.
    return /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? "ios-other-browser" : "ios";
  }
  if (/Android/.test(ua)) return "android-manual";
  return "unsupported";
}

/** Shows the browser's install dialog. Resolves true if the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  deferred = null; // an event can be prompted only once
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") installed = true;
  emit();
  return outcome === "accepted";
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
