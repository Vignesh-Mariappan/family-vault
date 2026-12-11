import { describe, expect, it, vi } from "vitest";
import {
  buildRemovalEmail,
  downloadUrl,
  handleRemoveMember,
  planRemoval,
  rewriteUrls,
  storagePathFromUrl,
  type MailMessage,
  type RemoveDeps,
  type RemoveEnv,
  type Tx,
} from "../../api/remove-member";

const ENV: RemoveEnv = {
  FIREBASE_SERVICE_ACCOUNT: "{}",
  VITE_FIREBASE_PROJECT_ID: "demo-proj",
  GMAIL_USER: "familyvaultapp@gmail.com",
  GMAIL_APP_PASSWORD: "x",
  APP_URL: "https://family.example.app",
  VITE_FIREBASE_STORAGE_BUCKET: "demo-proj.firebasestorage.app",
};

const BUCKET = "demo-proj.firebasestorage.app";
/** A stored file as the app saves it: a download URL with its original token. */
const file = (path: string, token = "old") => ({ name: path.split("/").pop(), url: downloadUrl(BUCKET, path, token), type: "application/pdf", size: 1 });

type Docs = Record<string, Record<string, unknown>>;
const seed = (): Docs => ({
  "users/maya": {
    email: "maya@example.com",
    displayName: "Maya Raman",
    role: "Admin",
    familyId: "raman",
    documents: { HOME: [{ id: "m1", title: "Deed", files: [file("documents/maya/HOME/m1/deed.pdf"), file("documents/maya/HOME/m1/map.jpg")] }] },
  },
  "users/arjun": {
    email: "arjun@example.com",
    displayName: "Arjun Raman",
    nickName: "AJ",
    role: "Member",
    familyId: "raman",
    documents: { PERSONAL: [{ id: "d1", title: "Passport", files: [file("documents/arjun/PERSONAL/d1/passport.pdf")] }] },
  },
  "users/leela": { email: "leela@example.com", displayName: "Leela", role: "Admin", familyId: "raman" },
  "users/zed": {
    email: "zed@example.com",
    displayName: "Zed",
    role: "Admin",
    familyId: "other",
    documents: { PERSONAL: [{ id: "z1", title: "Z", files: [file("documents/zed/PERSONAL/z1/z.pdf")] }] },
  },
  "families/raman": { createdBy: "maya", members: ["maya", "arjun", "leela", "ghost"], invites: ["dave@example.com"] },
  "families/other": { createdBy: "zed", members: ["zed"], invites: [] },
});

/** In-memory transaction: reads see the store, writes apply together at the end (like Firestore). */
const makeDeps = (docs: Docs = seed()) => {
  const sent: MailMessage[] = [];
  /** Storage objects that exist, with their current download token. */
  const tokens = new Map<string, string>(
    Object.values(docs).flatMap((d) =>
      Object.values((d.documents ?? {}) as Record<string, { files: { url: string }[] }[]>).flatMap((list) =>
        list.flatMap((doc) => doc.files.map((f) => [storagePathFromUrl(f.url, BUCKET)!, "old"] as [string, string]))
      )
    )
  );
  let counter = 0;
  const deps: RemoveDeps = {
    verifyIdToken: vi.fn(async (token: string) => {
      if (!token.startsWith("token:")) throw new Error("bad token");
      return { uid: token.slice(6) };
    }),
    transaction: vi.fn(async (_env, work) => {
      const writes: (() => void)[] = [];
      const tx: Tx = {
        get: async (path) => (docs[path] ? structuredClone(docs[path]) : null),
        set: (path, data) => void writes.push(() => (docs[path] = data)),
        update: (path, data) => void writes.push(() => (docs[path] = { ...docs[path], ...data })),
      };
      const result = await work(tx);
      writes.forEach((w) => w());
      return result;
    }),
    newFamilyId: () => "fam_new",
    sendMail: vi.fn(async (m: MailMessage) => void sent.push(m)),
    newToken: () => `new${++counter}`,
    setDownloadToken: vi.fn(async (path: string, token: string) => {
      if (!tokens.has(path)) return false;
      tokens.set(path, token);
      return true;
    }),
  };
  return { deps, docs, sent, tokens };
};

