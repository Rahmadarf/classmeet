-- Tes SQL riwayat hadiah pos (scripts/sql/pos-payout-history.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-pos-payout-history.sql
-- Syarat: pos-rounds.sql dan pos-payout-history.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: hanya guard/pic yang boleh memanggil (PIC melihat hadiah lombanya) (tim dan akun tanpa pos ditolak `forbidden`); guard hanya melihat hadiah posnya sendiri;
-- urutan terbaru dulu; hadiah klaim ronde ("Juara N", place); total per tim dan total keseluruhan mencakup SEMUA hadiah walau daftar dipotong p_limit; keterangan dan juara dari ronde
-- ikut terbaca; batas p_limit dijepit 1..500; riwayat kosong valid.
begin;
set client_min_messages = notice;

create function pg_temp.as_user(p uuid) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.ok(c boolean, msg text) returns void language plpgsql as
$$ begin if c then raise notice 'OK    %', msg; else raise exception 'GAGAL: %', msg; end if; end $$;
create function pg_temp.err(q text) returns text language plpgsql as
$$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.expect_err(q text, code text) returns void language plpgsql as
$$ declare e text := pg_temp.err(q);
begin
  if e is not distinct from code then raise notice 'OK    galat % sesuai', code;
  else raise exception 'GAGAL: diharapkan galat %, dapat % (%)', code, coalesce(e, 'berhasil'), q; end if; end $$;
create function pg_temp.mkuser(p_id uuid, p_username text, p_role app_role) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, p_role, 'Uji ' || p_username);
end $$;
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text) returns void language plpgsql as
$$ begin
  perform pg_temp.mkuser(p_id, p_username, 'team');
  insert into teams (id, name, cash, short_code, qr_token) values (p_id, 'Tim ' || p_username, 0, p_code, gen_random_uuid());
end $$;

