"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AssetDetail } from "@/components/market/asset-detail";
import { AnalysisCard } from "@/components/market/analysis-card";
import { AssetList } from "@/components/market/asset-list";
import { BankruptNotice } from "@/components/market/bankrupt-notice";
import { MarketStateBanner } from "@/components/market/market-state-banner";
import { NewsStrip } from "@/components/market/news-strip";
import { SuspendNotice } from "@/components/market/suspend-notice";
import { TradePanel } from "@/components/market/trade-panel";
import { ErrorState } from "@/components/states";
import { isSuspended } from "@/lib/market/data";
import type { MarketSnapshot } from "@/lib/market/snapshot";
import { qk } from "@/lib/query/keys";
import { pollOptions, seed, seedMaybe } from "@/lib/query/options";
import {
  invalidateAfterTrade,
  invalidateMarket,
  marketSnapshotQuery,
  newsQuery,
  summaryQuery,
} from "@/lib/query/queries";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";
import { fetchNewsById, type NewsItem, type Summary } from "@/lib/team/data";

/** Harga, stok, status pasar, dan kepemilikan: polling 5 dtk (docs/17; BUKAN postgres_changes pada `assets`). */
const FAST_POLL_MS = 5_000;
/** Saldo: `get_my_summary()` tiap ±10 dtk (docs/07 §5) dan segera setelah ada transaksi. */
const CASH_POLL_MS = 10_000;
const NEWS_POLL_MS = 30_000;

export type MarketInitial = {
  /** Game, aset, kepemilikan, bangkrut, dan tawaran analisa (satu pengambilan; null analisa bila gagal dimuat). */
  snapshot: MarketSnapshot;
  /** Ringkasan uang tim (saldo dipakai papan ini; kunci cache dibagi dengan Beranda dan Portofolio). */
  summary: Summary | null;
  latestNews: NewsItem | null;
  selectedId: string;
  /** Tab awal panel (tautan dari Portofolio membuka tab Jual). */
  initialSide: "buy" | "sell";
  /** Jam server (ms) saat halaman dibuat; sesudahnya jam peramban. */
  nowMs: number;
};

/**
 * Papan Pasar yang hidup (model toko, docs/17; docs/07 §3.1–3.2). Data awal dari server (jadi `initialData`);
 * sesudahnya TanStack Query: polling 5 dtk, ambil ulang saat tab aktif lagi / koneksi kembali, dan Realtime hanya
 * sebagai pemberitahuan (`game_settings` berubah, `news_feed` baru) yang menandai query kedaluwarsa.
 * Kebenaran harga dan stok selalu dari `get_market_summary`.
 */
/** Di bawah lebar ini daftar aset ada DI ATAS detail (satu kolom): detail perlu digulir ke layar. */
const STACKED_QUERY = "(max-width: 1099px)";

function revealDetail() {
  if (!window.matchMedia(STACKED_QUERY).matches) return;
  window.requestAnimationFrame(() =>
    document.getElementById("detail-aset")?.scrollIntoView({ behavior: "smooth", block: "start" }),
  );
}

type TradeIntent = { assetId: string; side: "buy" | "sell"; nonce: number };

