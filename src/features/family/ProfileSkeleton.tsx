import { Skeleton } from "@/components/ui/skeleton";

export default function ProfileSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading profile">
      <Skeleton className="h-56 rounded-[2rem]" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-36 rounded-[2rem]" />
        <Skeleton className="h-36 rounded-[2rem]" />
      </div>
      <Skeleton className="h-40 rounded-[2rem]" />
    </div>
  );
}
