import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { legacyStoredFile, seedFamily, storedDoc } from "@/test/fixtures";
import { db, storageControl } from "@/test/fakeFirebase";

/** pdf.js needs canvas and a worker: jsdom has neither, so lib/pdf is faked at its boundary. */
const pdf = vi.hoisted(() => ({
  pages: 2,
  fail: null as null | "password" | "broken",
  opened: [] as number[],
  destroyed: 0,
}));
vi.mock("@/lib/pdf", () => ({
  openPdf: async (data: ArrayBuffer) => {
    pdf.opened.push(data.byteLength);
    if (pdf.fail === "password") throw Object.assign(new Error("password"), { name: "PdfPasswordError" });
    if (pdf.fail === "broken") throw new Error("Invalid PDF structure");
    return {
      pages: Array.from({ length: pdf.pages }, () => ({ width: 600, height: 800 })),
      renderPage: async () => new Blob(["page"], { type: "image/png" }),
      destroy: () => void pdf.destroyed++,
    };
  },
}));

afterEach(() => {
  Object.assign(pdf, { pages: 2, fail: null, opened: [], destroyed: 0 });
  delete (navigator as Partial<Navigator>).share;
  delete (navigator as Partial<Navigator>).canShare;
});

const seedMarks = (names = ["a.pdf", "b.jpg"]) =>
  db.update("users/alice", { "documents.PERSONAL": [storedDoc("alice", "PERSONAL", "m", "Marks", names)] });

const openViewer = async () => {
  const user = userEvent.setup();
  renderApp("/categories/alice/personal");
  await screen.findByText("Marks");
  await user.click(screen.getByRole("button", { name: "View files" }));
  return { user, viewer: await screen.findByRole("dialog") };
};

const storageFetches = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(([u]) => decodeURIComponent(String(u))).filter((u) => u.includes("firebasestorage.googleapis.com"));

