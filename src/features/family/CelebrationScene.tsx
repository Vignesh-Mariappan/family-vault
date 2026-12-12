/**
 * Decorative layers shared by the one-time celebrations: the backdrop
 * (aurora, stars, a perspective grid) and the burst of shards. All
 * aria-hidden; reduced motion is handled by the caller (no burst) and by
 * index.css (no CSS animation).
 */
import type { CSSProperties } from "react";
import { m } from "framer-motion";
import { memberName } from "@/hooks/useFamily";
import { cn } from "@/lib/utils";
import type { UserProfile } from "@/types";
import { EASE_OUT, glow, rand } from "./celebration";
import { initials, MEMBER_HUES } from "./memberHues";

export type AuroraBlob = { hue: number; className: string; delay: string };

const STARS = Array.from({ length: 64 }, (_, i) => ({
  left: rand(i, 1) * 100,
  top: rand(i, 2) * 100,
  size: 1 + rand(i, 3) * 2.2,
  delay: rand(i, 4) * 3.2,
  hue: MEMBER_HUES[i % MEMBER_HUES.length],
}));

export function Atmosphere({ aurora, gridHue = 124, children }: { aurora: AuroraBlob[]; gridHue?: number; children?: React.ReactNode }) {
  const line = `oklch(0.92 0.21 ${gridHue} / 0.22)`;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {aurora.map(({ hue, className, delay }) => (
        <div
          key={`${hue}-${delay}`}
          className={`absolute h-[75vmax] w-[75vmax] rounded-full opacity-70 blur-[80px] animate-aurora ${className}`}
          style={{
            background: `radial-gradient(circle, oklch(0.62 0.21 ${hue} / 0.55), transparent 62%)`,
            animationDelay: delay,
          }}
        />
      ))}
      {/* Perspective floor: a grid running to the horizon. */}
      <div className="absolute inset-x-[-50%] bottom-[-10%] h-[55%] [perspective:600px]">
        <div
          className="h-full w-full origin-bottom [transform:rotateX(68deg)] [mask-image:linear-gradient(to_top,black_10%,transparent_85%)]"
          style={{
            backgroundImage: `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`,
            backgroundSize: "56px 56px",
          }}
        />
      </div>
      {STARS.map((s, i) => (
        <span
          key={i}
          className="absolute rounded-full animate-twinkle"
          style={{
            left: `${s.left}%`,
            top: `${s.top}%`,
            width: s.size,
            height: s.size,
            background: `oklch(0.92 0.12 ${s.hue})`,
            boxShadow: `0 0 ${s.size * 4}px oklch(0.85 0.18 ${s.hue})`,
            animationDelay: `${s.delay}s`,
          }}
        />
      ))}
      {children}
      {/* Vignette keeps the words readable over the colour. */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,var(--background)_95%)]" />
    </div>
  );
}

const SHARDS = Array.from({ length: 36 }, (_, i) => {
  const angle = (i / 36) * Math.PI * 2 + rand(i, 5) * 0.35;
  const distance = 26 + rand(i, 6) * 30; // vmin
  return {
    x: Math.cos(angle) * distance,
    y: Math.sin(angle) * distance,
    rotate: (rand(i, 7) - 0.5) * 540,
    duration: 1.3 + rand(i, 8) * 0.8,
    shape: i % 3, // 0 shard, 1 dot, 2 spark
  };
});

/** Shards flying out from the centre of the parent when `active` turns true. */
export function Burst({ active, hues }: { active: boolean; hues: readonly number[] }) {
  return SHARDS.map((s, i) => {
    const hue = hues[i % hues.length];
    return (
      <m.span
        key={i}
        className="absolute left-1/2 top-1/2"
        initial={{ opacity: 0, x: 0, y: 0, scale: 0, rotate: 0 }}
        animate={
          active
            ? {
                opacity: [0, 1, 1, 0],
                x: `${s.x}vmin`,
                y: `${s.y}vmin`,
                scale: [0, 1.2, 1, 0.6],
                rotate: s.rotate,
              }
            : undefined
        }
        transition={{
          duration: s.duration,
          ease: EASE_OUT,
          times: [0, 0.1, 0.7, 1],
        }}
      >
        <span
          className={s.shape === 1 ? "block h-2 w-2 rounded-full" : s.shape === 2 ? "block h-3 w-0.5 rounded-full" : "block h-1.5 w-3.5 rounded-sm"}
          style={{
            background: `oklch(0.86 0.19 ${hue})`,
            boxShadow: glow(hue, 0.9),
          }}
        />
      </m.span>
    );
  });
}

/** A member's photo or initials in their hue; `fill` sizes it to its parent. */
export function MemberAvatar({ member, hue, isYou, fill = false }: { member: UserProfile; hue: number; isYou: boolean; fill?: boolean }) {
  const name = memberName(member);
  return (
    <span
      className={cn(
        "hue-tile relative grid place-items-center overflow-hidden rounded-full border border-foreground/15 font-display font-semibold",
        fill ? "h-full w-full text-[clamp(0.6rem,2.6vmin,1rem)]" : "h-10 w-10 text-xs sm:h-12 sm:w-12",
      )}
      style={
        {
          "--hue": hue,
          boxShadow: glow(isYou ? 124 : hue, isYou ? 0.9 : 0.5),
        } as CSSProperties
      }
      title={name}
    >
      {member.photoURL ? <img src={member.photoURL} alt="" className="h-full w-full object-cover" /> : initials(name)}
      {isYou && <span className="absolute inset-0 rounded-full border-2 border-primary" />}
    </span>
  );
}
