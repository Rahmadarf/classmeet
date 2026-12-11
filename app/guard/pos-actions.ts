"use server";

import { mapRpcError } from "@/lib/errors";
import { mapRallyResult, type RallyResult } from "@/lib/rally/round";
import type { ActionResult } from "@/lib/schemas/common";
import { posTeamSchema, resolveTeamSchema } from "@/lib/schemas/guard";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/**
 * Aksi penjaga pos rally biasa (ronde: scripts/sql/pos-rounds.sql). Memakai sesi pengguna (bukan service role): peran `guard`, kepemilikan pos,
 * kuota, status game, timer, urutan juara, dan hadiah ditegakkan RPC database. Setiap aksi mengembalikan keadaan pos terkini supaya papan langsung
 * diperbarui. Isi QR tim adalah kredensial: hanya bagian rahasianya (`token`) yang dikirim ke database, tidak dicatat dan tidak disimpan.
 */
const INVALID: ActionResult<never> = {
  ok: false,
  message: "Input tidak valid.",
  code: "invalid_input",
  retryable: false,
};

function toResult(label: string, res: { data: Json | null; error: { message?: string } | null }): ActionResult<RallyResult> {
  if (res.error) {
    const mapped = mapRpcError(res.error);
    if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, res.error.message);
    return { ok: false, ...mapped };
  }
  const result = mapRallyResult(res.data);
  return result
    ? { ok: true, data: result }
    : { ok: false, message: "Data pos tidak bisa dibaca. Muat ulang halaman.", code: null, retryable: false };
}

/** Tim memindai kartunya: ambil satu slot (`pos_round_join`). Idempoten untuk tim yang sudah ada di ronde. */
export async function joinPos(input: unknown): Promise<ActionResult<RallyResult>> {
  const parsed = resolveTeamSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return toResult("pos_round_join", await supabase.rpc("pos_round_join", { p_qr: parsed.data.token }));
}

/** Keluarkan tim yang tidak jadi bermain; hanya saat ronde masih lobi (`pos_round_leave`). */
export async function leavePos(input: unknown): Promise<ActionResult<RallyResult>> {
  const parsed = posTeamSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return toResult("pos_round_leave", await supabase.rpc("pos_round_leave", { p_team_id: parsed.data.teamId }));
}

/** Batalkan ronde lobi dan kosongkan semua slot (`pos_round_cancel`). */
export async function cancelLobby(): Promise<ActionResult<RallyResult>> {
  const supabase = await createClient();
  return toResult("pos_round_cancel", await supabase.rpc("pos_round_cancel"));
}

/** Mulai ronde; hanya bila kuota terpenuhi (`pos_round_start`). */
export async function startRound(): Promise<ActionResult<RallyResult>> {
  const supabase = await createClient();
  return toResult("pos_round_start", await supabase.rpc("pos_round_start"));
}

/** Akhiri ronde lebih awal: waktu langsung habis (`pos_round_end_early`). */
export async function endEarly(): Promise<ActionResult<RallyResult>> {
  const supabase = await createClient();
  return toResult("pos_round_end_early", await supabase.rpc("pos_round_end_early"));
}

/** Tetapkan juara berikutnya (juara 1 dulu); hanya sesudah waktu habis (`pos_round_pick_winner`). Belum mengkredit saldo. */
export async function pickWinner(input: unknown): Promise<ActionResult<RallyResult>> {
  const parsed = posTeamSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return toResult("pos_round_pick_winner", await supabase.rpc("pos_round_pick_winner", { p_team_id: parsed.data.teamId }));
}

/** Urungkan juara terakhir; ditolak setelah ada tim yang menerima hadiah (`pos_round_undo_winner`). */
export async function undoWinner(): Promise<ActionResult<RallyResult>> {
  const supabase = await createClient();
  return toResult("pos_round_undo_winner", await supabase.rpc("pos_round_undo_winner"));
}

/** Tim juara memindai ulang kartunya: hadiah masuk saldo tepat sekali (`pos_round_claim`). Klaim terakhir menutup ronde. */
export async function claimPrize(input: unknown): Promise<ActionResult<RallyResult>> {
  const parsed = resolveTeamSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return toResult("pos_round_claim", await supabase.rpc("pos_round_claim", { p_qr: parsed.data.token }));
}

/** Tutup ronde sesudah waktu habis; hadiah yang belum diklaim hangus (`pos_round_close`). */
export async function closeRound(): Promise<ActionResult<RallyResult>> {
  const supabase = await createClient();
  return toResult("pos_round_close", await supabase.rpc("pos_round_close"));
}
