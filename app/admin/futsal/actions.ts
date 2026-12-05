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

/** Jumlah data futsal yang dihapus `admin_futsal_reset`. */
export type ResetFutsalResult = { matches: number; cards: number; groupTeams: number };

/** Hapus SEMUA pertandingan, kartu, grup, dan urutan koin futsal (tim dan pemain tetap). Admin saja; konfirmasi diketik di UI. */
export async function resetFutsal(): Promise<ActionResult<ResetFutsalResult>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_futsal_reset");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[admin_futsal_reset] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  return { ok: true, data: { matches: Number(o.matches) || 0, cards: Number(o.cards) || 0, groupTeams: Number(o.group_teams) || 0 } };
}
