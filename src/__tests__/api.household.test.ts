import { describe, expect, it, vi } from "vitest";
import { commitMove, handleHousehold, planMove, type HouseholdDeps, type HouseholdEnv, type Tx } from "../../api/household";

const ENV: HouseholdEnv = { FIREBASE_SERVICE_ACCOUNT: "{}", VITE_FIREBASE_PROJECT_ID: "p", VITE_FIREBASE_STORAGE_BUCKET: "b" };
const url = (path: string) => `store://${path}?token=old`;
const file = (path: string) => ({ name: path.split("/").pop(), path, type: "application/pdf", size: 10 });
/** A record saved before paths: only a download URL. */
const legacyFile = (path: string) => ({ name: path.split("/").pop(), url: url(path), type: "application/pdf", size: 10 });
const fromUrl = (u: string) => (u.startsWith("store://") ? u.slice(8).split("?")[0] : null);

type Docs = Record<string, Record<string, unknown>>;
const seed = (): Docs => ({
  "users/maya": {
    role: "Admin",
    familyId: "raman",
    documents: {
      HOME: [{ id: "d1", title: "Deed", files: [file("documents/maya/HOME/d1/deed.pdf"), file("documents/maya/HOME/d1/map.jpg")] }],
      c_car: [{ id: "d2", title: "Insurance", files: [file("documents/maya/c_car/d2/policy.pdf")] }],
      PERSONAL: [{ id: "d3", title: "Borrowed", files: [file("documents/arjun/PERSONAL/x/passport.pdf")] }],
    },
  },
  "users/arjun": { role: "Member", familyId: "raman", documents: {} },
  "users/zed": { role: "Admin", familyId: "other", documents: {} },
  "families/raman": { members: ["maya", "arjun"] },
  "families/other": { members: ["zed"] },
  "households/raman": { customCategories: [{ id: "c_bills", title: "Bills" }], documents: { HOME: [] } },
});

/** Set a dotted field path, like Firestore's update(). */
const setPath = (target: Record<string, unknown>, dotted: string, value: unknown) => {
  const keys = dotted.split(".");
  let node = target;
  for (const k of keys.slice(0, -1)) node = (node[k] ??= {}) as Record<string, unknown>;
  node[keys[keys.length - 1]] = value;
};

const makeDeps = (docs: Docs = seed()) => {
  let attempts = 0;
  const objects = new Set(
    Object.values(docs).flatMap((d) =>
      Object.values((d.documents ?? {}) as Record<string, { files: { path?: string; url?: string }[] }[]>).flatMap((l) =>
        l.flatMap((x) => x.files.map((f) => f.path ?? fromUrl(f.url!)!))
      )
    )
  );
  const deps: HouseholdDeps = {
    verifyIdToken: vi.fn(async (token: string) => {
      if (!token.startsWith("token:")) throw new Error("bad");
      return { uid: token.slice(6) };
    }),
    transaction: vi.fn(async (_env, work) => {
      const writes: (() => void)[] = [];
      const tx: Tx = {
        get: async (p) => (docs[p] ? structuredClone(docs[p]) : null),
        set: (p, d) => void writes.push(() => (docs[p] = structuredClone(d))),
        update: (p, d) => void writes.push(() => Object.entries(d).forEach(([k, v]) => setPath(docs[p], k, structuredClone(v)))),
        delete: (p) => void writes.push(() => delete docs[p]),
      };
      const result = await work(tx);
      writes.forEach((w) => w());
      return result;
    }),
    pathFromUrl: fromUrl,
    copyFile: vi.fn(async (from: string, to: string) => {
      if (!objects.has(from)) throw new Error("missing");
      objects.add(to);
    }),
    deleteFile: vi.fn(async (path: string) => void objects.delete(path)),
    newAttemptId: vi.fn(() => `a000000${++attempts}`),
    now: () => "2026-12-11T00:00:00.000Z",
  };
  return { deps, docs, objects };
};

