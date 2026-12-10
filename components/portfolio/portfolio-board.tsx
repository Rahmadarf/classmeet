"use client";

import { Wallet } from "lucide-react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { EmptyState } from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatNumber, formatPercent, formatRupiah, formatSignedRupiah } from "@/lib/money";
import type { Portfolio } from "@/lib/portfolio/view";
import { pollOptions, seed } from "@/lib/query/options";
import { portfolioQuery } from "@/lib/query/queries";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** Harga tayang berubah oleh transaksi, tekanan stok, dan berita; ambil ulang tiap 10 dtk dan saat tab aktif lagi. */
const POLL_MS = 10_000;

type Tone = "gain" | "loss" | "flat";
const toneOf = (pnl: number): Tone => (pnl > 0 ? "gain" : pnl < 0 ? "loss" : "flat");

/** "▲ +Rp 72.000 (+3,0 %)": panah + tanda + teks, bukan hanya warna (docs/07 §6). */
function pnlText(pnl: number, pct: number | null): string {
  const arrow = pnl > 0 ? "▲ " : pnl < 0 ? "▼ " : "";
  return `${arrow}${formatSignedRupiah(pnl)}${pct === null ? "" : ` (${formatPercent(pct)})`}`;
}

/**
 * Halaman Portofolio (desain `Portofolio`; docs/07 §2.1): total nilai aset yang dipegang dan untung/rugi terhadap
 * harga beli, tiga angka ringkas (harga beli total, bila dijual sekarang, dipegang), lalu tabel satu baris per aset
 * dengan tombol Jual (membuka Pasar pada aset itu).
 * NILAI memakai HARGA TAYANG saat ini (harga beli), sama dengan Beranda dan peringkat.
 */
