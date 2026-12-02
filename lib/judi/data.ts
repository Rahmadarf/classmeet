import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import type {
  AdminJudi,
  AdminJudiRound,
  JudiBoard,
  JudiClaim,
  JudiConfig,
  JudiDisplay,
  JudiDisplayPhase,
  JudiDisplaySlot,
  JudiEntry,
  JudiEntryStatus,
  JudiHistoryItem,
  JudiMode,
  JudiPickResult,
  JudiRound,
  JudiRoundStatus,
  JudiUnclaimed,
} from "./view";

type Db = SupabaseClient<Database>;
type Obj = Record<string, unknown>;

/**
 * RPC pos judi mengembalikan jsonb; di sini dipetakan ke camelCase. Seperti fetch lain di lib/*\/data.ts, `fetchX`
 * tidak pernah melempar: null berarti gagal dimuat.
 */
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);

const ROUND_STATUS: readonly JudiRoundStatus[] = ["lobby", "running", "settled", "void"];
const ENTRY_STATUS: readonly JudiEntryStatus[] = ["active", "settled", "void"];
const MODES: readonly JudiMode[] = ["manual", "cards"];
const PHASES: readonly JudiDisplayPhase[] = ["idle", "lobby", "running", "ended"];
const bool = (v: unknown): boolean => v === true;
const intOrNull = (v: unknown): number | null => (typeof v === "number" ? v : null);

export function mapConfig(j: Json | undefined): JudiConfig {
  const o = obj(j);
  return {
    targetBenar: int(o.target_benar),
    stepBps: int(o.step_bps),
    maxBps: int(o.max_bps),
    minBid: int(o.min_bid),
    maxBid: int(o.max_bid),
    baseBps: int(o.base_bps),
    mode: MODES.find((m) => m === o.mode) ?? "cards",
    cardDurationSec: int(o.card_duration_sec),
    maxPlayers: int(o.max_players),
    memorizeSec: int(o.memorize_sec),
  };
}

function mapEntry(o: Obj): JudiEntry {
  const status = ENTRY_STATUS.find((s) => s === o.status) ?? "active";
  return {
    teamId: str(o.team_id),
    teamName: str(o.team_name),
    amount: int(o.amount),
    correctCount: int(o.correct_count),
    pctBps: int(o.pct_bps),
    payout: int(o.payout),
    status,
    claimedAt: strOrNull(o.claimed_at),
  };
}

/** Satu ronde (hasil `gamble_round_json`); null bila JSON-nya null (tidak ada ronde). */
export function mapRound(j: Json | null | undefined): JudiRound | null {
  if (j === null || j === undefined) return null;
  const o = obj(j);
  if (!o.id) return null;
  const status = ROUND_STATUS.find((s) => s === o.status) ?? "lobby";
  return {
    id: str(o.id),
    postId: str(o.post_id),
    status,
    targetBenar: int(o.target_benar),
    stepBps: int(o.step_bps),
    maxBps: int(o.max_bps),
    minBid: int(o.min_bid),
    maxBid: int(o.max_bid),
    note: strOrNull(o.note),
    createdAt: str(o.created_at),
    startedAt: strOrNull(o.started_at),
    settledAt: strOrNull(o.settled_at),
    mode: MODES.find((m) => m === o.mode) ?? "manual",
    durationSec: intOrNull(o.duration_sec),
    endsAt: strOrNull(o.ends_at),
    cardsOpen: bool(o.cards_open),
    shuffleSeq: int(o.shuffle_seq),
    cardsReady: bool(o.cards_ready),
    memorizeSec: int(o.memorize_sec),
    memorizeEndsAt: strOrNull(o.memorize_ends_at),
    memorizeDone: bool(o.memorize_done),
    maxPlayers: int(o.max_players),
    firstTeamId: strOrNull(o.first_team_id),
    turnTeamId: strOrNull(o.turn_team_id),
    matched: arr(o.matched).map((m) => ({ slot: int(m.slot), teamId: str(m.team_id) })),
    entries: arr(o.entries).map(mapEntry),
  };
}

const mapPost = (v: unknown) => {
  const p = obj(v);
  return { id: str(p.id), name: str(p.name), location: str(p.location), isOpen: p.is_open === true };
};
const mapAdminPost = (v: unknown) => ({
  ...mapPost(v),
  isRememberCard: obj(v).is_remember_card === true,
  hasGuard: obj(v).has_guard === true,
});

