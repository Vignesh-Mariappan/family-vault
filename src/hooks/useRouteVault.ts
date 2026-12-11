import { useParams } from "react-router-dom";
import { HOUSEHOLD_ROUTE_ID, householdOwner, type VaultOwner } from "@/lib/vault";
import { useAuthUser } from "./useAuth";
import { useFamilyId, useMemberName } from "./useFamily";

export interface RouteVault {
  /** The :memberid in the URL: a uid, or "household". Use it to build links. */
  routeId: string | undefined;
  /** Whose vault to read and write; null while the family is still loading. */
  owner: VaultOwner | null;
  isHousehold: boolean;
  /**
   * Whether the signed-in user may change it: their own vault, or their
   * family's Household. Firestore and Storage rules enforce the same.
   */
  canModify: boolean;
  /** "Household", or the member's nickname or name ("" until known). */
  name: string;
}

export const HOUSEHOLD_NAME = "Household";

/** The vault of the current /categories/:memberid or /password-vault/:memberid page. */
export function useRouteVault(): RouteVault {
  const { memberid } = useParams<{ memberid: string }>();
  const uid = useAuthUser()?.uid;
  const { familyId } = useFamilyId();
  const isHousehold = memberid === HOUSEHOLD_ROUTE_ID;
  const memberName = useMemberName(isHousehold ? null : memberid);

  if (isHousehold)
    return { routeId: memberid, owner: familyId ? householdOwner(familyId) : null, isHousehold, canModify: !!familyId, name: HOUSEHOLD_NAME };
  return { routeId: memberid, owner: memberid ?? null, isHousehold, canModify: !!uid && uid === memberid, name: memberName };
}
