"use server";

import { headers } from "next/headers";
import { qrDataUrl } from "@/lib/admin/qr-png";
import { requireAdmin } from "@/lib/admin/require-admin";
import { generateLoginToken, hashLoginToken, loginLinkUrl, originFromHeaders } from "@/lib/auth/login-link";
import type { ActionResult } from "@/lib/schemas/common";
import { postLoginLinkSchema } from "@/lib/schemas/admin";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient, ServiceKeyMissing } from "@/lib/supabase/service";

/**
 * Link masuk akun penjaga/PIC milik sebuah pos atau lomba (scripts/sql/staff-login-links.sql; rute /masuk/[token]). Semua aksi: hanya admin
 * (diperiksa lebih dulu), lalu kunci layanan karena tabel tertutup untuk klien. Token asli HANYA dikembalikan sekali saat link dibuat (sebagai
 * URL dan gambar QR); database hanya menyimpan hash-nya, jadi link lama tidak bisa ditampilkan lagi (buat ulang = link lama mati).
 */
export type LoginLinkStatus = {
  active: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  useCount: number;
};

export type NewLoginLink = { url: string; qr: string | null; status: LoginLinkStatus };

const INVALID = { ok: false, message: "Pos tidak valid.", code: "invalid_input", retryable: false } as const;
const FORBIDDEN = { ok: false, message: "Hanya admin.", code: "forbidden", retryable: false } as const;

type Ctx = { adminId: string; svc: ReturnType<typeof createServiceClient>; guardId: string };

async function prepare(input: unknown): Promise<ActionResult<never> | { ctx: Ctx }> {
  const parsed = postLoginLinkSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const adminId = await requireAdmin(supabase);
  if (!adminId) return FORBIDDEN;
  let svc: ReturnType<typeof createServiceClient>;
  try {
    svc = createServiceClient();
  } catch (e) {
    if (e instanceof ServiceKeyMissing)
      return {
        ok: false,
        message: "Kunci layanan server belum diatur (SUPABASE_SERVICE_ROLE_KEY di .env.local), lalu mulai ulang server.",
        code: "service_key_missing",
        retryable: false,
      };
    throw e;
  }
  const { data: post } = await svc.from("posts").select("guard_id").eq("id", parsed.data.postId).maybeSingle();
  if (!post?.guard_id) return { ok: false, message: "Pos tidak ditemukan.", code: "post_not_found", retryable: false };
  return { ctx: { adminId, svc, guardId: post.guard_id } };
}

async function readStatus(svc: Ctx["svc"], guardId: string): Promise<LoginLinkStatus> {
  const { data } = await svc
    .from("staff_login_links")
    .select("created_at,last_used_at,use_count,revoked_at")
    .eq("user_id", guardId)
    .maybeSingle();
  return {
    active: !!data && data.revoked_at === null,
    createdAt: data?.created_at ?? null,
    lastUsedAt: data?.last_used_at ?? null,
    useCount: data?.use_count ?? 0,
  };
}

/** Status link akun pos ini (ada atau tidak, kapan dibuat dan terakhir dipakai). Tidak mengembalikan token. */
export async function getPostLoginLink(input: unknown): Promise<ActionResult<LoginLinkStatus>> {
  const p = await prepare(input);
  if ("ok" in p) return p;
  return { ok: true, data: await readStatus(p.ctx.svc, p.ctx.guardId) };
}

/** Buat link baru (token diputar; link lama langsung tidak berlaku). Tercatat di audit (`create_staff_login_link`), tanpa token. */
export async function createPostLoginLink(input: unknown): Promise<ActionResult<NewLoginLink>> {
  const p = await prepare(input);
  if ("ok" in p) return p;
  const { adminId, svc, guardId } = p.ctx;
  const token = generateLoginToken();
  const { error } = await svc.from("staff_login_links").upsert(
    {
      user_id: guardId,
      token_hash: hashLoginToken(token),
      created_at: new Date().toISOString(),
      created_by: adminId,
      last_used_at: null,
      use_count: 0,
      revoked_at: null,
    },
    { onConflict: "user_id" },
  );
  if (error) {
    console.error("[createPostLoginLink] gagal menyimpan:", error.message);
    return { ok: false, message: "Link gagal dibuat. Coba lagi.", code: null, retryable: true };
  }
  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: "create_staff_login_link",
    payload: { user_id: guardId, post_id: (input as { postId?: string }).postId ?? null },
  });
  const h = await headers();
  const url = loginLinkUrl(originFromHeaders((n) => h.get(n)), token);
  const qr = await qrDataUrl(url);
  return { ok: true, data: { url, qr, status: await readStatus(svc, guardId) } };
}

/** Cabut link: tidak bisa dipakai masuk lagi sampai admin membuat link baru. Sesi yang sedang berjalan tetap sampai keluar. */
export async function revokePostLoginLink(input: unknown): Promise<ActionResult<LoginLinkStatus>> {
  const p = await prepare(input);
  if ("ok" in p) return p;
  const { adminId, svc, guardId } = p.ctx;
  const { error } = await svc
    .from("staff_login_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("user_id", guardId)
    .is("revoked_at", null);
  if (error) {
    console.error("[revokePostLoginLink] gagal:", error.message);
    return { ok: false, message: "Link gagal dicabut. Coba lagi.", code: null, retryable: true };
  }
  await svc.from("audit_log").insert({
    actor_id: adminId,
    action: "revoke_staff_login_link",
    payload: { user_id: guardId, post_id: (input as { postId?: string }).postId ?? null },
  });
  return { ok: true, data: await readStatus(svc, guardId) };
}
