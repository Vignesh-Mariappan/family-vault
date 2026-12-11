import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { renderApp } from "@/test/renderApp";
import { seedFamily } from "@/test/fixtures";
import { readLocal, STORAGE_KEYS } from "@/lib/localStore";
import { setMobileDevice } from "@/test/setup";

describe("App shell (redesign)", () => {
  it("the dock links to family, the member's own documents and passwords, and profile", async () => {
    seedFamily();
    renderApp("/");
    const dock = await screen.findByRole("navigation", { name: "Main" });
    const hrefs = within(dock)
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/", "/categories/alice", "/password-vault/alice", "/profile"]);
  });

  it("marks the current route in the dock", async () => {
    seedFamily();
    renderApp("/profile");
    const dock = await screen.findByRole("navigation", { name: "Main" });
    expect(within(dock).getByRole("link", { name: /profile/i })).toHaveAttribute("aria-current", "page");
    expect(within(dock).getByRole("link", { name: /family/i })).not.toHaveAttribute("aria-current");
  });

  it("the header theme switch flips dark/light and remembers the choice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      document.documentElement.classList.add("dark");
      seedFamily();
      renderApp("/");
      const [toggle] = await screen.findAllByRole("switch", { name: "Dark theme" });
      expect(toggle).toHaveAttribute("aria-checked", "true");
      fireEvent.click(toggle);
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(readLocal(STORAGE_KEYS.theme)).toBe("light");
      expect(toggle).toHaveAttribute("aria-checked", "false");
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(document.documentElement.classList.contains("theme-transition")).toBe(false);
    } finally {
      vi.useRealTimers();
      document.documentElement.classList.add("dark");
    }
  });

  it("the profile page explains how to install the app", async () => {
    seedFamily();
    renderApp("/profile");
    expect(await screen.findByRole("heading", { name: "Get the app" })).toBeInTheDocument();
  });
});

describe("Toasts on phones (installed iOS app)", () => {
  it("sit below the status bar / Dynamic Island, not 16px from the top", async () => {
    // An iPhone: touch only, 390×844 screen.
    setMobileDevice(true);
    vi.spyOn(window.screen, "width", "get").mockReturnValue(390);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(844);
    window.innerWidth = 390;
    seedFamily();
    renderApp("/");
    await screen.findByText("Ally");
    act(() => void toast("Saved"));
    const toaster = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-sonner-toaster]");
      if (!el) throw new Error("no toaster yet");
      return el;
    });
    // Sonner positions phones (≤600px wide) with --mobile-offset-*, not --offset-*.
    expect(toaster.style.getPropertyValue("--mobile-offset-top")).toBe("calc(env(safe-area-inset-top) + 12px)");
    expect(toaster.style.getPropertyValue("--offset-top")).toBe("calc(env(safe-area-inset-top) + 12px)");
    expect(toaster.dataset.yPosition).toBe("top");
  });
});
