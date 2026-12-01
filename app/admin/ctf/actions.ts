"use server";

import { challengePayload, importPayload } from "@/lib/ctf/payload";
import { parseCommandLine } from "@/lib/ctf/terminal";
import { mapRpcError } from "@/lib/errors";
import {
  adjustScoreSchema,
  announcementSchema,
  challengeIdSchema,
  challengeStatusSchema,
  ctfActionSchema,
  freezeSchema,
  importChallengesSchema,
  integritySchema,
  phasesSchema,
  runTerminalSchema,
  saveChallengeSchema,
  scoringSchema,
  startPhaseSchema,
  testFlagSchema,
  voidViolationSchema,
} from "@/lib/schemas/ctf";
import type { ActionResult } from "@/lib/schemas/common";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/**
 * Aksi admin untuk modul CTF. Peran admin dicek di proxy dan di tiap fungsi database (`app_role()`), bukan di sini; semua aksi
 * memakai sesi pengguna (bukan service role). Aturan jam, fase, alasan wajib, dan audit_log ditegakkan database.
 */
const INVALID = {
  ok: false,
  message: "Input tidak valid.",
  code: "invalid_input",
  retryable: false,
} as const;

function failed(
  label: string,
  error: { message?: string } | null,
): { ok: false; message: string; code: string | null; retryable: boolean } {
  const mapped = mapRpcError(error ?? { message: "empty" });
  if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, error?.message);
  return { ok: false, ...mapped };
}

export async function setCtfState(input: unknown): Promise<ActionResult> {
  const parsed = ctfActionSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_set_state", { p_action: parsed.data.action });
  return error ? failed("admin_ctf_set_state", error) : { ok: true, data: undefined };
}

/**
 * Mulai sebuah fase sekarang tanpa menunggu waktunya (jam dimajukan ke awal fase itu). Hanya fase di depan fase yang sedang
 * berjalan; database menolak fase sekarang/yang sudah lewat, sebelum mulai, dan sesudah selesai.
 */
export async function startPhaseNow(input: unknown): Promise<ActionResult> {
  const parsed = startPhaseSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_start_phase", { p_phase: parsed.data.phaseId });
  return error ? failed("admin_ctf_start_phase", error) : { ok: true, data: undefined };
}

export async function savePhases(input: unknown): Promise<ActionResult> {
  const parsed = phasesSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const phases = parsed.data.phases.map((p) => ({
    ...(p.id ? { id: p.id } : {}),
    name: p.name,
    duration_min: p.durationMin,
    hints_free: p.hintsFree,
  }));
  const { error } = await supabase.rpc("admin_ctf_save_phases", { p_phases: phases as Json });
  return error ? failed("admin_ctf_save_phases", error) : { ok: true, data: undefined };
}

/** Parameter skor dinamis (turun per solve, lantai, bonus First Blood). Hanya sebelum kompetisi mulai; database menolak sesudahnya. */
export async function saveScoring(input: unknown): Promise<ActionResult> {
  const parsed = scoringSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_save_scoring", {
    p: {
      decay_pct: parsed.data.decayPct,
      floor_pct: parsed.data.floorPct,
      first_blood_pct: parsed.data.firstBloodPct,
    } as Json,
  });
  return error ? failed("admin_ctf_save_scoring", error) : { ok: true, data: undefined };
}

/**
 * Bekukan atau buka beku papan skor publik (tim dan layar display). Admin tetap melihat data langsung; dibuka lagi saat
 * pengumuman pemenang.
 */
export async function setScoreboardFreeze(input: unknown): Promise<ActionResult> {
  const parsed = freezeSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_set_freeze", { p_frozen: parsed.data.frozen });
  return error ? failed("admin_ctf_set_freeze", error) : { ok: true, data: undefined };
}

export async function postAnnouncement(input: unknown): Promise<ActionResult> {
  const parsed = announcementSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_post_announcement", { p_body: parsed.data.body });
  return error ? failed("admin_ctf_post_announcement", error) : { ok: true, data: undefined };
}

export async function adjustScore(input: unknown): Promise<ActionResult<number>> {
  const parsed = adjustScoreSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_adjust_score", {
    p_team: parsed.data.teamId,
    p_delta: parsed.data.delta,
    p_reason: parsed.data.reason,
  });
  return error || typeof data !== "number" ? failed("admin_ctf_adjust_score", error) : { ok: true, data };
}

/** Reset latihan: hapus solve, percobaan, koreksi, pengumuman dan kembalikan jam ke setup. Ditolak saat kompetisi berjalan. */
export async function resetCtf(): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_reset");
  return error ? failed("admin_ctf_reset", error) : { ok: true, data: undefined };
}

/** Simpan challenge (buat baru bila tanpa id). Mengembalikan id. Flag dan hint disimpan dalam satu transaksi. */
export async function saveChallenge(input: unknown): Promise<ActionResult<string>> {
  const parsed = saveChallengeSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      message: first?.message ? `Input tidak valid: ${first.message}` : "Input tidak valid.",
      code: "invalid_input",
      retryable: false,
    };
  }
  const payload = challengePayload(parsed.data);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_save_challenge", { p: payload as Json });
  return error || typeof data !== "string" ? failed("admin_ctf_save_challenge", error) : { ok: true, data };
}

