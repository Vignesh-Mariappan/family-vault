import { Suspense } from "react";
import { Outlet, useLocation, useParams } from "react-router-dom";
import { PageHeader } from "@/components/layout/PageHeader";
import { useVaultStats } from "@/hooks/useVaultStats";
import { formatBytes, pluralize } from "@/lib/format";
import DocumentsPageSkeleton from "@/features/documents/DocumentsPageSkeleton";
import { useMemberName } from "@/hooks/useFamily";
import CategoryGrid from "./CategoryGrid";

/** /categories/:memberid — the member's category cards, or (nested) one category's documents. */
export default function CategoriesPage() {
  const { memberid } = useParams<{ memberid: string }>();
  const location = useLocation();
  const liveName = useMemberName(memberid);
  // Route state is lost on refresh / deep link, so fall back to the live record.
  const userDisplayName: string = (location.state as { userDisplayName?: string } | null)?.userDisplayName || liveName;

  // Accept the member root with or without a trailing slash.
  const isBaseRoute = location.pathname.replace(/\/+$/, "") === `/categories/${memberid}`;

  return (
    <section className="flex flex-col gap-8">
      {isBaseRoute ? (
        <>
          <PageHeader
            back={{ to: "/", label: "Family" }}
            kicker="Document vault"
            title={userDisplayName}
            as="h2"
            meta={<VaultMeta uid={memberid} />}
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

/** "12 documents · 14.5 MB" under the member's name. */
function VaultMeta({ uid }: { uid: string | undefined }) {
  const stats = useVaultStats(uid);
  if (stats.loading) return null;
  return (
    <span>
      {pluralize(stats.documents, "document")} · {pluralize(stats.files, "file")} · {formatBytes(stats.bytes, 1)}
    </span>
  );
}
