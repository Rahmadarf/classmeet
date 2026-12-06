"use server";

import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import { coinOrderSchema, importScheduleSchema, matchIdSchema } from "@/lib/schemas/futsal";
import { createClient } from "@/lib/supabase/server";

/** Aksi khusus admin atas pertandingan futsal (buka ulang, impor jadwal, lempar koin, reset). Peran ditegakkan fungsi SQL `admin_futsal_*`. Buat/hapus jadwal ada di lib/futsal/actions.ts (admin dan PIC). */

const INVALID: ActionResult<never> = { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };

async function run(label: string, call: () => PromiseLike<{ error: { message: string } | null }>): Promise<ActionResult> {
  const { error } = await call();
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

export async function reopenMatch(input: unknown): Promise<ActionResult> {
  const parsed = matchIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("admin_futsal_match_reopen", () => supabase.rpc("admin_futsal_match_reopen", { p_match: parsed.data.matchId }));
}

/** Hasil impor jadwal: `ok` false = ada nama tim tidak dikenal (`unknown`), tidak ada yang ditulis. */
export type ImportScheduleResult =
  | { ok: true; created: number; updated: number; skipped: number; placeholders: number }
  | { ok: false; unknown: string[] };

export async function importSchedule(input: unknown): Promise<ActionResult<ImportScheduleResult>> {
  const parsed = importScheduleSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_futsal_import_schedule", { p_rows: parsed.data.rows });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[admin_futsal_import_schedule] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (!o) return { ok: false, message: "Jawaban server tidak dikenal. Coba lagi.", code: null, retryable: true };
  if (o.ok !== true) {
    return { ok: true, data: { ok: false, unknown: Array.isArray(o.unknown) ? o.unknown.filter((x): x is string => typeof x === "string") : [] } };
  }
  return {
    ok: true,
    data: { ok: true, created: Number(o.created) || 0, updated: Number(o.updated) || 0, skipped: Number(o.skipped) || 0, placeholders: Number(o.placeholders) || 0 },
  };
}

export async function setCoinOrder(input: unknown): Promise<ActionResult> {
  const parsed = coinOrderSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("admin_futsal_set_coin_order", () =>
    supabase.rpc("admin_futsal_set_coin_order", { p_team: parsed.data.teamId, p_order: parsed.data.order }),
  );
}

/** Hasil pembuatan bracket: `semifinal` (dari klasemen grup) atau `final` (final + juara 3 dari hasil semifinal). */
export type KnockoutResult = { stage: "semifinal" | "final"; created: number };

export async function generateKnockout(): Promise<ActionResult<KnockoutResult>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_futsal_generate_knockout");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[admin_futsal_generate_knockout] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  return { ok: true, data: { stage: o.stage === "final" ? "final" : "semifinal", created: Number(o.created) || 0 } };
}

/** Jumlah data futsal yang diubah `admin_futsal_reset` (hasil dikembalikan, kartu dihapus, babak gugur dihapus). */
export type ResetFutsalResult = { matches: number; cards: number; knockout: number };

/** Jumlah data futsal yang dihapus `admin_futsal_delete_all`. */
export type DeleteAllFutsalResult = { matches: number; cards: number; groupTeams: number };

function asRecord(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

/**
 * RESET hasil: semua pertandingan fase grup kembali Terjadwal (skor 0, tanpa WO), kartu dan urutan lempar koin dihapus, babak gugur (semifinal/juara 3/final) dihapus.
 * Jadwal, grup, tim, dan pemain TETAP. Admin saja; konfirmasi diketik di UI.
 */
export async function resetFutsal(): Promise<ActionResult<ResetFutsalResult>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_futsal_reset");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[admin_futsal_reset] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = asRecord(data);
  return { ok: true, data: { matches: Number(o.matches) || 0, cards: Number(o.cards) || 0, knockout: Number(o.knockout) || 0 } };
}

/** HAPUS SEMUA pertandingan, kartu, grup, dan urutan koin futsal (mulai dari nol; tim dan pemain tetap). Admin saja; konfirmasi diketik di UI. */
export async function deleteAllFutsal(): Promise<ActionResult<DeleteAllFutsalResult>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_futsal_delete_all");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[admin_futsal_delete_all] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = asRecord(data);
  return { ok: true, data: { matches: Number(o.matches) || 0, cards: Number(o.cards) || 0, groupTeams: Number(o.group_teams) || 0 } };
}