export function mapBoard(j: Json): JudiBoard {
  const o = obj(j);
  return {
    post: mapPost(o.post),
    config: mapConfig(o.config as Json),
    round: mapRound(o.round as Json | null),
    lastSettled: mapRound(o.last_settled as Json | null),
    unclaimed: arr(o.unclaimed).map(
      (u): JudiUnclaimed => ({
        teamId: str(u.team_id),
        teamName: str(u.team_name),
        roundId: str(u.round_id),
        amount: int(u.amount),
        correctCount: int(u.correct_count),
        pctBps: int(u.pct_bps),
        payout: int(u.payout),
      }),
    ),
    history: arr(o.history).map(
      (h): JudiHistoryItem => ({
        id: str(h.id),
        settledAt: str(h.settled_at),
        teams: int(h.teams),
        totalBid: int(h.total_bid),
        totalPayout: int(h.total_payout),
      }),
    ),
    serverNowMs: int(o.server_now_ms),
  };
}

export function mapAdmin(j: Json): AdminJudi {
  const o = obj(j);
  const t = obj(o.totals);
  return {
    config: mapConfig(o.config as Json),
    posts: arr(o.posts).map(mapAdminPost),
    rememberCardPostId: strOrNull(o.remember_card_post_id),
    rounds: arr(o.rounds).flatMap((r): AdminJudiRound[] => {
      const round = mapRound(r as Json);
      return round ? [{ ...round, postName: str(r.post_name) }] : [];
    }),
    totals: {
      roundsSettled: int(t.rounds_settled),
      totalBid: int(t.total_bid),
      totalPayout: int(t.total_payout),
      openBid: int(t.open_bid),
      unclaimedPayout: int(t.unclaimed_payout),
      unclaimedTeams: int(t.unclaimed_teams),
    },
    serverNowMs: int(o.server_now_ms),
  };
}

/** Hasil `gamble_claim`: pencairan satu tim. */
export function mapClaim(j: Json): JudiClaim {
  const o = obj(j);
  return {
    teamId: str(o.team_id),
    teamName: str(o.team_name),
    cash: int(o.cash),
    total: int(o.total),
    items: arr(o.items).map((i) => ({
      roundId: str(i.round_id),
      amount: int(i.amount),
      correctCount: int(i.correct_count),
      pctBps: int(i.pct_bps),
      payout: int(i.payout),
    })),
  };
}

/** Hasil `gamble_pick`: `{pair, round}`; null bila bentuknya tidak dikenal (ronde hilang). */
export function mapPickResult(j: Json): JudiPickResult | null {
  const o = obj(j);
  const round = mapRound(o.round as Json | null);
  return round ? { pair: o.pair === true, round } : null;
}

/** Keadaan layar kartu (`gamble_display`). Selalu berisi 52 slot berurutan, walau datanya kosong. */
export function mapDisplay(j: Json): JudiDisplay {
  const o = obj(j);
  const given = new Map(arr(o.slots).map((s) => [int(s.slot), s]));
  const slots: JudiDisplaySlot[] = Array.from({ length: 52 }, (_, i) => {
    const s = given.get(i + 1);
    return { slot: i + 1, card: s ? intOrNull(s.card) : null, matched: s ? bool(s.matched) : false };
  });
  const p = obj(o.pick);
  const ps = Array.isArray(p.slots) ? p.slots : [];
  const pick =
    typeof p.id === "number" && ps.length === 2
      ? { id: p.id, slots: [int(ps[0]), int(ps[1])] as [number, number], isPair: bool(p.is_pair) }
      : null;
  return {
    phase: PHASES.find((x) => x === o.phase) ?? "idle",
    roundId: strOrNull(o.round_id),
    teams: int(o.teams),
    mode: MODES.find((m) => m === o.mode) ?? "cards",
    shuffleSeq: int(o.shuffle_seq),
    cardsOpen: bool(o.cards_open),
    memorizeEndsAt: strOrNull(o.memorize_ends_at),
    endsAt: strOrNull(o.ends_at),
    timeUp: bool(o.time_up),
    pick,
    slots,
    serverNowMs: int(o.server_now_ms),
  };
}

/** Papan penjaga pos judi (`gamble_get_round`). */
export async function fetchJudiBoard(supabase: Db): Promise<JudiBoard | null> {
  const { data, error } = await supabase.rpc("gamble_get_round");
  if (error || data === null || data === undefined) return null;
  return mapBoard(data);
}

/** Papan admin (`admin_gamble_get`). */
export async function fetchAdminJudi(supabase: Db): Promise<AdminJudi | null> {
  const { data, error } = await supabase.rpc("admin_gamble_get");
  if (error || data === null || data === undefined) return null;
  return mapAdmin(data);
}

/** Layar kartu (`gamble_display`): ronde terbaru di pos judi (hanya ada satu pos judi). */
export async function fetchJudiDisplay(supabase: Db): Promise<JudiDisplay | null> {
  const { data, error } = await supabase.rpc("gamble_display", {});
  if (error || data === null || data === undefined) return null;
  return mapDisplay(data);
}
