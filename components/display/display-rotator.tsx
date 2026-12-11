"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CtfScreen } from "@/components/display/ctf-screen";
import { SharedBackdrop } from "@/components/display/display-stage";
import {
  EMPTY_FUTSAL_BOARD,
  FUTSAL_SLIDE_S,
  futsalSlideCount,
  FutsalView,
} from "@/components/display/futsal-screen";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { LeaderboardScreen } from "@/components/display/leaderboard-screen";
import { MarketScreen } from "@/components/display/market-screen";
import { NewsScreen } from "@/components/display/news-screen";
import { PostsScreen } from "@/components/display/posts-screen";
import { SetupCover } from "@/components/display/setup-cover";
import { fetchCtfDisplay, type CtfDisplayData } from "@/lib/ctf/data";
import type { LeaderboardResult, MarketBoardData, NewsBoardData } from "@/lib/display/data";
import type { FutsalBoard } from "@/lib/futsal/standings";
import type { Game } from "@/lib/market/data";
import type { PostRow } from "@/lib/posts/view";
import { qk } from "@/lib/query/keys";
import { pollOptions } from "@/lib/query/options";
import { gameQuery } from "@/lib/query/queries";
import { useLivePageMaybe } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type ScreenKey = "leaderboard" | "market" | "news" | "posts" | "futsal" | "ctf" | "setup";

/** Lama tiap layar tampil (detik). Peringkat dan pasar lebih lama karena isinya lebih banyak dibaca. */
const DURATION_S: Record<ScreenKey, number> = {
  leaderboard: 20,
  market: 20,
  news: 20,
  posts: 15,
  futsal: 20,
  ctf: 20,
  setup: 20,
};
/** Layar futsal bergilir sendiri (Klasemen, Bracket, Pertandingan): lama tampilnya = jumlah layar × `FUTSAL_SLIDE_S`. */
const durationOf = (key: ScreenKey, futsalSlides: number): number =>
  key === "futsal" ? futsalSlides * FUTSAL_SLIDE_S : DURATION_S[key];
const TRADING: ScreenKey[] = ["leaderboard", "market", "news", "posts"];

/**
 * Layar ruang publik yang bergilir (docs/07 §2.4): 5 tim teratas → Display pasar → Display berita → Daftar Pos → Futsal (Klasemen, Bracket, Pertandingan; hanya bila ada pertandingan) → CTF (hanya bila CTF sudah dimulai).
 * Selama game trading `setup`, layar trading diganti satu layar "Game belum di mulai" dan futsal serta CTF tetap bergilir. Semuanya tetap
 * terpasang (data dan grafik IHAI tidak hilang saat berganti); yang tidak tampil disembunyikan dan disembunyikan
 * juga dari teknologi bantu. Berhenti berputar bila `pin` diisi (mis. /display?screen=market untuk uji).
 */
