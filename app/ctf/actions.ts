"use server";

import { mapRpcError } from "@/lib/errors";
import type { HintView, SubmitOutcome } from "@/lib/ctf/view";
import type { ActionResult } from "@/lib/schemas/common";
import { submitFlagSchema, unlockHintSchema } from "@/lib/schemas/ctf";
import { createClient } from "@/lib/supabase/server";

const INVALID = { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false } as const;

/**
 * Kirim jawaban/flag (`ctf_submit_flag`). Memakai sesi pengguna (bukan service role), jadi `auth.uid()` di database adalah
 * tim yang sedang masuk. Benar/salah, poin, jam, laju, dan "sekali per challenge" diputuskan database; hasil yang
 * kembali tidak pernah memuat flag.
 */
export async function submitFlag(input: unknown): Promise<ActionResult<SubmitOutcome>> {
  const parsed = submitFlagSchema.safeParse(input);
  if (!parsed.success) return INVALID;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ctf_submit_flag", {
    p_challenge: parsed.data.challengeId,
    p_answer: parsed.data.answer,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable) console.error("[ctf_submit_flag] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  const r = data as Record<string, unknown>;
  if (r.result === "correct") {
    return { ok: true, data: { result: "correct", pointsAwarded: Number(r.points_awarded) || 0, hintPenalty: Number(r.hint_penalty) || 0 } };
  }
  if (r.result === "incorrect") return { ok: true, data: { result: "incorrect", attempts: Number(r.attempts) || 0 } };
  return { ok: true, data: { result: "already_solved" } };
}

/** Buka hint (`ctf_unlock_hint`): sekali per hint, bertahap, biaya dihitung database (gratis di fase warm-up). */
export async function unlockHint(input: unknown): Promise<ActionResult<HintView>> {
  const parsed = unlockHintSchema.safeParse(input);
  if (!parsed.success) return INVALID;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ctf_unlock_hint", {
    p_challenge: parsed.data.challengeId,
    p_level: parsed.data.level,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable) console.error("[ctf_unlock_hint] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  const r = data as Record<string, unknown>;
  const paid = Number(r.cost_paid) || 0;
  return {
    ok: true,
    data: { level: Number(r.level) || parsed.data.level, cost: paid, unlocked: true, costPaid: paid, body: typeof r.body === "string" ? r.body : null },
  };
}
