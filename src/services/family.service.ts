import { arrayRemove, arrayUnion, doc, updateDoc } from "firebase/firestore";
import { getIdToken } from "firebase/auth";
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

/** Why the server refused a removal, in words for the Admin. */
const REMOVE_ERRORS: Record<string, string> = {
  not_admin: "Only an Admin can remove members.",
  cannot_remove_self: "You can't remove yourself.",
  cannot_remove_admin: "Admins can't be removed.",
  not_a_member: "They're no longer in the family.",
  not_configured: "Removing members isn't set up on the server yet (FIREBASE_SERVICE_ACCOUNT).",
};

/**
 * Removes a member from the caller's family (api/remove-member.ts). They
 * move to a vault of their own and keep everything they stored; Firestore
 * rules allow no client to change membership, so the server does it.
 * Throws an Error with a message for the Admin when it was refused.
 */
export const removeMember = async (uid: string): Promise<{ emailed: boolean; linksRevoked: boolean }> => {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  const res = await fetch("/api/remove-member", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${await getIdToken(user)}` },
    body: JSON.stringify({ uid }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; emailed?: boolean; linksRevoked?: boolean };
  if (!res.ok) throw new Error(REMOVE_ERRORS[body.error ?? ""] ?? "Couldn't remove the member. Please try again.");
  return { emailed: body.emailed === true, linksRevoked: body.linksRevoked === true };
};

export const removeInvite = (familyId: string, email: string) =>
  updateDoc(doc(db, "families", familyId), { invites: arrayRemove(email) });

export const NICKNAME_MAX_LENGTH = 50;

export const updateNickname = (uid: string, nickName: string) => updateDoc(doc(db, "users", uid), { nickName });
