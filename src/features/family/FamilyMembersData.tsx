import { PopoverClose } from "@radix-ui/react-popover";
import { m } from "framer-motion";
import { MailPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyH4 } from "@/components/ui/TypographyH4";
import { useFamilyDoc, useFamilyId } from "@/hooks/useFamily";
import { removeInvite } from "@/services/family.service";
import type { UserProfile } from "@/types";

const TABLE_HEADS = ["Member", "Email", "Nickname"];

function MembersTable({ members }: { members: readonly UserProfile[] }) {
  return (
    <m.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.3 }}
      className="w-full max-w-4xl p-4 overflow-x-auto"
    >
      <TypographyH4 text="Vault Members" additionalClasses="text-center" />
      <Table className="w-full mt-4 border">
        <TableHeader>
          <TableRow>
            {TABLE_HEADS.map((head) => (
              <TableHead key={head} className="text-center text-semibold text-white">
                {head}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => (
            <TableRow key={member.uid}>
              <TableCell className="text-center">{member.displayName}</TableCell>
              <TableCell className="text-center">{member.email}</TableCell>
              <TableCell className="text-center">{member.nickName}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </m.div>
  );
}

function InvitesTable({ familyId, invites }: { familyId: string; invites: readonly string[] }) {
  const handleDelete = async (email: string) => {
    try {
      await removeInvite(familyId, email);
      toast.success("Invite removed successfully!");
    } catch (error) {
      console.error("Error removing invite:", error);
      toast.error("Error removing invite. Please try again.");
    }
  };

  return (
    <m.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="text-center w-full p-4">
      <TypographyH4 text="Vault Invites" />
      {invites.length === 0 ? (
        <div className="flex mt-4 flex-col items-center justify-center py-8 bg-transparent rounded-lg border border-dashed border-gray-300">
          <MailPlus className="h-8 w-8 text-muted-foreground mb-2" />
          <p className="text-muted-foreground text-base font-medium">No invitations sent yet. Invite your loved ones to join</p>
        </div>
      ) : (
        <Table className="w-full my-4 border">
          <TableBody>
            {invites.map((email) => (
              <TableRow key={email}>
                <TableCell className="flex items-center justify-between">
                  <span>{email}</span>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="Delete Invite" className="z-1">
                        <Trash2 className="w-4 h-4 text-red-500" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="p-4 shadow-md rounded-md border z-10 bg-background">
                      <div className="flex flex-col items-center gap-4">
                        <span className="text-sm text-center">Are you sure you want to remove the invitation?</span>
                        <div className="flex gap-2">
                          <Button variant="destructive" size="sm" onClick={() => handleDelete(email)}>
                            Yes
                          </Button>
                          <PopoverClose asChild>
                            <Button className="cursor-pointer" variant="outline" size="sm">
                              No
                            </Button>
                          </PopoverClose>
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </m.div>
  );
}

export default function FamilyMembersData({ members }: { members: readonly UserProfile[] }) {
  const { familyId } = useFamilyId();
  const { data: family } = useFamilyDoc();

  return (
    <>
      <MembersTable members={members} />
      {familyId && family?.invites && <InvitesTable familyId={familyId} invites={family.invites} />}
    </>
  );
}