const post = (body: unknown, token: string | null = "token:maya") =>
  new Request("https://x/api/household", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const move = (category: string, documentId: string, toCategory: string) => ({ action: "move", category, documentId, toCategory });
type DocList = { id: string; title: string; files: { name: string; path?: string; url?: string }[]; updatedAt?: string }[];
const docsIn = (docs: Docs, path: string, key: string) => ((docs[path]?.documents as Record<string, DocList>)?.[key] ?? []) as DocList;

describe("POST /api/household move", () => {
  it("moves a document into the Household: files copied inside Storage, records switched, originals deleted", async () => {
    const { deps, docs, objects } = makeDeps();
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ moved: true, cleanedUp: true });

    expect(docsIn(docs, "users/maya", "HOME")).toEqual([]);
    const [moved] = docsIn(docs, "households/raman", "HOME");
    expect(moved).toMatchObject({ id: "d1", title: "Deed", updatedAt: "2026-12-11T00:00:00.000Z" });
    expect(moved.files.map((f) => f.path)).toEqual(["household/raman/HOME/d1/a0000001_deed.pdf", "household/raman/HOME/d1/a0000001_map.jpg"]);
    // Paths only: the moved record holds no download URL.
    expect(moved.files.some((f) => "url" in f)).toBe(false);
    expect(objects.has("documents/maya/HOME/d1/deed.pdf")).toBe(false);
    expect(objects.has("household/raman/HOME/d1/a0000001_deed.pdf")).toBe(true);
    // The record keeps the files' own names.
    expect(moved.files.map((f) => f.name)).toEqual(["deed.pdf", "map.jpg"]);
    // Other categories are untouched.
    expect(docsIn(docs, "users/maya", "c_car")).toHaveLength(1);
  });

  it("can land in a Household custom category, and creates the Household record if there is none", async () => {
    const { deps, docs } = makeDeps();
    expect((await handleHousehold(post(move("c_car", "d2", "c_bills")), ENV, deps)).status).toBe(200);
    expect(docsIn(docs, "households/raman", "c_bills")).toHaveLength(1);

    const bare = seed();
    delete bare["households/raman"];
    const second = makeDeps(bare);
    expect((await handleHousehold(post(move("HOME", "d1", "PERSONAL")), ENV, second.deps)).status).toBe(200);
    expect(docsIn(second.docs, "households/raman", "PERSONAL")).toHaveLength(1);
  });

  it.each([
    ["an unknown document", move("HOME", "nope", "HOME"), 404, "not_found"],
    ["a category the Household doesn't have", move("HOME", "d1", "c_nope"), 400, "invalid_category"],
    ["a document whose files aren't in the caller's folder", move("PERSONAL", "d3", "HOME"), 409, "cannot_move"],
  ])("refuses %s, touching nothing", async (_label, body, status, error) => {
    const { deps, docs, objects } = makeDeps();
    const before = structuredClone(docs);
    const objectsBefore = new Set(objects);
    const res = await handleHousehold(post(body), ENV, deps);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(docs).toEqual(before);
    expect(objects).toEqual(objectsBefore);
    expect(deps.copyFile).not.toHaveBeenCalled();
  });

  it("only moves the caller's own documents (they can't name someone else's)", async () => {
    const { deps, docs } = makeDeps();
    const res = await handleHousehold(post(move("HOME", "d1", "HOME"), "token:arjun"), ENV, deps);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(docsIn(docs, "users/maya", "HOME")).toHaveLength(1);
  });

  it("refuses someone whose record and family disagree", async () => {
    const docs = seed();
    docs["families/raman"].members = ["arjun"];
    const { deps } = makeDeps(docs);
    expect(await (await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps)).json()).toEqual({ error: "not_in_family" });
  });

  it("refuses a document that is already in the Household, before copying anything", async () => {
    const docs = seed();
    (docs["households/raman"].documents as Record<string, unknown[]>).HOME = [{ id: "d1", title: "Deed", files: [] }];
    const { deps } = makeDeps(docs);
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_there" });
    expect(deps.copyFile).not.toHaveBeenCalled();
  });

  it("refuses a document with no files (nothing to move, and an empty entry would be invalid)", async () => {
    const docs = seed();
    (docs["users/maya"].documents as Record<string, unknown[]>).HOME = [{ id: "d1", title: "Deed", files: [] }];
    const { deps } = makeDeps(docs);
    expect(await (await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps)).json()).toEqual({ error: "cannot_move" });
    expect(docsIn(docs, "households/raman", "HOME")).toEqual([]);
  });

  it("someone removed from the family while the files were copying doesn't complete the move", async () => {
    const { deps, docs, objects } = makeDeps();
    const copy = deps.copyFile;
    deps.copyFile = vi.fn(async (from: string, to: string, env: HouseholdEnv) => {
      docs["families/raman"].members = ["arjun"]; // the server removed maya meanwhile
      return copy(from, to, env);
    });
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(await res.json()).toEqual({ error: "changed" });
    expect(docsIn(docs, "households/raman", "HOME")).toEqual([]);
    expect(docsIn(docs, "users/maya", "HOME")).toHaveLength(1);
    expect([...objects].filter((p) => p.startsWith("household/"))).toEqual([]);
  });

  it.each([
    [{ action: "nope" }, "invalid_action"],
    [{ ...move("HOME", "d1", "HOME"), toCategory: "../x" }, "invalid_request"],
    [{ ...move("HOME", "d1", "HOME"), category: "documents.HOME" }, "invalid_request"],
    [{ ...move("HOME", "d1", "HOME"), documentId: 5 }, "invalid_request"],
    ["not json", "invalid_action"],
  ])("rejects a bad body %j", async (body, error) => {
    const { deps } = makeDeps();
    const res = await handleHousehold(post(body), ENV, deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
  });

  it("refuses without a valid token, and without configuration", async () => {
    const { deps } = makeDeps();
    expect((await handleHousehold(post(move("HOME", "d1", "HOME"), null), ENV, deps)).status).toBe(401);
    expect((await handleHousehold(post(move("HOME", "d1", "HOME"), "forged"), ENV, deps)).status).toBe(401);
    expect((await handleHousehold(post(move("HOME", "d1", "HOME")), { ...ENV, VITE_FIREBASE_STORAGE_BUCKET: "" }, deps)).status).toBe(500);
    expect((await handleHousehold(new Request("https://x/api/household"), ENV, deps)).status).toBe(405);
  });

  it("a copy that fails halfway leaves the document where it was, and removes the copies made", async () => {
    const { deps, docs, objects } = makeDeps();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const copy = deps.copyFile;
    deps.copyFile = vi.fn(async (from: string, to: string, env: HouseholdEnv) => {
      if (from.endsWith("map.jpg")) throw new Error("storage down");
      return copy(from, to, env);
    });
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(res.status).toBe(500);
    expect(docsIn(docs, "users/maya", "HOME")).toHaveLength(1);
    expect(docsIn(docs, "households/raman", "HOME")).toEqual([]);
    expect([...objects].filter((p) => p.startsWith("household/"))).toEqual([]);
    expect(objects.has("documents/maya/HOME/d1/deed.pdf")).toBe(true);
  });

  it("an edit while the files were copying cancels the move (the copies would be stale)", async () => {
    const { deps, docs, objects } = makeDeps();
    const copy = deps.copyFile;
    deps.copyFile = vi.fn(async (from: string, to: string, env: HouseholdEnv) => {
      // Another tab removes a file meanwhile.
      (docs["users/maya"].documents as Record<string, DocList>).HOME[0].files.pop();
      return copy(from, to, env);
    });
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed" });
    expect(docsIn(docs, "users/maya", "HOME")).toHaveLength(1);
    expect([...objects].filter((p) => p.startsWith("household/"))).toEqual([]);
  });

  it("the move stands if deleting an original fails, and says so", async () => {
    const { deps, docs } = makeDeps();
    vi.spyOn(console, "error").mockImplementation(() => {});
    deps.deleteFile = vi.fn(async () => {
      throw new Error("flaky");
    });
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(await res.json()).toEqual({ moved: true, cleanedUp: false });
    expect(docsIn(docs, "households/raman", "HOME")).toHaveLength(1);
  });

  it("gives files with the same name unique copies", async () => {
    const docs = seed();
    (docs["users/maya"].documents as Record<string, DocList>).HOME[0].files = [
      file("documents/maya/HOME/d1/scan.pdf"),
      file("documents/maya/HOME/d1/abcd1234/scan.pdf"),
    ] as DocList[number]["files"];
    const { deps } = makeDeps(docs);
    await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(vi.mocked(deps.copyFile).mock.calls.map((c) => c[1])).toEqual(["household/raman/HOME/d1/a0000001_scan.pdf", "household/raman/HOME/d1/a0000001_2_scan.pdf"]);
  });
});

