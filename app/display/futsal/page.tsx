import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { FutsalScreen } from "@/components/display/futsal-screen";
import { DisplayGate } from "@/components/display/game-gate";
import { Skeleton } from "@/components/states";
import { fetchFutsalBoard } from "@/lib/futsal/data";
import { fetchGame } from "@/lib/market/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Klasemen Futsal" };

export default function DisplayFutsalPage() {
  // Membaca sesi memakai cookies() → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<ScreenSkeleton />}>
      <FutsalContent />
    </Suspense>
  );
}

async function FutsalContent() {
  await connection(); // klien Supabase memakai waktu (JWT): render saat permintaan
  const supabase = await createClient();
  const board = await fetchFutsalBoard(supabase);
  // Futsal adalah lomba terpisah dari game trading: cover "Game belum dimulai" tidak menutupnya (`skipSetupCover`).
  return (
    <DisplayGate initialState={(await fetchGame(supabase))?.state ?? null} skipSetupCover>
      <div className="fixed inset-0">
        <FutsalScreen initial={board} />
      </div>
    </DisplayGate>
  );
}

function ScreenSkeleton() {
  return (
    <main role="status" aria-label="Memuat klasemen futsal" className="flex min-h-dvh flex-col gap-8 bg-[#0011fd] px-12 py-10">
      <Skeleton className="h-24 w-96" />
      <Skeleton className="h-[700px]" />
      <span className="sr-only">Memuat…</span>
    </main>
  );
}