const post = (body: unknown, token: string | null = "token:maya") =>
  new Request("https://family.example.app/api/remove-member", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/remove-member", () => {
  it("moves the member into a vault of their own and emails them", async () => {
    const { deps, docs, sent } = makeDeps();
    const res = await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: true, emailed: true, linksRevoked: true });
    expect(docs["families/raman"].members).toEqual(["maya", "leela", "ghost"]);
    expect(docs["families/raman"].invites).toEqual(["dave@example.com"]);
    expect(docs["families/fam_new"]).toEqual({ createdBy: "arjun", members: ["arjun"], invites: [] });
    // Same record: role and family change, everything they stored stays.
    expect(docs["users/arjun"]).toMatchObject({ role: "Admin", familyId: "fam_new", documents: { PERSONAL: [{ id: "d1", title: "Passport" }] } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "arjun@example.com", subject: "You're no longer in Maya Raman's family on FamilyVault" });
    expect(sent[0].html).toContain('href="https://family.example.app/login"');
  });

  it("drops a uid that has no record any more (deleted by hand), without creating a family", async () => {
    const { deps, docs, sent } = makeDeps();
    expect((await handleRemoveMember(post({ uid: "ghost" }), ENV, deps)).status).toBe(200);
    expect(docs["families/raman"].members).toEqual(["maya", "arjun", "leela"]);
    expect(docs["families/fam_new"]).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it.each([
    ["a Member", "token:arjun", "leela", 403, "not_admin"],
    ["an Admin of another family", "token:zed", "arjun", 404, "not_a_member"],
    ["an Admin removing themselves", "token:maya", "maya", 400, "cannot_remove_self"],
    ["an Admin removing another Admin", "token:maya", "leela", 403, "cannot_remove_admin"],
    ["someone not in the family", "token:maya", "zed", 404, "not_a_member"],
  ])("refuses %s, and changes nothing", async (_label, token, uid, status, error) => {
    const { deps, docs, sent } = makeDeps();
    const before = structuredClone(docs);
    const res = await handleRemoveMember(post({ uid }, token), ENV, deps);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(docs).toEqual(before);
    expect(sent).toEqual([]);
  });

  it.each([
    ["no token", null],
    ["a bad token", "forged"],
  ])("refuses %s (401)", async (_label, token) => {
    const { deps, docs } = makeDeps();
    const before = structuredClone(docs);
    expect((await handleRemoveMember(post({ uid: "arjun" }, token), ENV, deps)).status).toBe(401);
    expect(docs).toEqual(before);
  });

  it.each([[{}], [{ uid: "" }], [{ uid: "a/b" }], [{ uid: 42 }], ["not json"]])("rejects a bad body %j (400)", async (body) => {
    const { deps } = makeDeps();
    expect((await handleRemoveMember(post(body), ENV, deps)).status).toBe(400);
  });

  it("reports missing configuration before doing anything", async () => {
    const { deps } = makeDeps();
    expect((await handleRemoveMember(post({ uid: "arjun" }), { ...ENV, FIREBASE_SERVICE_ACCOUNT: undefined }, deps)).status).toBe(500);
    expect(deps.verifyIdToken).not.toHaveBeenCalled();
  });

  it("a failed transaction is a 500 with nothing changed", async () => {
    const { deps } = makeDeps();
    deps.transaction = vi.fn(async () => {
      throw new Error("contention");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handleRemoveMember(post({ uid: "arjun" }), ENV, deps)).status).toBe(500);
  });

  it("the removal stands when the email fails or isn't configured", async () => {
    const failing = makeDeps();
    failing.deps.sendMail = vi.fn(async () => {
      throw new Error("535");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleRemoveMember(post({ uid: "arjun" }), ENV, failing.deps);
    expect(await res.json()).toEqual({ removed: true, emailed: false, linksRevoked: true });
    expect(failing.docs["users/arjun"]).toMatchObject({ familyId: "fam_new" });

    const unconfigured = makeDeps();
    const res2 = await handleRemoveMember(post({ uid: "arjun" }), { ...ENV, GMAIL_APP_PASSWORD: undefined }, unconfigured.deps);
    expect(await res2.json()).toEqual({ removed: true, emailed: false, linksRevoked: true });
    expect(unconfigured.deps.sendMail).not.toHaveBeenCalled();
  });

  it("only accepts POST", async () => {
    const { deps } = makeDeps();
    expect((await handleRemoveMember(new Request("https://x/api/remove-member"), ENV, deps)).status).toBe(405);
  });
});

describe("planRemoval", () => {
  it("reads everything before writing (Firestore transactions require it)", async () => {
    const order: string[] = [];
    const docs = seed();
    const tx: Tx = {
      get: async (p) => (order.push(`get ${p}`), docs[p] ?? null),
      set: (p) => void order.push(`set ${p}`),
      update: (p) => void order.push(`update ${p}`),
    };
    await planRemoval(tx, "maya", "arjun", "fam_new");
    const firstWrite = order.findIndex((o) => !o.startsWith("get"));
    expect(order.slice(firstWrite).every((o) => !o.startsWith("get"))).toBe(true);
  });
});

describe("removal email", () => {
  it("escapes the Admin's name and keeps the subject on one line", () => {
    const { html, subject } = buildRemovalEmail({ to: "a@b.co", removedBy: "<b>Maya</b>\r\nBcc: x@y.z", link: "https://x.app" });
    expect(html).not.toContain("<b>Maya</b>");
    expect(html).toContain("&lt;b&gt;Maya&lt;/b&gt;");
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it("tells them their documents are still theirs", () => {
    const { html, text } = buildRemovalEmail({ to: "a@b.co", removedBy: "Maya", link: "https://x.app" });
    expect(html).toContain("Everything you stored is still yours.");
    expect(text).toContain("Open it: https://x.app/login");
  });
});

describe("revoking old file links on removal", () => {
  const urlsOf = (docs: Docs, uid: string) =>
    Object.values(docs[`users/${uid}`].documents as Record<string, { files: { url: string }[] }[]>).flatMap((l) => l.flatMap((d) => d.files.map((f) => f.url)));

  it("gives every file of everyone who was in the family a new token, and saves the new links", async () => {
    const { deps, docs, tokens } = makeDeps();
    await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    // The removed member's files (the family had their links) and the family's (the member had theirs).
    for (const path of ["documents/maya/HOME/m1/deed.pdf", "documents/maya/HOME/m1/map.jpg", "documents/arjun/PERSONAL/d1/passport.pdf"])
      expect(tokens.get(path)).toMatch(/^new\d+$/);
    for (const uid of ["maya", "arjun"]) {
      for (const url of urlsOf(docs, uid)) {
        const path = storagePathFromUrl(url, BUCKET)!;
        expect(url).toBe(downloadUrl(BUCKET, path, tokens.get(path)!));
        expect(url).not.toContain("token=old");
      }
    }
    // Everything else about the documents is unchanged.
    expect((docs["users/maya"].documents as { HOME: { title: string; files: { name: string }[] }[] }).HOME[0]).toMatchObject({
      title: "Deed",
      files: [{ name: "deed.pdf" }, { name: "map.jpg" }],
    });
  });

  it("leaves other families alone", async () => {
    const { deps, docs, tokens } = makeDeps();
    await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect(tokens.get("documents/zed/PERSONAL/z1/z.pdf")).toBe("old");
    expect(urlsOf(docs, "zed")[0]).toContain("token=old");
  });

  it("never touches a file outside the user's own folder or bucket", async () => {
    const docs = seed();
    const foreign = [file("documents/zed/PERSONAL/z1/z.pdf"), { name: "x", url: "https://evil.example/v0/b/x/o/y?token=1" }, { name: "y", url: "not a url" }];
    (docs["users/maya"].documents as { HOME: { files: unknown[] }[] }).HOME[0].files.push(...foreign);
    const { deps, tokens } = makeDeps(docs);
    await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect(tokens.get("documents/zed/PERSONAL/z1/z.pdf")).toBe("old");
    expect(deps.setDownloadToken).not.toHaveBeenCalledWith("documents/zed/PERSONAL/z1/z.pdf", expect.anything(), expect.anything());
  });

  it("skips files that no longer exist, keeping their saved link", async () => {
    const { deps, docs, tokens } = makeDeps();
    tokens.delete("documents/maya/HOME/m1/map.jpg");
    const res = await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect((await res.json()).linksRevoked).toBe(true);
    expect(urlsOf(docs, "maya")[1]).toContain("token=old");
    expect(urlsOf(docs, "maya")[0]).not.toContain("token=old");
  });

  it("keeps a document added while links were being revoked", async () => {
    const { deps, docs } = makeDeps();
    const set = deps.setDownloadToken;
    deps.setDownloadToken = vi.fn(async (path, token, env) => {
      const maya = docs["users/maya"].documents as Record<string, unknown[]>;
      maya.PERSONAL ??= [{ id: "late", title: "Added meanwhile", files: [] }];
      return set(path, token, env);
    });
    await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect((docs["users/maya"].documents as Record<string, unknown[]>).PERSONAL).toEqual([{ id: "late", title: "Added meanwhile", files: [] }]);
  });

  it("the removal stands if revoking fails, and says so", async () => {
    const { deps, docs } = makeDeps();
    deps.setDownloadToken = vi.fn(async () => {
      throw new Error("storage down");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleRemoveMember(post({ uid: "arjun" }), ENV, deps);
    expect(await res.json()).toEqual({ removed: true, emailed: true, linksRevoked: false });
    expect(docs["users/arjun"]).toMatchObject({ familyId: "fam_new" });
  });

  it("can't revoke without the bucket configured, and says so", async () => {
    const { deps } = makeDeps();
    const res = await handleRemoveMember(post({ uid: "arjun" }), { ...ENV, VITE_FIREBASE_STORAGE_BUCKET: undefined }, deps);
    expect((await res.json()).linksRevoked).toBe(false);
    expect(deps.setDownloadToken).not.toHaveBeenCalled();
  });

  it("nothing is revoked when the removal is refused", async () => {
    const { deps } = makeDeps();
    await handleRemoveMember(post({ uid: "leela" }), ENV, deps);
    expect(deps.setDownloadToken).not.toHaveBeenCalled();
  });
});

describe("download URL helpers", () => {
  it("round-trips a path with spaces and slashes", () => {
    const path = "documents/u1/c_x/d1/My scan (1).pdf";
    expect(storagePathFromUrl(downloadUrl(BUCKET, path, "t"), BUCKET)).toBe(path);
  });
  it("rejects other hosts, other buckets and malformed URLs", () => {
    expect(storagePathFromUrl(downloadUrl("other-bucket", "documents/u/x", "t"), BUCKET)).toBeNull();
    expect(storagePathFromUrl("https://evil.example/v0/b/demo-proj.firebasestorage.app/o/x", BUCKET)).toBeNull();
    expect(storagePathFromUrl("nope", BUCKET)).toBeNull();
  });
  it("rewriteUrls returns null when nothing matches", () => {
    expect(rewriteUrls({ A: [{ files: [{ url: "u" }] }] }, new Map([["v", "w"]]))).toBeNull();
    expect(rewriteUrls(undefined, new Map())).toBeNull();
  });
});
