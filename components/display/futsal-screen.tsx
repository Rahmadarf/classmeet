"use client";

import { WifiOff } from "lucide-react";
import { ScaledStage } from "@/components/display/scaled-stage";
import { Brand } from "@/components/shell/brand";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import {
  groupTitle,
  matchTitle,
  qualifiers,
  type FutsalBoard,
  type FutsalMatch,
  type PlayerCards,
  type StandingGroup,
} from "@/lib/futsal/standings";
import { cn } from "@/lib/utils";
import { CardTally } from "@/components/futsal/card-tally";

// Geometri panggung 1920×1080 (px). Isi berakhir di atas y 920 supaya maskot di pojok kanan bawah tidak menutupinya.
const PAD = 40;
const TOP = 170;
const TABLE_W = 1160;
const RIGHT_X = PAD + TABLE_W + 32;
const RIGHT_W = 1920 - PAD - RIGHT_X;
const BOTTOM = 920;

export const EMPTY_FUTSAL_BOARD: FutsalBoard = { matches: [], groups: [], cards: [] };

/**
 * Layar publik "Klasemen Futsal" (akun `display`): kiri tabel klasemen PER GRUP (A dan B; kolom seperti sheet panitia: Main, Menang, Seri, Kalah, WO, Gol Masuk,
 * Gol Kemasukan, Selisih, Kartu, Poin), kanan pertandingan (live dahulu: skor besar dan kartu) dan pemain terkena kartu. Urutan: poin → selisih gol → kartu
 * tersedikit → lempar koin. Gol live tampil langsung di kartu pertandingan; klasemen berubah saat pertandingan Selesai. Berubah lewat sinyal realtime
 * `futsal` (polling 10 detik cadangan). Tanpa interaksi dan tanpa gulir (panggung diskalakan).
 */
export function FutsalScreen({ initial }: { initial: FutsalBoard | null }) {
  const { data: board, stale } = useFutsalBoard("display-futsal", initial ?? EMPTY_FUTSAL_BOARD);
  return <FutsalView board={board} stale={stale} />;
}

/** Tampilan murni layar futsal (data dari luar); `DisplayRotator` mengambil datanya sendiri supaya tahu kapan layar ini perlu bergilir. */
export function FutsalView({ board, stale }: { board: FutsalBoard; stale: boolean }) {
  const live = board.matches.filter((m) => m.status === "live");
  const recent = board.matches.filter((m) => m.status === "finished").slice(0, 3);
  const next = board.matches.filter((m) => m.status === "scheduled").slice(0, 2);
  // Pertandingan live selalu tampil; sisa ruang diisi hasil terbaru dan jadwal berikutnya. Maksimal 5 kartu, atau 3 bila ada kartu pemain
  // (supaya daftar "Kartu pemain" di bawahnya punya ruang).
  const limit = board.cards.length > 0 ? 3 : 5;
  const shown: FutsalMatch[] = [...live, ...next, ...recent].slice(0, Math.max(limit, live.length));

  return (
    <ScaledStage>
      <div className="relative h-full w-full">
        <header
          className="absolute flex items-end justify-between"
          style={{ left: PAD, right: PAD, top: PAD, height: 96 }}
        >
          <div className="flex items-center gap-8">
            <Brand />
            <div className="bg-line h-14 w-px" aria-hidden />
            <div>
              <p className="text-brand-text text-[18px] font-semibold tracking-[0.14em] uppercase">
                Futsal Class Meeting · Fase grup
              </p>
              <h1 className="text-ink text-[52px] leading-[1.05] font-bold tracking-tight">
                Klasemen Futsal
              </h1>
            </div>
          </div>
          <div className="text-ink-muted flex items-center gap-4 pb-1 text-[22px]">
            {stale ? (
              <span role="status" className="text-bad-text flex items-center gap-2 font-semibold">
                <WifiOff className="size-[1.2em]" aria-hidden />
                Terputus, mencoba menyambung kembali…
              </span>
            ) : null}
            <span>
              {live.length > 0
                ? `${live.length} pertandingan berlangsung`
                : "Tidak ada pertandingan berlangsung"}
            </span>
          </div>
        </header>

        <section
          aria-label="Klasemen"
          className="border-line bg-card shadow-card absolute rounded-[20px] border"
          style={{ left: PAD, top: TOP, width: TABLE_W, height: BOTTOM - TOP }}
        >
          <Standings groups={board.groups} />
        </section>

        <section
          aria-label="Pertandingan"
          className="absolute flex flex-col gap-3"
          style={{ left: RIGHT_X, top: TOP, width: RIGHT_W }}
        >
          <h2 className="text-brand-text text-[18px] font-semibold tracking-[0.14em] uppercase">
            Pertandingan
          </h2>
          {shown.length === 0 ? (
            <p className="text-ink-muted text-[26px]">Belum ada pertandingan.</p>
          ) : (
            shown.map((m) => <MatchCardView key={m.id} match={m} compact={shown.length > 3} />)
          )}
        </section>

        <CardsPanel cards={board.cards} hasMatches={shown.length} />
      </div>
    </ScaledStage>
  );
}

