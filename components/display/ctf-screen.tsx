"use client";

import { useMemo } from "react";
import { ScaledStage } from "@/components/display/scaled-stage";
import { useSecondsSince } from "@/components/ctf/ctf-timer";
import { BrandMark } from "@/components/shell/brand-mark";
import { fetchCtfDisplay, type CtfDisplayData } from "@/lib/ctf/data";
import {
  activityLine,
  formatClock,
  livePhaseRemaining,
  liveRemaining,
  type ActivityItem,
  type CtfClock,
  type LeaderRow,
} from "@/lib/ctf/view";
import { formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePageMaybe } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** Seperti layar publik lain: muat ulang tiap ±5 detik (tabel CTF tidak masuk Realtime). */
const POLL_MS = 5_000;
/** Area papan skor (px di panggung 1920×1080) dan batas tinggi kartu. */
const BOARD_H = 700;
const MAX_CARD_H = 84;
const GAP = 8;
const FEED_MAX = 8;

/** Warna badge menurut POSISI: 1 kuning, 2 biru muda, 3 oranye, sisanya abu (DESIGN.md §6). */
const BADGE = ["bg-accent-2", "bg-brand-light", "bg-accent"] as const;

/**
 * Layar publik CTF `/display/ctf` (peran display; hanya baca): papan skor semua tim yang bergeser halus saat urutan berubah,
 * feed solve (First Blood disorot), T-minus, dan pengumuman terbaru. Papan skor dan feed mengikuti pembekuan panitia, jadi
 * layar ini tidak perlu tahu apa-apa soal beku selain menandainya. Terang dan bernuansa terminal; tanpa latar hitam.
 */
export function CtfScreen({ initial, live = true }: { initial: CtfDisplayData | null; live?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, updatedAt } = useLivePageMaybe({
    key: qk.ctf.display,
    label: "layar CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchCtfDisplay(supabase),
    enabled: live,
  });

  return (
    <ScaledStage>
      <div className="flex h-full flex-col px-[80px] py-[48px]">
        <header className="flex shrink-0 items-center gap-6">
          <BrandMark className="h-14" />
          <p className="text-ink font-mono text-[36px] font-bold">
            <span aria-hidden className="text-brand-text">
              ${" "}
            </span>
            CLASSMEET CTF
          </p>
          {data ? <ClockBlock clock={data.clock} receivedAt={updatedAt} /> : null}
        </header>

        {data === null ? (
          <p className="text-ink-muted mt-24 text-center font-mono text-[40px] font-medium">Memuat papan skor…</p>
        ) : data.clock.state === "setup" ? (
          <Waiting />
        ) : (
          <div className="mt-8 grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] gap-[48px]">
            <Board rows={data.leaderboard} finished={data.clock.state === "finished"} />
            <Feed items={data.activity} frozen={data.clock.frozen} />
          </div>
        )}

        <footer className="mt-6 flex shrink-0 items-center gap-6">
          {data && data.announcements[0] ? (
            <p className="bg-field rounded-control border-line-strong text-ink min-w-0 flex-1 truncate border px-6 py-3 text-[30px]">
              <span className="text-brand-text font-mono font-bold">PENGUMUMAN </span>
              {data.announcements[0].body}
            </p>
          ) : (
            <span className="flex-1" />
          )}
          {stale ? (
            <span role="status" className="text-ink-muted shrink-0 text-[22px]">
              Terputus, mencoba menyambung kembali…
            </span>
          ) : null}
        </footer>
      </div>
    </ScaledStage>
  );
}

function ClockBlock({ clock, receivedAt }: { clock: CtfClock; receivedAt: number }) {
  const since = useSecondsSince(receivedAt);
  const remaining = liveRemaining(clock, since);
  const phaseLeft = livePhaseRemaining(clock, since);
  const flag =
    clock.state === "paused" ? "DIJEDA" : clock.state === "finished" ? "SELESAI" : clock.frozen ? "SCOREBOARD DIBEKUKAN" : null;
  return (
    <div className="ml-auto flex items-center gap-8" role="timer" aria-label="Sisa waktu kompetisi">
      {flag ? (
        <span
          className={cn(
            "rounded-control border-line-strong border px-5 py-2 font-mono text-[28px] font-bold tracking-[0.1em]",
            clock.state === "finished" ? "bg-ok/16 text-ok-text" : "bg-accent/20 text-accent-text",
          )}
        >
          {flag}
        </span>
      ) : null}
      {clock.state !== "setup" && clock.state !== "finished" && clock.phase ? (
        <span className="text-ink-muted text-[28px] font-medium">
          {clock.phase.name}
          {phaseLeft !== null ? ` · ${formatClock(phaseLeft)} lagi` : ""}
        </span>
      ) : null}
      <span className="flex flex-col items-end leading-none">
        <span className="text-ink-muted font-mono text-[20px] font-semibold tracking-[0.12em]">T-MINUS</span>
        <span className="text-ink tnum font-mono text-[72px] font-bold">{formatClock(clock.state === "setup" ? clock.totalSec : remaining)}</span>
      </span>
    </div>
  );
}

