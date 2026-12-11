"use server";

import { nextNumber, nextPostNumber, postDisplayName } from "@/lib/admin/accounts";
import { requireAdmin } from "@/lib/admin/require-admin";
import { mapRpcError } from "@/lib/errors";
import { authEmail } from "@/lib/qr";
import type { ActionResult } from "@/lib/schemas/common";
import { splitPostName } from "@/lib/guard/data";
import {
  cancelPosRoundSchema,
  createPostSchema,
  deletePostSchema,
  resetPostPasswordSchema,
  updatePostSchema,
} from "@/lib/schemas/admin";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient, ServiceKeyMissing } from "@/lib/supabase/service";

/**
 * Batalkan ronde pos yang macet (lobi atau berjalan), mis. tim juara tidak datang untuk klaim dan guard tidak bisa menutup. Hadiah yang sudah
 * diklaim tetap. Hanya admin (`admin_pos_round_cancel`); tercatat di audit. Ketersediaan pos otomatis (tidak ada saklar manual lagi).
 */
export async function cancelPosRound(input: unknown): Promise<ActionResult> {
  const parsed = cancelPosRoundSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_pos_round_cancel", { p_post_id: parsed.data.postId });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_pos_round_cancel] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}

/** Aturan ronde formulir → argumen RPC (menit → detik). Kosong untuk lomba. */
function rulesArgs(rules: { maxTeams: number; durationMinutes: number | null; prizes: number[] } | undefined) {
  return rules
    ? {
        p_max_teams: rules.maxTeams,
        // tanpa timer = argumen dihilangkan (null di database)
        ...(rules.durationMinutes === null ? {} : { p_duration_sec: rules.durationMinutes * 60 }),
        p_prize_amounts: rules.prizes,
      }
    : {};
}

export type NewPost = { postId: string; name: string; guardUsername: string; kind: "rally" | "lomba" };

/**
 * Tambah pos (rally) atau lomba beserta akunnya. Pos rally: akun role `guard`, username `guardN`, nama "Pos N · ...".
 * Lomba: akun role `pic`, username `picN`, nama "Lomba N · ..." (tanpa saklar buka/tutup). Akun (Supabase Auth) dibuat dengan
 * service role setelah peran admin diperiksa; barisnya dibuat lewat `admin_upsert_post` memakai sesi admin sendiri
 * (divalidasi dan diaudit database; ia mencocokkan jenis dengan role pemegang), bersama aturan ronde pos rally (kuota tim, batas waktu, hadiah juara).
 * Ketersediaan pos rally otomatis (database): Tersedia hanya saat game berjalan, aturannya lengkap, dan slot belum penuh.
 * Kata sandi awal diisi admin dan tidak dikembalikan atau dicatat.
 */
export async function createPost(input: unknown): Promise<ActionResult<NewPost>> {
  const parsed = createPostSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message:
        "Nama game dan lokasi 2+ huruf, kata sandi minimal 8 karakter; pos rally perlu kuota tim, batas waktu, dan hadiah juara.",
      code: "invalid_input",
      retryable: false,
    };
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

  const kind = parsed.data.kind;
  const isLomba = kind === "lomba";
  const prefix = isLomba ? "pic" : "guard";
  const [{ data: guards }, { data: posts }] = await Promise.all([
    svc.from("profiles").select("username").like("username", `${prefix}%`),
    svc.from("posts").select("name"),
  ]);
  const n = nextNumber(
    prefix,
    (guards ?? []).map((g) => g.username),
  );
  const guardUsername = `${prefix}${n}`;
  const postNo = nextPostNumber(
    (posts ?? []).map((p) => p.name),
    kind,
  );
  const name = postDisplayName(postNo, parsed.data.gameName, kind);

  const created = await svc.auth.admin.createUser({
    email: authEmail(guardUsername),
    password: parsed.data.password,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    console.error("[createPost] createUser gagal:", created.error?.message);
    return {
      ok: false,
      message: `Akun ${isLomba ? "PIC" : "penjaga"} gagal dibuat (kata sandi terlalu lemah?).`,
      code: null,
      retryable: false,
    };
  }
  const guardId = created.data.user.id;
  const rollback = async () => {
    await svc.from("profiles").delete().eq("id", guardId);
    await svc.auth.admin.deleteUser(guardId);
  };
  const profile = await svc.from("profiles").insert({
    id: guardId,
    username: guardUsername,
    role: isLomba ? "pic" : "guard",
    display_name: parsed.data.picName || (isLomba ? `PIC Lomba ${postNo}` : `Penjaga Pos ${postNo}`),
  });
  if (profile.error) {
    await rollback();
    return {
      ok: false,
      message: `Profil ${isLomba ? "PIC" : "penjaga"} gagal dibuat.`,
      code: null,
      retryable: true,
    };
  }
  const { data: postId, error } = await supabase.rpc("admin_upsert_post", {
    p_post_id: null as unknown as string,
    p_name: name,
    p_location: parsed.data.location,
    p_guard_id: guardId,
    p_kind: kind,
    ...rulesArgs(isLomba ? undefined : parsed.data.rules),
  });
  if (error || !postId) {
    await rollback();
    const mapped = mapRpcError(error);
    return { ok: false, ...mapped };
  }
  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: isLomba ? "create_pic" : "create_guard",
    payload: {
      guard_id: guardId,
      username: guardUsername,
      post_id: postId,
      ...(parsed.data.picName ? { pic_name: parsed.data.picName } : {}),
    },
  });
  return { ok: true, data: { postId, name, guardUsername, kind } };
}

