"use client";

import { Megaphone, Snowflake } from "lucide-react";
import { useMemo } from "react";
import { ScaledStage } from "@/components/display/scaled-stage";
import { useSecondsSince } from "@/components/ctf/ctf-timer";
import { BrandMark } from "@/components/shell/brand-mark";
import { fetchCtfDisplay, type CtfDisplayData } from "@/lib/ctf/data";
import {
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
/** Area baris papan skor (px di panggung 1920×1080) dan batas tinggi baris. */
const BOARD_H = 600;
const MAX_CARD_H = 80;
const MIN_CARD_H = 40;
const GAP = 6;
const FEED_MAX = 6;

/** Warna badge menurut POSISI: 1 kuning, 2 biru muda, 3 oranye, sisanya abu (DESIGN.md §6). */
const BADGE = ["bg-accent-2", "bg-brand-light", "bg-accent"] as const;

/**
 * Layar publik CTF `/display/ctf` (peran display; hanya baca): papan skor semua tim berbentuk tabel yang bergeser halus saat
 * urutan berubah, strip fase dengan sisa waktu, feed "Solve terbaru" bergaris waktu (First Blood diberi penanda), dan
 * pengumuman terbaru. Papan skor dan feed mengikuti pembekuan panitia, jadi layar ini hanya menandainya. Terang (latar
 * `--page`, kartu putih) sesuai DESIGN.md; tanpa gaya terminal.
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
      <div className="flex h-full flex-col px-[80px] py-[44px]">
        <Top clock={data?.clock ?? null} receivedAt={updatedAt} />

        {data === null ? (
          <p className="text-ink-muted mt-24 text-center text-[40px] font-medium">Memuat papan skor…</p>
        ) : data.clock.state === "setup" ? (
          <Waiting />
        ) : (
          <div className="mt-8 grid min-h-0 flex-1 grid-cols-[1.45fr_1fr] gap-[56px]">
            <Board rows={data.leaderboard} finished={data.clock.state === "finished"} />
            <Feed items={data.activity} frozen={data.clock.frozen} />
          </div>
        )}

        <footer className="mt-5 flex shrink-0 items-center gap-6">
          {data && data.announcements[0] ? (
            <p className="bg-card rounded-control border-line-strong text-ink flex min-w-0 flex-1 items-center gap-4 border px-6 py-3 text-[30px]">
              <Megaphone aria-hidden className="text-brand-text size-8 shrink-0" />
              <span className="text-brand-text shrink-0 font-bold">Pengumuman</span>
              <span className="min-w-0 truncate">{data.announcements[0].body}</span>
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

/** Kepala: merek, penanda keadaan, sisa waktu besar, dan (setelah dimulai) strip fase. Satu detak jam untuk keduanya. */
function Top({ clock, receivedAt }: { clock: CtfClock | null; receivedAt: number }) {
  const since = useSecondsSince(receivedAt);
  const remaining = clock ? liveRemaining(clock, since) : 0;
  const flag = !clock
    ? null
    : clock.state === "paused"
      ? "Dijeda"
      : clock.state === "finished"
        ? "Selesai"
        : null;
  return (
    <>
      <header className="flex shrink-0 items-center gap-6">
        <BrandMark className="h-14" />
        <p className="text-ink text-[36px] font-bold">Classmeet CTF</p>
        {clock ? (
          <div className="ml-auto flex items-center gap-6" role="timer" aria-label="Sisa waktu kompetisi">
            {flag ? (
              <span
                className={cn(
                  "rounded-control border-line-strong border px-5 py-2 text-[28px] font-bold",
                  clock.state === "finished" ? "bg-ok/16 text-ok-text" : "bg-accent/20 text-accent-text",
                )}
              >
                {flag}
              </span>
            ) : null}
            {clock.frozen && clock.state !== "setup" ? (
              <span className="rounded-control border-line-strong bg-accent/20 text-accent-text flex items-center gap-3 border px-5 py-2 text-[28px] font-bold">
                <Snowflake aria-hidden className="size-7" />
                Papan skor dibekukan
              </span>
            ) : null}
            <span className="flex flex-col items-end leading-none">
              <span className="text-ink-muted text-[22px] font-semibold">Sisa waktu</span>
              <span className="text-ink tnum text-[72px] font-bold">
                {formatClock(clock.state === "setup" ? clock.totalSec : remaining)}
              </span>
            </span>
          </div>
        ) : null}
      </header>
      {clock && clock.state !== "setup" ? <PhaseStrip clock={clock} since={since} /> : null}
    </>
  );
}

/** Empat (atau berapa pun) fase berderet sebanding durasinya: lewat = terisi, berjalan = tebal dengan sisa waktu, nanti = polos. */
function PhaseStrip({ clock, since }: { clock: CtfClock; since: number }) {
  const elapsed = Math.max(0, clock.totalSec - liveRemaining(clock, since));
  const phaseLeft = livePhaseRemaining(clock, since);
  return (
    <ol aria-label="Fase kompetisi" className="mt-5 flex shrink-0 gap-3">
      {clock.phases.map((p) => {
        const start = p.startsSec;
        const len = Math.max(1, p.durationMin * 60);
        const current = clock.state !== "finished" && clock.phase?.id === p.id;
        const past = clock.state === "finished" || elapsed >= start + len;
        const fill = past ? 1 : current ? Math.min(1, Math.max(0, (elapsed - start) / len)) : 0;
        return (
          <li
            key={p.id}
            aria-current={current ? "step" : undefined}
            style={{ flex: `${p.durationMin} 1 0` }}
            className={cn(
              "rounded-control relative flex min-w-0 items-baseline gap-3 overflow-hidden border px-5 pt-2 pb-3.5 text-[24px]",
              current
                ? "border-brand-text bg-card text-ink border-2 font-bold"
                : "border-line bg-card text-ink-muted font-medium",
            )}
          >
            <span className="truncate">{p.name}</span>
            {current && phaseLeft !== null ? (
              <span className="text-brand-text tnum shrink-0 font-bold">{formatClock(phaseLeft)} lagi</span>
            ) : null}
            <span aria-hidden className="bg-tint absolute inset-x-0 bottom-0 h-[6px]">
              <span className="bg-brand-text block h-full" style={{ width: `${fill * 100}%` }} />
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Waiting() {
  return (
    <div
      role="status"
      aria-label="CTF belum dimulai"
      className="flex flex-1 flex-col items-center justify-center gap-[40px]"
    >
      <p className="text-ink text-center text-[160px] leading-[1.02] font-extrabold text-balance">
        CTF belum dimulai
      </p>
      <div className="text-ink-muted flex items-center gap-[28px]">
        <span
          aria-hidden
          className="border-line-strong border-t-primary size-[56px] animate-spin rounded-full border-[7px] motion-reduce:animate-none"
        />
        <p className="text-[48px] font-medium">Menunggu panitia memulai</p>
      </div>
    </div>
  );
}

function Board({ rows, finished }: { rows: LeaderRow[]; finished: boolean }) {
  if (rows.length === 0) {
    return (
      <p className="text-ink-muted mt-24 text-center text-[40px] font-medium">Belum ada tim terdaftar.</p>
    );
  }
  const cardH = Math.max(
    MIN_CARD_H,
    Math.min(MAX_CARD_H, Math.floor((BOARD_H - (rows.length - 1) * GAP) / rows.length)),
  );
  const height = rows.length * cardH + (rows.length - 1) * GAP;
  // Urutan DOM stabil (menurut id tim) supaya transisi translateY berjalan; posisi diatur lewat transform.
  const stable = [...rows].sort((a, b) => a.teamId.localeCompare(b.teamId));
  const big = cardH >= 64;
  return (
    <section aria-label="Papan skor" className="flex min-w-0 flex-col">
      <h2 aria-hidden className="text-ink text-[32px] font-bold">
        Papan skor
      </h2>
      {/* Kepala kolom: lebar kolom angka sama dengan baris di bawahnya supaya sejajar. */}
      <div
        aria-hidden
        className="text-ink-muted mt-3 mb-2 flex items-center gap-6 pr-8 pl-4 text-[22px] font-semibold"
      >
        <span className={cn("shrink-0 text-center", big ? "w-[84px]" : "w-[64px]")}>#</span>
        <span className="min-w-0 flex-1">Tim</span>
        <span className="w-[170px] text-right">Selesai</span>
        <span className="w-[190px] text-right">Skor</span>
      </div>
      <ol aria-hidden className="relative" style={{ height }}>
        {stable.map((r) => {
          const index = rows.indexOf(r);
          return (
            <li
              key={r.teamId}
              className={cn(
                "board-card shadow-card rounded-panel absolute inset-x-0 flex items-center gap-6 border pr-8 pl-4",
                r.rank === 1 ? "border-accent-2 bg-accent-2/20" : "border-line bg-card",
                finished && r.rank === 1 && "border-accent border-4",
              )}
              style={{ height: cardH, transform: `translateY(${index * (cardH + GAP)}px)` }}
            >
              <span
                className={cn(
                  "text-ink-on-accent rounded-control tnum grid shrink-0 place-items-center font-bold",
                  big ? "h-[56px] w-[84px] text-[34px]" : "h-[30px] w-[64px] text-[22px]",
                  BADGE[r.rank - 1] ?? "bg-rank-gray",
                )}
              >
                {String(r.rank).padStart(2, "0")}
              </span>
              <span
                className={cn(
                  "text-ink min-w-0 flex-1 truncate font-bold",
                  big ? "text-[38px]" : "text-[26px]",
                )}
              >
                {r.name}
              </span>
              <span
                className={cn(
                  "text-ink-muted tnum w-[170px] text-right font-medium",
                  big ? "text-[28px]" : "text-[22px]",
                )}
              >
                {r.solved} soal
              </span>
              <span
                className={cn(
                  "text-ink tnum w-[190px] text-right font-bold",
                  big ? "text-[52px]" : "text-[34px]",
                )}
              >
                {r.score}
              </span>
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

/** Feed bergaris waktu: jam (WIB) di kiri, titik di garis, kartu tim dan challenge di kanan. First Blood diberi chip. */
function Feed({ items, frozen }: { items: ActivityItem[]; frozen: boolean }) {
  const shown = items.slice(0, FEED_MAX);
  return (
    <section aria-label="Solve terbaru" className="flex min-h-0 min-w-0 flex-col gap-3 overflow-hidden">
      <h2 aria-hidden className="text-ink text-[32px] font-bold">
        Solve terbaru
      </h2>
      {frozen ? (
        <p
          role="status"
          className="rounded-control bg-accent/20 text-accent-text w-fit px-4 py-2 text-[24px] font-bold"
        >
          Solve baru disembunyikan sampai pengumuman
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-ink-muted text-[32px] font-medium">Belum ada solve.</p>
      ) : (
        <ol className="relative flex flex-col gap-[10px]">
          <span aria-hidden className="bg-line-strong absolute top-4 bottom-4 left-[126px] w-[3px]" />
          {shown.map((a) => (
            <li key={a.key} className="board-card flex items-center gap-4">
              <span className="text-ink-muted tnum w-[104px] shrink-0 text-right text-[24px] font-medium">
                {formatTimeWib(a.solvedAt)}
              </span>
              <span
                aria-hidden
                className={cn(
                  "z-10 size-[16px] shrink-0 rounded-full border-[3px]",
                  a.firstBlood ? "border-accent bg-accent" : "border-brand-text bg-page",
                )}
              />
              <div
                className={cn(
                  "rounded-control flex min-w-0 flex-1 items-center gap-4 border px-5 py-2.5",
                  a.firstBlood ? "border-accent bg-accent/20" : "border-line bg-card",
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-3">
                    <p className="text-ink min-w-0 truncate text-[28px] leading-tight font-bold">{a.team}</p>
                    {a.firstBlood ? (
                      <span className="rounded-control bg-accent text-ink-on-accent shrink-0 px-3 py-0.5 text-[20px] font-bold">
                        FIRST BLOOD
                      </span>
                    ) : null}
                  </div>
                  <p className="text-ink-muted truncate text-[23px] leading-tight">
                    menyelesaikan {a.challenge}
                  </p>
                </div>
                <span className="text-ink tnum shrink-0 text-[30px] font-bold">+{a.pointsAwarded}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