function Waiting() {
  return (
    <div role="status" aria-label="CTF belum dimulai" className="flex flex-1 flex-col items-center justify-center gap-[40px]">
      <p className="text-ink text-center font-mono text-[160px] leading-[1.02] font-extrabold text-balance">CTF belum dimulai</p>
      <div className="text-ink-muted flex items-center gap-[28px]">
        <span
          aria-hidden
          className="border-line-strong border-t-primary size-[56px] animate-spin rounded-full border-[7px] motion-reduce:animate-none"
        />
        <p className="font-mono text-[48px] font-medium">
          Menunggu panitia memulai<span aria-hidden className="ctf-cursor" />
        </p>
      </div>
    </div>
  );
}

function Board({ rows, finished }: { rows: LeaderRow[]; finished: boolean }) {
  if (rows.length === 0) {
    return <p className="text-ink-muted mt-24 text-center font-mono text-[40px] font-medium">Belum ada tim terdaftar.</p>;
  }
  const cardH = Math.max(40, Math.min(MAX_CARD_H, Math.floor((BOARD_H - (rows.length - 1) * GAP) / rows.length)));
  const height = rows.length * cardH + (rows.length - 1) * GAP;
  // Urutan DOM stabil (menurut id tim) supaya transisi translateY berjalan; posisi diatur lewat transform.
  const stable = [...rows].sort((a, b) => a.teamId.localeCompare(b.teamId));
  const big = cardH >= 64;
  return (
    <section aria-label="Papan skor" className="flex min-w-0 flex-col gap-3">
      <p aria-hidden className="text-ink-muted font-mono text-[24px] font-semibold tracking-[0.1em]">
        $ sort -rn scoreboard
      </p>
      <ol aria-hidden className="relative" style={{ height }}>
        {stable.map((r) => {
          const index = rows.indexOf(r);
          return (
            <li
              key={r.teamId}
              className={cn(
                "board-card border-line bg-card shadow-card rounded-panel absolute inset-x-0 flex items-center gap-6 border pr-8 pl-4",
                finished && r.rank === 1 && "border-accent border-4",
              )}
              style={{ height: cardH, transform: `translateY(${index * (cardH + GAP)}px)` }}
            >
              <span
                className={cn(
                  "text-ink-on-accent rounded-control tnum grid shrink-0 place-items-center font-mono font-bold",
                  big ? "h-[60px] w-[84px] text-[36px]" : "h-[36px] w-[64px] text-[24px]",
                  BADGE[r.rank - 1] ?? "bg-rank-gray",
                )}
              >
                {String(r.rank).padStart(2, "0")}
              </span>
              <span className={cn("text-ink min-w-0 flex-1 truncate font-bold", big ? "text-[40px]" : "text-[28px]")}>{r.name}</span>
              <span className={cn("text-ink-muted tnum font-mono", big ? "text-[26px]" : "text-[20px]")}>{r.solved} solved</span>
              <span className={cn("text-ink tnum w-[170px] text-right font-mono font-bold", big ? "text-[48px]" : "text-[32px]")}>{r.score}</span>
            </li>
          );
        })}
      </ol>
      {/* Versi untuk pembaca layar: berurutan menurut peringkat. */}
      <ol className="sr-only">
        {rows.map((r) => (
          <li key={r.teamId}>
            Peringkat {r.rank}: {r.name}, {r.score} poin, {r.solved} challenge selesai.
          </li>
        ))}
      </ol>
    </section>
  );
}

function Feed({ items, frozen }: { items: ActivityItem[]; frozen: boolean }) {
  const shown = items.slice(0, FEED_MAX);
  return (
    <section aria-label="Aktivitas" className="flex min-w-0 flex-col gap-3">
      <p aria-hidden className="text-ink-muted font-mono text-[24px] font-semibold tracking-[0.1em]">
        $ tail -f /var/log/solves
      </p>
      {frozen ? (
        <p role="status" className="text-accent-text font-mono text-[24px] font-bold">
          [ FROZEN ] solve baru disembunyikan sampai pengumuman
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-ink-muted font-mono text-[32px]">
          Belum ada solve<span aria-hidden className="ctf-cursor" />
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {shown.map((a) => (
            <li
              key={a.key}
              className={cn(
                "board-card rounded-control flex items-baseline gap-5 border px-5 py-3 font-mono text-[28px] leading-tight",
                a.firstBlood ? "border-accent bg-accent/20 text-accent-text font-bold" : "border-line bg-field text-ink",
              )}
            >
              <span className="text-ink-muted tnum shrink-0 text-[22px] font-medium">{formatTimeWib(a.solvedAt)}</span>
              <span className="min-w-0 flex-1 break-words">{activityLine(a)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
