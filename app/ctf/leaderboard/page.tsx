import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CtfGate } from "@/components/ctf/ctf-gate";
import { CtfLeaderboard } from "@/components/ctf/ctf-leaderboard";
import { CtfPageSkeleton } from "@/components/ctf/ctf-skeleton";
import { ErrorState } from "@/components/states";
import { fetchCtfLeaderboard } from "@/lib/ctf/data";

export const metadata: Metadata = { title: "Papan skor" };

export default function CtfLeaderboardPage() {
  return (
    <Suspense fallback={<CtfPageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  return (
    <CtfGate
      render={async (supabase) => {
        const initial = await fetchCtfLeaderboard(supabase);
        return initial ? <CtfLeaderboard initial={initial} /> : <ErrorState message="Papan skor belum bisa dimuat. Muat ulang halaman ini." />;
      }}
    />
  );
}
