import "@testing-library/jest-dom/vitest";
import { cleanup, configure, getConfig } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetFakeFirebase } from "./fakeFirebase";
import { fakeHouseholdFetch, householdApi } from "./fakeHouseholdApi";
import { fakeMembershipFetch, membershipApi } from "./fakeMembershipApi";
import { resetAuthStore } from "@/stores/authStore";
import { resetDocStore } from "@/stores/docStore";
import { resetVaultKeyStore } from "@/stores/vaultKeyStore";
import { kdfSettings } from "@/lib/vaultCrypto";

// PBKDF2 at the real 600,000 rounds costs ~150 ms per derivation; the suites
// derive hundreds of times. The real count is checked in vault.crypto.test.ts.
export const TEST_KDF_ITERATIONS = 1_000;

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

// ---- Testing Library ---------------------------------------------------------
// A findBy*/waitFor re-runs its query every 50 ms and on every DOM mutation, and
// by default each miss pretty-prints the whole page into an error it then
// throws away: tens of ms per React commit on a big page, on the same thread as
// the render being waited for, so under load the wait starved what it waited
// on. Retries (which Testing Library flags) get the bare message; the page is
// still printed once if the wait times out (waitFor's onTimeout) or a getBy* fails.
const elementErrorWithPage = getConfig().getElementError;
configure({
  getElementError: (message, container) => {
    if (!(getConfig() as { _disableExpensiveErrorDiagnostics?: boolean })._disableExpensiveErrorDiagnostics) {
      return elementErrorWithPage(message, container);
    }
    const error = new Error(message ?? "");
    error.name = "TestingLibraryElementError"; // waitFor keeps the caller's stack trace for these
    return error;
  },
});

// ---- the invite email endpoint (api/send-invite.ts) ------------------------
/** Requests the app made to /api/send-invite. Set `status` to make it fail. */
export const inviteEmailApi = { requests: [] as { email: string; authorization: string | null }[], status: 200 };

const realFetch = globalThis.fetch;
const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "/api/membership") return fakeMembershipFetch(init);
  if (url === "/api/household") return fakeHouseholdFetch(init);
  if (url !== "/api/send-invite") return realFetch(input, init);
  const { email } = JSON.parse(String(init?.body)) as { email: string };
  inviteEmailApi.requests.push({ email, authorization: new Headers(init?.headers).get("authorization") });
  return new Response(JSON.stringify(inviteEmailApi.status === 200 ? { sent: true } : { error: "send_failed" }), { status: inviteEmailApi.status });
};

beforeEach(() => {
  inviteEmailApi.requests = [];
  membershipApi.reset();
  householdApi.reset();
  inviteEmailApi.status = 200;
  globalThis.fetch = fakeFetch as typeof fetch;
  // App-wide stores outlive a test's render: start every test from a fresh page load.
  resetAuthStore();
  resetDocStore();
  resetVaultKeyStore();
  kdfSettings.iterations = TEST_KDF_ITERATIONS;
  resetFakeFirebase();
  localStorage.clear();
  setMobileDevice(false);
  window.innerWidth = 1024;
});

afterEach(() => {
  cleanup();
});
