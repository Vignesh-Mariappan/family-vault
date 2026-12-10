import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { m } from "framer-motion";
import { ChevronLeft, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InfoComponent } from "@/components/ui/InfoComponent";
import { TypographyH4 } from "@/components/ui/TypographyH4";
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
  const navigate = useNavigate();

  useEffect(() => {
    if (error) toast.error("Error fetching the password list. Please try again.");
  }, [error]);

  if (loading) return <PasswordVaultSkeleton />;

  return (
    <div className="px-4 flex flex-col gap-4">
      <Button variant="default" onClick={() => navigate("/")} className="self-start cursor-pointer">
        <ChevronLeft className="h-4 w-4" />
        Back to Home
      </Button>
      <m.header
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
        className="flex justify-between items-center"
      >
        <div className="flex items-center gap-4">
          <div className="p-3 bg-muted rounded-md">
            <KeyRound className="h-3 w-3 sm:h-6 sm:w-6" />
          </div>
          <div className="flex flex-col">
            <TypographyH4 text="Password Vault" />
            <p className="hidden sm:inline-flex text-sm text-muted-foreground">Manage your passwords securely</p>
          </div>
        </div>
        <AddPasswordDrawer />
      </m.header>

      {passwords.length === 0 ? (
        <div className="flex flex-col items-center justify-center mt-12">
          <InfoComponent title="No Passwords Saved" description="Add your first password to get started." />
        </div>
      ) : (
        <PasswordList passwords={passwords} />
      )}
    </div>
  );
}
