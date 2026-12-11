-- Tes SQL ronde pos rally (scripts/sql/pos-rounds.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data, status game, atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-pos-rounds.sql
-- Syarat: pic-lomba.sql, judi.sql, judi-cards.sql, pos-rounds.sql, dan game-reset.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: aturan pos (kuota, batas waktu, hadiah) tervalidasi dan hanya bisa diubah saat game setup (kecuali pos belum pernah dikonfigurasi); pos yang belum
-- dikonfigurasi tidak bisa dibuka; slot penuh -> pos otomatis Tidak tersedia, join ditolak (round_full); Mulai hanya saat penuh; guard bisa mengeluarkan tim di lobi
-- (pos Tersedia lagi) tetapi tidak setelah Mulai; timer (waktu belum habis -> juara ditolak, akhiri lebih awal); juara berurutan + undo (terkunci setelah klaim); klaim hanya
-- oleh juara dan tepat sekali, mengkredit saldo + baris payouts; klaim terakhir menutup ronde dan pos Tersedia lagi; aturan pindah pos (same_post_again); tutup ronde
-- (hadiah hangus); saklar manual dan award_payout ditolak untuk rally; finish game diblokir selama ronde berjalan dan membatalkan lobi; tabel tertutup untuk klien; reset game.
-- Catatan: now() konstan di dalam satu transaksi, jadi "waktu habis" disimulasikan dengan menggeser ends_at ke masa lalu.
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
create function pg_temp.qr(p_id uuid) returns uuid language sql as $$ select qr_token from teams where id = p_id $$;
create function pg_temp.set_state(s game_state) returns void language plpgsql as
$$ begin update game_settings set state = s where true; end $$;
create function pg_temp.is_open(p uuid) returns boolean language sql as $$ select is_open from posts where id = p $$;
-- simulasikan waktu habis (now() konstan dalam transaksi)
create function pg_temp.time_up(p_post uuid) returns void language plpgsql as
$$ begin update pos_rounds set ends_at = now() - interval '1 second' where post_id = p_post and status = 'running'; end $$;
create function pg_temp.round_status(p_post uuid) returns text language sql as
$$ select status from pos_rounds where post_id = p_post order by created_at desc, id limit 1 $$;
create function pg_temp.teams_in(p_post uuid) returns int language sql as
$$ select count(*)::int from pos_round_teams t join pos_rounds r on r.id = t.round_id where r.post_id = p_post and r.status in ('lobby', 'running') $$;

do $t$
declare
  c_g1 constant uuid := '00000000-0000-4000-8000-0000000002e1';
  c_g2 constant uuid := '00000000-0000-4000-8000-0000000002e2';
  c_g3 constant uuid := '00000000-0000-4000-8000-0000000002e3';
  c_g4 constant uuid := '00000000-0000-4000-8000-0000000002e4';
  c_pic constant uuid := '00000000-0000-4000-8000-0000000002e6';
  c_t1 constant uuid := '00000000-0000-4000-8000-0000000002f1';
  c_t2 constant uuid := '00000000-0000-4000-8000-0000000002f2';
  c_t3 constant uuid := '00000000-0000-4000-8000-0000000002f3';
  c_t4 constant uuid := '00000000-0000-4000-8000-0000000002f4';
  c_t5 constant uuid := '00000000-0000-4000-8000-0000000002f5';
  c_t6 constant uuid := '00000000-0000-4000-8000-0000000002f6';
  c_t7 constant uuid := '00000000-0000-4000-8000-0000000002f7';
  c_t8 constant uuid := '00000000-0000-4000-8000-0000000002f8';
  v_admin uuid;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_p4 uuid; v_lomba uuid;
  v_r jsonb; v_cash bigint; v_n int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  -- isolasi dari data sungguhan: hasil judi belum diambil dianggap sudah diambil; berita tayang dianggap selesai; penanda Remember Card dilepas (di transaksi ini saja)
  update gamble_entries set claimed_at = now() where status = 'settled' and claimed_at is null;
  perform set_config('classmeet.system', 'on', true);
  update news set status = 'applied', effect_applied_at = now() where status = 'live';
  perform set_config('classmeet.system', 'off', true);
  update posts set is_remember_card = false where is_remember_card;
  perform pg_temp.set_state('setup');

  perform pg_temp.mkuser(c_g1, 'ujironde1', 'guard');
  perform pg_temp.mkuser(c_g2, 'ujironde2', 'guard');
  perform pg_temp.mkuser(c_g3, 'ujironde3', 'guard');
  perform pg_temp.mkuser(c_g4, 'ujironde4', 'guard');
  perform pg_temp.mkuser(c_pic, 'ujirondepic', 'pic');
  perform pg_temp.mkteam(c_t1, 'ujirondet1', 'UR0001', 1000);
  perform pg_temp.mkteam(c_t2, 'ujirondet2', 'UR0002', 1000);
  perform pg_temp.mkteam(c_t3, 'ujirondet3', 'UR0003', 1000);
  perform pg_temp.mkteam(c_t4, 'ujirondet4', 'UR0004', 1000);
  perform pg_temp.mkteam(c_t5, 'ujirondet5', 'UR0005', 1000);
  perform pg_temp.mkteam(c_t6, 'ujirondet6', 'UR0006', 1000);
  perform pg_temp.mkteam(c_t7, 'ujirondet7', 'UR0007', 1000);
  perform pg_temp.mkteam(c_t8, 'ujirondet8', 'UR0008', 1000);
  update teams set qr_token = gen_random_uuid() where id in (c_t1, c_t2, c_t3, c_t4, c_t5, c_t6, c_t7, c_t8) and qr_token is null;

  -- ---- aturan pos: validasi + hak akses ----
  perform pg_temp.as_user(v_admin);
  v_p1 := public.admin_upsert_post(null, 'Pos 96 · Uji Ronde 1', 'Lapangan A', c_g1, 'rally', 3, 60, array[50000, 20000]::bigint[]);
  v_p2 := public.admin_upsert_post(null, 'Pos 97 · Uji Ronde 2', 'Lapangan B', c_g2, 'rally', 2, 60, array[30000]::bigint[]);
  v_p3 := public.admin_upsert_post(null, 'Pos 98 · Uji Ronde 3', 'Lapangan C', c_g3, 'rally');   -- belum dikonfigurasi
  v_lomba := public.admin_upsert_post(null, 'Lomba 98 · Uji', 'Aula', c_pic, 'lomba');
  perform pg_temp.ok((select max_teams = 3 and duration_sec = 60 and prize_amounts = array[50000, 20000]::bigint[] from posts where id = v_p1), 'aturan pos 96 tersimpan saat dibuat');
  perform pg_temp.ok((select max_teams is null and duration_sec is null and prize_amounts is null from posts where id = v_p3), 'pos 98 belum dikonfigurasi');
  perform pg_temp.expect_err(format($q$select public.admin_upsert_post(null, 'Lomba 97', 'Aula', gen_random_uuid(), 'lomba', 2, 60, array[1000]::bigint[])$q$), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 0, 60, array[1000]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 51, 60, array[1000]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 3, 5, array[1000]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 3, 7201, array[1000]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 5, 60, array[]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 5, 60, array[1,2,3,4,5]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 3, 60, array[0]::bigint[])$q$, v_p3), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 60, array[3,2,1]::bigint[])$q$, v_p3), 'prizes_exceed_teams');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 60, array[1000]::bigint[])$q$, v_lomba), 'not_applicable');
  perform pg_temp.expect_err($q$select public.admin_set_post_rules(gen_random_uuid(), 2, 60, array[1000]::bigint[])$q$, 'post_not_found');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 60, array[1000]::bigint[])$q$, v_p1), 'forbidden');
  perform pg_temp.as_user(v_admin);
  -- ubah saat setup: boleh, tercatat di audit, tanpa perubahan = tanpa audit
  perform public.admin_set_post_rules(v_p1, 3, 90, array[50000, 20000]::bigint[]);
  perform pg_temp.ok((select duration_sec from posts where id = v_p1) = 90, 'aturan boleh diubah saat game setup');
  perform pg_temp.ok((select count(*) from audit_log where action = 'set_post_rules' and (payload->>'post_id')::uuid = v_p1) = 2, 'pembuatan + perubahan aturan tercatat di audit_log');
  perform public.admin_set_post_rules(v_p1, 3, 90, array[50000, 20000]::bigint[]);
  perform pg_temp.ok((select count(*) from audit_log where action = 'set_post_rules' and (payload->>'post_id')::uuid = v_p1) = 2, 'tanpa perubahan = tanpa baris audit baru');
  perform public.admin_set_post_rules(v_p1, 3, 60, array[50000, 20000]::bigint[]);

  perform pg_temp.ok(not pg_temp.is_open(v_p1) and not pg_temp.is_open(v_p2) and not pg_temp.is_open(v_p3), 'saat setup semua pos Tidak tersedia');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t1)), 'game_not_active');

  -- ---- game dibuka: ketersediaan otomatis; pos belum dikonfigurasi tidak bisa dibuka ----
  perform pg_temp.set_state('open');
  perform pg_temp.ok(pg_temp.is_open(v_p1) and pg_temp.is_open(v_p2), 'game open: pos terkonfigurasi otomatis Tersedia');
  perform pg_temp.ok(not pg_temp.is_open(v_p3), 'pos yang belum dikonfigurasi tetap Tidak tersedia');
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t1)), 'post_not_configured');
  -- konfigurasi lanjutan: pos yang belum pernah dikonfigurasi boleh diatur walau game sudah open; yang sudah dikonfigurasi terkunci
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 3, 120, array[50000, 20000]::bigint[])$q$, v_p1), 'game_not_setup');
  perform public.admin_set_post_rules(v_p3, 2, 60, array[1000]::bigint[]);
  perform pg_temp.ok(pg_temp.is_open(v_p3), 'pos baru dikonfigurasi saat game open langsung Tersedia');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 61, array[1000]::bigint[])$q$, v_p3), 'game_not_setup');

  -- ---- pos Remember Card dan lomba tidak ikut alur ronde ----
  perform public.admin_set_remember_card_post(v_p3);
  perform pg_temp.as_user(c_g3);
  perform pg_temp.expect_err($q$select public.pos_round_get()$q$, 'not_applicable');
  perform pg_temp.as_user(v_admin);
  perform public.admin_set_remember_card_post(null);
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err($q$select public.pos_round_get()$q$, 'forbidden');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.pos_round_get()$q$, 'forbidden');

  -- ---- lobi: ambil slot, Mulai butuh penuh, keluarkan tim ----
  perform pg_temp.as_user(c_g1);
  v_r := public.pos_round_get();
  perform pg_temp.ok((v_r->'post'->>'configured')::boolean and v_r->'round' = 'null'::jsonb and v_r->>'game_state' = 'open', 'pos_round_get: terkonfigurasi, belum ada ronde');
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, gen_random_uuid()), 'team_not_found');
  v_r := public.pos_round_join(pg_temp.qr(c_t1));
  perform pg_temp.ok(v_r->'state'->'round'->>'status' = 'lobby' and jsonb_array_length(v_r->'state'->'round'->'teams') = 1 and not (v_r->>'already')::boolean, 'tim 1 mengambil slot: ronde lobi dibuat');
  v_r := public.pos_round_join(pg_temp.qr(c_t1));
  perform pg_temp.ok((v_r->>'already')::boolean and pg_temp.teams_in(v_p1) = 1, 'scan ulang tim yang sama idempoten (tidak makan slot dua kali)');
  perform pg_temp.expect_err($q$select public.pos_round_start()$q$, 'round_not_full');
  perform pg_temp.ok(pg_temp.is_open(v_p1), 'slot masih ada: pos Tersedia');
  perform public.pos_round_join(pg_temp.qr(c_t2));
  perform pg_temp.ok(pg_temp.is_open(v_p1), '2 dari 3 slot: pos masih Tersedia');
  perform public.pos_round_join(pg_temp.qr(c_t3));
  perform pg_temp.ok(not pg_temp.is_open(v_p1), 'slot penuh: pos otomatis Tidak tersedia');
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t4)), 'round_full');
  perform pg_temp.ok(pg_temp.round_status(v_p1) = 'lobby', 'slot penuh TIDAK langsung memulai permainan');
  -- guard mengeluarkan tim yang tidak jadi bermain: slot kosong, pos Tersedia lagi
  v_r := public.pos_round_leave(c_t3);
  perform pg_temp.ok(pg_temp.is_open(v_p1) and pg_temp.teams_in(v_p1) = 2, 'tim dikeluarkan: slot kosong dan pos Tersedia lagi');
  perform pg_temp.expect_err(format($q$select public.pos_round_leave(%L)$q$, c_t3), 'not_in_round');
  perform pg_temp.expect_err($q$select public.pos_round_start()$q$, 'round_not_full');
  perform pg_temp.as_user(c_g2);
  v_r := public.pos_round_join(pg_temp.qr(c_t3));
  perform pg_temp.ok(pg_temp.teams_in(v_p2) = 1, 'tim yang dikeluarkan bebas bermain di pos lain');
  perform public.pos_round_leave(c_t3);
  perform pg_temp.as_user(c_g1);
  perform public.pos_round_join(pg_temp.qr(c_t3));            -- tim yang dikeluarkan boleh masuk lagi ke pos yang sama (tidak dihitung bermain)
  perform pg_temp.ok(not pg_temp.is_open(v_p1) and pg_temp.teams_in(v_p1) = 3, 'penuh lagi: Tidak tersedia');
  -- tim yang sedang aktif tidak bisa ikut pos lain
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t1)), 'team_in_round');
  -- guard hanya mengelola pos sendiri
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.pos_round_leave(%L)$q$, c_t4), 'not_in_round');

  -- ---- Mulai + timer ----
  perform pg_temp.expect_err($q$select public.pos_round_pick_winner(null)$q$, 'invalid_input');
  v_r := public.pos_round_start();
  perform pg_temp.ok(v_r->'state'->'round'->>'status' = 'running' and (v_r->'state'->'round'->>'ends_at') is not null
                     and not (v_r->'state'->'round'->>'time_up')::boolean, 'Mulai: ronde berjalan dengan ends_at');
  perform pg_temp.ok((select ends_at - started_at from pos_rounds where post_id = v_p1 and status = 'running') = interval '60 seconds', 'ends_at = Mulai + batas waktu pos (60 dtk)');
  perform pg_temp.expect_err($q$select public.pos_round_start()$q$, 'round_not_lobby');
  perform pg_temp.expect_err(format($q$select public.pos_round_leave(%L)$q$, c_t3), 'round_running');
  perform pg_temp.expect_err($q$select public.pos_round_cancel()$q$, 'round_running');
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t4)), 'round_running');
  perform pg_temp.ok(not pg_temp.is_open(v_p1), 'ronde berjalan: pos Tidak tersedia');
  perform pg_temp.expect_err(format($q$select public.pos_round_pick_winner(%L)$q$, c_t2), 'time_not_up');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t2)), 'time_not_up');
  perform pg_temp.expect_err($q$select public.pos_round_close()$q$, 'time_not_up');
  -- admin tidak bisa memakai RPC guard
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.pos_round_start()$q$, 'forbidden');
  perform pg_temp.as_user(c_g1);

  -- ---- akhiri lebih awal, juara berurutan, undo ----
  v_r := public.pos_round_end_early();
  perform pg_temp.ok((v_r->'state'->'round'->>'time_up')::boolean, 'akhiri lebih awal: waktu langsung habis');
  perform public.pos_round_end_early();                       -- idempoten
  perform pg_temp.expect_err($q$select public.pos_round_undo_winner()$q$, 'nothing_to_undo');
  perform pg_temp.expect_err(format($q$select public.pos_round_pick_winner(%L)$q$, c_t5), 'not_in_round');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t2)), 'winners_incomplete');
  v_r := public.pos_round_pick_winner(c_t2);
  perform pg_temp.ok((select place from pos_round_teams where team_id = c_t2 and active) = 1, 'ketukan pertama = juara 1');
  v_r := public.pos_round_pick_winner(c_t2);                  -- idempoten
  perform pg_temp.ok((select count(*) from pos_round_teams where place is not null and post_id = v_p1) = 1, 'mengetuk tim yang sama lagi tidak menambah juara');
  v_r := public.pos_round_undo_winner();
  perform pg_temp.ok((select place from pos_round_teams where team_id = c_t2 and active) is null, 'urungkan juara terakhir');
  perform public.pos_round_pick_winner(c_t1);
  perform public.pos_round_pick_winner(c_t2);
  perform pg_temp.ok((select place from pos_round_teams where team_id = c_t1 and active) = 1
                     and (select place from pos_round_teams where team_id = c_t2 and active) = 2, 'juara berurutan: tim 1 juara 1, tim 2 juara 2');
  perform pg_temp.expect_err(format($q$select public.pos_round_pick_winner(%L)$q$, c_t3), 'winners_complete');
  perform pg_temp.ok(pg_temp.cash(c_t1) = 1000 and pg_temp.cash(c_t2) = 1000, 'memilih juara belum mengkredit saldo');

  -- ---- klaim lewat scan ulang ----
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t3)), 'not_a_winner');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t4)), 'not_in_round');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, gen_random_uuid()), 'team_not_found');
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t1)), 'round_not_running');   -- pos 97 hanya punya lobi kosong: klaim tim pos lain tidak bisa dipakai di sini
  perform pg_temp.as_user(c_g1);
  v_r := public.pos_round_claim(pg_temp.qr(c_t1));
  perform pg_temp.ok(pg_temp.cash(c_t1) = 51000 and (v_r->'claim'->>'amount')::bigint = 50000 and (v_r->'claim'->>'place')::int = 1
                     and not (v_r->>'closed')::boolean, 'juara 1 scan ulang: saldo +50.000');
  perform pg_temp.ok((select count(*) from payouts where team_id = c_t1 and post_id = v_p1 and amount = 50000 and note = 'Juara 1') = 1, 'klaim tercatat di payouts (note Juara 1)');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t1)), 'already_claimed');
  perform pg_temp.ok(pg_temp.cash(c_t1) = 51000, 'klaim ganda tidak menambah saldo');
  perform pg_temp.expect_err($q$select public.pos_round_undo_winner()$q$, 'winners_locked');
  perform pg_temp.ok(pg_temp.round_status(v_p1) = 'running' and not pg_temp.is_open(v_p1), 'masih ada juara belum klaim: ronde belum tutup, pos Tidak tersedia');
  perform pg_temp.expect_err($q$select public.admin_set_game_state('finished')$q$, 'forbidden');
  v_r := public.pos_round_claim(pg_temp.qr(c_t2));
  perform pg_temp.ok(pg_temp.cash(c_t2) = 21000 and (v_r->>'closed')::boolean, 'juara 2 scan ulang: saldo +20.000 dan ronde tertutup');
  perform pg_temp.ok(pg_temp.round_status(v_p1) = 'done' and pg_temp.is_open(v_p1), 'ronde selesai: pos otomatis Tersedia lagi');
  perform pg_temp.ok(pg_temp.cash(c_t3) = 1000, 'tim non-juara tidak menerima hadiah');
  perform pg_temp.ok(not exists (select 1 from pos_round_teams where team_id in (c_t1, c_t2, c_t3) and active), 'semua peserta dilepas (active = false)');
  perform pg_temp.ok((select count(*) from audit_log where action = 'pos_round_claim' and (payload->>'post_id')::uuid = v_p1) = 2, 'klaim tercatat di audit_log');

  -- ---- pindah pos: tidak boleh main di pos yang sama berturut-turut ----
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t1)), 'same_post_again');
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t3)), 'same_post_again');
  perform pg_temp.ok(pg_temp.teams_in(v_p1) = 0, 'same_post_again tidak mengambil slot');
  perform pg_temp.as_user(c_g2);
  perform public.pos_round_join(pg_temp.qr(c_t1));
  perform pg_temp.ok(pg_temp.teams_in(v_p2) = 1, 'pindah ke pos lain diizinkan');

  -- ---- tutup ronde: juara yang belum klaim hangus ----
  perform public.pos_round_join(pg_temp.qr(c_t4));
  perform pg_temp.ok(not pg_temp.is_open(v_p2), 'pos 97 penuh (2/2): Tidak tersedia');
  perform pg_temp.as_user(v_admin);
  v_r := public.admin_pos_round_list();
  perform pg_temp.ok((select count(*) from jsonb_array_elements(v_r) e where (e->>'post_id')::uuid = v_p2 and e->>'status' = 'lobby' and (e->>'teams')::int = 2) = 1,
                     'admin_pos_round_list memuat ronde lobi pos 97 (2 tim)');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.admin_pos_round_list()$q$, 'forbidden');
  perform pg_temp.as_user(c_g2);
  perform public.pos_round_start();
  perform pg_temp.time_up(v_p2);
  perform public.pos_round_pick_winner(c_t4);
  v_cash := pg_temp.cash(c_t4);
  perform public.pos_round_close();
  perform pg_temp.ok(pg_temp.round_status(v_p2) = 'done' and pg_temp.is_open(v_p2) and pg_temp.cash(c_t4) = v_cash, 'tutup ronde: ronde selesai, hadiah belum diklaim hangus (saldo tetap), pos Tersedia lagi');
  perform pg_temp.ok((select jsonb_array_length(payload->'forfeited') from audit_log where action = 'pos_round_close' and (payload->>'post_id')::uuid = v_p2) = 1, 'hadiah yang hangus tercatat di audit_log');
  perform pg_temp.expect_err($q$select public.pos_round_close()$q$, 'no_round');
  perform pg_temp.expect_err(format($q$select public.pos_round_join(%L)$q$, pg_temp.qr(c_t4)), 'same_post_again');   -- tim yang sudah bermain di ronde yang ditutup tetap terhitung

  -- ---- batalkan ronde lobi: tidak dihitung sebagai riwayat main ----
  perform pg_temp.as_user(c_g3);
  perform public.pos_round_join(pg_temp.qr(c_t5));
  v_r := public.pos_round_cancel();
  perform pg_temp.ok(pg_temp.round_status(v_p3) = 'cancelled' and pg_temp.teams_in(v_p3) = 0 and pg_temp.is_open(v_p3), 'guard membatalkan lobi: slot kosong, pos Tersedia');
  perform pg_temp.expect_err($q$select public.pos_round_cancel()$q$, 'no_round');
  perform public.pos_round_join(pg_temp.qr(c_t5));
  perform pg_temp.ok(pg_temp.teams_in(v_p3) = 1, 'ronde yang dibatalkan tidak memicu same_post_again');

  -- ---- pos tanpa timer (cepat-cepatan): duration_sec null ----
  perform pg_temp.as_user(v_admin);
  v_p4 := public.admin_upsert_post(null, 'Pos 99 · Uji Balapan', 'Lapangan D', c_g4, 'rally', 2, null, array[7000, 3000]::bigint[]);
  perform pg_temp.ok((select duration_sec is null and max_teams = 2 and prize_amounts = array[7000, 3000]::bigint[] from posts where id = v_p4),
                     'pos tanpa timer tersimpan (duration_sec null)');
  perform pg_temp.ok(pg_temp.is_open(v_p4), 'pos tanpa timer dengan kuota + hadiah dianggap dikonfigurasi: Tersedia saat game open');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 60, array[7000, 3000]::bigint[])$q$, v_p4), 'game_not_setup');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_rules(%L, 2, 5, array[7000, 3000]::bigint[])$q$, v_p4), 'invalid_input');
  perform pg_temp.as_user(c_g4);
  v_r := public.pos_round_get();
  perform pg_temp.ok((v_r->'post'->>'configured')::boolean and v_r->'post'->'duration_sec' = 'null'::jsonb, 'pos_round_get: tanpa timer tetap terkonfigurasi');
  perform public.pos_round_join(pg_temp.qr(c_t7));
  v_r := public.pos_round_join(pg_temp.qr(c_t8));
  perform pg_temp.ok(not pg_temp.is_open(v_p4), 'pos tanpa timer penuh: Tidak tersedia');
  v_r := public.pos_round_start();
  perform pg_temp.ok(v_r->'state'->'round'->>'status' = 'running' and v_r->'state'->'round'->'ends_at' = 'null'::jsonb
                     and v_r->'state'->'round'->'duration_sec' = 'null'::jsonb and (v_r->'state'->'round'->>'time_up')::boolean
                     and not (v_r->'state'->'round'->>'has_timer')::boolean, 'Mulai tanpa timer: ends_at null, langsung boleh menetapkan juara');
  perform pg_temp.expect_err($q$select public.pos_round_end_early()$q$, 'no_timer');
  perform pg_temp.expect_err(format($q$select public.pos_round_claim(%L)$q$, pg_temp.qr(c_t8)), 'winners_incomplete');
  perform public.pos_round_pick_winner(c_t8);
  perform public.pos_round_pick_winner(c_t7);
  perform pg_temp.ok((select place from pos_round_teams where team_id = c_t8 and active) = 1 and (select place from pos_round_teams where team_id = c_t7 and active) = 2,
                     'tanpa timer: juara diketuk berurutan sesuai finis, tanpa menunggu waktu habis');
  v_r := public.pos_round_claim(pg_temp.qr(c_t8));
  perform pg_temp.ok(pg_temp.cash(c_t8) = 8000 and not (v_r->>'closed')::boolean, 'tanpa timer: juara 1 klaim +7.000');
  v_r := public.pos_round_claim(pg_temp.qr(c_t7));
  perform pg_temp.ok(pg_temp.cash(c_t7) = 4000 and (v_r->>'closed')::boolean and pg_temp.is_open(v_p4), 'tanpa timer: klaim terakhir menutup ronde, pos Tersedia lagi');
  -- tutup ronde kapan saja (hadiah belum diklaim hangus)
  perform public.pos_round_join(pg_temp.qr(c_t1));
  perform public.pos_round_join(pg_temp.qr(c_t2));
  perform public.pos_round_start();
  perform public.pos_round_pick_winner(c_t1);
  v_cash := pg_temp.cash(c_t1);
  perform public.pos_round_close();
  perform pg_temp.ok(not exists (select 1 from pos_rounds where post_id = v_p4 and status in ('lobby', 'running')) and pg_temp.cash(c_t1) = v_cash
                     and pg_temp.is_open(v_p4), 'tanpa timer: tutup ronde kapan saja, hadiah belum diklaim hangus');
  -- pos bertimer tetap menolak pilih juara sebelum waktu habis (sudah dibuktikan di atas); pos 98 punya timer
  perform pg_temp.ok((select count(*) from pos_rounds where post_id = v_p4 and duration_sec is null) = 2, 'ronde pos tanpa timer menyimpan duration_sec null');

  -- ---- saklar manual dan hadiah manual tidak berlaku untuk rally ----
  perform pg_temp.expect_err($q$select public.guard_set_post_open(true)$q$, 'not_applicable');
  perform pg_temp.expect_err(format($q$select public.award_payout(gen_random_uuid(), %L, 1000)$q$, c_t1), 'not_applicable');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_set_post_open(%L, true)$q$, v_p1), 'not_applicable');

  -- ---- finish game: diblokir selama ada ronde berjalan; lobi dibatalkan otomatis ----
  perform pg_temp.as_user(c_g3);
  perform public.pos_round_join(pg_temp.qr(c_t6));
  perform public.pos_round_start();
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_set_game_state('finished')$q$, 'pos_round_unfinished');
  perform public.admin_pos_round_cancel(v_p3);
  perform pg_temp.ok(pg_temp.round_status(v_p3) = 'cancelled' and not exists (select 1 from pos_round_teams where team_id in (c_t5, c_t6) and active),
                     'admin membatalkan ronde macet: peserta dilepas');
  perform pg_temp.expect_err(format($q$select public.admin_pos_round_cancel(%L)$q$, v_p3), 'no_round');
  perform pg_temp.as_user(c_g1);
  perform public.pos_round_join(pg_temp.qr(c_t6));          -- lobi di pos 96 saat game selesai
  perform pg_temp.as_user(v_admin);
  perform public.admin_set_game_state('finished');
  perform pg_temp.ok(not exists (select 1 from pos_rounds where status in ('lobby', 'running'))
                     and not exists (select 1 from pos_round_teams where active)
                     and (select count(*) from pos_rounds where post_id = v_p1 and status = 'cancelled') = 1
                     and not pg_temp.is_open(v_p1) and not pg_temp.is_open(v_p2),
                     'game finished: lobi dibatalkan dan semua pos Tidak tersedia');

  -- ---- tabel dan fungsi internal tertutup untuk klien; sinyal realtime terpasang ----
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.pos_rounds$q$, 'permission denied for table pos_rounds');
  perform pg_temp.expect_err($q$select * from public.pos_round_teams$q$, 'permission denied for table pos_round_teams');
  perform pg_temp.expect_err($q$select public.pos_round_json(gen_random_uuid())$q$, 'permission denied for function pos_round_json');
  perform pg_temp.expect_err($q$select public.rally_sync_open()$q$, 'permission denied for function rally_sync_open');
  reset role;
  perform pg_temp.ok((select count(*) from pg_trigger where tgname in ('rally_notify_rounds', 'rally_notify_teams', 'rally_sync_rounds', 'rally_sync_teams',
                                                                       'rally_sync_game', 'rally_sync_posts', 'pos_block_gamble_team')) = 7,
                     'trigger ketersediaan otomatis, sinyal realtime, dan blokir tim ganda terpasang');

  -- ---- reset game membersihkan ronde, aturan pos tetap ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_reset_game();
  perform pg_temp.ok((select count(*) from pos_rounds) = 0 and (select count(*) from pos_round_teams) = 0, 'reset game mengosongkan ronde dan peserta pos');
  perform pg_temp.ok((select max_teams = 3 and duration_sec = 60 from posts where id = v_p1), 'aturan pos (kuota, waktu, hadiah) tetap sesudah reset');
  perform pg_temp.ok(not pg_temp.is_open(v_p1), 'sesudah reset (setup) pos Tidak tersedia');
end $t$;

rollback;
