import type { ReactNode } from "react";
import { VaultMark } from "@/components/brand/VaultMark";

interface InfoComponentProps {
  title?: string;
  description?: string;
  action?: ReactNode;
}

/** Empty state: the vault mark, a title and a hint. */
export function InfoComponent({
  title = "No Items Found",
  description = "There are no items to display at the moment.",
  action,
}: InfoComponentProps) {
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-[2rem] border border-dashed border-foreground/15 px-6 py-12 text-center">
      <div className="relative">
        <span className="absolute inset-0 rounded-2xl bg-primary/30 blur-xl" aria-hidden />
        <VaultMark className="relative h-14 w-14" />
      </div>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <p className="text-sm text-muted-foreground">{description}</p>
      {action}
    </div>
  );
}
