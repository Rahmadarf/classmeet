"use client";

import { Megaphone, Snowflake } from "lucide-react";
import { useMemo } from "react";
import { BigTitle, DOWN, DisplayStage, GLASS, LIME, LogoPill } from "@/components/display/display-stage";
import { useSecondsSince } from "@/components/ctf/ctf-timer";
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
const ORANGE = "#fa9f1f";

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
    <DisplayStage>
      <Top clock={data?.clock ?? null} receivedAt={updatedAt} />

      {data === null ? (
        <p className="absolute inset-x-0 top-[420px] text-center text-[40px] font-medium">
          Memuat papan skor…
        </p>
      ) : data.clock.state === "setup" ? (
        <Waiting />
      ) : (
        <>
          <Board rows={data.leaderboard} finished={data.clock.state === "finished"} />
          <Feed items={data.activity} frozen={data.clock.frozen} />
        </>
      )}

      <footer
        className="absolute flex items-center gap-6"
        style={{ left: 40, width: 1840, top: 1000, height: 56 }}
      >
        {data && data.announcements[0] ? (
          <p
            className={cn(
              "flex min-w-0 flex-1 items-center gap-4 rounded-[16px] px-6 py-2 text-[28px]",
              GLASS,
            )}
          >
            <Megaphone aria-hidden className="size-8 shrink-0" style={{ color: LIME }} />
            <span className="shrink-0 font-bold" style={{ color: LIME }}>
              Pengumuman
            </span>
            <span className="min-w-0 truncate">{data.announcements[0].body}</span>
          </p>
        ) : (
          <span className="flex-1" />
        )}
        {stale ? (
          <span role="status" className="shrink-0 text-[22px] font-semibold" style={{ color: DOWN }}>
            Terputus, mencoba menyambung kembali…
          </span>
        ) : null}
      </footer>
    </DisplayStage>
  );
}

/** Kepala: lambang, judul besar, penanda keadaan, sisa waktu, dan (setelah dimulai) strip fase. Satu detak jam untuk keduanya. */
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
      <LogoPill />
      <BigTitle size={110} top={14}>
        CTF
      </BigTitle>
      {clock ? (
        <div
          className="absolute flex items-center gap-5"
          style={{ right: 40, top: 24 }}
          role="timer"
          aria-label="Sisa waktu kompetisi"
        >
          {flag ? (
            <span
              className={cn("rounded-full px-5 py-2 text-[24px] font-bold", GLASS)}
              style={{ color: clock.state === "finished" ? LIME : ORANGE }}
            >
              {flag}
            </span>
          ) : null}
          {clock.frozen && clock.state !== "setup" ? (
            <span
              className={cn("flex items-center gap-3 rounded-full px-5 py-2 text-[24px] font-bold", GLASS)}
              style={{ color: ORANGE }}
            >
              <Snowflake aria-hidden className="size-7" />
              Papan skor dibekukan
            </span>
          ) : null}
          <span className="flex flex-col items-end leading-none">
            <span className="text-[20px] font-semibold opacity-85">Sisa waktu</span>
            <span className="tnum text-[64px] font-bold">
              {formatClock(clock.state === "setup" ? clock.totalSec : remaining)}
            </span>
          </span>
        </div>
      ) : null}
      {clock && clock.state !== "setup" ? <PhaseStrip clock={clock} since={since} /> : null}
    </>
  );
}

/** Empat (atau berapa pun) fase berderet sebanding durasinya: lewat = terisi, berjalan = tebal dengan sisa waktu, nanti = polos. */
function PhaseStrip({ clock, since }: { clock: CtfClock; since: number }) {
  const elapsed = Math.max(0, clock.totalSec - liveRemaining(clock, since));
  const phaseLeft = livePhaseRemaining(clock, since);
  return (
    <ol
      aria-label="Fase kompetisi"
      className="absolute flex gap-3"
      style={{ left: 40, width: 1840, top: 150 }}
    >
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
              "relative flex min-w-0 items-baseline gap-3 overflow-hidden rounded-[16px] px-5 pt-2 pb-3.5 text-[24px]",
              GLASS,
              current ? "border-2 border-[#befe74] font-bold" : "font-medium opacity-80",
            )}
          >
            <span className="truncate">{p.name}</span>
            {current && phaseLeft !== null ? (
              <span className="tnum shrink-0 font-bold" style={{ color: LIME }}>
                {formatClock(phaseLeft)} lagi
              </span>
            ) : null}
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-[6px] bg-white/20">
              <span className="block h-full bg-[#befe74]" style={{ width: `${fill * 100}%` }} />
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
      className="absolute inset-x-0 flex flex-col items-center gap-[40px]"
      style={{ top: 300 }}
    >
      <p className="text-center font-[family-name:var(--font-bebas)] text-[200px] leading-[1.02] text-balance">
        CTF belum dimulai
      </p>
      <div className="flex items-center gap-[28px] opacity-90">
        <span
          aria-hidden
          className="size-[56px] animate-spin rounded-full border-[7px] border-white/30 border-t-[#befe74] motion-reduce:animate-none"
        />
        <p className="text-[48px] font-medium">Menunggu panitia memulai</p>
      </div>
    </div>
  );
}

