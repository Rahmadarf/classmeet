"use server";

import { mapRpcError } from "@/lib/errors";
import { mapClaim, mapPickResult, mapRound } from "@/lib/judi/data";
import type { JudiClaim, JudiPickResult, JudiRound } from "@/lib/judi/view";
import type { ActionResult } from "@/lib/schemas/common";
import {
  adjustSchema,
  claimSchema,
  joinSchema,
  leaveSchema,
  pickSchema,
  roundIdSchema,
  teamTurnSchema,
  undoPickSchema,
} from "@/lib/schemas/judi";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";

/**
 * Aksi penjaga pos judi. Memakai sesi pengguna (bukan service role): peran `guard`, kepemilikan pos berjenis `judi`,
 * batas bid, saldo, dan status ronde ditegakkan oleh RPC database. Setiap aksi mengembalikan keadaan ronde terkini.
 * Idempotensi: `requestId` dibuat sekali per niat di klien dan dipakai ulang bila diulang (Mulai/Selesai idempoten menurut id ronde).
 */
const INVALID = { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false } as const;

function failed(label: string, error: { message?: string } | null): { ok: false; message: string; code: string | null; retryable: boolean } {
  const mapped = mapRpcError(error ?? { message: "empty" });
  if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, error?.message);
  return { ok: false, ...mapped };
}

function roundOf(data: Json | null): ActionResult<JudiRound> {
  const round = mapRound(data);
  return round
    ? { ok: true, data: round }
    : { ok: false, message: "Ronde tidak ditemukan. Muat ulang halaman.", code: "round_not_found", retryable: false };
}

/** Ikutkan satu tim dengan bid tertentu; bid langsung memotong saldo (`gamble_join`). Membuat ronde lobi bila belum ada. */
export async function joinRound(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = joinSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_join", {
    p_request_id: v.requestId,
    p_team_id: v.teamId,
    p_amount: v.amount,
  });
  return error ? failed("gamble_join", error) : roundOf(data);
}

/** Keluarkan satu tim dari lobi; bid dikembalikan penuh (`gamble_leave`). */
export async function leaveRound(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = leaveSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_leave", {
    p_request_id: parsed.data.requestId,
    p_team_id: parsed.data.teamId,
  });
  return error ? failed("gamble_leave", error) : roundOf(data);
}

/** Mulai ronde: daftar peserta terkunci (`gamble_start`). */
export async function startRound(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = roundIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_start", { p_round_id: parsed.data.roundId });
  return error ? failed("gamble_start", error) : roundOf(data);
}

/** Tambah (+1) atau kurangi (-1) jawaban benar satu tim (`gamble_adjust`). */
export async function adjustCorrect(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = adjustSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_adjust", {
    p_request_id: v.requestId,
    p_round_id: v.roundId,
    p_team_id: v.teamId,
    p_delta: v.delta,
  });
  return error ? failed("gamble_adjust", error) : roundOf(data);
}

/** Selesaikan ronde: saldo semua peserta dikreditkan sesuai rumus (`gamble_settle`). Idempoten. */
export async function settleRound(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = roundIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_settle", { p_round_id: parsed.data.roundId });
  return error ? failed("gamble_settle", error) : roundOf(data);
}

/** Acak kartu (hanya saat lobi, mode kartu): susunan baru, kartu tertutup (`gamble_shuffle`). */
export async function shuffleCards(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = roundIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_shuffle", { p_round_id: parsed.data.roundId });
  return error ? failed("gamble_shuffle", error) : roundOf(data);
}

/** Mulai Waktu Mengingat: semua kartu terbuka selama waktu yang diatur admin, lalu menutup otomatis (`gamble_start_memorize`). Sekali per kocokan. */
export async function startMemorize(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = roundIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_start_memorize", { p_round_id: parsed.data.roundId });
  return error ? failed("gamble_start_memorize", error) : roundOf(data);
}

/**
 * Tebak sepasang kartu atas nama satu tim (`gamble_pick`). Benar: poin tim +1 otomatis dan kedua kartu terkunci; salah: tanpa akibat.
 * Idempoten menurut `requestId` (dibuat sekali per niat, dipakai ulang bila diulang).
 */
export async function pickCards(input: unknown): Promise<ActionResult<JudiPickResult>> {
  const parsed = pickSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_pick", {
    p_request_id: v.requestId,
    p_round_id: v.roundId,
    p_team_id: v.teamId,
    p_slot_a: v.slotA,
    p_slot_b: v.slotB,
  });
  if (error) return failed("gamble_pick", error);
  const result = mapPickResult(data);
  return result
    ? { ok: true, data: result }
    : { ok: false, message: "Ronde tidak ditemukan. Muat ulang halaman.", code: "round_not_found", retryable: false };
}

/** Batalkan pasangan benar terakhir (koreksi salah ketik nomor): kartu kembali bebas, poin tim -1 (`gamble_undo_pick`). */
export async function undoPick(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = undoPickSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_undo_pick", {
    p_request_id: parsed.data.requestId,
    p_round_id: parsed.data.roundId,
  });
  return error ? failed("gamble_undo_pick", error) : roundOf(data);
}

/** Pencairan: tim memindai kartunya, hasil yang belum diambil di pos ini masuk ke saldo (`gamble_claim`). Idempoten. */
export async function claimPayout(input: unknown): Promise<ActionResult<JudiClaim>> {
  const parsed = claimSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_claim", {
    p_request_id: parsed.data.requestId,
    p_team_id: parsed.data.teamId,
  });
  return error ? failed("gamble_claim", error) : { ok: true, data: mapClaim(data) };
}

/** Pilih tim yang menebak PERTAMA (pemenang suit), hanya saat lobi (`gamble_set_first`). Mulai wajib punya tim pertama. */
export async function setFirstTeam(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = teamTurnSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_set_first", {
    p_round_id: parsed.data.roundId,
    p_team_id: parsed.data.teamId,
  });
  return error ? failed("gamble_set_first", error) : roundOf(data);
}

/** Pindahkan giliran menebak ke tim lain (koreksi; `gamble_set_turn`). Giliran normalnya berputar sendiri sesudah tiap tebakan. */
export async function setTurn(input: unknown): Promise<ActionResult<JudiRound>> {
  const parsed = teamTurnSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("gamble_set_turn", {
    p_round_id: parsed.data.roundId,
    p_team_id: parsed.data.teamId,
  });
  return error ? failed("gamble_set_turn", error) : roundOf(data);
}
