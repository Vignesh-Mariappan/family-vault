import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, CAROL, seedFamily, seedHousehold } from "@/test/fixtures";
import { authControl, db, storageControl } from "@/test/fakeFirebase";
import { householdApi } from "@/test/fakeHouseholdApi";

type User = ReturnType<typeof userEvent.setup>;

const signInAs = (who: typeof BOB) => {
  seedFamily({ signIn: false });
  authControl.setUser(who);
};

const uploadPdf = async (user: User, name: string) => {
  await user.click(await screen.findByRole("button", { name: "Upload Document" }));
  await screen.findByText("Upload Documents");
  await user.click(screen.getByLabelText(/compress documents before uploading/i));
  await user.upload(document.getElementById("file-upload") as HTMLInputElement, new File(["%PDF-1.4"], name, { type: "application/pdf" }));
  await user.click(screen.getByRole("button", { name: "Submit" }));
  expect(await screen.findByText(/your document is safe in the vault/i)).toBeInTheDocument();
};

describe("Household: the family's shared vault", () => {
  it("Home shows the Household card with its counts, next to the members", async () => {
    seedFamily();
    seedHousehold();
    renderApp("/");
    const card = await screen.findByRole("article", { name: "Household" });
    expect(within(card).getByText("Shared by everyone in the family")).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByText("1")).toBeInTheDocument());
    expect(within(card).getByRole("link", { name: "Household documents" })).toHaveAttribute("href", "/categories/household/");
    expect(within(card).getByRole("link", { name: "Household passwords" })).toHaveAttribute("href", "/password-vault/household");
  });

  it("opens with no record yet: an empty vault anyone can add to", async () => {
    signInAs(CAROL);
    renderApp("/categories/household/");
    expect(await screen.findByRole("heading", { name: "Household" })).toBeInTheDocument();
    expect(screen.getByText("Shared by the family")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Add Category" })).toBeInTheDocument();
  });

  it("a Member uploads into the Household; it's stored on the family, not on them", async () => {
    signInAs(BOB);
    const user = userEvent.setup();
    renderApp("/categories/household/home");
    expect(await screen.findByText("No home documents uploaded yet.")).toBeInTheDocument();
    await uploadPdf(user, "Insurance.pdf");
    expect(await screen.findByText("Insurance")).toBeInTheDocument();

    const [stored] = db.get("households/fam1")!.documents.HOME;
    expect(stored.title).toBe("Insurance");
    expect([...storageControl.objects.keys()].some((p) => p.startsWith(`household/fam1/HOME/${stored.id}/`))).toBe(true);
    expect(db.get("users/bob")!.documents.HOME).toBeUndefined();
  });

  it("anyone in the family edits and deletes Household documents, whoever added them", async () => {
    signInAs(CAROL);
    seedHousehold();
    const user = userEvent.setup();
    renderApp("/categories/household/home");
    const row = (await screen.findByText("Boiler warranty")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Delete document" }));
    await user.click(await screen.findByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByText(/removed from the vault successfully/i)).toBeInTheDocument();
    await waitFor(() => expect(db.get("households/fam1")!.documents.HOME).toEqual([]));
    expect(storageControl.objects.has("household/fam1/HOME/h1/boiler.pdf")).toBe(false);
  });

  it("a Member creates a Household category", async () => {
    signInAs(BOB);
    const user = userEvent.setup();
    renderApp("/categories/household/");
    await user.click(await screen.findByRole("button", { name: "Add Category" }));
    await user.type(await screen.findByLabelText("Category name"), "Utilities");
    await user.click(screen.getByRole("radio", { name: "Car" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/"Utilities" category created/)).toBeInTheDocument();
    await waitFor(() => expect(db.get("households/fam1")!.customCategories).toHaveLength(1));
    expect(db.get("users/bob")!.customCategories).toBeUndefined();
    expect(await screen.findByRole("button", { name: "Edit Utilities" })).toBeInTheDocument();
  });

  it("Household passwords: anyone adds and deletes them", async () => {
    signInAs(BOB);
    const user = userEvent.setup();
    renderApp("/password-vault/household");
    expect(await screen.findByRole("heading", { name: "Household passwords" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /save password/i }));
    await user.type(await screen.findByPlaceholderText("Enter the website address..."), "wifi.home");
    await user.type(screen.getByPlaceholderText("Enter the username / email / phone number..."), "HomeNet");
    await user.type(screen.getByPlaceholderText("Enter the password..."), "letmein");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(db.get("households/fam1")!.passwords).toHaveLength(1));
    expect(db.get("households/fam1")!.passwords[0].password).not.toContain("letmein");
    expect(db.get("users/bob")!.passwords).toBeUndefined();

    const card = (await screen.findByText("Last Updated")).closest("[data-slot=card]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: "Delete password" }));
    await waitFor(() => expect(db.get("households/fam1")!.passwords).toEqual([]));
  });

  it("another member's passwords, opened by link, are private: not even their legacy list is shown", async () => {
    seedFamily();
    db.update("users/bob", { passwords: [{ id: "p1", website: "bank.example", username: "bob", password: "x", notes: "", createdAt: new Date(), updatedAt: new Date() }] });
    renderApp("/password-vault/bob");
    expect(await screen.findByText("Passwords are private")).toBeInTheDocument();
    expect(screen.queryByText("bank.example")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save password/i })).not.toBeInTheDocument();
  });

  it("a member's own vault is unchanged: uploads still go to their record", async () => {
    seedFamily();
    seedHousehold();
    const user = userEvent.setup();
    renderApp("/categories/alice/home");
    await screen.findByText("No home documents uploaded yet.");
    await uploadPdf(user, "Lease.pdf");
    await waitFor(() => expect(db.get("users/alice")!.documents.HOME).toHaveLength(1));
    expect(db.get("households/fam1")!.documents.HOME).toHaveLength(1);
  });
});

