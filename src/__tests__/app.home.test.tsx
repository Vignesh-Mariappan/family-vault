import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderApp } from "@/test/renderApp";
import { seedFamily } from "@/test/fixtures";
import { db } from "@/test/fakeFirebase";

describe("Home", () => {
  it("redirects to the login page when signed out", async () => {
    seedFamily({ signIn: false });
    renderApp("/");
    expect(await screen.findByRole("button", { name: /unlock your vault/i })).toBeInTheDocument();
  });

  it("shows one card per family member, nickname first, in family order", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Ally");
    const titles = await screen.findAllByText(/^(Ally|Bob Member|Carol Member)$/);
    expect(titles.map((t) => t.textContent)).toEqual(["Ally", "Bob Member", "Carol Member"]);
  });

  it("offers the password vault only on the signed-in member's own card", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Carol Member");
    expect(screen.getAllByRole("link", { name: /document vault/i })).toHaveLength(3);
    const vaultLinks = screen.getAllByRole("link", { name: /password vault/i });
    expect(vaultLinks).toHaveLength(1);
    expect(vaultLinks[0]).toHaveAttribute("href", "/password-vault/alice");
  });

  it("links each card to that member's categories", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Bob Member");
    const hrefs = screen.getAllByRole("link", { name: /document vault/i }).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/categories/alice/", "/categories/bob/", "/categories/carol/"]);
  });

  it("updates a card live when a member changes their nickname", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Bob Member");
    db.update("users/bob", { nickName: "Bobby" });
    expect(await screen.findByText("Bobby")).toBeInTheDocument();
  });

  it("shows the header avatar link to the profile", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Ally");
    const header = screen.getByRole("banner");
    expect(within(header).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/profile"]);
  });
});
