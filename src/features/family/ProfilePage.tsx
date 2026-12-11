import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { InstallAppCard } from "@/features/pwa/InstallAppCard";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyMembers } from "@/hooks/useFamily";
import { logout } from "@/services/auth.service";
import FamilyMembersData from "./FamilyMembersData";
import FamilyName from "./FamilyName";
import FamilyStorage from "./FamilyStorage";
import InviteMemberForm from "./InviteMemberForm";
import Nickname from "./Nickname";
import ProfileSkeleton from "./ProfileSkeleton";
import VaultMembership from "./VaultMembership";
import { UserRole } from "@/types";

const initials = (name: string | undefined) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

/** One settings block: kicker title, optional description, content. */
function Panel({ title, description, children, delay }: { title: string; description?: string; children: React.ReactNode; delay: number }) {
  return (
    <section className="panel flex flex-col gap-4 p-5 sm:p-6 animate-rise" style={{ animationDelay: `${delay}ms` }}>
      <div>
        <h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export default function ProfilePage() {
  const uid = useAuthUser()?.uid;
  const { profiles, loading, error } = useFamilyMembers();
  const user = profiles.find((p) => p.uid === uid);
  // Only an Admin manages invites (Firestore rules enforce it too).
  const isAdmin = user?.role === UserRole.Admin;

  if (loading) return <ProfileSkeleton />;
  if (error) return <div className="py-16 text-center text-muted-foreground">Error loading profile</div>;

  return (
    <div className="flex flex-col gap-6">
      {/* Identity card */}
      <section className="relative overflow-hidden rounded-[2rem] border bg-card p-6 shadow-[var(--shadow-lift)] sm:p-8">
        <div className="pointer-events-none absolute -left-20 -top-24 h-64 w-64 rounded-full bg-primary/20 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-4 sm:gap-5">
          <div className="rounded-[1.75rem] bg-[conic-gradient(from_140deg,var(--primary),transparent_35%,var(--ember),transparent_75%,var(--primary))] p-[3px]">
            {user?.photoURL ? (
              <img src={user.photoURL} alt={`${user.displayName}'s profile`} width="88" height="88" className="h-16 w-16 rounded-[1.4rem] sm:h-22 sm:w-22 sm:rounded-[1.6rem] border-4 border-card object-cover" />
            ) : (
              <span className="grid h-16 w-16 place-items-center rounded-[1.4rem] sm:h-22 sm:w-22 sm:rounded-[1.6rem] border-4 border-card bg-surface-2 font-display text-xl font-semibold sm:text-2xl">
                {initials(user?.displayName)}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="kicker flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" /> {user?.role ?? "Member"}
            </p>
            <h1 className="display mt-1 break-words text-[clamp(1.75rem,6vw,2.5rem)] font-semibold">{user?.displayName ?? ""}</h1>
          </div>
        </div>
        <div className="relative mt-6 border-t pt-5">
          <Nickname uid={uid} nickname={user?.nickName ?? ""} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Appearance" description="Dark is the default. Your choice is remembered on this device." delay={60}>
          <div className="flex items-center justify-between rounded-3xl bg-secondary/60 px-4 py-3">
            <span className="text-sm font-medium">Dark theme</span>
            <ThemeToggle />
          </div>
        </Panel>
        <Panel title="Get the app" description="Install FamilyVault on your home screen for a full-screen, app-like experience." delay={100}>
          <InstallAppCard />
        </Panel>
      </div>

      <Panel
        title="Your family"
        description={isAdmin ? "Everyone in the family sees this name. Only Admins can change it." : "Admins choose the family's name."}
        delay={120}
      >
        <FamilyName familyId={user?.familyId} members={profiles} isAdmin={isAdmin} />
      </Panel>

      <Panel title="Family storage" description="Everything the family keeps: each member's vault and the Household." delay={130}>
        <FamilyStorage members={profiles} />
      </Panel>

      {isAdmin && (
        <Panel title="Invite family" description="We email them a link. They join your vault the first time they sign in with Google using this address." delay={140}>
          <InviteMemberForm familyId={user?.familyId} />
        </Panel>
      )}

      <FamilyMembersData members={profiles} isAdmin={isAdmin} />

      {user && <VaultMembership user={user} members={profiles} />}

      <div className="flex justify-center pt-2 animate-rise" style={{ animationDelay: "280ms" }}>
        <Button className="cursor-pointer" variant="destructive" size="lg" onClick={logout}>
          <LogOut className="h-4 w-4" />
          Logout
        </Button>
      </div>
    </div>
  );
}
