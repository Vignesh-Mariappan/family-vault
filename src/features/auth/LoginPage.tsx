import { useEffect, useState } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";
import { m } from "framer-motion";
import { FcGoogle } from "react-icons/fc";
import { FaVault } from "react-icons/fa6";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuthUser } from "@/hooks/useAuth";
import { isSignInCancelled, loginWithGoogle } from "@/services/auth.service";

const REVEAL_DELAY_MS = 500;

export default function LoginPage() {
  const user = useAuthUser();
  const navigate = useNavigate();
  const location = useLocation();
  const [revealed, setRevealed] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (!user) return;
    // Return to the page ProtectedRoute redirected from (refresh / deep link).
    const from = (location.state as { from?: Location } | null)?.from;
    const target = from && from.pathname !== "/login" ? `${from.pathname}${from.search}${from.hash}` : "/";
    navigate(target, { replace: true });
  }, [user, navigate, location.state]);

  useEffect(() => {
    const timer = setTimeout(() => setRevealed(true), REVEAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await loginWithGoogle();
    } catch (error) {
      if (!isSignInCancelled(error)) {
        console.error("Sign-in failed:", error);
        toast.error("Sign-in failed. Please check your connection and try again.");
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="flex items-center justify-center h-screen text-foreground overflow-hidden">
      <m.div
        className="flex flex-col items-center"
        initial={{ y: 0 }}
        animate={{ y: revealed ? -50 : 0 }}
        transition={{ type: "spring", stiffness: 50, damping: 10, duration: 1.5 }}
      >
        <FaVault className="w-24 h-24 md:w-32 md:h-32 mb-8 text-primary" />
        <m.div initial={{ opacity: 0 }} animate={{ opacity: revealed ? 1 : 0 }} transition={{ delay: 1, duration: 0.5 }}>
          <Button onClick={handleSignIn} disabled={signingIn} className="cursor-pointer">
            Unlock Your Vault with <FcGoogle className="ml-2" />
          </Button>
        </m.div>
      </m.div>
    </div>
  );
}
