import { cleanSite, siteHue } from "@/lib/passwordHints";
import { cn } from "@/lib/utils";

/** The site's first letter on a tile tinted by its own hue (no third-party favicon requests). */
export function SiteMonogram({ site, className }: { site: string; className?: string }) {
  const letter = cleanSite(site).charAt(0).toUpperCase() || "?";
  return (
    <span
      style={{ "--hue": siteHue(site) } as React.CSSProperties}
      className={cn("hue-chip grid shrink-0 place-items-center rounded-2xl font-display font-semibold", className)}
      aria-hidden
    >
      {letter}
    </span>
  );
}
