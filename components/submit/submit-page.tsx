import { connection } from "next/server";
import { Suspense } from "react";
import { SubmitBoard } from "@/components/submit/submit-board";
import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonRows } from "@/components/states";
import { createClient } from "@/lib/supabase/server";
import { fetchSubmitPage } from "@/lib/submit/data";
import { CONTESTS, type ContestKey } from "@/lib/submit/view";

/** Isi halaman `/team/submit/<lomba>`: data awal dari server, lalu SubmitBoard memperbaruinya di browser. */
export function SubmitPage({ contest }: { contest: ContestKey }) {
  // Membaca sesi memakai cookies() → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<SubmitSkeleton />}>
      <SubmitContent contest={contest} />
    </Suspense>
  );
}

async function SubmitContent({ contest }: { contest: ContestKey }) {
  await connection(); // klien Supabase memakai waktu (JWT): render saat permintaan
  const info = CONTESTS[contest];
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const teamId = claims?.claims.sub;
  const initial = teamId ? await fetchSubmitPage(supabase, teamId, contest) : null;

  return (
    <>
      <PageHeader eyebrow="Lomba hari pertama" title={info.title} subtitle={info.subtitle} />
      {teamId && initial ? (
        <SubmitBoard teamId={teamId} contest={contest} initial={initial} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Halaman submit belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}

function SubmitSkeleton() {
  return (
    <div role="status" aria-label="Memuat halaman submit">
      <div className="mb-6 flex flex-col gap-2">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-5 w-96 max-w-full" />
      </div>
      <Card className="max-w-3xl">
        <SkeletonRows rows={3} />
      </Card>
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
