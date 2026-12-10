import { connection } from "next/server";
import { Suspense } from "react";
import { SubmitBoard } from "@/components/submit/submit-board";
import { SubmitGate } from "@/components/submit/submit-gate";
import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonRows } from "@/components/states";
import { fetchSubmitPage } from "@/lib/submit/data";
import { CONTESTS, type ContestKey } from "@/lib/submit/view";

/**
 * Isi halaman `/submit/<lomba>`: pemindai QR sampai tim terkonfirmasi (SubmitGate), lalu data awal dari server dan SubmitBoard
 * yang memperbaruinya di browser.
 */
export function SubmitPage({ contest }: { contest: ContestKey }) {
  // Membaca sesi dan cookie → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<SubmitSkeleton />}>
      <SubmitContent contest={contest} />
    </Suspense>
  );
}

async function SubmitContent({ contest }: { contest: ContestKey }) {
  await connection(); // klien Supabase memakai waktu (JWT): render saat permintaan
  const info = CONTESTS[contest];
  return (
    <SubmitGate
      contest={contest}
      render={async (supabase, teamId) => {
        const initial = await fetchSubmitPage(supabase, teamId, contest);
        return (
          <>
            <PageHeader
              eyebrow="Lomba hari pertama"
              title={info.title}
              subtitle={info.subtitle}
              compact
              className="mb-[22px]"
            />
            {initial ? (
              <SubmitBoard teamId={teamId} contest={contest} initial={initial} />
            ) : (
              <p role="alert" className="text-bad-text text-lg font-medium">
                Halaman submit belum bisa dimuat. Muat ulang halaman ini.
              </p>
            )}
          </>
        );
      }}
    />
  );
}

function SubmitSkeleton() {
  return (
    <div
      role="status"
      aria-label="Memuat halaman submit"
      className="bg-page min-h-dvh px-[18px] py-8 lg:px-8"
    >
      <div className="mx-auto w-full max-w-[1200px]">
        <div className="mb-6 flex flex-col gap-2">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-10 w-80" />
          <Skeleton className="h-5 w-96 max-w-full" />
        </div>
        <Card>
          <SkeletonRows rows={3} />
        </Card>
      </div>
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
