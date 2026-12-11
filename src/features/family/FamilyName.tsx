import { useId, useState } from "react";
import { Pencil, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFamilyName } from "@/hooks/useFamily";
import { FAMILY_NAME_MAX_LENGTH, renameFamily } from "@/services/family.service";
import type { UserProfile } from "@/types";
import { HOUSEHOLD_HUE } from "./HouseholdCard";

/**
 * The family's name on Profile. Everyone sees it; an Admin can change it,
 * and saving it empty goes back to the default ("<Admin>'s Family").
 */
export default function FamilyName({ familyId, members, isAdmin }: { familyId: string | undefined; members: readonly UserProfile[]; isAdmin: boolean }) {
  const { name, custom, fallback } = useFamilyName(members);
  // null = not editing; otherwise the draft being typed.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputId = useId();

  const save = async () => {
    if (draft === null || saving || !familyId) return;
    const next = draft.trim();
    if (next === custom) {
      setDraft(null);
      return;
    }
    setSaving(true);
    try {
      await renameFamily(familyId, next);
      toast.success(next ? `Your family is now “${next}”` : `Back to “${fallback}”`);
      setDraft(null);
    } catch (error) {
      console.error("Renaming the family failed:", error);
      toast.error("Couldn't rename the family. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (draft !== null) {
    return (
      <div className="flex flex-col gap-2">
        <label htmlFor={inputId} className="kicker">
          Family name
        </label>
        <Input
          id={inputId}
          value={draft}
          placeholder={fallback}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") setDraft(null);
          }}
          maxLength={FAMILY_NAME_MAX_LENGTH}
          disabled={saving}
          className="max-w-sm"
          autoFocus
        />
        <p className="text-xs text-muted-foreground">Enter to save · Esc to cancel · Leave it empty for “{fallback}”</p>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="hue-chip grid h-11 w-11 shrink-0 place-items-center rounded-2xl" style={{ "--hue": HOUSEHOLD_HUE } as React.CSSProperties}>
          <Users className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="kicker">Family name</p>
          <p className="truncate font-display text-lg font-semibold">{name}</p>
        </div>
      </div>
      {isAdmin && (
        <Button variant="ghost" size="icon" className="cursor-pointer" aria-label="Edit family name" onClick={() => setDraft(custom)}>
          <Pencil className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
