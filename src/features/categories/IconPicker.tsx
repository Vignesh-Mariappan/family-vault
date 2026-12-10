import { memo, useMemo, useState, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { CATEGORY_ICON_NAMES, CATEGORY_ICON_SEARCH_TEXT } from "@/config/categoryIcons";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { CategoryIcon } from "./CategoryIcon";

const SEARCH_DEBOUNCE_MS = 150;

/** Words per icon, split once at module load so filtering does no string work per keystroke. */
const SEARCH_WORDS: [string, string[]][] = CATEGORY_ICON_NAMES.map((name) => [
  name,
  CATEGORY_ICON_SEARCH_TEXT[name].split(/\s+/).filter(Boolean),
]);

/**
 * Icons where every query word starts some word of the icon ("med" → medical,
 * medicine). Value is the rank: 0 when a query word is a whole word of the
 * icon ("car" → Car), 1 for prefix-only matches ("car" → Card, Career).
 */
function matchIcons(query: string): Map<string, number> | null {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null; // null = show everything
  const matches = new Map<string, number>();
  for (const [name, words] of SEARCH_WORDS) {
    if (!tokens.every((t) => words.some((w) => w.startsWith(t)))) continue;
    matches.set(name, tokens.some((t) => words.includes(t)) ? 0 : 1);
  }
  return matches;
}

/**
 * Memoized so typing and selecting re-render only the tiles whose `selected`
 * or `hidden` changed. Non-matching tiles are hidden, not unmounted, so their
 * SVGs are never rebuilt while the user types.
 */
const IconTile = memo(function IconTile({
  name,
  selected,
  hidden,
  order,
  onSelect,
}: {
  name: string;
  selected: boolean;
  hidden: boolean;
  /** CSS order: puts best matches first without re-creating any tile. */
  order: number;
  onSelect: (name: string) => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={name}
      title={name}
      hidden={hidden}
      style={order ? { order } : undefined}
      onClick={() => onSelect(name)}
      className={`flex items-center justify-center h-11 w-11 rounded-2xl border cursor-pointer transition-[background-color,transform] duration-200 active:scale-90 ${
        selected ? "bg-primary border-primary text-primary-foreground scale-105" : "border-input hover:bg-accent"
      }`}
    >
      <CategoryIcon name={name} className="h-5 w-5" />
    </button>
  );
});

export function IconPicker({
  value,
  onChange,
}: {
  value: string | null;
  /** Keep this stable (e.g. a useState setter) so tiles can skip re-rendering. */
  onChange: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const matches = useMemo(() => matchIcons(debouncedQuery), [debouncedQuery]);

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter would submit the whole category form from here.
    if (e.key === "Enter") e.preventDefault();
    // Escape clears the search first instead of closing the drawer.
    if (e.key === "Escape" && query) {
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
    }
  };

  const noResults = matches !== null && matches.size === 0;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-sm">Choose an icon</p>
        {value && (
          // Stays visible when a search hides the selected tile.
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            Selected <CategoryIcon name={value} className="h-4 w-4 text-signal" />
          </span>
        )}
      </div>

      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        {/* The Input component is 16px on phones, so iOS Safari doesn't zoom in on focus. */}
        <Input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="Search icons (e.g. doctor, car, bank)"
          aria-label="Search icons"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKeyDown}
          className="h-9 pl-8 pr-8 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded cursor-pointer text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Fixed 40px tiles that wrap: the same compact look on phones and desktops. */}
      <div
        role="radiogroup"
        aria-label="Category icon"
        className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] justify-items-center gap-2 max-h-[9.5rem] overflow-y-auto p-1"
      >
        {CATEGORY_ICON_NAMES.map((name) => (
          <IconTile
            key={name}
            name={name}
            selected={value === name}
            hidden={matches !== null && !matches.has(name)}
            order={matches?.get(name) ?? 0}
            onSelect={onChange}
          />
        ))}
      </div>
      {noResults && (
        <p className="text-xs text-muted-foreground py-3 text-center" role="status">
          No icons match “{debouncedQuery.trim()}”.
        </p>
      )}
    </div>
  );
}
