/**
 * Uji nyata WebSocket /ws terhadap server yang sedang jalan (npm run dev / start:next) dan database Docker:
 *   npx tsx scripts/realtime-ws-check.mts            (default http://localhost:3000)
 * Membuat dua tim uji dan satu penjaga uji (service role), masuk sebagai mereka, lalu membuktikan: token palsu ditolak; tim tidak boleh
 * berlangganan hadiah tanpa penyaring atau milik tim lain; hadiah tim A hanya sampai ke tim A dan penjaga (bukan tim B); perubahan
 * assets/posts/game_settings lewat SQL (commit) sampai ke semua; berita baru membawa news_id saja. Semua akun dan baris uji dihapus lagi.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";

nextEnv.loadEnvConfig(process.cwd(), true);
const base = process.argv[2] ?? "http://localhost:3000";
const url = process.env.SUPABASE_INTERNAL_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const svc = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", "supabase-db", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"], { input: sql, encoding: "utf8" }).trim();

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "OK   " : "GAGAL"} ${name}${ok ? "" : ` -> ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Made = { id: string; token: string; email: string };
const made: Made[] = [];
async function makeUser(role: "team" | "guard", name: string): Promise<Made> {
  const email = `ujiws-${randomUUID().slice(0, 8)}@classmeet.local`;
  const password = randomUUID();
  const c = await svc.auth.admin.createUser({ email, password, email_confirm: true });
  if (c.error || !c.data.user) throw new Error("createUser: " + c.error?.message);
  const id = c.data.user.id;
  const username = `ujiws${made.length}${Math.floor(Math.random() * 1e4)}`;
  const p = await svc.from("profiles").insert({ id, username, role, display_name: name });
  if (p.error) throw new Error("profil: " + p.error.message);
  if (role === "team") {
    const t = await svc.from("teams").insert({ id, name, qr_token: randomUUID(), short_code: ("W" + Math.random().toString(36).slice(2, 7)).toUpperCase() });
    if (t.error) throw new Error("tim: " + t.error.message);
  }
  const anonClient = createClient(url, anon, { auth: { persistSession: false } });
  const s = await anonClient.auth.signInWithPassword({ email, password });
  if (s.error || !s.data.session) throw new Error("masuk: " + s.error?.message);
  const m = { id, token: s.data.session.access_token, email };
  made.push(m);
  return m;
}

type Conn = { ws: WebSocket; msgs: Record<string, unknown>[]; closed: { code: number } | null };
function open(): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws");
    const c: Conn = { ws, msgs: [], closed: null };
    ws.on("message", (d) => c.msgs.push(JSON.parse(d.toString())));
    ws.on("close", (code) => (c.closed = { code }));
    ws.on("open", () => resolve(c));
    ws.on("error", reject);
  });
}
const send = (c: Conn, m: unknown) => c.ws.send(JSON.stringify(m));
const events = (c: Conn) => c.msgs.filter((m) => m.type === "event");

try {
  // 1. token palsu ditolak
  const bad = await open();
  send(bad, { type: "auth", token: "palsu" });
  await sleep(800);
  check("token palsu: error unauthenticated lalu koneksi ditutup (4401)", bad.msgs[0]?.code === "unauthenticated" && bad.closed?.code === 4401, [bad.msgs, bad.closed]);

  const A = await makeUser("team", "Tim Uji WS A");
  const B = await makeUser("team", "Tim Uji WS B");
  const G = await makeUser("guard", "Penjaga Uji WS");

  const a = await open();
  const b = await open();
  const g = await open();
  send(a, { type: "auth", token: A.token });
  send(a, { type: "sub", subs: [{ id: 1, table: "payouts", event: "INSERT", teamId: A.id }, { id: 2, table: "posts", event: "*" }, { id: 3, table: "assets", event: "*" }, { id: 4, table: "game_settings", event: "UPDATE" }, { id: 5, table: "news_feed", event: "INSERT" }] });
  send(b, { type: "auth", token: B.token });
  send(b, { type: "sub", subs: [{ id: 1, table: "payouts", event: "INSERT", teamId: B.id }, { id: 2, table: "posts", event: "*" }] });
  send(g, { type: "auth", token: G.token });
  send(g, { type: "sub", subs: [{ id: 1, table: "payouts", event: "INSERT" }] });
  await sleep(1200);
  check("tim A, tim B, dan penjaga: masing-masing 'ready'", [a, b, g].every((c) => c.msgs[0]?.type === "ready"), [a.msgs, b.msgs, g.msgs]);

  // 2. izin: tim tidak boleh payouts tanpa penyaring / milik tim lain
  const t = await open();
  send(t, { type: "auth", token: A.token });
  send(t, { type: "sub", subs: [{ id: 1, table: "payouts", event: "*" }] });
  send(t, { type: "sub", subs: [{ id: 1, table: "payouts", event: "*", teamId: B.id }] });
  await sleep(800);
  check("tim A meminta payouts tanpa penyaring / milik tim B: forbidden", t.msgs.filter((m) => m.code === "forbidden").length === 2, t.msgs);
  t.ws.close();

  // 3. hadiah tim A
  const post = psql("select id || '|' || guard_id from public.posts where guard_id is not null limit 1;").split("|");
  psql(`insert into public.payouts (request_id, post_id, team_id, guard_id, amount, note) values (gen_random_uuid(), '${post[0]}', '${A.id}', '${post[1]}', 1, 'uji ws');`);
  await sleep(900);
  const ea = events(a).filter((m) => m.t === "payouts");
  check("hadiah tim A sampai ke tim A (id langganan 1, membawa tid)", ea.length === 1 && ea[0].tid === A.id && (ea[0].subs as number[])[0] === 1, a.msgs);
  check("hadiah tim A TIDAK sampai ke tim B", events(b).filter((m) => m.t === "payouts").length === 0, b.msgs);
  check("hadiah tim A sampai ke penjaga (tanpa penyaring)", events(g).filter((m) => m.t === "payouts" && m.tid === A.id).length === 1, g.msgs);
  check("pesan event tidak memuat nominal atau catatan", !JSON.stringify(a.msgs).match(/amount|uji ws|note/), a.msgs);
  psql("delete from public.payouts where note = 'uji ws';");

  // 4. tabel terbuka, dari SQL (seperti pg_cron)
  for (const c of [a, b, g]) c.msgs.length = 0;
  psql("update public.posts set name = name where true;");
  await sleep(600);
  check("posts UPDATE sampai ke tim A dan tim B (RLS terbuka), bukan penjaga yang tidak berlangganan", events(a).some((m) => m.t === "posts") && events(b).some((m) => m.t === "posts") && !events(g).some((m) => m.t === "posts"), [a.msgs, b.msgs, g.msgs]);
  psql("update public.assets set price = price where true;");
  psql("update public.game_settings set state = state where true;");
  await sleep(600);
  check("assets (30 baris) = satu event; game_settings UPDATE sampai", events(a).filter((m) => m.t === "assets").length === 1 && events(a).some((m) => m.t === "game_settings"), a.msgs);

  // 5. berita baru: hanya news_id
  const admin = psql("select id from public.profiles where role = 'admin' limit 1;");
  const nid = psql(`insert into public.news (title, body, created_by) values ('UJI WS', 'isi rahasia', '${admin}') returning id;`);
  a.msgs.length = 0;
  psql(`insert into public.news_feed (news_id, title, body, published_at) values ('${nid}', 'UJI WS', 'isi rahasia', now());`);
  await sleep(700);
  const en = events(a).filter((m) => m.t === "news_feed");
  check("berita tayang: event membawa news_id saja (tanpa judul/isi)", en.length === 1 && en[0].nid === nid && !JSON.stringify(en).match(/UJI|rahasia/), en);
  psql(`delete from public.news_feed where news_id = '${nid}'; delete from public.news where id = '${nid}';`);

  // 6. auth ulang dengan token yang sama tidak merusak langganan
  send(a, { type: "auth", token: A.token });
  await sleep(500);
  a.msgs.length = 0;
  psql("update public.posts set name = name where true;");
  await sleep(500);
  check("auth ulang: langganan tetap jalan", events(a).some((m) => m.t === "posts"), a.msgs);

  for (const c of [a, b, g]) c.ws.close();
} finally {
  psql("delete from public.payouts where note = 'uji ws'; delete from public.news_feed where title = 'UJI WS'; delete from public.news where title = 'UJI WS';");
  for (const m of made) {
    await svc.from("teams").delete().eq("id", m.id);
    await svc.from("profiles").delete().eq("id", m.id);
    await svc.auth.admin.deleteUser(m.id);
  }
  console.log(psql("select 'sisa akun uji: ' || count(*) from auth.users where email like 'ujiws-%';"));
}
if (failures > 0) {
  console.error(`${failures} pemeriksaan gagal`);
  process.exit(1);
}
console.log("Semua pemeriksaan lolos.");
