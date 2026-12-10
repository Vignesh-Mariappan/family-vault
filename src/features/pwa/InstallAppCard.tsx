import { CheckCircle2, Download, EllipsisVertical, Share, SquarePlus } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";

function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col gap-2 text-sm text-muted-foreground">{children}</ol>;
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className="figure grid h-6 w-6 shrink-0 place-items-center rounded-full bg-secondary text-xs text-foreground">{n}</span>
      <span className="flex flex-wrap items-center gap-1">{children}</span>
    </li>
  );
}

const Glyph = ({ children }: { children: ReactNode }) => (
  <span className="inline-grid h-6 w-6 place-items-center rounded-lg bg-secondary text-foreground">{children}</span>
);

/** Tells the user how to put FamilyVault on their home screen, per platform. */
export function InstallAppCard() {
  const { platform, promptInstall } = useInstallPrompt();

  const install = async () => {
    try {
      if (await promptInstall()) toast.success("FamilyVault is on your home screen");
    } catch {
      toast.error("Couldn't open the install dialog. Use your browser menu instead.");
    }
  };

  switch (platform) {
    case "installed":
      return (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="h-5 w-5 text-signal" />
          Installed. You're using the app.
        </p>
      );
    case "prompt":
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">Open FamilyVault from your home screen, full screen, like any other app.</p>
          <Button onClick={install} className="sheen w-fit cursor-pointer">
            <Download className="h-4 w-4" /> Install app
          </Button>
        </div>
      );
    case "ios":
      return (
        <Steps>
          <Step n={1}>
            Tap <Glyph><Share className="h-3.5 w-3.5" /></Glyph> Share in Safari (on newer iOS it sits under the ••• button)
          </Step>
          <Step n={2}>
            Choose <Glyph><SquarePlus className="h-3.5 w-3.5" /></Glyph> <b className="text-foreground">Add to Home Screen</b>
          </Step>
          <Step n={3}>Tap Add</Step>
        </Steps>
      );
    case "ios-other-browser":
      return <p className="text-sm text-muted-foreground">Open this page in Safari, then tap Share → Add to Home Screen.</p>;
    case "android-manual":
      return (
        <Steps>
          <Step n={1}>
            Open the browser menu <Glyph><EllipsisVertical className="h-3.5 w-3.5" /></Glyph>
          </Step>
          <Step n={2}>
            Tap <b className="text-foreground">Install app</b> or <b className="text-foreground">Add to Home screen</b>
          </Step>
        </Steps>
      );
    default:
      return <p className="text-sm text-muted-foreground">Open FamilyVault on your phone to add it to your home screen. In Chrome or Edge on a computer, use the install icon in the address bar.</p>;
  }
}
