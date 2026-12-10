import { memo } from "react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@radix-ui/react-avatar";
import { FaVault } from "react-icons/fa6";
import { TypographyH4 } from "@/components/ui/TypographyH4";
import { useAuthUser } from "@/hooks/useAuth";
import { useUserProfile } from "@/hooks/useFamily";

function Header() {
  const uid = useAuthUser()?.uid;
  const profile = useUserProfile(uid);

  return (
    <header className="flex justify-between items-center p-4">
      <div className="flex items-center">
        <Link to="/" aria-label="FamilyVault home">
          <FaVault className="h-8 w-8 text-primary" />
        </Link>
      </div>

      <TypographyH4 text="FamilyVault" additionalClasses="text-white max-[500px]:hidden" />

      <div className="flex gap-4 items-center justify-center">
        <div className="flex items-center h-10 w-10 gap-4">
          <Link to="/profile" aria-label="Your profile">
            <Avatar className="rounded-full cursor-pointer">
              {profile?.photoURL && <AvatarImage src={profile.photoURL} className="h-full w-full rounded-full" />}
              <AvatarFallback>{profile?.displayName?.slice(0, 2)}</AvatarFallback>
            </Avatar>
          </Link>
        </div>
      </div>
    </header>
  );
}

export default memo(Header);
