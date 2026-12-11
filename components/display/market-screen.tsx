"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DisplayHeader } from "@/components/display/display-header";
import { IkcChart } from "@/components/display/ikc-chart";
import { BigTitle, DOWN, DisplayStage, GLASS, LIME } from "@/components/display/display-stage";
import { fetchMarketBoard, type MarketBoardData } from "@/lib/display/data";
import { appendSample, mergeSeries, parseSamples, todaySeries, type IkcSample } from "@/lib/display/ikc";
import type { Mover } from "@/lib/display/view";
import {
  formatDateWib,
  formatNumber,
  formatPercent,
  formatRupiah,
  formatTimeSecondsWib,
  formatTimeWib,
} from "@/lib/money";
import { must, pollOptions, seedMaybe } from "@/lib/query/options";
import { indexHistoryQuery, marketBoardQuery } from "@/lib/query/queries";
import { firstParagraph } from "@/lib/team/news-text";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 5_000;
const STORAGE_KEY = "classmeet:display:ikc:v1";
const CHART_W = 1184; // lebar dalam kartu IHAI
const CHART_H = 300;

const ikcFormat = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ikc = (n: number) => ikcFormat.format(n);

/**
 * Layar publik "Display pasar" (Figma `Layar publik — Display pasar`, 1123:612; docs/12 §9, docs/07 §2.4):
 * IHAI dengan grafik garis, indeks sektor, terbaik/terlemah, berita terbaru, dan transaksi terakhir. Hanya baca,
 * tanpa interaksi, tanpa saldo tim dan tanpa order book. Data diambil ulang tiap 5 dtk.
 * Grafik IHAI dicuplik oleh layar ini sendiri dan disimpan di perangkatnya (lihat lib/display/ikc.ts).
 */
