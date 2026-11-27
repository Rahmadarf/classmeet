"use server";

import { MAX_NEW_TEAMS, nameKey, tidy, validTeamName } from "@/lib/admin/members";
import { requireAdmin } from "@/lib/admin/require-admin";
import { loadTeamPool, provisionTeam } from "@/lib/admin/team-provision";
import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import { deleteMemberSchema, importMembersSchema, saveMemberSchema } from "@/lib/schemas/admin";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient, ServiceKeyMissing } from "@/lib/supabase/service";

const INVALID: ActionResult<never> = {
  ok: false,
  message: "Input tidak valid.",
  code: "invalid_input",
  retryable: false,
};

export type ImportSummary = { teams: number; removed: number; added: number; created: number };


/**
 * Impor anggota tim (`admin_import_team_members`): MENGGANTI seluruh anggota tiap tim yang ada di berkas (tim lain tidak
 * tersentuh). Dengan `createMissing`, nama tim di berkas yang belum ada dibuat lebih dulu (akun, QR, kode cadangan; sama dengan
 * tombol Tambah tim, tercatat `create_team` di audit) lewat service role setelah peran admin diperiksa. Tim baru dibuat
 * SEBELUM anggota disimpan dan tidak ikut dibatalkan bila penyimpanan anggota gagal; mengulang impor memakai tim yang sudah
 * terbentuk. Penyimpanan anggota tetap satu transaksi, memakai sesi admin sendiri. Berkas diurai di peramban dan database
 * memvalidasi ulang. Nama dan kelas anggota tidak dicatat di log atau audit; yang tercatat hanya jumlah.
 */
export async function importTeamMembers(input: unknown): Promise<ActionResult<ImportSummary>> {
  const parsed = importMembersSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();

  let created = 0;
  if (parsed.data.createMissing) {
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
    const missing = new Map<string, string>(); // kunci nama -> nama (penulisan pertama di berkas)
    for (const r of parsed.data.rows) {
      const key = nameKey(r.team);
      if (!pool.names.has(key) && !missing.has(key)) missing.set(key, tidy(r.team));
    }
    if (missing.size > MAX_NEW_TEAMS)
      return {
        ok: false,
        message: `Terlalu banyak tim baru (${missing.size}); maksimal ${MAX_NEW_TEAMS} per impor. Periksa nama tim di berkas.`,
        code: "invalid_input",
        retryable: false,
      };
    const tooLong = [...missing.values()].find((n) => !validTeamName(n));
    if (tooLong)
      return {
        ok: false,
        message: `Nama tim "${tooLong}" harus 2–40 huruf agar bisa dibuat otomatis.`,
        code: "invalid_input",
        retryable: false,
      };
    for (const name of missing.values()) {
      const made = await provisionTeam(svc, adminId, name, pool);
      if (!made.ok)
        return {
          ...made,
          message: `${made.message} (tim "${name}"; ${created} tim baru sudah dibuat, ulangi impor untuk melanjutkan.)`,
        };
      created++;
    }
  }

  const { data, error } = await supabase.rpc("admin_import_team_members", { p_rows: parsed.data.rows });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_import_team_members] galat tak terduga:", error.message);
    return {
      ok: false,
      ...mapped,
      message:
        mapped.code === "team_not_found"
          ? "Ada nama tim di berkas yang tidak ditemukan. Muat ulang daftar tim lalu coba lagi."
          : created > 0
            ? `${mapped.message} (${created} tim baru sudah dibuat; ulangi impor untuk menyimpan anggotanya.)`
            : mapped.message,
    };
  }
  const r = (data ?? {}) as { teams?: number; removed?: number; added?: number };
  return { ok: true, data: { teams: r.teams ?? 0, removed: r.removed ?? 0, added: r.added ?? 0, created } };
}

/** Tambah atau ubah satu anggota (`admin_upsert_team_member`). */
export async function saveTeamMember(input: unknown): Promise<ActionResult<{ memberId: number }>> {
  const parsed = saveMemberSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: "Isi nama anggota (maksimal 80 huruf).",
      code: "invalid_input",
      retryable: false,
    };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_upsert_team_member", {
    p_member_id: v.memberId as unknown as number,
    p_team_id: v.teamId,
    p_name: v.name,
    p_class: (v.className === "" ? null : v.className) as unknown as string,
    p_captain: v.captain,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_upsert_team_member] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: { memberId: Number(data) } };
}

/** Hapus satu anggota (`admin_delete_team_member`). */
export async function deleteTeamMember(input: unknown): Promise<ActionResult> {
  const parsed = deleteMemberSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_delete_team_member", { p_member_id: parsed.data.memberId });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_delete_team_member] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}
