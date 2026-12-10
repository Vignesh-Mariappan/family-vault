import { cn } from "@/lib/utils";

/**
 * The FamilyVault mark: a vault dial seen head-on. An outer ring with a
 * notch, a solid inner disc and a signal-lime indicator at twelve o'clock.
 */
export function VaultMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <rect width="48" height="48" rx="14" className="fill-foreground" />
      <circle cx="24" cy="24" r="14.5" fill="none" strokeWidth="2.5" strokeDasharray="3 2.69" className="stroke-background/70" />
      <circle cx="24" cy="24" r="9" className="fill-background" />
      <circle cx="24" cy="24" r="3.4" className="fill-foreground" />
      <rect x="22.6" y="6" width="2.8" height="7" rx="1.4" className="fill-primary" />
    </svg>
  );
}

/** Wordmark: "Family" in text weight, "Vault" in the display face. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-baseline gap-[0.15em] leading-none", className)}>
      <span className="font-sans font-medium tracking-tight">Family</span>
      <span className="font-display font-semibold tracking-tight">Vault</span>
    </span>
  );
}
