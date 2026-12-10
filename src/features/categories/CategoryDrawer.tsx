import { useEffect, useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Send, X } from "lucide-react";
import { toast } from "sonner";
import { IconPicker } from "./IconPicker";
import {
  addCustomCategory,
  CATEGORY_TITLE_MAX_LENGTH,
  normalizeCategoryTitle,
  updateCustomCategory,
  validateCategoryTitle,
} from "@/services/categories.service";
import type { CustomCategory } from "@/types";

/**
 * Bottom drawer to create a custom category, or — when `category` is given —
 * edit its title and icon. Built-in categories are never passed here.
 */
export function CategoryDrawer({
  open,
  onClose,
  userId,
  existingCategories,
  category,
  initialTitle = "",
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  existingCategories: CustomCategory[];
  category?: CustomCategory | null;
  /** Pre-fills the name when adding (e.g. from a search with no results). */
  initialTitle?: string;
}) {
  const isEdit = !!category;
  const [title, setTitle] = useState(category?.title ?? "");
  const [icon, setIcon] = useState<string | null>(category?.icon ?? null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  // The add drawer stays mounted between uses: take the latest pre-filled
  // name each time it opens.
  useEffect(() => {
    if (open && !category) setTitle(initialTitle.slice(0, CATEGORY_TITLE_MAX_LENGTH));
  }, [open, category, initialTitle]);

  // When editing, the category's own current title doesn't count as a duplicate.
  const others = isEdit ? existingCategories.filter((c) => c.id !== category.id) : existingCategories;
  const titleError = validateCategoryTitle(title, others);
  const unchanged = isEdit && normalizeCategoryTitle(title) === category.title && icon === category.icon;
  const canSubmit = !titleError && !!icon && !saving && !unchanged;

  const handleClose = () => {
    if (saving) return;
    setTitle(category?.title ?? "");
    setIcon(category?.icon ?? null);
    setTouched(false);
    onClose();
  };

  const handleSubmit = async () => {
    setTouched(true);
    if (!canSubmit || !icon) return;
    setSaving(true);
    try {
      if (isEdit) {
        const updated = await updateCustomCategory(userId, category.id, title, icon);
        toast.success(`"${updated.title}" category updated!`);
      } else {
        const created = await addCustomCategory(userId, title, icon);
        toast.success(`"${created.title}" category created!`);
      }
      setSaving(false);
      handleClose();
    } catch (error) {
      console.error(isEdit ? "Error updating category:" : "Error creating category:", error);
      toast.error(error instanceof Error ? error.message : "Could not save the category. Try again.");
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={(isOpen) => { if (!isOpen) handleClose(); }}>
      <DrawerContent
                // Escape in a non-empty icon search clears the search (IconPicker) instead
        // of closing the drawer. The dialog listens in the capture phase, so the
        // search box can't stop it on its own.
        onEscapeKeyDown={(e) => {
          const el = document.activeElement;
          if (el instanceof HTMLInputElement && el.type === "search" && el.value) e.preventDefault();
        }}
      >
        <DrawerHeader className="text-left">
          <p className="kicker">{isEdit ? "Custom category" : "New category"}</p>
          <DrawerTitle>{isEdit ? "Edit Category" : "Add Category"}</DrawerTitle>
          <DrawerDescription>
            {isEdit ? "Change the name or icon. Its documents stay where they are." : "Pick an icon and a name for the new category."}
          </DrawerDescription>
        </DrawerHeader>
        <form
          className="flex flex-col gap-4 overflow-y-auto px-4 pb-2"
          onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}
        >
          <div className="space-y-1">
            <Input
              placeholder="Enter category name"
              aria-label="Category name"
              value={title}
              maxLength={CATEGORY_TITLE_MAX_LENGTH}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => setTouched(true)}
              aria-invalid={touched && !!titleError}
            />
            <div className="flex justify-between text-xs">
              <span className="text-destructive" role="alert">{touched && titleError ? titleError : ""}</span>
              <span className="text-muted-foreground">{title.length}/{CATEGORY_TITLE_MAX_LENGTH}</span>
            </div>
          </div>

          <div>
            <IconPicker value={icon} onChange={setIcon} />
            {touched && !icon && <p className="text-xs text-destructive mt-1">Choose an icon.</p>}
          </div>
          {/* Lets Enter in the name field submit the form */}
          <button type="submit" hidden />
        </form>
        <DrawerFooter className="flex-row gap-2">
          <Button className="flex-1 cursor-pointer" variant="ghost" onClick={handleClose} disabled={saving}>
            <X />
            Cancel
          </Button>
          <Button className="flex-[2] cursor-pointer" onClick={handleSubmit} disabled={!canSubmit}>
            <Send />
            {saving ? (isEdit ? "Saving..." : "Creating...") : isEdit ? "Save" : "Submit"}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
