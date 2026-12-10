import { useSyncExternalStore } from "react";
import { getActiveEdit, subscribeActiveEdit } from "@/services/documents/activeEdit";

/** Id of the document whose edit is being saved right now, app-wide, or null. */
export const useActiveDocumentEdit = () => useSyncExternalStore(subscribeActiveEdit, getActiveEdit);
