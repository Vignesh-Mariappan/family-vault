import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetFakeFirebase, runFakeTransaction } from "./fakeFirebase";
import { planRemoval } from "../../api/remove-member";
import { resetAuthStore } from "@/stores/authStore";
import { resetDocStore } from "@/stores/docStore";

vi.mock("firebase/app", () => ({ initializeApp: () => ({ name: "fake-app" }) }));
vi.mock("firebase/auth", async () => (await import("./fakeFirebase")).auth);
vi.mock("firebase/firestore", async () => (await import("./fakeFirebase")).firestore);
vi.mock("firebase/storage", async () => (await import("./fakeFirebase")).storage);

// ---- browser APIs jsdom lacks --------------------------------------------
const mediaState = { mobile: false };
export const setMobileDevice = (mobile: boolean) => {
  mediaState.mobile = mobile;
};

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => {
    const touch = query.includes("pointer: coarse");
    const narrow = /max-width:\s*(\d+)px/.exec(query);
    const matches = touch ? mediaState.mobile : narrow ? window.innerWidth <= Number(narrow[1]) : false;
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    };
  },
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.scrollTo ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
URL.createObjectURL ??= () => "blob:fake";
URL.revokeObjectURL ??= () => {};

// jsdom never fires animationend; Radix/vaul would keep closed drawers mounted
// (and the rest of the page aria-hidden) forever.
const noAnimations = document.createElement("style");
noAnimations.textContent = "*, *::before, *::after { animation: none !important; animation-name: none !important; }";
document.head.appendChild(noAnimations);

// ---- the invite email endpoint (api/send-invite.ts) ------------------------
/** Requests the app made to /api/send-invite. Set `status` to make it fail. */
export const inviteEmailApi = { requests: [] as { email: string; authorization: string | null }[], status: 200 };

/** Requests to /api/remove-member. 200 runs the real server rules (planRemoval) on the fake Firestore. */
export const removeMemberApi = { requests: [] as { uid: string; caller: string }[], status: 200, linksRevoked: true };

const fakeRemoveMember = async (init?: RequestInit) => {
  const caller = (new Headers(init?.headers).get("authorization") ?? "").replace("Bearer fake-id-token:", "");
  const { uid } = JSON.parse(String(init?.body)) as { uid: string };
  removeMemberApi.requests.push({ uid, caller });
  if (removeMemberApi.status !== 200) return new Response(JSON.stringify({ error: "failed" }), { status: removeMemberApi.status });
  const result = await runFakeTransaction((tx) => planRemoval(tx, caller, uid, `fam_${uid}_solo`));
  return result.ok
    ? new Response(JSON.stringify({ removed: true, emailed: true, linksRevoked: removeMemberApi.linksRevoked }), { status: 200 })
    : new Response(JSON.stringify({ error: result.error }), { status: result.status });
};

const realFetch = globalThis.fetch;
const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "/api/remove-member") return fakeRemoveMember(init);
  if (url !== "/api/send-invite") return realFetch(input, init);
  const { email } = JSON.parse(String(init?.body)) as { email: string };
  inviteEmailApi.requests.push({ email, authorization: new Headers(init?.headers).get("authorization") });
  return new Response(JSON.stringify(inviteEmailApi.status === 200 ? { sent: true } : { error: "send_failed" }), { status: inviteEmailApi.status });
};

beforeEach(() => {
  inviteEmailApi.requests = [];
  removeMemberApi.requests = [];
  removeMemberApi.status = 200;
  removeMemberApi.linksRevoked = true;
  inviteEmailApi.status = 200;
  globalThis.fetch = fakeFetch as typeof fetch;
  // App-wide stores outlive a test's render: start every test from a fresh page load.
  resetAuthStore();
  resetDocStore();
  resetFakeFirebase();
  localStorage.clear();
  setMobileDevice(false);
  window.innerWidth = 1024;
});

afterEach(() => {
  cleanup();
});
