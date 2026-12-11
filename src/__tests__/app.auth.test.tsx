import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { ALICE, seedFamily } from "@/test/fixtures";
import { auth as fakeAuth, authState, db } from "@/test/fakeFirebase";
import { InviteErrorCode, InviteSignInError, resumeRedirectSignIn } from "@/services/auth.service";
import { readInvitedEmail } from "@/lib/invite";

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

  it("an installed Android/desktop app signs in by redirect, not a popup that can't report back", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q === "(display-mode: standalone)", addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    const popup = vi.spyOn(fakeAuth, "signInWithPopup");
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(authState.redirectStarted).toBe(true));
    expect(popup).not.toHaveBeenCalled();

    // Coming back from Google, even if the tab's sessionStorage was lost.
    sessionStorage.clear();
    await resumeRedirectSignIn();
    expect(db.get("users/newbie")).toMatchObject({ role: "Admin" });
  });

  it("a normal browser tab still uses the popup", async () => {
    const popup = vi.spyOn(fakeAuth, "signInWithPopup");
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(db.get("users/newbie")).toBeDefined());
    expect(popup).toHaveBeenCalledOnce();
    expect(authState.redirectStarted).toBe(false);
  });

  it("does nothing at startup when no redirect was started", async () => {
    authState.popupUser = NEWBIE;
    await resumeRedirectSignIn();
    expect(authState.currentUser).toBeNull();
  });
});

describe("Sign-in from an invitation link (/login?invite=...)", () => {
  const INVITE_URL = "/login?invite=newbie%40example.com";
  const STRAY = { uid: "stray", email: "other@example.com", displayName: "Other", photoURL: null };
  const unlock = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole("button", { name: /unlock your vault/i }));

  afterEach(() => {
    vi.restoreAllMocks();
    delete (navigator as { standalone?: boolean }).standalone;
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("names the invited account and asks Google's picker for it", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    expect(await screen.findByText("newbie@example.com")).toBeInTheDocument();
    expect(screen.getByText("Use the Google account the invitation was sent to")).toBeInTheDocument();
    expect(screen.queryByText(/signing in creates your family vault/i)).not.toBeInTheDocument();
    await unlock(user);
    await waitFor(() => expect(db.get("users/newbie")).toMatchObject({ role: "Member", familyId: "fam1" }));
    expect(authState.lastProvider!.customParameters).toEqual({ login_hint: "newbie@example.com", prompt: "select_account" });
    await waitFor(() => expect(screen.queryByRole("button", { name: /unlock your vault/i })).not.toBeInTheDocument());
  });

  it("refuses a different Google account: signs it out, creates no family, keeps the invite", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = STRAY;
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    await unlock(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You signed in as other@example.com, but this invitation is for newbie@example.com. Sign in with newbie@example.com to join the family."
    );
    expect(authState.currentUser).toBeNull();
    expect(db.get("users/stray")).toBeUndefined();
    expect(db.get("families/fam1")).toMatchObject({ members: ["alice", "bob", "carol"], invites: ["newbie@example.com"] });
    expect(db.keys().filter((k) => k.startsWith("families/"))).toEqual(["families/fam1"]);

    // Trying again with the right account works.
    authState.popupUser = NEWBIE;
    await unlock(user);
    await waitFor(() => expect(db.get("users/newbie")).toMatchObject({ role: "Member", familyId: "fam1" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not create a family when the invite was withdrawn", async () => {
    seedFamily({ signIn: false, invites: [] });
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    await unlock(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(/no pending invitation for newbie@example.com/i);
    expect(authState.currentUser).toBeNull();
    expect(db.get("users/newbie")).toBeUndefined();
    expect(db.keys().filter((k) => k.startsWith("families/"))).toEqual(["families/fam1"]);
  });

  it("on a device where someone else is signed in, offers to switch account instead of opening their vault", async () => {
    seedFamily({ invites: ["newbie@example.com"] }); // Alice is signed in
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    expect(await screen.findByText(/you're signed in as/i)).toHaveTextContent("You're signed in as alice@example.com, but this invitation is for newbie@example.com.");
    expect(screen.queryByRole("button", { name: /unlock your vault/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Switch account" }));
    await waitFor(() => expect(authState.currentUser).toBeNull());

    authState.popupUser = NEWBIE;
    await unlock(user);
    await waitFor(() => expect(db.get("users/newbie")).toMatchObject({ role: "Member", familyId: "fam1" }));
  });

  it("the signed-in person can still continue to their own vault", async () => {
    seedFamily({ invites: ["newbie@example.com"] });
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    await user.click(await screen.findByRole("button", { name: "Continue as alice@example.com" }));
    expect(await screen.findByText("Ally")).toBeInTheDocument();
  });

  it("the invited account, already signed in, goes straight in", async () => {
    seedFamily({ invites: ["alice@example.com"] });
    renderApp("/login?invite=alice%40example.com");
    expect(await screen.findByText("Ally")).toBeInTheDocument();
  });

  it("ignores a malformed invite parameter", async () => {
    renderApp("/login?invite=%3Cscript%3E");
    expect(await screen.findByText(/signing in creates your family vault/i)).toBeInTheDocument();
    expect(screen.queryByText(/you're invited/i)).not.toBeInTheDocument();
  });

  it("an installed app's redirect sign-in enforces the invite too, even if sessionStorage was lost", async () => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = STRAY;
    const user = userEvent.setup();
    renderApp(INVITE_URL);
    await unlock(user);
    await waitFor(() => expect(authState.redirectStarted).toBe(true));
    expect(authState.lastProvider!.customParameters.login_hint).toBe("newbie@example.com");
    expect(sessionStorage.getItem("fv-auth-invite")).toBe("newbie@example.com");

    // Google returns to the same URL; the tab's sessionStorage did not survive.
    sessionStorage.clear();
    window.history.replaceState(null, "", INVITE_URL);
    const error = await resumeRedirectSignIn().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InviteSignInError);
    expect((error as InviteSignInError).code).toBe(InviteErrorCode.WrongAccount);
    expect(authState.currentUser).toBeNull();
    expect(db.get("users/stray")).toBeUndefined();
  });

  it("a redirect sign-in without an invite still creates a family as before", async () => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    authState.popupUser = NEWBIE;
    const user = userEvent.setup();
    renderApp("/login");
    await unlock(user);
    await waitFor(() => expect(authState.redirectStarted).toBe(true));
    expect(authState.lastProvider!.customParameters).toEqual({});
    await resumeRedirectSignIn();
    expect(db.get("users/newbie")).toMatchObject({ role: "Admin" });
  });
});

describe("readInvitedEmail", () => {
  it.each([
    ["?invite=Dave%40Example.com", "dave@example.com"],
    ["?invite=%20dave%40example.com%20", "dave@example.com"],
    ["?invite=dave", null],
    ["?invite=", null],
    ["", null],
    ["?other=dave%40example.com", null],
  ])("%s -> %s", (search, expected) => expect(readInvitedEmail(search)).toBe(expected));
});
