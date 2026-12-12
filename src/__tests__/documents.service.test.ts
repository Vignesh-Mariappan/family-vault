import { describe, expect, it } from "vitest";
import {
  deleteDocument,
  EDIT_IN_PROGRESS_MESSAGE,
  EMPTY_DOCUMENT_MESSAGE,
  getActiveEdit,
  retryPendingCleanup,
  updateDocument,
  uploadDocument,
  type FileUploadProgress,
} from "@/services/documents/documents.service";
import { db, fakeUrl, storageControl } from "@/test/fakeFirebase";
import { legacyStoredFile, storedDoc } from "@/test/fixtures";
import { startStorageCleanup } from "@/services/documents/storageCleanup";

const pdf = (name: string, body = "%PDF-1.4") => new File([body], name, { type: "application/pdf" });

const seedUser = (docs: unknown[] = []) => db.set("users/u1", { documents: { PERSONAL: docs } });
const docsOf = () => db.get("users/u1")!.documents.PERSONAL as { id: string; title: string; files: { name: string; path?: string; url?: string }[] }[];

describe("uploadDocument", () => {
  it("uploads every file into the document's own folder and records it", async () => {
    seedUser();
    const progress: FileUploadProgress[][] = [];
    const { documentId, bytesSaved } = await uploadDocument("u1", "PERSONAL", "Tax 2026", [pdf("a.pdf"), pdf("b.pdf")], {
      onProgress: (p) => progress.push(p),
    });
    expect(bytesSaved).toBe(0);
    const [doc] = docsOf();
    expect(doc).toMatchObject({ id: documentId, title: "Tax 2026" });
    expect(doc.files.map((f) => f.name)).toEqual(["a.pdf", "b.pdf"]);
    expect(storageControl.objects.has(`documents/u1/PERSONAL/${documentId}/a.pdf`)).toBe(true);
    expect(progress.at(-1)!.every((f) => f.status === "done")).toBe(true);
    expect(progress[0].every((f) => f.status === "waiting")).toBe(true);
  });

  it("suffixes duplicate names case-insensitively so no file overwrites another", async () => {
    seedUser();
    await uploadDocument("u1", "PERSONAL", "Scans", [pdf("scan.pdf"), pdf("SCAN.pdf"), pdf("scan.pdf")]);
    expect(docsOf()[0].files.map((f) => f.name)).toEqual(["scan.pdf", "SCAN (1).pdf", "scan (2).pdf"]);
  });

  it("accepts lazily produced sources", async () => {
    seedUser();
    await uploadDocument("u1", "PERSONAL", "Lazy", [{ name: "p1.jpg", estimatedSize: 10, load: async () => pdf("p1.jpg") }]);
    expect(docsOf()[0].files[0].name).toBe("p1.jpg");
  });

  it("is all-or-nothing: a failed file removes the uploaded ones and records nothing", async () => {
    seedUser();
    storageControl.failUpload = (path) => path.endsWith("bad.pdf");
    await expect(uploadDocument("u1", "PERSONAL", "Mixed", [pdf("good.pdf"), pdf("bad.pdf")])).rejects.toThrow();
    expect(docsOf()).toEqual([]);
    expect([...storageControl.objects.keys()]).toEqual([]);
  });

  it("refuses an empty file list", async () => {
    seedUser();
    await expect(uploadDocument("u1", "PERSONAL", "None", [])).rejects.toThrow("No files selected");
  });
});

describe("updateDocument", () => {
  it("renames, removes and adds files, then deletes removed files from Storage", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "Old", ["a.pdf", "b.pdf"])]);
    const result = await updateDocument("u1", "PERSONAL", "d1", {
      title: "  New  ",
      removePaths: ["documents/u1/PERSONAL/d1/a.pdf"],
      newFiles: [pdf("b.pdf")],
    });
    expect(result).toEqual({ bytesSaved: 0, cleanupPending: false });
    const [doc] = docsOf();
    expect(doc.title).toBe("New");
    expect(doc.files.map((f) => f.name)).toEqual(["b.pdf", "b (1).pdf"]);
    expect(storageControl.objects.has("documents/u1/PERSONAL/d1/a.pdf")).toBe(false);
    expect(getActiveEdit()).toBeNull();
  });

  it("never leaves a document without files", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "Only", ["a.pdf"])]);
    await expect(
      updateDocument("u1", "PERSONAL", "d1", { title: "Only", removePaths: ["documents/u1/PERSONAL/d1/a.pdf"], newFiles: [] })
    ).rejects.toThrow(EMPTY_DOCUMENT_MESSAGE);
    expect(docsOf()[0].files).toHaveLength(1);
  });

  it("allows one edit at a time, app-wide", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "One"), storedDoc("u1", "PERSONAL", "d2", "Two")]);
    const first = updateDocument("u1", "PERSONAL", "d1", { title: "One!", removePaths: [], newFiles: [] });
    expect(getActiveEdit()).toBe("d1");
    await expect(updateDocument("u1", "PERSONAL", "d2", { title: "Two!", removePaths: [], newFiles: [] })).rejects.toThrow(
      EDIT_IN_PROGRESS_MESSAGE
    );
    await first;
    expect(getActiveEdit()).toBeNull();
  });

  it("rolls back new uploads when the document vanished meanwhile", async () => {
    seedUser([]);
    await expect(updateDocument("u1", "PERSONAL", "gone", { title: "X", removePaths: [], newFiles: [pdf("n.pdf")] })).rejects.toThrow(
      "This document no longer exists."
    );
    expect([...storageControl.objects.keys()]).toEqual([]);
  });
});

