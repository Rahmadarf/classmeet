-- Tes SQL minigame tebak kartu + pencairan pos judi (scripts/sql/judi-cards.sql). Berjalan di dalam transaksi yang di-ROLLBACK:
-- tidak ada data, status game, atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-judi-cards.sql
-- Syarat: pic-lomba.sql, judi.sql, judi-cards.sql, dan game-reset.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: aturan pasangan (rank DAN warna sama; 52 kartu = 26 pasangan); batas konfigurasi (target <= 26 di mode kartu); acak
-- menghasilkan 52 kartu unik; Mulai butuh kartu teracak dan tertutup; tebakan benar menambah poin otomatis, salah tidak berakibat; kartu
-- terpasang ditolak; idempotensi; undo; batas waktu; +/- ditolak di mode kartu; wajah kartu tidak bocor lewat gamble_display; Selesai
-- tidak mengubah saldo; gamble_claim mengkredit tepat sekali (idempoten, hanya di pos itu, hanya saat game open/paused); finish game
-- diblokir selama ada hasil belum diambil; cairkan paksa admin; jejak events cocok dengan perubahan saldo; tabel tertutup untuk klien;
-- reset game membersihkan; pos Remember Card = SATU pos rally terpilih (batas satu, lomba ditolak, sibuk ditolak, saklar manual ditolak), maks. pemain
-- (round_full) dan ketersediaan pos otomatis, Waktu Mengingat (wajib sekali, menutup sendiri, Acak ulang membuka lagi).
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
-- jumlah slot yang wajah kartunya terlihat di keluaran gamble_display
create function pg_temp.turn(p_round uuid, p_team uuid) returns void language plpgsql as
$$ begin update gamble_rounds set turn_team_id = p_team where id = p_round; end $$;
create function pg_temp.turn_of(p_round uuid) returns uuid language sql as $$ select turn_team_id from gamble_rounds where id = p_round $$;
create function pg_temp.faces(d jsonb) returns int language sql as
$$ select count(*)::int from jsonb_array_elements(d->'slots') e where jsonb_typeof(e->'card') = 'number' $$;

