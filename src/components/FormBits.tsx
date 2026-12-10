import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A checkbox drawn as a switch: still a native checkbox, so labels and tests work as before. */
export function SwitchRow({
  checked,
  onChange,
  title,
  description,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-3xl border bg-surface-2/50 p-4 text-sm", className)}>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className="relative mt-0.5 h-6 w-10 shrink-0 rounded-full bg-foreground/15 transition-colors peer-checked:bg-primary peer-focus-visible:ring-4 peer-focus-visible:ring-signal/25 after:absolute after:left-1 after:top-1 after:h-4 after:w-4 after:rounded-full after:bg-background after:shadow after:transition-transform peer-checked:after:translate-x-4"
      />
      <span className="flex flex-col gap-1">
        <span className="font-semibold">{title}</span>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
}

/** Big dashed target that opens a file picker (the input itself stays hidden). */
export function DropZone({
  htmlFor,
  onClick,
  title,
  hint,
  icon,
}: {
  htmlFor?: string;
  onClick?: () => void;
  title: ReactNode;
  hint?: ReactNode;
  icon: ReactNode;
}) {
  const className =
    "group flex w-full cursor-pointer flex-col items-center gap-2 rounded-[1.75rem] border-2 border-dashed border-foreground/15 bg-surface-2/40 px-4 py-7 text-center transition-colors hover:border-signal/60 hover:bg-surface-2/70 outline-none focus-visible:ring-4 focus-visible:ring-signal/20";
  const body = (
    <>
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-[0_8px_24px_-8px_var(--primary)] transition-transform group-hover:-translate-y-0.5">
        {icon}
      </span>
      <span className="font-semibold">{title}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  return htmlFor ? (
    <label htmlFor={htmlFor} className={className}>
      {body}
    </label>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  );
}

/** A labelled field block. */
export function Field({ label, htmlFor, children, error }: { label: ReactNode; htmlFor?: string; children: ReactNode; error?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="kicker !text-foreground/70">
        {label}
      </label>
      {children}
      {error}
    </div>
  );
}
