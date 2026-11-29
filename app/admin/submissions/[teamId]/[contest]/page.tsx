import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { SubmissionDetail } from "@/components/admin/submission-detail";
import { PageHeader } from "@/components/shell/page-header";
import { fetchSubmissionsPage } from "@/lib/admin/data";
import { createClient } from "@/lib/supabase/server";
import { CONTESTS, isContestKey } from "@/lib/submit/view";

export const metadata: Metadata = { title: "Detail kiriman" };

const UUID = /^[0-9a-f-]{36}$/i;

/** Detail kiriman satu tim di satu lomba: `/admin/submissions/<id tim>/website` atau `/scratch`. */
export default function Page({ params }: { params: Promise<{ teamId: string; contest: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton title="Detail kiriman" />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ teamId: string; contest: string }> }) {
  await connection();
  const { teamId, contest } = await params;
  const valid = UUID.test(teamId) && isContestKey(contest);
  const supabase = await createClient();
  const page = valid ? await fetchSubmissionsPage(supabase) : null;
  const team = page?.teams.find((t) => t.teamId === teamId);
  return (
    <>
      <PageHeader
        eyebrow={isContestKey(contest) ? `Kiriman ${CONTESTS[contest].label}` : "Kiriman lomba"}
        title={team?.teamName ?? "Detail kiriman"}
        subtitle="Kiriman terbaru tim ini di lomba tersebut: judul, deskripsi, dan link."
      />
      {page && isContestKey(contest) ? (
        <SubmissionDetail teamId={teamId} contest={contest} initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data kiriman belum bisa dimuat atau alamat tidak valid. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
