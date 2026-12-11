import { getIdToken } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { getActiveEdit, setActiveEdit } from "./documents/activeEdit";
import { EDIT_IN_PROGRESS_MESSAGE } from "./documents/documents.service";

/** Why the server refused a move, in words for the person. */
const MOVE_ERRORS: Record<string, string> = {
  not_in_family: "You're not in a family, so there's no Household to move it to.",
  not_found: "This document no longer exists.",
  invalid_category: "That Household category no longer exists. Choose another one.",
  already_there: "It's already in the Household.",
  cannot_move: "This document has files that can't be moved.",
  changed: "The document changed while it was being moved. Nothing was moved; please try again.",
  not_configured: "Moving isn't set up on the server yet (FIREBASE_SERVICE_ACCOUNT, VITE_FIREBASE_STORAGE_BUCKET).",
};

/**
 * Moves one of your own documents into your family's Household
 * (api/household.ts copies the files inside Storage, then switches the
 * records in one transaction). From then on anyone in the family can change
 * or delete it. Throws an Error with a message for the person when refused.
 */
export const moveToHousehold = async (category: string, documentId: string, toCategory: string): Promise<void> => {
  const user = auth.currentUser;
  if (!user) throw new Error("User not authenticated");
  // Same lock as editing: the move and an edit of the same files must not overlap.
  if (getActiveEdit()) throw new Error(EDIT_IN_PROGRESS_MESSAGE);
  setActiveEdit(documentId);
  try {
    const res = await fetch("/api/household", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await getIdToken(user)}` },
      body: JSON.stringify({ action: "move", category, documentId, toCategory }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(MOVE_ERRORS[body.error ?? ""] ?? "Couldn't move the document. Please try again.");
  } finally {
    setActiveEdit(null);
  }
};
