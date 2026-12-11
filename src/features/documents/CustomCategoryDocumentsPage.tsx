import { useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useRouteVault } from "@/hooks/useRouteVault";
import { vaultPath } from "@/lib/vault";
import { ChevronLeft, FolderX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import type { CustomCategory, UserDoc } from "@/types";
import CategoryDocumentsPage from "./CategoryDocumentsPage";
import DocumentsPageSkeleton from "./DocumentsPageSkeleton";

type Lookup = { loading: boolean; category: CustomCategory | undefined };

/** /categories/:memberid/custom/:categoryId */
export default function CustomCategoryDocumentsPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const { routeId: memberid, owner } = useRouteVault();
  const navigate = useNavigate();
  const { loading: lookupLoading, category } = useDocSelector<UserDoc, Lookup>(
    vaultPath(owner),
    useCallback(
      (s) => ({ loading: s.status === "loading", category: s.data?.customCategories?.find((c) => c.id === categoryId) }),
      [categoryId]
    ),
    (a, b) => a.loading === b.loading && a.category === b.category
  );

  if (lookupLoading || !owner) return <DocumentsPageSkeleton />;

  if (!category) {
    return (
      <div className="px-4 flex flex-col items-center gap-4 py-8">
        <FolderX className="h-10 w-10 text-muted-foreground" />
        <p className="text-muted-foreground">This category doesn't exist.</p>
        <Button className="cursor-pointer" onClick={() => navigate(`/categories/${memberid}/`)}>
          <ChevronLeft className="h-4 w-4 mr-1" />
          Back to categories
        </Button>
      </div>
    );
  }

  return (
    <CategoryDocumentsPage
      key={category.id}
      category={category.id}
      title={`${category.title} Documents`}
      emptyStateLabel={category.title}
    />
  );
}
