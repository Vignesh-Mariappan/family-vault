import { useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { pluralize } from "@/lib/format";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import { useRouteVault } from "@/hooks/useRouteVault";
import { vaultPath } from "@/lib/vault";
import { shallowEqual } from "@/lib/structuralSharing";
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

export default function PasswordVaultPage() {
  const { owner, isHousehold, canModify } = useRouteVault();
  const { passwords, loading, error } = useDocSelector(vaultPath(owner), selectPasswords, shallowEqual);

  useEffect(() => {
    if (error) toast.error("Error fetching the password list. Please try again.");
  }, [error]);

  if (loading || !owner) return <PasswordVaultSkeleton />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ to: "/", label: "Family" }}
        kicker={isHousehold ? "Shared by the family" : "Password vault"}
        title={isHousehold ? "Household passwords" : "Passwords"}
        meta={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-signal" aria-hidden />
            {pluralize(passwords.length, "login")} · revealed only on tap
          </span>
        }
        actions={canModify && <AddPasswordDrawer owner={owner} />}
      />

      {passwords.length === 0 ? (
        <div className="flex flex-col items-center justify-center">
          <InfoComponent
            title="No Passwords Saved"
            description={isHousehold ? "Logins the whole family uses: Wi-Fi, streaming, utilities. Anyone in the family can add or change them." : "Add your first password to get started."}
          />
        </div>
      ) : (
        <PasswordList passwords={passwords} owner={canModify ? owner : null} />
      )}
    </div>
  );
}
