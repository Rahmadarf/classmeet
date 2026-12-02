-- Tes SQL pos judi (scripts/sql/judi.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data, status game, atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-judi.sql
-- Syarat: pic-lomba.sql, judi.sql, judi-cards.sql, dan game-reset.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: rumus persen (0 benar, tepat target, di atas target, batas atas); bid memotong saldo; keluar saat lobi mengembalikan;
-- idempotensi request_id; satu bid aktif per tim; ronde tak bisa dimasuki sesudah Mulai; kurangi di 0 ditolak; Selesai menetapkan hasil dan
-- gamble_claim mengkreditkan sesuai rumus (idempoten); penjaga pos lain, pos rally, dan tim ditolak; konfigurasi dikunci ke ronde; batalkan mengembalikan bid; reset game
-- membersihkan; klien tidak bisa menyentuh tabel langsung.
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
  else raise exception 'GAGAL: diharapkan galat %, dapat % (%)', code, coalesce(e, 'berhasil'), q; end if;
end $$;
create function pg_temp.mkuser(p_id uuid, p_username text, p_role app_role) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, p_role, 'Uji ' || p_username);
end $$;
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text, p_cash bigint) returns void language plpgsql as
$$ begin
  perform pg_temp.mkuser(p_id, p_username, 'team');
  insert into teams (id, name, cash, short_code) values (p_id, 'Tim ' || p_username, p_cash, p_code);
end $$;
create function pg_temp.cash(p_id uuid) returns bigint language sql as $$ select cash from teams where id = p_id $$;
create function pg_temp.set_state(s game_state) returns void language plpgsql as
$$ begin update game_settings set state = s where true; end $$;

