import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Check, Maximize, ScanSearch, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FULL_QUAD, quadProblem, type Point, type Quad } from "./lib/geometry";
import type { ScanPage } from "./lib/scanPages";

const CORNER_LABELS = ["Top-left", "Top-right", "Bottom-right", "Bottom-left"];
/** Size of the zoomed view shown above the finger while dragging a corner. */
const LOUPE_SIZE = 112;
const LOUPE_ZOOM = 2.5;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Full-screen editor for one page's crop: drag the four corners onto the
 * document's corners. A magnifier follows the finger, since the finger hides
 * exactly the spot being placed. Rendered inside the scanner dialog (not as a
 * drawer: a drawer's swipe-to-close would fight the corner drags).
 */
export function CropEditor({
  page,
  onCancel,
  onApply,
}: {
  page: ScanPage;
  onCancel: () => void;
  /** FULL_QUAD means "keep the whole photo". */
  onApply: (quad: Quad) => void;
}) {
  const [quad, setQuad] = useState<Quad>(() => page.manualQuad ?? page.detected ?? FULL_QUAD);
  const [dragging, setDragging] = useState<number | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(page.preview);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [page.preview]);

  // Fit the photo into the stage, keeping room around it so corner handles
  // at the photo's edge stay reachable.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const fit = () => {
      const pad = 28;
      // The stage pads itself by the side safe-area insets (the notch in
      // landscape); clientWidth includes that padding, so take it off.
      const style = getComputedStyle(stage);
      const insets = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const availableWidth = Math.max(0, stage.clientWidth - insets - pad * 2);
      const availableHeight = Math.max(0, stage.clientHeight - pad * 2);
      const scale = Math.min(availableWidth / page.previewWidth, availableHeight / page.previewHeight);
      setBox({ width: Math.floor(page.previewWidth * scale), height: Math.floor(page.previewHeight * scale) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [page.previewWidth, page.previewHeight]);

  const pointFromEvent = (e: ReactPointerEvent): Point | null => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return { x: clamp01((e.clientX - rect.left) / rect.width), y: clamp01((e.clientY - rect.top) / rect.height) };
  };

  const onHandleDown = (index: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(index);
  };

  const onHandleMove = (index: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging !== index) return;
    const p = pointFromEvent(e);
    if (!p) return;
    setQuad((q) => q.map((corner, i) => (i === index ? p : corner)) as Quad);
  };

  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(null);
  };

  /** Arrow keys nudge a focused handle by 0.5% (1% with Shift). */
  const onHandleKey = (index: number) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.01 : 0.005;
    const delta: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    setQuad((q) => q.map((c, i) => (i === index ? { x: clamp01(c.x + d.x), y: clamp01(c.y + d.y) } : c)) as Quad);
  };

  const problem = quadProblem(quad);
  const points = quad.map((p) => `${p.x},${p.y}`).join(" ");
  const active = dragging !== null ? quad[dragging] : null;

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-black text-white" role="region" aria-label="Adjust crop">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pt-safe-3 pr-safe-3 pb-3 pl-safe-3">
        <Button variant="ghost" size="sm" className="cursor-pointer text-white" onClick={onCancel}>
          <X /> Cancel
        </Button>
        <span className="text-sm font-medium">Adjust corners</span>
        <Button
          size="sm"
          className="cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90"
          disabled={!!problem}
          onClick={() => onApply(quad)}
        >
          <Check /> Done
        </Button>
      </div>

      <div ref={stageRef} className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden touch-none select-none pr-safe-0 pl-safe-0">
        {imageUrl && box.width > 0 && (
          <div ref={frameRef} className="relative" style={{ width: box.width, height: box.height }}>
            <img src={imageUrl} alt="Page photo" className="block w-full h-full" draggable={false} />
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1 1" preserveAspectRatio="none">
              {/* Dim everything outside the crop. */}
              <path
                d={`M0,0H1V1H0Z M${quad.map((p) => `${p.x},${p.y}`).join(" L")} Z`}
                fill="rgba(0,0,0,0.55)"
                fillRule="evenodd"
              />
              <polygon
                points={points}
                fill="none"
                stroke={problem ? "#ef4444" : "#818cf8"}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {quad.map((p, i) => (
              <div
                key={i}
                role="slider"
                tabIndex={0}
                aria-label={`${CORNER_LABELS[i]} corner`}
                aria-valuetext={`${Math.round(p.x * 100)}% across, ${Math.round(p.y * 100)}% down`}
                onPointerDown={onHandleDown(i)}
                onPointerMove={onHandleMove(i)}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                onKeyDown={onHandleKey(i)}
                className="absolute h-11 w-11 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-white rounded-full"
                style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              >
                <span
                  className={`block rounded-full border-2 border-white shadow ${
                    dragging === i ? "h-4 w-4 bg-white" : "h-6 w-6 bg-primary/85"
                  }`}
                />
              </div>
            ))}

            {active && imageUrl && (
              // Magnifier above the finger (below it when the corner is near the top).
              <div
                className="absolute pointer-events-none rounded-full border-2 border-white shadow-lg overflow-hidden bg-black"
                style={{
                  width: LOUPE_SIZE,
                  height: LOUPE_SIZE,
                  left: Math.min(Math.max(active.x * box.width - LOUPE_SIZE / 2, -20), box.width - LOUPE_SIZE + 20),
                  top: active.y * box.height - LOUPE_SIZE - 40 < -20 ? active.y * box.height + 40 : active.y * box.height - LOUPE_SIZE - 40,
                  backgroundImage: `url(${imageUrl})`,
                  backgroundRepeat: "no-repeat",
                  backgroundSize: `${box.width * LOUPE_ZOOM}px ${box.height * LOUPE_ZOOM}px`,
                  backgroundPosition: `${LOUPE_SIZE / 2 - active.x * box.width * LOUPE_ZOOM}px ${LOUPE_SIZE / 2 - active.y * box.height * LOUPE_ZOOM}px`,
                }}
              >
                <span className="absolute left-1/2 top-0 bottom-0 w-px bg-primary/90" />
                <span className="absolute top-1/2 left-0 right-0 h-px bg-primary/90" />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="safe-bottom space-y-2 border-t border-white/10 pt-3 pr-safe-3 pl-safe-3">
        <p className={`text-xs text-center min-h-4 ${problem ? "text-destructive" : "text-white/70"}`} role="status">
          {problem ?? (page.detected ? "Drag the corners onto the document's corners." : "No document edge found. Drag the corners onto the document's corners.")}
        </p>
        <div className="flex justify-center gap-2">
          {page.detected && (
            <Button variant="outline" size="sm" className="cursor-pointer bg-transparent text-white" onClick={() => setQuad(page.detected!)}>
              <ScanSearch /> Auto-detect
            </Button>
          )}
          <Button variant="outline" size="sm" className="cursor-pointer bg-transparent text-white" onClick={() => setQuad(FULL_QUAD)}>
            <Maximize /> Whole photo
          </Button>
        </div>
      </div>
    </div>
  );
}
