import { Suspense } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TypographyH2 } from "@/components/ui/TypographyH2";
import DocumentsPageSkeleton from "@/features/documents/DocumentsPageSkeleton";
import { useMemberName } from "@/hooks/useFamily";
import CategoryGrid from "./CategoryGrid";

/** /categories/:memberid — the member's category cards, or (nested) one category's documents. */
export default function CategoriesPage() {
  const { memberid } = useParams<{ memberid: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const liveName = useMemberName(memberid);
  // Route state is lost on refresh / deep link, so fall back to the live record.
  const userDisplayName: string = (location.state as { userDisplayName?: string } | null)?.userDisplayName || liveName;

  // Accept the member root with or without a trailing slash.
  const isBaseRoute = location.pathname.replace(/\/+$/, "") === `/categories/${memberid}`;

  return (
    <section className="flex flex-col gap-4 items-center">
      {isBaseRoute ? (
        <>
          <Button variant="default" onClick={() => navigate("/")} className="mb-4 ml-8 self-start cursor-pointer">
            <ChevronLeft className="h-4 w-4" />
            Back to Home
          </Button>
          <TypographyH2 additionalClasses="text-center mx-auto w-full my-4" text={userDisplayName} />
          <CategoryGrid />
        </>
      ) : (
        <div className="w-full">
          <Suspense fallback={<DocumentsPageSkeleton />}>
            <Outlet />
          </Suspense>
        </div>
      )}
    </section>
  );
}
