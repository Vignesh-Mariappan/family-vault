import { memo } from "react";
import { LayoutGrid, List, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocumentViewMode } from "./documentView";

const OPTIONS: { mode: DocumentViewMode; label: string; Icon: typeof List }[] = [
  { mode: "table", label: "Table", Icon: Table2 },
  { mode: "grid", label: "Grid", Icon: LayoutGrid },
  { mode: "list", label: "List", Icon: List },
];

/** Segmented pill to pick how the documents are shown. */
export const ViewModeToggle = memo(function ViewModeToggle({
  value,
  onChange,
}: {
  value: DocumentViewMode;
  onChange: (mode: DocumentViewMode) => void;
}) {
  return (
    <div role="group" aria-label="View documents as" className="inline-flex h-11 shrink-0 items-center rounded-full border bg-surface-2/70 p-1">
      {OPTIONS.map(({ mode, label, Icon }) => {
        const selected = value === mode;
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={selected}
            aria-label={label}
            title={`${label} view`}
            onClick={() => onChange(mode)}
            className={cn(
              "grid h-9 w-9 cursor-pointer place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-90",
              selected ? "bg-foreground text-background shadow" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
});
