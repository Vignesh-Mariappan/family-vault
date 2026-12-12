import { DoorOpen, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { shallowEqual } from "@/lib/structuralSharing";
import { householdOwner, vaultPath } from "@/lib/vault";
import { deleteVault, leaveFamily } from "@/services/family.service";
import { UserRole, type UserProfile } from "@/types";
import { describeStored, selectStored } from "./stored";

/** What to type to confirm deleting the vault. */
export const DELETE_CONFIRMATION = "DELETE";

function LeaveFamilyButton({ stored, blockedReason }: { stored: string; blockedReason: string | null }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const handleLeave = async () => {
    setLeaving(true);
    try {
      const { linksRevoked } = await leaveFamily();
      toast.success("You left the family. Everything you stored is here, in your own vault.", { duration: 10_000 });
      if (!linksRevoked)
        toast.warning("Some old file links couldn't be switched off yet. An Admin of your old family can finish it from their Profile.", { duration: 15_000 });
      navigate("/", { replace: true });
    } catch (error) {
      console.error("Error leaving the family:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't leave the family. Please try again.");
      setLeaving(false);
      setOpen(false);
    }
  };

  if (blockedReason)
    return (
      <div className="flex flex-col gap-2">
        <Button variant="outline" className="cursor-pointer self-start rounded-full" disabled>
          <DoorOpen className="h-4 w-4" /> Leave family
        </Button>
        <p className="text-sm text-muted-foreground">{blockedReason}</p>
      </div>
    );

  return (
    <Popover open={open} onOpenChange={(next) => !leaving && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="cursor-pointer self-start rounded-full">
          <DoorOpen className="h-4 w-4" /> Leave family
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80" role="alertdialog" aria-label="Leave the family">
        <p className="mb-1 font-display text-base font-semibold">Leave the family?</p>
        <p className="mb-1 text-sm">
          You'll move to your own vault and keep {stored ? `your ${stored}` : "everything you store"}. You won't see the family's documents, passwords or Household any more: the Household stays with the family.
        </p>
        <p className="mb-3 text-xs text-muted-foreground">To come back you'll need a new invitation from an Admin.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setOpen(false)} disabled={leaving}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" className="cursor-pointer" onClick={handleLeave} disabled={leaving}>
            {leaving ? "Leaving…" : "Leave"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** "Your 2 documents and the Household's 1 password", or "" for nothing. */
const deletedContent = (own: string, household: string) => {
  const text = [own && `your ${own}`, household && `the Household's ${household}`].filter(Boolean).join(" and ");
  return text && text[0].toUpperCase() + text.slice(1);
};

function DeleteVaultButton({ stored }: { stored: string }) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const confirmed = typed.trim() === DELETE_CONFIRMATION;

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!confirmed) return;
    setDeleting(true);
    try {
      await deleteVault();
      toast.success("Your vault was deleted.");
      // Signed out: the router takes them to the login page.
    } catch (error) {
      console.error("Error deleting the vault:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't delete the vault. Please try again.");
      setDeleting(false);
    }
  };

  const onOpenChange = (next: boolean) => {
    if (deleting) return;
    setOpen(next);
    if (!next) setTyped("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="destructive" className="cursor-pointer self-start rounded-full">
          <Trash2 className="h-4 w-4" /> Delete vault
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">Delete your vault for good?</DialogTitle>
          <DialogDescription>
            {stored ? `${stored} will be deleted, with every file.` : "Your vault is empty."} Your account is deleted too. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleDelete} className="flex flex-col gap-4">
          {stored && <p className="text-sm text-muted-foreground">Download anything you want to keep first.</p>}
          <div className="flex flex-col gap-2">
            <label htmlFor={inputId} className="text-sm">
              Type <span className="figure font-semibold">{DELETE_CONFIRMATION}</span> to confirm
            </label>
            <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" disabled={deleting} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" className="cursor-pointer" onClick={() => onOpenChange(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" className="cursor-pointer" disabled={!confirmed || deleting}>
              {deleting ? "Deleting…" : "Delete forever"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Leave the family (to a vault of your own), or, alone in it, delete the
 * vault. The server (api/membership.ts) checks the same conditions.
 */
export default function VaultMembership({ user, members }: { user: UserProfile; members: readonly UserProfile[] }) {
  const others = members.filter((m) => m.uid !== user.uid);
  const alone = others.length === 0;
  const own = describeStored(useDocSelector(userPath(user.uid), selectStored, shallowEqual));
  // The Household only matters (and is only read) when deleting the vault would take it too.
  const householdPath = alone && user.familyId ? vaultPath(householdOwner(user.familyId)) : null;
  const household = describeStored(useDocSelector(householdPath, selectStored, shallowEqual));
  const lastAdmin = user.role === UserRole.Admin && !others.some((m) => m.role === UserRole.Admin);

  return (
    <section className="panel flex flex-col gap-4 p-5 sm:p-6 animate-rise" style={{ animationDelay: "240ms" }}>
      <div>
        <h2 className="font-display text-lg font-semibold tracking-tight">{alone ? "Delete vault" : "Leave family"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {alone
            ? "You're the only one in this vault. Deleting it removes everything you stored, the Household and your account."
            : "Move to a vault of your own. What you stored goes with you."}
        </p>
      </div>
      {alone ? (
        <DeleteVaultButton stored={deletedContent(own, household)} />
      ) : (
        <LeaveFamilyButton stored={own} blockedReason={lastAdmin ? "You're the only Admin. Make someone else an Admin first." : null} />
      )}
    </section>
  );
}
