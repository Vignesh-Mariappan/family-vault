import { Link } from "react-router-dom";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyId } from "@/hooks/useFamily";
import { useRouteVault } from "@/hooks/useRouteVault";
import { useHouseholdPasswords } from "@/hooks/useVault";
import { pluralize } from "@/lib/format";
import PersonalVault from "./vault/PersonalVault";

/** /password-vault/household: shared passwords are retired; send people to their own vault to copy what's left. */
function HouseholdPasswordsRetired({ uid }: { uid: string | undefined }) {
  const { familyId } = useFamilyId();
  const left = useHouseholdPasswords(familyId).length;
  return (
    <div className="flex flex-col gap-8">
      <PageHeader back={{ to: "/", label: "Family" }} kicker="Household" title="Shared passwords" />
      <div className="flex flex-col items-center justify-center">
        <InfoComponent
          title={left ? "Moving to your own vault" : "No shared passwords"}
          description={
            left
              ? `The Household's ${pluralize(left, "login")} can't stay shared: they were stored with a key that wasn't private. Open your vault to copy the ones you use.`
              : "Passwords are kept in each member's own encrypted vault. To give someone a login, tell them in person and they can save it in theirs."
          }
          action={
            uid && (
              <Link
                to={`/password-vault/${uid}`}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-4 focus-visible:ring-signal/30"
              >
                Open my vault <ArrowUpRight className="h-4 w-4" aria-hidden />
              </Link>
            )
          }
        />
      </div>
    </div>
  );
}

/**
 * /password-vault/:memberid. Your own vault (vaults/{uid}, encrypted with
 * your passphrase). Another member's vault is private: nothing of it is
 * requested. The Household no longer keeps passwords.
 */
export default function PasswordVaultPage() {
  const uid = useAuthUser()?.uid;
  const { isHousehold, routeId } = useRouteVault();

  if (isHousehold) return <HouseholdPasswordsRetired uid={uid} />;
  if (uid && routeId === uid) return <PersonalVault uid={uid} />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader back={{ to: "/", label: "Family" }} kicker="Password vault" title="Private" />
      <div className="flex flex-col items-center justify-center">
        <InfoComponent
          title="Passwords are private"
          description="Each member's passwords are encrypted with their own passphrase. Only they can open them."
          action={<LockKeyhole className="h-5 w-5 text-muted-foreground" aria-hidden />}
        />
      </div>
    </div>
  );
}
