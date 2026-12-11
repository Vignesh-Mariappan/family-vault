import { Copy, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * The recovery key, shown once at setup. `.print-area` makes a print of the
 * page show only this panel (index.css).
 */
export function RecoveryKeyPanel({ recoveryKey }: { recoveryKey: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      toast.success("Recovery key copied. Paste it somewhere safe, then clear your clipboard.");
    } catch {
      toast.error("Couldn't copy. Write it down instead.");
    }
  };

  return (
    <div className="print-area flex flex-col gap-4 rounded-[1.75rem] border border-signal/40 bg-primary/5 p-5">
      <div>
        <p className="kicker">FamilyVault recovery key</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The only way back into your passwords if you forget your passphrase. Keep it offline: on paper, or in another password manager.
        </p>
      </div>
      <p
        aria-label="Recovery key"
        className="figure select-all break-words rounded-2xl bg-background/70 px-4 py-3 text-center font-mono text-lg font-semibold tracking-wider"
      >
        {recoveryKey}
      </p>
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button type="button" variant="outline" className="cursor-pointer rounded-full" onClick={copy}>
          <Copy className="h-4 w-4" /> Copy
        </Button>
        <Button type="button" variant="outline" className="cursor-pointer rounded-full" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      </div>
    </div>
  );
}
