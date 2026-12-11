import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { ALICE, BOB, FAMILY_ID, seedFamily } from "@/test/fixtures";
import { authControl, authState, db } from "@/test/fakeFirebase";
import { STORAGE_KEYS } from "@/lib/localStore";

const NEWBIE = { uid: "newbie", email: "newbie@example.com", displayName: "New Bie", photoURL: null };

const signIn = async () => {
  const user = userEvent.setup();
  renderApp("/login");
  await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
  return user;
};

describe("Welcome celebration for an invited member", () => {
  it("greets them by name into the family's vault, once", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = NEWBIE;
    const user = await signIn();

    const dialog = await screen.findByRole("dialog", { name: "Welcome, New" });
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
    const dialog = await screen.findByRole("dialog", { name: "Welcome, New" });
    expect(await within(dialog).findByText("The Mariappans")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument());
    expect(localStorage.getItem(STORAGE_KEYS.welcomePending)).toBeNull();
  });

  it("is not shown to someone who starts their own family, or to a returning member", async () => {
    authState.popupUser = NEWBIE; // not invited: becomes an Admin of a new family
    await signIn();
    await waitFor(() => expect(db.get("users/newbie")).toBeDefined());
    expect(await screen.findByRole("heading", { name: "New Bie's Family" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /welcome/i })).not.toBeInTheDocument();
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
    expect(await screen.findByRole("dialog", { name: "Welcome, Ally" })).toBeInTheDocument();
  });
});
