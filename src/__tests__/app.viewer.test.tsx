import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { db, fakeUrl, storageControl } from "@/test/fakeFirebase";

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
  spy.mock.calls.map(([u]) => decodeURIComponent(String(u))).filter((u) => u.startsWith("https://fake.storage/"));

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

  it("takes ← → straight after opening, before anything in the viewer is clicked", async () => {
    seedFamily();
    seedMarks();
    const { user, viewer } = await openViewer();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(viewer).toHaveAccessibleDescription(/^b\.jpg ·/));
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
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { viewer } = await openViewer();
    await within(viewer).findByRole("img", { name: "Page 1 of 2" });
    await waitFor(() => expect(storageFetches(fetchSpy).some((u) => u.endsWith("b.jpg"))).toBe(true));
    expect(storageFetches(fetchSpy).some((u) => u.endsWith("c.jpg"))).toBe(false);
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
      "documents.PERSONAL": [{ id: "m", title: "Marks", uploadedAt: "2026-01-15T10:00:00.000Z", files: [{ name: "notes.docx", url: fakeUrl(path), type, size: 2048 }] }],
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
