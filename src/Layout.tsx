import React, { useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import Footer from "./components/Footer";
import Header from "./components/Header"; // Adjust the import path as needed
import { ScanFooter } from "./components/scanner/ScanFooter";
import { useIsMobile } from "./hooks/useIsMobile";

interface LayoutProps {
  children?: React.ReactNode;
}

const Layout: React.FC<LayoutProps> = () => {
  const mainRef = useRef<HTMLDivElement | null>(null);
  const { pathname } = useLocation();
  const isMobile = useIsMobile();
  const isProfile = pathname.replace(/\/+$/, "") === "/profile";

  return (
    <div
      className={`max-w-3xl mx-auto border-l border-r h-[100dvh] overflow-hidden flex flex-col`}
    >
      <Toaster position="top-right" richColors />
      <Header />
      <div className={`border-b`} />
      <main className="flex-1 overflow-auto my-4" ref={mainRef}>
        {/* Main content will be rendered here */}
        <Outlet context={{mainRef}} />
      </main>
      {/* Copyright only on the profile page; elsewhere phones get the scan button. */}
      {isProfile ? <Footer /> : isMobile ? <ScanFooter /> : null}
    </div>
  );
};

export default Layout;
