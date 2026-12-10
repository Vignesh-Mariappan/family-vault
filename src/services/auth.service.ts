import { getRedirectResult, signInWithPopup, signInWithRedirect, signOut, type User } from "firebase/auth";
import { arrayRemove, arrayUnion, collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { auth, db, googleProvider } from "@/lib/firebase";
import { UserRole, type FamilyDoc, type UserDoc } from "@/types";

/** Popup errors that mean "the user changed their mind", not a failure. */
const CANCELLED_CODES = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);

export const isSignInCancelled = (error: unknown) => CANCELLED_CODES.has((error as { code?: string })?.code ?? "");

const newUserRecord = (user: User, email: string, role: UserRole, familyId: string): UserDoc => ({
  email,
  displayName: user.displayName || "",
  nickName: "",
  role,
  familyId,
  ...(user.photoURL && { photoURL: user.photoURL }),
});

/**
 * First sign-in creates the user record:
 * - invited (their email is in some family's invites): they join that
 *   family as a Member and the invite is claimed;
 * - otherwise: a new family is created with them as its Admin.
 * Returning users are left untouched.
 * Invites are stored lower-cased, so the email is compared lower-cased.
 *
 * Throws on failure (including the user closing the popup; see
 * isSignInCancelled) so the caller can tell the user.
 */
export const loginWithGoogle = async (): Promise<void> => {
  if (prefersRedirect()) return startRedirectSignIn();
  let user: User;
  try {
    ({ user } = await signInWithPopup(auth, googleProvider));
  } catch (error) {
    if (REDIRECT_FALLBACK_CODES.has((error as { code?: string })?.code ?? "")) return startRedirectSignIn();
    throw error;
  }
  await completeSignIn(user);
};

/**
 * Finishes a sign-in that left the page for Google (see loginWithGoogle).
 * Runs at startup, and only when this tab started a redirect.
 */
export const resumeRedirectSignIn = async (): Promise<void> => {
  if (sessionStorage.getItem(REDIRECT_FLAG) !== "1") return;
  sessionStorage.removeItem(REDIRECT_FLAG);
  const result = await getRedirectResult(auth);
  if (result?.user) await completeSignIn(result.user);
};

/** Popup errors where a full-page redirect still works. */
const REDIRECT_FALLBACK_CODES = new Set(["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"]);
const REDIRECT_FLAG = "fv-auth-redirect";

/**
 * An installed iOS web app opens popups in a separate Safari context that
 * often never reports back, so it signs in by redirect instead.
 */
const prefersRedirect = () => {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
};

const startRedirectSignIn = async () => {
  sessionStorage.setItem(REDIRECT_FLAG, "1");
  await signInWithRedirect(auth, googleProvider);
};

const completeSignIn = async (user: User): Promise<void> => {
  if (!user.email) throw new Error("No email returned from Google Auth");
  const email = user.email.toLowerCase();

  const userRef = doc(db, "users", user.uid);
  if ((await getDoc(userRef)).exists()) return;

  const invited = await getDocs(query(collection(db, "families"), where("invites", "array-contains", email)));
  const familySnap = invited.docs[0];

  if (familySnap) {
    await updateDoc(doc(db, "families", familySnap.id), {
      members: arrayUnion(user.uid),
      invites: arrayRemove(email),
    });
    await setDoc(userRef, newUserRecord(user, email, UserRole.Member, familySnap.id));
    return;
  }

  const familyId = uuidv4();
  await setDoc(userRef, newUserRecord(user, email, UserRole.Admin, familyId));
  const family: FamilyDoc = { createdBy: user.uid, members: [user.uid], invites: [] };
  await setDoc(doc(db, "families", familyId), family);
};

export const logout = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Logout error:", error);
  }
};
