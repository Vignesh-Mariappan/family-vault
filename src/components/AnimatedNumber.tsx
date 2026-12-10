import { useEffect, useRef } from "react";

interface AnimatedNumberProps {
  value: number;
  /** Turns the (possibly fractional) running value into text. */
  format?: (value: number) => string;
  durationMs?: number;
  className?: string;
}

const defaultFormat = (n: number) => Math.round(n).toLocaleString();
const easeOutExpo = (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

/**
 * A number that counts up to its value. Frames write straight to the DOM
 * node, so animating never re-renders React. Screen readers and reduced-
 * motion users get the final value.
 */
export function AnimatedNumber({ value, format = defaultFormat, durationMs = 900, className }: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const from = shown.current;
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof requestAnimationFrame !== "function" || from === value) {
      shown.current = value;
      node.textContent = format(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const current = from + (value - from) * easeOutExpo(t);
      node.textContent = format(current);
      shown.current = current;
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, format, durationMs]);

  return (
    <span className={className}>
      <span ref={ref} aria-hidden>
        {format(shown.current)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
