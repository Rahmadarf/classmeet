import type { GameState } from "@/lib/market/data";
import type { Json } from "@/lib/supabase/database.types";

/**
 * Ronde pos rally (scripts/sql/pos-rounds.sql): kuota tim, Mulai, timer, juara berurutan, hadiah lewat scan ulang.
 * RPC mengembalikan jsonb; di sini dipetakan ke camelCase dan diturunkan menjadi FASE yang dipakai papan penjaga. Semua aturan ada di database;
 * modul ini murni (tanpa jaringan) supaya mudah diuji.
 */

export type RallyRoundStatus = "lobby" | "running";

export type RallyTeam = {
  teamId: string;
  teamName: string;
  /** Juara 1..n; null = belum/bukan juara. */
  place: number | null;
  /** Hadiah juara ini (Rp); null bila belum juara. */
  prize: number | null;
  claimed: boolean;
};

export type RallyRound = {
  id: string;
  status: RallyRoundStatus;
  maxTeams: number;
  /** Batas waktu (detik); null = pos tanpa timer. */
  durationSec: number | null;
  prizeAmounts: number[];
  startedAt: string | null;
  /** Akhir waktu ronde (ISO, jam server); null selama lobi dan untuk pos tanpa timer. */
  endsAt: string | null;
  /** Jumlah juara yang harus ditetapkan (= jumlah hadiah). */
  winnerSlots: number;
  teams: RallyTeam[];
};

export type RallyPost = {
  id: string;
  name: string;
  location: string;
  open: boolean;
  maxTeams: number | null;
  durationSec: number | null;
  prizeAmounts: number[] | null;
  /** Kuota, batas waktu, dan hadiah semuanya sudah diatur admin. */
  configured: boolean;
};

export type RallyState = {
  post: RallyPost;
  gameState: GameState;
  /** Ronde aktif (lobi/berjalan); null bila pos kosong. */
  round: RallyRound | null;
  serverNowMs: number;
};

export type RallyClaim = {
  teamId: string;
  teamName: string;
  place: number;
  amount: number;
  cash: number;
};

/** Hasil satu aksi: keadaan terbaru + keterangan khusus aksi (tim yang masuk, klaim hadiah, ronde tertutup). */
export type RallyResult = {
  state: RallyState;
  team: { teamId: string; teamName: string } | null;
  /** `pos_round_join`: tim itu sudah ada di ronde (scan ulang). */
  already: boolean;
  claim: RallyClaim | null;
  /** `pos_round_claim`: klaim ini menutup ronde. */
  closed: boolean;
};

/**
 * Fase papan penjaga:
 *  - `unconfigured`: pos belum punya aturan; `inactive`: game belum/tidak berjalan;
 *  - `lobby`: slot masih ada, scanner aktif; `full`: slot penuh, scanner mati, tombol Mulai;
 *  - `running`: timer berjalan; `judging`: waktu habis (pos tanpa timer: langsung sejak Mulai), guard menetapkan juara; `claiming`: juara lengkap, juara scan ulang kartunya.
 */
export type RallyPhase = "unconfigured" | "inactive" | "lobby" | "full" | "running" | "judging" | "claiming";

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
const numOrNull = (v: unknown): number | null => (typeof v === "number" ? v : null);
const numArr = (v: unknown): number[] => (Array.isArray(v) ? v.map((x) => Number(x) || 0) : []);

const GAME_STATES: readonly GameState[] = ["setup", "open", "paused", "finished"];

function mapTeam(o: Record<string, unknown>): RallyTeam {
  return {
    teamId: str(o.team_id),
    teamName: str(o.team_name),
    place: numOrNull(o.place),
    prize: numOrNull(o.prize),
    claimed: typeof o.claimed_at === "string",
  };
}

export function mapRallyRound(j: unknown): RallyRound | null {
  const o = obj(j);
  if (typeof o.id !== "string") return null;
  const prizes = numArr(o.prize_amounts);
  return {
    id: o.id,
    status: o.status === "running" ? "running" : "lobby",
    maxTeams: num(o.max_teams),
    durationSec: numOrNull(o.duration_sec),
    prizeAmounts: prizes,
    startedAt: strOrNull(o.started_at),
    endsAt: strOrNull(o.ends_at),
    winnerSlots: num(o.winner_slots) || prizes.length,
    teams: (Array.isArray(o.teams) ? o.teams : []).map((t) => mapTeam(obj(t))),
  };
}