export function MarketScreen({ initial, live = true }: { initial: MarketBoardData | null; live?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [samples, setSamples] = useState<IkcSample[]>([]);
  const [now, setNow] = useState<number | null>(null);
  const samplesRef = useRef<IkcSample[]>([]);

  const record = useCallback((value: number | null) => {
    if (value === null) return;
    const next = appendSample(samplesRef.current, Date.now(), value);
    if (
      next.length === samplesRef.current.length &&
      next[next.length - 1] === samplesRef.current[next.length - 1]
    )
      return;
    samplesRef.current = next;
    setSamples(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // penyimpanan penuh/diblokir: grafik tetap jalan di memori
    }
  }, []);

  // Setiap pengambilan yang berhasil juga dicatat sebagai cuplikan grafik IHAI (sama seperti polling sebelumnya;
  // dilakukan di dalam queryFn supaya tiap ketukan tercatat walau isinya tidak berubah).
  const marketQ = useQuery({
    ...marketBoardQuery(supabase),
    queryFn: async () => {
      const next = await must(fetchMarketBoard(supabase), "market-board");
      record(next.index.ikc);
      return next;
    },
    ...pollOptions(POLL_MS),
    ...seedMaybe(initial),
    enabled: live,
  });
  const data: MarketBoardData | null = marketQ.data ?? null;
  const offline = marketQ.isError;

  // Riwayat IHAI dari server (seluruh game); kosong bila belum ada / gagal dimuat. Dimuat saat layar menyala
  // lalu disegarkan tiap menit (catatan baru bertambah tiap ±30 detik).
  const historyQ = useQuery({
    ...indexHistoryQuery(supabase),
    ...pollOptions(60_000),
    enabled: live,
  });
  const history: IkcSample[] = useMemo(() => historyQ.data ?? [], [historyQ.data]);

  useEffect(() => {
    // Muat cuplikan tersimpan, lalu catat nilai awal dari server; jam dihitung di browser (bukan saat render).
    const id = window.setTimeout(() => {
      try {
        samplesRef.current = parseSamples(window.localStorage.getItem(STORAGE_KEY));
        setSamples(samplesRef.current);
      } catch {
        // diabaikan
      }
      record(initial?.index.ikc ?? null);
      setNow(Date.now());
    }, 0);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(clock);
    };
  }, [initial, record]);

  // Grafik = hari ini (riwayat server memuat seluruh game; satu hari terlihat rata bila digabung dengan hari lain).
  const full = useMemo(() => mergeSeries(history, samples), [history, samples]);
  const series = useMemo(() => todaySeries(full, now ?? 0), [full, now]);
  // Rentang pendek (< 5 menit) diberi detik supaya label sumbu X tidak berulang.
  const spanMs = series.length > 1 ? series[series.length - 1][0] - series[0][0] : 0;
  // Rentang lebih dari sehari (riwayat server sejak game dimulai): label memuat tanggal supaya jam yang sama tak membingungkan.
  const axisTime =
    spanMs > 20 * 3_600_000
      ? (ts: number) => `${formatDateWib(ts).replace(/ \d{4}$/, "")} ${formatTimeWib(ts)}`
      : spanMs < 5 * 60_000
        ? formatTimeSecondsWib
        : formatTimeWib;
  const value = data?.index.ikc ?? null;
  const pct = value === null ? null : (value - 1000) / 10;
  const diff = value === null ? null : value - 1000;

  return (
    <DisplayStage>
      <DisplayHeader state={data?.game.state ?? null} now={now} offline={offline} />
      <BigTitle size={110} top={14}>
        PASAR
      </BigTitle>

      {data === null ? (
        <p className="absolute inset-x-0 top-[420px] text-center text-[40px] font-medium">
          Memuat data pasar…
        </p>
      ) : (
        <div className="absolute flex flex-col gap-5" style={{ left: 40, top: 150, width: 1840 }}>
          <div className="flex shrink-0 items-start gap-5">
            {/* Indeks gabungan */}
            <section
              aria-label="Indeks gabungan"
              className={cn("flex w-[1240px] shrink-0 flex-col gap-[14px] rounded-[20px] p-7", GLASS)}
            >
              <div className="flex items-center gap-5">
                <div className="flex flex-col">
                  <p
                    className="text-[16px] font-semibold tracking-[0.08em] uppercase"
                    style={{ color: LIME }}
                  >
                    IHAI · Indeks Harga Aset ISSC ({data.assetCount} aset, basis 1.000)
                  </p>
                  <div className="flex items-center gap-4">
                    <p className="tnum text-[72px] leading-[1.1] font-bold">
                      {value === null ? "–" : ikc(value)}
                    </p>
                    {pct !== null && diff !== null ? (
                      <Change pct={pct} extra={ikc(Math.abs(diff))} big />
                    ) : null}
                  </div>
                </div>
                <div className="flex-1" />
                <p className="rounded-full bg-white/15 px-4 py-1.5 text-[18px] font-medium">
                  {series.length > 1
                    ? `Grafik ${series.length < full.length ? "hari ini " : ""}sejak ${formatTimeWib(series[0][0])}`
                    : "Grafik terbentuk setelah layar berjalan"}
                </p>
              </div>

              <IkcChart
                series={series}
                width={CHART_W}
                height={CHART_H}
                axisTime={axisTime}
                label={value === null ? "Grafik IHAI" : `Grafik IHAI, sekarang ${ikc(value)}`}
              />

              <div className="flex gap-3">
                {data.index.sectors.map((s) => (
                  <div
                    key={s.name}
                    className="flex min-w-0 flex-1 flex-col gap-1 rounded-[14px] bg-white/12 px-3.5 py-3"
                  >
                    <p className="text-[13px] leading-tight font-semibold tracking-[0.08em] [overflow-wrap:anywhere] uppercase opacity-85">
                      {s.name}
                    </p>
                    <p className="tnum text-[26px] leading-tight font-bold">{ikc(s.value)}</p>
                    <Change pct={s.pct} />
                  </div>
                ))}
              </div>
            </section>

            {/* Kolom kanan */}
            <div className="flex min-w-0 flex-1 flex-col gap-5">
              <Movers title="Terbaik" movers={data.best} empty="Belum ada yang naik." />
              <Movers title="Terlemah" movers={data.worst} empty="Belum ada yang turun." />
            </div>
          </div>

          <div className="flex shrink-0 items-start gap-5">
            <section
              aria-label="Berita terbaru"
              className={cn("flex w-[1240px] shrink-0 flex-col gap-1.5 rounded-[20px] p-5", GLASS)}
            >
              <Label>Berita terbaru</Label>
              {data.news ? (
                <>
                  <p className="truncate text-[30px] leading-tight font-bold">{data.news.title}</p>
                  <p className="line-clamp-2 text-[18px] opacity-85">{firstParagraph(data.news.body)}</p>
                </>
              ) : (
                <p className="text-[22px] font-medium opacity-85">Belum ada berita.</p>
              )}
            </section>
            <section
              aria-label="Transaksi terakhir"
              className={cn("flex min-w-0 flex-1 flex-col gap-2 rounded-[20px] p-5", GLASS)}
            >
              <Label>Transaksi terakhir</Label>
              {data.lastTrades.length === 0 ? (
                <p className="text-[18px] font-medium opacity-85">Belum ada transaksi.</p>
              ) : (
                data.lastTrades.map((t) => (
                  <div key={`${t.symbol}-${t.at}`} className="flex items-center gap-3">
                    <p className="w-[60px] shrink-0 text-[18px] font-bold" style={{ color: LIME }}>
                      {t.symbol}
                    </p>
                    <p className="tnum min-w-0 flex-1 truncate text-[18px] font-medium">
                      <span className="font-semibold" style={{ color: t.side === "buy" ? LIME : DOWN }}>
                        {t.side === "buy" ? "Beli" : "Jual"}
                      </span>{" "}
                      {formatNumber(t.qty)} unit @ {formatNumber(t.price)}
                    </p>
                    <p className="tnum shrink-0 text-[16px] opacity-75">{formatTimeWib(t.at)}</p>
                  </div>
                ))
              )}
            </section>
          </div>
        </div>
      )}
    </DisplayStage>
  );
}

