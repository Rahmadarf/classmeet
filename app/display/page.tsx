import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { DisplayGate } from "@/components/display/game-gate";
import { parseMascotParam } from "@/lib/display/mascot-poses";
import { DisplayRotator } from "@/components/display/display-rotator";
import { fetchLeaderboard, fetchMarketBoard, fetchNewsBoard } from "@/lib/display/data";
import { fetchCtfDisplay } from "@/lib/ctf/data";
import { fetchFutsalBoard } from "@/lib/futsal/data";
import { fetchGame } from "@/lib/market/data";
import { fetchPosts } from "@/lib/posts/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Layar publik" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function DisplayHome({ searchParams }: { searchParams: SearchParams }) {
  // Membaca sesi dan searchParams → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#0011fd]" />}>
      <DisplayContent searchParams={searchParams} />
    </Suspense>
  );
}

const SCREENS = ["leaderboard", "market", "news", "posts", "futsal", "ctf"] as const;

/**
 * Layar ruang publik bergilir: 5 tim teratas, Display pasar, Display berita, Daftar Pos, Klasemen Futsal, CTF. Selama game trading `setup`, layar trading diganti "Game belum di mulai" dan futsal/CTF tetap bergilir. `?screen=leaderboard|market|news|posts|futsal|ctf`
 * menahan satu layar (untuk uji dan pemasangan); `?mascot=<pose>` memaksa pose maskot. Tiap layar memuat ulang datanya sendiri di browser.
 */
async function DisplayContent({ searchParams }: { searchParams: SearchParams }) {
  await connection(); // klien Supabase memakai waktu (JWT): render saat permintaan
  const supabase = await createClient();
  const params = await searchParams;
  const raw = Array.isArray(params.screen) ? params.screen[0] : params.screen;
  const pin = SCREENS.find((s) => s === raw);
  // `?mascot=wave|present|rest|celebrate`: paksa pose maskot (dan status tampilan yang sesuai) untuk uji, tanpa mengubah database.
  const mascot = parseMascotParam(params.mascot);

  const [leaderboard, market, news, posts, futsal, ctf] = await Promise.all([
    fetchLeaderboard(supabase),
    fetchMarketBoard(supabase),
    fetchNewsBoard(supabase),
    fetchPosts(supabase),
    fetchFutsalBoard(supabase),
    fetchCtfDisplay(supabase),
  ]);
  return (
    <DisplayGate
      previewPose={mascot}
      skipSetupCover={pin === "futsal" || pin === "ctf"}
      setupInRotator={pin === undefined}
      initialState={market?.game.state ?? (await fetchGame(supabase))?.state ?? null}
    >
      <DisplayRotator
        leaderboard={leaderboard}
        market={market}
        news={news}
        posts={posts ?? []}
        futsal={futsal}
        ctf={ctf}
        gameState={market?.game.state ?? null}
        pin={pin}
      />
    </DisplayGate>
  );
}
