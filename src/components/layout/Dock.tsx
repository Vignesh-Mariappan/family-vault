import { lazy, memo, Suspense } from "react";
import { NavLink } from "react-router-dom";
import { FolderLock, KeyRound, ScanLine, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import { useAuthUser } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/useIsMobile";
import { cn } from "@/lib/utils";

// Phones only: desktops never download the scanner and its image pipeline.
const ScanFooter = lazy(() => import("@/features/scanner/ScanFooter"));

interface DockItem {
  to: string;
  label: string;
  Icon: LucideIcon;
  end?: boolean;
}

function DockLink({ to, label, Icon, end }: DockItem) {
  return (
    <NavLink
      to={to}
      end={end}
      aria-label={label}
      className={({ isActive }) =>
        cn(
          "group relative flex h-12 items-center justify-center gap-2 rounded-full px-3.5 text-sm font-semibold outline-none transition-[background-color,color,padding] duration-300 ease-[cubic-bezier(.3,1.3,.5,1)] focus-visible:ring-4 focus-visible:ring-signal/25",
          isActive ? "bg-primary text-primary-foreground px-4 shadow-[0_8px_24px_-8px_var(--primary)]" : "text-muted-foreground hover:text-foreground"
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className="h-[1.3rem] w-[1.3rem] shrink-0" strokeWidth={isActive ? 2.4 : 2} aria-hidden />
          <span className={cn("overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-300", isActive ? "max-w-24 opacity-100" : "max-w-0 opacity-0")}>
            {label}
          </span>
        </>
      )}
    </NavLink>
  );
}

/**
 * Floating navigation capsule, bottom-centre on every screen size. On phones
 * the scan button sits in the middle of it.
 */
function Dock() {
  const uid = useAuthUser()?.uid;
  const isMobile = useIsMobile();
  if (!uid) return null;

  const left: DockItem[] = [
    { to: "/", label: "Family", Icon: UsersRound, end: true },
    { to: `/categories/${uid}`, label: "Docs", Icon: FolderLock },
  ];
  const right: DockItem[] = [
    { to: `/password-vault/${uid}`, label: "Keys", Icon: KeyRound },
    { to: "/profile", label: "Profile", Icon: UserRound, end: true },
  ];

  return (
    <nav aria-label="Main" className="safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4">
      <div className="pointer-events-auto mb-1 flex items-center gap-1 rounded-full border bg-popover/95 p-1.5 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.55)] backdrop-blur-2xl">
        {left.map((item) => (
          <DockLink key={item.to} {...item} />
        ))}
        {isMobile && (
          <Suspense
            fallback={
              <span className="mx-1 grid h-12 w-12 place-items-center rounded-full bg-foreground text-background">
                <ScanLine className="h-5 w-5" aria-hidden />
              </span>
            }
          >
            <ScanFooter />
          </Suspense>
        )}
        {right.map((item) => (
          <DockLink key={item.to} {...item} />
        ))}
      </div>
    </nav>
  );
}

export default memo(Dock);
