/**
 * The one-time celebration after someone's first sign-in: "join" for an
 * invited member who just joined a family, "create" for someone who just
 * created their own family vault. completeSignIn marks it on that device;
 * Layout shows it once and then clears it. It is a tiny store rather than a
 * read at mount, because a redirect sign-in can finish after the signed-in
 * shell has already rendered.
 *
 * Stored as "<uid>" (join, the original format) or "create:<uid>".
 */
import { useSyncExternalStore } from "react";
import { readLocal, removeLocal, STORAGE_KEYS, writeLocal } from "./localStore";

export type WelcomeKind = "join" | "create";

const CREATE_PREFIX = "create:";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const markWelcome = (uid: string, kind: WelcomeKind = "join") => {
  writeLocal(STORAGE_KEYS.welcomePending, kind === "create" ? `${CREATE_PREFIX}${uid}` : uid);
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
const pendingValue = () => readLocal(STORAGE_KEYS.welcomePending);

/** Which celebration `uid` has waiting on this device, or null. Another account's is ignored. */
export const useWelcomePending = (uid: string | null | undefined): WelcomeKind | null => {
  const pending = useSyncExternalStore(subscribe, pendingValue, pendingValue);
  if (!uid || !pending) return null;
  if (pending === uid) return "join";
  if (pending === `${CREATE_PREFIX}${uid}`) return "create";
  return null;
};
