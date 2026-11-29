import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import type {
  AdminJudi,
  AdminJudiRound,
  JudiBoard,
  JudiConfig,
  JudiEntry,
  JudiEntryStatus,
  JudiHistoryItem,
  JudiRound,
  JudiRoundStatus,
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

export function mapConfig(j: Json | undefined): JudiConfig {
  const o = obj(j);
  return {
    targetBenar: int(o.target_benar),
    stepBps: int(o.step_bps),
    maxBps: int(o.max_bps),
    minBid: int(o.min_bid),
    maxBid: int(o.max_bid),
    baseBps: int(o.base_bps),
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
    entries: arr(o.entries).map(mapEntry),
  };
}

const mapPost = (v: unknown) => {
  const p = obj(v);
  return { id: str(p.id), name: str(p.name), location: str(p.location), isOpen: p.is_open === true };
};

export function mapBoard(j: Json): JudiBoard {
  const o = obj(j);
  return {
    post: mapPost(o.post),
    config: mapConfig(o.config as Json),
    round: mapRound(o.round as Json | null),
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
    posts: arr(o.posts).map(mapPost),
    rounds: arr(o.rounds).flatMap((r): AdminJudiRound[] => {
      const round = mapRound(r as Json);
      return round ? [{ ...round, postName: str(r.post_name) }] : [];
    }),
    totals: {
      roundsSettled: int(t.rounds_settled),
      totalBid: int(t.total_bid),
      totalPayout: int(t.total_payout),
      openBid: int(t.open_bid),
    },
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
