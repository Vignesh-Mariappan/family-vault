import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "@/test/renderApp";
import { BOB, FAMILY_ID, seedFamily, seedHousehold, storedDoc } from "@/test/fixtures";
import { authControl, db } from "@/test/fakeFirebase";

const panel = async () => (await screen.findByRole("heading", { name: "Family storage" })).closest("section")!;
const row = (list: HTMLElement, name: string) => within(list).getByText(name).closest("li")!;

describe("Family storage on Profile", () => {
  it("sums every member's vault and the Household, with each one's share", async () => {
    seedFamily(); // Ally 2 files, Bob 1, Carol none (1000 B each)
    seedHousehold(); // 1 file, 2000 B
    renderApp("/profile");
    const section = await panel();
    const list = await within(section).findByRole("list", { name: "Storage by vault" });
    await waitFor(() => expect(row(list, "Household")).toHaveTextContent("1 document"));

    expect(within(section).getByText("5 KB", { selector: ".sr-only" })).toBeInTheDocument(); // 5000 B
    expect(within(section).getByText("Documents").closest("div")).toHaveTextContent("4");
    expect(within(section).getByText("Files").closest("div")).toHaveTextContent("4");
    expect(row(list, "Ally")).toHaveTextContent(/2 documents.*2 KB.*40%/);
    expect(row(list, "Bob Member")).toHaveTextContent(/1 document.*1000 B.*20%/);
    expect(row(list, "Carol Member")).toHaveTextContent(/0 documents.*0 B.*0%/);
    expect(row(list, "Household")).toHaveTextContent(/1 document.*2 KB.*40%/);
  });

  it("updates live when anyone adds a document; members' passwords stay private", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(BOB); // a Member sees the same totals
    renderApp("/profile");
    const section = await panel();
    const list = await within(section).findByRole("list", { name: "Storage by vault" });
    await waitFor(() => expect(row(list, "Ally")).toHaveTextContent("2 documents"));
    expect(row(list, "Household")).toHaveTextContent(/0 documents.*0 B/);

    db.set(`households/${FAMILY_ID}`, {
      documents: { HOME: [storedDoc("household", "HOME", "h9", "Lease")] },
      passwords: [{ id: "p1", site: "wifi", username: "u", password: "x" }],
    });
    await waitFor(() => expect(row(list, "Household")).toHaveTextContent(/1 document.*1000 B/));
    // Passwords are in each member's own vault: the family total doesn't count them.
    expect(within(section).queryByText("Passwords")).not.toBeInTheDocument();
    expect(within(section).getByText("Members").closest("div")).toHaveTextContent("3");
    expect(within(section).getByText("4 KB", { selector: ".sr-only" })).toBeInTheDocument();
  });
});
