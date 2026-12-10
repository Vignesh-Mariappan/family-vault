import { useState } from "react";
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
import { CATEGORY_ICON_NAMES } from "@/utils/categoryIcons";
import { CategoryIcon } from "./CategoryIcon";
import {
  addCustomCategory,
  CATEGORY_TITLE_MAX_LENGTH,
  normalizeCategoryTitle,
  updateCustomCategory,
  validateCategoryTitle,
} from "@/utils/customCategories";
import type { CustomCategory } from "@/utils/types";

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
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  existingCategories: CustomCategory[];
  category?: CustomCategory | null;
}) {
  const isEdit = !!category;
  const [title, setTitle] = useState(category?.title ?? "");
  const [icon, setIcon] = useState<string | null>(category?.icon ?? null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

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
      <DrawerContent className="max-w-3xl mx-auto bg-blur-image">
        <DrawerHeader>
          <DrawerTitle>{isEdit ? "Edit Category" : "Add Category"}</DrawerTitle>
          <DrawerDescription>
            {isEdit ? "Change the name or icon. Its documents stay where they are." : "Pick an icon and a name for the new category."}
          </DrawerDescription>
        </DrawerHeader>
        <form
          className="p-4 space-y-4 overflow-y-auto"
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
              <span className="text-red-500" role="alert">{touched && titleError ? titleError : ""}</span>
              <span className="text-muted-foreground">{title.length}/{CATEGORY_TITLE_MAX_LENGTH}</span>
            </div>
          </div>

          <div>
            <p className="text-sm mb-2">Choose an icon</p>
            {/* Fixed 40px tiles that wrap: the same compact look on phones and desktops. */}
            <div
              role="radiogroup"
              aria-label="Category icon"
              className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] justify-items-center gap-2 max-h-[9.5rem] overflow-y-auto p-1"
            >
              {CATEGORY_ICON_NAMES.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={icon === name}
                  aria-label={name}
                  title={name}
                  onClick={() => setIcon(name)}
                  className={`flex items-center justify-center h-10 w-10 rounded-md border cursor-pointer transition ${
                    icon === name
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "border-input hover:bg-accent"
                  }`}
                >
                  <CategoryIcon name={name} className="h-5 w-5" />
                </button>
              ))}
            </div>
            {touched && !icon && <p className="text-xs text-red-500 mt-1">Choose an icon.</p>}
          </div>
          {/* Lets Enter in the name field submit the form */}
          <button type="submit" hidden />
        </form>
        <DrawerFooter className="flex gap-4 flex-row">
          <Button className="cursor-pointer" onClick={handleSubmit} disabled={!canSubmit} variant="outline">
            <Send />
            {saving ? (isEdit ? "Saving..." : "Creating...") : isEdit ? "Save" : "Submit"}
          </Button>
          <Button className="cursor-pointer" variant="destructive" onClick={handleClose} disabled={saving}>
            <X />
            Cancel
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
