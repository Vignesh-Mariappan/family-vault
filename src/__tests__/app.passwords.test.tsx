import { describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, seedFamily } from "@/test/fixtures";
import { authControl, db, firestoreControl, metrics } from "@/test/fakeFirebase";
import { PASSPHRASE, seedVault, unlockInUi } from "@/test/vault";
import { encryptPassword } from "@/lib/legacyCrypto";
import { decryptEntry, openWithPassphrase } from "@/lib/vaultCrypto";
import { getVaultKeyState, lockVault } from "@/stores/vaultKeyStore";
import type { VaultDoc } from "@/types";

type User = ReturnType<typeof userEvent.setup>;
const vaultOf = (uid: string) => db.get(`vaults/${uid}`) as VaultDoc;

const addPassword = async (user: User, website: string, username: string, password: string) => {
  await user.click(screen.getByRole("button", { name: /save password/i }));
  await user.type(await screen.findByPlaceholderText("Enter the website address..."), website);
  await user.type(screen.getByPlaceholderText("Enter the username / email / phone number..."), username);
  await user.type(screen.getByPlaceholderText("Enter the password..."), password);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getAllByText(/password saved successfully/i).length).toBeGreaterThan(0));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
};

const detailsCard = async () => (await screen.findByText("Last Updated")).closest("[data-slot=card]") as HTMLElement;

/** Goes through setup with PASSPHRASE; returns the recovery key it showed. */
const setUpVault = async (user: User) => {
  await user.type(await screen.findByLabelText("New passphrase"), PASSPHRASE);
  await user.type(screen.getByLabelText("Repeat the passphrase"), PASSPHRASE);
  await user.click(screen.getByRole("button", { name: "Continue" }));
  const recoveryKey = (await screen.findByLabelText("Recovery key")).textContent!;
  await user.click(screen.getByRole("checkbox", { name: /i have saved this recovery key/i }));
  await user.click(screen.getByRole("button", { name: "Finish setup" }));
  await screen.findByRole("heading", { name: "Passwords" });
  return recoveryKey;
};

