/**
 * Shared machinery for the one-time celebrations (WelcomeCelebration for a
 * new member, VaultCreatedCelebration for a new family vault): timing, the
 * full-screen dialog's behaviour, and deterministic "randomness".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

export const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];
const LEAVE_S = 0.45;

/** Deterministic "random" in [0, 1), so a scene is the same on every render. */
export const rand = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export const glow = (hue: number, alpha = 0.55) => `0 0 28px -4px oklch(0.78 0.2 ${hue} / ${alpha})`;

/** A point on a circle in %, starting at 12 o'clock, plus its direction. */
export const onCircle = (index: number, count: number, radius: number, offset = 0) => {
  const angle = (index / count) * Math.PI * 2 - Math.PI / 2 + offset;
  return {
    left: `${50 + Math.cos(angle) * radius}%`,
    top: `${50 + Math.sin(angle) * radius}%`,
    dx: Math.cos(angle),
    dy: Math.sin(angle),
  };
};

export const vibrate = (pattern: number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // not supported
  }
};

/**
 * The scene's clock and exits. `climaxAt` seconds after mount the scene
 * reaches its big moment (the vault opens, or seals) with a haptic tap;
 * reduced motion starts there. The page underneath doesn't scroll, Escape
 * skips, and leave() fades out before calling onDone (then `after`, e.g. a
 * navigation, runs straight away so the page changes under the fade).
 */
export function useCelebration({ onDone, climaxAt, haptic }: { onDone: () => void; climaxAt: number; haptic: number[] }) {
  const reducedMotion = !!useReducedMotion();
  const [climaxed, setClimaxed] = useState(reducedMotion);
  const [leaving, setLeaving] = useState(false);
  const left = useRef(false);
  const latest = useRef({ onDone, haptic });
  useEffect(() => {
    latest.current = { onDone, haptic };
  });

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setTimeout(() => {
      setClimaxed(true);
      vibrate(latest.current.haptic);
    }, climaxAt * 1000);
    return () => window.clearTimeout(timer);
  }, [reducedMotion, climaxAt]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const leave = useCallback(
    (after?: () => void) => {
      if (left.current) return;
      left.current = true;
      setLeaving(true);
      after?.();
      window.setTimeout(() => latest.current.onDone(), reducedMotion ? 0 : LEAVE_S * 1000);
    },
    [reducedMotion],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);

  return { reducedMotion, climaxed, leaving, leave, leaveSeconds: LEAVE_S };
}
