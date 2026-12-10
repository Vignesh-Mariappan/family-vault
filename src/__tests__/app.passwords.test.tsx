import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily } from "@/test/fixtures";
import { db } from "@/test/fakeFirebase";

const addPassword = async (user: ReturnType<typeof userEvent.setup>, website: string, username: string, password: string) => {
  await user.click(screen.getByRole("button", { name: /save password/i }));
  await user.type(await screen.findByPlaceholderText("Enter the website address..."), website);
  await user.type(screen.getByPlaceholderText("Enter the username / email / phone number..."), username);
  await user.type(screen.getByPlaceholderText("Enter the password..."), password);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getAllByText(/password saved successfully/i).length).toBeGreaterThan(0));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
};

describe("Password vault", () => {
  it("shows the empty state", async () => {
    seedFamily();
    renderApp("/password-vault/alice");
    expect(await screen.findByText("No Passwords Saved")).toBeInTheDocument();
  });

  it("saves a password encrypted and reveals it on demand", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await screen.findByText("No Passwords Saved");
    await addPassword(user, "bank.example", "alice01", "s3cret!");

    const stored = db.get("users/alice")!.passwords;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ website: "bank.example", username: "alice01" });
    expect(stored[0].password).not.toContain("s3cret!");

    const details = await screen.findByText("Last Updated");
    const card = details.closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText("••••••••")).toBeInTheDocument();
    const reveal = within(card).getAllByRole("button").find((b) => b.querySelector(".lucide-eye"))!;
    await user.click(reveal);
    const revealed = screen.getByText("Last Updated").closest("[data-slot=card]") as HTMLElement;
    expect(within(revealed).getByText("s3cret!")).toBeInTheDocument();
  });

  it("shows the selected entry's details", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await screen.findByText("No Passwords Saved");
    await addPassword(user, "one.example", "first", "p1");
    await addPassword(user, "two.example", "second", "p2");
    await user.click(screen.getByText("two.example"));
    const card = (await screen.findByText("Last Updated")).closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText("second")).toBeInTheDocument();
  });

  it("deletes the selected password", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await screen.findByText("No Passwords Saved");
    await addPassword(user, "bank.example", "alice01", "s3cret!");
    const card = (await screen.findByText("Last Updated")).closest("[data-slot=card]") as HTMLElement;
    const del = within(card).getAllByRole("button").find((b) => b.querySelector(".lucide-trash2, .lucide-trash-2"))!;
    await user.click(del);
    expect(await screen.findByText(/deleted password from the vault/i)).toBeInTheDocument();
    await waitFor(() => expect(db.get("users/alice")!.passwords).toEqual([]));
    expect(await screen.findByText("No Passwords Saved")).toBeInTheDocument();
  });
});
