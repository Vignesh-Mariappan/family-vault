/**
 * /api/membership on the in-memory fake: the real handler (api/membership.ts)
 * with Firebase Admin swapped for the fake Firestore, Storage and Auth. Used
 * by the tests (src/test/setup.ts) and by demo mode, so both run the real
 * server rules.
 */
import { handleMembership, type MembershipDeps, type MembershipEnv } from "../../api/membership";
import { authState, runFakeTransaction, storageControl } from "./fakeFirebase";

export const membershipApi = {
  /** Requests the app made, with the caller's uid. */
  requests: [] as { action: string; uid?: string; caller: string }[],
  /** Anything but 200 makes the endpoint fail with that status before doing anything. */
  status: 200,
  /** False: revoking file links fails (the server's linksRevoked: false). */
  linksRevoked: true,
  reset() {
    this.requests = [];
    this.status = 200;
    this.linksRevoked = true;
  },
};

const ENV: MembershipEnv = {
  FIREBASE_SERVICE_ACCOUNT: "{}",
  VITE_FIREBASE_PROJECT_ID: "fake",
  VITE_FIREBASE_STORAGE_BUCKET: "fake-bucket",
  GMAIL_USER: "familyvaultapp@gmail.com",
  GMAIL_APP_PASSWORD: "fake",
  APP_URL: "http://localhost",
};

const deps: MembershipDeps = {
  verifyIdToken: async (token) => {
    if (!token.startsWith("fake-id-token:")) throw new Error("bad token");
    return { uid: token.slice("fake-id-token:".length) };
  },
  transaction: (_env, work) => runFakeTransaction(work),
  newFamilyId: () => `fam_${crypto.randomUUID().slice(0, 8)}`,
  sendMail: async () => {},
  setDownloadToken: async (path, token, mark) => {
    const object = storageControl.objects.get(path);
    if (!object) return false;
    object.token = token;
    object.mark = mark;
    return true;
  },
  listFiles: async (prefix) =>
    [...storageControl.objects.entries()].filter(([path]) => path.startsWith(prefix)).map(([path, o]) => ({ path, ...(o.mark && { mark: o.mark }) })),
  newToken: () => crypto.randomUUID(),
  deleteFiles: async (prefix) => {
    for (const path of [...storageControl.objects.keys()]) if (path.startsWith(prefix)) storageControl.objects.delete(path);
  },
  deleteAuthUser: async (uid) => {
    // The real account is gone; the open app keeps its (now useless) session until it signs out.
    if (authState.popupUser?.uid === uid) authState.popupUser = null;
  },
};

export async function fakeMembershipFetch(init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const body = JSON.parse(String(init?.body ?? "{}")) as { action: string; uid?: string };
  membershipApi.requests.push({ ...body, caller: (headers.get("authorization") ?? "").replace("Bearer fake-id-token:", "") });
  if (membershipApi.status !== 200) return new Response(JSON.stringify({ error: "failed" }), { status: membershipApi.status });
  const env = membershipApi.linksRevoked || body.action === "delete-vault" ? ENV : { ...ENV, VITE_FIREBASE_STORAGE_BUCKET: undefined };
  return handleMembership(new Request("http://localhost/api/membership", { method: "POST", headers, body: init?.body }), env, deps);
}