describe("Password vault: setup", () => {
  it("asks for a strong passphrase twice, shows the recovery key once, and saves nothing until it's confirmed", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    expect(await screen.findByRole("heading", { name: "Set up your vault" })).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Continue" });

    await user.type(screen.getByLabelText("New passphrase"), "short");
    expect(screen.getByText(/at least 12 characters/i)).toBeInTheDocument();
    expect(screen.getByText("Too weak")).toBeInTheDocument();
    expect(next).toBeDisabled();
    await user.clear(screen.getByLabelText("New passphrase"));
    await user.type(screen.getByLabelText("New passphrase"), PASSPHRASE);
    expect(screen.getByText("Strong")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Repeat the passphrase"), `${PASSPHRASE}!`);
    expect(screen.getByRole("alert")).toHaveTextContent(/don't match/);
    expect(next).toBeDisabled();
    await user.clear(screen.getByLabelText("Repeat the passphrase"));
    await user.type(screen.getByLabelText("Repeat the passphrase"), PASSPHRASE);
    await user.click(next);

    const shown = await screen.findByLabelText("Recovery key");
    expect(shown.textContent).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    expect(screen.getByText(/can't be recovered: not by your family, and not by us/)).toBeInTheDocument();
    const finish = screen.getByRole("button", { name: "Finish setup" });
    expect(finish).toBeDisabled();
    expect(db.get("vaults/alice")).toBeUndefined();

    await user.click(screen.getByRole("checkbox", { name: /i have saved this recovery key/i }));
    await user.click(finish);
    expect(await screen.findByText("No Passwords Saved")).toBeInTheDocument();
    const vault = vaultOf("alice");
    expect(vault).toMatchObject({ version: 1, entries: [], kdf: { name: "PBKDF2", hash: "SHA-256" } });
    // The key shown is the one that opens it.
    const { openWithRecoveryKey } = await import("@/lib/vaultCrypto");
    await expect(openWithRecoveryKey("alice", vault, shown.textContent!)).resolves.toBeDefined();
  });
});

describe("Password vault: unlocked", () => {
  it("encrypts everything it saves, and reveals a password on demand", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await setUpVault(user);
    await addPassword(user, "bank.example", "alice01", "s3cret!");

    const [entry] = vaultOf("alice").entries;
    expect(Object.keys(entry).sort()).toEqual(["ciphertext", "createdAt", "id", "iv", "updatedAt"]);
    expect(JSON.stringify(db.get("vaults/alice"))).not.toMatch(/bank\.example|alice01|s3cret!/);
    expect(db.get("users/alice")!.passwords).toBeUndefined();

    const card = await detailsCard();
    expect(within(card).getByText("••••••••")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Show password" }));
    expect(within(card).getByText("s3cret!")).toBeInTheDocument();
  });

  it("shows the selected entry's details, and deletes one", async () => {
    seedFamily();
    await seedVault("alice", [
      { website: "one.example", username: "first", password: "p1" },
      { website: "two.example", username: "second", password: "p2" },
    ]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await user.click(await screen.findByText("two.example"));
    const card = await detailsCard();
    expect(within(card).getByText("second")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Delete password" }));
    expect(await screen.findByText(/deleted password from the vault/i)).toBeInTheDocument();
    await waitFor(() => expect(vaultOf("alice").entries.map((e) => e.id)).toEqual(["e1"]));
    expect(screen.queryByText("two.example")).not.toBeInTheDocument();
  });

  it("an entry that fails to authenticate is shown as unreadable, not trusted", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "one.example" }, { website: "two.example" }]);
    const vault = vaultOf("alice");
    // Swap the two ciphertexts: each now fails its id check.
    db.update("vaults/alice", { entries: [{ ...vault.entries[0], iv: vault.entries[1].iv, ciphertext: vault.entries[1].ciphertext }, vault.entries[1]] });
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    expect(await screen.findByRole("heading", { name: "Unreadable entry" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /two\.example/ })).toBeInTheDocument();
    expect(screen.queryByText("one.example")).not.toBeInTheDocument();
  });
});

describe("Password vault: locking and unlocking", () => {
  it("a wrong passphrase is refused; the right one opens it", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "bank.example", username: "alice01", password: "s3cret!" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await user.type(await screen.findByLabelText("Vault passphrase"), "not my passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That passphrase doesn't unlock this vault.");
    expect(screen.queryByText("bank.example")).not.toBeInTheDocument();
    expect(getVaultKeyState().key).toBeNull();

    await user.clear(screen.getByLabelText("Vault passphrase"));
    await unlockInUi(user);
    expect(await screen.findByRole("heading", { name: "bank.example" })).toBeInTheDocument();
  });

  it("Lock now forgets the key and hides everything", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "bank.example" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await screen.findByRole("heading", { name: "bank.example" });
    await user.click(screen.getByRole("button", { name: "Lock now" }));
    expect(await screen.findByRole("heading", { name: "Vault locked" })).toBeInTheDocument();
    expect(screen.queryByText("bank.example")).not.toBeInTheDocument();
    expect(getVaultKeyState().key).toBeNull();
  });

  it("says why it locked itself", async () => {
    seedFamily();
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    act(() => lockVault("idle"));
    expect(await screen.findByText("Locked after 15 minutes without activity.")).toBeInTheDocument();
  });

  it("signing out locks it; the next sign-in starts locked", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "bank.example" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    act(() => authControl.setUser(null));
    await waitFor(() => expect(getVaultKeyState()).toMatchObject({ key: null, lockedBy: "account" }));
  });

  it("the recovery key unlocks it and sets a new passphrase", async () => {
    seedFamily();
    const { recoveryKey } = await seedVault("alice", [{ website: "bank.example", password: "s3cret!" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await user.click(await screen.findByRole("button", { name: /forgot your passphrase/i }));
    await user.type(screen.getByLabelText("Recovery key"), "AAAA-BBBB");
    await user.type(screen.getByLabelText("New passphrase"), "a brand new passphrase");
    await user.type(screen.getByLabelText("Repeat the passphrase"), "a brand new passphrase");
    await user.click(screen.getByRole("button", { name: "Unlock and set new passphrase" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/doesn't look like a recovery key/);

    await user.clear(screen.getByLabelText("Recovery key"));
    await user.type(screen.getByLabelText("Recovery key"), recoveryKey.toLowerCase());
    await user.click(screen.getByRole("button", { name: "Unlock and set new passphrase" }));
    expect(await screen.findByRole("heading", { name: "bank.example" })).toBeInTheDocument();
    await expect(openWithPassphrase("alice", vaultOf("alice"), "a brand new passphrase")).resolves.toBeDefined();

    await user.click(screen.getByRole("button", { name: "Lock now" }));
    await unlockInUi(user, "a brand new passphrase");
    expect(await screen.findByRole("heading", { name: "bank.example" })).toBeInTheDocument();
  });

  it("changing the passphrase keeps every entry readable", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "bank.example" }, { website: "mail.example" }]);
    const before = vaultOf("alice").entries;
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await user.click(screen.getByRole("button", { name: "Change passphrase" }));
    const dialog = await screen.findByRole("dialog", { name: "Change passphrase" });
    await user.type(within(dialog).getByLabelText("Current passphrase"), "wrong passphrase here");
    await user.type(within(dialog).getByLabelText("New passphrase"), "a brand new passphrase");
    await user.type(within(dialog).getByLabelText("Repeat the passphrase"), "a brand new passphrase");
    await user.click(within(dialog).getByRole("button", { name: "Change passphrase" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Your current passphrase isn't right.");

    await user.clear(within(dialog).getByLabelText("Current passphrase"));
    await user.type(within(dialog).getByLabelText("Current passphrase"), PASSPHRASE);
    await user.click(within(dialog).getByRole("button", { name: "Change passphrase" }));
    expect(await screen.findByText(/passphrase changed/i)).toBeInTheDocument();
    expect(vaultOf("alice").entries).toEqual(before);

    await user.click(screen.getByRole("button", { name: "Lock now" }));
    await unlockInUi(user, "a brand new passphrase");
    expect(await screen.findByText("mail.example")).toBeInTheDocument();
  });

  it("lost both: erasing the vault (typed confirmation) starts over", async () => {
    seedFamily();
    await seedVault("alice", [{ website: "bank.example" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await user.click(await screen.findByRole("button", { name: /forgot your passphrase/i }));
    await user.click(screen.getByRole("button", { name: "Lost both?" }));
    const erase = screen.getByRole("button", { name: "Erase vault and passwords" });
    expect(erase).toBeDisabled();
    await user.type(screen.getByLabelText(/to confirm/i), "ERASE");
    await user.click(erase);
    expect(await screen.findByRole("heading", { name: "Set up your vault" })).toBeInTheDocument();
    expect(db.get("vaults/alice")).toBeUndefined();
  });
});

describe("Password vault: moving old passwords in", () => {
  const legacy = (id: string, website: string, plain: string) => ({
    id,
    website,
    username: `${website}-user`,
    password: encryptPassword(plain),
    notes: "",
    createdAt: new Date("2025-03-01T00:00:00Z"),
    updatedAt: new Date("2025-03-01T00:00:00Z"),
  });

  it("at setup: moves them, deletes the old copies, and warns once that the old key was public", async () => {
    seedFamily();
    db.update("users/alice", { passwords: [legacy("p1", "bank.example", "s3cret!"), legacy("p2", "mail.example", "hunter2")] });
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    expect(await screen.findByText(/your 2 saved passwords will move into the vault/i)).toBeInTheDocument();
    await setUpVault(user);

    expect(await screen.findByText("Moved your 2 saved passwords into your encrypted vault.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "bank.example" })).toBeInTheDocument();
    expect(db.get("users/alice")!.passwords).toBeUndefined();
    const notice = screen.getByRole("status", { name: "" });
    expect(notice).toHaveTextContent(/change your important passwords/i);
    expect(notice).toHaveTextContent(/key that was public/);

    await user.click(within(notice).getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByText(/change your important passwords/i)).not.toBeInTheDocument());
    expect(vaultOf("alice").legacyNotice).toBeUndefined();
    // Once dismissed, it stays dismissed.
    await user.click(screen.getByRole("button", { name: "Lock now" }));
    await unlockInUi(user);
    expect(screen.queryByText(/change your important passwords/i)).not.toBeInTheDocument();
  });

  it("at unlock, if a vault exists but the move was interrupted: retried, without duplicates", async () => {
    seedFamily();
    const { dek } = await seedVault("alice");
    db.update("users/alice", { passwords: [legacy("p1", "bank.example", "s3cret!")] });
    firestoreControl.failNextCommit = true; // the first try is cut off
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    expect(await screen.findByText(/couldn't move your old passwords into the vault yet/i)).toBeInTheDocument();
    expect(db.get("users/alice")!.passwords).toHaveLength(1);
    expect(vaultOf("alice").entries).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Lock now" }));
    await unlockInUi(user);
    expect(await screen.findByRole("heading", { name: "bank.example" })).toBeInTheDocument();
    expect(db.get("users/alice")!.passwords).toBeUndefined();
    const entries = vaultOf("alice").entries;
    expect(entries).toHaveLength(1);
    expect((await decryptEntry(dek, "alice", entries[0])).password).toBe("s3cret!");
  });
});

describe("Password vault: privacy", () => {
  it("another member's vault is never requested, from their link or anywhere else", async () => {
    seedFamily();
    await seedVault("bob", [{ website: "bob-bank.example" }]);
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByText("Carol Member");
    await user.click(screen.getAllByRole("link", { name: "Password Vault" })[0]);
    await screen.findByRole("heading", { name: "Vault locked" });
    await unlockInUi(user);

    // Bob's page, by URL.
    renderApp("/password-vault/bob");
    expect(await screen.findByText("Passwords are private")).toBeInTheDocument();
    expect(screen.queryByText("bob-bank.example")).not.toBeInTheDocument();
    expect([...metrics.subscribedPaths].filter((p) => p.startsWith("vaults/"))).toEqual(["vaults/alice"]);
  });

  it("a Member sees the same: only their own vault", async () => {
    seedFamily({ signIn: false });
    await seedVault("alice", [{ website: "alice-bank.example" }]);
    authControl.setUser(BOB);
    renderApp("/password-vault/alice");
    expect(await screen.findByText("Passwords are private")).toBeInTheDocument();
    renderApp("/password-vault/bob");
    expect(await screen.findByRole("heading", { name: "Set up your vault" })).toBeInTheDocument();
    expect([...metrics.subscribedPaths].filter((p) => p.startsWith("vaults/"))).toEqual(["vaults/bob"]);
  });
});
