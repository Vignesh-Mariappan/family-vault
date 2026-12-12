import { useEffect, useId, useRef, type CSSProperties } from "react";
import { m } from "framer-motion";
import { ArrowRight, Check, Crown, FileUp, KeyRound, ShieldCheck, UserPlus, X, type LucideIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { VaultDial } from "@/components/brand/VaultDial";
import { useAuthUser } from "@/hooks/useAuth";
import { memberName, useFamilyMembers, useFamilyName } from "@/hooks/useFamily";
import { HOUSEHOLD_HUE } from "./HouseholdCard";
import { EASE_OUT, glow, onCircle, useCelebration } from "./celebration";
import { Atmosphere, Burst, MemberAvatar, type AuroraBlob } from "./CelebrationScene";
import { MEMBER_HUES } from "./memberHues";

/*
 * The one-time scene for someone who just created their family vault
 * (lib/welcome.ts, kind "create"). Where the join scene opens a full vault,
 * this one builds an empty one and seals it, about two and a half seconds:
 *   0.0s  a scan line sweeps the room, a radar turns, the frame is drawn
 *         ring by ring and tick by tick while a console reports progress
 *   0.5s  the dial materialises, spinning; eight bolts fly in and wait, open
 *   2.6s  SEAL: the bolts slam home, flash, shockwaves, shards; the founder
 *         appears in the core with the Admin crown, and empty seats for the
 *         family light up on the orbit. Then the name and three first steps.
 * Everything is decorative except the dialog's text and buttons. Reduced
 * motion (MotionConfig + index.css) starts on the sealed frame.
 */

const SEAL_AT = 2.6; // seconds
const DRAW_AT = 0.15;
const DIAL_AT = 0.5;
const BOLTS_AT = 0.8;
const CONSOLE_AT = 0.35;
const CONSOLE_STEP = 0.5;
const SEATS = 6;
const BOLTS = [0, 45, 90, 135, 180, 225, 270, 315];
const TICKS = Array.from({ length: 72 }, (_, i) => i);
const BURST_HUES = [124, 124, 190, 255, 330, 80];
const SEAL_HAPTIC = [12, 40, 12, 40, 34];

const AURORA: AuroraBlob[] = [
  { hue: 124, className: "-left-[22vmax] -top-[28vmax]", delay: "0s" },
  { hue: 190, className: "-right-[24vmax] top-[6vh]", delay: "-7s" },
  { hue: 255, className: "-bottom-[32vmax] left-[2vw]", delay: "-12s" },
  { hue: 150, className: "-right-[12vmax] -bottom-[34vmax]", delay: "-4s" },
];

/** A typewriter: the line is uncovered one character-width step at a time. */
const typed = (t: number) => Math.round(t * 22) / 22;

type Step = {
  key: string;
  Icon: LucideIcon;
  label: string;
  hue: number;
  to: (uid: string) => string;
};
const STEPS: Step[] = [
  {
    key: "invite",
    Icon: UserPlus,
    label: "Invite family",
    hue: HOUSEHOLD_HUE,
    to: () => "/profile",
  },
  {
    key: "document",
    Icon: FileUp,
    label: "Add a document",
    hue: MEMBER_HUES[4],
    to: (uid) => `/categories/${uid}`,
  },
  {
    key: "passwords",
    Icon: KeyRound,
    label: "Lock your passwords",
    hue: MEMBER_HUES[0],
    to: (uid) => `/password-vault/${uid}`,
  },
];

function ConsoleLine({ text, index, sealed, last }: { text: string; index: number; sealed: boolean; last: boolean }) {
  const at = CONSOLE_AT + index * CONSOLE_STEP;
  const done = last ? sealed : true;
  return (
    <m.div className="flex items-center gap-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.01, delay: at }}>
      <span className="text-signal">›</span>
      <m.span
        className="min-w-0 truncate"
        initial={{ clipPath: "inset(0 100% 0 0)" }}
        animate={{ clipPath: "inset(0 0% 0 0)" }}
        transition={{ duration: 0.42, delay: at, ease: typed }}
      >
        {text}
      </m.span>
      <span className="ml-auto grid h-4 w-4 shrink-0 place-items-center">
        {done ? (
          <m.span
            initial={{ opacity: 0, scale: 0.3 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{
              type: "spring",
              stiffness: 420,
              damping: 18,
              delay: last ? 0 : at + 0.42,
            }}
          >
            <Check className="h-3.5 w-3.5 text-signal" />
          </m.span>
        ) : (
          <m.span
            className="block h-1.5 w-1.5 rounded-full bg-primary"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0.2, 1] }}
            transition={{
              duration: 0.9,
              delay: at + 0.42,
              repeat: Infinity,
              repeatType: "reverse",
            }}
          />
        )}
      </span>
    </m.div>
  );
}