// Kolom tabel (px): # | Tim | Main | M | S | K | WO | GM | GK | Selisih | Kartu | Poin
const COLS = "grid-cols-[44px_minmax(0,1fr)_72px_52px_52px_52px_56px_64px_64px_80px_72px_80px]";

function Standings({ groups }: { groups: StandingGroup[] }) {
  const filled = groups.filter((g) => g.rows.length > 0);
  if (filled.length === 0) {
    return (
      <p className="text-ink-muted grid h-full place-items-center text-[34px]">
        Klasemen terisi setelah pertandingan dimulai.
      </p>
    );
  }
  // Tinggi baris menyesuaikan jumlah tim supaya semua grup muat tanpa gulir: sisa tinggi dikurangi judul dan kepala tiap grup.
  const chrome = filled.length * (46 + 38) + 24;
  const totalRows = filled.reduce((n, g) => n + g.rows.length, 0);
  const rowH = Math.max(36, Math.min(68, Math.floor((BOTTOM - TOP - chrome) / totalRows)));
  const text = rowH >= 60 ? "text-[30px]" : rowH >= 48 ? "text-[26px]" : "text-[22px]";
  return (
    <div className="flex h-full flex-col gap-0 px-5 pt-3">
      {filled.map((g) => {
        const q = qualifiers(g.rows);
        return (
          <div key={g.grp ?? "-"} role="group" aria-label={groupTitle(g.grp)} className="flex flex-col">
            <h2 className="text-ink h-[46px] pt-2 text-[26px] font-bold uppercase">{groupTitle(g.grp)}</h2>
            <div
              aria-hidden
              className={cn(
                "text-ink-muted grid h-[38px] items-center gap-x-1.5 px-3 text-[17px] font-semibold tracking-[0.04em] uppercase",
                COLS,
              )}
            >
              <span>#</span>
              <span>Tim</span>
              <span className="text-right">Main</span>
              <span className="text-right">M</span>
              <span className="text-right">S</span>
              <span className="text-right">K</span>
              <span className="text-right">WO</span>
              <span className="text-right">GM</span>
              <span className="text-right">GK</span>
              <span className="text-right">Selisih</span>
              <span className="text-right">Kartu</span>
              <span className="text-right">Poin</span>
            </div>
            <ol className="flex flex-col gap-1" aria-label={`Urutan ${groupTitle(g.grp)}`}>
              {g.rows.map((r, i) => (
                <li
                  key={r.teamId}
                  className={cn(
                    "grid items-center gap-x-1.5 rounded-[14px] px-3 tabular-nums",
                    COLS,
                    text,
                    "bg-field",
                  )}
                  style={{ height: rowH - 4 }}
                >
                  <span
                    className={cn(
                      "grid size-[1.35em] place-items-center rounded-md font-bold",
                      q[i] === "first"
                        ? "bg-accent/35 text-accent-text"
                        : q[i] === "second"
                          ? "bg-ok/30 text-ok-text"
                          : "text-ink-muted",
                    )}
                  >
                    {r.rank}
                  </span>
                  <span className="text-ink truncate font-semibold">{r.name}</span>
                  <span className="text-right">{r.played}</span>
                  <span className="text-right">{r.won}</span>
                  <span className="text-right">{r.drawn}</span>
                  <span className="text-right">{r.lost}</span>
                  <span className="text-right">{r.wo}</span>
                  <span className="text-ink text-right font-semibold">{r.gf}</span>
                  <span className="text-right">{r.ga}</span>
                  <span className="text-right">{r.gd > 0 ? `+${r.gd}` : r.gd}</span>
                  <span className="text-right">{r.fairPlay}</span>
                  <span className="text-ink text-right font-extrabold">{r.points}</span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </div>
  );
}

function MatchCardView({ match, compact }: { match: FutsalMatch; compact: boolean }) {
  const isLive = match.status === "live";
  const yellow = (id: string) => match.cards.filter((c) => c.teamId === id && c.kind === "yellow").length;
  const red = (id: string) => match.cards.filter((c) => c.teamId === id && c.kind === "red").length;
  return (
    <article
      className={cn(
        "bg-card shadow-card rounded-[18px] border px-5",
        compact ? "py-3" : "py-4",
        isLive ? "border-ok-text/50" : "border-line",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-ink-muted truncate text-[18px] font-semibold">
          {matchTitle(match)}
          {match.matchNo ? ` · #${match.matchNo}` : ""}
          {match.status === "scheduled" && match.slot ? ` · ${match.slot}` : ""}
        </p>
        <span
          className={cn(
            "shrink-0 rounded-full px-3 py-0.5 text-[18px] font-semibold",
            isLive ? "bg-ok/16 text-ok-text" : "bg-tint text-ink-muted",
          )}
        >
          {isLive
            ? "LIVE"
            : match.status === "finished"
              ? match.woSide
                ? "Selesai · WO"
                : "Selesai"
              : "Berikutnya"}
        </span>
      </div>
      <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <p
          className={cn(
            "text-ink truncate text-right font-semibold",
            compact ? "text-[24px]" : "text-[28px]",
          )}
        >
          {match.teamA.name}
        </p>
        <p
          className={cn("text-ink font-extrabold tabular-nums", compact ? "text-[44px]" : "text-[56px]")}
          aria-label={`Skor ${match.goalsA} lawan ${match.goalsB}`}
        >
          {match.status === "scheduled" ? "vs" : `${match.goalsA}–${match.goalsB}`}
        </p>
        <p className={cn("text-ink truncate font-semibold", compact ? "text-[24px]" : "text-[28px]")}>
          {match.teamB.name}
        </p>
      </div>
      {match.suspended.length > 0 ? (
        <p className="text-bad-text mt-1 truncate text-center text-[18px] font-semibold">
          Skorsing: {match.suspended.map((p) => p.player).join(", ")}
        </p>
      ) : null}
      {match.cards.length > 0 ? (
        <div className="text-ink-muted mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-[18px]">
          <p className="text-right">
            <CardTally yellow={yellow(match.teamA.id)} red={red(match.teamA.id)} />
          </p>
          <p className="font-semibold">kartu</p>
          <p>
            <CardTally yellow={yellow(match.teamB.id)} red={red(match.teamB.id)} />
          </p>
        </div>
      ) : null}
    </article>
  );
}

/** Pemain terkena kartu (merah dahulu). Ditaruh di bawah daftar pertandingan; jumlah baris menyesuaikan sisa ruang. */
function CardsPanel({ cards, hasMatches }: { cards: PlayerCards[]; hasMatches: number }) {
  if (cards.length === 0) return null;
  // Daftar pertandingan memakai ±(4 kartu × 150) px dari TOP; sisa ruang ke BOTTOM dipakai daftar kartu.
  const used = hasMatches === 0 ? 0 : hasMatches * (hasMatches > 3 ? 138 : 168) + 68 + 24;
  const top = TOP + used;
  const room = Math.max(0, BOTTOM - top - 44);
  const rows = Math.min(cards.length, Math.floor(room / 52));
  if (rows <= 0) return null;
  return (
    <section
      aria-label="Pemain terkena kartu"
      className="absolute"
      style={{ left: RIGHT_X, top, width: RIGHT_W }}
    >
      <h2 className="text-brand-text mb-2 text-[18px] font-semibold tracking-[0.14em] uppercase">
        Kartu pemain
      </h2>
      <ul className="flex flex-col gap-1.5">
        {cards.slice(0, rows).map((c) => (
          <li
            key={c.memberId}
            className="bg-field flex items-center gap-3 rounded-[12px] px-4"
            style={{ height: 46 }}
          >
            <span className="text-ink min-w-0 flex-1 truncate text-[24px] font-semibold">{c.player}</span>
            <span className="text-ink-muted max-w-[160px] truncate text-[18px]">{c.teamName}</span>
            <CardTally
              yellow={c.yellow}
              red={c.red}
              className="text-ink text-[22px] font-bold tabular-nums"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
