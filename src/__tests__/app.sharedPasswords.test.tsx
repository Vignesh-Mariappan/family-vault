/**
 * The Household's shared passwords are retired: they were on the public legacy
 * key, and a shared vault has no private key. Members copy what they use into
 * their own vault; an Admin moves the rest into theirs and deletes the list.
 */
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, FAMILY_ID, seedFamily, seedHousehold } from "@/test/fixtures";
import { authControl, db } from "@/test/fakeFirebase";
import { seedVault, unlockInUi } from "@/test/vault";
import { encryptPassword } from "@/lib/legacyCrypto";
import { decryptEntry } from "@/lib/vaultCrypto";
import type { VaultDoc } from "@/types";

const shared = (id: string, website: string, plain: string) => ({
  id,
  website,
  username: `${website}-user`,
  password: encryptPassword(plain),
  notes: "",
  createdAt: new Date("2025-01-01T00:00:00Z"),
  updatedAt: new Date("2025-01-01T00:00:00Z"),
});

const seedShared = () => {
  seedHousehold();
  db.update(`households/${FAMILY_ID}`, { passwords: [shared("h1", "wifi.home", "sunflower-42"), shared("h2", "netflix.com", "popcorn")] });
};

const vaultOf = (uid: string) => db.get(`vaults/${uid}`) as VaultDoc;
const panel = () => screen.findByRole("region", { name: "Household passwords" });

describe("Retiring the Household's shared passwords", () => {
  it("Home points to them only while there's something to copy, and the Household page says where they went", async () => {
    seedFamily();
    seedShared();
    renderApp("/");
    const card = await screen.findByRole("article", { name: "Household" });
    const link = await within(card).findByRole("link", { name: "Copy shared passwords" });
    expect(link).toHaveAttribute("href", "/password-vault/alice");

    renderApp("/password-vault/household");
    expect(await screen.findByText("Moving to your own vault")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save password/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /open my vault/i })[0]).toHaveAttribute("href", "/password-vault/alice");
  });

  it("a Member copies one, then the rest, into their own encrypted vault; the Household keeps its list", async () => {
    seedFamily({ signIn: false });
    seedShared();
    const { dek } = await seedVault("bob");
    authControl.setUser(BOB);
    const user = userEvent.setup();
    renderApp("/password-vault/bob");
    await unlockInUi(user);
    const region = await panel();
    expect(within(region).getByText(/an admin will remove them/i)).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /remove from household/i })).not.toBeInTheDocument();

    await user.click(within(region).getByRole("button", { name: "Copy wifi.home to my vault" }));
    expect(await screen.findByText("Copied 1 login into your vault.")).toBeInTheDocument();
    await waitFor(() => expect(vaultOf("bob").entries.map((e) => e.id)).toEqual(["h1"]));
    expect(await decryptEntry(dek, "bob", vaultOf("bob").entries[0])).toEqual({ website: "wifi.home", username: "wifi.home-user", password: "sunflower-42", notes: "" });
    expect(JSON.stringify(vaultOf("bob"))).not.toContain("sunflower-42");
    expect(await within(region).findByText("In your vault")).toBeInTheDocument();
    // The copy came from the public key: the one-time notice says so.
    expect(screen.getByText(/change your important passwords/i)).toBeInTheDocument();

    await user.click(within(region).getByRole("button", { name: "Copy all to my vault" }));
    await waitFor(() => expect(vaultOf("bob").entries.map((e) => e.id)).toEqual(["h1", "h2"]));
    expect(within(region).queryByRole("button", { name: "Copy all to my vault" })).not.toBeInTheDocument();
    expect(db.get(`households/${FAMILY_ID}`)!.passwords).toHaveLength(2);
  });

  it("the Admin moves whatever's left into their vault and removes the list, after confirming", async () => {
    seedFamily();
    seedShared();
    const { dek } = await seedVault("alice", [{ website: "bank.example" }]);
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    const region = await panel();
    await user.click(within(region).getByRole("button", { name: "Copy netflix.com to my vault" }));
    await waitFor(() => expect(vaultOf("alice").entries).toHaveLength(2));

    await user.click(within(region).getByRole("button", { name: "Remove from Household" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove the shared passwords" });
    expect(confirm).toHaveTextContent(/all 2 logins will be in your vault/);
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Shared passwords removed from the Household. 1 login moved into your vault.")).toBeInTheDocument();

    expect(db.get(`households/${FAMILY_ID}`)!.passwords).toBeUndefined();
    expect(db.get(`households/${FAMILY_ID}`)!.documents.HOME).toHaveLength(1); // documents untouched
    const entries = vaultOf("alice").entries;
    expect(entries.map((e) => e.id)).toEqual(["e1", "h2", "h1"]); // no duplicate of the one already copied
    expect((await decryptEntry(dek, "alice", entries[2])).password).toBe("sunflower-42");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Household passwords" })).not.toBeInTheDocument());
  });

  it("an old entry that can't be decrypted stops the copy, changing nothing", async () => {
    seedFamily();
    seedShared();
    db.update(`households/${FAMILY_ID}`, { passwords: [shared("h1", "wifi.home", "x"), { ...shared("h2", "bad", "y"), password: "garbage" }] });
    await seedVault("alice");
    const user = userEvent.setup();
    renderApp("/password-vault/alice");
    await unlockInUi(user);
    await user.click(within(await panel()).getByRole("button", { name: "Copy all to my vault" }));
    expect(await screen.findByText(/couldn't be read, so nothing was moved/i)).toBeInTheDocument();
    expect(vaultOf("alice").entries).toEqual([]);
    expect(db.get(`households/${FAMILY_ID}`)!.passwords).toHaveLength(2);
  });
});
