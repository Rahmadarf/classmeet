import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { FutsalAdminBoard } from "@/components/admin/futsal-board";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { fetchFutsalBoard, fetchFutsalSanctions, fetchFutsalTeams } from "@/lib/futsal/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Futsal" };

export default function FutsalPage() {
  return (
    <Suspense fallback={<ListSkeleton title="Futsal" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const [board, teams, sanctions] = await Promise.all([fetchFutsalBoard(supabase), fetchFutsalTeams(supabase), fetchFutsalSanctions(supabase)]);
  if (!board || !teams) {
    return (
      <>
        <PageHeader eyebrow="Lomba hari ke-4" title="Futsal" />
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data futsal belum bisa dimuat. Muat ulang halaman ini. Pastikan scripts/sql/futsal.sql sudah dijalankan.
        </p>
      </>
    );
  }
  return <FutsalAdminBoard initial={board} teams={teams} initialSanctions={sanctions ?? []} />;
}
