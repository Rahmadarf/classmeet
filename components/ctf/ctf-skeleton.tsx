import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonRows } from "@/components/states";

export function CtfPageSkeleton() {
  return (
    <div role="status" aria-label="Memuat CTF" className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-[18px] py-8">
      <Skeleton className="h-12 w-72" />
      <Card>
        <SkeletonRows rows={4} />
      </Card>
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
