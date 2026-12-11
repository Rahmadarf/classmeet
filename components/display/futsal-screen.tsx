"use client";

import { useEffect, useState, type ReactNode } from "react";
import { WifiOff } from "lucide-react";
import { BigTitle, DisplayStage, GLASS } from "@/components/display/display-stage";
import { CardTally } from "@/components/futsal/card-tally";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { buildBracket, type BracketBox } from "@/lib/futsal/bracket";
import {
  matchTitle,
  type FutsalBoard,
  type FutsalMatch,
  type RankedStanding,
  type StandingGroup,
} from "@/lib/futsal/standings";
import { cn } from "@/lib/utils";

export const EMPTY_FUTSAL_BOARD: FutsalBoard = { matches: [], groups: [], cards: [] };

/** Lama tiap layar futsal (Klasemen, Bracket, Pertandingan) tampil bergantian, dalam detik. */
export const FUTSAL_SLIDE_S = 10;

type Slide = "klasemen" | "bracket" | "pertandingan";

/** Layar yang bergilir: Klasemen dan Bracket selalu ada; Pertandingan (skor live, jadwal, hasil) hanya bila ada pertandingan. */
function slidesFor(board: FutsalBoard): Slide[] {
  return board.matches.length > 0 ? ["klasemen", "bracket", "pertandingan"] : ["klasemen", "bracket"];
}

/** Jumlah layar futsal yang bergilir; `DisplayRotator` mengalikannya dengan `FUTSAL_SLIDE_S` untuk lama tampil layar futsal. */
export const futsalSlideCount = (board: FutsalBoard): number => slidesFor(board).length;

/**
 * Layar publik futsal (akun `display`), desain Figma "/display/futsal": tiga layar bergilir di atas satu latar (biru, pita hijau/pink, bentuk arsir yang bergerak pelan):
 * Klasemen per grup (No, Nama Tim, Match, Menang, Seri, Kalah, Jumlah Gol), Bracket (semifinal silang, final, juara 3), dan Pertandingan (skor live, berikutnya, hasil).
 * Urutan klasemen tetap poin → selisih gol → kartu tersedikit → lempar koin (kolom Jumlah Gol = selisih gol). Berubah lewat sinyal realtime `futsal`
 * (polling 10 detik cadangan). Tanpa interaksi dan tanpa gulir (panggung diskalakan).
 */
export function FutsalScreen({ initial }: { initial: FutsalBoard | null }) {
  const { data: board, stale } = useFutsalBoard("display-futsal", initial ?? EMPTY_FUTSAL_BOARD);
  return <FutsalView board={board} stale={stale} />;
}

/**
 * Tampilan murni layar futsal (data dari luar); `DisplayRotator` mengambil datanya sendiri supaya tahu kapan layar ini perlu bergilir dan mengisi `active`
 * (layar mulai dari Klasemen setiap kali menjadi aktif; tidak aktif = pergantian layar berhenti).
 */
