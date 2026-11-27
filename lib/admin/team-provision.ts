import { randomUUID } from "node:crypto";
import { makeShortCode, nextNumber } from "@/lib/admin/accounts";
import { nameKey, tidy, validTeamName } from "@/lib/admin/members";
import { authEmail } from "@/lib/qr";
import type { createServiceClient } from "@/lib/supabase/service";

/**
 * Pembuatan akun tim (Supabase Auth user dengan kata sandi = `qr_token`, sama seperti skrip seed). Dipakai tombol Tambah tim
 * (`createTeam`) dan impor anggota yang membuat tim baru otomatis. HANYA dipanggil dari server action setelah peran admin
 * diperiksa: memakai klien service role.
 */

export type ServiceClient = ReturnType<typeof createServiceClient>;

/** Nama, kode cadangan, dan username yang sudah dipakai; diperbarui setiap kali tim dibuat supaya pembuatan berurutan tidak bentrok. */
export type TeamPool = { names: Set<string>; shortCodes: Set<string>; usernames: string[] };

export type ProvisionFailure = { ok: false; message: string; code: string | null; retryable: boolean };
export type Provisioned = { ok: true; id: string; name: string; username: string; token: string };

export async function loadTeamPool(svc: ServiceClient): Promise<TeamPool> {
  const [{ data: teamRows }, { data: profileRows }] = await Promise.all([
    svc.from("teams").select("name,short_code"),
    svc.from("profiles").select("username").like("username", "tim%"),
  ]);
  return {
    names: new Set((teamRows ?? []).map((t) => nameKey(t.name))),
    shortCodes: new Set((teamRows ?? []).map((t) => t.short_code)),
    usernames: (profileRows ?? []).map((p) => p.username),
  };
}

/**
 * Buat satu tim: akun Auth, profil, baris tim (saldo 0), dan catatan audit `create_team`. Gagal di tengah jalan membatalkan
 * yang sudah dibuat. `pool` diperbarui bila berhasil.
 */
export async function provisionTeam(
  svc: ServiceClient,
  adminId: string,
  rawName: string,
  pool: TeamPool,
): Promise<Provisioned | ProvisionFailure> {
  const name = tidy(rawName);
  if (!validTeamName(name))
    return { ok: false, message: "Nama tim 2–40 huruf.", code: "invalid_input", retryable: false };
  if (pool.names.has(nameKey(name)))
    return { ok: false, message: "Nama tim sudah dipakai.", code: "team_name_taken", retryable: false };

  const username = `tim${nextNumber("tim", pool.usernames)}`;
  const shortCode = makeShortCode(pool.shortCodes);
  const token = randomUUID();

  const created = await svc.auth.admin.createUser({
    email: authEmail(username),
    password: token,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    console.error("[createTeam] createUser gagal:", created.error?.message);
    return { ok: false, message: "Akun tim gagal dibuat.", code: null, retryable: true };
  }
  const id = created.data.user.id;
  const rollback = async () => {
    await svc.from("teams").delete().eq("id", id);
    await svc.from("profiles").delete().eq("id", id);
    await svc.auth.admin.deleteUser(id);
  };
  const profile = await svc.from("profiles").insert({ id, username, role: "team", display_name: name });
  if (profile.error) {
    await rollback();
    return { ok: false, message: "Profil tim gagal dibuat.", code: null, retryable: true };
  }
  const team = await svc.from("teams").insert({ id, name, qr_token: token, short_code: shortCode });
  if (team.error) {
    await rollback();
    return { ok: false, message: "Tim gagal dibuat.", code: null, retryable: true };
  }
  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: "create_team",
    payload: { team_id: id, name, username },
  });
  pool.names.add(nameKey(name));
  pool.shortCodes.add(shortCode);
  pool.usernames.push(username);
  return { ok: true, id, name, username, token };
}
