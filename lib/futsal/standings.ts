import type { Json } from "@/lib/supabase/database.types";

/**
 * Klasemen futsal (scripts/sql/futsal.sql + futsal-groups.sql). Database menghitung agregat (main, menang, seri, kalah, WO, gol, poin, kartu); modul ini
 * murni (tanpa jaringan): memetakan jsonb ke camelCase dan MENGURUTKAN klasemen per grup. Aturan urutan (satu-satunya tempat; juknis panitia): poin ->
 * selisih gol (gol masuk dikurangi gol kemasukan; "Jumlah Gol" di bracket panitia) -> kartu tersedikit (fair play) -> urutan lempar koin -> nama.
 * Poin = menang 3 + seri 1 - WO 1 (kekalahan WO bernilai -1, bukan 0). Kartu TIDAK mempengaruhi poin (aturan 6 Des); kartu hanya masuk penentu peringkat ketiga (jumlah kartu).
 * Kartu: kuning kedua pemain yang sama otomatis menjadi merah; merah = skorsing 1 pertandingan berikutnya tim; pemutihan di final (lihat futsal-groups.sql).
 */

export const POINTS_WIN = 3;
export const POINTS_DRAW = 1;
/** Kekalahan WO/surrender: poin -1 (bukan 0). */
export const POINTS_WO = -1;
/** Nilai kartu untuk penentu peringkat: tiap kartu dihitung 1, merah juga 1 (jumlah kartu; makin sedikit makin baik). */
export const FAIR_PLAY_YELLOW = 1;
export const FAIR_PLAY_RED = 1;

export type MatchStatus = "scheduled" | "live" | "finished";
export type MatchPhase = "group" | "semifinal" | "third" | "final";
export const PHASE_LABEL: Record<MatchPhase, string> = {
  group: "Fase grup",
  semifinal: "Semifinal",
  third: "Perebutan Juara 3",
  final: "Final",
};
export type MatchResult = "a" | "draw" | "b";
export type CardKind = "yellow" | "red";

export type TeamRef = { id: string; name: string };

/** Tim untuk pemilih lawan: nama + grupnya (null bila belum masuk grup). */
export type TeamOption = TeamRef & { grp: string | null };

export type MatchCard = {
  id: number;
  teamId: string;
  memberId: number;
  player: string;
  kind: CardKind;
  /** Merah yang berasal dari kuning kedua pemain yang sama (sanksi uang kuning kedua Rp350.000, bukan merah langsung). */
  secondYellow: boolean;
};

/** Pemain yang skorsing (kena merah di pertandingan sebelumnya timnya) di sebuah pertandingan. */
export type SuspendedPlayer = { memberId: number; player: string; teamId: string };

export type FutsalMatch = {
  id: string;
  label: string | null;
  status: MatchStatus;
  phase: MatchPhase;
  /** Grup (mis. "A") untuk pertandingan fase grup; null di tahap lain atau pertandingan tanpa grup. */
  grp: string | null;
  /** Nomor pertandingan di jadwal (kolom "Match" di sheet); null bila dibuat manual. */
  matchNo: number | null;
  /** Jam sesi dari jadwal, mis. "06.30 - 06.42". */
  slot: string | null;
  /** Tim yang WO ("a" atau "b"); null = tidak ada WO. */
  woSide: "a" | "b" | null;
  /** Pemain skorsing di pertandingan ini (terjadwal/live; kosong untuk pertandingan selesai dan final karena pemutihan). */
  suspended: SuspendedPlayer[];
  teamA: TeamRef;
  teamB: TeamRef;
  goalsA: number;
  goalsB: number;
  kickoffAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  cards: MatchCard[];
};

export type StandingRow = {
  teamId: string;
  name: string;
  /** Grup ("A", "B"); null bila tim belum masuk grup. */
  grp: string | null;
  /** Urutan hasil lempar koin (kecil = lebih baik); null = belum diundi. */
  coinOrder: number | null;
  played: number;
  won: number;
  drawn: number;
  /** Kekalahan biasa; kekalahan WO dihitung di `wo`. */
  lost: number;
  wo: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  yellow: number;
  red: number;
  fairPlay: number;
};

export type RankedStanding = StandingRow & { rank: number };

/** Satu tabel klasemen (satu grup). */
export type StandingGroup = { grp: string | null; rows: RankedStanding[] };

/** Kartu per pemain (semua pertandingan). */
export type PlayerCards = {
  memberId: number;
  player: string;
  teamId: string;
  teamName: string;
  yellow: number;
  red: number;
};