describe("Move to Household", () => {
  it("moves one of your documents into the Household, in the category you pick", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    const row = (await screen.findByText("Passport")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Move to Household" }));
    const dialog = await screen.findByRole("dialog", { name: /move “passport” to the household/i });
    expect(dialog).toHaveTextContent("Anyone in the family will be able to change or delete it");
    const select = within(dialog).getByLabelText("Household category");
    expect(select).toHaveValue("PERSONAL");
    await user.selectOptions(select, "HOME");
    await user.click(within(dialog).getByRole("button", { name: "Move" }));

    expect(await screen.findByText("“Passport” moved to the Household")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Passport")).not.toBeInTheDocument());
    expect(db.get("users/alice")!.documents.PERSONAL.map((d: { id: string }) => d.id)).toEqual(["d2"]);
    const [moved] = db.get("households/fam1")!.documents.HOME;
    expect(moved).toMatchObject({ id: "d1", title: "Passport" });
    expect(storageControl.objects.has("documents/alice/PERSONAL/d1/d1.pdf")).toBe(false);
    expect(storageControl.objects.has("household/fam1/HOME/d1/d1.pdf")).toBe(true);
  });

  it("suggests the Household category with the same name for a custom category", async () => {
    seedFamily();
    seedHousehold();
    db.update("households/fam1", { customCategories: [{ id: "c_hh", title: "Vehicle", icon: "Car", createdAt: "2026-01-01" }] });
    db.update("users/alice", {
      customCategories: [{ id: "c_mine", title: "vehicle", icon: "Car", createdAt: "2026-01-01" }],
      "documents.c_mine": [{ id: "v1", title: "RC book", uploadedAt: "2026-01-01", files: [{ name: "rc.pdf", url: "https://fake.storage/documents%2Falice%2Fc_mine%2Fv1%2Frc.pdf", type: "application/pdf", size: 1 }] }],
    });
    storageControl.objects.set("documents/alice/c_mine/v1/rc.pdf", { size: 1, type: "application/pdf" });
    const user = userEvent.setup();
    renderApp("/categories/alice/custom/c_mine");
    const row = (await screen.findByText("RC book")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Move to Household" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByLabelText("Household category")).toHaveValue("c_hh"));
  });

  it("isn't offered on someone else's vault or in the Household itself", async () => {
    seedFamily();
    seedHousehold();
    renderApp("/categories/bob/health");
    await screen.findByText("Blood report");
    expect(screen.queryByRole("button", { name: "Move to Household" })).not.toBeInTheDocument();
  });

  it("isn't offered inside the Household", async () => {
    seedFamily();
    seedHousehold();
    renderApp("/categories/household/home");
    await screen.findByText("Boiler warranty");
    expect(screen.queryByRole("button", { name: "Move to Household" })).not.toBeInTheDocument();
  });

  it("a failed move keeps the document and says so", async () => {
    seedFamily();
    householdApi.failCopy = () => true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp("/categories/alice/personal");
    const row = (await screen.findByText("Passport")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Move to Household" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Move" }));
    expect(await screen.findByText("Couldn't move the document. Please try again.")).toBeInTheDocument();
    expect(db.get("users/alice")!.documents.PERSONAL).toHaveLength(2);
    expect(db.get("households/fam1")).toBeUndefined();
  });
});
