import { cn } from "@/lib/utils";

const TICKS = Array.from({ length: 60 }, (_, i) => i);

/**
 * Decorative vault dial: tick rings counter-rotating slowly around a core.
 * Pure SVG + CSS animation (respects prefers-reduced-motion via index.css).
 * `unlocking` spins the inner ring fast, as if the combination were dialled.
 */
export function VaultDial({ className, unlocking = false }: { className?: string; unlocking?: boolean }) {
  return (
    <div className={cn("relative aspect-square", className)} aria-hidden>
      {/* Halo */}
      <div className="absolute inset-[12%] rounded-full bg-primary/25 blur-3xl" />

      <svg viewBox="0 0 400 400" className="absolute inset-0 h-full w-full animate-spin-slower">
        <circle cx="200" cy="200" r="196" fill="none" className="stroke-foreground/10" strokeWidth="1" />
        {TICKS.map((i) => (
          <line
            key={i}
            x1="200"
            y1="10"
            x2="200"
            y2={i % 5 === 0 ? 30 : 20}
            transform={`rotate(${i * 6} 200 200)`}
            strokeWidth={i % 5 === 0 ? 2 : 1}
            strokeLinecap="round"
            className={i === 0 ? "stroke-primary" : "stroke-foreground/25"}
          />
        ))}
      </svg>

      <svg
        viewBox="0 0 400 400"
        className={cn("absolute inset-[11%] h-[78%] w-[78%] transition-[animation-duration]", unlocking ? "animate-[spin_0.9s_cubic-bezier(.6,0,.2,1)_infinite]" : "animate-spin-slow")}
      >
        <circle cx="200" cy="200" r="190" fill="none" className="stroke-foreground/15" strokeWidth="1.5" strokeDasharray="2 10" />
        <circle cx="200" cy="200" r="160" fill="none" className="stroke-foreground/10" strokeWidth="26" />
        <circle cx="200" cy="200" r="160" fill="none" className="stroke-primary" strokeWidth="3" strokeDasharray="60 945" strokeLinecap="round" />
        {[0, 90, 180, 270].map((deg) => (
          <rect key={deg} x="196" y="28" width="8" height="22" rx="4" transform={`rotate(${deg} 200 200)`} className="fill-foreground/40" />
        ))}
      </svg>

      {/* Core */}
      <div className="absolute inset-[30%] rounded-full bg-gradient-to-b from-surface-2 to-card border border-foreground/10 shadow-[inset_0_2px_0_oklch(1_0_0/0.06),0_30px_60px_-20px_oklch(0_0_0/0.7)] grid place-items-center">
        <div className="relative h-[42%] w-[42%] rounded-full bg-background border border-foreground/10 grid place-items-center">
          <div className="h-[34%] w-[34%] rounded-full bg-primary shadow-[0_0_24px_var(--primary)]" />
          <span className="absolute inset-0 rounded-full border border-primary/60 animate-pulse-ring" />
        </div>
      </div>
    </div>
  );
}
