"use client";

import { ArrowDown, ArrowUp, ChevronDown, LineChart, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AnalysisReportBody } from "@/components/market/analysis-report";
import { EmptyState } from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { groupByDay, type HistoryItem } from "@/lib/history/view";
import { formatDateWib, formatNumber, formatRupiah, formatTimeSecondsWib, formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { pollOptions, seed } from "@/lib/query/options";
import { historyQuery } from "@/lib/query/queries";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;
/** Jam hanya untuk label "Hari ini"/"Kemarin": `null` sampai terpasang di browser (server dan klien harus sama). */
const CLOCK_MS = 60_000;

const MINUS = "−";
/** "+ Rp 300.000" / "− Rp 1.600.000" (tanda dan panah, bukan hanya warna). */
const signed = (n: number) => `${n < 0 ? MINUS : "+"} ${formatRupiah(Math.abs(n))}`;

/**
 * Riwayat Transaksi (Figma `Tim — Riwayat`, 1083:459; docs/07 §2.1): semua pembelian, penjualan, dan hadiah pos
 * tim, dikelompokkan per hari (WIB). Ketuk baris untuk membuka rincian (dropdown). Nominal = pengaruh ke saldo (termasuk biaya).
 * Polling 10 dtk dan Realtime `payouts` milik tim ini sebagai pemberitahuan (data diambil ulang dari tabel).
 */
export function HistoryBoard({ teamId, initial }: { teamId: string; initial: HistoryItem[] }) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const q = useQuery({ ...historyQuery(supabase, teamId), ...pollOptions(POLL_MS), ...seed(initial) });
  const items = q.data;
  const stale = q.isError;
  const [now, setNow] = useState<number | null>(null);
  // Rincian dibuka sebagai dropdown di bawah barisnya (satu per satu), bukan pop-up.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>("semua");

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, CLOCK_MS);
    return () => window.clearInterval(id);
  }, []);

  useRealtime(`history:${teamId}`, [
    {
      event: "INSERT",
      table: "payouts",
      filter: `team_id=eq.${teamId}`,
      onEvent: () => void queryClient.invalidateQueries({ queryKey: qk.history(teamId) }),
    },
  ]);

  // Sebelum terpasang di browser, patokan "hari ini" = waktu transaksi terbaru (tanpa Date.now() saat render).
  const shown = useMemo(() => items.filter(FILTERS[filter].match), [items, filter]);
  const groups = useMemo(
    () => groupByDay(shown, now ?? (items.length > 0 ? Date.parse(items[0].at) : 0)),
    [shown, items, now],
  );

  return (
    <div className="flex flex-col gap-4 min-[1100px]:min-h-0 min-[1100px]:flex-1">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data belum bisa diperbarui, mencoba lagi…
        </p>
      ) : null}

      <Card
        aria-labelledby="aktivitas-judul"
        className="flex flex-col overflow-hidden rounded-[18px] p-0 min-[1100px]:min-h-0 min-[1100px]:flex-1"
      >
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-6 gap-y-3 px-7 pt-5 pb-4">
          <div>
            <p className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">Aktivitas terbaru</p>
            <h2 id="aktivitas-judul" className="text-ink mt-[3px] text-[22px] leading-[1.1] font-extrabold">
              Transaksi{" "}
              <span className="text-ink-muted text-sm font-medium">
                · {formatNumber(shown.length)} transaksi
              </span>
            </h2>
          </div>
          {items.length > 0 ? (
            <div
              role="group"
              aria-label="Saring transaksi"
              className="bg-tint/50 flex gap-0.5 rounded-[12px] p-1"
            >
              {(Object.keys(FILTERS) as FilterKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    setOpenKey(null);
                  }}
                  className={cn(
                    "min-h-[38px] rounded-[8px] px-4 text-sm font-semibold transition-colors",
                    filter === key
                      ? "bg-card text-ink shadow-[0_1px_3px_rgba(15,27,61,0.18)]"
                      : "text-ink-muted hover:text-ink",
                  )}
                >
                  {FILTERS[key].label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {items.length === 0 ? (
          <div className="border-line border-t">
            <EmptyState
              icon={<ReceiptText />}
              title="Belum ada transaksi"
              description="Pembelian, penjualan, hadiah pos, dan dividen timmu akan tercatat di sini."
              action={
                <Link href="/team/market" className={buttonVariants({ variant: "secondary" })}>
                  Buka Pasar
                </Link>
              }
            />
          </div>
        ) : shown.length === 0 ? (
          <p className="border-line text-ink-muted border-t px-7 py-10 text-center text-base">
            Belum ada transaksi di kategori ini.
          </p>
        ) : (
          <div className="border-line min-h-0 flex-1 overflow-y-auto border-t max-[1099px]:max-h-[600px]">
            {groups.map((group) => (
              <section key={group.key} aria-label={group.label}>
                <h3 className="text-ink-muted bg-field/60 border-line sticky top-0 z-[1] border-b px-7 py-2 text-xs font-bold tracking-[0.12em] uppercase">
                  {group.label}
                </h3>
                <ul>
                  {group.items.map((item) => (
                    <li key={item.key} className="border-line border-b">
                      <Row
                        item={item}
                        open={openKey === item.key}
                        onToggle={() => setOpenKey((k) => (k === item.key ? null : item.key))}
                      />
                      {openKey === item.key ? <DetailBody item={item} /> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

type FilterKey = "semua" | "beli" | "jual" | "hadiah";

/** Saringan baris: Hadiah = hadiah pos dan dividen; Analisa Pasar hanya muncul di "Semua". */
const FILTERS: Record<FilterKey, { label: string; match: (item: HistoryItem) => boolean }> = {
  semua: { label: "Semua", match: () => true },
  beli: { label: "Beli", match: (i) => i.kind === "trade" && i.side === "buy" },
  jual: { label: "Jual", match: (i) => i.kind === "trade" && i.side === "sell" },
  hadiah: { label: "Hadiah", match: (i) => i.kind === "payout" || i.kind === "dividend" },
};

function Row({ item, open, onToggle }: { item: HistoryItem; open: boolean; onToggle: () => void }) {
  const title = rowTitle(item);
  const out = item.net < 0;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={`${title}, ${signed(item.net)}. ${open ? "Tutup" : "Lihat"} rincian`}
      className="hover:bg-field/60 flex min-h-[76px] w-full items-center gap-4 px-7 py-3 text-left transition-colors"
    >
      <Tile item={item} />
      <span className="min-w-0 flex-1">
        <span className="text-ink block truncate text-[17px] font-bold">{title}</span>
        <span className="tnum text-ink-muted mt-1 block text-sm">
          {item.kind === "trade"
            ? `${formatNumber(item.qty)} unit × ${formatRupiah(item.price)}`
            : item.kind === "dividend"
              ? `${formatNumber(item.qty)} unit × ${formatRupiah(item.perUnit)}`
              : item.kind === "analysis"
                ? "Laporan 4 paragraf"
                : "Dari penjaga pos"}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className={cn("flex items-center gap-1.5", out ? "text-accent-text" : "text-cyan-text")}>
          {out ? (
            <ArrowDown className="size-[18px]" aria-hidden />
          ) : (
            <ArrowUp className="size-[18px]" aria-hidden />
          )}
          <span className="money text-[19px] font-extrabold">{signed(item.net)}</span>
        </span>
        <span className="tnum text-ink-muted text-[13px]">{formatTimeWib(item.at)}</span>
      </span>
      <ChevronDown
        className={cn("text-ink-muted size-[22px] shrink-0 transition-transform", open && "rotate-180")}
        aria-hidden
      />
    </button>
  );
}

function rowTitle(item: HistoryItem): string {
  if (item.kind === "trade") return `${item.side === "buy" ? "Beli" : "Jual"} ${item.name}`;
  if (item.kind === "dividend") return `Dividen ${item.name}`;
  if (item.kind === "analysis") return "Analisa Pasar";
  return `Hadiah ${item.postName}`;
}

function Tile({ item }: { item: HistoryItem }) {
  const box = "size-12";
  if (item.kind === "trade" || item.kind === "dividend") {
    return (
      <span
        aria-hidden
        className={cn(
          item.kind === "trade" ? "bg-primary" : "bg-cyan-text",
          "grid shrink-0 place-items-center rounded-[14px] text-base font-bold text-white",
          box,
        )}
      >
        {item.symbol}
      </span>
    );
  }
  if (item.kind === "analysis") {
    return (
      <span
        aria-hidden
        className={cn("bg-tint text-brand-text grid shrink-0 place-items-center rounded-[14px]", box)}
      >
        <LineChart className="size-6" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "bg-tint text-ink grid shrink-0 place-items-center rounded-[14px] text-base font-bold",
        box,
      )}
    >
      {item.postNumber ?? "Pos"}
    </span>
  );
}

/** Rincian satu transaksi/hadiah (dropdown di bawah baris). Catatan hadiah dari penjaga SELALU teks biasa. */
function DetailBody({ item }: { item: HistoryItem }) {
  if (item.kind === "analysis") {
    return (
      <div className="bg-field mx-7 mb-4 flex flex-col gap-3 rounded-[14px] px-4 py-3.5 min-[1100px]:ml-[92px]">
        <p className="text-ink text-[15px] font-semibold">Berita: {item.newsTitle}</p>
        <AnalysisReportBody
          report={{
            id: 0,
            newsTitle: item.newsTitle,
            price: -item.net,
            paragraphs: item.paragraphs,
            createdAt: item.at,
          }}
        />
      </div>
    );
  }
  return (
    <div className="bg-field mx-7 mb-4 rounded-[14px] px-4 py-3.5 min-[1100px]:ml-[92px]">
      <p className="tnum text-ink-dim mb-3 text-sm">
        {formatDateWib(item.at)} · {formatTimeSecondsWib(item.at)} WIB
      </p>
      <dl className="flex flex-col gap-2.5">
        {item.kind === "trade" ? (
          <>
            <Line label="Aset" value={`${item.name} (${item.symbol})`} />
            <Line label="Jumlah" value={`${formatNumber(item.qty)} unit`} />
            {item.side === "sell" ? (
              <>
                <Line label="Harga tayang saat itu" value={formatRupiah(item.listPrice)} />
                <Line label="Harga jual rata-rata per unit" value={formatRupiah(item.price)} />
              </>
            ) : (
              <Line label="Harga beli rata-rata per unit" value={formatRupiah(item.price)} />
            )}
            <Line
              strong
              label={item.side === "buy" ? "Total dibayar" : "Total diterima"}
              value={formatRupiah(Math.abs(item.net))}
            />
          </>
        ) : item.kind === "dividend" ? (
          <>
            <Line label="Aset" value={`${item.name} (${item.symbol})`} />
            <Line label="Unit dipegang" value={formatNumber(item.qty)} />
            <Line label="Dividen per unit" value={formatRupiah(item.perUnit)} />
            <Line strong label="Dividen diterima" value={formatRupiah(item.net)} />
          </>
        ) : (
          <>
            <Line label="Pos" value={item.postName} />
            {item.location ? <Line label="Lokasi" value={item.location} /> : null}
            {item.note ? <Line label="Catatan" value={item.note} wrap /> : null}
            <Line strong label="Hadiah diterima" value={formatRupiah(item.net)} />
          </>
        )}
      </dl>
      <p className="text-ink-muted mt-3 text-sm">
        {item.kind === "trade"
          ? item.side === "sell"
            ? "Tiap unit dijual sedikit lebih murah dari sebelumnya (tekanan stok) dan dikurangi selisih jual. Total ini langsung masuk ke saldo."
            : "Unit pertama dibayar pada harga tayang, tiap unit berikutnya sedikit lebih mahal (tekanan stok). Total ini langsung keluar dari saldo."
          : item.kind === "dividend"
            ? "Dividen dibayar ke semua tim yang memegang aset itu saat berita berlaku, langsung ke saldo."
            : "Hadiah langsung masuk ke saldo saat penjaga mengirimnya."}
      </p>
    </div>
  );
}

function Line({
  label,
  value,
  strong,
  wrap,
}: {
  label: string;
  value: string;
  strong?: boolean;
  wrap?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className={cn("text-[15px]", strong ? "text-ink font-semibold" : "text-ink-muted")}>{label}</dt>
      <dd
        className={cn(
          "tnum text-right text-base",
          strong ? "text-ink font-bold" : "text-ink font-semibold",
          wrap && "whitespace-pre-line",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
