/**
 * Measures React commits and Firestore listener churn for common
 * interactions. Run with METRICS_OUT=<file> to save the numbers; the
 * assertions only guard against regressions of the refactor.
 */
import { afterAll, describe, expect, it } from "vitest";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { writeFileSync } from "fs";
import { commits, renderApp } from "@/test/renderApp";
import { seedFamily, storedDoc } from "@/test/fixtures";
import { db, metrics } from "@/test/fakeFirebase";

const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));
const results: Record<string, number> = {};

const measure = async (label: string, action: () => unknown | Promise<unknown>) => {
  await settle();
  const c = commits.count;
  const s = metrics.subscriptions;
  await action();
  await settle();
  results[`${label} › commits`] = commits.count - c;
  results[`${label} › new listeners`] = metrics.subscriptions - s;
};

afterAll(() => {
  if (process.env.METRICS_OUT) writeFileSync(process.env.METRICS_OUT, JSON.stringify(results, null, 2));
  console.table(results);
});

describe("render & listener metrics", () => {
  it("Home", async () => {
    seedFamily();
    renderApp("/");
    await screen.findByText("Carol Member");
    await settle();
    results["Home › commits to first stable paint"] = commits.count;
    results["Home › active Firestore listeners"] = metrics.active;
    results["Home › listener subscriptions made"] = metrics.subscriptions;
    await measure("Home: signed-in user uploads a document", () =>
      db.update("users/alice", { "documents.HOME": [storedDoc("alice", "HOME", "h1", "Rent")] })
    );
    await measure("Home: another member renames themself", () => db.update("users/bob", { nickName: "Bobby" }));
    await measure("Home: an invite is added to the family", () => db.update("families/fam1", { invites: ["x@example.com"] }));
    expect(screen.getByText("Bobby")).toBeInTheDocument();
  });

  it("Category documents page", async () => {
    seedFamily();
    renderApp("/categories/alice/personal");
    await screen.findByText("Passport");
    await settle();
    results["Documents › commits to first stable paint"] = commits.count;
    results["Documents › active Firestore listeners"] = metrics.active;
    // A saved password now goes to vaults/alice, which this page doesn't read.
    await measure("Documents: unrelated field changes (password saved)", () =>
      db.set("vaults/alice", { version: 1, entries: [{ id: "p", iv: "i", ciphertext: "c", createdAt: "", updatedAt: "" }] })
    );
    await measure("Documents: a document in another category changes", () =>
      db.update("users/alice", { "documents.HEALTH": [storedDoc("alice", "HEALTH", "x1", "X-ray")] })
    );
    await measure("Documents: a document is added here", () =>
      db.update("users/alice", { "documents.PERSONAL": [...db.get("users/alice")!.documents.PERSONAL, storedDoc("alice", "PERSONAL", "n", "New")] })
    );
    const user = userEvent.setup();
    await measure("Documents: type 8 characters in search", async () => {
      await user.type(screen.getByLabelText("Search"), "passport");
      await act(() => new Promise((r) => setTimeout(r, 400)));
    });
    expect(screen.getByText("Passport")).toBeInTheDocument();
  });

  it("Categories page", async () => {
    seedFamily();
    renderApp("/categories/alice/");
    await screen.findByText("Personal");
    await settle();
    results["Categories › active Firestore listeners"] = metrics.active;
    await measure("Categories: unrelated field changes (nickname)", () => db.update("users/alice", { nickName: "A" }));
  });

  it("Profile", async () => {
    seedFamily();
    renderApp("/profile");
    await screen.findByText("dave@example.com");
    await settle();
    results["Profile › active Firestore listeners"] = metrics.active;
    await measure("Profile: an invite is added", () => db.update("families/fam1", { invites: ["dave@example.com", "erin@example.com"] }));
    expect(await screen.findByText("erin@example.com")).toBeInTheDocument();
  });
});
