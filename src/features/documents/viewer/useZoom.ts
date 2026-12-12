import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
const STEP = 1.25;
/** Double-tap / double-click zooms to this, or back to fit. */
const TAP_ZOOM = 2.5;

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

type Point = { x: number; y: number };
/** A zoom not yet applied to the scroll position: keep `content` (measured at `from`) under `screen`. */
type Anchor = { screen: Point; content: Point; from: number };

/**
 * Zoom for the viewer's stage, a scroll container whose content the views size
 * as `fit × zoom`. Panning is the browser's own scrolling (momentum,
 * scrollbars, trackpads); this adds pinch (touch events, since pointer events
 * get cancelled as soon as the browser starts panning), ctrl/⌘+wheel and
 * trackpad pinch, double-tap/double-click, mouse drag, and horizontal swipes
 * (reported only at fit zoom, where a swipe can't mean "pan").
 *
 * The stage needs `touch-action: pan-x pan-y` so the browser pans but never
 * zooms the page itself.
 */
export function useZoom(stageRef: RefObject<HTMLElement | null>, onSwipe: (direction: 1 | -1) => void) {
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const zoomRef = useRef(MIN_ZOOM);
  const anchor = useRef<Anchor | null>(null);
  const onSwipeRef = useRef(onSwipe);
  useLayoutEffect(() => {
    onSwipeRef.current = onSwipe;
  });

  /** Zooms to `target`, keeping the content under `at` (client coordinates; default: the stage's centre) in place. */
  const zoomTo = useCallback(
    (target: number, at?: Point) => {
      const stage = stageRef.current;
      const next = clamp(target);
      if (Math.abs(next - zoomRef.current) < 0.001) return;
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const screen = at ? { x: at.x - rect.left, y: at.y - rect.top } : { x: rect.width / 2, y: rect.height / 2 };
        // Several steps before one render (a fast pinch) compose from the first one's measurement.
        const pending = anchor.current;
        anchor.current = pending
          ? { ...pending, screen }
          : { screen, content: { x: stage.scrollLeft + screen.x, y: stage.scrollTop + screen.y }, from: zoomRef.current };
      }
      zoomRef.current = next;
      setZoom(next);
    },
    [stageRef]
  );

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const pending = anchor.current;
    anchor.current = null;
    if (!stage || !pending) return;
    const ratio = zoom / pending.from;
    stage.scrollLeft = pending.content.x * ratio - pending.screen.x;
    stage.scrollTop = pending.content.y * ratio - pending.screen.y;
  }, [zoom, stageRef]);

  const reset = useCallback(() => {
    anchor.current = null;
    zoomRef.current = MIN_ZOOM;
    setZoom(MIN_ZOOM);
    stageRef.current?.scrollTo?.({ left: 0, top: 0 });
  }, [stageRef]);
  const zoomIn = useCallback(() => zoomTo(zoomRef.current * STEP), [zoomTo]);
  const zoomOut = useCallback(() => zoomTo(zoomRef.current / STEP), [zoomTo]);
  const toggleAt = useCallback(
    (at: Point) => zoomTo(zoomRef.current > MIN_ZOOM + 0.01 ? MIN_ZOOM : TAP_ZOOM, at),
    [zoomTo]
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const onWheel = (e: WheelEvent) => {
      // Trackpad pinch arrives as ctrl+wheel in every desktop browser.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = Math.max(-50, Math.min(50, e.deltaY));
      zoomTo(zoomRef.current * Math.exp(-delta * 0.01), { x: e.clientX, y: e.clientY });
    };

    let pinch: { distance: number; zoom: number } | null = null;
    let swipe: { x: number; y: number; time: number } | null = null;
    let lastTap: { x: number; y: number; time: number } | null = null;
    let lastTouchToggle = 0;
    const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const middle = (a: Touch, b: Touch) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch = { distance: distance(e.touches[0], e.touches[1]), zoom: zoomRef.current };
        swipe = null;
        lastTap = null;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        swipe = { x: t.clientX, y: t.clientY, time: e.timeStamp };
      } else {
        swipe = null;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault(); // pinching, not panning
      const [a, b] = [e.touches[0], e.touches[1]];
      if (pinch.distance > 0) zoomTo(pinch.zoom * (distance(a, b) / pinch.distance), middle(a, b));
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length < 2) pinch = null;
        return;
      }
      if (!swipe || e.touches.length > 0) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - swipe.x;
      const dy = t.clientY - swipe.y;
      const dt = e.timeStamp - swipe.time;
      swipe = null;
      if (zoomRef.current <= MIN_ZOOM + 0.01 && Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy) && dt < 700) {
        onSwipeRef.current(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.hypot(dx, dy) < 10 && dt < 300) {
        const tap = { x: t.clientX, y: t.clientY, time: e.timeStamp };
        if (lastTap && tap.time - lastTap.time < 300 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 30) {
          e.preventDefault(); // no synthetic click/dblclick after a double-tap
          toggleAt(tap);
          lastTouchToggle = performance.now();
          lastTap = null;
        } else {
          lastTap = tap;
        }
      }
    };
    const onDoubleClick = (e: MouseEvent) => {
      if (performance.now() - lastTouchToggle < 600) return; // the touch path already handled it
      toggleAt({ x: e.clientX, y: e.clientY });
    };

    let drag: { id: number; x: number; y: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      if (stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      stage.setPointerCapture(e.pointerId);
      stage.dataset.dragging = "";
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      stage.scrollLeft -= e.clientX - drag.x;
      stage.scrollTop -= e.clientY - drag.y;
      drag = { ...drag, x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      delete stage.dataset.dragging;
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: false });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: false });
    stage.addEventListener("dblclick", onDoubleClick);
    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    return () => {
      stage.removeEventListener("wheel", onWheel);
      stage.removeEventListener("touchstart", onTouchStart);
      stage.removeEventListener("touchmove", onTouchMove);
      stage.removeEventListener("touchend", onTouchEnd);
      stage.removeEventListener("touchcancel", onTouchEnd);
      stage.removeEventListener("dblclick", onDoubleClick);
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", onPointerUp);
      stage.removeEventListener("pointercancel", onPointerUp);
    };
  }, [stageRef, zoomTo, toggleAt]);

  return { zoom, zoomTo, zoomIn, zoomOut, reset };
}

/** The element's content-box size, kept current with a ResizeObserver. */
export function useElementSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}
