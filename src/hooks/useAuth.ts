import { useSyncExternalStore } from "react";
import { getAuthState, subscribeAuth, type AuthState } from "@/stores/authStore";

/** The signed-in user and whether Firebase is still restoring the session. */
export const useAuth = (): AuthState => useSyncExternalStore(subscribeAuth, getAuthState, getAuthState);

/** The signed-in user, or null. */
export const useAuthUser = () => useAuth().user;
