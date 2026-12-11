import { scorePassword } from "@/lib/passwordHints";
import { cn } from "@/lib/utils";

const LEVELS = [
  { label: "Too weak", className: "bg-destructive" },
  { label: "Weak", className: "bg-ember" },
  { label: "Okay", className: "bg-[oklch(0.82_0.17_85)]" },
  { label: "Strong", className: "bg-primary" },
] as const;

/** Four-segment strength meter under a password field. `scorer` returns -1 (empty) or 0-3. */
export function PasswordStrength({ value, scorer = scorePassword }: { value: string; scorer?: (value: string) => number }) {
  const score = scorer(value);
  if (score < 0) return null;
  const level = LEVELS[score];
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden>
        {LEVELS.map((_, i) => (
          <span key={i} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-300", i <= score ? level.className : "bg-foreground/10")} />
        ))}
      </div>
      <span className="kicker w-16 text-right">{level.label}</span>
    </div>
  );
}
