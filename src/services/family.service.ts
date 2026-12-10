import { arrayRemove, arrayUnion, doc, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

/** Adds an email to the family's invites (stored lower-cased). Firestore rules allow Admins only. */
export const inviteMember = async (email: string, familyId: string) => {
  if (!email || !familyId) throw new Error("Email is required");
  if (!auth.currentUser) throw new Error("User not authenticated");
  await updateDoc(doc(db, "families", familyId), { invites: arrayUnion(email.toLowerCase()) });
};

export const removeInvite = (familyId: string, email: string) =>
  updateDoc(doc(db, "families", familyId), { invites: arrayRemove(email) });

export const NICKNAME_MAX_LENGTH = 50;

export const updateNickname = (uid: string, nickName: string) => updateDoc(doc(db, "users", uid), { nickName });
