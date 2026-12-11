import { describe, expect, it, vi } from "vitest";
import {
  buildRemovalEmail,
  downloadUrl,
  finishVaultDeletion,
  handleMembership,
  planLeave,
  planPromotion,
  planRemoval,
  planVaultDeletion,
  rewriteUrls,
  storagePathFromUrl,
  type MailMessage,
  type MembershipDeps,
  type MembershipEnv,
  type Tx,
} from "../../api/membership";

const ENV: MembershipEnv = {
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
  "households/raman": { documents: { HOME: [{ id: "h1", title: "Boiler", files: [file("household/raman/HOME/h1/boiler.pdf")] }] } },
  "households/other": { documents: { HOME: [{ id: "o1", title: "Lease", files: [file("household/other/HOME/o1/lease.pdf")] }] } },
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
  const deletedAccounts: string[] = [];
  const deps: MembershipDeps = {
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
        delete: (path) => void writes.push(() => delete docs[path]),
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
    deleteFiles: vi.fn(async (prefix: string) => {
      for (const path of [...tokens.keys()]) if (path.startsWith(prefix)) tokens.delete(path);
    }),
    deleteAuthUser: vi.fn(async (uid: string) => void deletedAccounts.push(uid)),
  };
  return { deps, docs, sent, tokens, deletedAccounts };
};

