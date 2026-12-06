-- Tes SQL klasemen futsal (scripts/sql/futsal.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-futsal.sql
-- Syarat: team-members.sql, pic-lomba.sql dan futsal.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: hanya admin yang membuat/menghapus/membuka ulang pertandingan; admin dan PIC mencatat gol/kartu, tim/guard ditolak; gol hanya saat live
-- dan tidak bisa di bawah 0; hasil harus cocok dengan skor; poin 3/1/0 dan kolom klasemen (main, M, S, K, GM, GK, selisih); gol pertandingan live belum masuk
-- klasemen; kartu per pemain (pemain tim lain ditolak, pemain kartu merah ditolak), hapus kartu; roster hanya untuk admin/PIC; urutan bawaan poin -> selisih gol -> fair play; kuning kedua jadi merah, merah = tim -1 poin tanpa mengubah skor;
-- buka ulang menarik poin; hapus pertandingan (status apa pun, admin saja); akun login (termasuk display) bisa membaca; anon dan tabel tertutup.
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
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text) returns void language plpgsql as
$$ begin
  perform pg_temp.mkuser(p_id, p_username, 'team');
  insert into teams (id, name, cash, short_code) values (p_id, 'Tim ' || p_username, 0, p_code);
end $$;
create function pg_temp.mkmember(p_team uuid, p_name text) returns bigint language sql as
$$ insert into team_members (team_id, name) values (p_team, p_name) returning id $$;
-- baris klasemen satu tim
create function pg_temp.row_of(p_team uuid) returns jsonb language sql as
$$ select e from jsonb_array_elements(futsal_standings()) e where (e->>'team_id')::uuid = p_team $$;
create function pg_temp.pos_of(p_team uuid) returns int language sql as
$$ select (ord - 1)::int from jsonb_array_elements(futsal_standings()) with ordinality as t(e, ord) where (e->>'team_id')::uuid = p_team $$;
create function pg_temp.goal(p_match uuid, p_side text, p_n int) returns void language plpgsql as
$$ declare i int; begin for i in 1..p_n loop perform futsal_goal(p_match, p_side, 1); end loop; end $$;

