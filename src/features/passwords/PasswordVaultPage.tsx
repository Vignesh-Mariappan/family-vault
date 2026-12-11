import { LockKeyhole } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { useAuthUser } from "@/hooks/useAuth";
import { useRouteVault } from "@/hooks/useRouteVault";
import HouseholdPasswords from "./HouseholdPasswords";
import PasswordVaultSkeleton from "./PasswordVaultSkeleton";
import PersonalVault from "./vault/PersonalVault";

/**
 * /password-vault/:memberid. Your own vault (vaults/{uid}, encrypted with
 * your passphrase), or the Household's shared list. Another member's vault
 * is private: nothing of it is requested.
 */
export default function PasswordVaultPage() {
  const uid = useAuthUser()?.uid;
  const { owner, isHousehold, routeId } = useRouteVault();

  if (isHousehold) return owner ? <HouseholdPasswords owner={owner} /> : <PasswordVaultSkeleton />;
  if (uid && routeId === uid) return <PersonalVault uid={uid} />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader back={{ to: "/", label: "Family" }} kicker="Password vault" title="Private" />
      <div className="flex flex-col items-center justify-center">
        <InfoComponent
          title="Passwords are private"
          description="Each member's passwords are encrypted with their own passphrase. Only they can open them. Share logins the family needs in the Household."
          action={<LockKeyhole className="h-5 w-5 text-muted-foreground" aria-hidden />}
        />
      </div>
    </div>
  );
}
