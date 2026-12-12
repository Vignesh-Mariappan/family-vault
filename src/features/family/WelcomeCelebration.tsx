import { useEffect, useId, useRef, type CSSProperties } from "react";
import { m } from "framer-motion";
import { ArrowRight, KeyRound, ScanLine, ShieldCheck, UsersRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VaultDial } from "@/components/brand/VaultDial";
import { BUILT_IN_CATEGORIES } from "@/config/categories";
import { useAuthUser } from "@/hooks/useAuth";
import { memberName, useFamilyMembers, useFamilyName } from "@/hooks/useFamily";
import { HOUSEHOLD_HUE } from "./HouseholdCard";
import { EASE_OUT, glow, onCircle, useCelebration } from "./celebration";
import { Atmosphere, Burst, MemberAvatar, type AuroraBlob } from "./CelebrationScene";
import { MEMBER_HUES } from "./memberHues";

/*
 * The one-time welcome for someone who just joined a family by invitation
 * (lib/welcome.ts). A short scene, about two seconds before the words:
 *   0.0s  the room lights up (aurora, stars), the vault dial spins
 *   0.3s  the family's categories fly in and settle into orbit
 *   1.6s  the vault opens: shockwave, a burst of shards, the family's
 *         members appear on the inner orbit, then "Welcome, <name>".
 * Everything is decorative except the dialog's text and buttons. Reduced
 * motion (MotionConfig + index.css) skips straight to the final frame.
 */

const UNLOCK_AT = 1.6; // seconds
const BURST_HUES = [124, 190, 330, 30, 255, 80];

const ORBIT_ICONS = [
  ...BUILT_IN_CATEGORIES.map(({ key, Icon, hue }) => ({ key, Icon, hue })),
  { key: "household", Icon: UsersRound, hue: HOUSEHOLD_HUE },
  { key: "keys", Icon: KeyRound, hue: 230 },
  { key: "scan", Icon: ScanLine, hue: 124 },
  { key: "shield", Icon: ShieldCheck, hue: 165 },
];

const AURORA: AuroraBlob[] = [
  { hue: 124, className: "-left-[20vmax] -top-[25vmax]", delay: "0s" },
  { hue: 292, className: "-right-[25vmax] top-[10vh]", delay: "-6s" },
  { hue: 190, className: "-bottom-[30vmax] left-[5vw]", delay: "-11s" },
  { hue: 30, className: "-right-[10vmax] -bottom-[35vmax]", delay: "-3s" },
];