describe("POST /api/household move: paths", () => {
  it("moves an old record that has only download URLs, and saves paths instead", async () => {
    const docs = seed();
    (docs["users/maya"].documents as Record<string, unknown>).HOME = [
      { id: "d1", title: "Deed", files: [legacyFile("documents/maya/HOME/d1/deed.pdf")] },
    ];
    const { deps } = makeDeps(docs);
    expect((await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps)).status).toBe(200);
    const [moved] = docsIn(docs, "households/raman", "HOME");
    expect(moved.files).toEqual([{ name: "deed.pdf", path: "household/raman/HOME/d1/a0000001_deed.pdf", type: "application/pdf", size: 10 }]);
  });

  it("a second attempt at the same move never deletes what the first one committed", async () => {
    // Two tabs (or a double tap): B plans while the document is still Maya's,
    // then A finishes (copies, commits, deletes the originals) before B's first
    // copy, which fails. B's cleanup must only remove B's own objects.
    const { deps, docs, objects } = makeDeps();
    const copy = deps.copyFile;
    let ranA = false;
    deps.copyFile = vi.fn(async (from: string, to: string, env: HouseholdEnv) => {
      if (!ranA) {
        ranA = true;
        expect((await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps)).status).toBe(200);
      }
      return copy(from, to, env);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const b = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(b.status).toBe(500);
    const [moved] = docsIn(docs, "households/raman", "HOME");
    expect(moved.files.map((f) => f.path)).toEqual(["household/raman/HOME/d1/a0000002_deed.pdf", "household/raman/HOME/d1/a0000002_map.jpg"]);
    for (const f of moved.files) expect(objects.has(f.path!)).toBe(true);
  });

  it("refuses a path that climbs out of the caller's folder", async () => {
    const docs = seed();
    (docs["users/maya"].documents as Record<string, unknown>).HOME = [
      { id: "d1", title: "Deed", files: [file("documents/maya/../arjun/PERSONAL/x/passport.pdf")] },
    ];
    const { deps } = makeDeps(docs);
    const res = await handleHousehold(post(move("HOME", "d1", "HOME")), ENV, deps);
    expect(res.status).toBe(409);
    expect(deps.copyFile).not.toHaveBeenCalled();
  });
});

describe("planMove / commitMove", () => {
  const recorder = (docs: Docs) => {
    const order: string[] = [];
    const tx: Tx = {
      get: async (p) => (order.push(`get ${p}`), docs[p] ?? null),
      set: (p) => void order.push(`set ${p}`),
      update: (p) => void order.push(`update ${p}`),
      delete: (p) => void order.push(`delete ${p}`),
    };
    return { tx, order };
  };

  it("planning only reads; committing reads before it writes", async () => {
    const docs = seed();
    const req = { category: "HOME", documentId: "d1", toCategory: "HOME" };
    const first = recorder(docs);
    const plan = await planMove(first.tx, "maya", req, fromUrl, "a0000001");
    expect(plan.ok).toBe(true);
    expect(first.order.every((o) => o.startsWith("get"))).toBe(true);
    const second = recorder(docs);
    await commitMove(second.tx, "maya", req, plan as Extract<typeof plan, { ok: true }>, "now", fromUrl);
    const firstWrite = second.order.findIndex((o) => !o.startsWith("get"));
    expect(firstWrite).toBeGreaterThan(0);
    expect(second.order.slice(firstWrite).every((o) => !o.startsWith("get"))).toBe(true);
  });
});
