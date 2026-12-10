import { lazy, Suspense, useMemo, useRef, type RefObject } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import { useIsMobile } from "@/hooks/useIsMobile";

// Phones only: desktops never download the scanner and its image pipeline.
const ScanFooter = lazy(() => import("@/features/scanner/ScanFooter"));

export interface LayoutOutletContext {
  mainRef: RefObject<HTMLDivElement | null>;
}

export default function Layout() {
  const mainRef = useRef<HTMLDivElement | null>(null);
  const outletContext = useMemo<LayoutOutletContext>(() => ({ mainRef }), []);
  const { pathname } = useLocation();
  const isMobile = useIsMobile();
  const isProfile = pathname.replace(/\/+$/, "") === "/profile";

  return (
    <div className="max-w-3xl mx-auto border-l border-r h-[100dvh] overflow-hidden flex flex-col">
      <Header />
      <div className="border-b" />
      <main className="flex-1 overflow-auto my-4" ref={mainRef}>
        <Suspense fallback={null}>
          <Outlet context={outletContext} />
        </Suspense>
      </main>
      {/* Copyright only on the profile page; elsewhere phones get the scan button. */}
      {isProfile ? (
        <Footer />
      ) : isMobile ? (
        <Suspense fallback={null}>
          <ScanFooter />
        </Suspense>
      ) : null}
    </div>
  );
}
