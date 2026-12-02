"use server";

import { mapConfig, mapRound } from "@/lib/judi/data";
import type { JudiConfig, JudiRound } from "@/lib/judi/view";
import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import {
  adminClaimSchema,
  configSchema,
  rememberCardPostSchema,
  roundIdSchema,
  voidRoundSchema,
} from "@/lib/schemas/judi";
import { createClient } from "@/lib/supabase/server";

/**
 * Aksi admin untuk pos judi. Peran admin dicek di proxy dan di tiap fungsi database (`app_role()`); memakai sesi pengguna.
 * Aturan (validasi konfigurasi, alasan wajib, audit_log) ditegakkan database.
 */
const INVALID = { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false } as const;

function failed(label: string, error: { message?: string } | null): { ok: false; message: string; code: string | null; retryable: boolean } {
  const mapped = mapRpcError(error ?? { message: "empty" });
  if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, error?.message);
  return { ok: false, ...mapped };
}

/** Simpan aturan pos judi. Ronde yang sudah dibuat tidak berubah (aturan disalin saat ronde dibuat). */
export async function saveJudiConfig(input: unknown): Promise<ActionResult<JudiConfig>> {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_gamble_save_config", {
    p_target_benar: v.targetBenar,
    p_step_bps: v.stepBps,
    p_max_bps: v.maxBps,
    p_min_bid: v.minBid,
    p_max_bid: v.maxBid,
    p_mode: v.mode,
    p_card_duration_sec: v.cardDurationSec,
    p_max_players: v.maxPlayers,
    p_memorize_sec: v.memorizeSec,
  });
  return error ? failed("admin_gamble_save_config", error) : { ok: true, data: mapConfig(data) };
}

/** Batalkan ronde (lobi atau berjalan): semua bid dikembalikan penuh. Alasan wajib. */
export async function voidJudiRound(input: unknown): Promise<ActionResult<JudiRound | null>> {
  const parsed = voidRoundSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_gamble_void_round", {
    p_round_id: parsed.data.roundId,
    p_reason: parsed.data.reason,
  });
  return error ? failed("admin_gamble_void_round", error) : { ok: true, data: mapRound(data) };
}

/** Selesaikan paksa ronde yang berjalan (mis. penjaga lupa menekan Selesai). */
export async function settleJudiRound(input: unknown): Promise<ActionResult<JudiRound | null>> {
  const parsed = roundIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_gamble_settle_round", { p_round_id: parsed.data.roundId });
  return error ? failed("admin_gamble_settle_round", error) : { ok: true, data: mapRound(data) };
}

/**
 * Cairkan paksa hasil yang belum diambil tim (`admin_gamble_claim`): satu ronde atau semuanya (tanpa argumen). Dipakai bila tim lupa
 * memindai kartunya; finish game diblokir selama masih ada hasil yang belum diambil.
 */
export async function claimJudiPayouts(input: unknown): Promise<ActionResult<{ teams: number; total: number }>> {
  const parsed = adminClaimSchema.safeParse(input ?? {});
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_gamble_claim", {
    ...(parsed.data.roundId ? { p_round_id: parsed.data.roundId } : {}),
    ...(parsed.data.teamId ? { p_team_id: parsed.data.teamId } : {}),
  });
  if (error) return failed("admin_gamble_claim", error);
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  return { ok: true, data: { teams: Number(o.teams) || 0, total: Number(o.total) || 0 } };
}

/**
 * Tunjuk pos Remember Card (`admin_set_remember_card_post`): hanya SATU pos rally; menunjuk pos lain menggeser penanda; `postId` null = lepas.
 * Ditolak bila di pos terpilih masih ada ronde belum selesai atau hasil belum diambil.
 */
export async function setRememberCardPost(input: unknown): Promise<ActionResult> {
  const parsed = rememberCardPostSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_remember_card_post", parsed.data.postId ? { p_post_id: parsed.data.postId } : {});
  return error ? failed("admin_set_remember_card_post", error) : { ok: true, data: undefined };
}