function EmptySeat({ index }: { index: number }) {
  return (
    <span className="relative grid h-9 w-9 place-items-center rounded-full border border-dashed border-foreground/30 bg-background/60 text-muted-foreground backdrop-blur-md sm:h-11 sm:w-11">
      <UserPlus className="h-4 w-4" />
      <m.span
        className="absolute inset-0 rounded-full border border-primary/70"
        animate={{ opacity: [0, 0.8, 0], scale: [0.9, 1.35, 1.5] }}
        transition={{
          duration: 2.4,
          repeat: Infinity,
          delay: 0.8 + index * 0.4,
          ease: "easeOut",
        }}
      />
    </span>
  );
}

function StepButton({ step, index, onPick }: { step: Step; index: number; onPick: (step: Step) => void }) {
  const { Icon, label, hue } = step;
  return (
    <button
      type="button"
      onClick={() => onPick(step)}
      className="group panel flex cursor-pointer flex-col items-start gap-2 rounded-3xl p-3 text-left transition-colors hover:border-foreground/25 sm:p-4"
    >
      <span className="flex w-full items-center justify-between">
        <span className="hue-chip grid h-9 w-9 place-items-center rounded-2xl" style={{ "--hue": hue, boxShadow: glow(hue, 0.4) } as CSSProperties}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <span className="kicker figure text-muted-foreground" aria-hidden>
          0{index + 1}
        </span>
      </span>
      <span className="text-sm font-medium leading-tight">{label}</span>
    </button>
  );
}

