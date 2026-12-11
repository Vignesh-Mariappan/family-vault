import { memo, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { hueForCategory } from "@/config/categories";
import { cn } from "@/lib/utils";
import { deleteCustomCategory } from "@/services/categories.service";
import type { CustomCategory } from "@/types";
import { CategoryIcon } from "./CategoryIcon";

interface CustomCategoryCardProps {
  category: CustomCategory;
  userId: string;
  documentCount: number;
  className: string;
  /** Stable callbacks (the card is memoized). */
  onOpen: (category: CustomCategory) => void;
  /** Omitted when viewing another member's categories: then there are no Edit/Delete actions. */
  onEdit?: (category: CustomCategory) => void;
}

/** Card for a user-created category, with Edit and Delete actions (built-in cards have neither). */
const CustomCategoryCard = ({ category, userId, documentCount, className, onOpen, onEdit }: CustomCategoryCardProps) => {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteCustomCategory(userId, category.id);
      toast.success(`"${category.title}" and its files were deleted.`);
      // The card unmounts once the snapshot drops it; nothing else to reset.
    } catch (error) {
      console.error("Error deleting category:", error);
      toast.error(error instanceof Error ? error.message : "Could not delete the category. Try again.");
      setDeleting(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div className="relative" style={{ "--hue": hueForCategory(category.id) } as React.CSSProperties}>
      <button type="button" className={cn(className, "w-full")} onClick={() => onOpen(category)} disabled={deleting}>
        <span className="flex items-start justify-between">
          <span className="hue-chip grid h-11 w-11 place-items-center rounded-2xl transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
            <CategoryIcon name={category.icon} size={20} />
          </span>
          <span className="figure text-3xl font-semibold leading-none">{documentCount}</span>
        </span>
        <span className="flex flex-col items-start gap-1 pr-16">
          <span className="kicker !text-[0.6rem]">Custom</span>
          <span className="font-display text-base font-semibold tracking-tight break-words sm:text-lg">{category.title}</span>
        </span>
      </button>

      {onEdit && (
        /* Actions sit beside the open button (not inside it) and stop propagation, so clicks here
            — including in the portalled popover — never open the category. */
        <div className="absolute bottom-3 right-3 z-10 flex gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 cursor-pointer rounded-full bg-background/50 backdrop-blur"
            aria-label={`Edit ${category.title}`}
            title="Edit category"
            onClick={() => onEdit(category)}
            disabled={deleting}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Popover open={confirmOpen} onOpenChange={(open) => { if (!deleting) setConfirmOpen(open); }}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 cursor-pointer rounded-full bg-background/50 backdrop-blur text-destructive hover:bg-destructive hover:text-white"
                aria-label={`Delete ${category.title}`}
                title="Delete category"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72" role="alertdialog" aria-label={`Delete ${category.title}`}>
              <p className="font-display text-base font-semibold mb-1">Delete “{category.title}”?</p>
              <p className="text-sm mb-1">Are you sure you want to delete the category and its files?</p>
              <p className="text-xs text-muted-foreground mb-3">
                {documentCount > 0
                  ? `${documentCount} document${documentCount === 1 ? "" : "s"} will be permanently deleted.`
                  : "It has no documents."}{" "}
                This can't be undone.
              </p>
              <div className="flex gap-2 justify-end">
                <Button variant="outline" size="sm" className="cursor-pointer" onClick={() => setConfirmOpen(false)} disabled={deleting}>
                  No
                </Button>
                <Button variant="destructive" size="sm" className="cursor-pointer" onClick={handleDelete} disabled={deleting}>
                  {deleting ? "Deleting..." : "Yes"}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
};

export default memo(CustomCategoryCard);
