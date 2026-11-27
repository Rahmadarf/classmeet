"use server";

import { requireAdmin } from "@/lib/admin/require-admin";
import { qrDataUrl } from "@/lib/admin/qr-png";
import { loadTeamPool, provisionTeam } from "@/lib/admin/team-provision";
import { mapRpcError } from "@/lib/errors";
import { formatTeamQr } from "@/lib/qr";
import type { ActionResult } from "@/lib/schemas/common";
import {
  adjustCashSchema,
  createTeamSchema,
  deleteTeamSchema,
  renameTeamSchema,
  viewTeamQrSchema,
} from "@/lib/schemas/admin";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient, ServiceKeyMissing } from "@/lib/supabase/service";

/**
 * Koreksi saldo (`admin_adjust_cash`, docs/04 §3.5): selisih bilangan bulat bukan nol + alasan wajib. Hanya admin
 * (dicek di proxy dan di dalam fungsi). Tercatat di `audit_log` oleh database; satu-satunya cara membatalkan hadiah
 * yang salah. Mengurangi lebih dari saldo bebas ditolak (`insufficient_cash`).
 */
export async function adjustCash(input: unknown): Promise<ActionResult<{ after: number }>> {
  const parsed = adjustCashSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message: "Isi selisih (bukan nol) dan alasan minimal 3 huruf.",
      code: "invalid_input",
      retryable: false,
    };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_adjust_cash", {
    p_team_id: parsed.data.teamId,
    p_delta: parsed.data.delta,
    p_reason: parsed.data.reason,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_adjust_cash] galat tak terduga:", error.message);
    return {
      ok: false,
      ...mapped,
      message:
        mapped.code === "insufficient_cash"
          ? "Saldo bebas tim tidak cukup untuk pengurangan ini."
          : mapped.message,
    };
  }
  return { ok: true, data: { after: Number(data) } };
}

export type NewTeam = { teamId: string; name: string; username: string; qr: string | null };

/**
 * Tambah tim baru (akun tim = Supabase Auth user dengan kata sandi = `qr_token`, sama seperti skrip seed). Dibuat dengan service
 * role setelah peran admin diperiksa. Username (`timN`), `qr_token`, dan kode cadangan dibuat otomatis. Mengembalikan QR sebagai
 * GAMBAR (data URI); token tidak dikembalikan sebagai teks dan tidak dicatat. Tim mulai dengan saldo 0. Tercatat di audit.
 */
export async function createTeam(input: unknown): Promise<ActionResult<NewTeam>> {
  const parsed = createTeamSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Nama tim 2–40 huruf.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const adminId = await requireAdmin(supabase);
  if (!adminId) return { ok: false, message: "Hanya admin.", code: "forbidden", retryable: false };

  let svc: ReturnType<typeof createServiceClient>;
  try {
    svc = createServiceClient();
  } catch (e) {
    if (e instanceof ServiceKeyMissing)
      return {
        ok: false,
        message:
          "Kunci layanan server belum diatur (SUPABASE_SERVICE_ROLE_KEY di .env.local), lalu mulai ulang server.",
        code: "service_key_missing",
        retryable: false,
      };
    throw e;
  }

  const pool = await loadTeamPool(svc);
  const made = await provisionTeam(svc, adminId, parsed.data.name, pool);
  if (!made.ok) return made;
  const { id, name, username, token } = made;
  const qr = await qrDataUrl(formatTeamQr({ username, token }));
  return { ok: true, data: { teamId: id, name, username, qr } };
}

/**
 * Ganti nama tim (`admin_rename_team`): boleh di semua status game (nama hanya label; saldo, aset, dan riwayat terhubung lewat id).
 * Hanya admin (dicek di database); nama kembar tanpa membedakan huruf ditolak (`team_name_taken`). Nama di tabel tim dan profil
 * berubah sekaligus; QR, username, dan kode cadangan tidak. Nama lama dan baru tercatat di audit (`rename_team`). Tanpa kunci service role.
 */
export async function renameTeam(input: unknown): Promise<ActionResult<{ name: string }>> {
  const parsed = renameTeamSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Nama tim 2–40 huruf.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_rename_team", {
    p_team_id: parsed.data.teamId,
    p_name: parsed.data.name,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_rename_team] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: { name: String(data) } };
}

export type TeamQrView = { teamId: string; name: string; username: string; qr: string | null };

/**
 * Lihat kartu QR tim yang sudah ada (menggantikan "Ganti QR"). Hanya admin. Rahasia dibaca dengan service role, diubah jadi
 * GAMBAR (data URI) lalu dibuang: token tidak dikembalikan sebagai teks dan tidak dicatat. Tiap permintaan tercatat di audit
 * (`view_team_qr`) karena QR adalah kredensial tim.
 */
export async function getTeamQr(input: unknown): Promise<ActionResult<TeamQrView>> {
  const parsed = viewTeamQrSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Tim tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const adminId = await requireAdmin(supabase);
  if (!adminId) return { ok: false, message: "Hanya admin.", code: "forbidden", retryable: false };

  let svc: ReturnType<typeof createServiceClient>;
  try {
    svc = createServiceClient();
  } catch (e) {
    if (e instanceof ServiceKeyMissing)
      return {
        ok: false,
        message:
          "Kunci layanan server belum diatur (SUPABASE_SERVICE_ROLE_KEY di .env.local), lalu mulai ulang server.",
        code: "service_key_missing",
        retryable: false,
      };
    throw e;
  }

  const [{ data: team }, { data: profile }] = await Promise.all([
    svc.from("teams").select("name,qr_token").eq("id", parsed.data.teamId).maybeSingle(),
    svc.from("profiles").select("username").eq("id", parsed.data.teamId).maybeSingle(),
  ]);
  if (!team || !profile)
    return { ok: false, message: "Tim tidak ditemukan.", code: "team_not_found", retryable: false };

  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: "view_team_qr",
    payload: { team_id: parsed.data.teamId },
  });
  const qr = await qrDataUrl(formatTeamQr({ username: profile.username, token: team.qr_token }));
  return { ok: true, data: { teamId: parsed.data.teamId, name: team.name, username: profile.username, qr } };
}

/**
 * Hapus tim (`admin_delete_team`): HANYA saat status game `setup` (`game_not_setup` selain itu), hanya admin, dan ditolak bila tim
 * masih punya saldo/aset/riwayat (`team_has_activity`). Database menghapus tim, profil, dan akun Auth-nya dalam satu transaksi
 * serta mencatat `delete_team` di audit; tidak perlu kunci service role. Tidak bisa dibatalkan.
 */
export async function deleteTeam(input: unknown): Promise<ActionResult> {
  const parsed = deleteTeamSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Tim tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_delete_team", { p_team_id: parsed.data.teamId });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_delete_team] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}
