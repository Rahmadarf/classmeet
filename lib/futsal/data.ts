import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import {
  mapMatches,
  mapPlayerCards,
  mapRoster,
  mapStandings,
  rankGroups,
  type FutsalBoard,
  type RosterPlayer,
  type TeamRef,
} from "./standings";
import { mapSanctions, type TeamSanction } from "./sanctions";

type Db = SupabaseClient<Database>;

/**
 * Papan futsal: pertandingan, klasemen berperingkat, dan kartu per pemain dalam satu pengambilan (tiga RPC paralel).
 * Seperti fetch lain di lib/*\/data.ts tidak pernah melempar: null berarti gagal dimuat (data lama tetap tampil di layar).
 */
export async function fetchFutsalBoard(supabase: Db): Promise<FutsalBoard | null> {
  const [m, s, c] = await Promise.all([
    supabase.rpc("futsal_matches_list"),
    supabase.rpc("futsal_standings"),
    supabase.rpc("futsal_cards_summary"),
  ]);
  if (m.error || s.error || c.error || !Array.isArray(m.data) || !Array.isArray(s.data) || !Array.isArray(c.data)) return null;
  return {
    matches: mapMatches(m.data),
    groups: rankGroups(mapStandings(s.data)),
    cards: mapPlayerCards(c.data),
  };
}

/** Pemain satu tim untuk pemilih kartu (admin/PIC; `team_members` sendiri tertutup). */
export async function fetchFutsalRoster(supabase: Db, teamId: string, matchId: string | null = null): Promise<RosterPlayer[] | null> {
  const { data, error } = await supabase.rpc("futsal_roster", { p_team: teamId, ...(matchId ? { p_match: matchId } : {}) });
  if (error || !Array.isArray(data)) return null;
  return mapRoster(data);
}

/** Daftar tim untuk pemilih lawan di dialog Tambah pertandingan (admin; RLS `teams` terbuka untuk admin). Urut nama, angka dihargai. */
export async function fetchFutsalTeams(supabase: Db): Promise<TeamRef[] | null> {
  const { data, error } = await supabase.from("teams").select("id,name");
  if (error || !data) return null;
  return data.map((t) => ({ id: t.id, name: t.name })).sort((a, b) => a.name.localeCompare(b.name, "id", { numeric: true }));
}

/** Sanksi uang per tim dari kartu (admin saja; `futsal_sanctions`). null bila gagal dimuat atau bukan admin. */
export async function fetchFutsalSanctions(supabase: Db): Promise<TeamSanction[] | null> {
  const { data, error } = await supabase.rpc("futsal_sanctions");
  if (error || !Array.isArray(data)) return null;
  return mapSanctions(data);
}
