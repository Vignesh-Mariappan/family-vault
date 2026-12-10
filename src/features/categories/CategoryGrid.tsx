import { useCallback, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { m } from "framer-motion";
import { Plus } from "lucide-react";
import { SearchInput } from "@/components/SearchInput";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BUILT_IN_CATEGORIES } from "@/config/categories";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { shallowEqual } from "@/lib/structuralSharing";
import type { CustomCategory, UserDoc } from "@/types";
import { CategoryDrawer } from "./CategoryDrawer";
import CustomCategoryCard from "./CustomCategoryCard";

/** Every card uses the same entrance: fade up together, no per-card delay. */
const CARD_ENTRANCE = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.2 },
};

const CARD_CLASS =
  "flex flex-col items-center liquid-glass-ui p-4 cursor-pointer h-40 justify-center shadow-md hover:scale-105 transition";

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

/** The built-in and custom category cards of one member, with search and Add/Edit drawers. */
export default function CategoryGrid() {
  const { memberid } = useParams<{ memberid: string }>();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newCategoryTitle, setNewCategoryTitle] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<CustomCategory | null>(null);
  const [search, setSearch] = useState("");
  // Custom categories belong to this member only (users/{memberid}.customCategories)
  const { loading, customCategories, documentCounts } = useDocSelector(userPath(memberid), selectGridData, gridDataEqual);

  const query = normalize(search);
  const visibleDefaults = useMemo(
    () => (query ? BUILT_IN_CATEGORIES.filter((c) => normalize(c.label).includes(query)) : BUILT_IN_CATEGORIES),
    [query]
  );
  const visibleCustom = useMemo(
    () => (query ? customCategories.filter((c) => normalize(c.title).includes(query)) : customCategories),
    [query, customCategories]
  );
  const ready = !!memberid && !loading;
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
    <div className="m-4">
      {/* Header: search and a second Add Category button, so a long list
          doesn't hide the only way to add one at the very bottom. */}
      {memberid && (
        <m.div className="flex items-center gap-2 mb-4" {...CARD_ENTRANCE}>
          <div className="flex-1 min-w-0">
            <SearchInput value={search} onChange={setSearch} placeholder="Search categories..." debounce={150} />
          </div>
          <Button
            type="button"
            onClick={() => openAddDrawer()}
            className="shrink-0 flex items-center gap-2 rounded-lg bg-indigo-600 border border-indigo-600 px-4 text-sm font-semibold text-white cursor-pointer transition-all duration-200 hover:bg-indigo-700 hover:border-indigo-700"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Add Category</span>
            <span className="sm:hidden">Add</span>
          </Button>
        </m.div>
      )}

      <div className="flex justify-center items-center flex-wrap gap-4">
        {visibleDefaults.map(({ key, route, label, Icon }) => (
          <m.div
            key={key}
            className="flex flex-col gap-4 w-full max-w-[220px] mx-auto"
            onClick={() => navigate(`/categories/${memberid}/${route}`)}
            {...CARD_ENTRANCE}
          >
            <Card className={CARD_CLASS}>
              <CardContent className="flex flex-col items-center p-0">
                <Icon size={40} className="text-white drop-shadow" />
                <p className="mt-2 text-white">{label}</p>
              </CardContent>
            </Card>
          </m.div>
        ))}
        {ready &&
          visibleCustom.map((category) => (
            <CustomCategoryCard
              key={category.id}
              category={category}
              userId={memberid}
              documentCount={documentCounts[category.id] ?? 0}
              className={CARD_CLASS}
              onOpen={openCategory}
              onEdit={editCategory}
            />
          ))}
        {/* Bottom Add card: hidden while searching, where it would read as a result. */}
        {ready && !query && (
          <m.div className="flex flex-col gap-4 w-full max-w-[220px] mx-auto" {...CARD_ENTRANCE}>
            <button
              type="button"
              onClick={() => openAddDrawer()}
              aria-label="Add Category"
              className={`${CARD_CLASS} rounded-xl border-2 border-dashed border-white/40 bg-transparent text-white`}
            >
              <Plus size={40} className="drop-shadow" />
              <span className="mt-2">Add Category</span>
            </button>
          </m.div>
        )}
      </div>

      {noMatches && (
        <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
          <p className="text-sm text-muted-foreground">No categories match “{search.trim()}”.</p>
          <Button type="button" variant="outline" className="cursor-pointer" onClick={() => openAddDrawer(search.trim())}>
            <Plus className="h-4 w-4" />
            Create “{search.trim()}”
          </Button>
        </div>
      )}

      {memberid && (
        <CategoryDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          userId={memberid}
          existingCategories={customCategories}
          initialTitle={newCategoryTitle}
        />
      )}
      {memberid && editing && (
        // keyed by id + last edit so the form always starts from the category's current title/icon
        <CategoryDrawer
          key={`${editing.id}:${editing.updatedAt ?? editing.createdAt}`}
          open={editOpen}
          onClose={() => setEditOpen(false)}
          userId={memberid}
          existingCategories={customCategories}
          category={editing}
        />
      )}
    </div>
  );
}