export function FutsalView({
  board,
  stale,
  active = true,
}: {
  board: FutsalBoard;
  stale: boolean;
  active?: boolean;
}) {
  const slides = slidesFor(board);
  // cur = layar tampil, prev = layar yang baru keluar (null = belum pernah berganti sejak aktif: tampil diam tanpa gerak masuk).
  const [cycle, setCycle] = useState<{ cur: number; prev: number | null }>({ cur: 0, prev: null });
  const [wasActive, setWasActive] = useState(active);
  // Setiap kali layar futsal menjadi aktif, mulai lagi dari Klasemen (disesuaikan saat render, bukan di efek).
  if (wasActive !== active) {
    setWasActive(active);
    if (active) setCycle({ cur: 0, prev: null });
  }
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(
      () => setCycle((c) => ({ cur: c.cur + 1, prev: c.cur })),
      FUTSAL_SLIDE_S * 1000,
    );
    return () => window.clearInterval(id);
  }, [active]);
  const n = slides.length;
  const cur = cycle.cur % n;
  const prev = cycle.prev === null ? null : cycle.prev % n;
  // Keadaan tiap layar: masuk (geser dari kanan), keluar (geser ke kiri), diam (layar pertama), atau disimpan (tidak dirender di tampilan).
  const stateOf = (i: number): SlideState =>
    i === cur ? (prev === null ? "still" : "in") : i === prev ? "out" : "parked";

  return (
    <DisplayStage>
      {/* Isi layar dipotong di tepi panggung supaya layar yang sedang bergeser tidak tampak di pinggiran. */}
      <div className="absolute inset-0 overflow-hidden">
        <SlideLayer state={stateOf(slides.indexOf("klasemen"))}>
          <KlasemenSlide groups={board.groups} />
        </SlideLayer>
        <SlideLayer state={stateOf(slides.indexOf("bracket"))}>
          <BracketSlide board={board} />
        </SlideLayer>
        {slides.includes("pertandingan") ? (
          <SlideLayer state={stateOf(slides.indexOf("pertandingan"))}>
            <PertandinganSlide matches={board.matches} />
          </SlideLayer>
        ) : null}
      </div>
      {stale ? (
        <span
          role="status"
          className="absolute top-6 right-6 flex items-center gap-3 rounded-full bg-black/60 px-6 py-3 text-[24px] font-semibold backdrop-blur-md"
        >
          <WifiOff className="size-[1.2em]" aria-hidden />
          Terputus, mencoba menyambung kembali…
        </span>
      ) : null}
    </DisplayStage>
  );
}

type SlideState = "still" | "in" | "out" | "parked";

/** Satu layar: bergeser masuk/keluar (kelas `futsal-slide-*` di globals.css). `parked` = tidak ditampilkan; mulai dari awal lagi saat jadi `in`. */
function SlideLayer({ state, children }: { state: SlideState; children: ReactNode }) {
  const visible = state === "still" || state === "in";
  return (
    <div
      className={cn(
        "absolute inset-0",
        state === "in" && "futsal-slide-in",
        state === "out" && "futsal-slide-out",
        state === "parked" && "hidden",
      )}
      aria-hidden={!visible}
      inert={!visible}
    >
      {children}
    </div>
  );
}

// ───────────────────────── Klasemen ─────────────────────────

const PANEL_W = 1641.419;
const ROW_H = 53.78;
const ROW_GAP = 24.927;
const COL_W = 116.846;
const COL_GAP = 12.464;
const HEADERS = ["Match", "Menang", "Seri", "Kalah", "Jumlah Gol"] as const;

/** Tinggi satu panel grup (px) menurut jumlah tim: padding 32 + kepala 49.854 + jarak 18 + baris. */
const panelHeight = (teams: number) => 32 + 49.854 + 18 + teams * ROW_H + (teams - 1) * ROW_GAP;

function KlasemenSlide({ groups }: { groups: StandingGroup[] }) {
  const filled = groups.filter((g) => g.rows.length > 0);
  if (filled.length === 0) {
    return (
      <div
        className={cn(
          "absolute top-1/2 left-1/2 grid h-[300px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-[20px]",
          GLASS,
        )}
        style={{ width: PANEL_W }}
      >
        <p className="text-[40px] font-medium">Klasemen terisi setelah tim dimasukkan ke grup.</p>
      </div>
    );
  }
  // Dua grup lima tim pas dengan desain (skala 1); grup/tim lebih banyak diperkecil bersama supaya semuanya muat di 1080 px.
  const gap = 23;
  const total = filled.reduce((n, g) => n + panelHeight(g.rows.length), 0) + gap * (filled.length - 1);
  const scale = Math.min(1, 960 / total);
  return (
    <div
      className="absolute top-1/2 left-1/2 flex flex-col"
      style={{ width: PANEL_W, gap, transform: `translate(-50%, -50%) scale(${scale})` }}
    >
      {filled.map((g) => (
        <GroupPanel key={g.grp ?? "-"} group={g} />
      ))}
    </div>
  );
}

