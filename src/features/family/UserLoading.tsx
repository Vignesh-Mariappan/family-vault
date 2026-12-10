import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function UserLoading() {
  return (
    <div className="flex flex-col gap-4 items-center justify-center">
      <div className="flex flex-row gap-4 justify-center flex-wrap">
        {Array.from({ length: 3 }, (_, idx) => (
          <Card key={idx} className="w-full max-w-84 bg-white/10 backdrop-blur-lg rounded-xl border border-white/20 shadow-lg">
            <CardContent className="flex flex-col items-center p-2">
              <Skeleton className="rounded-full w-20 h-20 mb-2" />
              <Skeleton className="h-6 w-32 mb-2" />
              <Skeleton className="h-10 w-32" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
