/**
 * /api/household on the in-memory fake: the real handler (api/household.ts)
 * with Firebase Admin swapped for the fake Firestore and Storage. Used by the
 * tests (src/test/setup.ts) and by demo mode.
 */
import { handleHousehold, type HouseholdDeps, type HouseholdEnv } from "../../api/household";
import { pathFromDownloadUrl } from "@/lib/storedFile";
import { runFakeTransaction, storageControl } from "./fakeFirebase";

export const householdApi = {
  requests: [] as { body: Record<string, unknown>; caller: string }[],
  /** Anything but 200 makes the endpoint fail with that status before doing anything. */
  status: 200,
  /** Make copying a file fail (e.g. a Storage outage halfway). */
  failCopy: (_path: string) => false,
  reset() {
    this.requests = [];
    this.status = 200;
    this.failCopy = () => false;
  },
};

const ENV: HouseholdEnv = { FIREBASE_SERVICE_ACCOUNT: "{}", VITE_FIREBASE_PROJECT_ID: "fake", VITE_FIREBASE_STORAGE_BUCKET: "fake-bucket" };

const deps: HouseholdDeps = {
  verifyIdToken: async (token) => {
    if (!token.startsWith("fake-id-token:")) throw new Error("bad token");
    return { uid: token.slice("fake-id-token:".length) };
  },
  transaction: (_env, work) => runFakeTransaction(work),
  pathFromUrl: (url) => pathFromDownloadUrl(url),
  copyFile: async (from, to) => {
    const object = storageControl.objects.get(from);
    if (!object || householdApi.failCopy(from)) throw new Error(`copy failed: ${from}`);
    // A new token nobody is given, as the real copyFile does.
    storageControl.objects.set(to, { ...object, token: crypto.randomUUID() });
  },
  deleteFile: async (path) => void storageControl.objects.delete(path),
  newAttemptId: () => crypto.randomUUID().slice(0, 8),
  now: () => new Date().toISOString(),
};

export async function fakeHouseholdFetch(init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  householdApi.requests.push({ body, caller: (headers.get("authorization") ?? "").replace("Bearer fake-id-token:", "") });
  if (householdApi.status !== 200) return new Response(JSON.stringify({ error: "failed" }), { status: householdApi.status });
  return handleHousehold(new Request("http://localhost/api/household", { method: "POST", headers, body: init?.body }), ENV, deps);
}
