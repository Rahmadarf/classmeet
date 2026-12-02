import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { JudiBoardView } from "@/components/guard/judi-board";
import { Skeleton } from "@/components/states";
import { fetchMyPost } from "@/lib/guard/data";
import { fetchJudiBoard } from "@/lib/judi/data";
import { fetchGame } from "@/lib/market/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Remember Card" };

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
  // Hanya penjaga pos yang ditunjuk admin sebagai pos Remember Card; penjaga pos lain memakai halaman penjaga biasa.
  const { data: claims } = await supabase.auth.getClaims();
  const guardId = claims?.claims.sub;
  const post = guardId ? await fetchMyPost(supabase, guardId) : null;
  if (!post?.rememberCard) redirect("/guard/scan");
  const [board, game] = await Promise.all([fetchJudiBoard(supabase), fetchGame(supabase)]);

  if (!board || !game) {
    return (
      <>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Remember Card</h1>
        <p role="alert" className="text-bad-text mt-4 text-lg font-medium">
          Pos Remember Card belum bisa dimuat. Pastikan pos kamu yang ditunjuk panitia sebagai pos Remember Card, lalu
          muat ulang halaman ini. Bila masih gagal, hubungi panitia.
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
