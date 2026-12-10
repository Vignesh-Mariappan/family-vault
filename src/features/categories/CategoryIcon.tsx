import { Folder, type LucideProps } from "lucide-react";
import { CATEGORY_ICONS } from "@/config/categoryIcons";

/** Renders a stored icon name; unknown names fall back to a folder. */
export const CategoryIcon = ({ name, ...props }: { name: string } & LucideProps) => {
  const Icon = CATEGORY_ICONS[name] ?? Folder;
  return <Icon {...props} />;
};