function GroupPanel({ group }: { group: StandingGroup }) {
  const title = group.grp === null ? "Klasemen" : `Klasemen Grup ${group.grp}`;
  return (
    <section
      aria-label={title}
      className={cn("flex flex-col gap-[18px] rounded-[20px] px-[10px] py-[16px]", GLASS)}
    >
      <div
        aria-hidden
        className="flex items-center justify-between px-[16.5px] text-[24.927px] leading-normal"
      >
        <div className="flex items-center font-semibold">
          <span className="w-[60px]">No</span>
          <span style={{ width: 484.52 }}>Nama Tim</span>
        </div>
        <div className="flex items-center text-center font-bold" style={{ gap: COL_GAP }}>
          {HEADERS.map((h) => (
            <span key={h} style={{ width: COL_W }}>
              {h}
            </span>
          ))}
        </div>
      </div>
      <ol className="flex flex-col" style={{ gap: ROW_GAP }}>
        {group.rows.map((r, i) => (
          <StandingRowView key={r.teamId} row={r} no={i + 1} showGroup={group.grp !== null} />
        ))}
      </ol>
    </section>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** `no` = nomor urut baris (1, 2, 3, ...): tim yang seri sempurna (mis. semua 0 sebelum bermain) tidak boleh sama-sama bernomor 1. */
function StandingRowView({ row, no, showGroup }: { row: RankedStanding; no: number; showGroup: boolean }) {
  // Kalah = kalah biasa + kalah WO, supaya Match = Menang + Seri + Kalah (kolom WO tidak ada di desain).
  const cells = [row.played, row.won, row.drawn, row.lost + row.wo, signed(row.gd)];
  return (
    <li className="relative tabular-nums" style={{ height: ROW_H }}>
      <div className="flex h-[40px] items-center">
        <span className="w-[60px] pl-[20px] text-[24.927px] font-medium">{no}</span>
        <div className="flex flex-1 items-center justify-between px-[15.579px]">
          <div className="flex items-center gap-[15.024px]" style={{ width: 484.5 }}>
            <span className="min-w-0 truncate text-[37.391px] leading-normal font-medium">{row.name}</span>
            {showGroup && row.grp ? (
              <span className="shrink-0 text-[24.038px] leading-normal">Grup {row.grp}</span>
            ) : null}
          </div>
          <div className="flex items-center text-center text-[24.927px]" style={{ gap: COL_GAP }}>
            {cells.map((c, i) => (
              <span key={i} style={{ width: COL_W }}>
                {c}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden className="absolute right-0 bottom-0 left-[60px] h-[1.56px] bg-white/70" />
    </li>
  );
}

// ───────────────────────── Bracket ─────────────────────────

// Pusat tiap kotak (x, y) dan lebarnya, dari Figma (panggung 1920×1080). Tinggi kotak 103.
const BOX_H = 103;
const SEMI_W = 523;
const MID_W = 364;

function BracketSlide({ board }: { board: FutsalBoard }) {
  const b = buildBracket(board.matches, board.groups);
  return (
    <>
      <BigTitle size={324.684} top={53}>
        BRACKET
      </BigTitle>
      <BracketBoxView box={b.semi1[0]} x={323.5} y={588.5} w={SEMI_W} />
      <BracketBoxView box={b.semi1[1]} x={323.5} y={706.5} w={SEMI_W} />
      <BracketBoxView box={b.semi2[0]} x={1596.5} y={589.5} w={SEMI_W} />
      <BracketBoxView box={b.semi2[1]} x={1596.5} y={707.5} w={SEMI_W} />
      <BracketBoxView box={b.finalAway} x={960} y={536.5} w={MID_W} />
      <BracketBoxView box={b.finalHome} x={960} y={664.5} w={MID_W} />
      <BracketBoxView box={b.thirdHome} x={764} y={878.5} w={MID_W} />
      <BracketBoxView box={b.thirdAway} x={1156} y={879.5} w={MID_W} />
    </>
  );
}

function BracketBoxView({ box, x, y, w }: { box: BracketBox; x: number; y: number; w: number }) {
  return (
    <div
      className="absolute flex items-center justify-center border-[0.86px] border-black bg-black/40 px-[17.199px] backdrop-blur-[137px]"
      style={{ left: x - w / 2, top: y - BOX_H / 2, width: w, height: BOX_H }}
    >
      <p className="min-w-0 truncate text-[42.872px] leading-normal font-semibold" title={box.text}>
        {box.text}
      </p>
    </div>
  );
}

// ───────────────────────── Pertandingan ─────────────────────────

/** Pertandingan live selalu tampil; sisa tempat (maksimal 5 baris) diisi jadwal berikutnya lalu hasil terbaru. */
function pickMatches(all: FutsalMatch[]): FutsalMatch[] {
  const live = all.filter((m) => m.status === "live");
  const next = all.filter((m) => m.status === "scheduled").slice(0, 2);
  const recent = all.filter((m) => m.status === "finished").slice(0, 3);
  return [...live, ...next, ...recent].slice(0, Math.max(5, live.length));
}

function PertandinganSlide({ matches }: { matches: FutsalMatch[] }) {
  const shown = pickMatches(matches);
  return (
    <>
      <BigTitle size={150} top={30}>
        PERTANDINGAN
      </BigTitle>
      <section
        aria-label="Pertandingan"
        className={cn(
          "absolute left-1/2 flex -translate-x-1/2 flex-col rounded-[20px] px-[10px] py-[16px]",
          GLASS,
        )}
        style={{ top: 250, width: PANEL_W }}
      >
        <ul className="flex flex-col">
          {shown.map((m, i) => (
            <MatchRowView key={m.id} match={m} last={i === shown.length - 1} />
          ))}
        </ul>
      </section>
    </>
  );
}

function MatchRowView({ match, last }: { match: FutsalMatch; last: boolean }) {
  const live = match.status === "live";
  const yellow = (id: string) => match.cards.filter((c) => c.teamId === id && c.kind === "yellow").length;
  const red = (id: string) => match.cards.filter((c) => c.teamId === id && c.kind === "red").length;
  const status = live
    ? "LIVE"
    : match.status === "finished"
      ? match.woSide
        ? "Selesai · WO"
        : "Selesai"
      : "Berikutnya";
  const meta = [
    matchTitle(match),
    match.matchNo ? `#${match.matchNo}` : null,
    match.status === "scheduled" ? match.slot : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="relative flex h-[132px] items-center gap-6 px-[16.5px] tabular-nums">
      <div className="flex w-[340px] shrink-0 flex-col items-start gap-1">
        <span
          className={cn(
            "rounded-full px-4 py-0.5 text-[24px] font-bold",
            live ? "bg-[#befe74] text-[#0011fd]" : "bg-white/15",
          )}
        >
          {status}
        </span>
        <span className="max-w-full text-[22px] leading-tight opacity-80">{meta}</span>
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_200px_minmax(0,1fr)] items-center gap-4">
        <div className="min-w-0 text-right">
          <p className="truncate text-[40px] leading-normal font-medium">{match.teamA.name}</p>
          <CardTally
            yellow={yellow(match.teamA.id)}
            red={red(match.teamA.id)}
            className={cn("text-[22px]", match.cards.length === 0 && "hidden")}
          />
        </div>
        <p
          className="text-center text-[64px] leading-none font-bold"
          aria-label={`Skor ${match.goalsA} lawan ${match.goalsB}`}
        >
          {match.status === "scheduled" ? "vs" : `${match.goalsA}–${match.goalsB}`}
        </p>
        <div className="min-w-0">
          <p className="truncate text-[40px] leading-normal font-medium">{match.teamB.name}</p>
          <CardTally
            yellow={yellow(match.teamB.id)}
            red={red(match.teamB.id)}
            className={cn("text-[22px]", match.cards.length === 0 && "hidden")}
          />
        </div>
      </div>
      {last ? null : <div aria-hidden className="absolute right-0 bottom-0 left-0 h-[1.56px] bg-white/70" />}
    </li>
  );
}
