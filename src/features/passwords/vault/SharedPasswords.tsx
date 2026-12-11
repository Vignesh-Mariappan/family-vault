import { memo, useCallback, useMemo, useState } from "react";
import { Check, Copy, House, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFamilyId, useUserProfile } from "@/hooks/useFamily";
import { useHouseholdPasswords } from "@/hooks/useVault";
import { pluralize } from "@/lib/format";
import { copyHouseholdPasswords, retireHouseholdPasswords } from "@/services/passwords.service";
import { UserRole, type PasswordType, type VaultEntry } from "@/types";
import { SiteMonogram } from "../siteMonogram";

const failed = (error: unknown) => {
  console.error("Couldn't copy the Household's passwords:", error);
  toast.error(error instanceof Error && error.name === "LegacyMigrationError" ? error.message : "Couldn't copy. Check your connection and try again.");
};

const SharedRow = memo(function SharedRow({
  login,
  copied,
  busy,
  onCopy,
}: {
  login: PasswordType;
  copied: boolean;
  busy: boolean;
  onCopy: (id: string) => void;
}) {
  return (
    <li className="flex items-center gap-3 rounded-3xl bg-surface p-2.5 pr-3">
      <SiteMonogram site={login.website} className="h-10 w-10 text-base" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{login.website}</span>
        <span className="block truncate text-xs text-muted-foreground">{login.username}</span>
      </span>
      {copied ? (
        <span className="kicker inline-flex items-center gap-1 text-signal">
          <Check className="h-3.5 w-3.5" aria-hidden /> In your vault
        </span>
      ) : (
        <Button variant="outline" size="sm" className="cursor-pointer rounded-full" disabled={busy} aria-label={`Copy ${login.website} to my vault`} onClick={() => onCopy(login.id)}>
          <Copy className="h-3.5 w-3.5" /> Copy
        </Button>
      )}
    </li>
  );
});

/**
 * The Household's old shared logins, shown inside your unlocked vault while
 * they exist: copy the ones you use. An Admin then moves the rest into their
 * own vault and removes the list.
 */
export default function SharedPasswords({ uid, dek, entries }: { uid: string; dek: CryptoKey; entries: readonly VaultEntry[] }) {
  const { familyId } = useFamilyId();
  const shared = useHouseholdPasswords(familyId);
  const isAdmin = useUserProfile(uid)?.role === UserRole.Admin;
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const inVault = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const missing = shared.filter((p) => !inVault.has(p.id)).length;

  const copy = useCallback(
    async (ids?: string[]) => {
      if (!familyId) return;
      setBusy(true);
      try {
        const n = await copyHouseholdPasswords(uid, dek, familyId, ids);
        toast.success(n ? `Copied ${pluralize(n, "login")} into your vault.` : "Already in your vault.");
      } catch (error) {
        failed(error);
      } finally {
        setBusy(false);
      }
    },
    [uid, dek, familyId]
  );
  const copyOne = useCallback((id: string) => copy([id]), [copy]);

  const retire = async () => {
    if (!familyId) return;
    setBusy(true);
    try {
      const n = await retireHouseholdPasswords(uid, dek, familyId);
      toast.success(`Shared passwords removed from the Household.${n ? ` ${pluralize(n, "login")} moved into your vault.` : ""}`);
      setConfirmOpen(false);
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  };

  if (!familyId || shared.length === 0) return null;

  return (
    <section aria-label="Household passwords" className="flex flex-col gap-4 rounded-[1.75rem] border border-ember/40 bg-ember/5 p-5">
      <div className="flex items-start gap-3">
        <House className="mt-0.5 h-5 w-5 shrink-0 text-ember" aria-hidden />
        <div className="flex flex-col gap-1.5 text-sm">
          <p className="font-semibold">The Household's shared passwords are going away</p>
          <p className="text-muted-foreground">
            They were stored with a key that wasn't private, so the family can't keep sharing them. Copy the ones you use into your vault: only you will be
            able to read your copy.{" "}
            {isAdmin
              ? "When everyone has copied what they need, remove them from the Household. Whatever is left moves into your vault."
              : "An Admin will remove them from the Household soon."}
          </p>
        </div>
      </div>

      <ul className="flex flex-col gap-2" aria-label="Shared logins">
        {shared.map((login) => (
          <SharedRow key={login.id} login={login} copied={inVault.has(login.id)} busy={busy} onCopy={copyOne} />
        ))}
      </ul>

      <div className="flex flex-wrap justify-end gap-2">
        {missing > 0 && (
          <Button className="cursor-pointer rounded-full" disabled={busy} onClick={() => copy()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
            Copy all to my vault
          </Button>
        )}
        {isAdmin && (
          <Popover open={confirmOpen} onOpenChange={(next) => !busy && setConfirmOpen(next)}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="cursor-pointer rounded-full" disabled={busy}>
                <Trash2 className="h-4 w-4" /> Remove from Household
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80" role="alertdialog" aria-label="Remove the shared passwords">
              <p className="mb-1 font-display text-base font-semibold">Remove the shared passwords?</p>
              <p className="mb-3 text-sm text-muted-foreground">
                Everyone loses the Household's list, for good. Anyone who hasn't copied a login will have to ask you for it: all{" "}
                {pluralize(shared.length, "login")} will be in your vault.
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setConfirmOpen(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button variant="destructive" size="sm" className="cursor-pointer" onClick={retire} disabled={busy}>
                  {busy ? "Removing…" : "Remove"}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </section>
  );
}
