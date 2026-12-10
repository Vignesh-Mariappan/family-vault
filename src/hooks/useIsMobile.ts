import { useSyncExternalStore } from "react";

/**
 * Phones: a touch-only device whose screen's short side is under 768px.
 * The screen (not the window) is measured so rotating to landscape doesn't
 * flip the answer mid-task, and desktops with a narrow window don't count.
 * Tablets (iPad: 768px and up) are excluded.
 */
const TOUCH_QUERY = "(pointer: coarse) and (hover: none)";
const PHONE_MAX_SHORT_SIDE = 767;

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(TOUCH_QUERY);
  media.addEventListener("change", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    media.removeEventListener("change", onChange);
    window.removeEventListener("resize", onChange);
  };
};

const getSnapshot = () =>
  window.matchMedia(TOUCH_QUERY).matches && Math.min(window.screen.width, window.screen.height) <= PHONE_MAX_SHORT_SIDE;

export const useIsMobile = () => useSyncExternalStore(subscribe, getSnapshot, () => false);