export function MarketBoard({ initial }: { initial: MarketInitial }) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const [now, setNow] = useState(initial.nowMs);
  const [selectedId, setSelectedId] = useState(initial.selectedId);
  // Tab awal panel untuk aset tertentu (dari tautan Portofolio); `nonce` memaksa panel dibuat ulang.
  const [intent, setIntent] = useState<TradeIntent>({
    assetId: initial.selectedId,
    side: initial.initialSide,
    nonce: 0,
  });

  // Satu query untuk game, aset, kepemilikan, bangkrut, dan tawaran analisa (satu panggilan, satu snapshot database).
  const snapQ = useQuery({
    ...marketSnapshotQuery(supabase),
    ...pollOptions(FAST_POLL_MS),
    ...seed(initial.snapshot),
  });
  const { game, market, holdings, bankrupt, analysis } = snapQ.data;
  const summaryQ = useQuery({
    ...summaryQuery(supabase),
    ...pollOptions(CASH_POLL_MS),
    ...seedMaybe(initial.summary),
  });
  const newsQ = useQuery({
    ...newsQuery(supabase, 1),
    ...pollOptions(NEWS_POLL_MS),
    ...seedMaybe(initial.latestNews ? [initial.latestNews] : null),
  });

  const cash = summaryQ.data?.cash ?? null;
  const latestNews = newsQ.data?.[0] ?? null;
  // Pengambilan yang gagal (data lama tetap tampil): pengganti penanda `stale` lama.
  const stale = snapQ.isError;

  // Jam untuk hitung mundur suspensi (tiap detik).
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Realtime: hanya pemberitahuan. `game_settings` (jeda/buka/tutup) dan `news_feed` boleh (RLS terbuka, tabel kecil).
  useRealtime("market-board", [
    {
      event: "UPDATE",
      table: "game_settings",
      onEvent: () => void invalidateMarket(queryClient),
    },
    {
      event: "INSERT",
      table: "news_feed",
      onEvent: async (e) => {
        void invalidateMarket(queryClient); // berita baru tayang: tawaran analisa berubah
        // Notifikasi hanya membawa id berita; judul/isi diambil lewat PostgREST (RLS terbuka untuk berita tayang).
        const item = e.nid ? await fetchNewsById(supabase, e.nid).catch(() => null) : null;
        if (item) {
          queryClient.setQueryData(qk.news(1), [item]);
          toast(`Berita baru: ${item.title}`);
        } else toast("Berita baru");
      },
    },
  ]);

  // Tautan dari Portofolio (/team/market?asset=SIMBOL&side=sell). Halaman lama bisa dipertahankan Next (Activity,
  // cacheComponents), jadi state awal tidak cukup: terapkan tiap kali parameter URL berubah atau halaman tampil lagi.
  const searchParams = useSearchParams();
  const wantedSymbol = searchParams.get("asset")?.toUpperCase() ?? null;
  const wantedSide = searchParams.get("side") === "sell" ? "sell" : "buy";
  const marketRef = useRef(market);
  useEffect(() => {
    marketRef.current = market; // dibaca efek di bawah tanpa menjadikan polling sebagai pemicunya
  });
  useEffect(() => {
    if (!wantedSymbol) return;
    const target = marketRef.current.find((a) => a.symbol === wantedSymbol);
    if (!target) return;
    setSelectedId(target.id);
    setIntent((prev) => ({ assetId: target.id, side: wantedSide, nonce: prev.nonce + 1 }));
    revealDetail();
    // Parameter sudah dipakai: bersihkan supaya pilihan manual berikutnya tidak ditimpa saat halaman tampil lagi.
    window.history.replaceState(null, "", window.location.pathname);
  }, [wantedSymbol, wantedSide]);

  const onChanged = useCallback(() => void invalidateAfterTrade(queryClient), [queryClient]);

  // Aset yang dilihat hilang dari daftar (bangkrut): pindah ke aset pertama.
  const selected = market.find((a) => a.id === selectedId) ?? market[0];
  const effectiveId = selected?.id;

  const select = useCallback(
    (id: string) => {
      if (id === effectiveId) return;
      setSelectedId(id);
      // Ponsel/tablet: detail dan panel ada di bawah daftar; bawa ke sana supaya pilihan langsung terlihat.
      revealDetail();
    },
    [effectiveId],
  );

  if (!selected) {
    return (
      <ErrorState
        title="Data pasar belum bisa dimuat"
        message="Muat ulang halaman ini."
        onRetry={() => window.location.reload()}
      />
    );
  }

  return (
    // ≥1100 px: papan memenuhi tinggi layar (induk menetapkan tinggi); hanya daftar aset dan kolom kanan yang
    // menggulir di dalam dirinya, halaman tidak ikut menggulir.
    <div className="flex flex-col gap-4 min-[1100px]:min-h-0 min-[1100px]:flex-1">
      <div className="flex shrink-0 flex-col gap-3">
        <NewsStrip latest={latestNews} />
        <MarketStateBanner state={game.state} />
        <BankruptNotice assets={bankrupt} />
        <SuspendNotice assets={market} now={now} />
        {stale ? (
          <p role="status" className="text-ink-muted text-sm">
            Data belum bisa diperbarui, mencoba lagi…
          </p>
        ) : null}
      </div>

      {/* 1 kolom (<1100 px) → daftar 300 px | kartu utama (≥1100). Kartu utama = detail + Analisa Pasar | panel
          transaksi dalam SATU kartu: berdampingan ≥1440, bertumpuk di bawahnya (kartu menggulir sendiri ≥1100). */}
      <div className="grid gap-5 min-[1100px]:min-h-0 min-[1100px]:flex-1 min-[1100px]:grid-cols-[300px_minmax(0,1fr)] min-[1100px]:grid-rows-[minmax(0,1fr)]">
        <AssetList
          assets={market}
          selectedId={selected.id}
          onSelect={select}
          now={now}
          className="min-[1100px]:h-full"
        />

        <div className="border-line bg-card shadow-card flex min-w-0 flex-col overflow-hidden rounded-[18px] border min-[1100px]:min-h-0 min-[1100px]:overflow-y-auto min-[1440px]:flex-row min-[1440px]:overflow-hidden">
          <div
            id="detail-aset"
            className="flex min-w-0 scroll-mt-4 flex-col gap-4 p-5 min-[1440px]:min-h-0 min-[1440px]:flex-[1.7_1_0] min-[1440px]:overflow-y-auto min-[1440px]:px-6 min-[1440px]:py-[22px]"
          >
            <AssetDetail asset={selected} game={game} holding={holdings[selected.id]} />
            {analysis ? <AnalysisCard offer={analysis} cash={cash} onChanged={onChanged} /> : null}
          </div>

          <div className="border-line bg-field/40 min-w-0 border-t p-5 min-[1440px]:min-h-0 min-[1440px]:min-w-[290px] min-[1440px]:flex-1 min-[1440px]:overflow-y-auto min-[1440px]:border-t-0 min-[1440px]:border-l min-[1440px]:px-6 min-[1440px]:py-[22px]">
            <TradePanel
              key={`${selected.id}-${intent.nonce}`}
              initialSide={intent.assetId === selected.id ? intent.side : "buy"}
              asset={selected}
              game={game}
              cash={cash}
              holding={holdings[selected.id]}
              suspended={isSuspended(selected, now)}
              onChanged={onChanged}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
