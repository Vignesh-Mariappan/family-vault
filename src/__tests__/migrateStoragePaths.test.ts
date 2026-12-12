import { describe, expect, it } from "vitest";
import { migrateDocuments, pathFromUrl } from "../../scripts/migrate-storage-paths";
import { pathFromDownloadUrl, storagePath, toStoragePath } from "@/lib/storedFile";

const BUCKET = "demo.firebasestorage.app";
const url = (path: string, bucket = BUCKET, host = "firebasestorage.googleapis.com") =>
  `https://${host}/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(path)}?alt=media&token=secret`;

describe("migrate-storage-paths: records", () => {
  it("gives every file its path and drops the download URL, keeping everything else", () => {
    const documents = {
      PERSONAL: [{ id: "d1", title: "Passport", files: [{ name: "My scan (1).pdf", url: url("documents/u/PERSONAL/d1/My scan (1).pdf"), type: "application/pdf", size: 3, originalSize: 9 }] }],
      c_x: [{ id: "d2", title: "X", files: [] }],
    };
    const result = migrateDocuments(documents, BUCKET);
    expect(result).toMatchObject({ migrated: 1, unresolved: 0 });
    expect(result.documents).toEqual({
      PERSONAL: [{ id: "d1", title: "Passport", files: [{ name: "My scan (1).pdf", path: "documents/u/PERSONAL/d1/My scan (1).pdf", type: "application/pdf", size: 3, originalSize: 9 }] }],
      c_x: [{ id: "d2", title: "X", files: [] }],
    });
    expect(JSON.stringify(result.documents)).not.toContain("secret");
  });

  it("is idempotent: a migrated record changes nothing", () => {
    const once = migrateDocuments({ HOME: [{ id: "a", files: [{ name: "a", url: url("household/f/HOME/a/a") }] }] }, BUCKET).documents;
    expect(migrateDocuments(once, BUCKET)).toEqual({ documents: null, migrated: 0, unresolved: 0 });
  });

  it("keeps an existing path and drops a leftover url", () => {
    const result = migrateDocuments({ HOME: [{ id: "a", files: [{ name: "a", path: "documents/u/HOME/a/a", url: url("documents/u/HOME/a/OTHER") }] }] }, BUCKET);
    expect(result.documents).toEqual({ HOME: [{ id: "a", files: [{ name: "a", path: "documents/u/HOME/a/a" }] }] });
  });

  it("leaves a URL of another bucket or host alone, and counts it", () => {
    const foreign = [{ name: "a", url: url("documents/u/x", "other-bucket") }, { name: "b", url: url("documents/u/y", BUCKET, "evil.example") }, { name: "c", url: "nope" }];
    const result = migrateDocuments({ HOME: [{ id: "a", files: foreign }] }, BUCKET);
    expect(result).toEqual({ documents: null, migrated: 0, unresolved: 3 });
  });

  it("copes with empty or odd records", () => {
    expect(migrateDocuments(undefined, BUCKET).documents).toBeNull();
    expect(migrateDocuments({ HOME: "x", PERSONAL: [null, { id: "n" }] }, BUCKET).documents).toBeNull();
  });

  it("parses only this bucket's download URLs", () => {
    expect(pathFromUrl(url("documents/u/a b/c.pdf"), BUCKET)).toBe("documents/u/a b/c.pdf");
    expect(pathFromUrl(url("documents/u/c.pdf", "x"), BUCKET)).toBeNull();
  });
});

describe("lib/storedFile", () => {
  it("prefers the path, falls back to the path inside a legacy URL, and never returns a URL", () => {
    expect(storagePath({ path: "documents/u/a.pdf", url: url("documents/u/b.pdf") })).toBe("documents/u/a.pdf");
    expect(storagePath({ url: url("documents/u/b c.pdf") })).toBe("documents/u/b c.pdf");
    expect(storagePath({ url: "https://evil.example/x.pdf" })).toBe("");
    expect(storagePath({})).toBe("");
    // The emulator's URLs have the same shape on another host.
    expect(pathFromDownloadUrl("http://127.0.0.1:9199/v0/b/demo/o/documents%2Fu%2Fa.pdf?alt=media&token=t")).toBe("documents/u/a.pdf");
  });

  it("turns queued URLs into paths and leaves paths alone", () => {
    expect(toStoragePath(url("documents/u/a.pdf"))).toBe("documents/u/a.pdf");
    expect(toStoragePath("documents/u/a.pdf")).toBe("documents/u/a.pdf");
    expect(toStoragePath("gs://bucket/documents/u/a.pdf")).toBe("");
  });
});
