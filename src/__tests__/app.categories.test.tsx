import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { db, storageControl } from "@/test/fakeFirebase";

const DEFAULTS = ["Personal", "Educational", "Professional", "Health", "Investments", "Home"];

describe("Categories page", () => {
  it("shows the six built-in categories under the member's name", async () => {
    seedFamily();
    renderApp("/categories/alice/");
    expect(await screen.findByRole("heading", { name: "Ally" })).toBeInTheDocument();
    for (const label of DEFAULTS) expect(screen.getByText(label)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Add Category" })).toBeInTheDocument();
  });

  it("another member's categories are read-only: no add, edit or delete (Firestore rules refuse it too)", async () => {
    seedFamily();
    db.update("users/bob", {
      customCategories: [{ id: "c_car", title: "Car", icon: "Car", createdAt: "2026-01-01T00:00:00.000Z" }],
    });
    renderApp("/categories/bob");
    expect(await screen.findByText("Car")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Category" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New category" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Car" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Car" })).not.toBeInTheDocument();
  });

  it("your own custom categories keep their edit and delete actions", async () => {
    seedFamily();
    db.update("users/alice", {
      customCategories: [{ id: "c_car", title: "Car", icon: "Car", createdAt: "2026-01-01T00:00:00.000Z" }],
    });
    renderApp("/categories/alice");
    expect(await screen.findByRole("button", { name: "Edit Car" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Car" })).toBeInTheDocument();
  });

  it("falls back to the member list for the name on a deep link", async () => {
    seedFamily();
    renderApp("/categories/bob");
    expect(await screen.findByRole("heading", { name: "Bob Member" })).toBeInTheDocument();
  });

  it("opens a category when its card is clicked", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await user.click(await screen.findByText("Health"));
    expect(await screen.findByText("Health Documents")).toBeInTheDocument();
  });

  it("filters categories by search, accent- and case-insensitively", async () => {
    seedFamily();
    db.update("users/alice", {
      customCategories: [{ id: "c_med", title: "Médical", icon: "Pill", createdAt: "2026-01-01T00:00:00.000Z" }],
    });
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await screen.findByText("Médical");
    await user.type(screen.getByLabelText("Search"), "MEDICAL");
    await waitFor(() => expect(screen.queryByText("Personal")).not.toBeInTheDocument());
    expect(screen.getByText("Médical")).toBeInTheDocument();
  });

  it("offers to create a category when the search has no match", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await screen.findByText("Personal");
    await user.type(screen.getByLabelText("Search"), "Vehicle");
    expect(await screen.findByText("No categories match “Vehicle”.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create “Vehicle”" }));
    expect(await screen.findByLabelText("Category name")).toHaveValue("Vehicle");
  });

  it("creates a custom category with a name and icon", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await screen.findByText("Personal");
    await user.click(screen.getAllByRole("button", { name: "Add Category" })[0]);
    await user.type(await screen.findByLabelText("Category name"), "Vehicles");
    await user.click(screen.getByRole("radio", { name: "Car" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/"Vehicles" category created/)).toBeInTheDocument();
    await waitFor(() => expect(db.get("users/alice")!.customCategories).toHaveLength(1));
    expect(db.get("users/alice")!.customCategories[0]).toMatchObject({ title: "Vehicles", icon: "Car" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("button", { name: "Edit Vehicles" })).toBeInTheDocument();
  });

  it("rejects a name that matches a built-in category", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await screen.findByText("Personal");
    await user.click(screen.getAllByRole("button", { name: "Add Category" })[0]);
    const name = await screen.findByLabelText("Category name");
    await user.type(name, "health");
    await user.tab();
    expect(screen.getByText('A category named "health" already exists.')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
  });

  it("filters the icon picker by meaning", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await screen.findByText("Personal");
    await user.click(screen.getAllByRole("button", { name: "Add Category" })[0]);
    await user.type(await screen.findByLabelText("Search icons"), "doctor");
    const tile = (name: string) => document.querySelector<HTMLButtonElement>(`[role=radio][aria-label="${name}"]`)!;
    await waitFor(() => expect(tile("Car").hidden).toBe(true));
    expect(tile("Stethoscope").hidden).toBe(false);
  });

  it("deletes a custom category together with its files", async () => {
    seedFamily();
    db.update("users/alice", {
      customCategories: [{ id: "c_ins", title: "Insurance", icon: "ShieldCheck", createdAt: "2026-01-01T00:00:00.000Z" }],
      "documents.c_ins": [storedDoc("alice", "c_ins", "i1", "Car policy")],
    });
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await user.click(await screen.findByRole("button", { name: "Delete Insurance" }));
    expect(await screen.findByText("1 document will be permanently deleted.", { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByText(/"Insurance" and its files were deleted/)).toBeInTheDocument();
    expect(db.get("users/alice")!.customCategories).toEqual([]);
    expect(db.get("users/alice")!.documents.c_ins).toBeUndefined();
    expect(storageControl.objects.has("documents/alice/c_ins/i1/i1.pdf")).toBe(false);
  });

  it("renames a custom category from its Edit button", async () => {
    seedFamily();
    db.update("users/alice", {
      customCategories: [{ id: "c_ins", title: "Insurance", icon: "ShieldCheck", createdAt: "2026-01-01T00:00:00.000Z" }],
    });
    const user = userEvent.setup();
    renderApp("/categories/alice/");
    await user.click(await screen.findByRole("button", { name: "Edit Insurance" }));
    const name = await screen.findByLabelText("Category name");
    expect(name).toHaveValue("Insurance");
    await user.clear(name);
    await user.type(name, "Policies");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/"Policies" category updated/)).toBeInTheDocument();
    expect(db.get("users/alice")!.customCategories[0]).toMatchObject({ id: "c_ins", title: "Policies" });
  });
});
