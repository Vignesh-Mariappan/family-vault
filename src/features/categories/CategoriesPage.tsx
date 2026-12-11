import { Suspense } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { PageHeader } from "@/components/layout/PageHeader";
import { useVaultStats } from "@/hooks/useVaultStats";
import { formatBytes, pluralize } from "@/lib/format";
import DocumentsPageSkeleton from "@/features/documents/DocumentsPageSkeleton";
import { useRouteVault } from "@/hooks/useRouteVault";
import CategoryGrid from "./CategoryGrid";

/** /categories/:memberid — a vault's category cards (a member's or the Household's), or (nested) one category's documents. */
export default function CategoriesPage() {
  const { routeId, owner, isHousehold, name } = useRouteVault();
  const location = useLocation();
  // Route state is lost on refresh / deep link, so fall back to the live record.
  const userDisplayName: string = (location.state as { userDisplayName?: string } | null)?.userDisplayName || name;

  // Accept the vault root with or without a trailing slash.
  const isBaseRoute = location.pathname.replace(/\/+$/, "") === `/categories/${routeId}`;

  return (
    <section className="flex flex-col gap-8">
      {isBaseRoute ? (
        <>
          <PageHeader
            back={{ to: "/", label: "Family" }}
            kicker={isHousehold ? "Shared by the family" : "Document vault"}
            title={userDisplayName}
            as="h2"
            meta={<VaultMeta owner={owner} />}
          />
          <CategoryGrid />
        </>
      ) : (
        <Suspense fallback={<DocumentsPageSkeleton />}>
          <Outlet />
        </Suspense>
      )}
    </section>
  );
}

/** "12 documents · 14.5 MB" under the vault's name. */
function VaultMeta({ owner }: { owner: string | null }) {
  const stats = useVaultStats(owner);
  if (!owner || stats.loading) return null;
  return (
    <span>
      {pluralize(stats.documents, "document")} · {pluralize(stats.files, "file")} · {formatBytes(stats.bytes, 1)}
    </span>
  );
}
