import { Skeleton } from "@/components/ui/skeleton";

const PasswordVaultSkeleton = () => (
  <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading passwords">
    <div className="flex flex-col gap-4">
      <Skeleton className="h-9 w-28 rounded-full" />
      <Skeleton className="h-10 w-56" />
    </div>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
      <div className="flex flex-col gap-2 sm:col-span-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-3xl" />
        ))}
      </div>
      <Skeleton className="hidden h-96 rounded-[2rem] sm:col-span-3 sm:block" />
    </div>
  </div>
);

export default PasswordVaultSkeleton;
