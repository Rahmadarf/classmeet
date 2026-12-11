import { NextResponse, type NextRequest } from "next/server";
import {
  FailureLimiter,
  hashLoginToken,
  isLinkPreviewBot,
  isLoginTokenShape,
  originFromHeaders,
} from "@/lib/auth/login-link";
import { ROLE_HOME } from "@/lib/auth/routes";
import { authEmail } from "@/lib/qr";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Masuk lewat link (guard pos dan PIC lomba; scripts/sql/staff-login-links.sql, docs/06): `/masuk/<token>`. Token dicocokkan lewat HASH-nya
 * dengan tabel `staff_login_links` (hanya terbaca kunci layanan); bila sah dan belum dicabut, server meminta tautan ajaib ke Auth lewat
 * service role (`generateLink`, tanpa email) lalu menukarnya jadi sesi biasa di klien server (`verifyOtp`): cookie sesi sama seperti login
 * kata sandi dan kata sandi tidak pernah dipakai atau dikirim. Link dipakai berulang sampai admin memutar atau mencabutnya.
 *
 * Semua kegagalan (token salah bentuk, tidak dikenal, dicabut, peran bukan guard/pic, Auth gagal) berakhir sama: `/login?link=gagal`, tanpa
 * membedakan sebab. Kegagalan dibatasi per IP. Pratinjau tautan (WhatsApp dkk.) tidak memicu masuk. Token tidak pernah dicatat di log.
 */
const limiter = new FailureLimiter(20, 10 * 60_000);

const NO_STORE = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function clientIp(req: NextRequest): string {
  return (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "?").split(",")[0].trim();
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const origin = originFromHeaders((n) => req.headers.get(n));
  const redirectTo = (path: string) => {
    const res = NextResponse.redirect(new URL(path, origin), 303);
    for (const [k, v] of Object.entries(NO_STORE)) res.headers.set(k, v);
    return res;
  };
  const fail = (ip: string) => {
    limiter.fail(ip);
    return redirectTo("/login?link=gagal");
  };

  if (isLinkPreviewBot(req.headers.get("user-agent"))) {
    return new NextResponse("<!doctype html><meta charset=utf-8><meta name=robots content=noindex><title>Classmeet</title><p>Link masuk Classmeet.", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE },
    });
  }

  const ip = clientIp(req);
  if (limiter.blocked(ip)) return new NextResponse("Terlalu banyak percobaan. Coba lagi nanti.", { status: 429, headers: NO_STORE });

  const { token } = await ctx.params;
  if (!isLoginTokenShape(token)) return fail(ip);

  let svc: ReturnType<typeof createServiceClient>;
  try {
    svc = createServiceClient();
  } catch {
    console.error("[masuk] SUPABASE_SERVICE_ROLE_KEY belum diatur di server");
    return fail(ip);
  }

  const { data: link } = await svc
    .from("staff_login_links")
    .select("user_id")
    .eq("token_hash", hashLoginToken(token))
    .is("revoked_at", null)
    .maybeSingle();
  if (!link) return fail(ip);

  const { data: profile } = await svc.from("profiles").select("username,role").eq("id", link.user_id).maybeSingle();
  if (!profile || (profile.role !== "guard" && profile.role !== "pic")) return fail(ip);

  const generated = await svc.auth.admin.generateLink({ type: "magiclink", email: authEmail(profile.username) });
  const tokenHash = generated.data?.properties?.hashed_token;
  if (generated.error || !tokenHash) {
    console.error("[masuk] generateLink gagal:", generated.error?.message);
    return fail(ip);
  }

  const supabase = await createClient();
  const { data: session, error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (error || !session.user || session.user.id !== link.user_id) {
    console.error("[masuk] verifyOtp gagal:", error?.message);
    await supabase.auth.signOut();
    return fail(ip);
  }

  const { data: used } = await svc.from("staff_login_links").select("use_count").eq("user_id", link.user_id).maybeSingle();
  await svc
    .from("staff_login_links")
    .update({ last_used_at: new Date().toISOString(), use_count: (used?.use_count ?? 0) + 1 })
    .eq("user_id", link.user_id);
  await svc.from("audit_log").insert({
    actor_id: link.user_id,
    action: "staff_login_link_used",
    payload: { user_id: link.user_id, role: profile.role },
  });

  return redirectTo(ROLE_HOME[profile.role]);
}
