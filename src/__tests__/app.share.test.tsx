import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { db, storageControl } from "@/test/fakeFirebase";

/** Gives jsdom (which has no Web Share API) a share sheet; returns the mocks. */
const stubShareSheet = ({ canShare = true, share = async () => {} }: { canShare?: boolean; share?: () => Promise<void> } = {}) => {
  const mocks = { share: vi.fn(share), canShare: vi.fn(() => canShare) };
  Object.defineProperty(navigator, "share", { configurable: true, value: mocks.share });
  Object.defineProperty(navigator, "canShare", { configurable: true, value: mocks.canShare });
  return mocks;
};

afterEach(() => {
  delete (navigator as Partial<Navigator>).share;
  delete (navigator as Partial<Navigator>).canShare;
});

const seedMarks = (uid = "alice") =>
  db.update(`users/${uid}`, { "documents.PERSONAL": [storedDoc(uid, "PERSONAL", "m", "Marks", ["a.pdf", "b.jpg"])] });

const openShare = async (path = "/categories/alice/personal") => {
  const user = userEvent.setup();
  renderApp(path);
  await screen.findByText("Marks");
  await user.click(screen.getByRole("button", { name: "Share files" }));
  return { user, dialog: await screen.findByRole("dialog") };
};

const sharedFiles = (share: ReturnType<typeof stubShareSheet>["share"]) =>
  (share.mock.calls[0] as unknown as [ShareData])[0].files!;

describe("Share files", () => {
  it("offers no Share button where the browser can't share files", async () => {
    seedFamily();
    seedMarks();
    renderApp("/categories/alice/personal");
    await screen.findByText("Marks");
    expect(screen.getByRole("button", { name: "Download as zip" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share files" })).not.toBeInTheDocument();
  });

  it("shares the ticked files, as files with their names and types, and closes", async () => {
    seedFamily();
    seedMarks();
    const sheet = stubShareSheet();
    const { user, dialog } = await openShare();
    expect(within(dialog).getByText("Share Marks")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "a.pdf" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "b.jpg" })).toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: "b.jpg" }));
    expect(within(dialog).getByRole("checkbox", { name: "Select all" })).not.toBeChecked();
    await within(dialog).findByLabelText("a.pdf ready");
    await user.click(within(dialog).getByRole("button", { name: "Share" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sheet.share).toHaveBeenCalledTimes(1);
    const [shared] = sharedFiles(sheet.share);
    expect(sharedFiles(sheet.share)).toHaveLength(1);
    expect(shared.name).toBe("a.pdf");
    expect(shared.type).toBe("application/pdf");
    expect(shared.size).toBe(1000);
    // Never a link: download URLs bypass the security rules.
    expect(sheet.share.mock.calls[0]).toEqual([{ files: [shared] }]);
  });

  it("lets a family member share another member's document", async () => {
    seedFamily();
    seedMarks("bob");
    const sheet = stubShareSheet();
    const { user, dialog } = await openShare("/categories/bob/personal");
    await within(dialog).findByLabelText("a.pdf ready");
    await within(dialog).findByLabelText("b.jpg ready");
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(sheet.share).toHaveBeenCalledTimes(1));
    expect(sharedFiles(sheet.share).map((f) => f.name)).toEqual(["a.pdf", "b.jpg"]);
  });

  it("can't share nothing", async () => {
    seedFamily();
    seedMarks();
    stubShareSheet();
    const { user, dialog } = await openShare();
    await user.click(within(dialog).getByRole("checkbox", { name: "Select all" }));
    expect(within(dialog).getByRole("checkbox", { name: "a.pdf" })).not.toBeChecked();
    expect(within(dialog).getByText(/0 files/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Share" })).toBeDisabled();
  });

  it("keeps the dialog open, without an error, when the share sheet is dismissed", async () => {
    seedFamily();
    seedMarks();
    const sheet = stubShareSheet({ share: async () => { throw new DOMException("cancelled", "AbortError"); } });
    const { user, dialog } = await openShare();
    await within(dialog).findByLabelText("b.jpg ready");
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(sheet.share).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(/couldn't share/i)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Share" })).toBeEnabled();
  });

  it("says so when the device refuses these files", async () => {
    seedFamily();
    seedMarks();
    const sheet = stubShareSheet({ canShare: false });
    const { user, dialog } = await openShare();
    await within(dialog).findByLabelText("b.jpg ready");
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    expect(await screen.findByText("This device can't share these files.")).toBeInTheDocument();
    expect(sheet.share).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("reports a share failure", async () => {
    seedFamily();
    seedMarks();
    stubShareSheet({ share: async () => { throw new DOMException("too big", "NotAllowedError"); } });
    const { user, dialog } = await openShare();
    await within(dialog).findByLabelText("b.jpg ready");
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    expect(await screen.findByText("Couldn't share the files. Please try again.")).toBeInTheDocument();
  });

  it("blocks sharing while a ticked file failed to load, until it's unticked or retried", async () => {
    seedFamily();
    seedMarks();
    const sheet = stubShareSheet();
    const missing = "documents/alice/PERSONAL/m/b.jpg";
    const object = storageControl.objects.get(missing)!;
    storageControl.objects.delete(missing);
    const { user, dialog } = await openShare();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("1 file couldn't be loaded");
    await within(dialog).findByLabelText("a.pdf ready");
    expect(within(dialog).getByRole("button", { name: "Share" })).toBeDisabled();

    storageControl.objects.set(missing, object);
    await user.click(within(dialog).getByRole("button", { name: "Retry b.jpg" }));
    await within(dialog).findByLabelText("b.jpg ready");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(sharedFiles(sheet.share)).toHaveLength(2));
  });
});
