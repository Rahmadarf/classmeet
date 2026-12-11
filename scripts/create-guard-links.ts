/**
 * Membuat (atau memutar) link masuk untuk SEMUA penjaga pos rally sekaligus (satu akun = satu link; link lama akun itu mati) dan mencetak
 * daftarnya: pos, nama game, nama penjaga, link. Dijalankan LOKAL memakai kunci layanan dari .env.local (seperti aksi admin "Buat link masuk").
 *
 *   npx tsx scripts/create-guard-links.ts https://classmeet.rahmadarifin.my.id            # cetak ke terminal
 *   npx tsx scripts/create-guard-links.ts https://classmeet.rahmadarifin.my.id --out x.local.md
 *
 * Link adalah kredensial: berkas keluaran memuat token, jadi namanya harus berakhiran `.local.md` dan didaftarkan di .gitignore (mis. `/LINK-PENJAGA.local.md`); hapus setelah dibagikan.
 * Token tidak dicatat di audit; audit hanya memuat id akun.
 */
import { writeFileSync } from "node:fs";
import { loadEnvConfig } from "@next/env";
import { generateLoginToken, hashLoginToken, loginLinkUrl } from "../lib/auth/login-link";
import { splitPostName } from "../lib/guard/data";
import { createServiceClient } from "../lib/supabase/service";

loadEnvConfig(process.cwd());

async function main() {
  const origin = process.argv[2];
  const outIdx = process.argv.indexOf("--out");
  const out = outIdx > 0 ? process.argv[outIdx + 1] : null;
  if (!origin || !/^https?:\/\/[^/\s]+$/.test(origin)) throw new Error("Pakai: create-guard-links.ts https://alamat-aplikasi [--out berkas.local.md]");
  if (out && !out.endsWith(".local.md")) throw new Error("Nama berkas keluaran harus berakhiran .local.md (daftarkan di .gitignore).");

  const svc = createServiceClient();
  const { data: posts, error } = await svc.from("posts").select("name,location,guard_id,kind").eq("kind", "rally");
  if (error) throw new Error(error.message);

  const rows: { no: number; title: string; guard: string; url: string }[] = [];
  for (const post of posts ?? []) {
    if (!post.guard_id) continue;
    const { data: profile } = await svc.from("profiles").select("username,display_name,role").eq("id", post.guard_id).maybeSingle();
    if (!profile || profile.role !== "guard") continue;
    const token = generateLoginToken();
    const { error: upErr } = await svc.from("staff_login_links").upsert(
      { user_id: post.guard_id, token_hash: hashLoginToken(token), created_at: new Date().toISOString(), created_by: null, last_used_at: null, use_count: 0, revoked_at: null },
      { onConflict: "user_id" },
    );
    if (upErr) throw new Error(`${post.name}: ${upErr.message}`);
    await svc.from("audit_log").insert({ actor_id: null, action: "create_staff_login_link", payload: { user_id: post.guard_id, via: "script create-guard-links" } });
    const { number, title } = splitPostName(post.name);
    rows.push({ no: Number(number ?? 0), title, guard: profile.display_name || profile.username, url: loginLinkUrl(origin, token) });
  }
  rows.sort((a, b) => a.no - b.no);

  const lines = [
    "# Link masuk penjaga pos rally",
    "",
    "Satu link per penjaga, dipakai berulang. Rahasia: siapa pun yang memegang link bisa masuk sebagai penjaga itu. Hapus berkas ini setelah dibagikan.",
    "",
    ...rows.flatMap((r) => [`## Pos ${r.no}: ${r.title}`, `Penjaga: ${r.guard}`, r.url, ""]),
  ];
  if (out) writeFileSync(out, lines.join("\n"), { mode: 0o600 });
  else console.log(lines.join("\n"));
  console.error(`${rows.length} link dibuat.`);
}

main().catch((e) => {
  console.error("✖", e instanceof Error ? e.message : e);
  process.exit(1);
});
