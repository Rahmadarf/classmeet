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

/** Kerangka workspace /ctf (terminal full layar dan sidebar) saat sesi dibaca. */
export function CtfWorkspaceSkeleton() {
  return (
    <div role="status" aria-label="Memuat CTF" className="flex h-dvh flex-col lg:flex-row">
      <div className="bg-field flex-1" />
      <div className="border-line bg-sidebar hidden w-72 shrink-0 border-l p-3 lg:block">
        <Skeleton className="h-32 w-full" />
      </div>
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
