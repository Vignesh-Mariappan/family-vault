import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/unbounded";
import "./index.css";
import App from "./app/App";
import { readLocal, STORAGE_KEYS } from "./lib/localStore";
import { captureInstallPrompt } from "./lib/installPrompt";
import { toast } from "sonner";
import { registerServiceWorker } from "./lib/pwa";
import { InviteSignInError, resumeRedirectSignIn, signInErrorMessage } from "./services/auth.service";
import { applyStoredTheme } from "./lib/theme";

applyStoredTheme();
captureInstallPrompt();

// A lazy chunk from an older deploy can be gone from the server. Reload once to
// pick up the current build instead of showing a broken screen.
window.addEventListener("vite:preloadError", (event) => {
  if (sessionStorage.getItem("fv-chunk-reload")) return;
  sessionStorage.setItem("fv-chunk-reload", "1");
  event.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => setTimeout(() => sessionStorage.removeItem("fv-chunk-reload"), 10_000));

// Files a failed upload or delete left behind are retried at startup. The
// check is synchronous so Cloud Storage only loads when there is work to do.
if (readLocal(STORAGE_KEYS.pendingStorageCleanup)) {
  void import("./services/documents/storageCleanup").then((m) => m.startStorageCleanup());
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);

void registerServiceWorker();

// Back from Google after a redirect sign-in (installed iOS app, blocked popup).
resumeRedirectSignIn().catch((error) => {
  console.error("Redirect sign-in failed:", error);
  const invite = error instanceof InviteSignInError;
  toast.error(signInErrorMessage(error, "Sign-in didn't finish. Please try again."), invite ? { duration: 20_000 } : undefined);
});
