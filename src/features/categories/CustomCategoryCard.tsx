import { memo, useState } from "react";
import { m } from "framer-motion";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  onEdit: (category: CustomCategory) => void;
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
    <m.div
      className="relative flex flex-col gap-4 w-full max-w-[220px] mx-auto"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <Card className={className} onClick={() => onOpen(category)}>
        <CardContent className="flex flex-col items-center p-0">
          <CategoryIcon name={category.icon} size={40} className="text-white drop-shadow" />
          <p className="mt-2 text-white text-center break-words max-w-full">{category.title}</p>
        </CardContent>
      </Card>

      {/* Actions sit beside the card (not inside it) and stop propagation, so clicks here
          — including in the portalled popover — never open the category. */}
      <div className="absolute top-2 right-2 z-10 flex gap-1" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7 cursor-pointer"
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
              variant="outline"
              size="icon"
              className="h-7 w-7 cursor-pointer"
              aria-label={`Delete ${category.title}`}
              title="Delete category"
            >
              <Trash2 className="h-3.5 w-3.5 text-red-500" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 shadow-md border bg-background" role="alertdialog" aria-label={`Delete ${category.title}`}>
            <p className="text-sm font-medium mb-1">Delete “{category.title}”?</p>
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
    </m.div>
  );
};

export default memo(CustomCategoryCard);