describe("Document viewer", () => {
  it("opens full screen on the first file and renders a PDF's pages", async () => {
    seedFamily();
    seedMarks();
    const { viewer } = await openViewer();
    expect(within(viewer).getByRole("heading", { name: "Marks" })).toBeInTheDocument();
    expect(viewer).toHaveAccessibleDescription("a.pdf · 1000 Bytes · 1 of 2");
    expect(await within(viewer).findByRole("img", { name: "Page 1 of 2" })).toBeInTheDocument();
    expect(await within(viewer).findByRole("img", { name: "Page 2 of 2" })).toBeInTheDocument();
    // pdf.js got the file's bytes, fetched by the app (never a URL it would fetch itself).
    expect(pdf.opened).toContain(1000);
    // The old list of raw download links is gone.
    expect(within(viewer).queryByRole("link")).not.toBeInTheDocument();
  });

  it("moves between files with the arrows, the keyboard and the thumbnails", async () => {
    seedFamily();
    seedMarks();
    const { user, viewer } = await openViewer();
    await within(viewer).findByRole("img", { name: "Page 1 of 2" });
    expect(within(viewer).queryByRole("button", { name: "Previous file" })).not.toBeInTheDocument();

    await user.click(within(viewer).getByRole("button", { name: "Next file" }));
    expect(await within(viewer).findByRole("img", { name: "b.jpg" })).toBeInTheDocument();
    expect(viewer).toHaveAccessibleDescription(/^b\.jpg · .* · 2 of 2$/);
    expect(within(viewer).queryByRole("button", { name: "Next file" })).not.toBeInTheDocument();
    expect(within(viewer).getByRole("button", { name: "Show b.jpg" })).toHaveAttribute("aria-current", "true");

    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^a\.pdf ·/));
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/));

    await user.click(within(viewer).getByRole("button", { name: "Show a.pdf" }));
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^a\.pdf ·/));

    await user.click(within(viewer).getByRole("button", { name: "Close viewer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(pdf.destroyed).toBeGreaterThan(0); // pdf.js documents are freed
  });

  it("swipes between files on a touch screen", async () => {
    seedFamily();
    seedMarks();
    const { viewer } = await openViewer();
    const stage = within(viewer).getByRole("region", { name: "Preview" });
    const touch = (x: number) => [{ clientX: x, clientY: 300, identifier: 1, target: stage }];
    fireEvent.touchStart(stage, { touches: touch(300), changedTouches: touch(300) });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: touch(150) });
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/));
    // A short or mostly vertical move is a scroll, not a swipe.
    fireEvent.touchStart(stage, { touches: touch(300), changedTouches: touch(300) });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: touch(330) });
    expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/);
  });

  it("zooms in steps, back to fit, and opens each file at fit", async () => {
    seedFamily();
    seedMarks();
    const { user, viewer } = await openViewer();
    await within(viewer).findByRole("img", { name: "Page 1 of 2" });
    const fit = within(viewer).getByRole("button", { name: "Zoom to fit" });
    expect(fit).toHaveTextContent("100%");
    expect(within(viewer).getByRole("button", { name: "Zoom out" })).toBeDisabled();
    await user.click(within(viewer).getByRole("button", { name: "Zoom in" }));
    await user.click(within(viewer).getByRole("button", { name: "Zoom in" }));
    expect(fit).toHaveTextContent("156%");
    await user.click(fit);
    expect(fit).toHaveTextContent("100%");
    await user.keyboard("+");
    expect(fit).toHaveTextContent("125%");
    await user.click(within(viewer).getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/));
    expect(within(viewer).getByRole("button", { name: "Zoom to fit" })).toHaveTextContent("100%");
  });

  it("loads the file on screen and the next one, not the whole document", async () => {
    seedFamily();
    seedMarks(["a.pdf", "b.jpg", "c.jpg"]);
    const { viewer } = await openViewer();
    await within(viewer).findByRole("img", { name: "Page 1 of 2" });
    await waitFor(() => expect(storageControl.sdkReads.some((p) => p.endsWith("b.jpg"))).toBe(true));
    expect(storageControl.sdkReads.some((p) => p.endsWith("c.jpg"))).toBe(false);
  });

  it("offers Retry when a file can't be loaded", async () => {
    seedFamily();
    seedMarks(["a.jpg"]);
    const path = "documents/alice/PERSONAL/m/a.jpg";
    const object = storageControl.objects.get(path)!;
    storageControl.objects.delete(path);
    const { user, viewer } = await openViewer();
    expect(await within(viewer).findByText("Couldn't load this file")).toBeInTheDocument();
    expect(within(viewer).queryByRole("group", { name: "Zoom" })).not.toBeInTheDocument();
    storageControl.objects.set(path, object);
    await user.click(within(viewer).getByRole("button", { name: "Retry" }));
    expect(await within(viewer).findByRole("img", { name: "a.jpg" })).toBeInTheDocument();
  });

  it("reads files only through Storage under the rules, never through a download link", async () => {
    seedFamily();
    seedMarks(["a.jpg"]);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { viewer } = await openViewer();
    expect(await within(viewer).findByRole("img", { name: "a.jpg" })).toBeInTheDocument();
    expect(storageControl.sdkReads).toEqual(["documents/alice/PERSONAL/m/a.jpg"]);
    expect(storageFetches(fetchSpy)).toEqual([]);
    expect(storageControl.downloadUrlRequests).toEqual([]);
  });

  it("opens an old record that has only a download URL by its path, and never uses the URL", async () => {
    seedFamily();
    db.update("users/alice", {
      "documents.PERSONAL": [{ id: "m", title: "Marks", uploadedAt: "2026-01-15T10:00:00.000Z", files: [legacyStoredFile("alice", "PERSONAL", "m", "a.jpg")] }],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { viewer } = await openViewer();
    expect(await within(viewer).findByRole("img", { name: "a.jpg" })).toBeInTheDocument();
    expect(storageControl.sdkReads).toEqual(["documents/alice/PERSONAL/m/a.jpg"]);
    expect(storageFetches(fetchSpy)).toEqual([]);
  });

  it("retries a dropped connection once before saying anything", async () => {
    seedFamily();
    seedMarks(["a.jpg"]);
    let drops = 1; // an iOS home-screen app's first request after resuming
    storageControl.failRead = () => (drops-- > 0 ? "storage/retry-limit-exceeded" : null);
    const { viewer } = await openViewer();
    expect(await within(viewer).findByRole("img", { name: "a.jpg" })).toBeInTheDocument();
    expect(storageControl.sdkReads.filter((p) => p.endsWith("a.jpg"))).toHaveLength(2);
    expect(within(viewer).queryByText("Couldn't load this file")).not.toBeInTheDocument();
  });

  it("doesn't retry a refusal: the rules said no", async () => {
    seedFamily();
    seedMarks(["a.jpg"]);
    storageControl.failRead = () => "storage/unauthorized";
    const { viewer } = await openViewer();
    expect(await within(viewer).findByText("You don't have access to this file any more.")).toBeInTheDocument();
    expect(storageControl.sdkReads).toHaveLength(1);
  });

  it("says why a file can't be loaded", async () => {
    seedFamily();
    seedMarks(["gone.jpg", "denied.jpg", "offline.jpg"]);
    storageControl.objects.delete("documents/alice/PERSONAL/m/gone.jpg");
    storageControl.failRead = (path) =>
      path.endsWith("denied.jpg") ? "storage/unauthorized" : path.endsWith("offline.jpg") ? "storage/retry-limit-exceeded" : null;
    const { user, viewer } = await openViewer();
    expect(await within(viewer).findByText("This file is missing from storage. Someone may have deleted it.")).toBeInTheDocument();
    await user.click(within(viewer).getByRole("button", { name: "Show denied.jpg" }));
    expect(await within(viewer).findByText("You don't have access to this file any more.")).toBeInTheDocument();
    // The codes behind it, for a screenshot: never the path.
    expect(within(viewer).getByText("storage: storage/unauthorized")).toBeInTheDocument();
    expect(viewer).not.toHaveTextContent(/documents\/alice/);
    await user.click(within(viewer).getByRole("button", { name: "Show offline.jpg" }));
    expect(await within(viewer).findByText("Check your connection and try again.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(within(viewer).getByText("storage: storage/retry-limit-exceeded")).toBeInTheDocument();
    expect(within(viewer).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("keeps the header clear of the notch and the footer clear of the home indicator", async () => {
    seedFamily();
    seedMarks();
    const { viewer } = await openViewer();
    const header = within(viewer).getByRole("heading", { name: "Marks" }).closest("header")!;
    const footer = within(viewer).getByRole("button", { name: "Show a.pdf" }).closest("footer")!;
    // Inset-aware padding, and nothing else on the same side that could override it.
    expect(header).toHaveClass("pt-safe-2", "sm:pt-safe-3", "pl-safe-3", "pr-safe-3");
    expect(footer).toHaveClass("safe-bottom", "pl-safe-3", "pr-safe-3");
    expect([...header.classList].filter((c) => /^(?:[a-z]+:)?(?:p|py|pt)-/.test(c) && !c.includes("safe"))).toEqual([]);
    expect([...footer.classList].filter((c) => /^(?:[a-z]+:)?(?:p|py|pb)-/.test(c) && !c.includes("safe"))).toEqual([]);
  });

  it("explains a password-protected PDF and offers the download", async () => {
    seedFamily();
    seedMarks(["locked.pdf"]);
    pdf.fail = "password";
    const { viewer } = await openViewer();
    expect(await within(viewer).findByText("This PDF is password-protected")).toBeInTheDocument();
    expect(within(viewer).getByRole("button", { name: "Download" })).toBeInTheDocument();
  });

  it("says when a PDF is damaged", async () => {
    seedFamily();
    seedMarks(["broken.pdf"]);
    pdf.fail = "broken";
    const { viewer } = await openViewer();
    expect(await within(viewer).findByText("Couldn't open this PDF")).toBeInTheDocument();
  });

  it("falls back to Download for files it can't show", async () => {
    seedFamily();
    const path = "documents/alice/PERSONAL/m/notes.docx";
    const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    storageControl.objects.set(path, { size: 2048, type });
    db.update("users/alice", {
      "documents.PERSONAL": [{ id: "m", title: "Marks", uploadedAt: "2026-01-15T10:00:00.000Z", files: [{ name: "notes.docx", path, type, size: 2048 }] }],
    });
    const { viewer } = await openViewer();
    expect(await within(viewer).findByText("Preview isn't available for this file")).toBeInTheDocument();
    expect(within(viewer).getByRole("button", { name: "Download" })).toBeInTheDocument();
    // One file: no thumbnails, no position, no zip of a single file.
    expect(within(viewer).queryByRole("navigation", { name: "Files" })).not.toBeInTheDocument();
    expect(within(viewer).queryByRole("button", { name: "Download all as zip" })).not.toBeInTheDocument();
  });

  it("falls back to Download when the browser can't decode an image (HEIC outside Safari)", async () => {
    seedFamily();
    seedMarks(["photo.jpg"]);
    const { viewer } = await openViewer();
    fireEvent.error(await within(viewer).findByRole("img", { name: "photo.jpg" }));
    expect(await within(viewer).findByText("Preview isn't available for this file")).toBeInTheDocument();
  });

  it("shares the file on screen", async () => {
    seedFamily();
    seedMarks();
    Object.defineProperty(navigator, "share", { configurable: true, value: vi.fn(async () => {}) });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    const { user, viewer } = await openViewer();
    await user.click(within(viewer).getByRole("button", { name: "Next file" }));
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/));
    await user.click(within(viewer).getByRole("button", { name: "Share files" }));
    const dialogs = await screen.findAllByRole("dialog");
    const share = dialogs[dialogs.length - 1];
    expect(within(share).getByRole("checkbox", { name: "b.jpg" })).toBeChecked();
    expect(within(share).getByRole("checkbox", { name: "a.pdf" })).not.toBeChecked();
    // Arrow keys in the share dialog don't page the viewer behind it.
    within(share).getByRole("checkbox", { name: "b.jpg" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/);
  });
});
