import { Toaster } from "sonner";
import { useTheme } from "@/hooks/useTheme";
import { useIsMobile } from "@/hooks/useIsMobile";

/** The app's single toaster, themed to match and placed where thumbs aren't. */
export function AppToaster() {
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  return (
    <Toaster
      theme={theme}
      position={isMobile ? "top-center" : "bottom-right"}
      offset={isMobile ? { top: "calc(env(safe-area-inset-top) + 12px)" } : 24}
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
