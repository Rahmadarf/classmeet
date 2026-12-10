import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { MarketBoard } from "@/components/market/market-board";
import { PageHeader } from "@/components/shell/page-header";
import { Skeleton } from "@/components/states";
import { fetchMarketSnapshot } from "@/lib/market/snapshot";
import { createClient } from "@/lib/supabase/server";
import { fetchNews, fetchSummary } from "@/lib/team/data";

/** Jam server untuk hitung mundur suspensi; di luar komponen karena jam tidak boleh dibaca di render. */
function nowMs() {
  return Date.now();
}

export const metadata: Metadata = { title: "Pasar" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function MarketPage({ searchParams }: { searchParams: SearchParams }) {
  // Membaca sesi dan searchParams → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<MarketSkeleton />}>
      <MarketContent searchParams={searchParams} />
    </Suspense>
  );
}

const first = <T,>(v: T | T[] | undefined): T | undefined => (Array.isArray(v) ? v[0] : v);

async function MarketContent({ searchParams }: { searchParams: SearchParams }) {
  await connection(); // klien Supabase memakai waktu (JWT): render saat permintaan, bukan saat prerender
  const supabase = await createClient();

  // Satu RPC untuk game, aset, kepemilikan, bangkrut, dan tawaran analisa (lalu saldo dan berita terbaru).
  const [snapshot, summary, news] = await Promise.all([
    fetchMarketSnapshot(supabase),
    fetchSummary(supabase),
    fetchNews(supabase, 1),
  ]);

  if (!snapshot) {
    return (
      <>
        <PageHeader eyebrow="Lantai perdagangan" title="Pasar Langsung" />
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data pasar belum bisa dimuat. Muat ulang halaman ini.
        </p>
      </>
    );
  }
  const { market } = snapshot;

  // Tautan dari Portofolio: /team/market?asset=<SIMBOL>&side=sell membuka aset itu dengan tab Jual.
  const params = await searchParams;
  const wanted = first(params.asset)?.toUpperCase();
  const selected = market.find((a) => a.symbol === wanted) ?? market[0];
  const initialSide = first(params.side) === "sell" ? "sell" : "buy";

  // ≥1100 px: halaman tepat setinggi layar (dikurangi padding main 4rem) supaya halaman tidak menggulir;
  // daftar aset dan kolom kanan menggulir sendiri di dalam papan.
  return (
    <div className="flex flex-col min-[1100px]:h-[calc(100dvh-4rem)]">
      <PageHeader
        eyebrow="Lantai perdagangan"
        title="Pasar Langsung"
        compact
        className="shrink-0 min-[1100px]:mb-4"
      />
      <MarketBoard
        initial={{
          snapshot,
          summary,
          latestNews: news?.[0] ?? null,
          selectedId: selected.id,
          initialSide,
          nowMs: nowMs(),
        }}
      />
    </div>
  );
}

function MarketSkeleton() {
  return (
    <div role="status" aria-label="Memuat pasar">
      <div className="mb-6 flex flex-col gap-2">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-5 w-[34rem] max-w-full" />
      </div>
      <Skeleton className="mb-6 h-14 w-full" />
      <div className="grid gap-5 min-[1100px]:grid-cols-[300px_minmax(0,1fr)]">
        <Skeleton className="h-[520px]" />
        <Skeleton className="h-[520px]" />
      </div>
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
