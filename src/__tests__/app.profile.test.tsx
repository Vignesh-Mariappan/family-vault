import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, FAMILY_ID, seedFamily, seedHousehold } from "@/test/fixtures";
import { authControl, authState, db, fakeUrl, runFakeTransaction, storageControl } from "@/test/fakeFirebase";
import { inviteEmailApi } from "@/test/setup";
import { membershipApi } from "@/test/fakeMembershipApi";
import { planRemoval } from "../../api/membership";

describe("Profile", () => {
  it("shows the signed-in member, their nickname and the copyright footer", async () => {
    seedFamily();
    renderApp("/profile");
    expect(await screen.findByRole("heading", { name: "Alice Admin" })).toBeInTheDocument();
    expect(screen.getByText("Nickname", { selector: "div" }).nextElementSibling).toHaveTextContent("Ally");
    expect(screen.getByRole("contentinfo")).toHaveTextContent(`© ${new Date().getFullYear()} FamilyVault`);
  });

  it("lists the family members and pending invites", async () => {
    seedFamily();
    renderApp("/profile");
    await screen.findByText("Vault Members");
    for (const email of ["alice@example.com", "bob@example.com", "carol@example.com"])
      expect(await screen.findByText(email)).toBeInTheDocument();
    expect(screen.getByText("dave@example.com")).toBeInTheDocument();
  });

  it("a Member sees pending invites but can't invite, resend or delete (Admin only)", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    renderApp("/profile");
    expect(await screen.findByText("dave@example.com")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/add family member/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resend Invite" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Invite" })).not.toBeInTheDocument();
  });

  it("removes an invite after confirmation", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    const row = (await screen.findByText("dave@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Delete Invite" }));
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByText(/invite removed successfully/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("dave@example.com")).not.toBeInTheDocument());
    expect(db.get("families/fam1")!.invites).toEqual([]);
  });

  it("validates the invite email and stores it lower-cased", async () => {
    seedFamily({ invites: [] });
    const user = userEvent.setup();
    renderApp("/profile");
    const input = await screen.findByPlaceholderText(/add family member/i);
    const send = screen.getByRole("button", { name: "Send Invitation" });
    expect(send).toBeDisabled();
    await user.type(input, "not-an-email");
    expect(await screen.findByText("Please enter a valid email address.")).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.clear(input);
    await user.type(input, "Eve@Example.com");
    await waitFor(() => expect(send).toBeEnabled());
    expect(screen.queryByText("Please enter a valid email address.")).not.toBeInTheDocument();
    await user.click(send);
    expect(await screen.findByText("Invitation sent to eve@example.com 🎉")).toBeInTheDocument();
    expect(db.get("families/fam1")!.invites).toEqual(["eve@example.com"]);
    expect(inviteEmailApi.requests).toEqual([{ email: "eve@example.com", authorization: "Bearer fake-id-token:alice" }]);
    await waitFor(() => expect(input).toHaveValue(""));
  });

  it("keeps the invite and says so when the invitation email can't be sent", async () => {
    seedFamily({ invites: [] });
    inviteEmailApi.status = 502;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.type(await screen.findByPlaceholderText(/add family member/i), "eve@example.com");
    await user.click(screen.getByRole("button", { name: "Send Invitation" }));
    expect(await screen.findByText(/invited, but the email couldn't be sent/i)).toBeInTheDocument();
    expect(db.get("families/fam1")!.invites).toEqual(["eve@example.com"]);
    expect(await screen.findByText("eve@example.com")).toBeInTheDocument();
  });

  it("resends the invitation email for a pending invite", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    const row = (await screen.findByText("dave@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Resend Invite" }));
    expect(await screen.findByText("Invitation sent again to dave@example.com")).toBeInTheDocument();
    expect(inviteEmailApi.requests.map((r) => r.email)).toEqual(["dave@example.com"]);
    expect(db.get("families/fam1")!.invites).toEqual(["dave@example.com"]);
  });

  it("reports a failed resend", async () => {
    seedFamily();
    inviteEmailApi.status = 500;
    const user = userEvent.setup();
    renderApp("/profile");
    const row = (await screen.findByText("dave@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Resend Invite" }));
    expect(await screen.findByText(/couldn't send the invitation email/i)).toBeInTheDocument();
  });

  it("edits the nickname", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await screen.findByText("Vault Members");
    await user.click(screen.getByText("Nickname", { selector: "div" }).nextElementSibling!.querySelector("button")!);
    const input = screen.getByLabelText("Nickname");
    await user.clear(input);
    await user.type(input, "Al{Enter}");
    expect(await screen.findByText(/nickname updated successfully/i)).toBeInTheDocument();
    expect(db.get("users/alice")!.nickName).toBe("Al");
  });

  it("refuses an empty nickname", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await screen.findByText("Vault Members");
    await user.click(screen.getByText("Nickname", { selector: "div" }).nextElementSibling!.querySelector("button")!);
    await user.clear(screen.getByLabelText("Nickname"));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Nickname cannot be empty")).toBeInTheDocument();
    expect(db.get("users/alice")!.nickName).toBe("Ally");
  });

  it("logs out", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: /logout/i }));
    expect(await screen.findByRole("button", { name: /unlock your vault/i })).toBeInTheDocument();
    expect(authState.currentUser).toBeNull();
  });
});