/** "Ally, Bob and Carol", at most three names then "+N". */
const listNames = (names: string[]) => {
  if (names.length === 0) return "";
  const shown = names.slice(0, 3);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`;
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};

export default function WelcomeCelebration({ onDone }: { onDone: () => void }) {
  const uid = useAuthUser()?.uid;
  const { profiles, loading } = useFamilyMembers();
  const { name: familyName } = useFamilyName(profiles);
  const { reducedMotion, climaxed: unlocked, leaving, leave } = useCelebration({ onDone, climaxAt: UNLOCK_AT, haptic: [14, 70, 28] });
  const titleId = useId();
  const enterButton = useRef<HTMLButtonElement>(null);

  const me = profiles.find((p) => p.uid === uid);
  const firstName = memberName(me).split(/\s+/)[0] || "friend";
  const others = profiles.filter((p) => p.uid !== uid).map(memberName).filter(Boolean);
  // "Ally's Family" → "Ally's Family Vault"; a custom name stands on its own.
  const vaultTitle = /family$/i.test(familyName) ? `${familyName} Vault` : familyName;
  const revealed = unlocked && !loading;

  useEffect(() => {
    if (revealed) enterButton.current?.focus({ preventScroll: true });
  }, [revealed]);

  return (
    <m.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="dark fixed inset-0 z-[100] overflow-hidden bg-background text-foreground"
      initial={false}
      animate={leaving ? { opacity: 0, scale: 1.06 } : { opacity: 1, scale: 1 }}
      transition={{ duration: leaving ? 0.45 : 0.6, ease: EASE_OUT }}
    >
      <Atmosphere aurora={AURORA} />

      <button
        type="button"
        onClick={() => leave()}
        className="absolute top-[calc(env(safe-area-inset-top)+1rem)] right-[max(1rem,env(safe-area-inset-right))] z-10 grid h-10 w-10 cursor-pointer place-items-center rounded-full border border-foreground/15 bg-background/40 text-muted-foreground backdrop-blur-md hover:text-foreground"
        aria-label="Skip the welcome"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>

      {/* Scrolls on short screens; min-h-full centres without pushing the top out of reach. */}
      <div className="relative h-full overflow-y-auto">
        <div className="flex min-h-full flex-col items-center justify-center gap-4 px-6 pt-safe-4 pb-safe-4 sm:gap-6">
          {/* ------------------------------------------------ the vault */}
          <div className="relative my-6 aspect-square w-[min(66vw,36vh)] shrink-0 sm:my-8" aria-hidden>
            <div className="absolute inset-0 rounded-full border border-foreground/10" />
            <div className="absolute inset-[18%] rounded-full border border-dashed border-foreground/10" />

            {/* Shockwaves when it opens. */}
            {[0, 0.18].map((delay, i) => (
              <m.div
                key={delay}
                className={`absolute inset-[30%] rounded-full border-2 ${i === 0 ? "border-primary" : "border-ember"}`}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={unlocked && !reducedMotion ? { opacity: [0.9, 0], scale: [0.6, 3.6] } : { opacity: 0 }}
                transition={{ duration: 1.5, delay, ease: EASE_OUT }}
              />
            ))}

            {/* Categories in orbit: they fly in from beyond the screen. */}
            <div className="absolute inset-0 animate-orbit">
              {ORBIT_ICONS.map(({ key, Icon, hue }, i) => {
                const at = onCircle(i, ORBIT_ICONS.length, 50);
                return (
                  <m.div
                    key={key}
                    className="absolute -translate-x-1/2 -translate-y-1/2"
                    style={{ left: at.left, top: at.top }}
                    initial={{ opacity: 0, scale: 0.2, x: at.dx * 260, y: at.dy * 260 }}
                    animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
                    transition={{ type: "spring", stiffness: 70, damping: 14, delay: 0.3 + i * 0.07 }}
                  >
                    <span className="block animate-orbit-reverse">
                      <span
                        className="hue-chip grid h-10 w-10 place-items-center rounded-2xl border border-foreground/10 backdrop-blur-md sm:h-12 sm:w-12"
                        style={{ "--hue": hue, boxShadow: glow(hue) } as CSSProperties}
                      >
                        <Icon className="h-4.5 w-4.5 sm:h-5 sm:w-5" />
                      </span>
                    </span>
                  </m.div>
                );
              })}
            </div>

            {/* The family, on the inner orbit, once the vault is open. */}
            <div className="absolute inset-[18%] animate-orbit-fast">
              {profiles.slice(0, 8).map((member, i, shown) => {
                const at = onCircle(i, shown.length, 50, Math.PI / shown.length);
                return (
                  <m.div
                    key={member.uid}
                    className="absolute -translate-x-1/2 -translate-y-1/2"
                    style={{ left: at.left, top: at.top }}
                    initial={{ opacity: 0, scale: 0 }}
                    animate={revealed ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0 }}
                    transition={{ type: "spring", stiffness: 180, damping: 13, delay: 0.15 + i * 0.09 }}
                  >
                    <span className="block animate-orbit-fast-reverse">
                      <MemberAvatar member={member} hue={MEMBER_HUES[i % MEMBER_HUES.length]} isYou={member.uid === uid} />
                    </span>
                  </m.div>
                );
              })}
            </div>

            {/* The dial, spinning until the combination lands. */}
            <m.div
              className="absolute inset-[30%]"
              initial={{ opacity: 0, scale: 0.4, rotate: -120 }}
              animate={unlocked ? { opacity: 1, scale: [1, 1.12, 1], rotate: 0 } : { opacity: 1, scale: 1, rotate: 0 }}
              transition={{ duration: unlocked ? 0.6 : 1, ease: EASE_OUT }}
            >
              <VaultDial unlocking={!unlocked} className="h-full w-full" />
            </m.div>
            <m.div
              className="absolute inset-[38%] rounded-full bg-primary blur-2xl"
              initial={{ opacity: 0 }}
              animate={unlocked ? { opacity: [0, 0.95, 0.3] } : { opacity: 0 }}
              transition={{ duration: 1.2, ease: EASE_OUT }}
            />

            {/* The burst. */}
            {!reducedMotion && <Burst active={unlocked} hues={BURST_HUES} />}
          </div>

          {/* ------------------------------------------------ the words */}
          <m.div
            className="flex max-w-xl flex-col items-center gap-3 text-center sm:gap-4"
            initial="hidden"
            animate={revealed ? "shown" : "hidden"}
            variants={{ hidden: {}, shown: { transition: { staggerChildren: 0.12, delayChildren: 0.15 } } }}
          >
            <m.p variants={line} className="kicker flex items-center gap-2 text-signal">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Access granted
            </m.p>
            <m.h1 variants={line} id={titleId} className="font-display text-[clamp(2.25rem,10vw,4.75rem)] font-semibold leading-[0.95] tracking-tight">
              Welcome,{" "}
              <span className="bg-[linear-gradient(90deg,var(--primary),oklch(0.82_0.15_190),oklch(0.78_0.19_330),oklch(0.82_0.17_60),var(--primary))] bg-[length:200%_100%] bg-clip-text text-transparent animate-gradient-pan">
                {firstName}
              </span>
            </m.h1>
            <m.p variants={line} className="text-lg text-muted-foreground sm:text-xl">
              into <span className="font-display font-semibold text-foreground">{vaultTitle}</span>
            </m.p>
            {others.length > 0 && (
              <m.p variants={line} className="text-sm text-muted-foreground">
                {listNames(others)} {others.length === 1 ? "is" : "are"} already inside.
              </m.p>
            )}
            <m.div variants={line} className="pt-2">
              <Button ref={enterButton} size="lg" onClick={() => leave()} className="sheen h-12 cursor-pointer px-7 text-base">
                Enter the vault <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </m.div>
            <m.p variants={line} className="max-w-sm text-xs text-muted-foreground">
              Your own documents stay yours. The Household is shared by everyone in the family.
            </m.p>
          </m.div>
        </div>
      </div>
    </m.div>
  );
}

const line = {
  hidden: { opacity: 0, y: 18, filter: "blur(8px)" },
  shown: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.7, ease: EASE_OUT } },
};