const post = (body: unknown, token: string | null = "token:maya") =>
  new Request("https://family.example.app/api/membership", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/membership", () => {
  it("moves the member into a vault of their own and emails them", async () => {
    const { deps, docs, sent } = makeDeps();
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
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
    expect((await handleMembership(post({ action: "remove", uid: "ghost" }), ENV, deps)).status).toBe(200);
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
    const res = await handleMembership(post({ action: "remove", uid }, token), ENV, deps);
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
    expect((await handleMembership(post({ action: "remove", uid: "arjun" }, token), ENV, deps)).status).toBe(401);
    expect(docs).toEqual(before);
  });

  it.each([
    [{}, "invalid_action"],
    ["not json", "invalid_action"],
    [{ action: "explode" }, "invalid_action"],
    [{ action: "remove" }, "invalid_uid"],
    [{ action: "remove", uid: "" }, "invalid_uid"],
    [{ action: "remove", uid: "a/b" }, "invalid_uid"],
    [{ action: "promote", uid: 42 }, "invalid_uid"],
  ])("rejects a bad body %j (400)", async (body, error) => {
    const { deps, docs } = makeDeps();
    const before = structuredClone(docs);
    const res = await handleMembership(post(body), ENV, deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(docs).toEqual(before);
  });

  it("reports missing configuration before doing anything", async () => {
    const { deps } = makeDeps();
    expect((await handleMembership(post({ action: "remove", uid: "arjun" }), { ...ENV, FIREBASE_SERVICE_ACCOUNT: undefined }, deps)).status).toBe(500);
    expect(deps.verifyIdToken).not.toHaveBeenCalled();
  });

  it("a failed transaction is a 500 with nothing changed", async () => {
    const { deps } = makeDeps();
    deps.transaction = vi.fn(async () => {
      throw new Error("contention");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps)).status).toBe(500);
  });

  it("the removal stands when the email fails or isn't configured", async () => {
    const failing = makeDeps();
    failing.deps.sendMail = vi.fn(async () => {
      throw new Error("535");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, failing.deps);
    expect(await res.json()).toEqual({ removed: true, emailed: false, linksRevoked: true });
    expect(failing.docs["users/arjun"]).toMatchObject({ familyId: "fam_new" });

    const unconfigured = makeDeps();
    const res2 = await handleMembership(post({ action: "remove", uid: "arjun" }), { ...ENV, GMAIL_APP_PASSWORD: undefined }, unconfigured.deps);
    expect(await res2.json()).toEqual({ removed: true, emailed: false, linksRevoked: true });
    expect(unconfigured.deps.sendMail).not.toHaveBeenCalled();
  });

  it("only accepts POST", async () => {
    const { deps } = makeDeps();
    expect((await handleMembership(new Request("https://x/api/membership"), ENV, deps)).status).toBe(405);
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
      delete: (p) => void order.push(`delete ${p}`),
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
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    // The removed member's files (the family had their links) and the family's (the member had theirs).
    for (const path of ["documents/maya/HOME/m1/deed.pdf", "documents/maya/HOME/m1/map.jpg", "documents/arjun/PERSONAL/d1/passport.pdf"])
      expect(tokens.get(path)).toMatch(/^new\d+$/);
    // The Household's too: the removed member had its links, and it stays with the family.
    expect(tokens.get("household/raman/HOME/h1/boiler.pdf")).toMatch(/^new\d+$/);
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
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    expect(tokens.get("documents/zed/PERSONAL/z1/z.pdf")).toBe("old");
    expect(urlsOf(docs, "zed")[0]).toContain("token=old");
    expect(tokens.get("household/other/HOME/o1/lease.pdf")).toBe("old");
    expect(JSON.stringify(docs["households/other"])).toContain("token=old");
  });

  it("a Household link into someone's own folder is left alone (only the Household's folder counts)", async () => {
    const docs = seed();
    docs["households/raman"] = { documents: { HOME: [{ id: "x", title: "X", files: [file("documents/zed/PERSONAL/z1/z.pdf")] }] } };
    const { deps, tokens } = makeDeps(docs);
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    expect(tokens.get("documents/zed/PERSONAL/z1/z.pdf")).toBe("old");
  });

  it("renews the Household's saved links, and a family without a Household is fine", async () => {
    const { deps, docs, tokens } = makeDeps();
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    const saved = JSON.stringify(docs["households/raman"]);
    expect(saved).not.toContain("token=old");
    expect(saved).toContain(`token=${tokens.get("household/raman/HOME/h1/boiler.pdf")}`);

    const bare = seed();
    delete bare["households/raman"];
    const second = makeDeps(bare);
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, second.deps);
    expect(await res.json()).toMatchObject({ linksRevoked: true });
    expect(second.docs["households/raman"]).toBeUndefined();
  });

  it("never touches a file outside the user's own folder or bucket", async () => {
    const docs = seed();
    const foreign = [file("documents/zed/PERSONAL/z1/z.pdf"), { name: "x", url: "https://evil.example/v0/b/x/o/y?token=1" }, { name: "y", url: "not a url" }];
    (docs["users/maya"].documents as { HOME: { files: unknown[] }[] }).HOME[0].files.push(...foreign);
    const { deps, tokens } = makeDeps(docs);
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    expect(tokens.get("documents/zed/PERSONAL/z1/z.pdf")).toBe("old");
    expect(deps.setDownloadToken).not.toHaveBeenCalledWith("documents/zed/PERSONAL/z1/z.pdf", expect.anything(), expect.anything());
  });

  it("skips files that no longer exist, keeping their saved link", async () => {
    const { deps, docs, tokens } = makeDeps();
    tokens.delete("documents/maya/HOME/m1/map.jpg");
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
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
    await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    expect((docs["users/maya"].documents as Record<string, unknown[]>).PERSONAL).toEqual([{ id: "late", title: "Added meanwhile", files: [] }]);
  });

  it("the removal stands if revoking fails, and says so", async () => {
    const { deps, docs } = makeDeps();
    deps.setDownloadToken = vi.fn(async () => {
      throw new Error("storage down");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), ENV, deps);
    expect(await res.json()).toEqual({ removed: true, emailed: true, linksRevoked: false });
    expect(docs["users/arjun"]).toMatchObject({ familyId: "fam_new" });
  });

  it("can't revoke without the bucket configured, and says so", async () => {
    const { deps } = makeDeps();
    const res = await handleMembership(post({ action: "remove", uid: "arjun" }), { ...ENV, VITE_FIREBASE_STORAGE_BUCKET: undefined }, deps);
    expect((await res.json()).linksRevoked).toBe(false);
    expect(deps.setDownloadToken).not.toHaveBeenCalled();
  });

  it("nothing is revoked when the removal is refused", async () => {
    const { deps } = makeDeps();
    await handleMembership(post({ action: "remove", uid: "leela" }), ENV, deps);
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

/** A transaction that records the order of its calls (and writes nothing). */
const recordingTx = (docs: Docs) => {
  const order: string[] = [];
  const tx: Tx = {
    get: async (p) => (order.push(`get ${p}`), docs[p] ?? null),
    set: (p) => void order.push(`set ${p}`),
    update: (p) => void order.push(`update ${p}`),
    delete: (p) => void order.push(`delete ${p}`),
  };
  const readsComeFirst = () => {
    const firstWrite = order.findIndex((o) => !o.startsWith("get"));
    return firstWrite > 0 && order.slice(firstWrite).every((o) => !o.startsWith("get"));
  };
  return { tx, order, readsComeFirst };
};

describe("promote", () => {
  it("an Admin makes a Member an Admin, and nothing else changes", async () => {
    const { deps, docs, sent } = makeDeps();
    const before = structuredClone(docs);
    const res = await handleMembership(post({ action: "promote", uid: "arjun" }), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ promoted: true });
    expect(docs["users/arjun"]).toEqual({ ...before["users/arjun"], role: "Admin" });
    expect({ ...docs, "users/arjun": before["users/arjun"] }).toEqual(before);
    expect(sent).toEqual([]);
    expect(deps.setDownloadToken).not.toHaveBeenCalled();
  });

  it.each([
    ["a Member", "token:arjun", "arjun", 403, "not_admin"],
    ["an Admin promoting an Admin", "token:maya", "leela", 409, "already_admin"],
    ["an Admin promoting themselves", "token:maya", "maya", 409, "already_admin"],
    ["someone in another family", "token:maya", "zed", 404, "not_a_member"],
    ["a uid without a record", "token:maya", "ghost", 404, "not_a_member"],
    ["an Admin of another family", "token:zed", "arjun", 404, "not_a_member"],
  ])("refuses %s, and changes nothing", async (_label, token, uid, status, error) => {
    const { deps, docs } = makeDeps();
    const before = structuredClone(docs);
    const res = await handleMembership(post({ action: "promote", uid }, token), ENV, deps);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(docs).toEqual(before);
  });

  it("reads before writing", async () => {
    const { tx, readsComeFirst } = recordingTx(seed());
    expect((await planPromotion(tx, "maya", "arjun")).ok).toBe(true);
    expect(readsComeFirst()).toBe(true);
  });
});

describe("leave", () => {
  const urlsOf = (docs: Docs, uid: string) =>
    JSON.stringify((docs[`users/${uid}`].documents as Record<string, unknown>) ?? {});

  it("a Member moves to a vault of their own, keeps their documents, and every family link is renewed", async () => {
    const { deps, docs, sent, tokens } = makeDeps();
    const zedBefore = urlsOf(docs, "zed");
    const res = await handleMembership(post({ action: "leave" }, "token:arjun"), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ left: true, linksRevoked: true });
    expect(docs["families/raman"].members).toEqual(["maya", "leela", "ghost"]);
    expect(docs["families/fam_new"]).toEqual({ createdBy: "arjun", members: ["arjun"], invites: [] });
    expect(docs["users/arjun"]).toMatchObject({ familyId: "fam_new", role: "Admin" });
    expect(urlsOf(docs, "arjun")).toContain("passport.pdf");
    // The Household stays with the family, with new links the leaver never sees.
    expect(tokens.get("household/raman/HOME/h1/boiler.pdf")).not.toBe("old");
    expect(JSON.stringify(docs["households/raman"])).toContain("boiler.pdf");
    // Old tokens are gone for the leaver's and the family's files; other families are untouched.
    expect(tokens.get("documents/arjun/PERSONAL/d1/passport.pdf")).not.toBe("old");
    expect(tokens.get("documents/maya/HOME/m1/deed.pdf")).not.toBe("old");
    expect(urlsOf(docs, "maya")).not.toContain("token=old");
    expect(urlsOf(docs, "zed")).toBe(zedBefore);
    expect(sent).toEqual([]);
  });

  it("an Admin may leave while another Admin stays", async () => {
    const { deps, docs } = makeDeps();
    const res = await handleMembership(post({ action: "leave" }, "token:maya"), ENV, deps);
    expect(res.status).toBe(200);
    expect(docs["families/raman"].members).toEqual(["arjun", "leela", "ghost"]);
    expect(docs["users/maya"]).toMatchObject({ familyId: "fam_new", role: "Admin" });
  });

  it("the last Admin can't leave", async () => {
    const docs = seed();
    docs["users/leela"].role = "Member";
    const { deps } = makeDeps(docs);
    const before = structuredClone(docs);
    const res = await handleMembership(post({ action: "leave" }, "token:maya"), ENV, deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "last_admin" });
    expect(docs).toEqual(before);
  });

  it("an Admin of a family whose other 'Admin' left long ago can't leave either", async () => {
    const docs = seed();
    docs["users/leela"].familyId = "elsewhere"; // still listed in members, but no longer theirs
    const { deps } = makeDeps(docs);
    const res = await handleMembership(post({ action: "leave" }, "token:maya"), ENV, deps);
    expect(await res.json()).toEqual({ error: "last_admin" });
  });

  it.each([
    ["someone alone in their vault", "token:zed", 409, "alone"],
    ["someone with no record", "token:nobody", 404, "no_family"],
  ])("refuses %s, and changes nothing", async (_label, token, status, error) => {
    const { deps, docs } = makeDeps();
    const before = structuredClone(docs);
    const res = await handleMembership(post({ action: "leave" }, token), ENV, deps);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(docs).toEqual(before);
  });

  it("a uid without a record doesn't count as company", async () => {
    const docs = seed();
    docs["families/other"].members = ["zed", "ghost"];
    const { deps } = makeDeps(docs);
    expect(await (await handleMembership(post({ action: "leave" }, "token:zed"), ENV, deps)).json()).toEqual({ error: "alone" });
  });

  it("reads before writing", async () => {
    const { tx, readsComeFirst } = recordingTx(seed());
    expect((await planLeave(tx, "arjun", "fam_new")).ok).toBe(true);
    expect(readsComeFirst()).toBe(true);
  });
});

