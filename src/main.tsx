import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./app/App";
import { readLocal, STORAGE_KEYS } from "./lib/localStore";
import { applyStoredTheme } from "./lib/theme";

applyStoredTheme();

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
