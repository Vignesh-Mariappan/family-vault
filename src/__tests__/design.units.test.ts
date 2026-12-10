import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scorePassword, siteHue } from "@/lib/passwordHints";
import { BUILT_IN_CATEGORIES, hueForCategory } from "@/config/categories";
import { applyStoredTheme, setTheme, THEME_COLORS } from "@/lib/theme";
import { readLocal, STORAGE_KEYS, writeLocal } from "@/lib/localStore";

describe("scorePassword", () => {
  it.each([
    ["", -1],
    ["abc", 0],
    ["aaaaaaaaaaaaaaaa", 0], // long but one character class
    ["abcdefgh1", 1],
    ["Abcdefgh1", 2],
    ["Abcdefgh1234!", 3],
  ])("%j scores %i", (pw, score) => expect(scorePassword(pw)).toBe(score));
});

describe("siteHue", () => {
  it("is stable and ignores scheme, www and case", () => {
    expect(siteHue("https://www.GitHub.com")).toBe(siteHue("github.com"));
  });
  it("spreads common sites over several hues", () => {
    const hues = new Set(["google.com", "github.com", "netflix.com", "amazon.in", "hdfcbank.com", "icloud.com"].map(siteHue));
    expect(hues.size).toBeGreaterThanOrEqual(4);
  });
});

describe("hueForCategory", () => {
  it("uses the configured hue for built-ins, all distinct", () => {
    const hues = BUILT_IN_CATEGORIES.map((c) => hueForCategory(c.key));
    expect(hues).toEqual(BUILT_IN_CATEGORIES.map((c) => c.hue));
    expect(new Set(hues).size).toBe(hues.length);
  });
  it("gives a custom id a stable number hue", () => {
    expect(hueForCategory("custom_vehicle")).toBe(hueForCategory("custom_vehicle"));
    expect(Number.isFinite(hueForCategory("custom_vehicle"))).toBe(true);
  });
});

describe("theme store", () => {
  let root: HTMLElement;
  let meta: HTMLMetaElement;
  beforeEach(() => {
    root = document.createElement("html");
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  });
  afterEach(() => meta.remove());

  it("defaults to dark when nothing is saved and the page ships dark", () => {
    root.classList.add("dark");
    applyStoredTheme(root);
    expect(root.classList.contains("dark")).toBe(true);
    expect(readLocal(STORAGE_KEYS.theme)).toBe("dark");
    expect(meta.content).toBe(THEME_COLORS.dark);
  });

  it("honours a saved light choice over the dark default", () => {
    root.classList.add("dark");
    writeLocal(STORAGE_KEYS.theme, "light");
    applyStoredTheme(root);
    expect(root.classList.contains("dark")).toBe(false);
    expect(meta.content).toBe(THEME_COLORS.light);
  });

  it("setTheme updates class, storage and browser chrome colour", () => {
    root.classList.add("dark");
    setTheme("light", root);
    expect(root.classList.contains("dark")).toBe(false);
    expect(readLocal(STORAGE_KEYS.theme)).toBe("light");
    expect(meta.content).toBe(THEME_COLORS.light);
  });
});

describe("install platform detection", () => {
  const load = async () => {
    vi.resetModules();
    return import("@/lib/installPrompt");
  };
  const setUA = (ua: string, touch = 0) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    Object.defineProperty(navigator, "maxTouchPoints", { value: touch, configurable: true });
  };
  afterEach(() => {
    vi.restoreAllMocks();
    delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
  });

  it("iPhone Safari gets Share-sheet instructions", async () => {
    setUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1");
    expect((await load()).getInstallPlatform()).toBe("ios");
  });

  it("iPad reporting itself as a Mac is still iOS", async () => {
    setUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5);
    expect((await load()).getInstallPlatform()).toBe("ios");
  });

  it("Chrome on iOS is told to open Safari", async () => {
    setUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/131.0 Mobile/15E148 Safari/604.1");
    expect((await load()).getInstallPlatform()).toBe("ios-other-browser");
  });

  it("Android Chrome offers a one-tap install once the browser allows it", async () => {
    setUA("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36");
    const m = await load();
    expect(m.getInstallPlatform()).toBe("android-manual");
    m.captureInstallPrompt();
    const listener = vi.fn();
    m.subscribeInstall(listener);
    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(listener).toHaveBeenCalled();
    expect(m.getInstallPlatform()).toBe("prompt");
    await expect(m.promptInstall()).resolves.toBe(true);
    expect(prompt).toHaveBeenCalledOnce();
    expect(m.getInstallPlatform()).toBe("installed");
  });

  it("reports installed when running standalone", async () => {
    setUA("Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile");
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("standalone") }) as MediaQueryList);
    expect((await load()).getInstallPlatform()).toBe("installed");
  });
});