/**
 * Ubah nama game dan lokasi pos atau lomba (`admin_update_post`): boleh di semua status game (hanya label; hadiah terhubung lewat id).
 * Aturan ronde (`rules`: kuota tim, batas waktu, hadiah) disimpan lewat `admin_set_post_rules` SEBELUM nama/lokasi: hanya saat game `setup`
 * (`game_not_setup` selain itu, kecuali pos yang belum pernah dikonfigurasi), jadi penolakan tidak meninggalkan perubahan separuh.
 * Awalan nomor ("Pos 3 · " atau "Lomba 2 · ") dipertahankan dari nama yang tersimpan; jenis dan penjaga/PIC tidak berubah. Hanya admin
 * (dicek di database); tercatat di audit (`update_post`) dengan nilai sebelum dan sesudah. Tanpa kunci service role.
 */
export async function updatePost(input: unknown): Promise<ActionResult<{ name: string }>> {
  const parsed = updatePostSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message:
        "Nama game dan lokasi 2+ huruf; nama PIC 2+ huruf bila diisi; jumlah juara tidak boleh melebihi kuota tim.",
      code: "invalid_input",
      retryable: false,
    };
  const supabase = await createClient();
  const { data: current } = await supabase
    .from("posts")
    .select("name,guard_id")
    .eq("id", parsed.data.postId)
    .maybeSingle();
  if (!current)
    return { ok: false, message: "Pos tidak ditemukan.", code: "post_not_found", retryable: false };
  if (parsed.data.rules) {
    const r = parsed.data.rules;
    const { error: rulesError } = await supabase.rpc("admin_set_post_rules", {
      p_post_id: parsed.data.postId,
      p_max_teams: r.maxTeams,
      p_duration_sec: r.durationMinutes === null ? null : r.durationMinutes * 60,
      p_prize_amounts: r.prizes,
    });
    if (rulesError) {
      const mapped = mapRpcError(rulesError);
      if (!mapped.code && !mapped.retryable)
        console.error("[admin_set_post_rules] galat tak terduga:", rulesError.message);
      return { ok: false, ...mapped };
    }
  }
  const { label } = splitPostName(current.name);
  const name = label ? `${label} · ${parsed.data.gameName}` : parsed.data.gameName;
  const { error } = await supabase.rpc("admin_update_post", {
    p_post_id: parsed.data.postId,
    p_name: name,
    p_location: parsed.data.location,
  });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_update_post] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  // Nama PIC/penjaga = `profiles.display_name` akun pos. Tulis lewat service role setelah admin dipastikan (klien tidak punya hak ubah profil).
  const picName = parsed.data.picName;
  if (picName && current.guard_id) {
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
            "Nama dan lokasi tersimpan, tetapi nama PIC belum: kunci layanan server (SUPABASE_SERVICE_ROLE_KEY di .env.local) belum diatur.",
          code: "service_key_missing",
          retryable: false,
        };
      throw e;
    }
    const { data: before } = await svc
      .from("profiles")
      .select("display_name")
      .eq("id", current.guard_id)
      .maybeSingle();
    if (before?.display_name !== picName) {
      const upd = await svc.from("profiles").update({ display_name: picName }).eq("id", current.guard_id);
      if (upd.error) {
        console.error("[updatePost] ubah nama PIC gagal:", upd.error.message);
        return { ok: false, message: "Nama PIC gagal disimpan.", code: null, retryable: true };
      }
      await svc.from("audit_log").insert({
        actor_id: adminId,
        action: "update_pic_name",
        payload: {
          post_id: parsed.data.postId,
          guard_id: current.guard_id,
          from: before?.display_name ?? null,
          to: picName,
        },
      });
    }
  }
  return { ok: true, data: { name } };
}

/**
 * Atur ulang kata sandi akun penjaga (pos rally) atau PIC (lomba) milik sebuah pos. Admin diperiksa dulu, lalu kata sandi diganti
 * lewat Auth admin (service role). Kata sandi baru diisi admin dan tidak dikembalikan atau dicatat; audit (`reset_post_password`)
 * hanya memuat id pos dan akun. Sesi yang sedang berjalan tetap sampai habis; kata sandi baru dipakai untuk masuk berikutnya.
 */
export async function resetPostPassword(input: unknown): Promise<ActionResult> {
  const parsed = resetPostPasswordSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: "Kata sandi minimal 8 karakter.",
      code: "invalid_input",
      retryable: false,
    };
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

  const { data: post } = await svc
    .from("posts")
    .select("guard_id")
    .eq("id", parsed.data.postId)
    .maybeSingle();
  if (!post?.guard_id)
    return { ok: false, message: "Pos tidak ditemukan.", code: "post_not_found", retryable: false };
  const updated = await svc.auth.admin.updateUserById(post.guard_id, { password: parsed.data.password });
  if (updated.error) {
    console.error("[resetPostPassword] updateUserById gagal:", updated.error.message);
    return {
      ok: false,
      message: "Kata sandi gagal diganti (terlalu lemah?). Coba kata sandi lain.",
      code: null,
      retryable: false,
    };
  }
  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: "reset_post_password",
    payload: { post_id: parsed.data.postId, guard_id: post.guard_id },
  });
  return { ok: true, data: undefined };
}

/**
 * Hapus pos beserta akun penjaganya (`admin_delete_post`): HANYA saat status game `setup` (`game_not_setup` selain itu), hanya admin,
 * dan ditolak bila pos pernah memberi hadiah (`post_has_payouts`). Database menghapus pos, profil, dan akun Auth penjaga dalam satu
 * transaksi serta mencatat `delete_post` di audit. Tidak bisa dibatalkan.
 */
export async function deletePost(input: unknown): Promise<ActionResult> {
  const parsed = deletePostSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Pos tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_delete_post", { p_post_id: parsed.data.postId });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_delete_post] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: undefined };
}
