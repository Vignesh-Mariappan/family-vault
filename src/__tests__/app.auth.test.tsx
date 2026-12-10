import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { ALICE, seedFamily } from "@/test/fixtures";
import { authState, db } from "@/test/fakeFirebase";

const NEWBIE = { uid: "newbie", email: "newbie@example.com", displayName: "New Bie", photoURL: "https://img/n.png" };

describe("Sign-in", () => {
  it("creates an Admin user and a new family for an uninvited first-time user", async () => {
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(db.get("users/newbie")).toBeDefined());
    const record = db.get("users/newbie")!;
    expect(record).toMatchObject({ email: "newbie@example.com", displayName: "New Bie", nickName: "", role: "Admin", photoURL: "https://img/n.png" });
    const family = db.get(`families/${record.familyId}`)!;
    expect(family).toEqual({ createdBy: "newbie", members: ["newbie"], invites: [] });
  });

  it("joins the inviting family as a Member", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(db.get("users/newbie")).toBeDefined());
    expect(db.get("users/newbie")).toMatchObject({ role: "Member", familyId: "fam1" });
    expect(db.get("families/fam1")).toMatchObject({ members: ["alice", "bob", "carol", "newbie"], invites: [] });
  });

  it("leaves a returning user's records untouched", async () => {
    seedFamily({ signIn: false });
    authState.popupUser = ALICE;
    const before = db.get("users/alice");
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    expect(await screen.findByText("Ally")).toBeInTheDocument();
    expect(db.get("users/alice")).toEqual(before);
  });

  it("returns to the page that required sign-in", async () => {
    seedFamily({ signIn: false });
    authState.popupUser = ALICE;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    expect(await screen.findByText("Vault Members")).toBeInTheDocument();
  });
});