function Label({ children }: { children: string }) {
  return (
    <p className="text-[16px] font-semibold tracking-[0.08em] uppercase" style={{ color: LIME }}>
      {children}
    </p>
  );
}

/** Chip perubahan: ▲/▼ + tanda + persen (bukan hanya warna). */
function Change({ pct, extra, big }: { pct: number; extra?: string; big?: boolean }) {
  const up = pct > 0;
  const down = pct < 0;
  return (
    <span
      className={cn(
        "tnum inline-flex w-fit items-center rounded-full font-bold",
        big ? "px-3.5 py-1 text-[20px]" : "px-2.5 py-[3px] text-[14px]",
        up ? "bg-[#befe74]/20 text-[#befe74]" : down ? "bg-[#ff8f8f]/20 text-[#ff8f8f]" : "bg-white/15",
      )}
    >
      {up ? "▲ " : down ? "▼ " : ""}
      {formatPercent(pct)}
      {extra ? ` · ${up ? "+" : down ? "−" : ""}${extra}` : ""}
    </span>
  );
}

function Movers({ title, movers, empty }: { title: string; movers: Mover[]; empty: string }) {
  return (
    <section
      aria-label={title}
      className={cn("flex flex-col gap-[10px] rounded-[20px] px-[22px] py-[18px]", GLASS)}
    >
      <Label>{title}</Label>
      {movers.length === 0 ? (
        <p className="py-4 text-[20px] font-medium opacity-85">{empty}</p>
      ) : (
        movers.map((m) => (
          <div key={m.symbol} className="flex items-center gap-3.5 rounded-[14px] bg-white/12 px-3 py-2">
            <span className="grid h-11 w-[56px] shrink-0 place-items-center rounded-[10px] bg-white text-[16px] font-bold text-[#0011fd]">
              {m.symbol}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[22px] leading-tight font-medium">{m.name}</p>
              <p className="tnum text-[16px] leading-tight opacity-80">{formatRupiah(m.price)}</p>
            </div>
            <Change pct={m.pct} big />
          </div>
        ))
      )}
    </section>
  );
}
