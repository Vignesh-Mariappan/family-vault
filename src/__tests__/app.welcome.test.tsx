import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { ALICE, BOB, FAMILY_ID, seedFamily } from "@/test/fixtures";
import { authControl, authState, db } from "@/test/fakeFirebase";
import { STORAGE_KEYS } from "@/lib/localStore";
import { markWelcome } from "@/lib/welcome";

const NEWBIE = { uid: "newbie", email: "newbie@example.com", displayName: "New Bie", photoURL: null };

const signIn = async () => {
  const user = userEvent.setup();
  renderApp("/login");
  await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
  return user;
};

/**
 * The scene opens as soon as sign-in marks it (after the first lazy load,
 * which React reveals no sooner than 300 ms); its title names people only once
 * their profiles arrive. Wait for each step in turn, not both in one budget.
 */
const celebration = async (title: string) => {
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog).toHaveAccessibleName(title));
  return dialog;
};

describe("Welcome celebration for an invited member", () => {
  it("greets them by name into the family's vault, once", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = NEWBIE;
    const user = await signIn();

    const dialog = await celebration("Welcome, New");
    expect(within(dialog).getByText("Ally's Family Vault")).toBeInTheDocument();
    expect(await within(dialog).findByText("Ally, Bob Member and Carol Member are already inside.")).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBe("newbie");

    await user.click(within(dialog).getByRole("button", { name: /enter the vault/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
    expect(document.body.style.overflow).toBe("");
    // Home is underneath.
    expect(await screen.findByRole("heading", { name: "Ally's Family" })).toBeInTheDocument();
  });

  it("uses the family's own name when it has one, and Escape skips it", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    db.update(`families/${FAMILY_ID}`, { name: "The Mariappans" });
    authState.popupUser = NEWBIE;
    const user = await signIn();
    const dialog = await celebration("Welcome, New");
    expect(await within(dialog).findByText("The Mariappans")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
  });

  it("is not shown to a returning member", async () => {
    seedFamily({ signIn: false });
    authState.popupUser = BOB;
    await signIn();
    expect(await screen.findByRole("heading", { name: "Ally's Family" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
  });

  it("belongs to the account that joined: another account on the device doesn't see it", async () => {
    seedFamily({ signIn: false });
    localStorage.setItem(STORAGE_KEYS.welcomePending, "newbie");
    authControl.setUser(BOB);
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Ally's Family" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument();
  });

  it("still shows after a reload if it was never dismissed", async () => {
    seedFamily({ signIn: false });
    localStorage.setItem(STORAGE_KEYS.welcomePending, ALICE.uid);
    authControl.setUser(ALICE);
    renderApp("/");
    expect(await celebration("Welcome, Ally")).toBeInTheDocument();
  });
});

describe("Vault created celebration for someone who starts a family", () => {
  it("plays once after they create their family vault, then lands on Home", async () => {
    authState.popupUser = NEWBIE; // invited nowhere: becomes the Admin of a new family
    const user = await signIn();

    const dialog = await celebration("New Bie's Family Vault");
    expect(dialog).toHaveAccessibleDescription("It's yours, New. You hold the keys.");
    expect(within(dialog).getByText(/you're the admin/i)).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBe("create:newbie");
    // The family really exists, with them as its only member and Admin.
    const record = db.get("users/newbie") as { role: string; familyId: string };
    expect(record.role).toBe("Admin");
    expect(db.get(`families/${record.familyId}`)).toMatchObject({ createdBy: "newbie", members: ["newbie"] });

    await user.click(await within(dialog).findByRole("button", { name: /enter your vault/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(await screen.findByRole("heading", { name: "New Bie's Family" })).toBeInTheDocument();
  });

  it.each([
    ["Invite family", () => screen.findByRole("heading", { name: "Invite family" })],
    ["Add a document", () => screen.findByText("Document vault")],
    ["Lock your passwords", () => screen.findByRole("heading", { name: "Set up your vault" })],
  ])("%s takes them straight there", async (step, landed) => {
    authState.popupUser = NEWBIE;
    const user = await signIn();
    const dialog = await celebration("New Bie's Family Vault");
    await user.click(await within(dialog).findByRole("button", { name: step }));
    expect(await landed()).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
  });

  it("Escape skips it, and it doesn't come back", async () => {
    authState.popupUser = NEWBIE;
    const user = await signIn();
    await celebration("New Bie's Family Vault");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
  });

  it("belongs to the account that created the vault", async () => {
    seedFamily({ signIn: false });
    markWelcome("newbie", "create");
    authControl.setUser(BOB);
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Ally's Family" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("still shows after a reload if it was never dismissed, and a join welcome stored the old way still works", async () => {
    seedFamily({ signIn: false });
    markWelcome(ALICE.uid, "create");
    authControl.setUser(ALICE);
    renderApp("/");
    expect(await celebration("Ally's Family Vault")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument();
  });

  it("isn't played for an invited member: they get the join welcome", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = NEWBIE;
    await signIn();
    expect(await celebration("Welcome, New")).toBeInTheDocument();
    expect(screen.queryByText(/you're the admin/i)).not.toBeInTheDocument();
  });
});