describe("Removing a member", () => {
  it("the Admin removes a Member: they move to their own vault and keep their documents", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove Bob Member" });
    expect(dialog).toHaveTextContent("Remove Bob Member from the family?");
    expect(dialog).toHaveTextContent("Their 1 document will go with them.");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Bob Member was removed from the family. We've emailed them.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("bob@example.com")).not.toBeInTheDocument());
    expect(membershipApi.requests).toEqual([{ action: "remove", uid: "bob", caller: "alice" }]);
    expect(db.get("families/fam1")!.members).toEqual(["alice", "carol"]);
    const { familyId, role } = db.get("users/bob")!;
    expect(role).toBe("Admin");
    expect(db.get(`families/${familyId}`)).toEqual({ createdBy: "bob", members: ["bob"], invites: [] });
    expect(db.get("users/bob")!.documents.HEALTH).toHaveLength(1);
  });

  it("says when a member has stored nothing", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Carol Member" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("They haven't stored anything yet.");
  });

  it("cancel keeps them", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(membershipApi.requests).toEqual([]);
    expect(screen.getByText("bob@example.com")).toBeInTheDocument();
  });

  it("the Admin can't remove themselves; Members see no Remove at all", async () => {
    seedFamily();
    renderApp("/profile");
    await screen.findByRole("button", { name: "Remove Bob Member" });
    expect(screen.queryByRole("button", { name: /remove alice/i })).not.toBeInTheDocument();
  });

  it("a Member sees no Remove buttons", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    renderApp("/profile");
    await screen.findByText("carol@example.com");
    expect(screen.queryByRole("button", { name: /^remove /i })).not.toBeInTheDocument();
  });

  it("warns the Admin when old file links couldn't all be switched off", async () => {
    seedFamily();
    membershipApi.linksRevoked = false;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText(/some old file links couldn't be switched off/i)).toBeInTheDocument();
  });

  it("a link made before the removal stops working, for the removed member's files and the family's", async () => {
    seedFamily();
    // Links Bob could have made while in the family (or an old record saved), and one to Bob's file.
    const links = ["documents/alice/PERSONAL/d1/d1.pdf", "documents/bob/HEALTH/b1/b1.pdf"].map((path) => {
      storageControl.objects.get(path)!.token = "seen-by-bob";
      return fakeUrl(path, "seen-by-bob");
    });
    for (const link of links) expect((await fetch(link)).status).toBe(200);
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(db.get("users/bob")?.familyId).not.toBe(FAMILY_ID));
    for (const link of links) expect((await fetch(link)).status).toBe(403);
    expect(screen.queryByText(/some old file links couldn't be switched off/i)).not.toBeInTheDocument();
  });

  it("an Admin finishes switching off old links that a removal left unfinished; the notice goes away", async () => {
    seedFamily();
    const path = "documents/bob/HEALTH/b1/b1.pdf";
    storageControl.objects.get(path)!.token = "seen";
    db.update(`families/${FAMILY_ID}`, { linkRevocation: { id: "rev-earlier", folders: ["documents/bob/"] } });
    const user = userEvent.setup();
    renderApp("/profile");
    expect(await screen.findByRole("heading", { name: "Old file links are still on" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Finish switching off" }));
    expect(await screen.findByText("Old file links are switched off.")).toBeInTheDocument();
    expect((await fetch(fakeUrl(path, "seen"))).status).toBe(403);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Old file links are still on" })).not.toBeInTheDocument());
    expect(membershipApi.requests.at(-1)).toMatchObject({ action: "revoke-links", caller: "alice" });
  });

  it("only Admins see the unfinished-links notice", async () => {
    seedFamily({ signIn: false });
    db.update(`families/${FAMILY_ID}`, { linkRevocation: { id: "rev-earlier", folders: ["documents/bob/"] } });
    authControl.setUser(BOB);
    renderApp("/profile");
    expect(await screen.findByRole("heading", { name: "Bob Member" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Old file links are still on" })).not.toBeInTheDocument();
  });

  it("shows the server's refusal and keeps the member", async () => {
    seedFamily();
    membershipApi.status = 500;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText(/couldn't remove the member/i)).toBeInTheDocument();
    expect(db.get("families/fam1")!.members).toContain("bob");
  });

  it("a removed member with the app open is told, and lands in their own vault", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    renderApp("/categories/alice");
    expect(await screen.findByRole("heading", { name: "Ally" })).toBeInTheDocument();

    // Alice removes Bob on her phone (the server's writes).
    await runFakeTransaction((tx) => planRemoval(tx, "alice", "bob", "fam_bob_solo", "rev1"));

    expect(await screen.findByText(/no longer part of that family/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Ally" })).not.toBeInTheDocument());
  });
});

describe("Making someone an Admin", () => {
  it("the Admin makes a Member an Admin, after confirming", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Make Bob Member an Admin" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Make Bob Member an Admin" });
    expect(dialog).toHaveTextContent("Admins can't remove each other");
    await user.click(within(dialog).getByRole("button", { name: "Make Admin" }));

    expect(await screen.findByText("Bob Member is now an Admin.")).toBeInTheDocument();
    expect(db.get("users/bob")!.role).toBe("Admin");
    expect(membershipApi.requests).toEqual([{ action: "promote", uid: "bob", caller: "alice" }]);
    // An Admin can't be promoted again or removed.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Bob Member" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Make Bob Member an Admin" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make Carol Member an Admin" })).toBeInTheDocument();
  });

  it("a Member sees no Make Admin buttons", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    renderApp("/profile");
    await screen.findByText("carol@example.com");
    expect(screen.queryByRole("button", { name: /^make .* an admin$/i })).not.toBeInTheDocument();
  });
});

describe("Leaving the family", () => {
  it("a Member leaves for a vault of their own, keeping what they stored", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Leave family" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Leave the family" });
    expect(dialog).toHaveTextContent("keep your 1 document");
    await user.click(within(dialog).getByRole("button", { name: "Leave" }));

    expect(await screen.findByText(/you left the family/i)).toBeInTheDocument();
    expect(membershipApi.requests).toEqual([{ action: "leave", caller: "bob" }]);
    expect(db.get("families/fam1")!.members).toEqual(["alice", "carol"]);
    const { familyId, role, documents } = db.get("users/bob")!;
    expect(role).toBe("Admin");
    expect(db.get(`families/${familyId}`)).toEqual({ createdBy: "bob", members: ["bob"], invites: [] });
    expect(documents.HEALTH).toHaveLength(1);
    // Home, in their own vault; not the "you were removed" notice.
    expect(await screen.findByRole("heading", { name: "Bob Member's Family" })).toBeInTheDocument();
    expect(screen.queryByText(/no longer part of that family/i)).not.toBeInTheDocument();
  });

  it("the Household stays with the family when a member leaves", async () => {
    seedFamily({ signIn: false });
    seedHousehold();
    authControl.setUser(BOB);
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Leave family" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Leave the family" });
    expect(dialog).toHaveTextContent("the Household stays with the family");
    await user.click(within(dialog).getByRole("button", { name: "Leave" }));
    expect(await screen.findByText(/you left the family/i)).toBeInTheDocument();
    expect(db.get("households/fam1")!.documents.HOME).toHaveLength(1);
    expect(db.get(`households/${db.get("users/bob")!.familyId}`)).toBeUndefined();
  });

  it("the only Admin can't leave until someone else is an Admin", async () => {
    seedFamily();
    renderApp("/profile");
    expect(await screen.findByRole("button", { name: "Leave family" })).toBeDisabled();
    expect(screen.getByText("You're the only Admin. Make someone else an Admin first.")).toBeInTheDocument();
  });

  it("an Admin can leave once there is another Admin", async () => {
    seedFamily();
    db.update("users/bob", { role: "Admin" });
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Leave family" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    expect(await screen.findByText(/you left the family/i)).toBeInTheDocument();
    expect(db.get("families/fam1")!.members).toEqual(["bob", "carol"]);
  });

  it("shows the server's refusal and stays in the family", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB);
    membershipApi.status = 500;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Leave family" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }));
    expect(await screen.findByText("Couldn't leave the family. Please try again.")).toBeInTheDocument();
    expect(db.get("users/bob")!.familyId).toBe("fam1");
  });
});

