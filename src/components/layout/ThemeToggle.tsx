import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { cn } from "@/lib/utils";

/** Round switch: the knob slides and swaps sun/moon. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const dark = theme === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark theme"
      title={dark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={toggle}
      className={cn(
        "relative inline-flex h-9 w-[4.25rem] shrink-0 cursor-pointer items-center rounded-full border bg-surface-2 p-1 transition-colors outline-none focus-visible:ring-4 focus-visible:ring-signal/20",
        className
      )}
    >
      <Sun className="absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <Moon className="absolute right-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <span
        className={cn(
          "relative z-10 grid h-7 w-7 place-items-center rounded-full bg-foreground text-background shadow-md transition-transform duration-300 ease-[cubic-bezier(.3,1.4,.5,1)]",
          dark ? "translate-x-[2rem]" : "translate-x-0"
        )}
      >
        {dark ? <Moon className="h-3.5 w-3.5" aria-hidden /> : <Sun className="h-3.5 w-3.5" aria-hidden />}
      </span>
    </button>
  );
}