do $t$
declare
  c_g1 constant uuid := '00000000-0000-4000-8000-000000000501';
  c_g2 constant uuid := '00000000-0000-4000-8000-000000000502';
  c_g3 constant uuid := '00000000-0000-4000-8000-000000000503';
  c_p1 constant uuid := '00000000-0000-4000-8000-000000000504';
  c_t1 constant uuid := '00000000-0000-4000-8000-000000000511';
  c_t2 constant uuid := '00000000-0000-4000-8000-000000000512';
  v_admin uuid; v_p1 uuid; v_p2 uuid; v_pl uuid; v_h jsonb; v_i int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkuser(c_g1, 'ujiriwayat1', 'guard');
  perform pg_temp.mkuser(c_g2, 'ujiriwayat2', 'guard');
  perform pg_temp.mkuser(c_g3, 'ujiriwayat3', 'guard');   -- guard tanpa pos
  perform pg_temp.mkuser(c_p1, 'ujiriwayatpic', 'pic');
  perform pg_temp.mkteam(c_t1, 'ujiriwayatta', 'UR0001');
  perform pg_temp.mkteam(c_t2, 'ujiriwayattb', 'UR0002');
  perform pg_temp.as_user(v_admin);
  v_p1 := public.admin_upsert_post(null, 'Pos 95 · Uji Riwayat 1', 'Lapangan A', c_g1, 'rally', 2, 300, array[5000]::bigint[]);
  v_p2 := public.admin_upsert_post(null, 'Pos 96 · Uji Riwayat 2', 'Lapangan B', c_g2, 'rally', 2, 300, array[5000]::bigint[]);

  v_pl := public.admin_upsert_post(null, 'Lomba 95 · Uji Riwayat', 'Aula', c_p1, 'lomba');

  -- ---- akses ----
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err('select public.get_post_payout_history()', 'forbidden');
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err('select public.get_post_payout_history()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err('select public.get_post_payout_history()', 'forbidden');

  -- ---- kosong ----
  perform pg_temp.as_user(c_g1);
  v_h := public.get_post_payout_history();
  perform pg_temp.ok(jsonb_array_length(v_h->'rows') = 0 and jsonb_array_length(v_h->'totals') = 0 and (v_h->>'grand_total')::bigint = 0 and (v_h->>'count')::int = 0,
                     'pos tanpa hadiah: riwayat kosong');

  -- ---- isi (waktu digeser manual: now() konstan dalam transaksi) ----
  insert into payouts (request_id, post_id, team_id, guard_id, amount, note, created_at) values
    (gen_random_uuid(), v_p1, c_t1, c_g1, 5000, 'Juara 1', now() - interval '3 hours'),
    (gen_random_uuid(), v_p1, c_t2, c_g1, 3000, 'Juara 2', now() - interval '2 hours'),
    (gen_random_uuid(), v_p1, c_t1, c_g1, 2000, null,      now() - interval '1 hour'),
    (gen_random_uuid(), v_p2, c_t2, c_g2, 9000, 'Juara 1', now());
  v_h := public.get_post_payout_history();
  perform pg_temp.ok((v_h->>'count')::int = 3 and jsonb_array_length(v_h->'rows') = 3, 'guard 1 hanya melihat 3 hadiah posnya (hadiah pos lain tidak ikut)');
  perform pg_temp.ok((v_h->>'grand_total')::bigint = 10000, 'total keseluruhan = 10.000');
  perform pg_temp.ok((v_h->'rows'->0->>'amount')::bigint = 2000 and (v_h->'rows'->2->>'amount')::bigint = 5000, 'terbaru dulu');
  perform pg_temp.ok((v_h->'rows'->0->>'note') is null and (v_h->'rows'->2->>'note') = 'Juara 1', 'keterangan terbaca (null bila kosong)');
  perform pg_temp.ok((v_h->'totals'->0->>'team_id')::uuid = c_t1 and (v_h->'totals'->0->>'total')::bigint = 7000 and (v_h->'totals'->0->>'count')::int = 2
                     and (v_h->'totals'->1->>'total')::bigint = 3000, 'total per tim: terbesar dulu, jumlah hadiah benar');
  perform pg_temp.as_user(c_g2);
  v_h := public.get_post_payout_history();
  perform pg_temp.ok((v_h->>'count')::int = 1 and (v_h->>'grand_total')::bigint = 9000, 'guard 2 hanya melihat hadiah posnya sendiri');

  -- ---- hadiah dari ronde pos rally: keterangan "Juara N" dan place terbaca ----
  perform pg_temp.as_user(c_g1);
  v_h := public.get_post_payout_history();
  perform pg_temp.ok((v_h->'rows'->0->'place') = 'null'::jsonb, 'hadiah tanpa ronde: place null');
  update gamble_entries set claimed_at = now() where status = 'settled' and claimed_at is null;
  update posts set is_remember_card = false where is_remember_card;
  update game_settings set state = 'open' where true;
  perform public.pos_round_join((select qr_token from teams where id = c_t1));
  perform public.pos_round_join((select qr_token from teams where id = c_t2));
  perform public.pos_round_start();
  update pos_rounds set ends_at = now() - interval '1 second' where post_id = v_p1 and status = 'running';
  perform public.pos_round_pick_winner(c_t2);
  perform public.pos_round_claim((select qr_token from teams where id = c_t2));
  v_h := public.get_post_payout_history();
  perform pg_temp.ok((v_h->'rows'->0->>'note') = 'Juara 1' and (v_h->'rows'->0->>'place')::int = 1 and (v_h->'rows'->0->>'team_id')::uuid = c_t2
                     and (v_h->'rows'->0->>'amount')::bigint = 5000, 'hadiah klaim ronde muncul: "Juara 1", place 1, tim juara, jumlah hadiah pos');
  perform pg_temp.ok((v_h->>'count')::int = 4 and (v_h->>'grand_total')::bigint = 15000, 'total ikut bertambah sesudah klaim');

  -- ---- PIC lomba melihat hadiah lombanya sendiri ----
  insert into payouts (request_id, post_id, team_id, guard_id, amount, note) values (gen_random_uuid(), v_pl, c_t1, c_p1, 4000, 'Juara futsal');
  perform pg_temp.as_user(c_p1);
  v_h := public.get_post_payout_history();
  perform pg_temp.ok((v_h->>'count')::int = 1 and (v_h->'rows'->0->>'note') = 'Juara futsal' and (v_h->>'grand_total')::bigint = 4000, 'PIC lomba hanya melihat hadiah lombanya');
  perform pg_temp.as_user(c_g1);

  -- ---- potongan p_limit ----
  for v_i in 1..5 loop
    insert into payouts (request_id, post_id, team_id, guard_id, amount, note, created_at)
    values (gen_random_uuid(), v_p1, c_t2, c_g1, 100, 'Tambahan ' || v_i::text, now() + make_interval(secs => v_i));
  end loop;
  v_h := public.get_post_payout_history(2);
  perform pg_temp.ok(jsonb_array_length(v_h->'rows') = 2 and (v_h->>'count')::int = 9 and (v_h->>'grand_total')::bigint = 15500,
                     'daftar dipotong p_limit tetapi count dan total mencakup semua hadiah');
  perform pg_temp.ok((v_h->'rows'->0->>'note') = 'Tambahan 5', 'potongan mengambil yang terbaru');
  v_h := public.get_post_payout_history(0);
  perform pg_temp.ok(jsonb_array_length(v_h->'rows') = 1, 'p_limit 0 dijepit ke 1');
  v_h := public.get_post_payout_history(100000);
  perform pg_temp.ok((v_h->>'limit')::int = 500 and jsonb_array_length(v_h->'rows') = 9, 'p_limit besar dijepit ke 500');

  raise notice 'SEMUA TES RIWAYAT HADIAH LULUS';
end $t$;
rollback;
