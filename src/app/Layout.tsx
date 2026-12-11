import { Suspense, useLayoutEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Dock from "@/components/layout/Dock";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import FamilyChangeNotice from "@/features/family/FamilyChangeNotice";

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
    <div className="relative min-h-dvh flex flex-col">
      <div className="app-canvas" />
      <FamilyChangeNotice />
      <Header />
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4 pb-36">
        <Suspense fallback={null}>
          <div key={pathname} className="animate-rise">
            <Outlet />
          </div>
        </Suspense>
        {isProfile && <Footer />}
      </main>
      <Dock />
    </div>
  );
}
