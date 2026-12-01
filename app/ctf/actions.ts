"use server";

import { mapIntegrity, mapReportOutcome } from "@/lib/ctf/data";
import type { IntegrityState, ReportOutcome } from "@/lib/ctf/integrity";
import { parseCommandLine } from "@/lib/ctf/terminal";
import { mapRpcError } from "@/lib/errors";
import type { HintView, SubmitOutcome } from "@/lib/ctf/view";
import type { ActionResult } from "@/lib/schemas/common";
import {
  heartbeatSchema,
  reportEventSchema,
  runTerminalSchema,
  submitFlagSchema,
  unlockHintSchema,
} from "@/lib/schemas/ctf";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

const INVALID = {
  ok: false,
  message: "Input tidak valid.",
  code: "invalid_input",
  retryable: false,
} as const;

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
    if (!mapped.code && !mapped.retryable)
      console.error("[ctf_submit_flag] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  const r = data as Record<string, unknown>;
  if (r.result === "correct") {
    return {
      ok: true,
      data: {
        result: "correct",
        pointsAwarded: Number(r.points_awarded) || 0,
        hintPenalty: Number(r.hint_penalty) || 0,
        bonusPoints: Number(r.bonus_points) || 0,
        firstBlood: r.first_blood === true,
        solveRank: Number(r.solve_rank) || 0,
      },
    };
  }
  if (r.result === "incorrect")
    return { ok: true, data: { result: "incorrect", attempts: Number(r.attempts) || 0 } };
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
    if (!mapped.code && !mapped.retryable)
      console.error("[ctf_unlock_hint] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  const r = data as Record<string, unknown>;
  const paid = Number(r.cost_paid) || 0;
  return {
    ok: true,
    data: {
      level: Number(r.level) || parsed.data.level,
      cost: paid,
      unlocked: true,
      costPaid: paid,
      body: typeof r.body === "string" ? r.body : null,
    },
  };
}

/** Hasil satu perintah terminal: teks yang ditampilkan dan folder kerja sesudahnya. */
export type TerminalResult = { output: string; cwd: string; truncated: boolean };

/**
 * Jalankan satu baris di terminal soal (`ctf_terminal_exec`). Server hanya MENGURAI baris (kutip, pipe; sintaks yang tidak
 * didukung dijawab sebagai galat shell biasa, bukan kegagalan aksi); database yang menegakkan daftar perintah, jam, status
 * soal, prasyarat, dan batas laju. Tidak ada eksekusi shell sungguhan di mana pun. Memakai sesi tim, bukan service role.
 */
export async function runTerminal(input: unknown): Promise<ActionResult<TerminalResult>> {
  const parsed = runTerminalSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const cmd = parseCommandLine(parsed.data.line);
  if (!cmd.ok) return { ok: true, data: { output: cmd.error, cwd: parsed.data.cwd, truncated: false } };
  if (cmd.pipeline.length === 0)
    return { ok: true, data: { output: "", cwd: parsed.data.cwd, truncated: false } };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ctf_terminal_exec", {
    p_challenge: parsed.data.challengeId,
    p_cwd: parsed.data.cwd,
    p_pipeline: cmd.pipeline as unknown as Json,
    p_raw: cmd.raw,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable)
      console.error("[ctf_terminal_exec] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  const r = data as Record<string, unknown>;
  return {
    ok: true,
    data: {
      output: typeof r.output === "string" ? r.output : "",
      cwd: typeof r.cwd === "string" ? r.cwd : parsed.data.cwd,
      truncated: r.truncated === true,
    },
  };
}

/**
 * Detak halaman CTF tim (±20 detik): mendaftarkan perangkat utama dan mengembalikan mode, jadwal potongan, hitungan pelanggaran,
 * dan keadaan jam. Mode `off` berarti penjaga tidak aktif. Tidak pernah memotong poin kecuali perangkat kedua terdeteksi.
 */
export async function ctfHeartbeat(input: unknown): Promise<ActionResult<IntegrityState>> {
  const parsed = heartbeatSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ctf_heartbeat", { p_device: parsed.data.device });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable)
      console.error("[ctf_heartbeat] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: mapIntegrity(data) };
}

/**
 * Lapor satu kejadian integritas (pindah tab/window, keluar layar penuh, tab kedua, atau kejadian yang hanya dicatat). Database
 * yang memutuskan dihitung atau tidak, nominal potongan, dan batas skor 0; `key` unik per kejadian sehingga kirim ulang aman.
 */
export async function reportCtfEvent(input: unknown): Promise<ActionResult<ReportOutcome>> {
  const parsed = reportEventSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ctf_report_event", {
    p_key: parsed.data.key,
    p_kind: parsed.data.kind,
    ...(parsed.data.durationMs !== undefined ? { p_duration_ms: parsed.data.durationMs } : {}),
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable)
      console.error("[ctf_report_event] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: mapReportOutcome(data) };
}
