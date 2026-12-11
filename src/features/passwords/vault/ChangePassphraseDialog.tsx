import { useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { WrongSecretError } from "@/lib/vaultCrypto";
import { changePassphrase } from "@/services/passwords.service";
import { NewPassphraseFields, PassphraseInput } from "./PassphraseFields";
import { passphrasePairProblem } from "@/lib/passwordHints";

/** Asks for the current passphrase (the key in memory can't be re-wrapped: it's non-extractable), then a new one. */
export default function ChangePassphraseDialog({ uid }: { uid: string }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = passphrasePairProblem(passphrase, confirm) ?? (passphrase === current ? "That's your current passphrase." : null);

  const reset = () => {
    setCurrent("");
    setPassphrase("");
    setConfirm("");
    setError(null);
  };

  const onOpenChange = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) reset();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current || problem) return;
    setBusy(true);
    setError(null);
    try {
      await changePassphrase(uid, current, passphrase);
      toast.success("Passphrase changed. Use the new one from now on, on every device.");
      setBusy(false);
      setOpen(false);
      reset();
    } catch (err) {
      if (!(err instanceof WrongSecretError)) console.error("Couldn't change the passphrase:", err);
      setError(err instanceof WrongSecretError ? "Your current passphrase isn't right." : "Couldn't change the passphrase. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" className="cursor-pointer rounded-full">
          <KeyRound className="h-4 w-4" />
          <span className="sr-only sm:not-sr-only">Change passphrase</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change passphrase</DialogTitle>
          <DialogDescription>Your passwords stay as they are; only the lock changes. Your recovery key keeps working.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <PassphraseInput label="Current passphrase" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
          <NewPassphraseFields passphrase={passphrase} confirm={confirm} onPassphrase={setPassphrase} onConfirm={setConfirm} />
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="cursor-pointer" disabled={!current || !!problem || busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Change passphrase
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