export function PortfolioBoard({ initial }: { initial: Portfolio }) {
  const supabase = useMemo(() => createClient(), []);
  // Kunci `portfolio` dibagi dengan halaman lain: ditandai kedaluwarsa setelah transaksi (invalidateAfterTrade).
  const q = useQuery({ ...portfolioQuery(supabase), ...pollOptions(POLL_MS), ...seed(initial) });
  const portfolio = q.data;
  const stale = q.isError;

  const { rows, totalValue, totalCost, totalSellValue, totalPnl, totalPnlPct } = portfolio;
  const totalTone = toneOf(totalPnl);
  const totalUnits = rows.reduce((sum, r) => sum + r.qty, 0);
  const holdText = `${formatNumber(rows.length)} aset · ${formatNumber(totalUnits)} unit`;

  return (
    <div className="flex flex-col gap-4">
      {stale ? (
        <p role="status" className="text-ink-muted -mt-2 text-sm">
          Data belum bisa diperbarui, mencoba lagi…
        </p>
      ) : null}

      <Card aria-labelledby="total-judul" className="flex flex-col gap-[18px] rounded-[18px] px-8 py-6">
        <div className="flex flex-col gap-2.5">
          <h2 id="total-judul" className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">
            Total nilai portofolio
          </h2>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
            <p className="money text-ink text-[40px] leading-none font-extrabold tracking-[-0.02em] min-[1100px]:text-[52px]">
              {formatRupiah(totalValue)}
            </p>
            {rows.length > 0 ? (
              <span
                className={cn(
                  "tnum inline-flex items-center rounded-full px-4 py-[7px] text-[15px] font-bold",
                  totalTone === "gain" && "bg-cyan/16 text-cyan-text",
                  totalTone === "loss" && "bg-accent/20 text-accent-text",
                  totalTone === "flat" && "bg-soft text-ink-muted",
                )}
              >
                {pnlText(totalPnl, totalPnlPct)}
                <span className="sr-only"> dibanding harga beli</span>
              </span>
            ) : null}
          </div>
        </div>
        {rows.length > 0 ? (
          <dl className="border-line grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-x-6 gap-y-4 border-t pt-[18px]">
            <Summary label="Harga beli total" value={formatRupiah(totalCost)} />
            <Summary label="Bila dijual sekarang" value={formatRupiah(totalSellValue)} />
            <Summary label="Dipegang" value={holdText} />
          </dl>
        ) : null}
        <p className="text-ink-muted text-[13px] leading-relaxed">
          Nilai memakai harga tayang saat ini, sama dengan Beranda dan peringkat. Bila dijual, kamu menerima
          harga tayang dikurangi selisih jual.
        </p>
      </Card>

      <Card aria-labelledby="aset-judul" className="flex flex-col overflow-hidden rounded-[18px] p-0">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-7 pt-5 pb-4">
          <div>
            <p className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">Aset</p>
            <h2 id="aset-judul" className="text-ink mt-[3px] text-[22px] leading-[1.1] font-extrabold">
              Yang kamu pegang
            </h2>
          </div>
          {rows.length > 0 ? <p className="text-ink-muted text-[13px]">{holdText}</p> : null}
        </div>

        {rows.length === 0 ? (
          <div className="border-line border-t">
            <EmptyState
              icon={<Wallet />}
              title="Kamu belum punya aset"
              description="Buka Pasar untuk membeli aset pertamamu."
              action={
                <Link href="/team/market" className={buttonVariants({ variant: "secondary" })}>
                  Buka Pasar
                </Link>
              }
            />
          </div>
        ) : (
          <div className="border-line overflow-x-auto border-t">
            <div role="table" aria-label="Aset yang dipegang" className="min-w-[940px]">
              <div
                role="row"
                className={cn(ROW, "text-ink-muted bg-field min-h-11 text-xs font-bold tracking-[0.12em]")}
              >
                <span role="columnheader">ASET</span>
                <span role="columnheader" className="text-right">
                  UNIT
                </span>
                <span role="columnheader" className="text-right">
                  RATA-RATA BELI
                </span>
                <span role="columnheader" className="text-right">
                  HARGA TAYANG
                </span>
                <span role="columnheader" className="text-right">
                  NILAI
                </span>
                <span role="columnheader" aria-label="Aksi" />
              </div>
              {rows.map((r) => {
                const tone = toneOf(r.pnl);
                return (
                  <div
                    role="row"
                    key={r.assetId}
                    className={cn(ROW, "border-line hover:bg-field/60 min-h-[84px] border-b last:border-b-0")}
                  >
                    <div role="cell" className="flex min-w-0 items-center gap-3.5">
                      <span
                        aria-hidden
                        className="bg-primary text-on-primary grid size-12 shrink-0 place-items-center rounded-[14px] text-[17px] font-bold"
                      >
                        {r.symbol}
                      </span>
                      <div className="min-w-0">
                        <p className="text-ink truncate text-lg leading-tight font-extrabold">{r.name}</p>
                        <p className="text-ink-muted mt-[3px] text-[13px]">
                          {r.symbol} · {r.sector}
                        </p>
                      </div>
                    </div>
                    <span role="cell" className="tnum text-right text-[15px] font-semibold">
                      {formatNumber(r.qty)} unit
                    </span>
                    <span role="cell" className="money text-right text-[15px] font-semibold">
                      {formatRupiah(r.avgCost)}
                    </span>
                    <span role="cell" className="money text-right text-[15px] font-semibold">
                      {formatRupiah(r.valuePrice)}
                    </span>
                    <div role="cell" className="flex flex-col items-end gap-[3px] text-right">
                      <p className="money text-ink text-lg font-extrabold">{formatRupiah(r.value)}</p>
                      <p
                        className={cn(
                          "tnum text-[13px] font-bold",
                          tone === "gain" && "text-cyan-text",
                          tone === "loss" && "text-accent-text",
                          tone === "flat" && "text-ink-muted",
                        )}
                      >
                        {pnlText(r.pnl, r.pnlPct)}
                      </p>
                    </div>
                    <div role="cell">
                      <Link
                        href={`/team/market?asset=${encodeURIComponent(r.symbol)}&side=sell`}
                        aria-label={`Jual ${r.name}`}
                        className="border-primary text-primary hover:bg-nav-active flex min-h-[46px] items-center justify-center rounded-[12px] border-2 bg-white text-[15px] font-bold"
                      >
                        Jual
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Kolom tabel aset: aset | unit | rata-rata | harga tayang | nilai | tombol (sama untuk judul dan baris). */
const ROW = "grid grid-cols-[minmax(200px,2.3fr)_repeat(3,minmax(100px,1fr))_minmax(190px,1.4fr)_96px] items-center gap-4 px-7";

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-ink-muted text-[13px]">{label}</dt>
      <dd className="tnum text-ink text-xl font-bold">{value}</dd>
    </div>
  );
}
