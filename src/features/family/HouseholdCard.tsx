import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, House, KeyRound } from "lucide-react";
import { useFamilyId } from "@/hooks/useFamily";
import { useVaultStats } from "@/hooks/useVaultStats";
import { pluralize } from "@/lib/format";
import { HOUSEHOLD_ROUTE_ID, householdOwner } from "@/lib/vault";
import { useAuthUser } from "@/hooks/useAuth";

/** The Household's hue: warm, and outside MEMBER_HUES so it never matches a member's card. */
export const HOUSEHOLD_HUE = 292;

/** The family's shared vault: documents anyone in the family can add to and change. */
function HouseholdCard() {
  const { familyId } = useFamilyId();
  const uid = useAuthUser()?.uid;
  const stats = useVaultStats(familyId ? householdOwner(familyId) : null);

  return (
    <article
      style={{ "--hue": HOUSEHOLD_HUE } as React.CSSProperties}
      aria-label="Household"
      className="hue-tile group relative flex flex-col gap-5 overflow-hidden rounded-[1.75rem] p-5 animate-rise"
    >
      <div className="flex items-start gap-4">
        <span className="hue-chip grid h-14 w-14 shrink-0 place-items-center rounded-2xl">
          <House className="h-6 w-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-lg font-semibold tracking-tight">Household</h3>
          {/* One line, like a member card's email, so the cards in a row line up. */}
          <p className="truncate text-xs text-muted-foreground">Shared by the family</p>
          <p className="kicker mt-1.5 hue-ink">Anyone can edit</p>
        </div>
        <div className="text-right">
          <p className="figure text-2xl font-semibold leading-none">{stats.documents}</p>
          <p className="kicker mt-1">{stats.documents === 1 ? "doc" : "docs"}</p>
        </div>
      </div>

      {/* Pinned to the bottom: cards in a row share a height, so their buttons line up. */}
      <div className="mt-auto flex gap-2">
        <Link
          to={`/categories/${HOUSEHOLD_ROUTE_ID}/`}
          aria-label="Household documents"
          className="group/link flex h-11 flex-1 items-center justify-between rounded-full bg-foreground pl-4 pr-1.5 text-sm font-semibold text-background transition-transform active:scale-[0.98] outline-none focus-visible:ring-4 focus-visible:ring-signal/30"
        >
          Document Vault
          <span className="grid h-8 w-8 place-items-center rounded-full bg-primary text-primary-foreground transition-transform group-hover/link:rotate-45">
            <ArrowUpRight className="h-4 w-4" aria-hidden />
          </span>
        </Link>
        {/* Shared passwords are retired: shown only while the old list remains, to copy from. */}
        {stats.passwords > 0 && uid && (
          <Link
            to={`/password-vault/${uid}`}
            aria-label="Copy shared passwords"
            title={`${pluralize(stats.passwords, "shared login")} to copy into your vault`}
            className="flex h-11 items-center gap-2 rounded-full border border-ember/40 bg-background/40 px-4 text-sm font-semibold backdrop-blur transition-colors hover:bg-background/70 outline-none focus-visible:ring-4 focus-visible:ring-signal/30"
          >
            <KeyRound className="h-4 w-4 text-ember" aria-hidden />
            <span className="figure">{stats.passwords}</span>
          </Link>
        )}
      </div>
    </article>
  );
}

export default memo(HouseholdCard);
