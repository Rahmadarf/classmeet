"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { BigTitle, DisplayStage, GLASS, LIME, LogoPill } from "@/components/display/display-stage";
import type { LeaderboardResult } from "@/lib/display/data";
import type { LeaderRow } from "@/lib/display/view";
import { formatNumber } from "@/lib/money";
import { pollOptions, seedMaybe } from "@/lib/query/options";
import { leaderboardQuery } from "@/lib/query/queries";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** docs/07 §5: layar publik memuat ulang `get_leaderboard()` tiap ±5 detik (tanpa Realtime). */
const POLL_MS = 5_000;
/** Lebar kolom angka (px); kepala tabel dan tiap baris memakai ukuran yang sama supaya sejajar. */
const COL_NO = "w-[96px]";
const COL_CASH = "w-[300px]";
const COL_HOLD = "w-[300px]";
const COL_TOTAL = "w-[400px]";
const ROW_H = 120;
const PANEL_W = 1641.419;
/** Panel: padding 16 + kepala 49,854 + jarak 18 (Figma "/display/futsal", panel kaca yang sama dengan klasemen). */
const HEAD_H = 49.854;
const PANEL_TOP = 250;

/** Warna badge menurut POSISI (bukan tim): 1 kuning, 2 biru muda, 3 oranye; sisanya kaca putih (DESIGN.md §6). */
const BADGE = [
  "bg-accent-2 text-ink-on-accent",
  "bg-brand-light text-ink-on-accent",
  "bg-accent text-ink-on-accent",
  "bg-white/20 text-white",
  "bg-white/20 text-white",
] as const;

/**
 * Layar publik "5 tim teratas" (Figma "/display/futsal" gaya baru: latar biru, judul Bebas Neue, panel kaca). Badge 1–5 TETAP di tempat,
 * dan isi baris tim di sebelahnya bergeser dengan animasi saat urutan berubah (memakai `translateY` menurut posisi; kuncinya id tim).
 * Dibekukan → snapshot dari server tanpa penanda apa pun; disembunyikan → layar tunggu bertema. Tanpa ticker berita, status pasar, atau lencana beku.
 */
