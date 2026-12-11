import { useCallback, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Plus } from "lucide-react";
import { SearchInput } from "@/components/SearchInput";
import { Button } from "@/components/ui/button";
import { BUILT_IN_CATEGORIES } from "@/config/categories";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import { useRouteVault } from "@/hooks/useRouteVault";
import { useVaultStats } from "@/hooks/useVaultStats";
import { shallowEqual } from "@/lib/structuralSharing";
import { vaultPath } from "@/lib/vault";
import type { CustomCategory, UserDoc } from "@/types";
import { CategoryDrawer } from "./CategoryDrawer";
import CustomCategoryCard from "./CustomCategoryCard";

/** A category tile: hue-tinted, count top-right, name bottom-left. */
const TILE_CLASS =
  "hue-tile group relative flex min-h-36 cursor-pointer flex-col justify-between gap-6 rounded-[1.75rem] p-4 text-left animate-rise transition-transform duration-300 hover:-translate-y-1 active:scale-[0.98] outline-none focus-visible:ring-4 focus-visible:ring-signal/25";

const EMPTY_CATEGORIES: CustomCategory[] = [];

/** Case- and accent-insensitive, so "medical" finds "Médical" and "HOME" finds "Home". */
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

interface GridData {
  loading: boolean;
  customCategories: CustomCategory[];
  /** Number of documents in each custom category, by id. */
  documentCounts: Record<string, number>;
}

/** Only what the grid shows, so unrelated changes to the record don't re-render it. */
const selectGridData = (state: { status: string; data: UserDoc | null }): GridData => {
  const customCategories = state.data?.customCategories ?? EMPTY_CATEGORIES;
  const documentCounts: Record<string, number> = {};
  for (const c of customCategories) documentCounts[c.id] = state.data?.documents?.[c.id]?.length ?? 0;
  return { loading: state.status === "loading", customCategories, documentCounts };
};

const gridDataEqual = (a: GridData, b: GridData) =>
  a.loading === b.loading && a.customCategories === b.customCategories && shallowEqual(a.documentCounts, b.documentCounts);

/** The built-in and custom category cards of one vault, with search and Add/Edit drawers. */
export default function CategoryGrid() {
  // memberid: the URL part, for links. owner: whose record to read and write.
  const { routeId: memberid, owner, canModify: mayModify } = useRouteVault();
  const navigate = useNavigate();
  // Only the owner changes their categories; anyone in the family changes the Household's (rules enforce it too).
  const canModify = mayModify && !!owner;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newCategoryTitle, setNewCategoryTitle] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<CustomCategory | null>(null);
  const [search, setSearch] = useState("");
  // Custom categories belong to this vault only (its customCategories)
  const { loading, customCategories, documentCounts } = useDocSelector(vaultPath(owner), selectGridData, gridDataEqual);
  const counts = useVaultStats(owner).byCategory;

  const query = normalize(search);
  const visibleDefaults = useMemo(
    () => (query ? BUILT_IN_CATEGORIES.filter((c) => normalize(c.label).includes(query)) : BUILT_IN_CATEGORIES),
    [query]
  );
  const visibleCustom = useMemo(
    () => (query ? customCategories.filter((c) => normalize(c.title).includes(query)) : customCategories),
    [query, customCategories]
  );
  const ready = !!owner && !loading;
  const noMatches = ready && !!query && visibleDefaults.length === 0 && visibleCustom.length === 0;

  const openAddDrawer = (title = "") => {
    setNewCategoryTitle(title);
    setDrawerOpen(true);
  };
  const openCategory = useCallback(
    (category: CustomCategory) => navigate(`/categories/${memberid}/custom/${category.id}`),
    [navigate, memberid]
  );
  const editCategory = useCallback((category: CustomCategory) => {
    setEditing(category);
    setEditOpen(true);
  }, []);

  return (
    <div className="flex flex-col gap-5">
      {/* Search plus an add button up top, so a long list doesn't hide the only way to add one. */}
      {memberid && (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchInput value={search} onChange={setSearch} placeholder="Search categories" debounce={150} />
          </div>
          {canModify && (
            <Button type="button" onClick={() => openAddDrawer()} aria-label="New category" className="h-11 shrink-0 cursor-pointer">
              <Plus className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">New</span>
            </Button>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {visibleDefaults.map(({ key, route, label, Icon, hue }, index) => (
          <Link
            key={key}
            to={`/categories/${memberid}/${route}`}
            style={{ "--hue": hue, animationDelay: `${index * 40}ms` } as React.CSSProperties}
            className={TILE_CLASS}
          >
            <span className="flex items-start justify-between">
              <span className="hue-chip grid h-11 w-11 place-items-center rounded-2xl transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-110">
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="figure text-3xl font-semibold leading-none">{counts[key] ?? 0}</span>
            </span>
            <span className="flex items-end justify-between gap-2">
              <span className="font-display text-base font-semibold tracking-tight sm:text-lg">{label}</span>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        ))}
        {ready &&
          visibleCustom.map((category) => (
            <CustomCategoryCard
              key={category.id}
              category={category}
              userId={owner!}
              documentCount={documentCounts[category.id] ?? 0}
              className={TILE_CLASS}
              onOpen={openCategory}
              onEdit={canModify ? editCategory : undefined}
            />
          ))}
        {/* Add tile: hidden while searching, where it would read as a result. */}
        {ready && canModify && !query && (
          <button
            type="button"
            onClick={() => openAddDrawer()}
            aria-label="Add Category"
            className="group flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-[1.75rem] border-2 border-dashed border-foreground/15 text-muted-foreground transition-colors hover:border-signal/60 hover:text-foreground outline-none focus-visible:ring-4 focus-visible:ring-signal/20"
          >
            <span className="grid h-11 w-11 place-items-center rounded-full bg-secondary transition-transform group-hover:rotate-90">
              <Plus className="h-5 w-5" aria-hidden />
            </span>
            <span className="text-sm font-semibold">Add Category</span>
          </button>
        )}
      </div>

      {noMatches && (
        <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
          <p className="text-sm text-muted-foreground">No categories match “{search.trim()}”.</p>
          {canModify && (
            <Button type="button" variant="outline" className="cursor-pointer" onClick={() => openAddDrawer(search.trim())}>
              <Plus className="h-4 w-4" />
              Create “{search.trim()}”
            </Button>
          )}
        </div>
      )}

      {canModify && (
        <CategoryDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          userId={owner!}
          existingCategories={customCategories}
          initialTitle={newCategoryTitle}
        />
      )}
      {canModify && editing && (
        // keyed by id + last edit so the form always starts from the category's current title/icon
        <CategoryDrawer
          key={`${editing.id}:${editing.updatedAt ?? editing.createdAt}`}
          open={editOpen}
          onClose={() => setEditOpen(false)}
          userId={owner!}
          existingCategories={customCategories}
          category={editing}
        />
      )}
    </div>
  );
}
