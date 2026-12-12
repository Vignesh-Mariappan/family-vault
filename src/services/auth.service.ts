import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, type User } from "firebase/auth";
import { arrayRemove, arrayUnion, collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { auth, db, googleProvider } from "@/lib/firebase";
import { readInvitedEmail } from "@/lib/invite";
import { markWelcome } from "@/lib/welcome";
import { isStandalone } from "@/lib/standalone";
import { UserRole, type FamilyDoc, type UserDoc } from "@/types";

/** Popup errors that mean "the user changed their mind", not a failure. */
const CANCELLED_CODES = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);

export const isSignInCancelled = (error: unknown) => CANCELLED_CODES.has((error as { code?: string })?.code ?? "");

export const InviteErrorCode = {
  /** Signed in with a Google account other than the invited address. */
  WrongAccount: "invite/wrong-account",
  /** Right account, but the invite was removed (or already used by someone else). */
  NotFound: "invite/not-found",
} as const;
export type InviteErrorCode = (typeof InviteErrorCode)[keyof typeof InviteErrorCode];

/** A sign-in from an invitation link that was refused. The user is signed out again and nothing was created. */
export class InviteSignInError extends Error {
  readonly code: InviteErrorCode;
  readonly invitedEmail: string;
  readonly signedInAs: string;
  constructor(code: InviteErrorCode, invitedEmail: string, signedInAs: string) {
    super(code);
    this.name = "InviteSignInError";
    this.code = code;
    this.invitedEmail = invitedEmail;
    this.signedInAs = signedInAs;
  }
}

/** What to tell the user about a failed sign-in. */
export const signInErrorMessage = (error: unknown, fallback = "Sign-in failed. Please check your connection and try again.") => {
  if (!(error instanceof InviteSignInError)) return fallback;
  if (error.code === InviteErrorCode.WrongAccount)
    return `You signed in as ${error.signedInAs}, but this invitation is for ${error.invitedEmail}. Sign in with ${error.invitedEmail} to join the family.`;
  return `There is no pending invitation for ${error.invitedEmail} any more. Ask your family's Admin to invite you again.`;
};

export interface SignInOptions {
  /**
   * Set when sign-in starts from an invitation link (/login?invite=...).
   * Google's account picker suggests this address, and the sign-in must
   * use it: it joins the inviting family or fails, and never creates a new
   * family for a stray account.
   */
  invitedEmail?: string | null;
}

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
 * With options.invitedEmail (an invitation link), see SignInOptions.
 *
 * Throws on failure (including the user closing the popup; see
 * isSignInCancelled, and InviteSignInError) so the caller can tell the user.
 */
export const loginWithGoogle = async ({ invitedEmail = null }: SignInOptions = {}): Promise<void> => {
  const provider = providerFor(invitedEmail);
  if (prefersRedirect()) return startRedirectSignIn(provider, invitedEmail);
  let user: User;
  try {
    ({ user } = await signInWithPopup(auth, provider));
  } catch (error) {
    if (REDIRECT_FALLBACK_CODES.has((error as { code?: string })?.code ?? "")) return startRedirectSignIn(provider, invitedEmail);
    throw error;
  }
  await completeSignIn(user, invitedEmail);
};

/** Google's account picker, pre-filled with the invited address. */
const providerFor = (invitedEmail: string | null) => {
  if (!invitedEmail) return googleProvider;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ login_hint: invitedEmail, prompt: "select_account" });
  return provider;
};

/**
 * Finishes a sign-in that left the page for Google (see loginWithGoogle).
 * Runs at startup, and only when this tab started a redirect.
 */
export const resumeRedirectSignIn = async (): Promise<void> => {
  // The flag can be lost if the platform opened Google in another context, so
  // an installed app always asks (null when nothing is pending).
  if (sessionStorage.getItem(REDIRECT_FLAG) !== "1" && !isStandalone()) return;
  sessionStorage.removeItem(REDIRECT_FLAG);
  // The page comes back to the URL it left (/login?invite=...), so the link
  // still names the invite even if sessionStorage was lost.
  const invitedEmail = sessionStorage.getItem(REDIRECT_INVITE) ?? readInvitedEmail(window.location.search);
  sessionStorage.removeItem(REDIRECT_INVITE);
  const result = await getRedirectResult(auth);
  if (result?.user) await completeSignIn(result.user, invitedEmail);
};

/** Popup errors where a full-page redirect still works. */
const REDIRECT_FALLBACK_CODES = new Set(["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"]);
const REDIRECT_FLAG = "fv-auth-redirect";
const REDIRECT_INVITE = "fv-auth-invite";

/**
 * An installed app (iOS, Android or desktop) opens the popup in a separate
 * browser context (Safari, a Custom Tab, a detached window), so the result
 * never reaches the app: sign in by redirect there instead. lib/firebase.ts
 * points authDomain at this origin in that case, which redirects need.
 */
const prefersRedirect = isStandalone;

const startRedirectSignIn = async (provider: GoogleAuthProvider, invitedEmail: string | null) => {
  sessionStorage.setItem(REDIRECT_FLAG, "1");
  if (invitedEmail) sessionStorage.setItem(REDIRECT_INVITE, invitedEmail);
  else sessionStorage.removeItem(REDIRECT_INVITE);
  await signInWithRedirect(auth, provider);
};

/** Undo a sign-in that must not go ahead, then report why. */
const refuse = async (code: InviteErrorCode, invitedEmail: string, signedInAs: string): Promise<never> => {
  await signOut(auth).catch((error) => console.error("Sign-out after a refused invite failed:", error));
  throw new InviteSignInError(code, invitedEmail, signedInAs);
};

const completeSignIn = async (user: User, invitedEmail: string | null = null): Promise<void> => {
  if (!user.email) throw new Error("No email returned from Google Auth");
  const email = user.email.toLowerCase();
  // Before anything is read or written: the wrong account gets nothing.
  if (invitedEmail && email !== invitedEmail) return refuse(InviteErrorCode.WrongAccount, invitedEmail, email);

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
    markWelcome(user.uid); // the one-time celebration (Layout)
    return;
  }
  // They came to join a family: creating a new one instead is never right.
  if (invitedEmail) return refuse(InviteErrorCode.NotFound, invitedEmail, email);

  const familyId = uuidv4();
  await setDoc(userRef, newUserRecord(user, email, UserRole.Admin, familyId));
  const family: FamilyDoc = { createdBy: user.uid, members: [user.uid], invites: [] };
  await setDoc(doc(db, "families", familyId), family);
  markWelcome(user.uid, "create"); // the one-time "your vault is ready" scene (Layout)
};

export const logout = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Logout error:", error);
  }
};
