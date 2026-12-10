import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { pluralize } from "@/lib/format";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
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
  const { memberid } = useParams<{ memberid: string }>();
  const { passwords, loading, error } = useDocSelector(userPath(memberid), selectPasswords, shallowEqual);

  useEffect(() => {
    if (error) toast.error("Error fetching the password list. Please try again.");
  }, [error]);

  if (loading) return <PasswordVaultSkeleton />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        back={{ to: "/", label: "Family" }}
        kicker="Password vault"
        title="Passwords"
        meta={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-signal" aria-hidden />
            {pluralize(passwords.length, "login")} · revealed only on tap
          </span>
        }
        actions={<AddPasswordDrawer />}
      />

      {passwords.length === 0 ? (
        <div className="flex flex-col items-center justify-center">
          <InfoComponent title="No Passwords Saved" description="Add your first password to get started." />
        </div>
      ) : (
        <PasswordList passwords={passwords} />
      )}
    </div>
  );
}
