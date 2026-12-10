import { signInWithPopup, signOut, type User } from "firebase/auth";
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
  const { user } = await signInWithPopup(auth, googleProvider);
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