export function LeaderboardScreen({
  initial,
  live = true,
}: {
  initial: LeaderboardResult | null;
  live?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // `live` false (pratinjau): tanpa pengambilan, hanya data awal.
  const q = useQuery({
    ...leaderboardQuery(supabase),
    ...pollOptions(POLL_MS),
    ...seedMaybe(initial),
    enabled: live,
  });
  const result: LeaderboardResult | null = q.data ?? null;
  const offline = q.isError;
  const rows = result && !result.hidden ? result.rows : [];
  const panelH = 32 + HEAD_H + 18 + rows.length * ROW_H;

  return (
    <DisplayStage>
      <LogoPill />
      <BigTitle size={150} top={30}>
        PERINGKAT
      </BigTitle>

      {result === null ? (
        <Notice>Memuat peringkat…</Notice>
      ) : result.hidden ? (
        <Waiting />
      ) : rows.length === 0 ? (
        <Notice>Belum ada tim terdaftar.</Notice>
      ) : (
        <Board rows={rows} />
      )}

      <footer
        className="absolute flex justify-between text-[22px] opacity-80"
        style={{ left: (1920 - PANEL_W) / 2, width: PANEL_W, top: PANEL_TOP + panelH + 18 }}
      >
        <span>{offline ? <span role="status">Terputus, mencoba menyambung kembali…</span> : null}</span>
        {result && !result.hidden && rows.length > 0 ? <span>Angka dalam rupiah</span> : null}
      </footer>
    </DisplayStage>
  );
}

/** Pesan di panel kaca (memuat / kosong). */
function Notice({ children }: { children: string }) {
  return (
    <div
      className={cn(
        "absolute left-1/2 grid h-[300px] -translate-x-1/2 place-items-center rounded-[20px]",
        GLASS,
      )}
      style={{ top: PANEL_TOP, width: PANEL_W }}
    >
      <p className="text-[40px] font-medium">{children}</p>
    </div>
  );
}

function Board({ rows }: { rows: LeaderRow[] }) {
  const height = rows.length * ROW_H;
  const stable = [...rows].sort((a, b) => a.teamId.localeCompare(b.teamId));
  return (
    <section
      aria-label="Lima tim teratas"
      className={cn(
        "absolute left-1/2 flex -translate-x-1/2 flex-col gap-[18px] rounded-[20px] px-[10px] py-[16px]",
        GLASS,
      )}
      style={{ top: PANEL_TOP, width: PANEL_W }}
    >
      {/* Kepala kolom SEKALI di atas (pola tabel klasemen), bukan label di tiap baris. */}
      <div
        aria-hidden
        className="flex items-center px-[16.5px] text-[24.927px] font-bold"
        style={{ height: HEAD_H }}
      >
        <span className={cn("font-semibold", COL_NO)}>No</span>
        <span className="min-w-0 flex-1 font-semibold">Tim</span>
        <span className={cn("text-center", COL_CASH)}>Saldo</span>
        <span className={cn("text-center", COL_HOLD)}>Nilai aset</span>
        <span className={cn("text-center", COL_TOTAL)}>Total</span>
      </div>

      <div className="relative" style={{ height }}>
        {/* Lapisan tetap: badge 1–5 dan garis pemisah tidak ikut bergeser. */}
        <ol aria-hidden>
          {rows.map((_, i) => (
            <li
              key={i}
              className="absolute inset-x-0 flex items-center px-[16.5px]"
              style={{ top: i * ROW_H, height: ROW_H }}
            >
              <span
                className={cn(
                  "grid size-[72px] place-items-center rounded-[16px] text-[44px] font-bold",
                  BADGE[i],
                )}
              >
                {i + 1}
              </span>
              {i < rows.length - 1 ? (
                <span aria-hidden className="absolute right-0 bottom-0 left-0 h-[1.56px] bg-white/70" />
              ) : null}
            </li>
          ))}
        </ol>

        {/* Urutan DOM isi baris dibuat STABIL (menurut id tim) dan posisinya diatur lewat translateY. Memindahkan simpul
          DOM akan membatalkan transisi CSS, sehingga baris tidak akan bergeser halus. */}
        <ol aria-hidden className="absolute inset-y-0 right-0 left-[112.5px]">
          {stable.map((r) => (
            <li
              key={r.teamId}
              className="board-card absolute inset-x-0 flex items-center pr-[16.5px]"
              style={{ height: ROW_H, transform: `translateY(${rows.indexOf(r) * ROW_H}px)` }}
            >
              <p className="min-w-0 flex-1 truncate text-[44px] font-medium">{r.name}</p>
              <Num value={r.cash} className={COL_CASH} />
              <Num value={r.holdings} className={COL_HOLD} />
              <Num value={r.total} strong className={COL_TOTAL} />
            </li>
          ))}
        </ol>
      </div>

      {/* Versi untuk pembaca layar: berurutan menurut peringkat. */}
      <ol className="sr-only">
        {rows.map((r, i) => (
          <li key={r.teamId}>
            Peringkat {i + 1}: {r.name}. Total {formatNumber(r.total)}, saldo {formatNumber(r.cash)}, nilai
            aset {formatNumber(r.holdings)} rupiah.
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Sel angka tabel: rata tengah; `strong` = kolom Total (angka utama, hijau lime). */
function Num({ value, strong = false, className }: { value: number; strong?: boolean; className: string }) {
  const text = formatNumber(value);
  const long = text.length >= 11;
  return (
    <p
      className={cn(
        "tnum text-center leading-none whitespace-nowrap",
        strong ? "font-bold" : "font-normal",
        strong ? (long ? "text-[44px]" : "text-[52px]") : long ? "text-[30px]" : "text-[36px]",
        className,
      )}
      style={strong ? { color: LIME } : undefined}
    >
      {text}
    </p>
  );
}

/** Layar tunggu bertema saat leaderboard disembunyikan (`leaderboard_hidden`). */
function Waiting() {
  return (
    <section
      aria-label="Peringkat belum dibuka"
      className={cn(
        "absolute left-1/2 flex -translate-x-1/2 flex-col items-center justify-center gap-4 rounded-[20px] text-center",
        GLASS,
      )}
      style={{ top: PANEL_TOP, width: PANEL_W, height: 560 }}
    >
      <p className="text-[28px] font-semibold tracking-[0.16em] uppercase" style={{ color: LIME }}>
        Papan peringkat
      </p>
      <p className="font-[family-name:var(--font-bebas)] text-[200px] leading-none">Segera dibuka</p>
      <p className="max-w-[1100px] text-[36px] opacity-90">
        Peringkat akan tampil di sini. Terus berdagang dan kumpulkan hadiah dari pos.
      </p>
    </section>
  );
}
