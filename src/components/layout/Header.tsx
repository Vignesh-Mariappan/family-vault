import { memo } from "react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@radix-ui/react-avatar";
import { VaultMark, Wordmark } from "@/components/brand/VaultMark";
import { useAuthUser } from "@/hooks/useAuth";
import { useUserProfile } from "@/hooks/useFamily";
import { ThemeToggle } from "./ThemeToggle";

const initials = (name: string | undefined) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

function Header() {
  const uid = useAuthUser()?.uid;
  const profile = useUserProfile(uid);

  return (
    <header className="safe-top pr-safe-0 pl-safe-0 sticky top-0 z-40 border-b border-transparent bg-background/70 backdrop-blur-xl supports-[backdrop-filter]:bg-background/55">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link to="/" aria-label="FamilyVault home" className="group flex items-center gap-2.5 rounded-2xl outline-none focus-visible:ring-4 focus-visible:ring-signal/20">
          <VaultMark className="h-9 w-9 transition-transform duration-500 group-hover:rotate-[30deg]" />
          <Wordmark className="text-[1.05rem]" />
        </Link>

        <div className="flex items-center gap-2.5">
          <ThemeToggle />
          <Link
            to="/profile"
            aria-label="Your profile"
            className="relative rounded-full p-[2px] bg-[conic-gradient(from_140deg,var(--primary),transparent_40%,var(--ember),transparent_80%,var(--primary))] outline-none focus-visible:ring-4 focus-visible:ring-signal/20"
          >
            <Avatar className="grid h-9 w-9 place-items-center overflow-hidden rounded-full bg-surface-2 border-2 border-background">
              {profile?.photoURL && <AvatarImage src={profile.photoURL} alt="" className="h-full w-full object-cover" />}
              <AvatarFallback className="text-xs font-semibold">{initials(profile?.displayName)}</AvatarFallback>
            </Avatar>
          </Link>
        </div>
      </div>
    </header>
  );
}

export default memo(Header);
