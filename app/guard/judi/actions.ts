"use server";

import { mapRpcError } from "@/lib/errors";
import { mapRound } from "@/lib/judi/data";
import type { JudiRound } from "@/lib/judi/view";
import type { ActionResult } from "@/lib/schemas/common";
import { adjustSchema, joinSchema, leaveSchema, roundIdSchema } from "@/lib/schemas/judi";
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