describe("delete-vault", () => {
  it("someone alone loses their files, records, password vault and account; nobody else's", async () => {
    const seeded = seed();
    seeded["vaults/zed"] = { version: 1, entries: [] };
    seeded["vaults/maya"] = { version: 1, entries: [] };
    const { deps, docs, tokens, deletedAccounts } = makeDeps(seeded);
    const res = await handleMembership(post({ action: "delete-vault" }, "token:zed"), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, accountDeleted: true });
    expect(docs["users/zed"]).toBeUndefined();
    expect(docs["vaults/zed"]).toBeUndefined();
    expect(docs["vaults/maya"]).toBeDefined();
    expect(docs["families/other"]).toBeUndefined();
    expect(docs["households/other"]).toBeUndefined();
    expect([...tokens.keys()].filter((p) => p.startsWith("documents/zed/") || p.startsWith("household/other/"))).toEqual([]);
    expect(tokens.has("documents/maya/HOME/m1/deed.pdf")).toBe(true);
    expect(tokens.has("household/raman/HOME/h1/boiler.pdf")).toBe(true);
    expect(docs["households/raman"]).toBeDefined();
    expect(deletedAccounts).toEqual(["zed"]);
    // Files before records, and once more after (an upload that raced in).
    expect(vi.mocked(deps.deleteFiles).mock.calls.map((c) => c[0])).toEqual([
      "documents/zed/",
      "household/other/",
      "documents/zed/",
      "household/other/",
    ]);
  });

  it("clears pending invites before deleting files, so nobody can join meanwhile", async () => {
    const docs = seed();
    docs["families/other"].invites = ["new@example.com"];
    const { deps } = makeDeps(docs);
    const invitesWhenFilesGo: unknown[] = [];
    const deleteFiles = deps.deleteFiles;
    deps.deleteFiles = vi.fn(async (prefix, env) => {
      invitesWhenFilesGo.push(docs["families/other"]?.invites);
      return deleteFiles(prefix, env);
    });
    await handleMembership(post({ action: "delete-vault" }, "token:zed"), ENV, deps);
    expect(invitesWhenFilesGo[0]).toEqual([]);
  });

  it("refuses while anyone else is in the family, touching nothing", async () => {
    const { deps, docs, tokens } = makeDeps();
    const before = structuredClone(docs);
    const tokensBefore = new Map(tokens);
    const res = await handleMembership(post({ action: "delete-vault" }, "token:arjun"), ENV, deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_alone" });
    expect(docs).toEqual(before);
    expect(tokens).toEqual(tokensBefore);
    expect(deps.deleteAuthUser).not.toHaveBeenCalled();
  });

  it("refuses someone with no record", async () => {
    const { deps } = makeDeps();
    const res = await handleMembership(post({ action: "delete-vault" }, "token:nobody"), ENV, deps);
    expect(await res.json()).toEqual({ error: "no_family" });
    expect(deps.deleteFiles).not.toHaveBeenCalled();
  });

  it("keeps the records (and the account) when deleting files fails, so it can be retried", async () => {
    const { deps, docs } = makeDeps();
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.deleteFiles = vi.fn(async () => {
      throw new Error("storage down");
    });
    const res = await handleMembership(post({ action: "delete-vault" }, "token:zed"), ENV, deps);
    expect(res.status).toBe(500);
    expect(docs["users/zed"]).toBeDefined();
    expect(docs["families/other"]).toBeDefined();
    expect(deps.deleteAuthUser).not.toHaveBeenCalled();
  });

  it("stops if someone joined while the files were deleted", async () => {
    const { deps, docs } = makeDeps();
    const deleteFiles = deps.deleteFiles;
    deps.deleteFiles = vi.fn(async (prefix, env) => {
      docs["users/newbie"] = { email: "n@example.com", role: "Member", familyId: "other" };
      docs["families/other"] = { ...docs["families/other"], members: ["zed", "newbie"] };
      return deleteFiles(prefix, env);
    });
    const res = await handleMembership(post({ action: "delete-vault" }, "token:zed"), ENV, deps);
    expect(res.status).toBe(409);
    expect(docs["users/zed"]).toBeDefined();
    expect(deps.deleteAuthUser).not.toHaveBeenCalled();
  });

  it("the vault is gone even if deleting the sign-in account fails, and says so", async () => {
    const { deps, docs } = makeDeps();
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.deleteAuthUser = vi.fn(async () => {
      throw new Error("auth down");
    });
    const res = await handleMembership(post({ action: "delete-vault" }, "token:zed"), ENV, deps);
    expect(await res.json()).toEqual({ deleted: true, accountDeleted: false });
    expect(docs["users/zed"]).toBeUndefined();
  });

  it("needs the Storage bucket configured, and checks before touching anything", async () => {
    const { deps } = makeDeps();
    const res = await handleMembership(post({ action: "delete-vault" }, "token:zed"), { ...ENV, VITE_FIREBASE_STORAGE_BUCKET: undefined }, deps);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "not_configured" });
    expect(deps.transaction).not.toHaveBeenCalled();
  });

  it("both steps read before writing", async () => {
    const first = recordingTx(seed());
    expect((await planVaultDeletion(first.tx, "zed")).ok).toBe(true);
    expect(first.readsComeFirst()).toBe(true);
    const second = recordingTx(seed());
    expect(await finishVaultDeletion(second.tx, "zed", "other")).toEqual({ ok: true, familyId: "other" });
    expect(second.readsComeFirst()).toBe(true);
    expect(second.order.filter((o) => o.startsWith("delete"))).toEqual(["delete users/zed", "delete vaults/zed", "delete families/other", "delete households/other"]);
  });

  it("the second step refuses if the caller's family changed in between", async () => {
    const { tx, order } = recordingTx(seed());
    expect(await finishVaultDeletion(tx, "zed", "not-their-family")).toEqual({ ok: false, status: 409, error: "changed" });
    expect(order.every((o) => o.startsWith("get"))).toBe(true);
  });
});
