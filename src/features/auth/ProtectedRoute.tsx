import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  // Firebase restores the session asynchronously on page load. Until it has,
  // `user` is null even for a signed-in user, so redirecting now would bounce
  // every refresh / deep link to /login (and from there to Home).
  if (loading) return null;

  // Remember where the user was headed so Login can send them back.
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;

  return <>{children}</>;
}