/**
 * Pemain di daftar pilih kartu (`futsal_roster`). `suspended` = skorsing di pertandingan yang dipilih; `yellows` = kuning yang sudah dimiliki dalam hitungan
 * "sebelum final" atau "final" (pemutihan), jadi `yellows >= 1` berarti kuning berikutnya otomatis menjadi merah.
 */
export type RosterPlayer = { id: number; name: string; isCaptain: boolean; suspended: boolean; yellows: number };

export type FutsalBoard = {
  matches: FutsalMatch[];
  /** Klasemen per grup (A, B, ...; tim tanpa grup di tabel terakhir). */
  groups: StandingGroup[];
  cards: PlayerCards[];
};

export const fairPlay = (yellow: number, red: number): number => yellow * FAIR_PLAY_YELLOW + red * FAIR_PLAY_RED;

/** Hasil yang sesuai dengan skor; dipakai sebagai pilihan awal tombol hasil dan sama dengan aturan di database (`result_mismatch`). */
export function resultFromScore(goalsA: number, goalsB: number): MatchResult {
  return goalsA > goalsB ? "a" : goalsA < goalsB ? "b" : "draw";
}

export function pointsFor(result: MatchResult, side: "a" | "b"): number {
  if (result === "draw") return POINTS_DRAW;
  return result === side ? POINTS_WIN : 0;
}

const coinKey = (n: number | null) => n ?? Number.MAX_SAFE_INTEGER;

/**
 * Urutkan satu tabel klasemen dan beri peringkat: poin, selisih gol, fair play (lebih kecil lebih baik), urutan lempar koin (kecil dahulu, kosong
 * terakhir), lalu nama. Tim yang sama persis pada keempat penentu (belum diundi koin) berbagi peringkat (1, 2, 2, 4) dan diurutkan menurut nama.
 */
export function rankStandings(rows: readonly StandingRow[]): RankedStanding[] {
  const sorted = [...rows].sort(
    (x, y) =>
      y.points - x.points ||
      y.gd - x.gd ||
      x.fairPlay - y.fairPlay ||
      coinKey(x.coinOrder) - coinKey(y.coinOrder) ||
      x.name.localeCompare(y.name, "id"),
  );
  const out: RankedStanding[] = [];
  sorted.forEach((row, i) => {
    const prev = sorted[i - 1];
    const tied =
      prev !== undefined &&
      prev.points === row.points &&
      prev.gd === row.gd &&
      prev.fairPlay === row.fairPlay &&
      coinKey(prev.coinOrder) === coinKey(row.coinOrder);
    out.push({ ...row, rank: tied ? out[i - 1].rank : i + 1 });
  });
  return out;
}

/** Pisahkan per grup (A, B, ... menurut huruf; tim tanpa grup di tabel terakhir) dan urutkan tiap grup dengan `rankStandings`. */
export function rankGroups(rows: readonly StandingRow[]): StandingGroup[] {
  const by = new Map<string | null, StandingRow[]>();
  for (const r of rows) by.set(r.grp, [...(by.get(r.grp) ?? []), r]);
  return [...by.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([grp, list]) => ({ grp, rows: rankStandings(list) }));
}

/** Penanda lolos semifinal per baris (urutan klasemen): posisi 1 = "first" (oranye di sheet), posisi 2 = "second" (hijau). Baru berlaku setelah ada pertandingan selesai di grup itu. */
export type Qualifier = "first" | "second" | null;
export function qualifiers(rows: readonly StandingRow[]): Qualifier[] {
  const started = rows.some((r) => r.played > 0);
  return rows.map((_, i) => (!started ? null : i === 0 ? "first" : i === 1 ? "second" : null));
}

export const groupTitle = (grp: string | null): string => (grp === null ? "Klasemen" : `Klasemen Grup ${grp}`);

/** Nama tahap/grup satu pertandingan untuk kepala kartu: label bila ada, selain itu "Grup A" atau nama tahap. */
export function matchTitle(m: Pick<FutsalMatch, "label" | "phase" | "grp">): string {
  if (m.label) return m.label;
  if (m.phase === "group") return m.grp ? `Grup ${m.grp}` : "Pertandingan";
  return PHASE_LABEL[m.phase];
}

