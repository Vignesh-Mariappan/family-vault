import { Link2Off, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { finishLinkRevocation } from "@/services/family.service";

/**
 * Shown to Admins while the family record says old file links are still
 * being switched off (a remove or leave that ran out of time, or failed).
 * Each run picks up where the last one stopped.
 */
export default function LinkRevocationNotice() {
  const [running, setRunning] = useState(false);

  const finish = async () => {
    setRunning(true);
    try {
      if (await finishLinkRevocation()) toast.success("Old file links are switched off.");
      else toast.warning("Some links are still on. Tap Finish again: it continues where it stopped.", { duration: 10_000 });
    } catch (error) {
      console.error("Error switching off old file links:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't switch off the old file links. Please try again.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <section role="status" className="panel flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:p-6 animate-rise lg:col-span-2">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-secondary text-ember">
        <Link2Off className="h-5 w-5" aria-hidden />
      </span>
      <div className="flex-1">
        <h2 className="font-display text-base font-semibold tracking-tight">Old file links are still on</h2>
        <p className="text-sm text-muted-foreground">
          After someone left the family, not every old file link could be switched off yet. Someone who saved a link could still open that file.
        </p>
      </div>
      <Button className="sheen cursor-pointer rounded-full" onClick={finish} disabled={running}>
        {running && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Finish switching off
      </Button>
    </section>
  );
}
