/**
 * Family-wide data: the signed-in user's family record and the public
 * profiles of its members. Built on the shared document store, so these
 * hooks can be called from any component without adding listeners, and they
 * only re-render their caller when the selected data changes.
 */
import { useCallback, useRef, useSyncExternalStore } from "react";
import { getDocState, subscribeDoc, type DocState } from "@/stores/docStore";
import { shallowEqual } from "@/lib/structuralSharing";
import { UserRole, type FamilyDoc, type UserDoc, type UserProfile } from "@/types";
import { useAuthUser } from "./useAuth";
import { familyPath, useDocSelector, userPath } from "./useFirestoreDoc";

const EMPTY: readonly never[] = Object.freeze([]);

export const toProfile = (uid: string, data: UserDoc): UserProfile => ({
  uid,
  displayName: data.displayName,
  nickName: data.nickName,
  photoURL: data.photoURL,
  email: data.email,
  familyId: data.familyId,
  role: data.role,
});

/** What a member is called in the UI: their nickname, else their Google name. */
export const memberName = (profile: Pick<UserProfile, "nickName" | "displayName"> | null | undefined) =>
  profile?.nickName || profile?.displayName || "";

/** The signed-in user's family id, and whether it is still being looked up. */
export function useFamilyId(): { familyId: string | null; loading: boolean } {
  const uid = useAuthUser()?.uid;
  return useDocSelector<UserDoc, { familyId: string | null; loading: boolean }>(
    userPath(uid),
    (s) => ({ familyId: s.data?.familyId ?? null, loading: s.status === "loading" }),
    shallowEqual
  );
}

export interface FamilyState {
  data: FamilyDoc | null;
  loading: boolean;
  error: Error | null;
}

/** families/{familyId} of the signed-in user. */
export function useFamilyDoc(): FamilyState {
  const { familyId, loading: userLoading } = useFamilyId();
  const family = useDocSelector<FamilyDoc, FamilyState>(
    familyPath(familyId),
    (s) => ({ data: s.data, loading: s.status === "loading", error: s.error }),
    shallowEqual
  );
  return userLoading ? { data: null, loading: true, error: null } : family;
}

/** Member uids in family order (stable reference while unchanged). */
export function useFamilyMemberIds(): readonly string[] {
  const { familyId } = useFamilyId();
  return useDocSelector<FamilyDoc, readonly string[]>(familyPath(familyId), (s) => s.data?.members ?? EMPTY);
}

export interface ProfilesState {
  profiles: readonly UserProfile[];
  /** True until every member's record has loaded once. */
  loading: boolean;
  error: Error | null;
}

const NO_PROFILES: ProfilesState = Object.freeze({ profiles: EMPTY, loading: false, error: null });

/**
 * Live public profiles for these uids, in the same order. Re-renders only
 * when a profile field changes, not when a member uploads a document.
 */
export function useUserProfiles(uids: readonly string[]): ProfilesState {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const unsubscribes = uids.map((uid) => subscribeDoc(`users/${uid}`, onChange));
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
    [uids]
  );
  const cache = useRef<{ uids: readonly string[]; states: DocState<UserDoc>[]; result: ProfilesState } | null>(null);

  const getSnapshot = (): ProfilesState => {
    if (uids.length === 0) return NO_PROFILES;
    const states = uids.map((uid) => getDocState<UserDoc>(`users/${uid}`));
    const cached = cache.current;
    if (cached && cached.uids === uids && cached.states.every((s, i) => s === states[i])) return cached.result;

    const profiles = states.flatMap((s, i) => (s.data ? [toProfile(uids[i], s.data)] : []));
    const loading = states.some((s) => s.status === "loading");
    const error = states.find((s) => s.error)?.error ?? null;
    const prev = cached?.result;
    const sameProfiles =
      !!prev && prev.profiles.length === profiles.length && prev.profiles.every((p, i) => shallowEqual(p, profiles[i]));
    const result =
      prev && sameProfiles && prev.loading === loading && prev.error === error
        ? prev
        : { profiles: sameProfiles && prev ? prev.profiles : profiles, loading, error };
    cache.current = { uids, states, result };
    return result;
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Profiles of everyone in the signed-in user's family, in family order. */
export function useFamilyMembers(): ProfilesState {
  const { loading: familyLoading } = useFamilyDoc();
  const ids = useFamilyMemberIds();
  const members = useUserProfiles(ids);
  return familyLoading ? { profiles: EMPTY, loading: true, error: null } : members;
}

/** One user's live public profile (null while loading or if missing). */
export function useUserProfile(uid: string | null | undefined): UserProfile | null {
  return useDocSelector<UserDoc, UserProfile | null>(
    userPath(uid),
    (s) => (s.data && uid ? toProfile(uid, s.data) : null),
    shallowEqual
  );
}

/** Display name (nickname first) of a user, or "" until known. */
export function useMemberName(uid: string | null | undefined): string {
  return useDocSelector<UserDoc, string>(userPath(uid), (s) => memberName(s.data));
}

/** What the family is called when nobody named it: "<Admin's nickname or Google name>'s Family". */
export const defaultFamilyName = (createdBy: string | null, profiles: readonly UserProfile[]): string => {
  const admins = profiles.filter((p) => p.role === UserRole.Admin);
  // The founder while they're still an Admin here, else the longest-standing Admin.
  const admin = admins.find((p) => p.uid === createdBy) ?? admins[0];
  const name = memberName(admin);
  return name ? `${name}'s Family` : "Your family";
};

const selectNaming = (s: DocState<FamilyDoc>) => ({ name: s.data?.name ?? "", createdBy: s.data?.createdBy ?? null });

/**
 * The family's name: the one an Admin set, else the default. `custom` is
 * the saved name ("" when the default is used). Pass the members' profiles
 * (useFamilyMembers), which the caller already has.
 */
export function useFamilyName(profiles: readonly UserProfile[]): { name: string; custom: string; fallback: string } {
  const { familyId } = useFamilyId();
  const { name, createdBy } = useDocSelector<FamilyDoc, ReturnType<typeof selectNaming>>(familyPath(familyId), selectNaming, shallowEqual);
  const fallback = defaultFamilyName(createdBy, profiles);
  return { name: name || fallback, custom: name, fallback };
}