function Board({ rows, finished }: { rows: LeaderRow[]; finished: boolean }) {
  if (rows.length === 0) {
    return (
      <p className="absolute inset-x-0 top-[420px] text-center text-[40px] font-medium">
        Belum ada tim terdaftar.
      </p>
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
    <section
      aria-label="Papan skor"
      className={cn("absolute flex flex-col rounded-[20px] px-7 pt-6 pb-4", GLASS)}
      style={{ left: 40, top: 240, width: 1090, height: 740 }}
    >
      <h2 aria-hidden className="text-[32px] font-bold">
        Papan skor
      </h2>
      {/* Kepala kolom: lebar kolom angka sama dengan baris di bawahnya supaya sejajar. */}
      <div
        aria-hidden
        className="mt-3 mb-2 flex items-center gap-6 pr-8 pl-4 text-[22px] font-semibold opacity-80"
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
                "board-card absolute inset-x-0 flex items-center gap-6 rounded-[16px] border pr-8 pl-4",
                r.rank === 1 ? "border-[#befe74]/70 bg-[#befe74]/15" : "border-white/20 bg-white/10",
                finished && r.rank === 1 && "border-4 border-[#fa9f1f]",
              )}
              style={{ height: cardH, transform: `translateY(${index * (cardH + GAP)}px)` }}
            >
              <span
                className={cn(
                  "tnum grid shrink-0 place-items-center rounded-[12px] font-bold text-[#0b1437]",
                  big ? "h-[56px] w-[84px] text-[34px]" : "h-[30px] w-[64px] text-[22px]",
                  BADGE[r.rank - 1] ?? "bg-white/20 text-white",
                )}
              >
                {String(r.rank).padStart(2, "0")}
              </span>
              <span className={cn("min-w-0 flex-1 truncate font-bold", big ? "text-[38px]" : "text-[26px]")}>
                {r.name}
              </span>
              <span
                className={cn(
                  "tnum w-[170px] text-right font-medium opacity-80",
                  big ? "text-[28px]" : "text-[22px]",
                )}
              >
                {r.solved} soal
              </span>
              <span
                className={cn("tnum w-[190px] text-right font-bold", big ? "text-[52px]" : "text-[34px]")}
                style={{ color: LIME }}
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
    <section
      aria-label="Solve terbaru"
      className={cn("absolute flex flex-col gap-3 overflow-hidden rounded-[20px] px-7 pt-6 pb-4", GLASS)}
      style={{ left: 1150, top: 240, width: 730, height: 740 }}
    >
      <h2 aria-hidden className="text-[32px] font-bold">
        Solve terbaru
      </h2>
      {frozen ? (
        <p
          role="status"
          className="w-fit rounded-full bg-[#fa9f1f]/25 px-4 py-2 text-[24px] font-bold"
          style={{ color: ORANGE }}
        >
          Solve baru disembunyikan sampai pengumuman
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-[32px] font-medium opacity-85">Belum ada solve.</p>
      ) : (
        <ol className="relative flex flex-col gap-[10px]">
          <span aria-hidden className="absolute top-4 bottom-4 left-[126px] w-[3px] bg-white/30" />
          {shown.map((a) => (
            <li key={a.key} className="board-card flex items-center gap-4">
              <span className="tnum w-[104px] shrink-0 text-right text-[24px] font-medium opacity-80">
                {formatTimeWib(a.solvedAt)}
              </span>
              <span
                aria-hidden
                className={cn(
                  "z-10 size-[16px] shrink-0 rounded-full border-[3px]",
                  a.firstBlood ? "border-[#fa9f1f] bg-[#fa9f1f]" : "border-[#befe74] bg-[#0011fd]",
                )}
              />
              <div
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-4 rounded-[14px] border px-5 py-2.5",
                  a.firstBlood ? "border-[#fa9f1f] bg-[#fa9f1f]/20" : "border-white/20 bg-white/10",
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-3">
                    <p className="min-w-0 truncate text-[28px] leading-tight font-bold">{a.team}</p>
                    {a.firstBlood ? (
                      <span className="shrink-0 rounded-full bg-[#fa9f1f] px-3 py-0.5 text-[20px] font-bold text-[#0b1437]">
                        FIRST BLOOD
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-[23px] leading-tight opacity-80">menyelesaikan {a.challenge}</p>
                </div>
                <span className="tnum shrink-0 text-[30px] font-bold" style={{ color: LIME }}>
                  +{a.pointsAwarded}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
