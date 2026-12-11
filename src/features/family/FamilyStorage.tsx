import { useMemo, type CSSProperties } from "react";
import { FileStack, Files, HardDrive, UsersRound } from "lucide-react";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { memberName, useFamilyId } from "@/hooks/useFamily";
import { useFamilyStats } from "@/hooks/useVaultStats";
import { formatBytes, pluralize } from "@/lib/format";
import { householdOwner } from "@/lib/vault";
import type { UserProfile } from "@/types";
import { HOUSEHOLD_HUE } from "./HouseholdCard";
import { MEMBER_HUES } from "./memberHues";

const formatSize = (bytes: number) => formatBytes(bytes, bytes >= 1024 * 1024 ? 1 : 0).replace("Bytes", "B");
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/**
 * What the whole family stores: every member's vault plus the Household.
 * Summed from the vault records (each file's size as saved, after
 * compression), which the app already has live, rather than listing
 * Cloud Storage: Firebase has no per-folder usage API for clients.
 */
export default function FamilyStorage({ members }: { members: readonly UserProfile[] }) {
  const { familyId } = useFamilyId();
  const owners = useMemo(
    () => [...members.map((m) => m.uid), ...(familyId ? [householdOwner(familyId)] : [])],
    [members, familyId]
  );
  const { total, vaults, loading } = useFamilyStats(owners);

  const rows = owners.map((owner, i) => {
    const member = members[i];
    return {
      key: owner,
      name: member ? memberName(member) : "Household",
      hue: member ? MEMBER_HUES[i % MEMBER_HUES.length] : HOUSEHOLD_HUE,
      stats: vaults[i],
    };
  });

  return (
    <div className="flex flex-col gap-5" aria-busy={loading}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="kicker flex items-center gap-1.5">
            <HardDrive className="h-3.5 w-3.5" aria-hidden /> Stored by the family
          </p>
          <AnimatedNumber value={total.bytes} format={formatSize} className="figure block font-display text-[clamp(2.5rem,9vw,3.75rem)] font-semibold leading-none" />
        </div>
        <dl className="grid grid-cols-3 gap-2 text-sm sm:gap-x-8">
          {[
            { Icon: FileStack, label: "Documents", value: total.documents },
            { Icon: Files, label: "Files", value: total.files },
            // Each member's passwords are private (vaults/{uid}): not counted here.
            { Icon: UsersRound, label: "Members", value: members.length },
          ].map(({ Icon, label, value }) => (
            <div key={label} className="flex min-w-0 flex-col rounded-2xl bg-secondary/60 px-3 py-2.5 sm:bg-transparent sm:p-0">
              <dt className="kicker flex items-center gap-1 !text-[0.625rem] !tracking-[0.1em]">
                <Icon className="hidden h-3 w-3 shrink-0 sm:block" aria-hidden /> {label}
              </dt>
              <dd className="figure mt-1 text-lg font-semibold sm:text-xl">
                <AnimatedNumber value={value} />
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Share of the total per vault. */}
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-secondary" aria-hidden>
        {rows.map(({ key, hue, stats }) =>
          stats && stats.bytes > 0 ? (
            <div
              key={key}
              className="h-full transition-[width] duration-700 first:rounded-l-full last:rounded-r-full"
              style={{ width: `${(stats.bytes / total.bytes) * 100}%`, background: `oklch(0.78 0.16 ${hue})` } as CSSProperties}
            />
          ) : null
        )}
      </div>

      <ul className="flex flex-col divide-y" aria-label="Storage by vault">
        {rows.map(({ key, name, hue, stats }) => (
          <li key={key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: `oklch(0.78 0.16 ${hue})` }} aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{name}</span>
              <span className="text-xs text-muted-foreground">{pluralize(stats?.documents ?? 0, "document")}</span>
            </span>
            <span className="figure w-20 text-right text-sm font-semibold">{formatSize(stats?.bytes ?? 0)}</span>
            <span className="figure w-10 text-right text-xs text-muted-foreground">{percent(stats?.bytes ?? 0, total.bytes)}%</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">File sizes as saved in the vault, after compression.</p>
    </div>
  );
}
