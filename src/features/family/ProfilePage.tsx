import { m } from "framer-motion";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TypographyH2 } from "@/components/ui/TypographyH2";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyMembers } from "@/hooks/useFamily";
import useScrollToTop from "@/hooks/useScrollToTop";
import { logout } from "@/services/auth.service";
import FamilyMembersData from "./FamilyMembersData";
import InviteMemberForm from "./InviteMemberForm";
import Nickname from "./Nickname";
import ProfileSkeleton from "./ProfileSkeleton";

/** Sections fade up one after another. */
const section = (delay: number) => ({
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { delay },
});

export default function ProfilePage() {
  const uid = useAuthUser()?.uid;
  const { profiles, loading, error } = useFamilyMembers();
  const user = profiles.find((p) => p.uid === uid);

  useScrollToTop();

  if (loading) return <ProfileSkeleton />;
  if (error) return <div>Error loading profile</div>;

  return (
    <m.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className="flex flex-col items-center gap-10 my-8 p-4"
    >
      {user?.photoURL && (
        <m.img
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 20, delay: 0.2 }}
          src={user.photoURL}
          alt={`${user.displayName}'s profile`}
          width="100"
          height="100"
          className="rounded-md"
        />
      )}
      <m.div {...section(0.3)}>
        <TypographyH2 text={user?.displayName ?? ""} />
      </m.div>
      <m.div {...section(0.4)} className="w-full flex flex-col items-center">
        <Nickname uid={uid} nickname={user?.nickName ?? ""} />
      </m.div>
      <m.div {...section(0.5)} className="w-full max-w-md">
        <InviteMemberForm familyId={user?.familyId} />
      </m.div>
      <m.div {...section(0.6)} className="w-full flex flex-col justify-center items-center">
        <FamilyMembersData members={profiles} />
      </m.div>
      <m.div {...section(0.8)}>
        <Button className="cursor-pointer" variant="destructive" onClick={logout}>
          Logout
          <LogOut className="h-4 w-4" />
        </Button>
      </m.div>
    </m.div>
  );
}
