import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  /** Where the back pill goes; omit for no back pill. */
  back?: { to: string; label: string } | { onClick: () => void; label: string };
  kicker?: ReactNode;
  title: ReactNode;
  /** Heading level of the title (h1 by default). */
  as?: "h1" | "h2";
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** Tints the kicker dot. */
  hue?: number;
}

const BACK_CLASS =
  "inline-flex h-9 items-center gap-1.5 rounded-full border bg-surface pl-2.5 pr-3.5 text-sm font-medium text-muted-foreground backdrop-blur transition-colors hover:text-foreground outline-none focus-visible:ring-4 focus-visible:ring-signal/20";

/** Title block shared by the inner screens: back pill, kicker, display title, meta and actions. */
export function PageHeader({ back, kicker, title, as: Heading = "h1", meta, actions, className, hue }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-5", className)}>
      {back &&
        ("to" in back ? (
          <Link to={back.to} className={cn(BACK_CLASS, "self-start")}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {back.label}
          </Link>
        ) : (
          <button type="button" onClick={back.onClick} className={cn(BACK_CLASS, "self-start cursor-pointer")}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {back.label}
          </button>
        ))}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {kicker && (
            <div className="kicker flex items-center gap-2" style={hue === undefined ? undefined : ({ "--hue": hue } as React.CSSProperties)}>
              <span className={cn("h-1.5 w-1.5 rounded-full", hue === undefined ? "bg-primary" : "bg-current hue-ink")} />
              {kicker}
            </div>
          )}
          <Heading className="display mt-2 break-words text-[clamp(1.75rem,6vw,2.75rem)] font-semibold">{title}</Heading>
          {meta && <div className="mt-2 text-sm text-muted-foreground">{meta}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