do $t$
declare
  c_g1  constant uuid := '00000000-0000-4000-8000-0000000000e1';   -- guard, pos judi
  c_g2  constant uuid := '00000000-0000-4000-8000-0000000000e2';   -- guard, pos rally
  c_g3  constant uuid := '00000000-0000-4000-8000-0000000000e3';   -- guard, pos judi kedua
  c_pic constant uuid := '00000000-0000-4000-8000-0000000000e4';   -- pic
  c_t1  constant uuid := '00000000-0000-4000-8000-0000000000f1';
  c_t2  constant uuid := '00000000-0000-4000-8000-0000000000f2';
  c_t3  constant uuid := '00000000-0000-4000-8000-0000000000f3';
  c_t4  constant uuid := '00000000-0000-4000-8000-0000000000f4';
  v_admin uuid;
  v_post_j uuid; v_post_r uuid; v_post_j2 uuid;
  v_r jsonb; v_round uuid; v_round2 uuid;
  v_req1 uuid := gen_random_uuid(); v_req2 uuid := gen_random_uuid(); v_req3 uuid := gen_random_uuid();
  v_i int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  -- isolasi dari data sungguhan: hasil judi yang belum diambil dianggap sudah diambil, di dalam transaksi ini saja (di-ROLLBACK)
  update gamble_entries set claimed_at = now() where status = 'settled' and claimed_at is null;

  perform pg_temp.mkuser(c_g1, 'ujijudi1', 'guard');
  perform pg_temp.mkuser(c_g2, 'ujijudi2', 'guard');
  perform pg_temp.mkuser(c_g3, 'ujijudi3', 'guard');
  perform pg_temp.mkuser(c_pic, 'ujijudipic', 'pic');
  perform pg_temp.mkteam(c_t1, 'ujijudit1', 'UJ0001', 200000);
  perform pg_temp.mkteam(c_t2, 'ujijudit2', 'UJ0002', 100000);
  perform pg_temp.mkteam(c_t3, 'ujijudit3', 'UJ0003', 5000);
  perform pg_temp.mkteam(c_t4, 'ujijudit4', 'UJ0004', 300000);

  -- ---- rumus murni ----
  perform pg_temp.ok(public.gamble_pct_bps(0, 5, 1000, 30000) = 5000,  'pct 0 benar = 50%');
  perform pg_temp.ok(public.gamble_pct_bps(3, 5, 1000, 30000) = 8000,  'pct 3 benar = 80%');
  perform pg_temp.ok(public.gamble_pct_bps(5, 5, 1000, 30000) = 10000, 'pct tepat target = 100%');
  perform pg_temp.ok(public.gamble_pct_bps(8, 5, 1000, 30000) = 13000, 'pct 8 benar = 130%');
  perform pg_temp.ok(public.gamble_pct_bps(50, 5, 1000, 30000) = 30000, 'pct dibatasi max_bps');
  perform pg_temp.ok(public.gamble_pct_bps(0, 10, 1000, 30000) = 0,     'target*step = 100% => 0 benar kembali 0%');

  -- ---- pos judi dan konfigurasi ----
  perform pg_temp.as_user(v_admin);
  -- pos Remember Card = SATU pos rally terpilih; penanda yang sungguhan dilepas di transaksi ini saja (di-ROLLBACK)
  update posts set is_remember_card = false where is_remember_card;
  v_post_j  := public.admin_upsert_post(null, 'Pos 92 · Uji Judi', 'Lapangan B', c_g1, 'rally');
  v_post_r  := public.admin_upsert_post(null, 'Pos 93 · Uji Rally', 'Lapangan C', c_g2, 'rally');
  v_post_j2 := public.admin_upsert_post(null, 'Pos 94 · Uji Judi 2', 'Lapangan D', c_g3, 'rally');
  perform public.admin_set_remember_card_post(v_post_j);
  perform pg_temp.ok((select kind from posts where id = v_post_j) = 'rally' and (select is_remember_card from posts where id = v_post_j), 'pos Remember Card tersimpan sebagai pos rally yang ditunjuk');
  perform pg_temp.expect_err(format($q$select public.admin_upsert_post(null, 'Pos 95 · X', 'L', %L, 'rally')$q$, c_pic), 'guard_invalid');

  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(11, 1000, 30000, 10000, 500000)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 9000, 10000, 500000)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 600000, 500000)$q$, 'config_invalid');
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'manual', null);   -- alur +/- (mode kartu diuji di test-judi-cards.sql)
  perform pg_temp.ok((public.admin_gamble_get()->'config'->>'base_bps')::int = 5000, 'konfigurasi tersimpan, base 50%');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000)$q$, 'forbidden');

  -- ---- hak: peran dan pos ----
  perform pg_temp.set_state('open');
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err($q$select public.gamble_get_round()$q$, 'not_judi_post');
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err($q$select public.gamble_get_round()$q$, 'forbidden');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.gamble_get_round()$q$, 'forbidden');

  -- ---- lobi: bid ----
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_get_round();
  perform pg_temp.ok(v_r->'round' = 'null'::jsonb, 'belum ada ronde');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 5000)$q$, c_t1), 'bid_out_of_range');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 600000)$q$, c_t4), 'bid_out_of_range');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 10000)$q$, c_t3), 'insufficient_cash');
  perform pg_temp.expect_err($q$select public.gamble_join(gen_random_uuid(), gen_random_uuid(), 10000)$q$, 'team_not_found');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 0)$q$, c_t1), 'invalid_amount');
  perform pg_temp.ok(not exists (select 1 from gamble_rounds where post_id = v_post_j), 'galat tidak meninggalkan ronde setengah jadi');

  v_r := public.gamble_join(v_req1, c_t1, 100000);
  v_round := (v_r->>'id')::uuid;
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000, 'bid 100rb memotong saldo (200rb -> 100rb)');
  perform pg_temp.ok(v_r->>'status' = 'lobby' and jsonb_array_length(v_r->'entries') = 1, 'ronde lobi dengan 1 peserta');
  -- idempoten
  v_r := public.gamble_join(v_req1, c_t1, 100000);
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000, 'kirim ulang request_id yang sama tidak memotong lagi');
  perform pg_temp.expect_err(format($q$select public.gamble_join(%L, %L, 100000)$q$, v_req1, c_t2), 'request_id_conflict');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 20000)$q$, c_t1), 'team_in_round');

  perform public.gamble_join(v_req2, c_t2, 50000);
  perform pg_temp.ok(pg_temp.cash(c_t2) = 50000, 'tim 2 memasang 50rb');

  -- penjaga pos rally biasa (bukan pos Remember Card) tidak bisa ikut taruhan: memakai halaman penjaga biasa
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 20000)$q$, c_t1), 'not_judi_post');

  -- keluar saat lobi
  perform pg_temp.as_user(c_g1);
  perform public.gamble_leave(v_req3, c_t2);
  perform pg_temp.ok(pg_temp.cash(c_t2) = 100000, 'keluar saat lobi mengembalikan bid penuh');
  perform public.gamble_leave(v_req3, c_t2);
  perform pg_temp.ok(pg_temp.cash(c_t2) = 100000, 'kirim ulang keluar tidak mengembalikan dua kali');
  perform pg_temp.expect_err(format($q$select public.gamble_leave(gen_random_uuid(), %L)$q$, c_t2), 'entry_not_found');
  perform public.gamble_join(gen_random_uuid(), c_t2, 50000);   -- masuk lagi
  perform public.gamble_join(gen_random_uuid(), c_t4, 200000);
  perform pg_temp.ok(jsonb_array_length(public.gamble_get_round()->'round'->'entries') = 3, 'tiga peserta di lobi');

  -- ---- sebelum Mulai: koreksi benar belum boleh ----
  perform pg_temp.expect_err(format($q$select public.gamble_adjust(gen_random_uuid(), %L, %L, 1)$q$, v_round, c_t1), 'round_not_running');
  perform pg_temp.expect_err(format($q$select public.gamble_settle(%L)$q$, v_round), 'round_not_running');
  -- penjaga pos lain tak bisa menyentuh ronde ini
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, v_round), 'not_judi_post');
  perform pg_temp.as_user(c_g1);

  -- ---- Mulai ----
  v_r := public.gamble_start(v_round);
  perform pg_temp.ok(v_r->>'status' = 'running', 'ronde berjalan');
  v_r := public.gamble_start(v_round);
  perform pg_temp.ok(v_r->>'status' = 'running', 'Mulai dua kali idempoten');
  -- tim lain tidak bisa masuk sesudah Mulai
  update teams set cash = 50000 where id = c_t3;
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 20000)$q$, c_t3), 'round_not_lobby');
  perform pg_temp.expect_err(format($q$select public.gamble_leave(gen_random_uuid(), %L)$q$, c_t1), 'round_not_lobby');

  -- ---- jawaban benar ----
  perform pg_temp.expect_err(format($q$select public.gamble_adjust(gen_random_uuid(), %L, %L, -1)$q$, v_round, c_t1), 'correct_below_zero');
  perform pg_temp.expect_err(format($q$select public.gamble_adjust(gen_random_uuid(), %L, %L, 2)$q$, v_round, c_t1), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.gamble_adjust(gen_random_uuid(), %L, %L, 1)$q$, v_round, c_t3), 'entry_not_found');
  for v_i in 1..5 loop
    perform public.gamble_adjust(gen_random_uuid(), v_round, c_t1, 1);
  end loop;
  perform public.gamble_adjust(gen_random_uuid(), v_round, c_t1, 1);
  perform public.gamble_adjust(gen_random_uuid(), v_round, c_t1, -1);          -- salah pencet, koreksi
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 5, 'tim 1: 6 tambah, 1 kurang = 5 benar');
  -- idempoten +1
  perform public.gamble_adjust('00000000-0000-4000-8000-000000000a01', v_round, c_t4, 1);
  perform public.gamble_adjust('00000000-0000-4000-8000-000000000a01', v_round, c_t4, 1);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t4) = 1, 'kirim ulang tambah benar tidak menggandakan');
  -- tim 4: 3 benar -> 80%
  perform public.gamble_adjust(gen_random_uuid(), v_round, c_t4, 1);
  perform public.gamble_adjust(gen_random_uuid(), v_round, c_t4, 1);
  -- tim 2: 0 benar -> 50%
  perform pg_temp.ok((select (e->>'pct_bps')::int from jsonb_array_elements(public.gamble_get_round()->'round'->'entries') e where e->>'team_id' = c_t1::text) = 10000, 'proyeksi tim 1 = 100%');

  -- konfigurasi diubah saat ronde berjalan tidak memengaruhi ronde ini
  perform pg_temp.as_user(v_admin);
  perform public.admin_gamble_save_config(2, 2000, 30000, 10000, 500000);
  perform pg_temp.as_user(c_g1);
  perform pg_temp.ok((public.gamble_get_round()->'round'->>'target_benar')::int = 5, 'konfigurasi ronde terkunci saat dibuat');
  perform pg_temp.as_user(v_admin);
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000);
  perform pg_temp.as_user(c_g1);

  -- ---- Selesai ----
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err(format($q$select public.gamble_settle(%L)$q$, v_round), 'not_judi_post');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.set_state('finished');
  perform pg_temp.expect_err(format($q$select public.gamble_settle(%L)$q$, v_round), 'game_not_active');
  perform pg_temp.set_state('paused');
  v_r := public.gamble_settle(v_round);
  perform pg_temp.ok(v_r->>'status' = 'settled', 'ronde selesai');
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000 and pg_temp.cash(c_t2) = 50000 and pg_temp.cash(c_t4) = 100000,
                     'Selesai hanya menetapkan hasil: saldo belum berubah (menunggu scan)');
  perform public.gamble_claim(gen_random_uuid(), c_t1);
  perform public.gamble_claim(gen_random_uuid(), c_t2);
  perform public.gamble_claim(gen_random_uuid(), c_t4);
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000 + 100000, 'tim 1: bid 100rb, 5 benar (target) => kembali 100rb (modal kembali)');
  perform pg_temp.ok(pg_temp.cash(c_t2) = 50000 + 25000,   'tim 2: bid 50rb, 0 benar => kembali 50% = 25rb');
  perform pg_temp.ok(pg_temp.cash(c_t4) = 100000 + 160000, 'tim 4: bid 200rb, 3 benar => 80% = 160rb');
  perform public.gamble_settle(v_round);
  perform pg_temp.ok(pg_temp.cash(c_t1) = 200000 and pg_temp.cash(c_t4) = 260000, 'Selesai dua kali idempoten (saldo tidak bertambah lagi)');
  perform pg_temp.ok((select count(*) from gamble_entries where status = 'active' and round_id = v_round) = 0, 'tidak ada bid aktif tersisa di ronde ini');
  perform pg_temp.ok((select sum(delta_cash) from gamble_events where round_id = v_round) = -65000,
                     'jejak events menjumlah ke perubahan saldo bersih ronde (-65rb)');
  v_r := public.gamble_get_round();
  perform pg_temp.ok(v_r->'round' = 'null'::jsonb and jsonb_array_length(v_r->'history') = 1, 'tanpa ronde aktif; riwayat 1 ronde');

  -- ---- di atas target: 6 benar = 110% ----
  perform pg_temp.set_state('open');
  v_r := public.gamble_join(gen_random_uuid(), c_t1, 100000);
  v_round2 := (v_r->>'id')::uuid;
  perform pg_temp.ok(v_round2 <> v_round, 'ronde baru dibuat');
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, gen_random_uuid()), 'round_not_found');
  perform public.gamble_start(v_round2);
  for v_i in 1..6 loop perform public.gamble_adjust(gen_random_uuid(), v_round2, c_t1, 1); end loop;

  -- ---- admin: selesaikan paksa / batalkan ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_gamble_void_round(%L, 'x')$q$, v_round2), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_gamble_void_round(%L, 'salah catat')$q$, v_round), 'round_not_running');
  v_r := public.admin_gamble_void_round(v_round2, 'uji batal');
  perform pg_temp.ok(v_r->>'status' = 'void' and pg_temp.cash(c_t1) = 200000, 'batalkan mengembalikan bid penuh');
  perform pg_temp.ok((select count(*) from audit_log where action = 'gamble_round_voided' and payload->>'round_id' = v_round2::text) = 1, 'batal tercatat di audit_log');

  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_join(gen_random_uuid(), c_t1, 100000);
  v_round2 := (v_r->>'id')::uuid;
  perform public.gamble_start(v_round2);
  for v_i in 1..6 loop perform public.gamble_adjust(gen_random_uuid(), v_round2, c_t1, 1); end loop;
  perform pg_temp.set_state('finished');
  perform pg_temp.as_user(v_admin);
  v_r := public.admin_gamble_settle_round(v_round2);
  perform pg_temp.ok(v_r->>'status' = 'settled' and pg_temp.cash(c_t1) = 100000, 'admin selesaikan paksa: hasil ditetapkan, saldo belum berubah');
  perform pg_temp.ok((public.admin_gamble_get()->'totals'->>'unclaimed_payout')::bigint = 110000, 'ringkasan admin: belum diambil 110rb (6 benar => 110%)');
  perform public.admin_gamble_claim(v_round2, null);
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000 + 110000, 'admin cairkan paksa: 6 benar => 110%');
  perform pg_temp.ok((public.admin_gamble_get()->'totals'->>'rounds_settled')::int >= 2, 'ringkasan admin menghitung ronde selesai');

  -- ---- klien tidak bisa menyentuh tabel ----
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.gamble_rounds$q$, 'permission denied for table gamble_rounds');
  perform pg_temp.expect_err($q$select * from public.gamble_entries$q$, 'permission denied for table gamble_entries');
  perform pg_temp.expect_err($q$select * from public.gamble_events$q$, 'permission denied for table gamble_events');
  perform pg_temp.expect_err($q$select * from public.gamble_config$q$, 'permission denied for table gamble_config');
  perform pg_temp.expect_err($q$select public.gamble_settle_internal(gen_random_uuid(), null, 'x')$q$, 'permission denied for function gamble_settle_internal');
  reset role;

  -- ---- reset game membersihkan ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_reset_game();
  perform pg_temp.ok((select count(*) from gamble_rounds) = 0 and (select count(*) from gamble_entries) = 0
                     and (select count(*) from gamble_events) = 0, 'reset game mengosongkan gamble_*');
  perform pg_temp.ok(pg_temp.cash(c_t1) = 0, 'reset game mengosongkan saldo');
end $t$;

rollback;
