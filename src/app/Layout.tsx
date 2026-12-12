import { lazy, Suspense, useLayoutEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Dock from "@/components/layout/Dock";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import FamilyChangeNotice from "@/features/family/FamilyChangeNotice";
import { useAuthUser } from "@/hooks/useAuth";
import { clearWelcome, useWelcomePending } from "@/lib/welcome";

// Each is seen once (lib/welcome.ts), so each is loaded only then.
const WelcomeCelebration = lazy(() => import("@/features/family/WelcomeCelebration"));
const VaultCreatedCelebration = lazy(() => import("@/features/family/VaultCreatedCelebration"));

function Welcome() {
  const pending = useWelcomePending(useAuthUser()?.uid);
  if (!pending) return null;
  return (
    <Suspense fallback={null}>
      {pending === "create" ? <VaultCreatedCelebration onDone={clearWelcome} /> : <WelcomeCelebration onDone={clearWelcome} />}
    </Suspense>
  );
}

/**
 * Signed-in shell: canvas, sticky header, the page, and the floating dock.
 * The document itself scrolls (not an inner box), so iOS status-bar tap,
 * overscroll and the installed-app experience behave natively.
 */
export default function Layout() {
  const { pathname } = useLocation();
  const isProfile = pathname.replace(/\/+$/, "") === "/profile";

  // Each navigation starts at the top of the new page.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    // overflow-x-clip: decorative glows (e.g. the category header) may extend past the screen
    // without widening the page. clip, not hidden: hidden would break the sticky header.
    <div className="relative min-h-dvh flex flex-col overflow-x-clip">
      <div className="app-canvas" />
      <FamilyChangeNotice />
      <Header />
      <main className="flex-1 w-full max-w-5xl mx-auto pr-safe-4 pl-safe-4 sm:pr-safe-6 sm:pl-safe-6 pt-4 pb-36">
        <Suspense fallback={null}>
          <div key={pathname} className="animate-rise">
            <Outlet />
          </div>
        </Suspense>
        {isProfile && <Footer />}
      </main>
      <Dock />
      <Welcome />
    </div>
  );
}
