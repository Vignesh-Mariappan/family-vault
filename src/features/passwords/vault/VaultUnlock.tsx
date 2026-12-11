import { useId, useState } from "react";
import { Loader2, LockKeyhole, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/layout/PageHeader";
import { useVaultLockReason } from "@/hooks/useVault";
import { InvalidRecoveryKeyError, WrongSecretError } from "@/lib/vaultCrypto";
import { eraseVault, recoverVault, unlockWithPassphrase } from "@/services/passwords.service";
import type { VaultDoc } from "@/types";
import { NewPassphraseFields, PassphraseInput } from "./PassphraseFields";
import { passphrasePairProblem } from "@/lib/passwordHints";
import { NO_WAY_BACK } from "./VaultSetup";
import { openVault } from "./openVault";

type Mode = "passphrase" | "recovery" | "erase";

/** What to type to confirm erasing the vault. */
export const ERASE_CONFIRMATION = "ERASE";

const LOCK_REASONS: Record<string, string> = {
  idle: "Locked after 15 minutes without activity.",
  hidden: "Locked after 5 minutes in the background.",
  account: "Locked when the account changed.",
};

const errorText = (error: unknown) =>
  error instanceof WrongSecretError || error instanceof InvalidRecoveryKeyError ? error.message : "Something went wrong. Check your connection and try again.";

function PassphraseForm({ uid, vault, legacyCount, onForgot }: { uid: string; vault: VaultDoc; legacyCount: number | null; onForgot: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!passphrase) return;
    setBusy(true);
    setError(null);
    try {
      const key = await unlockWithPassphrase(uid, vault, passphrase);
      await openVault(uid, key, legacyCount);
    } catch (err) {
      if (!(err instanceof WrongSecretError)) console.error("Couldn't unlock the vault:", err);
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
      <PassphraseInput label="Vault passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" autoFocus />
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="sheen cursor-pointer" disabled={!passphrase || busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockKeyhole className="h-4 w-4" />}
        {busy ? "Unlocking…" : "Unlock"}
      </Button>
      <button type="button" className="cursor-pointer self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={onForgot}>
        Forgot your passphrase? Use your recovery key
      </button>
    </form>
  );
}

function RecoveryForm({ uid, legacyCount, onBack, onLostBoth }: { uid: string; legacyCount: number | null; onBack: () => void; onLostBoth: () => void }) {
  const keyId = useId();
  const [recoveryKey, setRecoveryKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = passphrasePairProblem(passphrase, confirm);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!recoveryKey || problem) return;
    setBusy(true);
    setError(null);
    try {
      const key = await recoverVault(uid, recoveryKey, passphrase);
      toast.success("Unlocked. Your new passphrase is set.");
      await openVault(uid, key, legacyCount);
    } catch (err) {
      if (!(err instanceof WrongSecretError || err instanceof InvalidRecoveryKeyError)) console.error("Couldn't recover the vault:", err);
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
      <div className="grid gap-2">
        <Label htmlFor={keyId}>Recovery key</Label>
        <Input
          id={keyId}
          value={recoveryKey}
          onChange={(e) => setRecoveryKey(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono"
          autoFocus
        />
      </div>
      <p className="text-sm text-muted-foreground">Then choose a new passphrase. Your passwords stay as they are.</p>
      <NewPassphraseFields passphrase={passphrase} confirm={confirm} onPassphrase={setPassphrase} onConfirm={setConfirm} />
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="sheen cursor-pointer" disabled={!recoveryKey || !!problem || busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        Unlock and set new passphrase
      </Button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" className="cursor-pointer text-muted-foreground hover:text-foreground" onClick={onBack}>
          Back to passphrase
        </button>
        <button type="button" className="cursor-pointer text-muted-foreground hover:text-destructive" onClick={onLostBoth}>
          Lost both?
        </button>
      </div>
    </form>
  );
}

function EraseForm({ uid, onBack }: { uid: string; onBack: () => void }) {
  const inputId = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmed = typed.trim() === ERASE_CONFIRMATION;

  const handleErase = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!confirmed) return;
    setBusy(true);
    try {
      await eraseVault(uid);
      toast.success("Your password vault was erased. You can set up a new one.");
    } catch (error) {
      console.error("Couldn't erase the vault:", error);
      toast.error("Couldn't erase the vault. Please try again.");
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={handleErase}>
      <p className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-4 py-3 text-sm">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
        <span>
          {NO_WAY_BACK} The only way forward is to erase this vault, with every password in it, and start a new one. This can't be undone.
        </span>
      </p>
      <div className="grid gap-2">
        <Label htmlFor={inputId}>
          Type <span className="font-mono font-semibold">{ERASE_CONFIRMATION}</span> to confirm
        </Label>
        <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" />
      </div>
      <Button type="submit" variant="destructive" className="cursor-pointer" disabled={!confirmed || busy}>
        <Trash2 className="h-4 w-4" />
        Erase vault and passwords
      </Button>
      <button type="button" className="cursor-pointer self-center text-sm text-muted-foreground hover:text-foreground" onClick={onBack}>
        Cancel
      </button>
    </form>
  );
}

/** The vault exists and is locked: unlock with the passphrase, or the recovery key, or (last resort) erase it. */
export default function VaultUnlock({ uid, vault, legacyCount }: { uid: string; vault: VaultDoc; legacyCount: number | null }) {
  const [mode, setMode] = useState<Mode>("passphrase");
  const reason = useVaultLockReason();
  const title = mode === "passphrase" ? "Vault locked" : mode === "recovery" ? "Use your recovery key" : "Erase your vault";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ to: "/", label: "Family" }}
        kicker="Password vault"
        title={title}
        meta={mode === "passphrase" && reason && LOCK_REASONS[reason] ? LOCK_REASONS[reason] : undefined}
      />
      <div className="panel mx-auto w-full max-w-md rounded-[2rem] p-6">
        {mode === "passphrase" && <PassphraseForm uid={uid} vault={vault} legacyCount={legacyCount} onForgot={() => setMode("recovery")} />}
        {mode === "recovery" && <RecoveryForm uid={uid} legacyCount={legacyCount} onBack={() => setMode("passphrase")} onLostBoth={() => setMode("erase")} />}
        {mode === "erase" && <EraseForm uid={uid} onBack={() => setMode("passphrase")} />}
      </div>
    </div>
  );
}
