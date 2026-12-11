"use server";

import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import { setSubmissionOpenSchema, setSubmissionsOpenSchema } from "@/lib/schemas/submit";
import { createClient } from "@/lib/supabase/server";

/**
 * Buka atau tutup pengumpulan satu lomba (`admin_set_submission_open`). Peran dicek di proxy dan di dalam fungsi database;
 * kiriman yang sudah masuk tidak berubah, hanya kiriman baru yang ditolak (`submission_closed`) selama tertutup.
 */
export async function setSubmissionOpen(input: unknown): Promise<ActionResult> {
  const parsed = setSubmissionOpenSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_submission_open", {
    p_contest: parsed.data.contest,
    p_open: parsed.data.open,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_submission_open] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

/**
 * Buka atau tutup pengumpulan SEMUA lomba sekaligus (`admin_set_submissions_open`): kedua lomba berubah dalam satu transaksi dan
 * audit dicatat per lomba yang benar-benar berubah. Peran dicek di proxy dan di dalam fungsi database.
 */
export async function setSubmissionsOpen(input: unknown): Promise<ActionResult> {
  const parsed = setSubmissionsOpenSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_submissions_open", { p_open: parsed.data.open });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_submissions_open] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

/**
 * HAPUS semua kiriman semua tim di kedua lomba (`admin_reset_submissions`). Saklar buka/tutup tidak berubah. Tidak bisa dibatalkan;
 * konfirmasi diketik di UI. Peran dicek di proxy dan di dalam fungsi database.
 */
export async function resetSubmissions(): Promise<ActionResult<{ scratch: number; website: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_reset_submissions");
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_reset_submissions] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  const o = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  return { ok: true, data: { scratch: Number(o.scratch) || 0, website: Number(o.website) || 0 } };
}
