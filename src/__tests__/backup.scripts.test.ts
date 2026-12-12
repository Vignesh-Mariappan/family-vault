import { describe, expect, it } from "vitest";
import {
  emptyReport,
  fileRefs,
  parseArgs,
  parseDownloadUrl,
  relinkVault,
  vaultFolder,
  verifyVault,
  type ObjectInfo,
  type VaultRecord,
} from "../../scripts/backup/files.ts";
import { downloadUrl } from "../../api/membership.ts";

const OLD = "old-project.firebasestorage.app";
const NEW = "new-project.firebasestorage.app";

const file = (bucket: string, path: string, token: string, size = 10) => ({ name: path.split("/").pop(), url: downloadUrl(bucket, path, token), type: "application/pdf", size });

const aliceVault = (): VaultRecord => ({
  path: "users/alice",
  folder: vaultFolder("users", "alice"),
  documents: {
    PERSONAL: [
      { id: "d1", title: "Passport", files: [file(OLD, "documents/alice/PERSONAL/d1/passport.pdf", "t1"), file(OLD, "documents/alice/PERSONAL/d1/visa page.pdf", "t2", 20)] },
    ],
    HEALTH: [{ id: "d2", title: "Odd", files: [file(OLD, "documents/bob/HEALTH/d2/x.pdf", "t3"), { name: "bad", url: "https://example.com/x" }] }],
    EMPTY: "not an array",
  },
});

/** An in-memory bucket: path -> object. */
const bucketOf = (objects: Record<string, ObjectInfo>) => {
  const writes: [string, string][] = [];
  return {
    objects,
    writes,
    stat: async (path: string) => objects[path] ?? null,
    setToken: async (path: string, token: string) => {
      writes.push([path, token]);
      objects[path] = { ...objects[path], tokens: [token] };
    },
  };
};

describe("backup scripts: download URLs", () => {
  it("parses bucket, encoded path and token, and rejects other hosts", () => {
    expect(parseDownloadUrl(downloadUrl(OLD, "documents/a/PERSONAL/d 1/ä+b.pdf", "tok"))).toEqual({
      bucket: OLD,
      path: "documents/a/PERSONAL/d 1/ä+b.pdf",
      token: "tok",
    });
    expect(parseDownloadUrl("https://example.com/v0/b/x/o/y")).toBeNull();
    expect(parseDownloadUrl("not a url")).toBeNull();
  });

  it("lists every file of a vault and flags ones outside its folder", () => {
    const refs = fileRefs(aliceVault());
    expect(refs).toHaveLength(4);
    expect(refs.map((r) => r.inFolder)).toEqual([true, true, false, false]);
    expect(refs[3].parsed).toBeNull();
    expect(vaultFolder("households", "fam1")).toBe("household/fam1/");
  });

  it("parses --key value and --flag arguments", () => {
    expect(parseArgs(["--project", "p", "--apply", "--bucket", "b"])).toEqual({ project: "p", apply: true, bucket: "b" });
    expect(() => parseArgs(["stray"])).toThrow();
  });
});

describe("backup scripts: verify", () => {
  it("reports missing files, size and token differences without writing", async () => {
    const b = bucketOf({
      "documents/alice/PERSONAL/d1/passport.pdf": { size: 10, tokens: ["t1"] },
      "documents/alice/PERSONAL/d1/visa page.pdf": { size: 99, tokens: ["other"] },
    });
    const report = emptyReport();
    await verifyVault(aliceVault(), b.stat, report);
    expect(report.files).toBe(4);
    expect(report.present).toBe(2);
    expect(report.missing).toEqual(["users/alice: documents/bob/HEALTH/d2/x.pdf"]);
    expect(report.unparseable).toHaveLength(1);
    expect(report.outsideFolder).toHaveLength(1);
    expect(report.sizeMismatch).toHaveLength(1);
    expect(report.staleToken).toBe(1);
    expect(b.writes).toEqual([]);
  });
});

describe("backup scripts: relink", () => {
  const setup = () => {
    const b = bucketOf({
      "documents/alice/PERSONAL/d1/passport.pdf": { size: 10, tokens: ["t1"] },
      "documents/bob/HEALTH/d2/x.pdf": { size: 10, tokens: ["t3"] },
    });
    const commits: Map<string, string>[] = [];
    let n = 0;
    const deps = {
      stat: b.stat,
      setToken: b.setToken,
      newToken: () => `new${++n}`,
      commit: async (_path: string, replacements: Map<string, string>) => {
        commits.push(replacements);
        return true;
      },
    };
    return { b, commits, deps };
  };

  it("changes nothing in a dry run", async () => {
    const { b, commits, deps } = setup();
    const result = await relinkVault(aliceVault(), NEW, deps, false);
    expect(result.relinked).toBe(1);
    expect(b.writes).toEqual([]);
    expect(commits).toEqual([]);
  });

  it("gives each present file a new token and points its URL at the new bucket", async () => {
    const { b, commits, deps } = setup();
    const vault = aliceVault();
    const result = await relinkVault(vault, NEW, deps, true);

    expect(b.writes).toEqual([["documents/alice/PERSONAL/d1/passport.pdf", "new1"]]);
    expect(result.missing).toEqual(["users/alice: documents/alice/PERSONAL/d1/visa page.pdf"]);
    // Another member's file and the broken entry are never touched.
    expect(result.skipped).toHaveLength(2);
    expect(b.objects["documents/bob/HEALTH/d2/x.pdf"].tokens).toEqual(["t3"]);

    const oldUrl = downloadUrl(OLD, "documents/alice/PERSONAL/d1/passport.pdf", "t1");
    expect(commits).toHaveLength(1);
    expect([...commits[0]]).toEqual([[oldUrl, downloadUrl(NEW, "documents/alice/PERSONAL/d1/passport.pdf", "new1")]]);
    expect(result.committed).toBe(true);
  });

  it("uses one token per object, so two saved links to it both keep working", async () => {
    const { b, commits, deps } = setup();
    const path = "documents/alice/PERSONAL/d1/passport.pdf";
    const vault: VaultRecord = {
      path: "users/alice",
      folder: "documents/alice/",
      documents: { PERSONAL: [{ files: [file(OLD, path, "t1")] }, { files: [file(OLD, path, "stale")] }] },
    };
    await relinkVault(vault, OLD, deps, true);
    expect(b.writes).toEqual([[path, "new1"]]);
    expect([...commits[0].values()]).toEqual([downloadUrl(OLD, path, "new1"), downloadUrl(OLD, path, "new1")]);
  });
});
