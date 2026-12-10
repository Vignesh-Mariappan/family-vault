import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { ALICE, seedFamily } from "@/test/fixtures";
import { auth as fakeAuth, authState, db } from "@/test/fakeFirebase";
import { resumeRedirectSignIn } from "@/services/auth.service";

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

describe("Sign-in by redirect (installed iOS app, blocked popup)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (navigator as { standalone?: boolean }).standalone;
    sessionStorage.clear();
  });

  it("an installed iPhone app redirects to Google, then finishes onboarding on return", async () => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    const popup = vi.spyOn(fakeAuth, "signInWithPopup");
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(authState.redirectStarted).toBe(true));
    expect(popup).not.toHaveBeenCalled();
    expect(db.get("users/newbie")).toBeUndefined();

    // The page comes back from Google: main.tsx calls resumeRedirectSignIn.
    await resumeRedirectSignIn();
    expect(db.get("users/newbie")).toMatchObject({ role: "Admin" });
    expect(sessionStorage.getItem("fv-auth-redirect")).toBeNull();
  });

  it("falls back to a redirect when the browser blocks the popup", async () => {
    authState.popupError = Object.assign(new Error("blocked"), { code: "auth/popup-blocked" });
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(authState.redirectStarted).toBe(true));
    expect(screen.queryByText(/failed to sign in|error/i)).not.toBeInTheDocument();
  });

  it("does nothing at startup when no redirect was started", async () => {
    authState.popupUser = NEWBIE;
    await resumeRedirectSignIn();
    expect(authState.currentUser).toBeNull();
  });
});
