import { useEffect } from "react";
import { useOutletContext } from "react-router-dom";
import type { LayoutOutletContext } from "@/app/Layout";

/** Scrolls the layout's scroll container to the top when the page mounts. */
const useScrollToTop = () => {
  const { mainRef } = useOutletContext<LayoutOutletContext>();
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [mainRef]);
};

export default useScrollToTop;
