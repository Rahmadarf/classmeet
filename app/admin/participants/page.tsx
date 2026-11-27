import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { ParticipantsBoard } from "@/components/admin/participants-board";
import { PageHeader } from "@/components/shell/page-header";
import { fetchParticipantsPage } from "@/lib/admin/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Peserta" };

const SUBTITLE = "Semua peserta dari semua tim. Cari, saring menurut peran atau tim, ubah data, dan ganti peran. Hanya admin yang melihat.";

export default function ParticipantsPage() {
  return (
    <Suspense fallback={<ListSkeleton title="Peserta" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchParticipantsPage(supabase);
  return (
    <>
      <PageHeader eyebrow="Peserta" title="Peserta" subtitle={SUBTITLE} />
      {page ? (
        <ParticipantsBoard initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data peserta belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
