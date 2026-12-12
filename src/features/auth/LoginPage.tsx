import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";
import { FcGoogle } from "react-icons/fc";
import { ArrowUpRight, Fingerprint, MailCheck, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { VaultDial } from "@/components/brand/VaultDial";
import { VaultMark, Wordmark } from "@/components/brand/VaultMark";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/button";
import { useAuthUser } from "@/hooks/useAuth";
import { readInvitedEmail } from "@/lib/invite";
import { InviteSignInError, isSignInCancelled, loginWithGoogle, logout, signInErrorMessage } from "@/services/auth.service";

/** What people actually keep in here; scrolls past like a ticker. */
const TICKER: { label: string; hue: number }[] = [
  { label: "Passports", hue: 255 },
  { label: "Health reports", hue: 18 },
  { label: "Insurance", hue: 150 },
  { label: "Degrees", hue: 80 },
  { label: "Property deeds", hue: 200 },
  { label: "Payslips", hue: 300 },
  { label: "Wi-Fi passwords", hue: 124 },
  { label: "Vaccination cards", hue: 330 },
];

const PROMISES = [
  { Icon: ShieldCheck, text: "Private to your family" },
  { Icon: Users, text: "Invite by email" },
  { Icon: Fingerprint, text: "Passwords, encrypted" },
];

/** Staggered entrance: each block rises a little after the previous one. */
const rise = (step: number) => ({ style: { animationDelay: `${120 + step * 90}ms` } });

interface InviteNoticeProps {
  invitedEmail: string;
  error: string | null;
  /** Someone else is already signed in on this device. */
  otherAccount: string | null;
  onSwitchAccount: () => void;
  onContinue: () => void;
}

/** Shown when the page was opened from an invitation email (/login?invite=...). */
function InviteNotice({ invitedEmail, error, otherAccount, onSwitchAccount, onContinue }: InviteNoticeProps) {
  return (
    <div className="panel flex flex-col gap-2 p-4 text-left animate-rise" {...rise(3)}>
      <p className="kicker inline-flex items-center gap-2 text-signal">
        <MailCheck className="h-3.5 w-3.5" aria-hidden />
        You're invited
      </p>
      {otherAccount ? (
        <>
          <p className="text-sm">
            You're signed in as <strong className="break-all">{otherAccount}</strong>, but this invitation is for{" "}
            <strong className="break-all">{invitedEmail}</strong>.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" className="cursor-pointer" onClick={onSwitchAccount}>
              Switch account
            </Button>
            <Button size="sm" variant="ghost" className="cursor-pointer" onClick={onContinue}>
              Continue as {otherAccount}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm">
          Sign in with Google as <strong className="break-all">{invitedEmail}</strong> to join your family's vault.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export default function LoginPage() {
  const user = useAuthUser();
  const navigate = useNavigate();
  const location = useLocation();
  const [signingIn, setSigningIn] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const invitedEmail = readInvitedEmail(location.search);
  // Opened an invitation on a device where someone else is signed in (a shared family laptop).
  const otherAccount =
    invitedEmail && user && !signingIn && user.email?.toLowerCase() !== invitedEmail ? (user.email ?? "another account") : null;

  const leave = useCallback(() => {
    // Return to the page ProtectedRoute redirected from (refresh / deep link).
    const from = (location.state as { from?: Location } | null)?.from;
    const target = from && from.pathname !== "/login" ? `${from.pathname}${from.search}${from.hash}` : "/";
    navigate(target, { replace: true });
  }, [navigate, location.state]);

  useEffect(() => {
    // Wait for sign-in to finish: an invitation sign-in can still be refused (and signed out).
    if (!user || signingIn || otherAccount) return;
    leave();
  }, [user, signingIn, otherAccount, leave]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setInviteError(null);
    try {
      await loginWithGoogle({ invitedEmail });
    } catch (error) {
      if (error instanceof InviteSignInError) setInviteError(signInErrorMessage(error));
      else if (!isSignInCancelled(error)) {
        console.error("Sign-in failed:", error);
        toast.error(signInErrorMessage(error));
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="relative min-h-dvh overflow-hidden flex flex-col">
      <div className="app-canvas" />

      <header className="safe-top relative z-10 mx-auto flex h-[calc(4rem+env(safe-area-inset-top))] w-full max-w-6xl items-center justify-between pr-safe-5 pl-safe-5 sm:pr-safe-8 sm:pl-safe-8">
        <div className="flex items-center gap-2.5">
          <VaultMark className="h-9 w-9" />
          <Wordmark className="text-[1.05rem]" />
        </div>
        <ThemeToggle />
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 content-center items-center gap-5 pr-safe-5 pb-6 pl-safe-5 sm:pr-safe-8 sm:pl-safe-8 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
        {/* Dial first on phones (above the fold), right column on desktop. */}
        <div className="order-1 lg:order-2 flex justify-center">
          <VaultDial unlocking={signingIn} className="w-[min(56vw,16rem)] sm:w-[min(60vw,20rem)] lg:w-[min(38vw,30rem)] animate-[rise_0.9s_cubic-bezier(.2,.8,.2,1)_both]" />
        </div>

        <section className="order-2 lg:order-1 flex flex-col gap-5 text-center lg:gap-6 lg:text-left">
          <p className="animate-rise" {...rise(0)}>
            <span className="kicker inline-flex items-center gap-2 rounded-full border bg-surface px-3 py-1.5 backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_10px_var(--primary)]" />
              The family locker, rebuilt
            </span>
          </p>

          <h1 className="display text-[clamp(2.2rem,8.6vw,4.75rem)] font-semibold animate-rise" {...rise(1)}>
            Everything <span className="text-signal">worth keeping.</span>
            <br />
            One vault.
          </h1>

          <p className="mx-auto max-w-md text-base text-muted-foreground lg:mx-0 sm:text-lg animate-rise" {...rise(2)}>
            Store IDs, records and passwords for the whole family, find them in seconds, scan new ones with your phone.
          </p>

          {invitedEmail && (
            <InviteNotice
              invitedEmail={invitedEmail}
              error={inviteError}
              otherAccount={otherAccount}
              onSwitchAccount={logout}
              onContinue={leave}
            />
          )}

          {!otherAccount && (
            <div className="flex flex-col items-center gap-3 sm:flex-row lg:justify-start sm:justify-center animate-rise" {...rise(3)}>
              <Button size="lg" onClick={handleSignIn} disabled={signingIn} className="sheen w-full cursor-pointer sm:w-auto">
                {signingIn ? "Unlocking…" : "Unlock Your Vault with"}
                <span className="grid h-7 w-7 place-items-center rounded-full bg-white">
                  <FcGoogle className="h-4 w-4" />
                </span>
              </Button>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                {invitedEmail ? "Use the Google account the invitation was sent to" : "New here? Signing in creates your family vault"}
                <ArrowUpRight className="h-3 w-3" />
              </span>
            </div>
          )}

          <ul className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground lg:justify-start animate-rise" {...rise(4)}>
            {PROMISES.map(({ Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4 text-signal" aria-hidden />
                {text}
              </li>
            ))}
          </ul>
        </section>
      </main>

      {/* Ticker of things people keep, edge-faded. */}
      <div
        className="relative z-10 mb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]"
        aria-hidden
      >
        <div className="flex w-max animate-[ticker_38s_linear_infinite] gap-3">
          {[...TICKER, ...TICKER].map(({ label, hue }, i) => (
            <span
              key={i}
              style={{ "--hue": hue } as React.CSSProperties}
              className="hue-chip inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium whitespace-nowrap"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