export function mapRallyState(j: Json | null | undefined): RallyState | null {
  const o = obj(j);
  const p = obj(o.post);
  if (typeof p.id !== "string") return null;
  const prizes = Array.isArray(p.prize_amounts) ? numArr(p.prize_amounts) : null;
  return {
    post: {
      id: p.id,
      name: str(p.name),
      location: str(p.location),
      open: p.is_open === true,
      maxTeams: numOrNull(p.max_teams),
      durationSec: numOrNull(p.duration_sec),
      prizeAmounts: prizes,
      configured: p.configured === true,
    },
    gameState: GAME_STATES.find((g) => g === o.game_state) ?? "setup",
    round: mapRallyRound(o.round),
    serverNowMs: num(o.server_now_ms),
  };
}

export function mapRallyResult(j: Json | null | undefined): RallyResult | null {
  const o = obj(j);
  const state = mapRallyState(o.state as Json);
  if (!state) return null;
  const t = obj(o.team);
  const c = obj(o.claim);
  return {
    state,
    team: typeof t.team_id === "string" ? { teamId: t.team_id, teamName: str(t.team_name) } : null,
    already: o.already === true,
    claim:
      typeof c.team_id === "string"
        ? {
            teamId: c.team_id,
            teamName: str(c.team_name),
            place: num(c.place),
            amount: num(c.amount),
            cash: num(c.cash),
          }
        : null,
    closed: o.closed === true,
  };
}

// ---------- turunan ----------
export const placedCount = (r: RallyRound): number => r.teams.filter((t) => t.place !== null).length;
export const claimedCount = (r: RallyRound): number => r.teams.filter((t) => t.claimed).length;
/** Semua juara sudah ditetapkan. */
export const winnersComplete = (r: RallyRound): boolean => placedCount(r) >= r.winnerSlots;
/** Juara berikutnya yang akan ditetapkan (1-based); null bila sudah lengkap. */
export const nextPlace = (r: RallyRound): number | null => (winnersComplete(r) ? null : placedCount(r) + 1);
/** Ronde ini bertimer (ada batas waktu). */
export const hasTimer = (r: RallyRound): boolean => r.durationSec !== null;
export const isFull = (r: RallyRound | null, post: RallyPost): boolean =>
  (r?.teams.length ?? 0) >= (r?.maxTeams ?? post.maxTeams ?? Number.POSITIVE_INFINITY);

/** Juara yang sudah ditetapkan, urut juara 1..n. */
export const winnersOf = (r: RallyRound): RallyTeam[] =>
  r.teams.filter((t) => t.place !== null).sort((a, b) => (a.place ?? 0) - (b.place ?? 0));

/** Detik → menit untuk form admin (pembulatan ke atas; DB menyimpan detik). */
export const secToMinutes = (sec: number): number => Math.max(1, Math.ceil(sec / 60));

export function placeLabel(place: number): string {
  return `Juara ${place}`;
}

/** Penanda juara ringkas untuk layar penjaga (ponsel): "#1", "#2", ... */
export const placeTag = (place: number): string => `#${place}`;

/**
 * Fase papan dari keadaan + sisa waktu (ms, dihitung dari jam server; null bila tidak ada batas waktu).
 * Waktu habis diturunkan di klien dari sisa waktu supaya papan berpindah ke penentuan juara tanpa menunggu polling berikutnya.
 */
export function derivePhase(state: RallyState, remainingMs: number | null): RallyPhase {
  if (!state.post.configured) return "unconfigured";
  const active = state.gameState === "open" || state.gameState === "paused";
  const r = state.round;
  if (!r) return active ? "lobby" : "inactive";
  if (r.status === "lobby") return !active ? "inactive" : isFull(r, state.post) ? "full" : "lobby";
  // ronde berjalan tetap tampil apa adanya walau game berhenti; aksi yang ditolak server menampilkan galatnya
  // pos tanpa timer: tidak ada hitung mundur, penentuan juara dimulai begitu ronde berjalan
  const over = r.endsAt === null || (remainingMs !== null && remainingMs <= 0);
  if (!over) return "running";
  return winnersComplete(r) ? "claiming" : "judging";
}