describe("deleteDocument and deferred cleanup", () => {
  it("removes the entry and its files", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "A"), storedDoc("u1", "PERSONAL", "d2", "B")]);
    await deleteDocument("u1", "PERSONAL", "d1");
    expect(docsOf().map((d) => d.id)).toEqual(["d2"]);
    expect(storageControl.objects.has("documents/u1/PERSONAL/d1/d1.pdf")).toBe(false);
  });

  it("remembers files it could not delete and retries them later", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "A")]);
    storageControl.failDelete = () => true;
    await deleteDocument("u1", "PERSONAL", "d1");
    expect(docsOf()).toEqual([]);
    expect(JSON.parse(localStorage.getItem("pendingStorageCleanup")!)).toEqual(["documents/u1/PERSONAL/d1/d1.pdf"]);

    storageControl.failDelete = () => false;
    await retryPendingCleanup();
    expect(localStorage.getItem("pendingStorageCleanup")).toBeNull();
    expect(storageControl.objects.size).toBe(0);
  });

  it("treats an already-deleted document as done", async () => {
    seedUser([]);
    await expect(deleteDocument("u1", "PERSONAL", "nope")).resolves.toBeUndefined();
  });
});

describe("files are kept by Storage path, never by download URL", () => {
  it("an upload saves each file's path, and never asks for a download URL", async () => {
    seedUser();
    const { documentId } = await uploadDocument("u1", "PERSONAL", "Tax", [pdf("a.pdf")]);
    expect(docsOf()[0].files[0]).toEqual({ name: "a.pdf", path: `documents/u1/PERSONAL/${documentId}/a.pdf`, type: "application/pdf", size: 8 });
    expect(JSON.stringify(db.get("users/u1"))).not.toContain("token");
    expect(storageControl.downloadUrlRequests).toEqual([]);
  });

  it("an edit saves paths for new files too", async () => {
    seedUser([storedDoc("u1", "PERSONAL", "d1", "Old", ["a.pdf"])]);
    await updateDocument("u1", "PERSONAL", "d1", { title: "Old", removePaths: [], newFiles: [pdf("n.pdf")] });
    const added = docsOf()[0].files[1];
    expect(added.path).toMatch(/^documents\/u1\/PERSONAL\/d1\/[0-9a-f]{8}_n\.pdf$/);
    expect(added.url).toBeUndefined();
    expect(storageControl.downloadUrlRequests).toEqual([]);
  });

  it("an old record that has only a download URL can still be edited and deleted, by its path", async () => {
    seedUser([{ id: "d1", title: "Old", uploadedAt: "2026-01-15T10:00:00.000Z", files: [legacyStoredFile("u1", "PERSONAL", "d1", "a.pdf"), legacyStoredFile("u1", "PERSONAL", "d1", "b.pdf")] }]);
    await updateDocument("u1", "PERSONAL", "d1", { title: "Old", removePaths: ["documents/u1/PERSONAL/d1/a.pdf"], newFiles: [] });
    expect(docsOf()[0].files.map((f) => f.name)).toEqual(["b.pdf"]);
    expect(storageControl.objects.has("documents/u1/PERSONAL/d1/a.pdf")).toBe(false);
    await deleteDocument("u1", "PERSONAL", "d1");
    expect(storageControl.objects.size).toBe(0);
  });

  it("never deletes a file outside the vault's own folder, whatever the record says", async () => {
    // e.g. a Household entry (any member can write it) naming someone's personal file.
    const elsewhere = storedDoc("u2", "PERSONAL", "x", "Theirs", ["theirs.pdf"]).files[0];
    const sneaky = { ...elsewhere, path: "documents/u1/../u2/PERSONAL/x/theirs.pdf" };
    db.set("users/u1", {
      documents: { PERSONAL: [{ id: "d1", title: "Mine", uploadedAt: "2026-01-15T10:00:00.000Z", files: [elsewhere, sneaky] }] },
    });
    await deleteDocument("u1", "PERSONAL", "d1");
    expect(docsOf()).toEqual([]);
    expect(storageControl.objects.has("documents/u2/PERSONAL/x/theirs.pdf")).toBe(true);
  });

  it("rewrites a cleanup queue saved by an older version, so no download URL stays on disk", async () => {
    storageControl.objects.set("documents/u1/PERSONAL/d1/a.pdf", { size: 1, type: "application/pdf" });
    storageControl.failDelete = () => true;
    localStorage.setItem("pendingStorageCleanup", JSON.stringify([fakeUrl("documents/u1/PERSONAL/d1/a.pdf", "secret-token"), "documents/u1/x.pdf"]));
    startStorageCleanup();
    expect(JSON.parse(localStorage.getItem("pendingStorageCleanup")!)).toEqual(["documents/u1/PERSONAL/d1/a.pdf", "documents/u1/x.pdf"]);
    expect(localStorage.getItem("pendingStorageCleanup")).not.toContain("secret-token");
    await new Promise((resolve) => setTimeout(resolve, 0)); // the startup retry (still failing) finishes
    storageControl.failDelete = () => false;
    await retryPendingCleanup();
    expect(storageControl.objects.size).toBe(0);
  });
});
