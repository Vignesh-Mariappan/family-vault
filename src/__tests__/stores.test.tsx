/**
 * Direct tests for the data layer every screen depends on: the ref-counted
 * Firestore document store, structural sharing, the selector hook and the
 * auth store. App-level tests only exercise these indirectly.
 */
import { act, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { db, metrics, authControl, firestoreControl, FakeTimestamp } from "@/test/fakeFirebase";
import {
  attachedListenerCount,
  getDocState,
  IDLE,
  RELEASE_DELAY_MS,
  resetDocStore,
  subscribeDoc,
} from "@/stores/docStore";
import { getAuthState, subscribeAuth } from "@/stores/authStore";
import { replaceEqualDeep, shallowEqual } from "@/lib/structuralSharing";
import { useDocSelector } from "@/hooks/useFirestoreDoc";

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("replaceEqualDeep", () => {
  it("returns the previous reference when nothing changed", () => {
    const prev = { a: 1, list: [{ id: "x" }], nested: { b: [1, 2] } };
    const next = JSON.parse(JSON.stringify(prev));
    expect(replaceEqualDeep(prev, next)).toBe(prev);
  });

  it("keeps unchanged subtrees and replaces only the changed path", () => {
    const prev = { docs: { PERSONAL: [{ id: "1" }], HEALTH: [{ id: "2" }] }, nickName: "Ally" };
    const next = { docs: { PERSONAL: [{ id: "1" }], HEALTH: [{ id: "2" }, { id: "3" }] }, nickName: "Ally" };
    const out = replaceEqualDeep(prev, next);
    expect(out).not.toBe(prev);
    expect(out).toEqual(next);
    expect(out.docs.PERSONAL).toBe(prev.docs.PERSONAL);
    expect(out.docs.HEALTH).not.toBe(prev.docs.HEALTH);
    expect(out.docs.HEALTH[0]).toBe(prev.docs.HEALTH[0]);
  });

  it("detects removed keys, added keys and shorter arrays", () => {
    expect(replaceEqualDeep({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
    expect(replaceEqualDeep({ a: 1 }, { a: 1, b: undefined })).toEqual({ a: 1, b: undefined });
    expect(replaceEqualDeep({ a: 1, b: 2 }, { a: 1, c: 2 })).toEqual({ a: 1, c: 2 });
    expect(replaceEqualDeep([1, 2, 3], [1, 2])).toEqual([1, 2]);
    expect(replaceEqualDeep([1, 2], [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("compares Firestore timestamps by value", () => {
    const prev = { at: new FakeTimestamp(10, 5) };
    expect(replaceEqualDeep(prev, { at: new FakeTimestamp(10, 5) })).toBe(prev);
    expect(replaceEqualDeep(prev, { at: new FakeTimestamp(11, 5) }).at.seconds).toBe(11);
  });

  it("never mixes array and object shapes", () => {
    expect(replaceEqualDeep({ 0: "a" }, ["a"])).toEqual(["a"]);
    expect(Array.isArray(replaceEqualDeep(["a"], { 0: "a" }))).toBe(false);
  });

  it("shallowEqual compares one level only", () => {
    const shared = { x: 1 };
    expect(shallowEqual({ a: shared, b: 1 }, { a: shared, b: 1 })).toBe(true);
    expect(shallowEqual({ a: { x: 1 } }, { a: { x: 1 } })).toBe(false);
    expect(shallowEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(shallowEqual({ a: 1 }, { b: 1 })).toBe(false);
  });
});

describe("docStore", () => {
  it("shares one Firestore listener between readers and publishes once per change", async () => {
    db.set("users/u1", { name: "A" });
    const a = vi.fn();
    const b = vi.fn();
    const offA = subscribeDoc("users/u1", a);
    const offB = subscribeDoc("users/u1", b);
    await flush();

    expect(metrics.subscriptions).toBe(1);
    expect(getDocState("users/u1")).toMatchObject({ status: "ready", exists: true, data: { name: "A" } });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    offA();
    offB();
  });

  it("does not notify when a snapshot carries identical data", async () => {
    db.set("users/u1", { name: "A", list: [1] });
    const onChange = vi.fn();
    const off = subscribeDoc("users/u1", onChange);
    await flush();
    const before = getDocState("users/u1");

    db.set("users/u1", { name: "A", list: [1] });
    await flush();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(getDocState("users/u1")).toBe(before);
    off();
  });

  it("keeps the listener for the grace period, then detaches it", async () => {
    vi.useFakeTimers();
    db.set("users/u1", { name: "A" });
    const off = subscribeDoc("users/u1", () => {});
    await flush();
    off();

    vi.advanceTimersByTime(RELEASE_DELAY_MS - 1);
    expect(attachedListenerCount()).toBe(1);

    // Re-reading inside the grace period reuses the listener.
    const again = subscribeDoc("users/u1", () => {});
    expect(metrics.subscriptions).toBe(1);
    again();

    vi.advanceTimersByTime(RELEASE_DELAY_MS);
    expect(attachedListenerCount()).toBe(0);
    expect(metrics.active).toBe(0);
  });

  it("reports missing documents and listener errors", async () => {
    firestoreControl.denied.add("families/f1");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const offMissing = subscribeDoc("users/none", () => {});
    const offDenied = subscribeDoc("families/f1", () => {});
    await flush();

    expect(getDocState("users/none")).toMatchObject({ status: "ready", exists: false, data: null });
    expect(getDocState("families/f1").status).toBe("error");
    expect(errorLog).toHaveBeenCalled();
    offMissing();
    offDenied();
  });

  it("reset drops idle entries and restarts active ones from loading", async () => {
    db.set("users/u1", { name: "A" });
    const off = subscribeDoc("users/u1", () => {});
    await flush();
    resetDocStore();
    expect(getDocState("users/u1").status).toBe("loading");
    await flush();
    expect(getDocState("users/u1").status).toBe("ready");
    expect(attachedListenerCount()).toBe(1);
    off();
  });
});

describe("useDocSelector", () => {
  it("re-renders only when the selected slice changes", async () => {
    db.set("users/u1", { documents: { PERSONAL: [{ id: "1" }], HEALTH: [] }, nickName: "Ally" });
    let renders = 0;
    const select = (s: { data: { documents: Record<string, unknown[]> } | null }) => s.data?.documents.PERSONAL;
    const Probe = () => {
      renders++;
      useDocSelector("users/u1", select);
      return null;
    };
    render(<Probe />);
    await flush();
    const settled = renders;

    db.update("users/u1", { nickName: "Al" });
    db.update("users/u1", { "documents.HEALTH": [{ id: "h" }] });
    await flush();
    expect(renders).toBe(settled);

    db.update("users/u1", { "documents.PERSONAL": [{ id: "1" }, { id: "2" }] });
    await flush();
    expect(renders).toBe(settled + 1);
  });

  it("returns IDLE for a null path without subscribing", () => {
    const { result } = renderHook(() => useDocSelector(null, (s) => s));
    expect(result.current).toBe(IDLE);
    expect(metrics.subscriptions).toBe(0);
  });

  it("switches documents when the path changes", async () => {
    db.set("users/a", { name: "A" });
    db.set("users/b", { name: "B" });
    let setPath: (p: string) => void = () => {};
    const seen: (string | undefined)[] = [];
    const Probe = () => {
      const [path, set] = useState("users/a");
      setPath = set;
      seen.push(useDocSelector<{ name: string }, string | undefined>(path, (s) => s.data?.name));
      return null;
    };
    render(<Probe />);
    await flush();
    expect(seen.at(-1)).toBe("A");
    const switchedAt = seen.length;
    act(() => setPath("users/b"));
    await flush();
    // Never shows the old document's value under the new path.
    expect(seen.slice(switchedAt)).not.toContain("A");
    expect(seen.at(-1)).toBe("B");
  });
});

describe("authStore", () => {
  it("shares one auth listener, resolves loading and clears cached docs on account change", async () => {
    db.set("users/u1", { name: "A" });
    const off = subscribeAuth(() => {});
    const offDoc = subscribeDoc("users/u1", () => {});
    await flush();
    expect(getAuthState().loading).toBe(false);

    const subscriptionsBefore = metrics.subscriptions;
    await act(async () => authControl.setUser({ uid: "u1", email: "a@x.com", displayName: "A", photoURL: null }));
    expect(getAuthState().user?.uid).toBe("u1");
    // The account changed, so cached documents were dropped and re-read.
    expect(metrics.subscriptions).toBe(subscriptionsBefore + 1);
    expect(metrics.active).toBe(1);
    expect(getDocState("users/u1").status).toBe("ready");

    // Same account again (token refresh): no reset, no re-read.
    await act(async () => authControl.setUser({ uid: "u1", email: "a@x.com", displayName: "A", photoURL: null }));
    expect(metrics.subscriptions).toBe(subscriptionsBefore + 1);

    offDoc();
    off();
  });
});
