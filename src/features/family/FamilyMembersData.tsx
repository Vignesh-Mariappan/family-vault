import { PopoverClose } from "@radix-ui/react-popover";
import { MailPlus, RotateCw, ShieldCheck, Trash2, UserMinus } from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { useAuthUser } from "@/hooks/useAuth";
import { memberName, useFamilyDoc, useFamilyId } from "@/hooks/useFamily";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { shallowEqual } from "@/lib/structuralSharing";
import { makeAdmin, removeInvite, removeMember, sendInviteEmail } from "@/services/family.service";
import { UserRole, type UserProfile } from "@/types";
import LinkRevocationNotice from "./LinkRevocationNotice";
import { describeStored, selectStored } from "./stored";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>
      <span className="figure rounded-full bg-secondary px-2.5 py-0.5 text-xs">{count}</span>
    </div>
  );
}

function RemoveMemberButton({ member }: { member: UserProfile }) {
  const name = memberName(member) || member.email;
  const stored = useDocSelector(userPath(member.uid), selectStored, shallowEqual);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const goesWith = describeStored(stored) ? `Their ${describeStored(stored)} will go with them.` : "They haven't stored anything yet.";

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const { emailed, linksRevoked } = await removeMember(member.uid);
      toast.success(`${name} was removed from the family.${emailed ? " We've emailed them." : ""}`);
      if (!linksRevoked)
        toast.warning(`Some old file links couldn't be switched off yet, so ${name} may still open files they had links to. Finish it with "Finish switching off" below.`, {
          duration: 15_000,
        });
      // The row disappears with the next family snapshot.
    } catch (error) {
      console.error("Error removing member:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't remove the member. Please try again.");
      setRemoving(false);
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => !removing && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove ${name}`}
          title="Remove from family"
          className="shrink-0 cursor-pointer rounded-full text-destructive hover:bg-destructive hover:text-white"
        >
          <UserMinus className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" role="alertdialog" aria-label={`Remove ${name}`}>
        <p className="mb-1 font-display text-base font-semibold">Remove {name} from the family?</p>
        <p className="mb-1 text-sm">They'll be moved to their own vault and keep everything they stored. {goesWith}</p>
        <p className="mb-3 text-xs text-muted-foreground">They'll lose the Household, which stays with the family, and need a new invitation to come back.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setOpen(false)} disabled={removing}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" className="cursor-pointer" onClick={handleRemove} disabled={removing}>
            {removing ? "Removing…" : "Remove"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MakeAdminButton({ member }: { member: UserProfile }) {
  const name = memberName(member) || member.email;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const handlePromote = async () => {
    setSaving(true);
    try {
      await makeAdmin(member.uid);
      toast.success(`${name} is now an Admin.`);
      // The buttons go away with the next snapshot of their record.
    } catch (error) {
      console.error("Error making admin:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't make them an Admin. Please try again.");
      setSaving(false);
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => !saving && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Make ${name} an Admin`} title="Make Admin" className="shrink-0 cursor-pointer rounded-full">
          <ShieldCheck className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" role="alertdialog" aria-label={`Make ${name} an Admin`}>
        <p className="mb-1 font-display text-base font-semibold">Make {name} an Admin?</p>
        <p className="mb-1 text-sm">They'll be able to invite and remove members, and make others Admins, just like you.</p>
        <p className="mb-3 text-xs text-muted-foreground">Admins can't remove each other, so only they can undo this, by leaving.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button size="sm" className="cursor-pointer" onClick={handlePromote} disabled={saving}>
            {saving ? "Saving…" : "Make Admin"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const MemberRow = memo(function MemberRow({ member, canManage }: { member: UserProfile; canManage: boolean }) {
  return (
    <li className="flex items-center gap-3 rounded-3xl bg-secondary/50 p-2.5 pr-4">
      {member.photoURL ? (
        <img src={member.photoURL} alt="" className="h-10 w-10 shrink-0 rounded-2xl object-cover" />
      ) : (
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-background/70 text-sm font-semibold">
          {initials(member.displayName)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{member.displayName}</p>
        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
      </div>
      {member.nickName && <span className="hidden shrink-0 rounded-full border px-2.5 py-1 text-xs sm:inline">{member.nickName}</span>}
      <span className="kicker hidden shrink-0 sm:inline">{member.role}</span>
      {canManage && (
        <span className="flex shrink-0 items-center">
          <MakeAdminButton member={member} />
          <RemoveMemberButton member={member} />
        </span>
      )}
    </li>
  );
});

function MembersList({ members, currentUid, isAdmin }: { members: readonly UserProfile[]; currentUid: string | undefined; isAdmin: boolean }) {
  return (
    <section className="panel flex flex-col gap-4 p-5 sm:p-6 animate-rise" style={{ animationDelay: "180ms" }}>
      <SectionTitle title="Vault Members" count={members.length} />
      <ul className="flex flex-col gap-2">
        {members.map((member) => (
          // An Admin promotes or removes Members: never themselves, never another Admin (the server enforces it too).
          <MemberRow key={member.uid} member={member} canManage={isAdmin && member.uid !== currentUid && member.role !== UserRole.Admin} />
        ))}
      </ul>
    </section>
  );
}

function InvitesTable({ familyId, invites, isAdmin }: { familyId: string; invites: readonly string[]; isAdmin: boolean }) {
  const handleDelete = async (email: string) => {
    try {
      await removeInvite(familyId, email);
      toast.success("Invite removed successfully!");
    } catch (error) {
      console.error("Error removing invite:", error);
      toast.error("Error removing invite. Please try again.");
    }
  };

  const [resending, setResending] = useState<string | null>(null);
  const handleResend = async (email: string) => {
    setResending(email);
    try {
      await sendInviteEmail(email);
      toast.success(`Invitation sent again to ${email}`);
    } catch (error) {
      console.error("Error resending invite:", error);
      toast.error("Couldn't send the invitation email. Please try again later.");
    } finally {
      setResending(null);
    }
  };

  return (
    <section className="panel flex flex-col gap-4 p-5 sm:p-6 animate-rise" style={{ animationDelay: "220ms" }}>
      <SectionTitle title="Vault Invites" count={invites.length} />
      {invites.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-foreground/15 py-8 text-center">
          <MailPlus className="h-7 w-7 text-muted-foreground" />
          <p className="max-w-xs text-sm text-muted-foreground">No invitations sent yet. Invite your loved ones to join</p>
        </div>
      ) : (
        <Table>
          <TableBody>
            {invites.map((email) => (
              <TableRow key={email} className="border-foreground/[0.06] hover:bg-transparent">
                <TableCell className="flex items-center justify-between gap-3 px-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-ember shadow-[0_0_8px_var(--ember)]" aria-hidden />
                    <span className="truncate">{email}</span>
                    <span className="kicker hidden sm:inline">pending</span>
                  </span>
                  {isAdmin && (
                    <span className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Resend Invite"
                        title="Resend invitation email"
                        className="cursor-pointer rounded-full"
                        disabled={resending === email}
                        onClick={() => handleResend(email)}
                      >
                        <RotateCw className={resending === email ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
                      </Button>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Delete Invite" className="cursor-pointer rounded-full text-destructive hover:bg-destructive hover:text-white">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-64">
                          <div className="flex flex-col items-center gap-4">
                            <span className="text-center text-sm">Are you sure you want to remove the invitation?</span>
                            <div className="flex gap-2">
                              <PopoverClose asChild>
                                <Button className="cursor-pointer" variant="ghost" size="sm">
                                  No
                                </Button>
                              </PopoverClose>
                              <Button variant="destructive" size="sm" className="cursor-pointer" onClick={() => handleDelete(email)}>
                                Yes
                              </Button>
                            </div>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

export default function FamilyMembersData({ members, isAdmin }: { members: readonly UserProfile[]; isAdmin: boolean }) {
  const { familyId } = useFamilyId();
  const { data: family } = useFamilyDoc();
  const currentUid = useAuthUser()?.uid;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      {isAdmin && family?.linkRevocation && <LinkRevocationNotice />}
      <MembersList members={members} currentUid={currentUid} isAdmin={isAdmin} />
      {familyId && family?.invites && <InvitesTable familyId={familyId} invites={family.invites} isAdmin={isAdmin} />}
    </div>
  );
}
