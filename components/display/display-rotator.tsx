"use client";

import { useEffect, useMemo, useState } from "react";
import { EMPTY_FUTSAL_BOARD, FutsalView } from "@/components/display/futsal-screen";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { LeaderboardScreen } from "@/components/display/leaderboard-screen";
import { MarketScreen } from "@/components/display/market-screen";
import { NewsScreen } from "@/components/display/news-screen";
import { PostsScreen } from "@/components/display/posts-screen";
import type { LeaderboardResult, MarketBoardData, NewsBoardData } from "@/lib/display/data";
import type { FutsalBoard } from "@/lib/futsal/standings";
import type { PostRow } from "@/lib/posts/view";
import { cn } from "@/lib/utils";

type ScreenKey = "leaderboard" | "market" | "news" | "posts" | "futsal";

/** Lama tiap layar tampil (detik). Peringkat dan pasar lebih lama karena isinya lebih banyak dibaca. */
const DURATION_S: Record<ScreenKey, number> = { leaderboard: 20, market: 20, news: 20, posts: 15, futsal: 20 };
const BASE_ORDER: ScreenKey[] = ["leaderboard", "market", "news", "posts"];

/**
 * Layar ruang publik yang bergilir (docs/07 §2.4): 5 tim teratas → Display pasar → Display berita → Daftar Pos → Klasemen Futsal (hanya bila ada pertandingan). Semuanya tetap
 * terpasang (data dan grafik IHAI tidak hilang saat berganti); yang tidak tampil disembunyikan dan disembunyikan
 * juga dari teknologi bantu. Berhenti berputar bila `pin` diisi (mis. /display?screen=market untuk uji).
 */
export function DisplayRotator({
  leaderboard,
  market,
  news,
  posts,
  futsal,
  pin,
}: {
  leaderboard: LeaderboardResult | null;
  market: MarketBoardData | null;
  news: NewsBoardData | null;
  posts: PostRow[];
  futsal: FutsalBoard | null;
  pin?: ScreenKey;
}) {
  const [index, setIndex] = useState(0);
  const { data: futsalBoard, stale: futsalStale } = useFutsalBoard("display-futsal", futsal ?? EMPTY_FUTSAL_BOARD);
  // Layar futsal ikut bergilir hanya selama ada pertandingan (belum ada pertandingan = tidak membuang 20 detik untuk layar kosong).
  const hasFutsal = futsalBoard.matches.length > 0;
  const order = useMemo<ScreenKey[]>(() => (hasFutsal ? [...BASE_ORDER, "futsal"] : BASE_ORDER), [hasFutsal]);
  const position = index % order.length;
  const active: ScreenKey = pin ?? order[position];

  useEffect(() => {
    if (pin) return;
    const id = window.setTimeout(() => setIndex(position + 1), DURATION_S[order[position]] * 1000);
    return () => window.clearTimeout(id);
  }, [position, order, pin]);

  const layer = (key: ScreenKey) =>
    cn(
      "absolute inset-0 transition-opacity duration-700",
      active === key ? "opacity-100" : "pointer-events-none opacity-0",
    );

  return (
    <div className="bg-page fixed inset-0 overflow-hidden">
      <div
        className={layer("leaderboard")}
        aria-hidden={active !== "leaderboard"}
        inert={active !== "leaderboard"}
      >
        <LeaderboardScreen initial={leaderboard} />
      </div>
      <div className={layer("market")} aria-hidden={active !== "market"} inert={active !== "market"}>
        <MarketScreen initial={market} />
      </div>
      <div className={layer("news")} aria-hidden={active !== "news"} inert={active !== "news"}>
        <NewsScreen initial={news} />
      </div>
      <div className={layer("posts")} aria-hidden={active !== "posts"} inert={active !== "posts"}>
        <PostsScreen initial={posts} />
      </div>
      <div className={layer("futsal")} aria-hidden={active !== "futsal"} inert={active !== "futsal"}>
        <FutsalView board={futsalBoard} stale={futsalStale} />
      </div>
    </div>
  );
}
