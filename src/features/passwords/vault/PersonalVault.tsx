import { useCallback, useEffect } from "react";
import { Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { PageHeader } from "@/components/layout/PageHeader";
import { lockVault, useDecryptedEntries, useLegacyPasswordCount, usePasswordVault, useVaultKey } from "@/hooks/useVault";
import { pluralize } from "@/lib/format";
import { addVaultEntry, deleteVaultEntry, dismissLegacyNotice, type PasswordInput } from "@/services/passwords.service";
import type { VaultDoc } from "@/types";
import AddPasswordDrawer from "../AddPasswordDrawer";
import PasswordList from "../PasswordList";
import PasswordVaultSkeleton from "../PasswordVaultSkeleton";
import ChangePassphraseDialog from "./ChangePassphraseDialog";
import SharedPasswords from "./SharedPasswords";
import VaultSetup from "./VaultSetup";
import VaultUnlock from "./VaultUnlock";

const NO_ENTRIES: VaultDoc["entries"] = [];

/** Shown once after the move from the old storage: the old key was public. */
function LegacyNotice({ uid }: { uid: string }) {
  const dismiss = async () => {
    try {
      await dismissLegacyNotice(uid);
    } catch (error) {
      console.error("Couldn't dismiss the notice:", error);
    }
  };
  return (
    <section role="status" className="flex flex-col gap-3 rounded-[1.75rem] border border-ember/40 bg-ember/10 p-5 sm:flex-row sm:items-start">
      <ShieldAlert className="h-5 w-5 shrink-0 text-ember" aria-hidden />
      <div className="flex flex-1 flex-col gap-1.5 text-sm">
        <p className="font-semibold">Change your important passwords</p>
        <p className="text-muted-foreground">
          Your saved passwords are now encrypted with your own key. Before today they were protected by a key that was public, so anyone determined could
          have read them. On the sites that matter most (email, banking, anything with money or ID), change the password and update it here.
        </p>
      </div>
      <Button variant="outline" size="sm" className="cursor-pointer self-end rounded-full sm:self-start" onClick={dismiss}>
        Got it
      </Button>
    </section>
  );
}

function UnlockedVault({ uid, vault, dek }: { uid: string; vault: VaultDoc; dek: CryptoKey }) {
  const items = useDecryptedEntries(uid, dek, vault.entries);
  const save = useCallback((input: PasswordInput) => addVaultEntry(uid, dek, input), [uid, dek]);
  const remove = useCallback((id: string) => deleteVaultEntry(uid, id), [uid]);
  const count = vault.entries?.length ?? 0;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ to: "/", label: "Family" }}
        kicker="Password vault"
        title="Passwords"
        meta={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-signal" aria-hidden />
            {pluralize(count, "login")} · encrypted with your passphrase
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <ChangePassphraseDialog uid={uid} />
            <Button variant="outline" className="cursor-pointer rounded-full" onClick={() => lockVault("manual")}>
              <Lock className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Lock now</span>
            </Button>
            <AddPasswordDrawer onSave={save} />
          </div>
        }
      />

      {vault.legacyNotice && <LegacyNotice uid={uid} />}
      <SharedPasswords uid={uid} dek={dek} entries={vault.entries ?? NO_ENTRIES} />

      {count === 0 ? (
        <div className="flex flex-col items-center justify-center">
          <InfoComponent title="No Passwords Saved" description="Add your first password to get started. Only you can read what you save here." />
        </div>
      ) : items ? (
        <PasswordList passwords={items} onDelete={remove} />
      ) : (
        <PasswordVaultSkeleton />
      )}
    </div>
  );
}

/** The signed-in member's own vault: set up, locked, or open. */
export default function PersonalVault({ uid }: { uid: string }) {
  const { vault, loading, error } = usePasswordVault(uid);
  const legacyCount = useLegacyPasswordCount(uid);
  const key = useVaultKey(uid);

  useEffect(() => {
    if (error) toast.error("Error fetching your password vault. Please try again.");
  }, [error]);

  if (loading) return <PasswordVaultSkeleton />;
  if (error) return <InfoComponent title="Couldn't open your vault" description="Check your connection and try again." />;
  if (!vault) return <VaultSetup uid={uid} legacyCount={legacyCount} />;
  if (!key) return <VaultUnlock uid={uid} vault={vault} legacyCount={legacyCount} />;
  return <UnlockedVault uid={uid} vault={vault} dek={key} />;
}
