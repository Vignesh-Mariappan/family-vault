import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, seedFamily } from "@/test/fixtures";
import { authControl, authState, db, runFakeTransaction } from "@/test/fakeFirebase";
import { inviteEmailApi, removeMemberApi } from "@/test/setup";
import { planRemoval } from "../../api/remove-member";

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
    expect(removeMemberApi.requests).toEqual([{ uid: "bob", caller: "alice" }]);
    expect(db.get("families/fam1")!.members).toEqual(["alice", "carol"]);
    expect(db.get("families/fam_bob_solo")).toEqual({ createdBy: "bob", members: ["bob"], invites: [] });
    expect(db.get("users/bob")).toMatchObject({ role: "Admin", familyId: "fam_bob_solo" });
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
    expect(removeMemberApi.requests).toEqual([]);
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
    removeMemberApi.linksRevoked = false;
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Remove Bob Member" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText(/some old file links couldn't be switched off/i)).toBeInTheDocument();
  });

  it("shows the server's refusal and keeps the member", async () => {
    seedFamily();
    removeMemberApi.status = 500;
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
    await runFakeTransaction((tx) => planRemoval(tx, "alice", "bob", "fam_bob_solo"));

    expect(await screen.findByText(/no longer part of that family/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Ally" })).not.toBeInTheDocument());
  });
});
