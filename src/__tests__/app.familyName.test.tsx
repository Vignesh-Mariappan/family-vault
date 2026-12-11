import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/renderApp";
import { BOB, FAMILY_ID, seedFamily } from "@/test/fixtures";
import { authControl, db } from "@/test/fakeFirebase";
import { defaultFamilyName } from "@/hooks/useFamily";
import { UserRole, type UserProfile } from "@/types";

const familyHeading = () => screen.findByRole("heading", { level: 2, name: /family/i });

const profile = (uid: string, role: UserRole, displayName: string, nickName = ""): UserProfile => ({
  uid,
  role,
  displayName,
  nickName,
  email: `${uid}@example.com`,
});

describe("defaultFamilyName", () => {
  it("is the founding Admin's nickname, else their Google name", () => {
    expect(defaultFamilyName("a", [profile("a", UserRole.Admin, "Vignesh Mv", "Vicky")])).toBe("Vicky's Family");
    expect(defaultFamilyName("a", [profile("a", UserRole.Admin, "Vignesh Mv")])).toBe("Vignesh Mv's Family");
  });

  it("uses another Admin when the founder is gone or no longer an Admin, never a Member", () => {
    const members = [profile("m", UserRole.Member, "Mo"), profile("b", UserRole.Admin, "Bea")];
    expect(defaultFamilyName("a", members)).toBe("Bea's Family");
    expect(defaultFamilyName("m", members)).toBe("Bea's Family");
    expect(defaultFamilyName("a", [profile("m", UserRole.Member, "Mo")])).toBe("Your family");
    expect(defaultFamilyName(null, [])).toBe("Your family");
  });
});

describe("Family name", () => {
  it("Home is titled after the Admin's nickname by default, and follows it", async () => {
    seedFamily();
    renderApp("/");
    expect(await familyHeading()).toHaveTextContent("Ally's Family");
    db.update("users/alice", { nickName: "" });
    await waitFor(async () => expect(await familyHeading()).toHaveTextContent("Alice Admin's Family"));
  });

  it("an Admin renames it on Profile; everyone sees the new name", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    expect(await screen.findByText("Ally's Family")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit family name" }));
    const input = screen.getByLabelText("Family name");
    expect(input).toHaveAttribute("placeholder", "Ally's Family");
    await user.clear(input);
    await user.type(input, "  The   Mariappans {Enter}");
    expect(await screen.findByText("Your family is now “The Mariappans”")).toBeInTheDocument();
    expect(db.get(`families/${FAMILY_ID}`)!.name).toBe("The Mariappans");
    expect(screen.getByText("The Mariappans")).toBeInTheDocument();
  });

  it("saving it empty goes back to the default", async () => {
    seedFamily();
    db.update(`families/${FAMILY_ID}`, { name: "The Mariappans" });
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Edit family name" }));
    await user.clear(screen.getByLabelText("Family name"));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Back to “Ally's Family”")).toBeInTheDocument();
    expect(db.get(`families/${FAMILY_ID}`)).not.toHaveProperty("name");
  });

  it("Esc cancels without saving", async () => {
    seedFamily();
    const user = userEvent.setup();
    renderApp("/profile");
    await user.click(await screen.findByRole("button", { name: "Edit family name" }));
    await user.type(screen.getByLabelText("Family name"), "Nope{Escape}");
    expect(screen.queryByLabelText("Family name")).not.toBeInTheDocument();
    expect(db.get(`families/${FAMILY_ID}`)).not.toHaveProperty("name");
  });

  it("a Member sees the name but can't edit it", async () => {
    seedFamily({ signIn: false });
    db.update(`families/${FAMILY_ID}`, { name: "The Mariappans" });
    authControl.setUser(BOB);
    renderApp("/profile");
    expect(await screen.findByText("The Mariappans")).toBeInTheDocument();
    expect(screen.getByText("Admins choose the family's name.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit family name" })).not.toBeInTheDocument();
  });
});