export default function VaultCreatedCelebration({ onDone }: { onDone: () => void }) {
  const uid = useAuthUser()?.uid;
  const navigate = useNavigate();
  const { profiles, loading } = useFamilyMembers();
  const { name: familyName } = useFamilyName(profiles);
  const { reducedMotion, climaxed: sealed, leaving, leave } = useCelebration({ onDone, climaxAt: SEAL_AT, haptic: SEAL_HAPTIC });
  const titleId = useId();
  const subtitleId = useId();
  const enterButton = useRef<HTMLButtonElement>(null);

  const me = profiles.find((p) => p.uid === uid);
  const firstName = memberName(me).split(/\s+/)[0] || "friend";
  const vaultTitle = /family$/i.test(familyName) ? `${familyName} Vault` : familyName;
  // Anyone already inside (rare: someone accepted an invite before this was dismissed) takes a seat.
  const others = profiles.filter((p) => p.uid !== uid).slice(0, SEATS);
  const revealed = sealed && !loading;
  /** The build-up's starting point, or none at all with reduced motion. */
  const from = <T,>(value: T) => (reducedMotion ? false : value);

  useEffect(() => {
    if (revealed) enterButton.current?.focus({ preventScroll: true });
  }, [revealed]);

  const pick = (step: Step) => {
    if (uid) leave(() => navigate(step.to(uid)));
  };

  const consoleLines = ["Creating your family vault", "Preparing the Household", `Handing the keys to ${firstName}`, "Sealing"];

  return (
    <m.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      className="dark fixed inset-0 z-[100] overflow-hidden bg-background text-foreground"
      initial={false}
      animate={leaving ? { opacity: 0, scale: 1.06 } : { opacity: 1, scale: 1 }}
      transition={{ duration: leaving ? 0.45 : 0.6, ease: EASE_OUT }}
    >
      <Atmosphere aurora={AURORA} gridHue={190} />

      {/* ------------------------------------------------ scan and flash */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        {!reducedMotion && (
          <m.div
            className="absolute inset-x-0 top-0 h-[22vh]"
            initial={{ y: "-25vh", opacity: 0 }}
            animate={{ y: "105vh", opacity: [0, 1, 1, 0] }}
            transition={{
              duration: 1.25,
              ease: [0.45, 0, 0.55, 1],
              times: [0, 0.1, 0.85, 1],
            }}
          >
            <div className="h-full w-full bg-gradient-to-b from-transparent to-primary/10" />
            <div className="h-px w-full bg-primary shadow-[0_0_18px_2px_var(--primary)]" />
          </m.div>
        )}
        <m.div
          className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,var(--primary),transparent_70%)]"
          initial={{ opacity: 0 }}
          animate={sealed && !reducedMotion ? { opacity: [0, 0.45, 0] } : { opacity: 0 }}
          transition={{ duration: 0.9, ease: EASE_OUT, times: [0, 0.12, 1] }}
        />
      </div>

      <button
        type="button"
        onClick={() => leave()}
        className="absolute top-[calc(env(safe-area-inset-top)+1rem)] right-[max(1rem,env(safe-area-inset-right))] z-10 grid h-10 w-10 cursor-pointer place-items-center rounded-full border border-foreground/15 bg-background/40 text-muted-foreground backdrop-blur-md hover:text-foreground"
        aria-label="Skip the intro"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>

      {/* Scrolls on short screens; min-h-full centres without pushing the top out of reach. */}
      <div className="relative h-full overflow-y-auto">
        <div className="flex min-h-full flex-col items-center justify-center gap-3 px-5 pt-safe-4 pb-safe-4 sm:gap-5">
          {/* ------------------------------------------------ the vault */}
          <div className="relative my-5 aspect-square w-[min(62vw,32vh)] shrink-0 sm:my-7" aria-hidden>
            {/* Radar, while it's being built. */}
            <m.div
              className="absolute inset-[2%] rounded-full [mask-image:radial-gradient(circle,transparent_28%,black_30%,black_70%,transparent_72%)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: sealed ? 0 : 0.9 }}
              transition={{
                duration: sealed ? 0.4 : 0.6,
                delay: sealed ? 0 : 0.1,
              }}
            >
              <div className="h-full w-full animate-[spin_2.2s_linear_infinite] rounded-full bg-[conic-gradient(from_0deg,transparent_0_72%,oklch(0.92_0.21_124/0.35)_100%)]" />
            </m.div>

            {/* The frame, drawn ring by ring. */}
            <svg viewBox="0 0 400 400" className="absolute inset-0 h-full w-full -rotate-90 overflow-visible">
              <m.circle
                cx="200"
                cy="200"
                r="192"
                fill="none"
                strokeWidth="1.5"
                className="stroke-primary"
                initial={from({ pathLength: 0, opacity: 0 })}
                animate={{ pathLength: 1, opacity: 0.9 }}
                transition={{ duration: 1.1, delay: DRAW_AT, ease: EASE_OUT }}
              />
              <m.circle
                cx="200"
                cy="200"
                r="168"
                fill="none"
                strokeWidth="1"
                className="stroke-foreground/30"
                style={{ scaleX: -1, originX: "50%", originY: "50%" }}
                initial={from({ pathLength: 0 })}
                animate={{ pathLength: 1 }}
                transition={{
                  duration: 1,
                  delay: DRAW_AT + 0.2,
                  ease: EASE_OUT,
                }}
              />
              <m.circle
                cx="200"
                cy="200"
                r="138"
                fill="none"
                strokeWidth="16"
                className="stroke-foreground/[0.07]"
                initial={from({ opacity: 0 })}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.6, delay: DRAW_AT + 0.4 }}
              />
              {TICKS.map((i) => (
                <m.line
                  key={i}
                  x1="376"
                  y1="200"
                  x2={i % 6 === 0 ? 358 : 366}
                  y2="200"
                  transform={`rotate(${i * 5} 200 200)`}
                  strokeWidth={i % 6 === 0 ? 2 : 1}
                  strokeLinecap="round"
                  className={i % 18 === 0 ? "stroke-primary" : "stroke-foreground/30"}
                  initial={from({ opacity: 0 })}
                  animate={{ opacity: 1 }}
                  transition={{
                    duration: 0.2,
                    delay: DRAW_AT + 0.25 + i * 0.011,
                  }}
                />
              ))}
            </svg>

            {/* Bolts: they fly in, wait open, and slam home at the seal. */}
            <svg viewBox="0 0 400 400" className="absolute inset-0 h-full w-full overflow-visible">
              {BOLTS.map((deg, i) => (
                <g key={deg} transform={`rotate(${deg} 200 200)`}>
                  <m.rect
                    x="194"
                    y="72"
                    width="12"
                    height="32"
                    rx="6"
                    className={`transition-[fill] duration-300 ${sealed ? "fill-primary" : "fill-foreground/45"}`}
                    style={{
                      filter: sealed ? "drop-shadow(0 0 6px var(--primary))" : undefined,
                    }}
                    initial={from({ y: -240, opacity: 0, rotate: 90 })}
                    animate={sealed ? { y: 0, opacity: 1, rotate: 0 } : { y: -26, opacity: 1, rotate: 0 }}
                    transition={
                      sealed
                        ? {
                            type: "spring",
                            stiffness: 700,
                            damping: 22,
                            delay: i * 0.025,
                          }
                        : {
                            type: "spring",
                            stiffness: 110,
                            damping: 15,
                            delay: BOLTS_AT + i * 0.08,
                          }
                    }
                  />
                </g>
              ))}
            </svg>

            {/* Shockwaves at the seal. */}
            {[0, 0.12, 0.26].map((delay, i) => (
              <m.div
                key={delay}
                className={`absolute inset-[28%] rounded-full ${i === 1 ? "border border-foreground/60" : "border-2 border-primary"}`}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={sealed && !reducedMotion ? { opacity: [0.95, 0], scale: [0.7, 3.4 + i * 0.5] } : { opacity: 0 }}
                transition={{ duration: 1.4, delay, ease: EASE_OUT }}
              />
            ))}

            {/* The dial, dialling until the seal, then a heavy "thunk". */}
            <m.div
              className="absolute inset-[28%]"
              initial={from({ opacity: 0, scale: 0.3, rotate: -180 })}
              animate={
                sealed
                  ? {
                      opacity: 1,
                      scale: reducedMotion ? 1 : [1, 0.9, 1.08, 1],
                      rotate: 0,
                    }
                  : { opacity: 1, scale: 1, rotate: 0 }
              }
              transition={sealed ? { duration: 0.55, ease: EASE_OUT, times: [0, 0.2, 0.55, 1] } : { duration: 1, delay: DIAL_AT, ease: EASE_OUT }}
            >
              <VaultDial unlocking={!sealed} className="h-full w-full" />
            </m.div>

            {/* The founder, in the core, with the Admin crown. */}
            <m.div
              className="absolute left-1/2 top-1/2 w-[17%] -translate-x-1/2 -translate-y-1/2"
              initial={{ opacity: 0, scale: 0 }}
              animate={revealed ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0 }}
              transition={{
                type: "spring",
                stiffness: 260,
                damping: 14,
                delay: reducedMotion ? 0 : 0.2,
              }}
            >
              {me && (
                <span className="relative block aspect-square w-full">
                  <MemberAvatar member={me} hue={MEMBER_HUES[0]} isYou fill />
                  <span className="absolute -right-[22%] -top-[22%] grid h-[60%] w-[60%] place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_0_16px_var(--primary)]">
                    <Crown className="h-[62%] w-[62%]" strokeWidth={2.4} />
                  </span>
                </span>
              )}
            </m.div>

            {/* Seats for the family, on the orbit. */}
            <div className="absolute inset-0 animate-orbit">
              {Array.from({ length: SEATS }, (_, i) => {
                const at = onCircle(i, SEATS, 50, Math.PI / SEATS);
                const member = others[i];
                return (
                  <m.div
                    key={i}
                    className="absolute -translate-x-1/2 -translate-y-1/2"
                    style={{ left: at.left, top: at.top }}
                    initial={{
                      opacity: 0,
                      scale: 0,
                      x: at.dx * -40,
                      y: at.dy * -40,
                    }}
                    animate={
                      revealed
                        ? { opacity: 1, scale: 1, x: 0, y: 0 }
                        : {
                            opacity: 0,
                            scale: 0,
                            x: at.dx * -40,
                            y: at.dy * -40,
                          }
                    }
                    transition={{
                      type: "spring",
                      stiffness: 170,
                      damping: 14,
                      delay: reducedMotion ? 0 : 0.45 + i * 0.08,
                    }}
                  >
                    <span className="block animate-orbit-reverse">
                      {member ? <MemberAvatar member={member} hue={MEMBER_HUES[(i + 1) % MEMBER_HUES.length]} isYou={false} /> : <EmptySeat index={i} />}
                    </span>
                  </m.div>
                );
              })}
            </div>

            {!reducedMotion && <Burst active={sealed} hues={BURST_HUES} />}
          </div>

          {/* ------------------------------------------------ console, then the words */}
          <div className="grid w-full max-w-xl place-items-center">
            <m.div
              className="kicker panel w-full max-w-xs space-y-1.5 rounded-2xl px-4 py-3 text-[0.68rem] text-muted-foreground [grid-area:1/1] self-start"
              aria-hidden
              initial={from({ opacity: 0, y: 12 })}
              animate={revealed ? { opacity: 0, y: -14, filter: "blur(8px)" } : { opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{
                duration: revealed ? 0.35 : 0.5,
                delay: revealed ? 0 : 0.2,
                ease: EASE_OUT,
              }}
            >
              {!reducedMotion &&
                consoleLines.map((text, i) => <ConsoleLine key={i} text={text} index={i} sealed={sealed} last={i === consoleLines.length - 1} />)}
            </m.div>

            <m.div
              className="flex flex-col items-center gap-3 text-center [grid-area:1/1] sm:gap-4"
              inert={!revealed}
              initial="hidden"
              animate={revealed ? "shown" : "hidden"}
              variants={{
                hidden: {},
                shown: {
                  transition: {
                    staggerChildren: 0.1,
                    delayChildren: reducedMotion ? 0 : 0.3,
                  },
                },
              }}
            >
              <m.p variants={line} className="kicker flex items-center gap-2 text-signal">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Vault sealed · You're the Admin
              </m.p>
              <m.h1
                variants={line}
                id={titleId}
                className="text-balance bg-[linear-gradient(90deg,var(--primary),oklch(0.85_0.14_190),oklch(0.8_0.16_255),oklch(0.85_0.14_190),var(--primary))] bg-[length:200%_100%] bg-clip-text font-display text-[clamp(2rem,8.5vw,4.25rem)] font-semibold leading-[0.98] tracking-tight text-transparent animate-gradient-pan"
              >
                {vaultTitle}
              </m.h1>
              <m.p variants={line} id={subtitleId} className="text-base text-muted-foreground sm:text-lg">
                It's yours, <span className="font-medium text-foreground">{firstName}</span>. You hold the keys.
              </m.p>

              <m.div variants={line} className="grid w-full grid-cols-3 gap-2 pt-1 sm:gap-3">
                {STEPS.map((step, i) => (
                  <StepButton key={step.key} step={step} index={i} onPick={pick} />
                ))}
              </m.div>

              <m.div variants={line} className="pt-1">
                <Button ref={enterButton} size="lg" onClick={() => leave()} className="sheen h-12 cursor-pointer px-7 text-base">
                  Enter your vault <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </m.div>
              <m.p variants={line} className="max-w-sm text-xs text-muted-foreground">
                Passwords are end-to-end encrypted and private to each member. Documents and the Household are shared with the family you invite.
              </m.p>
            </m.div>
          </div>
        </div>
      </div>
    </m.div>
  );
}

const line = {
  hidden: { opacity: 0, y: 18, filter: "blur(8px)" },
  shown: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.7, ease: EASE_OUT },
  },
};
