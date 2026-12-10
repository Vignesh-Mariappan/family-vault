import { Skeleton } from "@/components/ui/skeleton";

export default function UserLoading() {
  return (
    <div className="flex flex-col gap-10" aria-busy="true" aria-label="Loading your family">
      <Skeleton className="h-72 w-full rounded-[2rem]" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, idx) => (
          <Skeleton key={idx} className="h-40 rounded-[1.75rem]" />
        ))}
      </div>
    </div>
  );
}
