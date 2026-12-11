import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { mapRallyState, type RallyState } from "./round";

type Db = SupabaseClient<Database>;

/** Keadaan pos penjaga (`pos_round_get`). Seperti fetch lain di lib/*\/data.ts tidak pernah melempar: null berarti gagal dimuat. */
export async function fetchRallyState(supabase: Db): Promise<RallyState | null> {
  const { data, error } = await supabase.rpc("pos_round_get");
  if (error || data === null) return null;
  return mapRallyState(data);
}

/** Satu baris ronde aktif per pos untuk papan admin (`admin_pos_round_list`). */
export type AdminRoundRow = {
  postId: string;
  status: "lobby" | "running";
  teams: number;
  maxTeams: number;
  endsAt: string | null;
  /** Juara yang belum menerima hadiah. */
  unclaimed: number;
};

export async function fetchAdminRounds(supabase: Db): Promise<AdminRoundRow[] | null> {
  const { data, error } = await supabase.rpc("admin_pos_round_list");
  if (error || !Array.isArray(data)) return null;
  const rows: AdminRoundRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.post_id !== "string") continue;
    rows.push({
      postId: o.post_id,
      status: o.status === "running" ? "running" : "lobby",
      teams: Number(o.teams) || 0,
      maxTeams: Number(o.max_teams) || 0,
      endsAt: typeof o.ends_at === "string" ? o.ends_at : null,
      unclaimed: Number(o.unclaimed) || 0,
    });
  }
  return rows;
}