/** Kelompok tim yang sama persis pada poin, selisih gol, dan fair play: perlu lempar koin (di antara tim dalam satu grup). */
export function coinTossGroups(rows: readonly RankedStanding[]): RankedStanding[][] {
  const by = new Map<string, RankedStanding[]>();
  for (const r of rows) {
    const key = `${r.points}|${r.gd}|${r.fairPlay}`;
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

// ---------------------------------------------------------------- pemetaan jsonb (defensif: baris rusak dilewati)

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

function teamRef(v: unknown): TeamRef | null {
  if (!isObj(v) || typeof v.id !== "string") return null;
  return { id: v.id, name: typeof v.name === "string" ? v.name : "?" };
}

function mapSuspended(v: unknown): SuspendedPlayer[] {
  if (!Array.isArray(v)) return [];
  const out: SuspendedPlayer[] = [];
  for (const o of v) {
    if (!isObj(o) || typeof o.team_id !== "string") continue;
    out.push({ memberId: int(o.member_id), player: typeof o.player === "string" ? o.player : "?", teamId: o.team_id });
  }
  return out;
}

export function mapTeamOptions(data: Json | null): TeamOption[] {
  if (!Array.isArray(data)) return [];
  const out: TeamOption[] = [];
  for (const o of data) {
    if (!isObj(o) || typeof o.id !== "string") continue;
    out.push({ id: o.id, name: typeof o.name === "string" ? o.name : "?", grp: str(o.grp) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "id", { numeric: true }));
}

export function mapMatches(data: Json | null): FutsalMatch[] {
  if (!Array.isArray(data)) return [];
  const out: FutsalMatch[] = [];
  for (const item of data) {
    if (!isObj(item) || typeof item.id !== "string") continue;
    const teamA = teamRef(item.team_a);
    const teamB = teamRef(item.team_b);
    if (!teamA || !teamB) continue;
    const status: MatchStatus = item.status === "live" ? "live" : item.status === "finished" ? "finished" : "scheduled";
    const cards: MatchCard[] = [];
    if (Array.isArray(item.cards)) {
      for (const c of item.cards) {
        if (!isObj(c) || typeof c.team_id !== "string") continue;
        cards.push({
          id: int(c.id),
          teamId: c.team_id,
          memberId: int(c.member_id),
          player: typeof c.player === "string" ? c.player : "?",
          kind: c.kind === "red" ? "red" : "yellow",
          secondYellow: c.second_yellow === true,
        });
      }
    }
    const phase: MatchPhase =
      item.phase === "semifinal" || item.phase === "third" || item.phase === "final" ? item.phase : "group";
    out.push({
      id: item.id,
      label: str(item.label),
      status,
      phase,
      grp: str(item.grp),
      matchNo: item.match_no === null || item.match_no === undefined ? null : int(item.match_no),
      slot: str(item.slot),
      woSide: item.wo_side === "a" || item.wo_side === "b" ? item.wo_side : null,
      suspended: mapSuspended(item.suspended),
      teamA,
      teamB,
      goalsA: int(item.goals_a),
      goalsB: int(item.goals_b),
      kickoffAt: str(item.kickoff_at),
      startedAt: str(item.started_at),
      finishedAt: str(item.finished_at),
      cards,
    });
  }
  return out;
}

export function mapStandings(data: Json | null): StandingRow[] {
  if (!Array.isArray(data)) return [];
  const out: StandingRow[] = [];
  for (const o of data) {
    if (!isObj(o) || typeof o.team_id !== "string") continue;
    const yellow = int(o.yellow);
    const red = int(o.red);
    out.push({
      teamId: o.team_id,
      name: typeof o.name === "string" ? o.name : "?",
      grp: str(o.grp),
      coinOrder: o.coin_order === null || o.coin_order === undefined ? null : int(o.coin_order),
      played: int(o.played),
      won: int(o.won),
      drawn: int(o.drawn),
      lost: int(o.lost),
      wo: int(o.wo),
      gf: int(o.gf),
      ga: int(o.ga),
      gd: int(o.gd),
      points: int(o.points),
      yellow,
      red,
      fairPlay: fairPlay(yellow, red),
    });
  }
  return out;
}

export function mapPlayerCards(data: Json | null): PlayerCards[] {
  if (!Array.isArray(data)) return [];
  const out: PlayerCards[] = [];
  for (const o of data) {
    if (!isObj(o) || typeof o.team_id !== "string") continue;
    out.push({
      memberId: int(o.member_id),
      player: typeof o.player === "string" ? o.player : "?",
      teamId: o.team_id,
      teamName: typeof o.team_name === "string" ? o.team_name : "?",
      yellow: int(o.yellow),
      red: int(o.red),
    });
  }
  return out;
}

export function mapRoster(data: Json | null): RosterPlayer[] {
  if (!Array.isArray(data)) return [];
  const out: RosterPlayer[] = [];
  for (const o of data) {
    if (!isObj(o) || typeof o.name !== "string") continue;
    out.push({ id: int(o.id), name: o.name, isCaptain: o.is_captain === true, suspended: o.suspended === true, yellows: int(o.yellows) });
  }
  return out;
}
