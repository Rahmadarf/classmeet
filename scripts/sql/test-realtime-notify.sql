-- Tes SQL pemberitahuan LISTEN/NOTIFY (scripts/sql/realtime-notify.sql). Berjalan di dalam transaksi yang di-ROLLBACK.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-realtime-notify.sql
-- Yang dibuktikan: trigger terpasang di lima tabel dengan jenis yang benar (per pernyataan atau per baris) beserta TRUNCATE;
-- isi pemberitahuan minimal dan tidak pernah memuat data sensitif; fungsi tidak bisa dipanggil klien; role `classmeet_listener`
-- tidak punya hak apa pun atas data. Pengiriman nyata (pg_notify sampai ke pendengar) dicoba terpisah oleh
-- scripts/realtime-notify-check.mts karena NOTIFY baru terkirim saat COMMIT.
begin;
set client_min_messages = notice;
create function pg_temp.ok(c boolean, msg text) returns void language plpgsql as
$$ begin if c then raise notice 'OK    %', msg; else raise exception 'GAGAL: %', msg; end if; end $$;
create function pg_temp.err(q text) returns text language plpgsql as
$$ begin execute q; return null; exception when others then return sqlerrm; end $$;

do $t$
declare
  v_team uuid := '00000000-0000-4000-8000-0000000000a1';
  v_news uuid := '00000000-0000-4000-8000-0000000000b2';
  v_p text;
  v_e text;
begin
  -- ---- trigger per tabel ----
  perform pg_temp.ok((select count(*) from pg_trigger where tgname like 'classmeet_notify%' and tgname not like 'classmeet_notify_gamble%' and tgname not like 'classmeet_notify_futsal%' and not tgisinternal) = 7, '7 trigger classmeet_notify terpasang (trigger pos judi, classmeet_notify_gamble_*, diuji di test-judi-cards.sql; classmeet_notify_futsal_*, diuji di test-futsal.sql)');
  perform pg_temp.ok((select bool_and((tgtype & 1) = 0) from pg_trigger where tgname in ('classmeet_notify_assets', 'classmeet_notify_game_settings', 'classmeet_notify_posts')),
                     'assets, game_settings, posts: per pernyataan (satu notifikasi per transaksi, bukan per baris)');
  perform pg_temp.ok((select bool_and((tgtype & 1) = 1) from pg_trigger where tgname in ('classmeet_notify_payouts', 'classmeet_notify_news_feed')),
                     'payouts dan news_feed: per baris (membawa id penyaring)');
  perform pg_temp.ok((select bool_and((tgtype & 4) <> 0 and (tgtype & 8) <> 0 and (tgtype & 16) <> 0) from pg_trigger
                       where tgname in ('classmeet_notify_assets', 'classmeet_notify_game_settings', 'classmeet_notify_posts', 'classmeet_notify_payouts', 'classmeet_notify_news_feed')),
                     'lima tabel: insert, delete, dan update');
  perform pg_temp.ok((select count(*) from pg_trigger where tgname like 'classmeet_notify%_truncate' and (tgtype & 32) <> 0) = 2, 'TRUNCATE payouts dan news_feed tercakup');
  perform pg_temp.ok((select bool_and(tgenabled = 'O') from pg_trigger where tgname like 'classmeet_notify%'), 'semua trigger aktif');

  -- ---- isi pemberitahuan ----
  v_p := public.classmeet_event_payload('assets', 'UPDATE', null, null);
  perform pg_temp.ok(v_p::jsonb = '{"t": "assets", "e": "UPDATE"}'::jsonb, 'payload tabel biasa hanya tabel dan jenis');
  v_p := public.classmeet_event_payload('payouts', 'INSERT', v_team, null);
  perform pg_temp.ok(v_p::jsonb = jsonb_build_object('t', 'payouts', 'e', 'INSERT', 'tid', v_team), 'payload hadiah memuat team_id saja');
  v_p := public.classmeet_event_payload('news_feed', 'INSERT', null, v_news);
  perform pg_temp.ok(v_p::jsonb = jsonb_build_object('t', 'news_feed', 'e', 'INSERT', 'nid', v_news), 'payload berita memuat news_id saja');
  perform pg_temp.ok(length(v_p) < 200, 'payload jauh di bawah batas 8000 byte');
  perform pg_temp.ok((select count(*) from jsonb_object_keys(public.classmeet_event_payload('payouts', 'INSERT', v_team, v_news)::jsonb)) <= 4,
                     'kunci payload hanya t, e, tid, nid');
  -- tidak ada kolom sensitif yang mungkin masuk: fungsi trigger tidak membaca kolom lain
  perform pg_temp.ok(not exists (select 1 from pg_proc where proname in ('classmeet_notify_row', 'classmeet_notify_stmt')
                                   and prosrc ~* '(cash|amount|qr_token|effect_at|body|title|password)'),
                     'fungsi trigger tidak menyentuh saldo, nominal, token, waktu efek, judul, atau isi');

  -- ---- hak eksekusi ----
  perform pg_temp.ok(not has_function_privilege('anon', 'public.classmeet_notify_row()', 'execute')
                     and not has_function_privilege('authenticated', 'public.classmeet_notify_row()', 'execute')
                     and not has_function_privilege('authenticated', 'public.classmeet_event_payload(text, text, uuid, uuid)', 'execute'),
                     'klien (anon/authenticated) tidak bisa memanggil fungsi pemberitahuan');

  -- ---- role pendengar ----
  perform pg_temp.ok(exists (select 1 from pg_roles where rolname = 'classmeet_listener' and rolcanlogin and not rolsuper and not rolcreatedb
                             and not rolcreaterole and not rolbypassrls), 'classmeet_listener: login, bukan superuser, tanpa bypass RLS');
  perform pg_temp.ok(has_database_privilege('classmeet_listener', 'postgres', 'connect'), 'classmeet_listener boleh terhubung');
  perform pg_temp.ok(not has_table_privilege('classmeet_listener', 'public.teams', 'select')
                     and not has_table_privilege('classmeet_listener', 'public.profiles', 'select')
                     and not has_table_privilege('classmeet_listener', 'public.payouts', 'select'),
                     'classmeet_listener tidak bisa membaca tabel apa pun');
  set local role classmeet_listener;
  v_e := pg_temp.err('select count(*) from public.teams');
  reset role;
  perform pg_temp.ok(v_e is not null, 'membaca teams sebagai classmeet_listener ditolak (' || coalesce(v_e, '') || ')');
end $t$;

rollback;