do $t$
declare
  c_g1   constant uuid := '00000000-0000-4000-8000-0000000001e1';   -- guard, pos judi 1
  c_g2   constant uuid := '00000000-0000-4000-8000-0000000001e2';   -- guard, pos judi 2
  c_disp constant uuid := '00000000-0000-4000-8000-0000000001e5';   -- akun layar publik
  c_pic  constant uuid := '00000000-0000-4000-8000-0000000001e6';   -- PIC lomba
  c_t1   constant uuid := '00000000-0000-4000-8000-0000000001f1';
  c_t2   constant uuid := '00000000-0000-4000-8000-0000000001f2';
  c_t3   constant uuid := '00000000-0000-4000-8000-0000000001f3';
  c_t4   constant uuid := '00000000-0000-4000-8000-0000000001f4';
  v_admin uuid;
  v_post1 uuid; v_post2 uuid; v_lomba uuid;
  v_r jsonb; v_d jsonb; v_c jsonb; v_round uuid;
  v_req uuid;
  v_a1 int; v_b1 int; v_a2 int; v_b2 int; v_a3 int; v_b3 int; v_x int; v_y int;
  v_i int; v_n int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  -- Isolasi dari data sungguhan di database ini (mis. ronde yang sedang diuji panitia): hasil yang belum diambil dianggap sudah diambil
  -- DI DALAM transaksi ini saja (di-ROLLBACK), supaya ringkasan admin dan blokir finish game hanya menghitung data uji.
  update gamble_entries set claimed_at = now() where status = 'settled' and claimed_at is null;
  -- finish game juga ditolak bila ada berita tayang (`news_pending`, diperiksa lebih dulu); anggap tidak ada, di transaksi ini saja.
  perform set_config('classmeet.system', 'on', true);
  update news set status = 'applied', effect_applied_at = now() where status = 'live';
  perform set_config('classmeet.system', 'off', true);

  perform pg_temp.mkuser(c_g1, 'ujikartug1', 'guard');
  perform pg_temp.mkuser(c_g2, 'ujikartug2', 'guard');
  perform pg_temp.mkuser(c_disp, 'ujikartudisp', 'display');
  perform pg_temp.mkuser(c_pic, 'ujikartupic', 'pic');
  perform pg_temp.mkteam(c_t1, 'ujikartut1', 'UK0001', 200000);
  perform pg_temp.mkteam(c_t2, 'ujikartut2', 'UK0002', 100000);
  perform pg_temp.mkteam(c_t3, 'ujikartut3', 'UK0003', 50000);
  perform pg_temp.mkteam(c_t4, 'ujikartut4', 'UK0004', 300000);

  -- ---- aturan pasangan ----
  perform pg_temp.ok(public.gamble_card_pair_key(0) = public.gamble_card_pair_key(39), 'As sekop + As keriting = pasangan (sama-sama hitam)');
  perform pg_temp.ok(public.gamble_card_pair_key(13) = public.gamble_card_pair_key(26), 'As hati + As wajik = pasangan (sama-sama merah)');
  perform pg_temp.ok(public.gamble_card_pair_key(0) <> public.gamble_card_pair_key(13), 'As sekop + As hati bukan pasangan (beda warna)');
  perform pg_temp.ok(public.gamble_card_pair_key(0) <> public.gamble_card_pair_key(1), 'As sekop + 2 sekop bukan pasangan (beda rank)');
  perform pg_temp.ok((select count(distinct public.gamble_card_pair_key(c)) from generate_series(0, 51) c) = 26, '52 kartu menghasilkan 26 kunci pasangan');
  perform pg_temp.ok(not exists (select 1 from generate_series(0, 51) c group by public.gamble_card_pair_key(c) having count(*) <> 2),
                     'tiap kunci pasangan tepat 2 kartu (tidak ada kartu tanpa pasangan)');

  -- ---- konfigurasi ----
  perform pg_temp.as_user(v_admin);
  -- isolasi dari data sungguhan: penanda pos Remember Card yang sungguhan dilepas di transaksi ini saja (di-ROLLBACK)
  update posts set is_remember_card = false where is_remember_card;
  v_post1 := public.admin_upsert_post(null, 'Pos 96 · Uji Kartu', 'Lapangan A', c_g1, 'rally');
  v_post2 := public.admin_upsert_post(null, 'Pos 97 · Uji Kartu 2', 'Lapangan B', c_g2, 'rally');
  v_lomba := public.admin_upsert_post(null, 'Lomba 9 · Uji', 'Lapangan C', c_pic, 'lomba');
  perform pg_temp.expect_err($q$select public.admin_upsert_post(null, 'Pos 98 · X', 'L', gen_random_uuid(), 'judi')$q$, 'invalid_input');

  -- ---- pos Remember Card: satu pos rally terpilih ----
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err($q$select public.gamble_get_round()$q$, 'not_judi_post');   -- belum ada yang ditunjuk
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format($q$select public.admin_set_remember_card_post(%L)$q$, v_post1), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_set_remember_card_post(%L)$q$, v_lomba), 'invalid_input');   -- lomba tidak boleh
  perform pg_temp.expect_err($q$select public.admin_set_remember_card_post(gen_random_uuid())$q$, 'post_not_found');
  perform public.admin_set_remember_card_post(v_post1);
  perform pg_temp.ok((select count(*) from posts where is_remember_card) = 1 and (select is_remember_card from posts where id = v_post1), 'pos 96 menjadi pos Remember Card (satu-satunya)');
  perform public.admin_set_remember_card_post(v_post2);
  perform pg_temp.ok((select count(*) from posts where is_remember_card) = 1 and (select is_remember_card from posts where id = v_post2)
                     and not (select is_remember_card from posts where id = v_post1), 'menunjuk pos lain menggeser penanda: tetap hanya satu pos');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err($q$select public.gamble_get_round()$q$, 'not_judi_post');   -- penjaga pos lain memakai halaman biasa
  perform pg_temp.as_user(v_admin);
  perform public.admin_set_remember_card_post(null);
  perform pg_temp.ok(not exists (select 1 from posts where is_remember_card), 'penanda bisa dilepas (null)');
  perform public.admin_set_remember_card_post(v_post1);
  perform pg_temp.ok((select count(*) from pg_indexes where indexname = 'posts_one_remember_card') = 1, 'indeks unik: maksimal satu pos Remember Card');
  perform pg_temp.ok((select count(*) from audit_log where action = 'remember_card_post_set' and created_at = now()) = 4, 'penunjukan pos tercatat di audit_log');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(27, 300, 30000, 10000, 500000, 'cards', 60)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 5)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'domino', 60)$q$, 'config_invalid');
  perform public.admin_gamble_save_config(27, 300, 30000, 10000, 500000, 'manual', 60);
  perform pg_temp.ok(public.admin_gamble_get()->'config'->>'mode' = 'manual', 'mode manual boleh dengan target > 26');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(27, 300, 30000, 10000, 500000, 'cards', null)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 60, 0, 20)$q$, 'config_invalid');
  perform pg_temp.expect_err($q$select public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 60, 3, 4)$q$, 'config_invalid');
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 60, 3, 20);
  v_r := public.admin_gamble_get()->'config';
  perform pg_temp.ok(v_r->>'mode' = 'cards' and (v_r->>'card_duration_sec')::int = 60 and (v_r->>'max_players')::int = 3 and (v_r->>'memorize_sec')::int = 20,
                     'konfigurasi tersimpan: mode cards, 60 detik, maks. 3 pemain, mengingat 20 detik');

  -- ---- lobi: ronde menyalin mode dan durasi ----
  perform pg_temp.set_state('open');
  -- ketersediaan pos Remember Card OTOMATIS (game open, belum ada ronde): Tersedia; saklar manual ditolak
  perform pg_temp.ok((select is_open from posts where id = v_post1), 'game open dan belum ada ronde: pos Remember Card otomatis Tersedia');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err($q$select public.guard_set_post_open(false)$q$, 'not_applicable');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_set_post_open(%L, false)$q$, v_post1), 'not_applicable');
  perform pg_temp.expect_err(format($q$select public.admin_set_post_open(%L, true)$q$, v_post2), 'not_applicable');   -- pos rally biasa juga otomatis (pos-rounds.sql)
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_join(gen_random_uuid(), c_t1, 100000);
  v_round := (v_r->>'id')::uuid;
  perform pg_temp.ok(v_r->>'mode' = 'cards' and (v_r->>'duration_sec')::int = 60 and not (v_r->>'cards_ready')::boolean,
                     'ronde baru: mode cards, 60 detik, kartu belum diacak');
  perform pg_temp.ok((v_r->>'max_players')::int = 3 and (v_r->>'memorize_sec')::int = 20, 'ronde menyalin maks. pemain (3) dan waktu mengingat (20 detik)');
  perform public.gamble_join(gen_random_uuid(), c_t2, 50000);
  perform pg_temp.ok((select is_open from posts where id = v_post1), '2 dari 3 pemain: pos masih Tersedia');
  perform public.gamble_join(gen_random_uuid(), c_t3, 20000);
  perform pg_temp.ok(not (select is_open from posts where id = v_post1), 'pemain penuh (3 dari 3): pos otomatis Tidak tersedia');
  perform pg_temp.expect_err(format($q$select public.gamble_join(gen_random_uuid(), %L, 10000)$q$, c_t4), 'round_full');
  -- konfigurasi diubah tidak memengaruhi ronde ini
  perform pg_temp.as_user(v_admin);
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 120);
  perform pg_temp.as_user(c_g1);
  perform pg_temp.ok((public.gamble_get_round()->'round'->>'duration_sec')::int = 60, 'durasi ronde terkunci saat dibuat');

  -- ---- layar: jumlah peserta (animasi menunggu di layar berhenti bila > 0) ----
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok((v_d->>'teams')::int = 3 and v_d->>'phase' = 'lobby', 'layar lobi: teams = 3 peserta (hanya angka)');
  perform pg_temp.as_user(c_g1);

  -- ---- Mulai butuh kartu ----
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, v_round), 'cards_not_shuffled');
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'cards_not_shuffled');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 1, 2)$q$, v_round, c_t1), 'round_not_running');

  -- ---- acak ----
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_shuffle(%L)$q$, v_round), 'not_judi_post');
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_shuffle(v_round);
  perform pg_temp.ok((v_r->>'cards_ready')::boolean and (v_r->>'shuffle_seq')::int = 1, 'acak: kartu siap, shuffle_seq = 1');
  perform pg_temp.ok((select count(*) from gamble_cards where round_id = v_round) = 52
                     and (select count(distinct slot) from gamble_cards where round_id = v_round) = 52
                     and (select count(distinct card) from gamble_cards where round_id = v_round) = 52
                     and (select min(slot) from gamble_cards where round_id = v_round) = 1
                     and (select max(card) from gamble_cards where round_id = v_round) = 51,
                     '52 slot unik berisi 52 kartu unik (0..51)');
  perform pg_temp.ok(not exists (select 1 from gamble_cards where round_id = v_round and matched_by is not null), 'acak: tidak ada kartu terpasang');
  v_r := public.gamble_shuffle(v_round);
  perform pg_temp.ok((v_r->>'shuffle_seq')::int = 2, 'acak ulang diizinkan sebelum Mulai (shuffle_seq = 2)');
  perform pg_temp.ok(jsonb_array_length(v_r->'matched') = 0 and not (v_r->>'cards_open')::boolean, 'JSON penjaga: tanpa kartu terpasang, kartu tertutup');
  perform pg_temp.ok(v_r::text !~ '"card"', 'JSON penjaga tidak memuat wajah kartu');

  -- ---- layar: kartu tertutup tidak bocor, buka/tutup ----
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(v_d->>'phase' = 'lobby' and jsonb_array_length(v_d->'slots') = 52 and pg_temp.faces(v_d) = 0, 'layar lobi: 52 slot, semua tertutup');
  -- ---- Waktu Mengingat: wajib sekali, kartu terbuka lalu menutup sendiri ----
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, v_round), 'memorize_required');
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'not_judi_post');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'forbidden');
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_start_memorize(v_round);
  perform pg_temp.ok((v_r->>'cards_open')::boolean and v_r->>'memorize_ends_at' is not null and not (v_r->>'memorize_done')::boolean, 'Waktu Mengingat dimulai: kartu terbuka');
  perform pg_temp.ok((select extract(epoch from (memorize_ends_at - memorize_started_at)) from gamble_rounds where id = v_round) = 20, 'lamanya = 20 detik (waktu mengingat ronde)');
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(pg_temp.faces(v_d) = 52 and (v_d->>'cards_open')::boolean and v_d->>'memorize_ends_at' is not null, 'layar: 52 wajah terlihat selama Waktu Mengingat, beserta batas waktunya');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, v_round), 'memorizing');
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'memorize_used');
  -- waktu habis: kartu menutup otomatis tanpa aksi apa pun
  update gamble_rounds set memorize_ends_at = now() - interval '1 second' where id = v_round;
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(pg_temp.faces(v_d) = 0 and not (v_d->>'cards_open')::boolean, 'waktu mengingat habis: kartu otomatis tertutup di layar');
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_get_round()->'round';
  perform pg_temp.ok(not (v_r->>'cards_open')::boolean and (v_r->>'memorize_done')::boolean, 'JSON penjaga: mengingat selesai, kartu tertutup');
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'memorize_used');

  -- ---- tim pertama (hasil suit) wajib dipilih sebelum Mulai ----
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_start(%L)$q$, v_round), 'first_team_required');
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_set_first(%L, %L)$q$, v_round, c_t2), 'not_judi_post');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format($q$select public.gamble_set_first(%L, %L)$q$, v_round, c_t2), 'forbidden');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_set_first(%L, %L)$q$, v_round, c_t4), 'entry_not_found');
  v_r := public.gamble_set_first(v_round, c_t2);
  perform pg_temp.ok(v_r->>'first_team_id' = c_t2::text and v_r->'turn_team_id' = 'null'::jsonb, 'tim pertama dipilih (tim 2, urutan tengah); giliran belum berjalan');
  v_r := public.gamble_set_first(v_round, c_t2);
  perform pg_temp.ok(v_r->>'first_team_id' = c_t2::text, 'memilih ulang tim yang sama idempoten');
  perform pg_temp.ok((select count(*) from audit_log where action = 'gamble_first_team_set' and payload->>'round_id' = v_round::text and created_at = now()) = 2, 'pilihan tim pertama tercatat di audit_log');

  -- ---- Mulai ----
  v_r := public.gamble_start(v_round);
  perform pg_temp.ok(v_r->>'turn_team_id' = c_t2::text, 'Mulai: giliran pertama = tim pertama (tim 2)');
  perform pg_temp.ok(not (select is_open from posts where id = v_post1), 'ronde berjalan: pos otomatis Tidak tersedia');
  perform pg_temp.ok(v_r->>'status' = 'running' and (v_r->>'ends_at') is not null, 'ronde berjalan dengan ends_at');
  perform pg_temp.ok((select extract(epoch from (ends_at - started_at)) from gamble_rounds where id = v_round) = 60, 'batas waktu = 60 detik dari Mulai');
  perform pg_temp.expect_err(format($q$select public.gamble_shuffle(%L)$q$, v_round), 'round_not_lobby');
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'round_not_lobby');
  perform pg_temp.expect_err(format($q$select public.gamble_adjust(gen_random_uuid(), %L, %L, 1)$q$, v_round, c_t1), 'invalid_input');
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(v_d->>'phase' = 'running' and pg_temp.faces(v_d) = 0 and not (v_d->>'time_up')::boolean, 'layar berjalan: kartu tertutup, belum habis waktu');

  -- ---- temukan pasangan di susunan ini (tes berjalan sebagai superuser, bebas membaca tabel) ----
  select a.slot, b.slot into v_a1, v_b1 from gamble_cards a join gamble_cards b
    on b.round_id = a.round_id and b.slot > a.slot and public.gamble_card_pair_key(b.card) = public.gamble_card_pair_key(a.card)
   where a.round_id = v_round order by a.slot limit 1;
  select a.slot, b.slot into v_a2, v_b2 from gamble_cards a join gamble_cards b
    on b.round_id = a.round_id and b.slot > a.slot and public.gamble_card_pair_key(b.card) = public.gamble_card_pair_key(a.card)
   where a.round_id = v_round and a.slot not in (v_a1, v_b1) and b.slot not in (v_a1, v_b1) order by a.slot limit 1;
  select a.slot, b.slot into v_a3, v_b3 from gamble_cards a join gamble_cards b
    on b.round_id = a.round_id and b.slot > a.slot and public.gamble_card_pair_key(b.card) = public.gamble_card_pair_key(a.card)
   where a.round_id = v_round and a.slot not in (v_a1, v_b1, v_a2, v_b2) and b.slot not in (v_a1, v_b1, v_a2, v_b2) order by a.slot limit 1;
  -- kartu bukan pasangan: v_a3 dengan kartu lain yang kuncinya beda
  select c.slot into v_y from gamble_cards c
   where c.round_id = v_round and c.slot not in (v_a1, v_b1, v_a2, v_b2, v_a3, v_b3)
     and public.gamble_card_pair_key(c.card) <> (select public.gamble_card_pair_key(card) from gamble_cards where round_id = v_round and slot = v_a3)
   order by c.slot limit 1;
  v_x := v_a3;
  perform pg_temp.ok(v_a1 is not null and v_a2 is not null and v_a3 is not null and v_y is not null, 'tiga pasangan dan satu bukan-pasangan ditemukan');

  -- ---- tebakan: validasi ----
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 5, 5)$q$, v_round, c_t1), 'same_card');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 0, 5)$q$, v_round, c_t1), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 5, 53)$q$, v_round, c_t1), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 1, 2)$q$, v_round, c_t4), 'entry_not_found');
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 1, 2)$q$, v_round, c_t1), 'not_judi_post');
  perform pg_temp.as_user(c_g1);

  -- ---- giliran: dikunci server dan berputar menurut daftar (tim 1, 2, 3 = urutan masuk), mulai dari tim 2 ----
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, %s, %s)$q$, v_round, c_t1, v_x, v_y), 'not_your_turn');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, %s, %s)$q$, v_round, c_t3, v_x, v_y), 'not_your_turn');
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t2, 'tebakan di luar giliran ditolak; giliran tetap tim 2');
  v_r := public.gamble_pick(gen_random_uuid(), v_round, c_t2, v_x, v_y);   -- salah: tetap pindah
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t3 and v_r->'round'->>'turn_team_id' = c_t3::text, 'sesudah tebakan salah giliran pindah ke tim 3 (di bawah tim 2)');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, %s, %s)$q$, v_round, c_t2, v_x, v_y), 'not_your_turn');
  perform public.gamble_pick(gen_random_uuid(), v_round, c_t3, v_x, v_y);
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t1, 'tim 3 (terakhir) menebak: giliran berputar ke tim 1 (paling atas)');
  -- kesalahan yang ditolak (kartu sama/ terpasang) tidak menghabiskan giliran
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 5, 5)$q$, v_round, c_t1), 'same_card');
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t1, 'tebakan yang ditolak tidak memindahkan giliran');
  -- pindah giliran eksplisit (koreksi)
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_set_turn(%L, %L)$q$, v_round, c_t2), 'not_judi_post');
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_set_turn(%L, %L)$q$, v_round, c_t4), 'entry_not_found');
  v_r := public.gamble_set_turn(v_round, c_t3);
  perform pg_temp.ok(v_r->>'turn_team_id' = c_t3::text, 'giliran dipindahkan penjaga ke tim 3');
  perform pg_temp.ok((select count(*) from audit_log where action = 'gamble_turn_set' and payload->>'round_id' = v_round::text and created_at = now()) = 1, 'pemindahan giliran tercatat di audit_log');
  v_r := public.gamble_set_turn(v_round, c_t1);

  -- ---- tebakan salah: tanpa akibat ----
  v_r := public.gamble_pick(gen_random_uuid(), v_round, c_t1, v_x, v_y);
  perform pg_temp.ok(not (v_r->>'pair')::boolean, 'bukan pasangan: pair = false');
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 0
                     and jsonb_array_length(v_r->'round'->'matched') = 0, 'tebakan salah: poin tetap 0, tidak ada kartu terpasang');
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(pg_temp.faces(v_d) = 2 and (v_d->'pick'->'slots') @> to_jsonb(v_x) and (v_d->'pick'->'slots') @> to_jsonb(v_y)
                     and not (v_d->'pick'->>'is_pair')::boolean, 'layar: tepat dua kartu tebakan terakhir terbuka sementara');
  update gamble_picks set created_at = now() - interval '10 seconds' where round_id = v_round;
  perform pg_temp.ok(pg_temp.faces(public.gamble_display(v_post1)) = 0 and public.gamble_display(v_post1)->'pick' = 'null'::jsonb,
                     'sesudah 4 detik, kartu salah tertutup lagi dan wajah tidak ikut terkirim');

  -- ---- tebakan benar: poin otomatis ----
  perform pg_temp.as_user(c_g1);
  v_req := gen_random_uuid();
  perform pg_temp.turn(v_round, c_t1);
  v_r := public.gamble_pick(v_req, v_round, c_t1, v_a1, v_b1);
  perform pg_temp.ok((v_r->>'pair')::boolean and (select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 1,
                     'pasangan benar: poin tim 1 naik otomatis menjadi 1');
  perform pg_temp.ok(jsonb_array_length(v_r->'round'->'matched') = 2, 'dua slot ditandai terpasang');
  v_r := public.gamble_pick(v_req, v_round, c_t1, v_a1, v_b1);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 1, 'kirim ulang request_id: poin tidak ganda');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(%L, %L, %L, %s, %s)$q$, v_req, v_round, c_t2, v_a1, v_b1), 'request_id_conflict');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, %s, %s)$q$, v_round, c_t2, v_a1, v_a2), 'card_taken');
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, %s, %s)$q$, v_round, c_t2, v_a2, v_b1), 'card_taken');
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t2) = 0, 'kartu terpasang ditolak tanpa mengubah poin');

  -- ---- tim 2 memasangkan; undo ----
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t2, 'sesudah tim 1 menebak, giliran tim 2');
  perform public.gamble_pick(gen_random_uuid(), v_round, c_t2, v_a2, v_b2);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t2) = 1, 'tim 2: 1 pasangan');
  v_req := gen_random_uuid();
  v_r := public.gamble_undo_pick(v_req, v_round);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t2) = 0
                     and jsonb_array_length(v_r->'matched') = 2, 'undo membatalkan pasangan terakhir (tim 2), pasangan tim 1 tetap');
  perform public.gamble_undo_pick(v_req, v_round);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 1, 'kirim ulang undo tidak membatalkan dua kali');
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t2, 'undo tebakan terakhir mengembalikan giliran ke tim 2');
  perform public.gamble_undo_pick(gen_random_uuid(), v_round);
  perform pg_temp.ok(pg_temp.turn_of(v_round) = c_t2, 'undo pasangan yang bukan tebakan terakhir tidak mengubah giliran');
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = v_round and team_id = c_t1) = 0
                     and not exists (select 1 from gamble_cards where round_id = v_round and matched_by is not null), 'undo kedua membatalkan pasangan tim 1; semua kartu bebas');
  perform pg_temp.expect_err(format($q$select public.gamble_undo_pick(gen_random_uuid(), %L)$q$, v_round), 'nothing_to_undo');

  -- susunan akhir: tim 1 = 2 pasangan, tim 2 = 1 pasangan, tim 3 = 0
  perform pg_temp.turn(v_round, c_t1);
  perform public.gamble_pick(gen_random_uuid(), v_round, c_t1, v_a1, v_b1);
  perform pg_temp.turn(v_round, c_t1);
  perform public.gamble_pick(gen_random_uuid(), v_round, c_t1, v_a2, v_b2);
  perform public.gamble_pick(gen_random_uuid(), v_round, c_t2, v_a3, v_b3);
  perform pg_temp.ok((select array_agg(correct_count order by team_id) from gamble_entries where round_id = v_round) = array[2, 1, 0],
                     'poin akhir: tim 1 = 2, tim 2 = 1, tim 3 = 0');
  update gamble_picks set created_at = now() - interval '10 seconds' where round_id = v_round;
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(pg_temp.faces(v_d) = 6 and (select count(*) from jsonb_array_elements(v_d->'slots') e where (e->>'matched')::boolean) = 6,
                     'layar: hanya 6 kartu terpasang yang wajahnya terlihat');
  perform pg_temp.ok(v_d::text !~ 'team_' and v_d::text !~ 'amount' and v_d::text !~ 'cash', 'keluaran layar tanpa nama/id tim, bid, atau saldo (hanya jumlah peserta)');

  -- ---- batas waktu ----
  perform pg_temp.as_user(c_g1);
  update gamble_rounds set ends_at = now() - interval '1 second' where id = v_round;
  perform pg_temp.expect_err(format($q$select public.gamble_pick(gen_random_uuid(), %L, %L, 1, 2)$q$, v_round, c_t3), 'round_time_up');
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok((v_d->>'time_up')::boolean and pg_temp.faces(v_d) = 52 and v_d->>'phase' = 'running', 'waktu habis: layar membuka semua kartu');
  update gamble_rounds set ends_at = now() + interval '60 seconds' where id = v_round;

  -- ---- peran layar ----
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format($q$select public.gamble_display(%L)$q$, v_post1), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.ok(public.gamble_display(v_post1)->>'phase' = 'running', 'admin boleh membaca layar');

  -- ---- Selesai: hasil ditetapkan, saldo BELUM berubah ----
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_settle(v_round);
  perform pg_temp.ok(v_r->>'status' = 'settled', 'ronde selesai');
  perform pg_temp.ok(pg_temp.cash(c_t1) = 100000 and pg_temp.cash(c_t2) = 50000 and pg_temp.cash(c_t3) = 30000,
                     'Selesai tidak mengubah saldo (bid sudah terpotong, hasil belum masuk)');
  perform pg_temp.ok((select array_agg(payout order by team_id) from gamble_entries where round_id = v_round) = array[70000, 30000, 10000]::bigint[],
                     'hasil ditetapkan: 70rb (2 benar, 70%), 30rb (1 benar, 60%), 10rb (0 benar, 50%)');
  perform pg_temp.ok(not exists (select 1 from gamble_entries where round_id = v_round and claimed_at is not null), 'belum ada yang diambil');
  perform pg_temp.ok((select is_open from posts where id = v_post1), 'ronde selesai: pos otomatis Tersedia lagi');
  -- pos terpilih tidak bisa dipindah selama masih ada hasil belum diambil
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_set_remember_card_post(%L)$q$, v_post2), 'remember_card_busy');
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_get_round();
  perform pg_temp.ok(jsonb_array_length(v_r->'unclaimed') = 3 and v_r->'round' = 'null'::jsonb and v_r->'last_settled'->>'id' = v_round::text,
                     'papan penjaga: 3 hasil belum diambil, ronde terakhir tersedia');
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok(v_d->>'phase' = 'ended' and pg_temp.faces(v_d) = 52, 'layar: ronde selesai membuka semua kartu');
  perform pg_temp.as_user(v_admin);
  v_r := public.admin_gamble_get()->'totals';
  perform pg_temp.ok((v_r->>'unclaimed_payout')::bigint = 110000 and (v_r->>'unclaimed_teams')::int = 3, 'admin: belum diambil 110rb dari 3 tim');

  -- ---- pencairan ----
  perform pg_temp.as_user(c_g2);
  perform pg_temp.expect_err(format($q$select public.gamble_claim(gen_random_uuid(), %L)$q$, c_t1), 'not_judi_post');   -- pos lain
  perform pg_temp.as_user(c_g1);
  perform pg_temp.expect_err(format($q$select public.gamble_claim(gen_random_uuid(), %L)$q$, c_t4), 'nothing_to_claim');   -- tim tak ikut
  perform pg_temp.expect_err($q$select public.gamble_claim(gen_random_uuid(), gen_random_uuid())$q$, 'team_not_found');
  v_req := gen_random_uuid();
  v_c := public.gamble_claim(v_req, c_t1);
  perform pg_temp.ok((v_c->>'total')::bigint = 70000 and (v_c->>'cash')::bigint = 170000 and pg_temp.cash(c_t1) = 170000,
                     'tim 1 scan: saldo 100rb + 70rb = 170rb');
  v_c := public.gamble_claim(v_req, c_t1);
  perform pg_temp.ok(pg_temp.cash(c_t1) = 170000 and (v_c->>'total')::bigint = 70000, 'kirim ulang request_id: tidak dikreditkan dua kali, hasil sama');
  perform pg_temp.expect_err(format($q$select public.gamble_claim(gen_random_uuid(), %L)$q$, c_t1), 'nothing_to_claim');
  perform pg_temp.expect_err(format($q$select public.gamble_claim(%L, %L)$q$, v_req, c_t2), 'request_id_conflict');
  perform public.gamble_claim(gen_random_uuid(), c_t2);
  perform pg_temp.ok(pg_temp.cash(c_t2) = 80000, 'tim 2 scan: 50rb + 30rb = 80rb');
  perform pg_temp.ok(not exists (select 1 from gamble_entries where round_id = v_round and team_id = c_t3 and claimed_at is not null), 'tim 3 belum mengambil');
  -- hanya saat game open/paused
  perform pg_temp.set_state('finished');
  perform pg_temp.expect_err(format($q$select public.gamble_claim(gen_random_uuid(), %L)$q$, c_t3), 'game_not_active');
  perform pg_temp.set_state('open');
  perform pg_temp.ok(jsonb_array_length(public.gamble_get_round()->'unclaimed') = 1, 'tersisa 1 hasil belum diambil (tim 3)');

  -- ---- finish game diblokir selama ada yang belum diambil ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_set_game_state('finished')$q$, 'gamble_unclaimed');
  perform pg_temp.ok((select state from game_settings) = 'open', 'finish diblokir: status game tetap open');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.admin_gamble_claim(null, null)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  v_c := public.admin_gamble_claim(null, null);
  perform pg_temp.ok((v_c->>'total')::bigint = 10000 and (v_c->>'teams')::int = 1 and pg_temp.cash(c_t3) = 40000, 'admin cairkan paksa: tim 3 mendapat 10rb (30rb + 10rb = 40rb)');
  perform pg_temp.expect_err($q$select public.admin_gamble_claim(null, null)$q$, 'nothing_to_claim');
  perform pg_temp.ok((public.admin_gamble_get()->'totals'->>'unclaimed_payout')::bigint = 0, 'admin: tidak ada lagi yang belum diambil');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_set_game_state('finished')$q$) is distinct from 'gamble_unclaimed', 'finish tidak lagi diblokir oleh judi');
  perform pg_temp.set_state('open');
  -- hanya baris dari transaksi ini (created_at = now() = awal transaksi), supaya data lama di audit_log tidak memengaruhi hitungan
  perform pg_temp.ok((select count(*) from audit_log where action = 'gamble_payout_claimed' and payload->>'by' = 'admin' and created_at = now()) = 1
                     and (select count(*) from audit_log where action = 'gamble_payout_claimed' and payload->>'by' = 'guard' and created_at = now()) = 2, 'pencairan tercatat di audit_log (guard 2, admin 1)');
  perform pg_temp.ok((select count(*) from audit_log where action = 'gamble_cards_shuffled' and payload->>'round_id' = v_round::text) = 2, 'acak tercatat di audit_log (2 kali)');

  -- ---- jejak events: jumlah delta_cash = perubahan saldo bersih ----
  perform pg_temp.ok((select sum(delta_cash) from gamble_events where round_id = v_round and team_id = c_t1) = pg_temp.cash(c_t1) - 200000
                     and (select sum(delta_cash) from gamble_events where round_id = v_round and team_id = c_t2) = pg_temp.cash(c_t2) - 100000
                     and (select sum(delta_cash) from gamble_events where round_id = v_round and team_id = c_t3) = pg_temp.cash(c_t3) - 50000,
                     'jejak events menjumlah ke perubahan saldo bersih tiap tim (-30rb, -20rb, -10rb)');
  perform pg_temp.ok((select count(*) from gamble_events where round_id = v_round and kind = 'pair') = 5
                     and (select count(*) from gamble_events where round_id = v_round and kind = 'correct_dec') = 2, 'events pair (5) dan correct_dec dari undo (2) tercatat');

  -- ---- ronde mode manual di pos lain: acak/tebak ditolak ----
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'manual', null);
  perform public.admin_set_remember_card_post(v_post2);   -- sudah tidak ada ronde belum selesai atau hasil belum diambil di pos 96
  perform pg_temp.as_user(c_g2);
  v_r := public.gamble_join(gen_random_uuid(), c_t4, 100000);
  perform pg_temp.ok(v_r->>'mode' = 'manual' and v_r->'duration_sec' = 'null'::jsonb, 'ronde manual: tanpa durasi');
  perform pg_temp.expect_err(format($q$select public.gamble_shuffle(%L)$q$, v_r->>'id'), 'invalid_input');
  perform public.gamble_start((v_r->>'id')::uuid);
  perform public.gamble_adjust(gen_random_uuid(), (v_r->>'id')::uuid, c_t4, 1);
  perform pg_temp.ok((select correct_count from gamble_entries where round_id = (v_r->>'id')::uuid and team_id = c_t4) = 1, 'mode manual: +/- tetap berfungsi');
  perform pg_temp.as_user(v_admin);
  perform public.admin_gamble_void_round((v_r->>'id')::uuid, 'uji ronde manual');
  perform pg_temp.ok(pg_temp.cash(c_t4) = 300000, 'ronde manual dibatalkan: bid kembali');
  perform public.admin_set_remember_card_post(v_post1);

  -- ---- batalkan ronde kartu: bid kembali ----
  perform public.admin_gamble_save_config(5, 1000, 30000, 10000, 500000, 'cards', 60);
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_join(gen_random_uuid(), c_t4, 200000);
  perform public.gamble_shuffle((v_r->>'id')::uuid);
  perform pg_temp.as_user(c_disp);
  perform pg_temp.ok((public.gamble_display(v_post1)->>'teams')::int = 1, 'layar: ronde baru berisi 1 peserta');
  perform pg_temp.as_user(c_g1);
  perform public.gamble_leave(gen_random_uuid(), c_t4);
  perform pg_temp.as_user(c_disp);
  v_d := public.gamble_display(v_post1);
  perform pg_temp.ok((v_d->>'teams')::int = 0 and v_d->>'phase' = 'lobby', 'layar: peserta terakhir keluar, ronde lobi kosong (teams = 0, layar kembali menunggu)');
  perform pg_temp.as_user(c_g1);
  perform public.gamble_join(gen_random_uuid(), c_t4, 200000);
  -- Waktu Mengingat sekali per kocokan; Acak ulang membuka kesempatan lagi
  v_round := (v_r->>'id')::uuid;
  perform public.gamble_start_memorize(v_round);
  perform pg_temp.expect_err(format($q$select public.gamble_start_memorize(%L)$q$, v_round), 'memorize_used');
  v_r := public.gamble_shuffle(v_round);
  perform pg_temp.ok(not (v_r->>'memorize_done')::boolean and v_r->>'memorize_ends_at' is null and not (v_r->>'cards_open')::boolean,
                     'Acak ulang mengosongkan Waktu Mengingat (kesempatan baru)');
  perform public.gamble_start_memorize(v_round);
  update gamble_rounds set memorize_ends_at = now() - interval '1 second' where id = v_round;
  -- satu tim saja: otomatis tim pertama dan giliran
  perform pg_temp.as_user(c_g1);
  v_r := public.gamble_start(v_round);
  perform pg_temp.ok(v_r->>'status' = 'running' and v_r->>'turn_team_id' = c_t4::text, 'satu tim: Mulai tanpa memilih tim pertama; giliran = tim itu');
  perform pg_temp.as_user(v_admin);
  v_r := public.admin_gamble_void_round((v_r->>'id')::uuid, 'uji batal kartu');
  perform pg_temp.ok(v_r->>'status' = 'void' and pg_temp.cash(c_t4) = 300000, 'ronde kartu dibatalkan: bid kembali penuh');
  perform pg_temp.as_user(c_disp);
  perform pg_temp.ok(public.gamble_display(v_post1)->>'phase' = 'ended', 'layar: ronde batal diabaikan, ronde selesai sebelumnya tetap tampil');

  -- ---- trigger sinyal realtime terpasang ----
  perform pg_temp.ok((select count(*) from pg_trigger where tgname in ('classmeet_notify_gamble_rounds', 'classmeet_notify_gamble_entries', 'classmeet_notify_gamble_cards', 'classmeet_notify_gamble_picks')) = 4,
                     'empat trigger sinyal realtime terpasang');

  -- ---- klien tidak bisa menyentuh tabel ----
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.gamble_cards$q$, 'permission denied for table gamble_cards');
  perform pg_temp.expect_err($q$select * from public.gamble_picks$q$, 'permission denied for table gamble_picks');
  perform pg_temp.expect_err($q$select public.gamble_card_pair_key(1)$q$, 'permission denied for function gamble_card_pair_key');
  perform pg_temp.expect_err($q$select public.gamble_claim_json(gen_random_uuid(), gen_random_uuid())$q$, 'permission denied for function gamble_claim_json');
  reset role;

  -- ---- reset game membersihkan ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_reset_game();
  perform pg_temp.ok((select count(*) from gamble_cards) = 0 and (select count(*) from gamble_picks) = 0 and (select count(*) from gamble_rounds) = 0
                     and (select count(*) from gamble_entries) = 0 and (select count(*) from gamble_events) = 0, 'reset game mengosongkan kartu, tebakan, dan jejak taruhan');
end $t$;

rollback;
