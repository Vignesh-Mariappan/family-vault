/**
 * The scanner's save path (destination, category, upload). Image processing
 * (canvas, workers, pdf-lib) is replaced: it is verified on a real phone.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ScanFooter from "@/features/scanner/ScanFooter";
import { CAROL, FAMILY_ID, seedFamily, seedHousehold } from "@/test/fixtures";
import { authControl, db, storageControl } from "@/test/fakeFirebase";
import { STORAGE_KEYS } from "@/lib/localStore";
import type { ScanPage } from "@/features/scanner/lib/scanPages";

vi.mock("@/features/scanner/lib/scanPages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scanner/lib/scanPages")>();
  let n = 0;
  return {
    ...actual,
    createScanPage: async (file: File): Promise<ScanPage> => ({
      id: `p${++n}`,
      file,
      width: 100,
      height: 140,
      preview: file,
      previewWidth: 100,
      previewHeight: 140,
      detected: null,
      manualQuad: null,
      rotation: 0,
    } as unknown as ScanPage),
    prefetchPages: () => {},
    startPageFiles: (pages: ScanPage[], { title }: { title: string }) =>
      pages.map((_page, i) => {
        const name = `${title}-${i + 1}.jpg`;
        return { name, estimatedSize: 10, file: Promise.resolve(new File(["jpg"], name, { type: "image/jpeg" })) };
      }),
    pagesToPdf: async (_files: File[], title: string) => new File(["%PDF-1.4"], `${title}.pdf`, { type: "application/pdf" }),
  };
});
vi.mock("@/features/scanner/usePageThumbnails", () => ({ usePageThumbnails: () => ({}) }));

type User = ReturnType<typeof userEvent.setup>;

const scan = async (user: User, title: string) => {
  render(
    <MemoryRouter>
      <ScanFooter />
    </MemoryRouter>
  );
  const gallery = document.querySelector<HTMLInputElement>("input[type=file][multiple]")!;
  await user.upload(gallery, new File(["photo"], "photo.jpg", { type: "image/jpeg" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Document name"), title);
  return dialog;
};

const docsOf = (path: string, category: string) =>
  ((db.get(path)?.documents as Record<string, { title: string; files: { url: string }[] }[]> | undefined)?.[category] ?? []);

describe("Scanner: where a scan is saved", () => {
  it("saves to my own vault by default", async () => {
    seedFamily();
    const user = userEvent.setup();
    const dialog = await scan(user, "Bill");
    expect(within(dialog).getByRole("radio", { name: "My vault" })).toHaveAttribute("aria-checked", "true");
    await user.selectOptions(within(dialog).getByLabelText("Category"), "INVESTMENTS");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));
    await waitFor(() => expect(docsOf("users/alice", "INVESTMENTS").map((d) => d.title)).toEqual(["Bill"]));
    expect([...storageControl.objects.keys()].some((k) => k.startsWith("documents/alice/INVESTMENTS/"))).toBe(true);
    expect(db.get(`households/${FAMILY_ID}`)).toBeUndefined();
  });

  it("saves to the Household when chosen, and remembers the choice", async () => {
    seedFamily({ signIn: false });
    authControl.setUser(CAROL); // a plain Member
    const user = userEvent.setup();
    const dialog = await scan(user, "Boiler manual");
    await user.click(await within(dialog).findByRole("radio", { name: "Household" }));
    expect(within(dialog).getByText(/everyone in the family can see, change and delete it/i)).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("Category"), "HOME");
    await user.click(within(dialog).getByRole("button", { name: /save/i }));
    await waitFor(() => expect(docsOf(`households/${FAMILY_ID}`, "HOME").map((d) => d.title)).toEqual(["Boiler manual"]));
    const stored = [...storageControl.objects.keys()];
    expect(stored.some((k) => k.startsWith(`household/${FAMILY_ID}/HOME/`))).toBe(true);
    expect(stored.some((k) => k.startsWith("documents/carol/"))).toBe(false);
    expect(docsOf("users/carol", "HOME")).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEYS.scannerDestination)).toBe("household");
  });

  it("offers the Household's own categories there, and creates new ones in the Household", async () => {
    seedFamily();
    seedHousehold();
    const hh = db.get(`households/${FAMILY_ID}`)!;
    db.set(`households/${FAMILY_ID}`, { ...hh, customCategories: [{ id: "c_tools", title: "Tools", icon: "Wrench" }] });
    db.set("users/alice", { ...db.get("users/alice")!, customCategories: [{ id: "c_mine", title: "Hobbies", icon: "Star" }] });
    localStorage.setItem(STORAGE_KEYS.scannerDestination, "household");
    const user = userEvent.setup();
    const dialog = await scan(user, "Drill receipt");
    const select = within(dialog).getByLabelText("Category");
    expect(await within(select).findByRole("option", { name: "Tools" })).toBeInTheDocument();
    expect(within(select).queryByRole("option", { name: "Hobbies" })).toBeNull();

    // A name used by my own categories is free in the Household.
    await user.selectOptions(select, "__new__");
    await user.type(within(dialog).getByLabelText(/new category name/i), "Hobbies");
    await user.click(within(within(dialog).getByRole("radiogroup", { name: "Category icon" })).getAllByRole("radio")[0]);
    await user.click(within(dialog).getByRole("button", { name: /save/i }));
    await waitFor(() => {
      const cats = (db.get(`households/${FAMILY_ID}`)!.customCategories as { id: string; title: string }[]).map((c) => c.title);
      expect(cats).toEqual(["Tools", "Hobbies"]);
    });
    expect((db.get("users/alice")!.customCategories as unknown[]).length).toBe(1);
  });
});

/** The element that holds `el` and carries one of the given classes, if any. */
const barWith = (el: HTMLElement, classes: RegExp) => {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if ([...node.classList].some((c) => classes.test(c))) return node;
  }
  return null;
};
const TOP_INSET = /^(?:safe-top|pt-safe-\d+)$/;
const BOTTOM_INSET = /^(?:safe-bottom|pb-safe-\d+)$/;

describe("Scanner: clears the notch and home indicator in the installed app", () => {
  // Regression: the corner editor's top bar had plain p-3 and no top inset, so in
  // the home-screen app (viewport-fit=cover, black-translucent status bar) the
  // Dynamic Island covered Cancel and Done, and a crop could not be applied.
  it("keeps the corner editor's Cancel and Done below the status bar", async () => {
    seedFamily();
    const user = userEvent.setup();
    const dialog = await scan(user, "Bill");
    await user.click(within(dialog).getByLabelText(/remove background/i));
    await user.click(within(dialog).getByRole("button", { name: "Crop page 1" }));
    const editor = await screen.findByRole("region", { name: "Adjust crop" });
    for (const name of [/cancel/i, /done/i]) {
      expect(barWith(within(editor).getByRole("button", { name }), TOP_INSET), String(name)).not.toBeNull();
    }
    expect(barWith(within(editor).getByRole("button", { name: /whole photo/i }), BOTTOM_INSET)).not.toBeNull();
  });

  it("keeps the scanner's Close and Save to vault clear of the status bar and home indicator", async () => {
    seedFamily();
    const user = userEvent.setup();
    const dialog = await scan(user, "Bill");
    expect(barWith(within(dialog).getByRole("button", { name: "Close scanner" }), TOP_INSET)).not.toBeNull();
    expect(barWith(within(dialog).getByRole("button", { name: /save to vault/i }), BOTTOM_INSET)).not.toBeNull();
  });
});
