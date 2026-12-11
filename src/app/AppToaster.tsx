import { Toaster } from "sonner";
import { useTheme } from "@/hooks/useTheme";
import { useIsMobile } from "@/hooks/useIsMobile";

/** The app's single toaster, themed to match and placed where thumbs aren't. */
/**
 * Below the notch / Dynamic Island / status bar. An installed iOS app draws
 * under them (viewport-fit=cover), so env(safe-area-inset-top) is their height.
 */
const BELOW_STATUS_BAR = "calc(env(safe-area-inset-top) + 12px)";
// Sonner uses `mobileOffset`, not `offset`, at widths up to 600px (every phone):
// both need the inset, or toasts sit 16px from the top, under the island.
const PHONE_OFFSET = { top: BELOW_STATUS_BAR, left: "16px", right: "16px" };

export function AppToaster() {
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  return (
    <Toaster
      theme={theme}
      position={isMobile ? "top-center" : "bottom-right"}
      offset={isMobile ? { top: BELOW_STATUS_BAR } : 24}
      mobileOffset={PHONE_OFFSET}
      richColors
      closeButton={false}
      toastOptions={{
        classNames: {
          toast: "!rounded-3xl !border !shadow-2xl !backdrop-blur-xl !font-sans",
          title: "!font-semibold",
          actionButton: "!rounded-full !bg-primary !text-primary-foreground !font-semibold",
        },
      }}
    />
  );
}
