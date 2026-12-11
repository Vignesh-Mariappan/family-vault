import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuthUser } from "@/hooks/useAuth";
import { useFamilyId } from "@/hooks/useFamily";
import { consumeExpectedFamilyChange } from "@/services/family.service";

/**
 * Tells a signed-in member who was just removed from their family (their
 * record now points at a vault of their own: api/membership.ts) and takes
 * them Home, instead of leaving them on a page of someone they can no longer
 * read. Renders nothing.
 */
export default function FamilyChangeNotice() {
  const uid = useAuthUser()?.uid;
  const { familyId } = useFamilyId();
  const navigate = useNavigate();
  const seen = useRef<{ uid: string | undefined; familyId: string | null }>({ uid, familyId: null });

  useEffect(() => {
    const before = seen.current;
    if (before.uid !== uid) {
      seen.current = { uid, familyId };
      return;
    }
    if (!familyId) return; // still loading
    seen.current = { uid, familyId };
    if (before.familyId && before.familyId !== familyId) {
      if (consumeExpectedFamilyChange()) return; // they left on their own: Leave family says so
      toast.info("You're no longer part of that family. Everything you stored is still here, in your own vault.", { duration: 10_000 });
      navigate("/", { replace: true });
    }
  }, [uid, familyId, navigate]);

  return null;
}
