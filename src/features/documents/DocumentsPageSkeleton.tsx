import { Skeleton } from "@/components/ui/skeleton";

const DocumentsPageSkeleton = () => (
  <div className="flex w-full flex-col gap-6" aria-busy="true" aria-label="Loading documents">
    <Skeleton className="h-9 w-32 rounded-full" />
    <Skeleton className="h-10 w-64" />
    <div className="flex gap-2">
      <Skeleton className="h-11 flex-1 rounded-full" />
      <Skeleton className="h-11 w-32 rounded-full" />
    </div>
    <div className="flex flex-col gap-2">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-16 rounded-3xl" />
      ))}
    </div>
  </div>
);

export default DocumentsPageSkeleton;
