import { toast } from "sonner";

/**
 * Registers the service worker (production builds only). When a new version
 * has been downloaded it waits: the user decides when to reload, so a deploy
 * never interrupts an upload or a half-typed password.
 */
export async function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const { registerSW } = await import("virtual:pwa-register");
  const update = registerSW({
    onNeedRefresh() {
      toast("A new version of FamilyVault is ready", {
        duration: Infinity,
        action: { label: "Reload", onClick: () => void update(true) },
      });
    },
    onRegisterError(error) {
      console.error("Service worker registration failed:", error);
    },
  });
}
