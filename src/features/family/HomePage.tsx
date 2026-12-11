import { Link } from "react-router-dom";
import { ArrowUpRight, FileStack, Files, HardDrive, UsersRound } from "lucide-react";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { BUILT_IN_CATEGORIES } from "@/config/categories";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyMembers, useFamilyName, useUserProfile } from "@/hooks/useFamily";
import { useVaultStats } from "@/hooks/useVaultStats";
import { formatBytes } from "@/lib/format";
import UserCards from "./UserCards";
import UserLoading from "./UserLoading";

const greeting = (hour: number) => (hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");
const formatSize = (bytes: number) => formatBytes(bytes, bytes >= 1024 * 1024 ? 1 : 0).replace("Bytes", "B");

/** Signed-in member's headline numbers and shortcuts into their vault. */
function VaultSummary({ uid, members }: { uid: string; members: number }) {
  const profile = useUserProfile(uid);
  const stats = useVaultStats(uid);
  const firstName = profile?.displayName?.split(/\s+/)[0] ?? "";
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  return (
    <section aria-label="Your vault" className="relative overflow-hidden rounded-[2rem] border bg-card p-6 sm:p-8 shadow-[var(--shadow-lift)]">
      {/* Signal glow + dial arc in the corner. */}
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl" aria-hidden />
      <svg className="pointer-events-none absolute -right-24 -top-16 h-72 w-72 text-foreground/[0.045] animate-spin-slower" viewBox="0 0 200 200" aria-hidden>
        <circle cx="100" cy="100" r="92" fill="none" stroke="currentColor" strokeWidth="14" strokeDasharray="2 6" />
      </svg>

      <div className="relative flex flex-col gap-6">
        <div>
          <p className="kicker">{today}</p>
          <p className="display mt-2 text-[clamp(1.9rem,6vw,3rem)] font-semibold">
            {greeting(new Date().getHours())}
            {firstName && <span className="text-muted-foreground">, {firstName}</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
          <div>
            <p className="kicker flex items-center gap-1.5 whitespace-nowrap">
              <FileStack className="h-3.5 w-3.5" aria-hidden /> Documents secured
            </p>
            <AnimatedNumber value={stats.documents} className="figure block text-[clamp(3.25rem,12vw,5.5rem)] font-semibold leading-none" />
          </div>
          <dl className="grid w-full grid-cols-3 gap-2 sm:w-auto sm:gap-x-8 text-sm">
            {[
              { Icon: HardDrive, label: "Stored", value: <AnimatedNumber value={stats.bytes} format={formatSize} /> },
              // Passwords are counted only inside the vault: its record is the owner's alone.
              { Icon: Files, label: "Files", value: <AnimatedNumber value={stats.files} /> },
              { Icon: UsersRound, label: "Family", value: <AnimatedNumber value={members} /> },
            ].map(({ Icon, label, value }) => (
              <div key={label} className="flex min-w-0 flex-col rounded-2xl bg-background/40 px-3 py-2.5 sm:bg-transparent sm:p-0">
                <dt className="kicker flex items-center gap-1 !text-[0.625rem] !tracking-[0.1em]">
                  <Icon className="hidden h-3 w-3 shrink-0 sm:block" aria-hidden /> {label}
                </dt>
                <dd className="figure mt-1 whitespace-nowrap text-base font-semibold min-[400px]:text-lg sm:text-xl">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Category shortcuts: swipeable on phones. */}
        <div className="-mx-6 sm:-mx-8 overflow-x-auto no-scrollbar">
          <div className="flex w-max gap-2 px-6 sm:px-8">
            {BUILT_IN_CATEGORIES.map(({ key, label, route, Icon, hue }) => (
              <Link
                key={key}
                to={`/categories/${uid}/${route}`}
                aria-label={`Open ${label} documents`}
                style={{ "--hue": hue } as React.CSSProperties}
                className="hue-chip group inline-flex items-center gap-2 rounded-full py-2 pl-2 pr-3.5 text-sm font-medium transition-transform hover:-translate-y-0.5 outline-none focus-visible:ring-4 focus-visible:ring-signal/20"
              >
                <span className="grid h-7 w-7 place-items-center rounded-full bg-background/60">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <span className="text-foreground">{label}</span>
                <span className="figure text-xs opacity-80">{stats.byCategory[key] ?? 0}</span>
              </Link>
            ))}
            <Link
              to={`/categories/${uid}`}
              className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              All categories <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  const { profiles, loading, error } = useFamilyMembers();
  const uid = useAuthUser()?.uid;
  const { name: familyName } = useFamilyName(profiles);

  if (loading) return <UserLoading />;
  if (error) return <p className="py-16 text-center text-muted-foreground">Error loading family data</p>;

  return (
    <div className="flex flex-col gap-10">
      {uid && <VaultSummary uid={uid} members={profiles.length} />}
      <section aria-labelledby="family-heading" className="flex flex-col gap-4">
        <div className="flex items-end justify-between">
          <div>
            <p className="kicker">Shared with</p>
            <h2 id="family-heading" className="display break-words text-2xl font-semibold">
              {familyName}
            </h2>
          </div>
          <Link to="/profile" className="text-sm font-medium text-signal hover:underline underline-offset-4">
            Invite
          </Link>
        </div>
        <UserCards members={profiles} currentUserId={uid} />
      </section>
    </div>
  );
}
