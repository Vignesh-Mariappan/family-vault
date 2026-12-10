import { memo } from "react";
import { Link } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@radix-ui/react-avatar";
import { ArrowUpRight, KeyRound } from "lucide-react";
import { memberName } from "@/hooks/useFamily";
import { useVaultStats } from "@/hooks/useVaultStats";
import { pluralize } from "@/lib/format";
import type { UserProfile } from "@/types";

interface UserCardProps {
  member: UserProfile;
  /** Position in the list: cards rise one after another. */
  index: number;
  isCurrentUser: boolean;
}

/** One hue per member, in family order, so neighbours never share a colour. */
const MEMBER_HUES = [124, 255, 30, 330, 190, 80];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

function UserCard({ member, index, isCurrentUser }: UserCardProps) {
  const name = memberName(member);
  const linkState = { userDisplayName: name };
  const stats = useVaultStats(member.uid);

  return (
    <article
      style={{ "--hue": MEMBER_HUES[index % MEMBER_HUES.length], animationDelay: `${index * 80}ms` } as React.CSSProperties}
      className="hue-tile group relative flex flex-col gap-5 overflow-hidden rounded-[1.75rem] p-5 animate-rise"
    >
      <div className="flex items-start gap-4">
        <div className="relative">
          <Avatar className="grid h-14 w-14 place-items-center overflow-hidden rounded-2xl bg-background/50 border border-foreground/10">
            {member.photoURL && <AvatarImage className="h-full w-full object-cover" src={member.photoURL} alt="" />}
            <AvatarFallback className="hue-ink font-display text-lg font-semibold">{initials(member.displayName || name)}</AvatarFallback>
          </Avatar>
          {isCurrentUser && (
            <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground">
              You
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-lg font-semibold tracking-tight">{name}</h3>
          <p className="truncate text-xs text-muted-foreground">{member.email}</p>
          <p className="kicker mt-1.5 hue-ink">{member.role}</p>
        </div>
        <div className="text-right">
          <p className="figure text-2xl font-semibold leading-none">{stats.documents}</p>
          <p className="kicker mt-1">{stats.documents === 1 ? "doc" : "docs"}</p>
        </div>
      </div>

      <div className="flex gap-2">
        <Link
          to={`/categories/${member.uid}/`}
          state={linkState}
          className="group/link flex h-11 flex-1 items-center justify-between rounded-full bg-foreground pl-4 pr-1.5 text-sm font-semibold text-background transition-transform active:scale-[0.98] outline-none focus-visible:ring-4 focus-visible:ring-signal/30"
        >
          Document Vault
          <span className="grid h-8 w-8 place-items-center rounded-full bg-primary text-primary-foreground transition-transform group-hover/link:rotate-45">
            <ArrowUpRight className="h-4 w-4" aria-hidden />
          </span>
        </Link>
        {isCurrentUser && (
          <Link
            to={`/password-vault/${member.uid}`}
            state={linkState}
            aria-label="Password Vault"
            title={`Password Vault · ${pluralize(stats.passwords, "entry", "entries")}`}
            className="flex h-11 items-center gap-2 rounded-full border border-foreground/15 bg-background/40 px-4 text-sm font-semibold backdrop-blur transition-colors hover:bg-background/70 outline-none focus-visible:ring-4 focus-visible:ring-signal/30"
          >
            <KeyRound className="h-4 w-4" aria-hidden />
            <span className="figure">{stats.passwords}</span>
          </Link>
        )}
      </div>
    </article>
  );
}

export default memo(UserCard);
