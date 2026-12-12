import { arrayRemove, arrayUnion, deleteField, doc, updateDoc } from "firebase/firestore";
import { getIdToken, signOut } from "firebase/auth";
import { auth, db } from "@/lib/firebase";

/** Adds an email to the family's invites (stored lower-cased). Firestore rules allow Admins only. */
export const addInvite = async (email: string, familyId: string) => {
  if (!email || !familyId) throw new Error("Email is required");
  if (!auth.currentUser) throw new Error("User not authenticated");
  await updateDoc(doc(db, "families", familyId), { invites: arrayUnion(email.toLowerCase()) });
};

/**
 * Emails the invitation (api/send-invite.ts, from familyvaultapp@gmail.com).
 * The server only sends to an address already in the caller's family invites,
 * so call it after addInvite. Throws if the email was not sent.
 */
export const sendInviteEmail = async (email: string) => {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  const res = await fetch("/api/send-invite", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await getIdToken(user)}` },
    body: JSON.stringify({ email: email.toLowerCase() }),
  });
  if (!res.ok) throw new Error(`Invite email failed (${res.status})`);
};

/**
 * Invites someone: saves the invite, then emails them. The invite stands even
 * if the email fails (they can still join by signing in), so the result says
 * whether the email went out instead of throwing.
 */
export const inviteMember = async (email: string, familyId: string): Promise<{ emailed: boolean }> => {
  await addInvite(email, familyId);
  try {
    await sendInviteEmail(email);
    return { emailed: true };
  } catch (error) {
    console.error("Invite saved, but the email was not sent:", error);
    return { emailed: false };
  }
};

/** Why the server refused a membership change, in words for the person who asked. */
const MEMBERSHIP_ERRORS: Record<string, string> = {
  not_admin: "Only an Admin can do that.",
  cannot_remove_self: "You can't remove yourself. Use Leave family instead.",
  cannot_remove_admin: "Admins can't be removed.",
  not_a_member: "They're no longer in the family.",
  already_admin: "They're already an Admin.",
  no_family: "You're not in a family.",
  alone: "You're the only one in this vault, so there's no family to leave.",
  last_admin: "You're the only Admin. Make someone else an Admin first.",
  not_alone: "Someone else is in this vault now, so it can't be deleted.",
  changed: "Your vault changed while it was being deleted. Please try again.",
  not_configured: "This isn't set up on the server yet (FIREBASE_SERVICE_ACCOUNT, VITE_FIREBASE_STORAGE_BUCKET).",
};

type MembershipAction = "remove" | "promote" | "leave" | "revoke-links" | "delete-vault";

const FAILED: Record<MembershipAction, string> = {
  remove: "Couldn't remove the member. Please try again.",
  promote: "Couldn't make them an Admin. Please try again.",
  leave: "Couldn't leave the family. Please try again.",
  "revoke-links": "Couldn't switch off the old file links. Please try again.",
  "delete-vault": "Couldn't delete the vault. Please try again.",
};

/**
 * Calls api/membership.ts, which makes every membership change: Firestore
 * rules let no client change `members`, `role` or `familyId`. Throws an Error
 * with a message for the person when it was refused.
 */
async function changeMembership<T extends object>(action: MembershipAction, uid?: string): Promise<Partial<T>> {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  const res = await fetch("/api/membership", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await getIdToken(user)}` },
    body: JSON.stringify(uid ? { action, uid } : { action }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
  if (!res.ok) throw new Error(MEMBERSHIP_ERRORS[body.error ?? ""] ?? FAILED[action]);
  return body;
}

/**
 * Removes a Member from the caller's family. They move to a vault of their
 * own and keep everything they stored, and get an email.
 */
export const removeMember = async (uid: string): Promise<{ emailed: boolean; linksRevoked: boolean }> => {
  const body = await changeMembership<{ emailed: boolean; linksRevoked: boolean }>("remove", uid);
  return { emailed: body.emailed === true, linksRevoked: body.linksRevoked === true };
};

/**
 * Finishes switching off old file links after a remove or leave whose
 * revocation didn't finish (an Admin only). True once every link is off;
 * false if it ran out of time again (call it again: done files are skipped).
 */
export const finishLinkRevocation = async (): Promise<boolean> => {
  const body = await changeMembership<{ linksRevoked: boolean }>("revoke-links");
  return body.linksRevoked === true;
};

/** Makes a Member of the caller's family an Admin. */
export const makeAdmin = async (uid: string): Promise<void> => {
  await changeMembership("promote", uid);
};

let familyChangeExpected = false;
/**
 * True once after the signed-in user changed their own family (Leave), so the
 * "you're no longer part of that family" notice, meant for someone who was
 * removed, stays quiet.
 */
export const consumeExpectedFamilyChange = () => {
  const expected = familyChangeExpected;
  familyChangeExpected = false;
  return expected;
};

/**
 * The caller leaves their family for a vault of their own, keeping what they
 * stored. The last Admin must make someone else an Admin first.
 */
export const leaveFamily = async (): Promise<{ linksRevoked: boolean }> => {
  familyChangeExpected = true;
  try {
    const body = await changeMembership<{ linksRevoked: boolean }>("leave");
    return { linksRevoked: body.linksRevoked === true };
  } catch (error) {
    familyChangeExpected = false;
    throw error;
  }
};

/**
 * Deletes the caller's vault for good (only when they're alone in it): every
 * file, document, password, the family and their sign-in account. Then signs
 * out. Signing in again with Google starts a new, empty vault.
 */
export const deleteVault = async (): Promise<void> => {
  await changeMembership("delete-vault");
  await signOut(auth).catch((error) => console.error("Sign-out after deleting the vault failed:", error));
};

export const removeInvite = (familyId: string, email: string) =>
  updateDoc(doc(db, "families", familyId), { invites: arrayRemove(email) });

export const NICKNAME_MAX_LENGTH = 50;

export const updateNickname = (uid: string, nickName: string) => updateDoc(doc(db, "users", uid), { nickName });

/** Matches firestore.rules (families: validName). */
export const FAMILY_NAME_MAX_LENGTH = 40;

/** Admin only (rules). An empty name goes back to the default, "<Admin>'s Family". */
export const renameFamily = (familyId: string, rawName: string) => {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (name.length > FAMILY_NAME_MAX_LENGTH) throw new Error(`Use at most ${FAMILY_NAME_MAX_LENGTH} characters.`);
  return updateDoc(doc(db, "families", familyId), { name: name || deleteField() });
};
