import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PicJadwalBoard } from "@/components/futsal/pic-jadwal-board";
import { Skeleton } from "@/components/states";
import { fetchFutsalBoard, fetchFutsalTeams } from "@/lib/futsal/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Jadwal Futsal" };

export default function PicJadwalPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[420px]" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const [board, teams] = await Promise.all([fetchFutsalBoard(supabase), fetchFutsalTeams(supabase)]);
  if (!board || !teams) {
    return (
      <>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Jadwal</h1>
        <p role="alert" className="text-bad-text mt-4 text-lg font-medium">
          Jadwal futsal belum bisa dimuat. Muat ulang halaman ini.
        </p>
      </>
    );
  }
  return <PicJadwalBoard initial={board} teams={teams} />;
}
