import { useCallback, useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import type { LoginItem } from "@/hooks/useVault";
import { pluralize } from "@/lib/format";
import { shallowEqual } from "@/lib/structuralSharing";
import { vaultPath, type VaultOwner } from "@/lib/vault";
import { addHouseholdPassword, deleteHouseholdPassword, type PasswordInput } from "@/services/passwords.service";
import type { PasswordType, UserDoc } from "@/types";
import AddPasswordDrawer from "./AddPasswordDrawer";
import PasswordList from "./PasswordList";
import PasswordVaultSkeleton from "./PasswordVaultSkeleton";

const EMPTY: PasswordType[] = [];

const selectPasswords = (s: { status: string; data: UserDoc | null; error: Error | null }) => ({
  passwords: s.data?.passwords ?? EMPTY,
  loading: s.status === "loading",
  error: s.error,
});

const toIso = (value: PasswordType["updatedAt"]) => {
  const date = value instanceof Date ? value : new Date(value.seconds * 1000);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};

/**
 * The Household's shared logins. Still on the legacy public key
 * (lib/legacyCrypto.ts, loaded only here): a shared vault needs a key the
 * whole family can open, which doesn't exist yet. PLAN.md, section 2.
 */
export default function HouseholdPasswords({ owner }: { owner: VaultOwner }) {
  const { passwords, loading, error } = useDocSelector(vaultPath(owner), selectPasswords, shallowEqual);
  const [items, setItems] = useState<LoginItem[] | null>(null);

  useEffect(() => {
    if (error) toast.error("Error fetching the password list. Please try again.");
  }, [error]);

  useEffect(() => {
    let cancelled = false;
    import("@/lib/legacyCrypto").then(({ decryptPassword }) => {
      if (cancelled) return;
      setItems(
        passwords.map((p) => ({ id: p.id, website: p.website, username: p.username, password: decryptPassword(p.password), notes: p.notes, updatedAt: toIso(p.updatedAt) }))
      );
    });
    return () => {
      cancelled = true;
    };
  }, [passwords]);

  const save = useCallback((input: PasswordInput) => addHouseholdPassword(owner, input), [owner]);
  const remove = useCallback((id: string) => deleteHouseholdPassword(owner, id), [owner]);

  if (loading || !items) return <PasswordVaultSkeleton />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ to: "/", label: "Family" }}
        kicker="Shared by the family"
        title="Household passwords"
        meta={
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-ember" aria-hidden />
            {pluralize(passwords.length, "login")} · not end-to-end encrypted yet
          </span>
        }
        actions={<AddPasswordDrawer onSave={save} />}
      />

      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center">
          <InfoComponent
            title="No Passwords Saved"
            description="Logins the whole family uses: Wi-Fi, streaming, utilities. Anyone in the family can add or change them. Keep banking and email logins in your own vault."
          />
        </div>
      ) : (
        <PasswordList passwords={items} onDelete={remove} />
      )}
    </div>
  );
}
