/**
 * The one-time welcome for someone who just joined a family by invitation.
 * completeSignIn marks it (with the new member's uid) on the device they
 * joined from; Layout shows the celebration once and then clears it. It is
 * a tiny store rather than a read at mount, because a redirect sign-in can
 * finish after the signed-in shell has already rendered.
 */
import { useSyncExternalStore } from "react";
import { readLocal, removeLocal, STORAGE_KEYS, writeLocal } from "./localStore";

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const markWelcome = (uid: string) => {
  writeLocal(STORAGE_KEYS.welcomePending, uid);
  notify();
};

export const clearWelcome = () => {
  removeLocal(STORAGE_KEYS.welcomePending);
  notify();
};

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};
const pendingUid = () => readLocal(STORAGE_KEYS.welcomePending);

/** True when `uid` joined on this device and hasn't seen the welcome yet. */
export const useWelcomePending = (uid: string | null | undefined) => {
  const pending = useSyncExternalStore(subscribe, pendingUid, pendingUid);
  return !!uid && pending === uid;
};
