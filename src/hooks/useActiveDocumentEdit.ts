import { useSyncExternalStore } from "react";
import { getActiveEdit, subscribeActiveEdit } from "@/utils/uploadDocument";

/** Id of the document whose edit is being saved right now, app-wide, or null. */
export const useActiveDocumentEdit = () => useSyncExternalStore(subscribeActiveEdit, getActiveEdit);
