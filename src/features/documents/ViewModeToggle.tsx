import { memo } from "react";
import type { DocumentViewMode } from "./documentView";
import { LayoutGrid, List, Table2 } from "lucide-react";

const OPTIONS: { mode: DocumentViewMode; label: string; Icon: typeof List }[] = [
  { mode: "table", label: "Table", Icon: Table2 },
  { mode: "grid", label: "Grid", Icon: LayoutGrid },
  { mode: "list", label: "List", Icon: List },
];

/** Segmented control to pick how the documents are shown. */
export const ViewModeToggle = memo(function ViewModeToggle({
  value,
  onChange,
}: {
  value: DocumentViewMode;
  onChange: (mode: DocumentViewMode) => void;
}) {
  return (
    <div role="group" aria-label="View documents as" className="inline-flex rounded-lg border bg-background/60 p-0.5">
      {OPTIONS.map(({ mode, label, Icon }) => {
        const selected = value === mode;
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={selected}
            title={`${label} view`}
            onClick={() => onChange(mode)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm cursor-pointer transition-colors ${
              selected ? "bg-indigo-600 text-white" : "hover:bg-muted"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
});
