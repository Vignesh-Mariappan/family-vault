import { useSyncExternalStore } from "react";
import { getInstallPlatform, promptInstall, subscribeInstall } from "@/lib/installPrompt";

export function useInstallPrompt() {
  const platform = useSyncExternalStore(subscribeInstall, getInstallPlatform, () => "unsupported" as const);
  return { platform, promptInstall };
}
