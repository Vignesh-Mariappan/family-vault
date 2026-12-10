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
  validateCategoryTitle,
} from "@/utils/customCategories";
import type { CustomCategory } from "@/utils/types";

export function AddCategoryDrawer({
  open,
  onClose,
  userId,
  existingCategories,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  existingCategories: CustomCategory[];
}) {
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  const titleError = validateCategoryTitle(title, existingCategories);
  const canSubmit = !titleError && !!icon && !saving;

  const handleClose = () => {
    if (saving) return;
    setTitle("");
    setIcon(null);
    setTouched(false);
    onClose();
  };

  const handleSubmit = async () => {
    setTouched(true);
    if (!canSubmit || !icon) return;
    setSaving(true);
    try {
      const created = await addCustomCategory(userId, title, icon);
      toast.success(`"${created.title}" category created!`);
      setSaving(false);
      handleClose();
    } catch (error) {
      console.error("Error creating category:", error);
      toast.error(error instanceof Error ? error.message : "Could not create the category. Try again.");
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={(isOpen) => { if (!isOpen) handleClose(); }}>
      <DrawerContent className="max-h-[90vh]">
        <DrawerHeader>
          <DrawerTitle>Add Category</DrawerTitle>
          <DrawerDescription>Pick an icon and a name for the new category.</DrawerDescription>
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
            <div role="radiogroup" aria-label="Category icon" className="grid grid-cols-6 sm:grid-cols-7 gap-2 max-h-56 overflow-y-auto p-1">
              {CATEGORY_ICON_NAMES.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={icon === name}
                  aria-label={name}
                  title={name}
                  onClick={() => setIcon(name)}
                  className={`flex items-center justify-center aspect-square rounded-md border cursor-pointer transition ${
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
            {saving ? "Creating..." : "Submit"}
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
