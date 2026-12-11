import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { House } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { customCategoryOptions, DEFAULT_CATEGORY_OPTIONS, type CategoryOption } from "@/config/categories";
import { useFamilyId } from "@/hooks/useFamily";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import { HOUSEHOLD_ROUTE_ID, householdOwner, vaultPath } from "@/lib/vault";
import { moveToHousehold } from "@/services/household.service";
import type { CustomCategory, StoredDocument, UserDoc } from "@/types";

const NO_CATEGORIES: CustomCategory[] = [];
const selectCategories = (s: { data: UserDoc | null }) => s.data?.customCategories ?? NO_CATEGORIES;

/**
 * The Household category a document lands in by default: the same built-in
 * category, or a Household category with the same title, else none chosen.
 */
const defaultTarget = (fromCategory: string, fromLabel: string, options: CategoryOption[]) =>
  options.find((o) => o.key === fromCategory)?.key ??
  options.find((o) => o.label.toLowerCase() === fromLabel.trim().toLowerCase())?.key ??
  "";

interface MoveToHouseholdDialogProps {
  /** The document to move; null keeps the dialog closed. */
  document: StoredDocument | null;
  /** Its category in the signed-in user's own vault. */
  category: string;
  /** That category's name ("Personal", "Vehicle"), to suggest a match. */
  categoryLabel: string;
  onClose: () => void;
}

/** Choose a Household category and move one of your own documents there (api/household.ts). */
export function MoveToHouseholdDialog({ document, category, categoryLabel, onClose }: MoveToHouseholdDialogProps) {
  const navigate = useNavigate();
  const selectId = useId();
  const { familyId } = useFamilyId();
  // Read the Household's categories only while the dialog is open.
  const householdCategories = useDocSelector(document && familyId ? vaultPath(householdOwner(familyId)) : null, selectCategories);
  const options = [...DEFAULT_CATEGORY_OPTIONS, ...customCategoryOptions(householdCategories)];
  const [choice, setChoice] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const target = choice ?? defaultTarget(category, categoryLabel, options);

  const close = () => {
    if (moving) return;
    setChoice(null);
    onClose();
  };

  const handleMove = async () => {
    if (!document || !target) return;
    const option = options.find((o) => o.key === target)!;
    setMoving(true);
    try {
      await moveToHousehold(category, document.id, target);
      toast.success(`“${document.title}” moved to the Household`, {
        description: "Everyone in the family can see it and change it now.",
        action: { label: "View", onClick: () => navigate(`/categories/${HOUSEHOLD_ROUTE_ID}/${option.route}`) },
        duration: 6000,
      });
      setChoice(null);
      onClose();
    } catch (error) {
      console.error("Move to Household failed:", error);
      toast.error(error instanceof Error ? error.message : "Couldn't move the document. Please try again.");
    } finally {
      setMoving(false);
    }
  };

  return (
    <Dialog open={!!document} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl break-words pr-8">Move “{document?.title}” to the Household?</DialogTitle>
          <DialogDescription>
            It leaves your vault and belongs to the family. Anyone in the family will be able to change or delete it, and it stays with the family if
            you ever leave.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <label htmlFor={selectId} className="text-sm font-medium">
            Household category
          </label>
          <select
            id={selectId}
            value={target}
            onChange={(e) => setChoice(e.target.value)}
            disabled={moving}
            className="h-11 rounded-2xl border border-input bg-surface-2/70 px-4 text-base outline-none focus-visible:border-signal/60 focus-visible:ring-4 focus-visible:ring-signal/15 md:text-sm"
          >
            {!target && <option value="">Choose a category…</option>}
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className="cursor-pointer" onClick={close} disabled={moving}>
            Cancel
          </Button>
          <Button className="cursor-pointer" onClick={handleMove} disabled={!target || moving}>
            <House className="h-4 w-4" aria-hidden />
            {moving ? "Moving…" : "Move"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
