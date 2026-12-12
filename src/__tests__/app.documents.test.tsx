import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { db, storageControl } from "@/test/fakeFirebase";

const rowTitles = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0].textContent);

describe("Category documents page", () => {
  it("lists the member's documents sorted by title, under their display name", async () => {
    seedFamily();
    renderApp("/categories/alice/personal");
    expect(await screen.findByText("Personal Documents")).toBeInTheDocument();
    await screen.findByText("Passport");
    expect(screen.getByRole("heading", { name: "Ally" })).toBeInTheDocument();
    expect(rowTitles()).toEqual(["Aadhaar card", "Passport"]);
  });

  it("shows the empty state for a category without documents", async () => {
    seedFamily();
    renderApp("/categories/alice/home");
    expect(await screen.findByText("No home documents uploaded yet.")).toBeInTheDocument();
  });

  it("filters by title as you type (debounced)", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    await user.type(screen.getByLabelText("Search"), "pass");
    await waitFor(() => expect(screen.queryByText("Aadhaar card")).not.toBeInTheDocument());
    expect(screen.getByText("Passport")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Search"));
    await user.type(screen.getByLabelText("Search"), "zzz");
    expect(await screen.findByText("No documents match “zzz”.")).toBeInTheDocument();
  });

  it("paginates ten documents per page", async () => {
    seedFamily();
    db.update("users/alice", {
      "documents.PERSONAL": Array.from({ length: 12 }, (_, i) =>
        storedDoc("alice", "PERSONAL", `p${i}`, `Doc ${String(i).padStart(2, "0")}`)
      ),
    });
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
    expect(rowTitles()).toHaveLength(10);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(rowTitles()).toEqual(["Doc 10", "Doc 11"]);
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("switches between table, grid and list views and remembers the choice", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    expect(screen.getByRole("table")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /grid/i }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Passport" })).toBeInTheDocument();
    expect(localStorage.getItem("documentViewMode")).toBe("grid");
    await user.click(screen.getByRole("button", { name: /list/i }));
    expect(screen.getByRole("list")).toBeInTheDocument();
    expect(localStorage.getItem("documentViewMode")).toBe("list");
  });

  it("shows Edit and Delete only to the owner", async () => {
    seedFamily();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    expect(screen.getAllByRole("button", { name: "Edit document" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete document" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "View files" })).toHaveLength(2);
    // Zip download was removed: files are downloaded one by one from the viewer.
    expect(screen.queryByRole("button", { name: "Download as zip" })).not.toBeInTheDocument();
  });

  it("hides Upload, Edit and Delete on another member's documents", async () => {
    seedFamily();
    renderApp("/categories/bob/health");
    await screen.findByText("Blood report");
    expect(screen.queryByRole("button", { name: "Upload Document" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit document" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete document" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View files" })).toBeInTheDocument();
  });

  it("an empty category of another member offers no upload", async () => {
    seedFamily();
    renderApp("/categories/bob/personal");
    expect(await screen.findByText(/no personal documents uploaded yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add the first one/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload Document" })).not.toBeInTheDocument();
  });

  it("your own empty category offers the upload", async () => {
    seedFamily();
    renderApp("/categories/alice/home");
    expect(await screen.findByRole("button", { name: /add the first one/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload Document" })).toBeInTheDocument();
  });

  it("opens a document's files in the viewer", async () => {
    seedFamily();
    db.update("users/alice", { "documents.PERSONAL": [storedDoc("alice", "PERSONAL", "m", "Marks", ["a.jpg", "b.jpg"])] });
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Marks");
    await user.click(screen.getByRole("button", { name: "View files" }));
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByRole("heading", { name: "Marks" })).toBeInTheDocument();
    expect(await within(viewer).findByRole("img", { name: "a.jpg" })).toBeInTheDocument();
    expect(within(viewer).getByRole("button", { name: "Download file" })).toBeInTheDocument();
    expect(within(viewer).queryByRole("button", { name: /zip/i })).not.toBeInTheDocument();
  });

  it("uploads a new document from the drawer", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    await user.click(screen.getByRole("button", { name: /upload document/i }));
    await screen.findByText("Upload Documents");
    await user.click(screen.getByLabelText(/compress documents before uploading/i));
    const input = document.getElementById("file-upload") as HTMLInputElement;
    await user.upload(input, new File(["%PDF-1.4 hello"], "Driving licence.pdf", { type: "application/pdf" }));
    expect(screen.getByPlaceholderText("Enter document title")).toHaveValue("Driving licence");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/your document is safe in the vault/i)).toBeInTheDocument();
    expect(await screen.findByText("Driving licence")).toBeInTheDocument();
    const docs = db.get("users/alice")!.documents.PERSONAL;
    expect(docs).toHaveLength(3);
    expect(docs[2].files[0].name).toBe("Driving licence.pdf");
    expect(localStorage.getItem("uploadCompressDocs")).toBe("false");
  });

  it("reports a failed upload and saves nothing", async () => {
    seedFamily();
    storageControl.failUpload = () => true;
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    await user.click(screen.getByRole("button", { name: /upload document/i }));
    await user.click(await screen.findByLabelText(/compress documents before uploading/i));
    await user.upload(document.getElementById("file-upload") as HTMLInputElement, new File(["x"], "x.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/upload failed, nothing was saved/i)).toBeInTheDocument();
    expect(db.get("users/alice")!.documents.PERSONAL).toHaveLength(2);
  });

  it("deletes a document and its files after confirmation", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    const passportRow = screen.getByText("Passport").closest("tr")!;
    await user.click(within(passportRow).getByRole("button", { name: "Delete document" }));
    await user.click(await screen.findByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(screen.queryByText("Passport")).not.toBeInTheDocument());
    expect(await screen.findByText(/removed from the vault successfully/i)).toBeInTheDocument();
    expect(db.get("users/alice")!.documents.PERSONAL.map((d: { id: string }) => d.id)).toEqual(["d2"]);
    expect(storageControl.objects.has("documents/alice/PERSONAL/d1/d1.pdf")).toBe(false);
  });

  it("renames a document from the Edit drawer", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    const passportRow = screen.getByText("Passport").closest("tr")!;
    await user.click(within(passportRow).getByRole("button", { name: "Edit document" }));
    const title = await screen.findByLabelText("Document title");
    expect(title).toHaveValue("Passport");
    await user.clear(title);
    await user.type(title, "Passport (renewed)");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/your document has been updated/i)).toBeInTheDocument();
    expect(await screen.findByText("Passport (renewed)")).toBeInTheDocument();
    expect(db.get("users/alice")!.documents.PERSONAL[0].title).toBe("Passport (renewed)");
  });

  it("won't let an edit remove the document's last file", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    await user.click(within(screen.getByText("Passport").closest("tr")!).getByRole("button", { name: "Edit document" }));
    expect(await screen.findByRole("button", { name: "Remove d1.pdf" })).toBeDisabled();
    expect(screen.getByText(/to replace this one, add the new file first/i)).toBeInTheDocument();
  });

  it("shows a custom category's documents under its own title", async () => {
    seedFamily();
    db.update("users/alice", {
      customCategories: [{ id: "c_ins", title: "Insurance", icon: "ShieldCheck", createdAt: "2026-01-01T00:00:00.000Z" }],
      "documents.c_ins": [storedDoc("alice", "c_ins", "i1", "Car policy")],
    });
    renderApp("/categories/alice/custom/c_ins");
    expect(await screen.findByText("Insurance Documents")).toBeInTheDocument();
    expect(await screen.findByText("Car policy")).toBeInTheDocument();
  });

  it("explains when a custom category doesn't exist", async () => {
    seedFamily();
    renderApp("/categories/alice/custom/c_missing");
    expect(await screen.findByText("This category doesn't exist.")).toBeInTheDocument();
  });
});
