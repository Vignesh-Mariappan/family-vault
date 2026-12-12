/**
 * Bugs found while refactoring. Each of these failed on the original code
 * (commit before the refactor) and guards the fix from here on.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { seedVault, unlockInUi } from "@/test/vault";
import { authControl, authState, db, metrics } from "@/test/fakeFirebase";

const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

afterEach(() => vi.restoreAllMocks());

describe("family data", () => {
  it("keeps member cards in family order when a member's record changes", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Carol Member");
    db.update("users/bob", { nickName: "Bobby" });
    await screen.findByText("Bobby");
    const titles = screen.getAllByText(/^(Ally|Bobby|Carol Member)$/).map((t) => t.textContent);
    expect(titles).toEqual(["Ally", "Bobby", "Carol Member"]);
  });

  it("does not re-subscribe to every member when the signed-in user uploads a document", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Carol Member");
    await settle();
    const before = metrics.subscriptions;
    db.update("users/alice", { "documents.HOME": [storedDoc("alice", "HOME", "h1", "Rent")] });
    await settle();
    expect(metrics.subscriptions - before).toBe(0);
  });

  it("finishes loading for a signed-in user who has no family yet", async () => {
    db.set("users/solo", { email: "solo@example.com", displayName: "Solo", role: "Admin" });
    authControl.setUser({ uid: "solo", email: "solo@example.com", displayName: "Solo", photoURL: null });
    renderApp("/");
    await settle();
    await waitFor(() => expect(document.querySelectorAll("main [data-slot=skeleton]")).toHaveLength(0));
  });
});

describe("sign-in", () => {
  it("creates a new Admin without throwing internally", async () => {
    const logged = vi.spyOn(console, "log");
    const errored = vi.spyOn(console, "error");
    authState.popupUser = { uid: "n", email: "n@example.com", displayName: "N", photoURL: null };
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(db.get("users/n")).toBeDefined());
    await settle();
    const calls = [...logged.mock.calls, ...errored.mock.calls].flat().map(String);
    expect(calls.filter((c) => /error/i.test(c))).toEqual([]);
  });

  it("matches an invite even when Google returns the email in mixed case", async () => {
    seedFamily({ signIn: false, invites: ["newbie@example.com"] });
    authState.popupUser = { uid: "newbie", email: "NewBie@Example.com", displayName: "New", photoURL: null };
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    await waitFor(() => expect(db.get("users/newbie")).toBeDefined());
    expect(db.get("users/newbie")).toMatchObject({ role: "Member", familyId: "fam1", email: "newbie@example.com" });
    expect(db.get("families/fam1")!.invites).toEqual([]);
  });

  it("tells the user when sign-in fails", async () => {
    authState.popupError = Object.assign(new Error("network"), { code: "auth/network-request-failed" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: /unlock your vault/i }));
    expect(await screen.findByText(/sign-in failed/i)).toBeInTheDocument();
  });
});

describe("password vault", () => {
  const add = async (user: ReturnType<typeof userEvent.setup>, website: string) => {
    await user.click(screen.getByRole("button", { name: /save password/i }));
    await user.type(await screen.findByLabelText("Website Address"), website);
    await user.type(screen.getByLabelText("Username / Email / Phone number"), `${website}-user`);
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The drawer closes once the write commits; the login is listed only after
    // the snapshot arrives and it's decrypted. Wait for that, not the drawer.
    await waitFor(() => within(screen.getByRole("list", { name: "Saved logins" })).getByText(website));
  };

  it("keeps the add form's labels on its own inputs once a password is shown (no duplicate ids)", async () => {
    seedFamily();
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await screen.findByText("No Passwords Saved");
    await add(user, "one.example");
    await screen.findByText("Last Updated");
    await add(user, "two.example");
    expect(await screen.findByRole("button", { name: /two\.example/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /one\.example/ })).toBeInTheDocument();
    expect(db.get("vaults/alice")!.entries).toHaveLength(2);
  });

  it("does not rebuild the details card when the password is revealed", async () => {
    seedFamily();
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await screen.findByText("No Passwords Saved");
    await add(user, "bank.example");
    const card = (await screen.findByText("Last Updated")).closest("[data-slot=card]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /show password/i }));
    expect(card.isConnected).toBe(true);
    expect(within(card).getByText("pw")).toBeInTheDocument();
  });

  it("keeps the selected entry when another password is added", async () => {
    seedFamily();
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await screen.findByText("No Passwords Saved");
    await add(user, "one.example");
    await add(user, "two.example");
    await user.click(screen.getByText("two.example"));
    await add(user, "three.example");
    const card = screen.getByText("Last Updated").closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText("two.example")).toBeInTheDocument();
  });
});

describe("layout", () => {
  // With a "Passwords" label next to it, "Document Vault" on your own card
  // wrapped onto two lines. The password link is just the key now.
  it("your own card: the password link is the key icon only, and Document Vault stays on one line", async () => {
    seedFamily();
    renderApp("/");
    const vault = await screen.findByRole("link", { name: "Password Vault" });
    expect(vault).toHaveTextContent(/^$/);
    expect(vault.querySelector(".lucide-key-round")).not.toBeNull();
    const card = vault.closest("article")!;
    expect(within(card).getByRole("link", { name: /document vault/i })).toHaveClass("whitespace-nowrap");
  });

  // The category page's header glow extends 10rem past each side. Unclipped,
  // it widened the page on phones (546px on a 402px screen) and the whole page
  // slid sideways. jsdom has no layout, so this checks the clip is there; the
  // overflow itself was measured in a real browser.
  it("the signed-in shell clips horizontal overflow, without breaking the sticky header", async () => {
    seedFamily();
    renderApp("/categories/alice/personal");
    const header = await screen.findByRole("banner");
    const shell = header.parentElement!;
    expect(shell).toHaveClass("overflow-x-clip");
    // overflow hidden would make the shell a scroll container and unstick the header.
    expect(shell).not.toHaveClass("overflow-hidden");
  });
});