export function DisplayRotator({
  leaderboard,
  market,
  news,
  posts,
  futsal,
  ctf,
  gameState,
  pin,
}: {
  leaderboard: LeaderboardResult | null;
  market: MarketBoardData | null;
  news: NewsBoardData | null;
  posts: PostRow[];
  futsal: FutsalBoard | null;
  ctf: CtfDisplayData | null;
  /** Status game dari server; dipakai sampai pengambilan pertama di browser. */
  gameState: Game["state"] | null;
  pin?: ScreenKey;
}) {
  const [index, setIndex] = useState(0);
  const { data: futsalBoard, stale: futsalStale } = useFutsalBoard(
    "display-futsal",
    futsal ?? EMPTY_FUTSAL_BOARD,
  );
  // Layar futsal ikut bergilir hanya selama ada pertandingan (belum ada pertandingan = tidak membuang 20 detik untuk layar kosong).
  const hasFutsal = futsalBoard.matches.length > 0;
  // Jumlah (bukan papannya) yang jadi dependensi timer: papan baru tiap polling tidak boleh mengulang hitungan layar.
  const futsalSlides = futsalSlideCount(futsalBoard);
  // CTF ikut bergilir hanya sesudah dimulai (sama alasannya); kunci cache dan pengambilannya sama dengan `CtfScreen`, jadi tidak ada pengambilan ganda.
  const supabase = useMemo(() => createClient(), []);
  const { data: ctfData } = useLivePageMaybe({
    key: qk.ctf.display,
    label: "layar CTF",
    initial: ctf,
    pollMs: 5_000,
    fetch: () => fetchCtfDisplay(supabase),
  });
  const hasCtf = ctfData !== null && ctfData.clock.state !== "setup";
  // Game trading belum dimulai: layar trading diganti satu layar "Game belum di mulai" (tidak lagi menutup futsal dan CTF).
  const gameQ = useQuery({ ...gameQuery(supabase), ...pollOptions(5_000), select: (g) => g.state });
  const setup = (gameQ.data ?? gameState) === "setup";
  const order = useMemo<ScreenKey[]>(
    () => [
      ...(setup ? (["setup"] as const) : TRADING),
      ...(hasFutsal ? (["futsal"] as const) : []),
      ...(hasCtf ? (["ctf"] as const) : []),
    ],
    [setup, hasFutsal, hasCtf],
  );
  const position = index % order.length;
  const picked: ScreenKey = pin ?? order[position];
  const active: ScreenKey = setup && TRADING.includes(picked) ? "setup" : picked;

  useEffect(() => {
    if (pin) return;
    const id = window.setTimeout(
      () => setIndex(position + 1),
      durationOf(order[position], futsalSlides) * 1000,
    );
    return () => window.clearTimeout(id);
  }, [position, order, pin, futsalSlides]);

  // Pergantian layar: dorong (push) seperti di dalam layar futsal. Yang baru masuk dari kanan, yang lama keluar ke kiri, latar diam.
  // `prev` = layar yang baru keluar; null = belum pernah berganti (layar pertama tampil diam).
  const [track, setTrack] = useState<{ cur: ScreenKey; prev: ScreenKey | null }>({ cur: active, prev: null });
  if (track.cur !== active) setTrack({ cur: active, prev: track.cur });
  const stateOf = (key: ScreenKey): SlideState =>
    key === active ? (track.prev === null ? "still" : "in") : key === track.prev ? "out" : "parked";

  return (
    <div className="fixed inset-0 overflow-hidden">
      <SharedBackdrop>
        {/* Dipotong di tepi panggung supaya layar yang sedang bergeser tidak tampak di luar bingkai. */}
        <div className="absolute inset-0 overflow-hidden">
          <Slide state={stateOf("leaderboard")}>
            <LeaderboardScreen initial={leaderboard} />
          </Slide>
          <Slide state={stateOf("market")}>
            <MarketScreen initial={market} />
          </Slide>
          <Slide state={stateOf("news")}>
            <NewsScreen initial={news} />
          </Slide>
          <Slide state={stateOf("posts")}>
            <PostsScreen initial={posts} />
          </Slide>
          <Slide state={stateOf("futsal")}>
            <FutsalView board={futsalBoard} stale={futsalStale} active={active === "futsal"} />
          </Slide>
          <Slide state={stateOf("ctf")}>
            <CtfScreen initial={ctf} />
          </Slide>
          <Slide state={stateOf("setup")}>
            <SetupCover />
          </Slide>
        </div>
      </SharedBackdrop>
    </div>
  );
}

type SlideState = "still" | "in" | "out" | "parked";

/**
 * Satu layar yang tetap terpasang (data dan grafik IHAI tidak hilang): bergeser masuk/keluar lewat kelas `futsal-slide-*`
 * (globals.css), sama dengan pergantian layar di dalam futsal. `parked` disembunyikan dan baru mulai dari awal saat jadi `in`.
 * Yang tidak tampil juga disembunyikan dari teknologi bantu.
 */
function Slide({ state, children }: { state: SlideState; children: ReactNode }) {
  const visible = state === "still" || state === "in";
  return (
    <div
      className={cn(
        "absolute inset-0",
        state === "in" && "futsal-slide-in",
        state === "out" && "futsal-slide-out",
        state === "parked" && "hidden",
      )}
      aria-hidden={!visible}
      inert={!visible}
    >
      {children}
    </div>
  );
}
