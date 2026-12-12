import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { getDownloadURL, ref, uploadBytes, type FirebaseStorage } from "firebase/storage";
import { deleteApp, initializeApp, type App } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import { REVOCATION_MARK, replaceDownloadToken } from "../api/membership";

/*
 * Download URLs carry a token and bypass security rules. Removing a member
 * (api/membership.ts) gives every family file a new token and saves the
 * new links, so links the removed member saw stop working.
 *
 * What the emulator can and cannot show: it runs the real Admin SDK call and
 * serves URLs with the new token. But it *merges* tokens written to
 * firebaseStorageDownloadTokens into its own list (firebase-tools
 * lib/emulator/storage/metadata.js setDownloadTokensFromCustomMetadata), so an
 * old token keeps working there. Production Firebase reads that metadata as
 * the token list, so replacing it revokes old links: check it there (README →
 * Removing a member → "Check old links are revoked").
 */
const PROJECT = "demo-familyvault";
const PATH = "documents/arjun/PERSONAL/d1/passport.pdf";
let env: RulesTestEnvironment;
let admin: App;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    storage: { rules: readFileSync("storage.rules", "utf8"), host: "127.0.0.1", port: 9199 },
  });
  process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= "127.0.0.1:9199";
  admin = initializeApp({ projectId: PROJECT }, "token-test");
});
afterAll(async () => {
  await env?.cleanup();
  if (admin) await deleteApp(admin);
});

/** Uploaded and linked the way the app does it (fileUpload.ts: upload, then getDownloadURL). */
const uploadWithLink = async () => {
  let url = "";
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fileRef = ref(ctx.storage() as unknown as FirebaseStorage, PATH);
    await uploadBytes(fileRef, new Uint8Array([7, 7, 7]));
    url = await getDownloadURL(fileRef);
  });
  return url;
};

describe("replacing a file's download token (Admin SDK)", () => {
  it("download URLs are checked: a made-up token is refused", async () => {
    const url = new URL(await uploadWithLink());
    expect((await fetch(url)).status).toBe(200);
    url.searchParams.set("token", "made-up");
    expect((await fetch(url)).status).toBe(403);
  });

  it("after replacing, a link with the new token serves the file", async () => {
    const oldUrl = await uploadWithLink();
    const bucket = decodeURIComponent(new URL(oldUrl).pathname.split("/")[3]);
    expect(await replaceDownloadToken(getStorage(admin).bucket(bucket).file(PATH), "fresh-token")).toBe(true);

    const newUrl = new URL(oldUrl);
    newUrl.searchParams.set("token", "fresh-token");
    const res = await fetch(newUrl);
    expect(res.status).toBe(200);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([7, 7, 7]);
  });

  it("marks the object with the revocation id, and listing returns the mark (how a resumed run skips done files)", async () => {
    const oldUrl = await uploadWithLink();
    const bucket = getStorage(admin).bucket(decodeURIComponent(new URL(oldUrl).pathname.split("/")[3]));
    expect(await replaceDownloadToken(bucket.file(PATH), "t2", "rev-42")).toBe(true);
    const [files] = await bucket.getFiles({ prefix: "documents/arjun/" });
    expect(files.find((f) => f.name === PATH)?.metadata.metadata?.[REVOCATION_MARK]).toBe("rev-42");
  });

  it("reports a missing file instead of failing", async () => {
    expect(await replaceDownloadToken(getStorage(admin).bucket(`${PROJECT}.appspot.com`).file("documents/nobody/x.pdf"), "t")).toBe(false);
  });
});
