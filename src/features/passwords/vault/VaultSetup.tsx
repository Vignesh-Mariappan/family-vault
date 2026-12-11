import { useState } from "react";
import { KeyRound, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/PageHeader";
import { pluralize } from "@/lib/format";
import { prepareVault, saveNewVault, VaultExistsError } from "@/services/passwords.service";
import { lockVault, unlockVault } from "@/hooks/useVault";
import type { VaultKeys } from "@/types";
import { NewPassphraseFields } from "./PassphraseFields";
import { passphrasePairProblem } from "@/lib/passwordHints";
import { RecoveryKeyPanel } from "./RecoveryKeyPanel";
import { openVault } from "./openVault";

type Prepared = { keys: VaultKeys; recoveryKey: string; dek: CryptoKey };

export const NO_WAY_BACK =
  "If you forget your passphrase and lose your recovery key, your passwords can't be recovered: not by your family, and not by us.";

/** First visit: choose a passphrase, then save the recovery key. Nothing is stored until both are done. */
export default function VaultSetup({ uid, legacyCount }: { uid: string; legacyCount: number | null }) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = passphrasePairProblem(passphrase, confirm);

  const handlePrepare = async (event: React.FormEvent) => {
    event.preventDefault();
    if (problem) return;
    setBusy(true);
    try {
      setPrepared(await prepareVault(uid, passphrase));
      setPassphrase("");
      setConfirm("");
    } catch (error) {
      console.error("Couldn't create the vault keys:", error);
      toast.error("This browser couldn't create the vault's keys. Try an up-to-date browser.");
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = async () => {
    if (!prepared || !saved) return;
    setBusy(true);
    // Unlocked first, so this screen stays put when the new vault arrives.
    unlockVault(uid, prepared.dek);
    try {
      await saveNewVault(uid, prepared.keys);
    } catch (error) {
      lockVault();
      setBusy(false);
      if (error instanceof VaultExistsError) {
        toast.error(error.message);
        return;
      }
      console.error("Couldn't save the vault:", error);
      toast.error("Couldn't save your vault. Check your connection and try again.");
      return;
    }
    toast.success("Your password vault is ready.");
    await openVault(uid, prepared.dek, legacyCount);
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader back={{ to: "/", label: "Family" }} kicker="Password vault" title="Set up your vault" />

      <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
        {!prepared ? (
          <form className="panel flex flex-col gap-5 rounded-[2rem] p-6" onSubmit={handlePrepare}>
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/15 text-signal">
                <ShieldCheck className="h-5 w-5" aria-hidden />
              </span>
              <div className="flex flex-col gap-1.5 text-sm">
                <p className="font-semibold">Choose a vault passphrase</p>
                <p className="text-muted-foreground">
                  It's separate from your Google sign-in and never leaves this device. Your passwords are encrypted with it before they're saved, so only you
                  can read them: not your family, and not us.
                </p>
                {legacyCount ? (
                  <p className="text-muted-foreground">Your {pluralize(legacyCount, "saved password")} will move into the vault when you finish.</p>
                ) : null}
              </div>
            </div>
            <NewPassphraseFields passphrase={passphrase} confirm={confirm} onPassphrase={setPassphrase} onConfirm={setConfirm} autoFocus />
            <Button type="submit" className="sheen cursor-pointer" disabled={!!problem || busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              {busy ? "Creating keys…" : "Continue"}
            </Button>
          </form>
        ) : (
          <div className="panel flex flex-col gap-5 rounded-[2rem] p-6">
            <div className="flex flex-col gap-1.5 text-sm">
              <p className="font-semibold">Save your recovery key</p>
              <p className="text-muted-foreground">It's shown only this once. If you forget your passphrase, it's the only way to unlock your vault.</p>
            </div>
            <RecoveryKeyPanel recoveryKey={prepared.recoveryKey} />
            <p className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-4 py-3 text-sm">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
              {NO_WAY_BACK}
            </p>
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--primary)]" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
              <span>I have saved this recovery key somewhere safe</span>
            </label>
            <Button className="sheen cursor-pointer" disabled={!saved || busy} onClick={handleFinish}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Finish setup
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
