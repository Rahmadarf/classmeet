import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { JudiBoardView } from "@/components/guard/judi-board";
import { Skeleton } from "@/components/states";
import { fetchJudiBoard } from "@/lib/judi/data";
import { fetchGame } from "@/lib/market/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Taruhan" };

export default function JudiPage() {
  return (
    <Suspense fallback={<JudiSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const [board, game] = await Promise.all([fetchJudiBoard(supabase), fetchGame(supabase)]);

  if (!board || !game) {
    return (
      <>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Taruhan</h1>
        <p role="alert" className="text-bad-text mt-4 text-lg font-medium">
          Pos taruhan belum bisa dimuat. Pastikan akunmu memegang pos berjenis judi, lalu muat ulang halaman ini. Bila
          masih gagal, hubungi panitia.
        </p>
      </>
    );
  }
  return <JudiBoardView initial={board} initialState={game.state} />;
}

function JudiSkeleton() {
  return (
    <div role="status" aria-label="Memuat">
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-3.5 w-16" />
        <Skeleton className="h-9 w-40" />
      </div>
      <Skeleton className="mb-5 h-20 w-full" />
      <Skeleton className="mb-3 h-24 w-full" />
      <Skeleton className="h-24 w-full" />
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
