-- Pemberitahuan perubahan data lewat PostgreSQL LISTEN/NOTIFY (mengganti Supabase Realtime). Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/realtime-notify.sql
--
-- Server aplikasi (server/index.ts) memegang SATU koneksi `LISTEN classmeet_events` lalu meneruskan ke browser lewat WebSocket
-- `/ws`. Notifikasi hanya SINYAL "ada yang berubah"; browser tetap mengambil data sebenarnya lewat PostgREST/RPC dengan JWT + RLS.
-- Karena itu payload sengaja minimal dan tidak pernah memuat data sensitif (saldo, qr_token, effect_at, isi berita):
--   {"t": tabel, "e": INSERT|UPDATE|DELETE|TRUNCATE}                 assets, game_settings, posts (trigger per pernyataan)
--   {"t": "payouts",   "e": ..., "tid": <team_id>}                    trigger per baris; server meneruskan hanya ke tim itu dan staf
--   {"t": "news_feed", "e": ..., "nid": <news_id>}                    trigger per baris; klien mengambil judul/isi lewat PostgREST
-- Trigger per pernyataan + NOTIFY kembar dalam satu transaksi digabung Postgres, jadi `process_news_cycle` yang mengubah banyak baris
-- `assets` hanya menghasilkan satu notifikasi. Trigger hidup di skema `public`, jadi ikut dump/restore dan bundel export/import.
--
-- Role `classmeet_listener`: hanya boleh LOGIN dan terhubung (LISTEN tidak butuh hak tabel). KATA SANDINYA TIDAK ada di berkas ini;
-- deploy/supabase/10-up.sh membuat sandi acak, menyimpannya di stack/.env, lalu `alter role ... password`.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.

-- ---------- 1. isi pemberitahuan ----------
create or replace function public.classmeet_event_payload(p_table text, p_op text, p_team uuid, p_news uuid)
returns text
language sql immutable
as $$
  select jsonb_strip_nulls(jsonb_build_object('t', p_table, 'e', p_op, 'tid', p_team, 'nid', p_news))::text
$$;

-- ---------- 2. fungsi trigger ----------
-- Per pernyataan (assets, game_settings, posts) dan TRUNCATE tabel mana pun: tanpa isi baris.
create or replace function public.classmeet_notify_stmt()
returns trigger
language plpgsql
as $$
begin
  perform pg_notify('classmeet_events', public.classmeet_event_payload(tg_table_name, tg_op, null, null));
  return null;
end $$;

-- Per baris (payouts, news_feed): hanya id penyaring yang non-rahasia.
create or replace function public.classmeet_notify_row()
returns trigger
language plpgsql
as $$
declare
  v_team uuid;
  v_news uuid;
begin
  if tg_table_name = 'payouts' then
    v_team := case when tg_op = 'DELETE' then old.team_id else new.team_id end;
  elsif tg_table_name = 'news_feed' then
    v_news := case when tg_op = 'DELETE' then old.news_id else new.news_id end;
  end if;
  perform pg_notify('classmeet_events', public.classmeet_event_payload(tg_table_name, tg_op, v_team, v_news));
  return null;
end $$;

revoke all on function public.classmeet_event_payload(text, text, uuid, uuid), public.classmeet_notify_stmt(),
  public.classmeet_notify_row() from public, anon, authenticated;

-- ---------- 3. trigger ----------
drop trigger if exists classmeet_notify_assets on public.assets;
create trigger classmeet_notify_assets after insert or update or delete on public.assets
  for each statement execute function public.classmeet_notify_stmt();
drop trigger if exists classmeet_notify_game_settings on public.game_settings;
create trigger classmeet_notify_game_settings after insert or update or delete on public.game_settings
  for each statement execute function public.classmeet_notify_stmt();
drop trigger if exists classmeet_notify_posts on public.posts;
create trigger classmeet_notify_posts after insert or update or delete on public.posts
  for each statement execute function public.classmeet_notify_stmt();

drop trigger if exists classmeet_notify_payouts on public.payouts;
create trigger classmeet_notify_payouts after insert or update or delete on public.payouts
  for each row execute function public.classmeet_notify_row();
drop trigger if exists classmeet_notify_news_feed on public.news_feed;
create trigger classmeet_notify_news_feed after insert or update or delete on public.news_feed
  for each row execute function public.classmeet_notify_row();

-- TRUNCATE (mis. reset game) hanya bisa per pernyataan.
drop trigger if exists classmeet_notify_payouts_truncate on public.payouts;
create trigger classmeet_notify_payouts_truncate after truncate on public.payouts
  for each statement execute function public.classmeet_notify_stmt();
drop trigger if exists classmeet_notify_news_feed_truncate on public.news_feed;
create trigger classmeet_notify_news_feed_truncate after truncate on public.news_feed
  for each statement execute function public.classmeet_notify_stmt();

-- ---------- 4. role pendengar ----------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'classmeet_listener') then
    create role classmeet_listener login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;
revoke all on schema public from classmeet_listener;
revoke all on all tables in schema public from classmeet_listener;
revoke all on all functions in schema public from classmeet_listener;
grant connect on database postgres to classmeet_listener;
