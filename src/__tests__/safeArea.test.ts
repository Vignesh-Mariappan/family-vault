/**
 * The app draws under the iPhone status bar / Dynamic Island and the home
 * indicator (viewport-fit=cover), so edge bars pad themselves by the safe-area
 * insets. Twice that padding was silently overridden by an ordinary p-* class
 * on the same element (the viewer's Close/Download/Share ended up under the
 * Dynamic Island in the installed app). jsdom has no layout or cascade, so
 * this checks the two things that make it hold: the safe-area classes are real
 * utilities, and no element mixes them with padding that would win.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "@tailwindcss/node";

const SRC = path.resolve(__dirname, "..");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" || name === "test" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });

/** Every string literal (quotes or backticks) that mentions a safe-area class. */
const classStrings = () =>
  sourceFiles(SRC).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/"([^"\n]*)"|`([^`]*)`/g)]
      .map((m) => m[1] ?? m[2])
      .filter((s) => /(?:^|\s)(?:[\w-]+:)*(?:safe-(?:top|bottom)|p[tblr]-safe-\d)/.test(s))
      .map((classes) => ({ file: path.relative(SRC, file), classes: classes.split(/\s+/) }))
  );

const base = (cls: string) => cls.split(":").pop()!;

describe("Safe-area padding", () => {
  it("is defined as Tailwind utilities, so it isn't outranked by the utilities layer", async () => {
    const css = readFileSync(path.join(SRC, "index.css"), "utf8");
    const compiled = await compile(css, { base: SRC, onDependency: () => {} });
    const out = compiled.build(["py-2", "safe-top", "safe-bottom", "pt-safe-2", "pb-safe-3", "pl-safe-3", "pr-safe-5", "pr-safe-0"]);
    const utilities = out.slice(out.indexOf("@layer utilities"));
    const components = out.slice(out.indexOf("@layer components"), out.indexOf("@layer utilities"));
    for (const cls of ["safe-top", "safe-bottom", "pt-safe-2", "pb-safe-3", "pl-safe-3", "pr-safe-5", "pr-safe-0"]) {
      expect(utilities, cls).toContain(`.${cls} {`);
      expect(components, cls).not.toContain(`.${cls} {`);
    }
    expect(utilities).toMatch(/\.pt-safe-2 \{\s*padding-top: calc\(env\(safe-area-inset-top\) \+ calc\(var\(--spacing\) \* 2\)\)/);
    expect(utilities).toMatch(/\.safe-bottom \{\s*padding-bottom: max\(0\.75rem, env\(safe-area-inset-bottom\)\)/);
  });

  it("goes through those utilities, never an arbitrary env() padding the checks below can't see", () => {
    // pt-[max(0.5rem,env(safe-area-inset-top))] and the like escaped the
    // conflict check, and the scanner's crop editor shipped with no top inset.
    const arbitrary = sourceFiles(SRC).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/(?:^|[\s:"'`])(p[trblxy]?-\[[^\]\s]*safe-area-inset[^\]\s]*\])/g)].map(
        (m) => `${path.relative(SRC, file)}: "${m[1]}" (use safe-top/safe-bottom or p?-safe-N)`
      )
    );
    expect(arbitrary).toEqual([]);
  });

  it("caps a centred dialog to the screen between the status bar and the home indicator", () => {
    // Uncapped, a tall dialog (Change passphrase, Share, a login's details) ran
    // under the Dynamic Island in landscape or on a small phone, with no way to scroll.
    const dialog = readFileSync(path.join(SRC, "components/ui/dialog.tsx"), "utf8");
    expect(dialog).toMatch(/max-h-\[calc\(100dvh-env\(safe-area-inset-top\)-env\(safe-area-inset-bottom\)-[^\]\s]+\)\]/);
    expect(dialog).toContain("overflow-y-auto");
  });

  it("is never combined with padding on the same side, at any breakpoint", () => {
    const found = classStrings();
    // The viewer, the app header and dock, the welcome scenes: all checked.
    expect(found.length).toBeGreaterThanOrEqual(6);
    const conflicts = found.flatMap(({ file, classes }) => {
      const sides = classes.map(base);
      const top = sides.some((c) => c === "safe-top" || c.startsWith("pt-safe-"));
      const bottom = sides.some((c) => c === "safe-bottom" || c.startsWith("pb-safe-"));
      const left = sides.some((c) => c.startsWith("pl-safe-"));
      const right = sides.some((c) => c.startsWith("pr-safe-"));
      return classes
        .filter((cls) => {
          const c = base(cls);
          if (c.includes("safe")) return false;
          return (
            /^p-/.test(c) && (top || bottom || left || right) ||
            /^py-/.test(c) && (top || bottom) ||
            /^px-/.test(c) && (left || right) ||
            /^pt-/.test(c) && top ||
            /^pb-/.test(c) && bottom ||
            /^pl-/.test(c) && left ||
            /^pr-/.test(c) && right ||
            // A fixed height includes the padding: the inset would squeeze the content up under the status bar.
            /^(?:h|max-h)-/.test(c) && (top || bottom) && !c.includes("safe-area-inset")
          );
        })
        .map((cls) => `${file}: "${cls}" fights its safe-area padding`);
    });
    expect(conflicts).toEqual([]);
  });
});
