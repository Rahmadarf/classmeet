/**
 * Uji nyata pemberitahuan LISTEN/NOTIFY terhadap database Docker yang sedang jalan (tanpa mengubah data bertahan):
 *   REALTIME_DB_URL=$(deploy/supabase/50-app-env.sh --realtime | cut -d= -f2-) npx tsx scripts/realtime-notify-check.mts
 * Memasang pendengar (role classmeet_listener, seperti aplikasi), lalu mengubah data lewat `docker exec supabase-db psql` dalam transaksi
 * yang di-COMMIT (NOTIFY hanya terkirim saat commit): update tanpa perubahan nilai pada assets/posts/game_settings, serta sisip lalu hapus
 * satu hadiah dan satu berita tayang uji (dibersihkan lagi). Memeriksa isi (minimal), jumlah (assets 30 baris = 1 notifikasi), dan
 * bahwa tidak ada data sensitif.
 */
import { execFileSync } from "node:child_process";
import { Client } from "pg";

const url = process.env.REALTIME_DB_URL;
if (!url) throw new Error("REALTIME_DB_URL belum diisi (deploy/supabase/50-app-env.sh --realtime).");

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", "supabase-db", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"], {
    input: sql,
    encoding: "utf8",
  }).trim();

const got: string[] = [];
const client = new Client({ connectionString: url });
await client.connect();
client.on("notification", (m) => got.push(m.payload ?? ""));
await client.query("LISTEN classmeet_events");

const settle = (ms = 700) => new Promise((r) => setTimeout(r, ms));
const take = async () => {
  await settle();
  const out = [...got];
  got.length = 0;
  return out.map((s) => JSON.parse(s) as Record<string, string>);
};
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "OK   " : "GAGAL"} ${name}${ok ? "" : ` -> ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

// 1. assets: 30 baris dalam satu pernyataan = SATU notifikasi
psql("update public.assets set price = price where true;");
let ev = await take();
check("assets (UPDATE 30 baris) menghasilkan tepat satu notifikasi", ev.length === 1 && ev[0].t === "assets" && ev[0].e === "UPDATE", ev);

// 2. loop beberapa pernyataan dalam satu transaksi: notifikasi kembar digabung Postgres
psql("begin; update public.assets set price = price where symbol = 'AD'; update public.assets set price = price where symbol = 'AI'; update public.assets set price = price where symbol = 'AP'; commit;");
ev = await take();
check("tiga UPDATE assets dalam satu transaksi digabung jadi satu", ev.length === 1, ev);

// 3. posts, game_settings
psql("update public.posts set name = name where true;");
ev = await take();
check("posts UPDATE", ev.length === 1 && ev[0].t === "posts" && ev[0].e === "UPDATE" && Object.keys(ev[0]).length === 2, ev);
psql("update public.game_settings set state = state where true;");
ev = await take();
check("game_settings UPDATE", ev.length === 1 && ev[0].t === "game_settings" && ev[0].e === "UPDATE" && Object.keys(ev[0]).length === 2, ev);

// 4. payouts: sisip lalu hapus satu baris uji (tidak mengubah saldo; hanya trigger)
const ids = psql(
  "select (select id from public.teams order by id limit 1) || '|' || (select id from public.posts order by id limit 1) || '|' || (select guard_id from public.posts where guard_id is not null limit 1);",
).split("|");
const [team, post, guard] = ids;
psql(`insert into public.payouts (request_id, post_id, team_id, guard_id, amount, note) values (gen_random_uuid(), '${post}', '${team}', '${guard}', 1, 'uji notify');`);
ev = await take();
check("payouts INSERT membawa team_id saja", ev.length === 1 && ev[0].t === "payouts" && ev[0].e === "INSERT" && ev[0].tid === team && Object.keys(ev[0]).sort().join() === "e,t,tid", ev);
check("payload payouts tidak memuat nominal/catatan/penjaga", !JSON.stringify(ev).match(/amount|note|guard|request/), ev);
psql("delete from public.payouts where note = 'uji notify';");
ev = await take();
check("payouts DELETE juga dikabarkan", ev.length === 1 && ev[0].t === "payouts" && ev[0].e === "DELETE" && ev[0].tid === team, ev);

// 5. news_feed: sisip lalu hapus berita tayang uji
const admin = psql("select id from public.profiles where role = 'admin' limit 1;");
const news = psql(`insert into public.news (title, body, created_by) values ('UJI NOTIFY', 'isi rahasia uji', '${admin}') returning id;`);
got.length = 0;
psql(`insert into public.news_feed (news_id, title, body, published_at) values ('${news}', 'UJI NOTIFY', 'isi rahasia uji', now());`);
ev = await take();
check("news_feed INSERT membawa news_id saja (tanpa judul/isi)", ev.length === 1 && ev[0].t === "news_feed" && ev[0].nid === news && !JSON.stringify(ev).includes("rahasia") && !JSON.stringify(ev).includes("UJI"), ev);
psql(`delete from public.news_feed where news_id = '${news}'; delete from public.news where id = '${news}';`);
await take();

// 6. rollback tidak mengirim apa pun
psql("begin; update public.posts set name = name where true; rollback;");
ev = await take();
check("transaksi yang di-ROLLBACK tidak mengirim notifikasi", ev.length === 0, ev);

console.log(psql("select 'sisa: berita=' || (select count(*) from public.news where title = 'UJI NOTIFY') || ' hadiah=' || (select count(*) from public.payouts where note = 'uji notify');"));
await client.end();
if (failures > 0) {
  console.error(`${failures} pemeriksaan gagal`);
  process.exit(1);
}
console.log("Semua pemeriksaan lolos.");