export async function setChallengeStatus(input: unknown): Promise<ActionResult> {
  const parsed = challengeStatusSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_set_status", {
    p_id: parsed.data.id,
    p_status: parsed.data.status,
    ...(parsed.data.reason ? { p_reason: parsed.data.reason } : {}),
  });
  return error ? failed("admin_ctf_set_status", error) : { ok: true, data: undefined };
}

/**
 * Hapus permanen satu challenge (`admin_ctf_delete_challenge`). Database menolak (`challenge_in_use`) bila tim sudah mengerjakannya;
 * soal seperti itu harus diarsipkan. Mengembalikan judul dan daftar soal yang kehilangan prasyarat.
 */
export async function deleteChallenge(
  input: unknown,
): Promise<ActionResult<{ title: string; dependents: string[] }>> {
  const parsed = challengeIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_delete_challenge", { p_id: parsed.data.id });
  if (error || !data || typeof data !== "object" || Array.isArray(data))
    return failed("admin_ctf_delete_challenge", error);
  const r = data as Record<string, unknown>;
  return {
    ok: true,
    data: {
      title: typeof r.title === "string" ? r.title : "",
      dependents: Array.isArray(r.dependents)
        ? r.dependents.filter((x): x is string => typeof x === "string")
        : [],
    },
  };
}

export async function duplicateChallenge(input: unknown): Promise<ActionResult<string>> {
  const parsed = challengeIdSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_duplicate", { p_id: parsed.data.id });
  return error || typeof data !== "string" ? failed("admin_ctf_duplicate", error) : { ok: true, data };
}

/** Uji flag sebelum terbit: hanya benar/salah, tidak mencatat submission atau poin. */
export async function testFlag(input: unknown): Promise<ActionResult<boolean>> {
  const parsed = testFlagSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_test_flag", {
    p_id: parsed.data.id,
    p_answer: parsed.data.answer,
  });
  return error || typeof data !== "boolean" ? failed("admin_ctf_test_flag", error) : { ok: true, data };
}

export type ImportChallengesSummary = { created: number; skipped: number; published: number };

/**
 * Impor challenge dari CSV (`admin_ctf_import_challenges`): semua baris dalam satu transaksi (satu baris yang ditolak database
 * membatalkan semuanya). Judul yang sudah ada dilewati, bukan ditimpa. Challenge baru berstatus Draft, atau Terbit bila `publish`.
 * Berkas diurai di peramban dan database memvalidasi ulang tiap baris dengan aturan form builder.
 */
export async function importChallenges(input: unknown): Promise<ActionResult<ImportChallengesSummary>> {
  const parsed = importChallengesSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_import_challenges", {
    p_rows: parsed.data.rows.map(importPayload) as Json,
    p_publish: parsed.data.publish,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data))
    return failed("admin_ctf_import_challenges", error);
  const r = data as Record<string, unknown>;
  return {
    ok: true,
    data: {
      created: Number(r.created) || 0,
      skipped: Number(r.skipped) || 0,
      published: Number(r.published) || 0,
    },
  };
}

/**
 * Kotak coba terminal di builder admin (`admin_ctf_terminal_exec`): penerjemah yang sama dengan tim, tanpa gerbang jam/status
 * dan tanpa catatan. Hanya untuk challenge yang sudah tersimpan.
 */
export async function runAdminTerminal(
  input: unknown,
): Promise<ActionResult<{ output: string; cwd: string; truncated: boolean }>> {
  const parsed = runTerminalSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const cmd = parseCommandLine(parsed.data.line);
  if (!cmd.ok) return { ok: true, data: { output: cmd.error, cwd: parsed.data.cwd, truncated: false } };
  if (cmd.pipeline.length === 0)
    return { ok: true, data: { output: "", cwd: parsed.data.cwd, truncated: false } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ctf_terminal_exec", {
    p_challenge: parsed.data.challengeId,
    p_cwd: parsed.data.cwd,
    p_pipeline: cmd.pipeline as unknown as Json,
    p_raw: cmd.raw,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data))
    return failed("admin_ctf_terminal_exec", error);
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

/** Mode integritas (off/log/strict) dan jadwal potongan. Mode boleh kapan saja; jadwal hanya sebelum kompetisi mulai (database menolak sesudahnya). */
export async function saveIntegrity(input: unknown): Promise<ActionResult> {
  const parsed = integritySchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_save_integrity", {
    p: { mode: parsed.data.mode, ...(parsed.data.steps ? { steps: parsed.data.steps } : {}) } as Json,
  });
  return error ? failed("admin_ctf_save_integrity", error) : { ok: true, data: undefined };
}

/** Batalkan satu pelanggaran (salah deteksi): poin dikembalikan, hitungan berkurang, tercatat di audit. Alasan wajib. */
export async function voidViolation(input: unknown): Promise<ActionResult> {
  const parsed = voidViolationSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ctf_void_violation", {
    p_event: parsed.data.eventId,
    p_reason: parsed.data.reason,
  });
  return error ? failed("admin_ctf_void_violation", error) : { ok: true, data: undefined };
}
