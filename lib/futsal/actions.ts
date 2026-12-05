"use server";

import { mapRpcError } from "@/lib/errors";
import {
  addCardSchema,
  createMatchSchema,
  finishMatchSchema,
  goalSchema,
  matchIdSchema,
  removeCardSchema,
  rosterSchema,
} from "@/lib/schemas/futsal";
import type { ActionResult } from "@/lib/schemas/common";
import { createClient } from "@/lib/supabase/server";
import { fetchFutsalRoster } from "./data";
import type { RosterPlayer } from "./standings";

/**
 * Aksi pertandingan berjalan yang dipakai admin (/admin/futsal) dan PIC (/pic/futsal). Peran dicek di dalam fungsi SQL
 * (`futsal_require_editor`: hanya admin dan pic), proxy hanya mengatur tampilan halaman. Semua tipis: validasi zod -> RPC -> pesan ramah.
 */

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

export async function startMatch(input: unknown): Promise<ActionResult> {
  const parsed = matchIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("futsal_match_start", () => supabase.rpc("futsal_match_start", { p_match: parsed.data.matchId }));
}

/** Gol +1 / -1 untuk satu sisi. Skor terbaru tidak dikembalikan: papan mengambil ulang lewat sinyal realtime. */
export async function changeGoal(input: unknown): Promise<ActionResult> {
  const parsed = goalSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("futsal_goal", () =>
    supabase.rpc("futsal_goal", { p_match: parsed.data.matchId, p_side: parsed.data.side, p_delta: parsed.data.delta }),
  );
}

export async function finishMatch(input: unknown): Promise<ActionResult> {
  const parsed = finishMatchSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("futsal_match_finish", () =>
    supabase.rpc("futsal_match_finish", { p_match: parsed.data.matchId, p_result: parsed.data.result, p_wo: parsed.data.wo ?? null }),
  );
}

/** Hasil catat kartu: `kind` bisa "red" walau yang dikirim kuning (kuning kedua pemain yang sama otomatis menjadi merah, `secondYellow`). */
export type AddCardResult = { kind: "yellow" | "red"; secondYellow: boolean };

export async function addCard(input: unknown): Promise<ActionResult<AddCardResult>> {
  const parsed = addCardSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("futsal_card_add", {
    p_match: parsed.data.matchId,
    p_member: parsed.data.memberId,
    p_kind: parsed.data.kind,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable) console.error("[futsal_card_add] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  return { ok: true, data: { kind: o.kind === "red" ? "red" : "yellow", secondYellow: o.second_yellow === true } };
}

export async function removeCard(input: unknown): Promise<ActionResult> {
  const parsed = removeCardSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("futsal_card_remove", () => supabase.rpc("futsal_card_remove", { p_card: parsed.data.cardId }));
}

/** Pemain satu tim untuk pemilih kartu (hanya id + nama + kapten). */
export async function loadRoster(input: unknown): Promise<ActionResult<RosterPlayer[]>> {
  const parsed = rosterSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const roster = await fetchFutsalRoster(supabase, parsed.data.teamId, parsed.data.matchId ?? null);
  if (!roster) return { ok: false, message: "Daftar pemain belum bisa dimuat. Coba lagi.", code: null, retryable: true };
  return { ok: true, data: roster };
}

// ---- jadwal: admin dan PIC (`admin_futsal_match_create/delete` mengizinkan keduanya; PIC hanya menghapus yang belum mulai) ----

export async function createMatch(input: unknown): Promise<ActionResult> {
  const parsed = createMatchSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("admin_futsal_match_create", () =>
    supabase.rpc("admin_futsal_match_create", {
      p_team_a: parsed.data.teamA,
      p_team_b: parsed.data.teamB,
      p_kickoff: parsed.data.kickoffAt ?? null,
      p_label: parsed.data.label ?? null,
      p_phase: parsed.data.phase ?? "group",
      p_grp: parsed.data.grp ?? null,
      p_match_no: parsed.data.matchNo ?? null,
      p_slot: parsed.data.slot ?? null,
    }),
  );
}

export async function deleteMatch(input: unknown): Promise<ActionResult> {
  const parsed = matchIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  return run("admin_futsal_match_delete", () => supabase.rpc("admin_futsal_match_delete", { p_match: parsed.data.matchId }));
}
