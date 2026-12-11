import { PopoverClose } from "@radix-ui/react-popover";
import { MailPlus, RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { useFamilyDoc, useFamilyId } from "@/hooks/useFamily";
import { removeInvite, sendInviteEmail } from "@/services/family.service";
import type { UserProfile } from "@/types";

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

function MembersList({ members }: { members: readonly UserProfile[] }) {
  return (
    <section className="panel flex flex-col gap-4 p-5 sm:p-6 animate-rise" style={{ animationDelay: "180ms" }}>
      <SectionTitle title="Vault Members" count={members.length} />
      <ul className="flex flex-col gap-2">
        {members.map((member) => (
          <li key={member.uid} className="flex items-center gap-3 rounded-3xl bg-secondary/50 p-2.5 pr-4">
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
          </li>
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

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <MembersList members={members} />
      {familyId && family?.invites && <InvitesTable familyId={familyId} invites={family.invites} isAdmin={isAdmin} />}
    </div>
  );
}
