import { describe, expect, it } from "vitest";
import CryptoJS from "crypto-js";
import { formatBytes, formatDocumentDate } from "@/lib/format";
import { documentSize, readDocumentViewMode, saveDocumentViewMode } from "@/features/documents/documentView";
import {
  addCustomCategory,
  deleteCustomCategory,
  normalizeCategoryTitle,
  updateCustomCategory,
  validateCategoryTitle,
} from "@/services/categories.service";
import { customCategoryOptions, DEFAULT_CATEGORY_OPTIONS, findCategoryOption } from "@/config/categories";
import { CATEGORY_ICON_NAMES, CATEGORY_ICON_SEARCH_TEXT, CATEGORY_ICONS } from "@/config/categoryIcons";
import { decryptPassword, encryptPassword } from "@/lib/legacyCrypto";
import { db, storageControl } from "@/test/fakeFirebase";
import { storedDoc } from "@/test/fixtures";

describe("formatBytes", () => {
  it.each([
    [0, 0, "0 Bytes"],
    [500, 0, "500 Bytes"],
    [1536, 1, "1.5 KB"],
    [1048576, 0, "1 MB"],
    [5 * 1024 ** 3, 2, "5 GB"],
  ])("%d bytes (%d decimals) → %s", (bytes, decimals, expected) => {
    expect(formatBytes(bytes, decimals)).toBe(expected);
  });
});

describe("document view helpers", () => {
  it("defaults to table and ignores unknown saved values", () => {
    expect(readDocumentViewMode()).toBe("table");
    localStorage.setItem("documentViewMode", "carousel");
    expect(readDocumentViewMode()).toBe("table");
    saveDocumentViewMode("list");
    expect(readDocumentViewMode()).toBe("list");
  });

  it("sums file sizes and formats dates", () => {
    expect(documentSize({ id: "x", title: "t", uploadedAt: "", files: [{ name: "a", url: "", type: "", size: 10 }, { name: "b", url: "", type: "", size: 5 }] })).toBe(15);
    expect(formatDocumentDate(undefined)).toBe("");
    expect(formatDocumentDate("not a date")).toBe("");
    expect(formatDocumentDate("2026-03-04T00:00:00Z")).toMatch(/2026/);
  });
});

describe("custom category rules", () => {
  it("normalizes whitespace and validates titles", () => {
    expect(normalizeCategoryTitle("  Car   docs ")).toBe("Car docs");
    expect(validateCategoryTitle("   ")).toBe("Enter a category name.");
    expect(validateCategoryTitle("x".repeat(21))).toBe("Use at most 20 characters.");
    expect(validateCategoryTitle("PERSONAL")).toBe('A category named "PERSONAL" already exists.');
    expect(validateCategoryTitle("cars", [{ title: "Cars" }])).toBe('A category named "cars" already exists.');
    expect(validateCategoryTitle("Vehicles", [{ title: "Cars" }])).toBeNull();
  });

  it("adds, renames and deletes a category with its files", async () => {
    db.set("users/u1", { customCategories: [] });
    const created = await addCustomCategory("u1", "  Cars ", "Car");
    expect(created).toMatchObject({ title: "Cars", icon: "Car" });
    expect(created.id).toMatch(/^c_[0-9a-f]{32}$/);
    await expect(addCustomCategory("u1", "cars", "Car")).rejects.toThrow("already exists");
    await expect(addCustomCategory("u1", "Boats", "NotAnIcon")).rejects.toThrow("Choose an icon.");

    const renamed = await updateCustomCategory("u1", created.id, "Vehicles", "Truck");
    expect(renamed).toMatchObject({ id: created.id, title: "Vehicles", icon: "Truck" });
    expect(renamed.updatedAt).toBeDefined();

    db.update("users/u1", { [`documents.${created.id}`]: [storedDoc("u1", created.id, "v1", "RC")] });
    await deleteCustomCategory("u1", created.id);
    expect(db.get("users/u1")).toEqual({ customCategories: [], documents: {} });
    expect(storageControl.objects.size).toBe(0);
    await expect(deleteCustomCategory("u1", created.id)).rejects.toThrow("no longer exists");
  });

  it("keeps everything when a file can't be deleted", async () => {
    db.set("users/u1", { customCategories: [{ id: "c1", title: "Ins", icon: "Car", createdAt: "" }], documents: { c1: [storedDoc("u1", "c1", "x", "X")] } });
    storageControl.failDelete = () => true;
    await expect(deleteCustomCategory("u1", "c1")).rejects.toThrow("couldn't be deleted");
    expect(db.get("users/u1")!.customCategories).toHaveLength(1);
  });
});

describe("category options", () => {
  it("lists built-ins in page order and custom ones alphabetically", () => {
    expect(DEFAULT_CATEGORY_OPTIONS.map((o) => o.route)).toEqual(["personal", "educational", "professional", "health", "investments", "home"]);
    const custom = customCategoryOptions([
      { id: "c2", title: "Zoo", icon: "Dog", createdAt: "" },
      { id: "c1", title: "Bank", icon: "Landmark", createdAt: "" },
    ]);
    expect(custom).toEqual([
      { key: "c1", label: "Bank", route: "custom/c1" },
      { key: "c2", label: "Zoo", route: "custom/c2" },
    ]);
    expect(findCategoryOption("HEALTH", [])).toEqual({ key: "HEALTH", label: "Health", route: "health" });
    expect(findCategoryOption("nope", [])).toBeUndefined();
  });
});

describe("category icons", () => {
  it("offers 100 icons, each searchable by name and meaning", () => {
    expect(CATEGORY_ICON_NAMES).toHaveLength(100);
    expect(Object.keys(CATEGORY_ICONS)).toEqual(CATEGORY_ICON_NAMES);
    expect(CATEGORY_ICON_SEARCH_TEXT.HeartPulse).toMatch(/^heart pulse /);
    expect(CATEGORY_ICON_SEARCH_TEXT.Stethoscope).toContain("doctor");
  });
});

describe("password encryption", () => {
  it("round-trips and never stores the plain text", () => {
    const encrypted = encryptPassword("hunter2");
    expect(encrypted).not.toContain("hunter2");
    expect(decryptPassword(encrypted)).toBe("hunter2");
  });

  it("stays compatible with ciphertext produced by the full crypto-js build", () => {
    const key = import.meta.env.VITE_ENCRYPTION_KEY as string;
    const legacy = CryptoJS.AES.encrypt("légacy ✓", key).toString();
    expect(decryptPassword(legacy)).toBe("légacy ✓");
    expect(CryptoJS.AES.decrypt(encryptPassword("forward"), key).toString(CryptoJS.enc.Utf8)).toBe("forward");
  });

  // Regression: crypto-js makes up a random salt for input without the
  // "Salted__" header, and only reads (never checks) the padding's last byte,
  // so about 1 in 200 of these "decrypted" to valid UTF-8 garbage. The
  // migration then moved that garbage into the vault as the password instead
  // of stopping (and "stops, changing nothing" in vault.crypto.test.ts flaked).
  it("never returns garbage for text that isn't a crypto-js ciphertext under the legacy key", () => {
    const wrongKey = (plain: string) => CryptoJS.AES.encrypt(plain, "some-other-key").toString();
    const accepted = Array.from({ length: 2_000 }, (_, i) => [
      decryptPassword("not-crypto-js"),
      decryptPassword(wrongKey(`pw${i}`)),
      decryptPassword(encryptPassword("hunter2").slice(0, -4)), // truncated
    ]).flat().filter(Boolean);
    expect(accepted).toEqual([]);
  });
});