describe("Deleting a vault", () => {
  /** Alice alone in her vault, with two documents and a pending invite. */
  const seedAlone = () => {
    seedFamily();
    db.set("families/fam1", { createdBy: "alice", members: ["alice"], invites: ["dave@example.com"] });
  };

  it("someone alone deletes everything, after typing DELETE, and is signed out", async () => {
    seedAlone();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Delete vault" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete your vault for good?" });
    expect(dialog).toHaveTextContent("Your 2 documents will be deleted");
    const confirm = within(dialog).getByRole("button", { name: "Delete forever" });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/type delete to confirm/i), "delet");
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/type delete to confirm/i), "e");
    expect(confirm).toBeDisabled(); // case matters
    await user.clear(within(dialog).getByLabelText(/type delete to confirm/i));
    await user.type(within(dialog).getByLabelText(/type delete to confirm/i), "DELETE");
    await user.click(confirm);

    expect(await screen.findByRole("button", { name: /unlock your vault/i })).toBeInTheDocument();
    expect(authState.currentUser).toBeNull();
    expect(membershipApi.requests).toEqual([{ action: "delete-vault", caller: "alice" }]);
    expect(db.get("users/alice")).toBeUndefined();
    expect(db.get("families/fam1")).toBeUndefined();
    expect([...storageControl.objects.keys()].filter((p) => p.startsWith("documents/alice/"))).toEqual([]);
    // Nobody else's files are touched.
    expect(storageControl.objects.has("documents/bob/HEALTH/b1/b1.pdf")).toBe(true);
  });

  it("takes the Household with it, and says so", async () => {
    seedAlone();
    seedHousehold();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Delete vault" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete your vault for good?" });
    await waitFor(() => expect(dialog).toHaveTextContent("Your 2 documents and the Household's 1 document will be deleted"));
    await user.type(within(dialog).getByLabelText(/type delete to confirm/i), "DELETE");
    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByRole("button", { name: /unlock your vault/i })).toBeInTheDocument();
    expect(db.get("households/fam1")).toBeUndefined();
    expect(storageControl.objects.has("household/fam1/HOME/h1/boiler.pdf")).toBe(false);
  });

  it("isn't offered while others are in the family", async () => {
    seedFamily();
    renderApp("/profile");
    await screen.findByRole("button", { name: "Leave family" });
    expect(screen.queryByRole("button", { name: "Delete vault" })).not.toBeInTheDocument();
  });

  it("shows the server's refusal and keeps everything", async () => {
    seedAlone();
    membershipApi.status = 500;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Delete vault" }));
    await user.type(await screen.findByLabelText(/type delete to confirm/i), "DELETE");
    await user.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(await screen.findByText("Couldn't delete the vault. Please try again.")).toBeInTheDocument();
    expect(authState.currentUser).not.toBeNull();
    expect(db.get("users/alice")).toBeDefined();
  });
});