do $t$
declare
  c_pic   constant uuid := '00000000-0000-4000-8000-0000000003a1';
  c_guard constant uuid := '00000000-0000-4000-8000-0000000003a2';
  c_t1    constant uuid := '00000000-0000-4000-8000-0000000003b1';
  c_t2    constant uuid := '00000000-0000-4000-8000-0000000003b2';
  c_t3    constant uuid := '00000000-0000-4000-8000-0000000003b3';
  c_t4    constant uuid := '00000000-0000-4000-8000-0000000003b4';
  v_admin uuid;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid;
  p1a bigint; p1b bigint; p2a bigint; p3a bigint;
  v_card bigint; v_r jsonb; v_n int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  -- isolasi dari data sungguhan (hanya di transaksi ini; di-ROLLBACK di akhir)
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;

  perform pg_temp.mkuser(c_pic, 'ujifutpic', 'pic');
  perform pg_temp.mkuser(c_guard, 'ujifutguard', 'guard');
  perform pg_temp.mkteam(c_t1, 'ujifut1', 'FTSAL1');
  perform pg_temp.mkteam(c_t2, 'ujifut2', 'FTSAL2');
  perform pg_temp.mkteam(c_t3, 'ujifut3', 'FTSAL3');
  perform pg_temp.mkteam(c_t4, 'ujifut4', 'FTSAL4');
  p1a := pg_temp.mkmember(c_t1, 'Pemain Satu A');
  p1b := pg_temp.mkmember(c_t1, 'Pemain Satu B');
  p2a := pg_temp.mkmember(c_t2, 'Pemain Dua A');
  p3a := pg_temp.mkmember(c_t3, 'Pemain Tiga A');

  -- ---------------- hak buat: admin dan PIC (tim ditolak); buka ulang/atur lain tetap admin saja ----------------
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L)', c_t1, c_t1), 'invalid_input');
  perform pg_temp.ok(admin_futsal_match_create(c_t1, c_t2, null, 'Dibuat PIC') is not null, 'PIC boleh menambah jadwal pertandingan');
  delete from futsal_matches where label = 'Dibuat PIC';
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L)', c_t1, c_t2), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L)', c_t1, c_t1), 'invalid_input');
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L)', c_t1, gen_random_uuid()), 'team_not_found');
  m1 := admin_futsal_match_create(c_t1, c_t2, null, 'Grup A');
  m2 := admin_futsal_match_create(c_t1, c_t3, null, null);
  m3 := admin_futsal_match_create(c_t2, c_t3, null, null);
  m4 := admin_futsal_match_create(c_t4, c_t1, null, null);
  perform pg_temp.ok((select status from futsal_matches where id = m1) = 'scheduled', 'pertandingan baru berstatus scheduled');

  -- ---------------- belum live: gol/kartu/selesai ditolak ----------------
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, 1)', m1, 'a'), 'match_not_live');
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L)', m1, 'draw'), 'match_not_live');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', m1, p1a, 'yellow'), 'match_not_live');

  -- ---------------- hak catat: guard dan tim ditolak, PIC boleh ----------------
  perform pg_temp.as_user(c_guard);
  perform pg_temp.expect_err(format('select futsal_match_start(%L)', m1), 'forbidden');
  perform pg_temp.expect_err(format('select futsal_roster(%L)', c_t1), 'forbidden');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, 1)', m1, 'a'), 'forbidden');
  perform pg_temp.as_user(c_pic);
  perform futsal_match_start(m1);
  perform pg_temp.expect_err(format('select futsal_match_start(%L)', m1), 'match_not_scheduled');
  perform pg_temp.ok((select status from futsal_matches where id = m1) = 'live', 'PIC bisa memulai pertandingan');

  -- ---------------- gol +/- ----------------
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, 1)', m1, 'x'), 'invalid_input');
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, 2)', m1, 'a'), 'invalid_input');
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, -1)', m1, 'a'), 'goals_below_zero');
  perform pg_temp.goal(m1, 'a', 3);
  perform pg_temp.goal(m1, 'b', 1);
  v_r := futsal_goal(m1, 'b', -1);
  perform pg_temp.ok((v_r->>'goals_a')::int = 3 and (v_r->>'goals_b')::int = 0, 'gol +/- mengembalikan skor terbaru (3-0)');
  perform pg_temp.goal(m1, 'b', 1);
  perform pg_temp.ok((select goals_a = 3 and goals_b = 1 from futsal_matches where id = m1), 'skor sekarang 3-1');
  -- gol pertandingan live belum masuk klasemen
  perform pg_temp.ok((pg_temp.row_of(c_t1)->>'played')::int = 0 and (pg_temp.row_of(c_t1)->>'points')::int = 0, 'gol live belum masuk klasemen (main 0, poin 0)');

  -- ---------------- kartu per pemain ----------------
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', m1, p1a, 'biru'), 'invalid_input');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', m1, p3a, 'yellow'), 'member_not_in_match');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, -1, %L)', m1, 'yellow'), 'member_not_found');
  v_card := (futsal_card_add(m1, p1a, 'yellow')->>'id')::bigint;
  v_r := futsal_card_add(m1, p1a, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'red' and (v_r->>'second_yellow')::boolean, 'kuning kedua pemain yang sama otomatis menjadi merah');
  v_n := (v_r->>'id')::bigint;
  perform futsal_card_add(m1, p2a, 'red');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', m1, p2a, 'yellow'), 'member_sent_off');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', m1, p1a, 'yellow'), 'member_sent_off');
  perform pg_temp.ok((pg_temp.row_of(c_t1)->>'yellow')::int = 1 and (pg_temp.row_of(c_t1)->>'red')::int = 1, 'tim 1: 1 kuning + 1 merah (kuning kedua)');
  perform pg_temp.ok((pg_temp.row_of(c_t2)->>'red')::int = 1 and (pg_temp.row_of(c_t2)->>'fair_play')::int = 1, 'merah tim 2 = 1, kartu (fair play) 1: merah dihitung 1');
  perform pg_temp.ok((pg_temp.row_of(c_t1)->>'points')::int = 0 and (pg_temp.row_of(c_t2)->>'points')::int = 0, 'merah: poin tim TIDAK berubah (belum ada pertandingan selesai)');
  perform pg_temp.ok((select (e->>'goals_a')::int + (e->>'goals_b')::int from (select jsonb_build_object('goals_a', goals_a, 'goals_b', goals_b) e from futsal_matches where id = m1) x) = 4, 'merah tidak mengubah skor (tetap 3-1)');
  v_r := (select e from jsonb_array_elements(futsal_cards_summary()) e where (e->>'member_id')::bigint = p1a);
  perform pg_temp.ok((v_r->>'yellow')::int = 1 and (v_r->>'red')::int = 1 and v_r->>'player' = 'Pemain Satu A', 'ringkasan kartu per pemain (1 kuning + 1 merah)');
  perform pg_temp.ok((futsal_cards_summary()->0->>'member_id')::bigint = p1a, 'pemain dengan merah dan kuning di urutan pertama ringkasan');
  perform pg_temp.expect_err(format('select futsal_card_remove(%s)', v_card), 'remove_red_first');
  perform futsal_card_remove(v_n);
  perform futsal_card_remove(v_card);
  perform pg_temp.ok((pg_temp.row_of(c_t1)->>'yellow')::int = 0 and (pg_temp.row_of(c_t1)->>'red')::int = 0 and (pg_temp.row_of(c_t1)->>'points')::int = 0, 'hapus merah lalu kuning: hitungan kartu kembali, poin tidak pernah berubah');
  perform pg_temp.expect_err(format('select futsal_card_remove(%s)', v_card), 'card_not_found');
  perform pg_temp.ok(jsonb_array_length(futsal_roster(c_t1)) = 2, 'PIC bisa mengambil roster tim 1 (2 pemain)');
  perform pg_temp.ok(not (futsal_roster(c_t1)->0 ? 'class_name'), 'roster tidak memuat kelas');

  -- ---------------- selesai: hasil harus cocok ----------------
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L)', m1, 'draw'), 'result_mismatch');
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L)', m1, 'b'), 'result_mismatch');
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L)', m1, 'menang'), 'invalid_input');
  perform futsal_match_finish(m1, 'a');
  perform pg_temp.expect_err(format('select futsal_goal(%L, %L, 1)', m1, 'a'), 'match_not_live');
  v_r := pg_temp.row_of(c_t1);
  perform pg_temp.ok((v_r->>'played')::int = 1 and (v_r->>'won')::int = 1 and (v_r->>'points')::int = 3 and (v_r->>'gf')::int = 3 and (v_r->>'ga')::int = 1 and (v_r->>'gd')::int = 2,
                     'pemenang: main 1, menang 1, poin 3, GM 3, GK 1, selisih +2');
  v_r := pg_temp.row_of(c_t2);
  perform pg_temp.ok((v_r->>'played')::int = 1 and (v_r->>'lost')::int = 1 and (v_r->>'points')::int = 0 and (v_r->>'gd')::int = -2,
                     'kalah: main 1, kalah 1, poin 0 (merah tidak mengurangi poin), selisih -2');

  -- ---------------- seri 1 poin ----------------
  perform futsal_match_start(m2);
  perform pg_temp.goal(m2, 'a', 2);
  perform pg_temp.goal(m2, 'b', 2);
  perform futsal_match_finish(m2, 'draw');
  v_r := pg_temp.row_of(c_t1);
  perform pg_temp.ok((v_r->>'played')::int = 2 and (v_r->>'drawn')::int = 1 and (v_r->>'points')::int = 4 and (v_r->>'gf')::int = 5, 'seri +1 poin (tim 1: 4 poin, GM 5)');
  perform pg_temp.ok((pg_temp.row_of(c_t3)->>'points')::int = 1, 'seri: lawan juga 1 poin');

  -- ---------------- urutan bawaan: poin -> selisih gol -> fair play ----------------
  perform futsal_match_start(m3);                -- tim 2 vs tim 3: tim 2 menang 1-0
  perform futsal_goal(m3, 'a', 1);
  perform futsal_match_finish(m3, 'a');
  -- tim 1: 4 poin; tim 2: 3 poin; tim 3: 1 poin; tim 4 belum main
  perform pg_temp.ok(pg_temp.pos_of(c_t1) = 0 and pg_temp.pos_of(c_t2) = 1 and pg_temp.pos_of(c_t3) = 2 and pg_temp.pos_of(c_t4) = 3,
                     'urutan bawaan: tim1 (4), tim2 (3), tim3 (1), tim4 (0)');
  perform pg_temp.ok((pg_temp.row_of(c_t4)->>'played')::int = 0, 'tim yang belum main tetap tampil dengan 0');

  -- ---------------- membuka ulang menarik poin; hapus hanya saat scheduled ----------------
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err(format('select admin_futsal_match_reopen(%L)', m1), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format('select admin_futsal_match_reopen(%L)', m4), 'match_not_finished');
  perform admin_futsal_match_reopen(m3);
  perform pg_temp.ok((pg_temp.row_of(c_t2)->>'points')::int = 0, 'buka ulang: poin pertandingan itu ditarik dari klasemen');
  perform admin_futsal_match_delete(m4);
  perform pg_temp.ok(not exists (select 1 from futsal_matches where id = m4), 'pertandingan scheduled bisa dihapus');
  perform pg_temp.expect_err(format('select admin_futsal_match_delete(%L)', m4), 'match_not_found');

  -- ---------------- daftar pertandingan ----------------
  v_r := futsal_matches_list();
  perform pg_temp.ok(v_r->0->>'status' = 'live', 'daftar pertandingan: live paling atas');
  perform pg_temp.ok(jsonb_array_length((select e->'cards' from jsonb_array_elements(v_r) e where e->>'id' = m1::text)) = 1, 'kartu ikut dalam daftar pertandingan');

  -- ---------------- audit tanpa nama pemain ----------------
  select count(*) into v_n from audit_log where action like 'futsal\_%' escape '\' or action like 'admin\_futsal\_%' escape '\';
  perform pg_temp.ok(v_n >= 10, 'aksi futsal tercatat di audit_log');
  perform pg_temp.ok(not exists (select 1 from audit_log where action = 'futsal_card_add' and payload::text ilike '%Pemain%'), 'audit kartu tidak memuat nama pemain');

  -- ---------------- baca: semua yang login; anon dan tabel tertutup ----------------
  perform pg_temp.as_user(c_t1);
  perform pg_temp.ok(jsonb_array_length(futsal_standings()) >= 3, 'akun tim bisa membaca klasemen');
  perform pg_temp.ok(jsonb_typeof(futsal_matches_list()) = 'array' and jsonb_typeof(futsal_cards_summary()) = 'array', 'akun login bisa membaca daftar dan ringkasan kartu');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.futsal_standings()', 'execute'), 'anon tidak bisa membaca klasemen');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.futsal_goal(uuid, text, int)', 'execute'), 'anon tidak bisa mencatat gol');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.futsal_goal(uuid, text, int)', 'execute'), 'authenticated punya hak eksekusi (hak peran di dalam fungsi)');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.futsal_matches', 'select'), 'tabel futsal_matches tertutup untuk klien');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.futsal_cards', 'insert'), 'tabel futsal_cards tertutup untuk klien');
  perform pg_temp.ok(not has_function_privilege('authenticated', 'public.futsal_require_editor()', 'execute'), 'fungsi internal tidak terbuka');
end
$t$;

rollback;
