-- Tes SQL futsal fase grup (scripts/sql/futsal-groups.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-futsal-groups.sql
-- Syarat: futsal.sql dan futsal-groups.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: impor jadwal (grup A/B dari baris tahap, placeholder dilewati, nama tim tidak dikenal menolak semuanya, idempoten, pertandingan yang sudah
-- mulai tidak ditimpa, hanya admin); klasemen dipisah per grup; WO (skor 0-3, poin -1, kolom WO, kekalahan WO tidak masuk Kalah, tim WO harus yang kalah);
-- reset hasil (admin saja; jadwal, grup, tim, dan pemain tetap); sanksi uang per kartu (kuning, kuning kedua, merah; admin saja); semifinal/final tidak mengubah klasemen grup; urutan poin -> gol masuk (bukan selisih) -> kartu -> lempar koin; satu tim satu grup; buka ulang menghapus WO.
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
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text, p_name text) returns void language plpgsql as
$$ begin
  perform pg_temp.mkuser(p_id, p_username, 'team');
  insert into teams (id, name, cash, short_code) values (p_id, p_name, 0, p_code);
end $$;
create function pg_temp.row_of(p_team uuid) returns jsonb language sql as
$$ select e from jsonb_array_elements(futsal_standings()) e where (e->>'team_id')::uuid = p_team $$;
create function pg_temp.pos_of(p_team uuid) returns int language sql as
$$ select (ord - 1)::int from jsonb_array_elements(futsal_standings()) with ordinality as t(e, ord) where (e->>'team_id')::uuid = p_team $$;
create function pg_temp.match_by_no(p_no int) returns uuid language sql as $$ select id from futsal_matches where match_no = p_no $$;
create function pg_temp.play(p_match uuid, p_a int, p_b int) returns void language plpgsql as
$$ declare i int; v text;
begin
  perform futsal_match_start(p_match);
  for i in 1..p_a loop perform futsal_goal(p_match, 'a', 1); end loop;
  for i in 1..p_b loop perform futsal_goal(p_match, 'b', 1); end loop;
  v := case when p_a > p_b then 'a' when p_a < p_b then 'b' else 'draw' end;
  perform futsal_match_finish(p_match, v);
end $$;

do $t$
declare
  c_pic constant uuid := '00000000-0000-4000-8000-0000000004a1';
  c_a1 constant uuid := '00000000-0000-4000-8000-0000000004b1';
  c_a2 constant uuid := '00000000-0000-4000-8000-0000000004b2';
  c_a3 constant uuid := '00000000-0000-4000-8000-0000000004b3';
  c_b1 constant uuid := '00000000-0000-4000-8000-0000000004c1';
  c_b2 constant uuid := '00000000-0000-4000-8000-0000000004c2';
  v_admin uuid; v_r jsonb; v_m uuid; v_n int; p_a1 bigint; v_n2 bigint;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  -- isolasi dari data sungguhan (hanya di transaksi ini)
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;

  perform pg_temp.mkuser(c_pic, 'ujigrouppic', 'pic');
  perform pg_temp.mkteam(c_a1, 'ujigra1', 'GRPAA1', 'Zz Alfa');
  perform pg_temp.mkteam(c_a2, 'ujigra2', 'GRPAA2', 'Zz Bravo');
  perform pg_temp.mkteam(c_a3, 'ujigra3', 'GRPAA3', 'Zz Charlie');
  perform pg_temp.mkteam(c_b1, 'ujigrb1', 'GRPBB1', 'Zz Delta');
  perform pg_temp.mkteam(c_b2, 'ujigrb2', 'GRPBB2', 'Zz Echo');
  insert into team_members (team_id, name) values (c_a1, 'Pemain Alfa') returning id into p_a1;

  -- ---------------- impor jadwal ----------------
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err($q$select admin_futsal_import_schedule('[{"no":1,"slot":"06.30 - 06.42","stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"}]')$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select admin_futsal_import_schedule('[]')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select admin_futsal_import_schedule('[{"no":1,"stage":"Grup A","home":"","away":"Zz Bravo"}]')$q$, 'invalid_input');
  -- nama tidak dikenal: tidak ada yang ditulis
  v_r := admin_futsal_import_schedule('[{"no":1,"slot":"a","stage":"Grup A","home":"Zz Alfa","away":"Tim Hantu"},{"no":2,"stage":"Grup A","home":"zz  bravo","away":"Zz Charlie"}]');
  perform pg_temp.ok((v_r->>'ok')::boolean = false and v_r->'unknown' = '["Tim Hantu"]'::jsonb, 'nama tim tidak dikenal dikembalikan (Tim Hantu)');
  perform pg_temp.ok((select count(*) from futsal_matches) = 0, 'tidak ada yang ditulis bila ada nama tidak dikenal');
  v_r := admin_futsal_import_schedule($j$[
    {"no":1,"slot":"06.30 - 06.42","stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},
    {"no":2,"slot":"06.42 - 06.54","stage":"Grup B","home":"zz  DELTA","away":"Zz Echo"},
    {"no":3,"slot":"06.54 - 07.06","stage":"Grup A","home":"Zz Charlie","away":"Zz Alfa"},
    {"no":4,"slot":"10.35 - 10.47","stage":"Semifinal 1","home":"Juara Grup A","away":"Runner-up Grup B"},
    {"no":5,"slot":"15.30 - 15.55","stage":"Perebutan Juara 3","home":"Kalah Semifinal 1","away":"Kalah Semifinal 2"}
  ]$j$);
  perform pg_temp.ok((v_r->>'ok')::boolean and (v_r->>'created')::int = 3 and (v_r->>'placeholders')::int = 2, 'impor: 3 dibuat, 2 baris placeholder dilewati');
  perform pg_temp.ok((select count(*) from futsal_matches) = 3 and (select count(*) from futsal_group_teams) = 5, '3 pertandingan dan 5 tim terdaftar di grup');
  perform pg_temp.ok((select grp from futsal_group_teams where team_id = c_a1) = 'A' and (select grp from futsal_group_teams where team_id = c_b1) = 'B', 'tim masuk grup sesuai kolom tahap');
  perform pg_temp.ok((select slot from futsal_matches where match_no = 1) = '06.30 - 06.42', 'jam sesi tersimpan');
  -- ulang: idempoten (diperbarui, tidak dobel)
  v_r := admin_futsal_import_schedule('[{"no":1,"slot":"07.00 - 07.12","stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"}]');
  perform pg_temp.ok((v_r->>'created')::int = 0 and (v_r->>'updated')::int = 1 and (select count(*) from futsal_matches) = 3, 'impor ulang memperbarui, tidak menggandakan');
  perform pg_temp.ok((select slot from futsal_matches where match_no = 1) = '07.00 - 07.12', 'jam diperbarui');
  -- yang sudah mulai tidak ditimpa
  perform futsal_match_start(pg_temp.match_by_no(1));
  v_r := admin_futsal_import_schedule('[{"no":1,"slot":"09.00","stage":"Grup A","home":"Zz Bravo","away":"Zz Alfa"}]');
  perform pg_temp.ok((v_r->>'skipped')::int = 1 and (select team_a from futsal_matches where match_no = 1) = c_a1, 'pertandingan yang sudah mulai dilewati, tidak ditimpa');
  -- tim di grup lain ditolak
  perform pg_temp.expect_err($q$select admin_futsal_import_schedule('[{"no":9,"stage":"Grup B","home":"Zz Alfa","away":"Zz Echo"}]')$q$, 'group_conflict');
  perform pg_temp.expect_err($q$select admin_futsal_import_schedule('[{"no":9,"stage":"Liga X","home":"Zz Alfa","away":"Zz Bravo"}]')$q$, 'invalid_phase');

  -- ---------------- klasemen per grup ----------------
  perform pg_temp.ok(pg_temp.row_of(c_a1)->>'grp' = 'A' and pg_temp.row_of(c_b1)->>'grp' = 'B', 'klasemen memuat grup tiap tim');
  perform pg_temp.ok(pg_temp.pos_of(c_a1) < pg_temp.pos_of(c_b1), 'urutan bawaan: grup A sebelum grup B');

  -- Alfa menang 2-0 atas Bravo (match 1, sudah live)
  perform futsal_goal(pg_temp.match_by_no(1), 'a', 1);
  perform futsal_goal(pg_temp.match_by_no(1), 'a', 1);
  perform futsal_match_finish(pg_temp.match_by_no(1), 'a');
  v_r := pg_temp.row_of(c_a1);
  perform pg_temp.ok((v_r->>'points')::int = 3 and (v_r->>'wo')::int = 0 and (v_r->>'gf')::int = 2, 'menang biasa: 3 poin, WO 0');

  -- ---------------- WO ----------------
  -- Charlie vs Alfa (match 3): Charlie WO, skor 0-3 untuk Charlie (tim a)
  v_m := pg_temp.match_by_no(3);
  perform futsal_match_start(v_m);
  perform futsal_goal(v_m, 'b', 1); perform futsal_goal(v_m, 'b', 1); perform futsal_goal(v_m, 'b', 1);
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L, %L)', v_m, 'b', 'b'), 'wo_mismatch');
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L, %L)', v_m, 'b', 'x'), 'invalid_input');
  perform futsal_match_finish(v_m, 'b', 'a');
  v_r := pg_temp.row_of(c_a3);
  perform pg_temp.ok((v_r->>'points')::int = -1 and (v_r->>'wo')::int = 1 and (v_r->>'lost')::int = 0 and (v_r->>'played')::int = 1
                     and (v_r->>'ga')::int = 3 and (v_r->>'gd')::int = -3, 'tim WO: poin -1, kolom WO 1, tidak masuk Kalah, gol kemasukan 3');
  v_r := pg_temp.row_of(c_a1);
  perform pg_temp.ok((v_r->>'points')::int = 6 and (v_r->>'won')::int = 2 and (v_r->>'gf')::int = 5, 'lawan WO menang: +3 poin (total 6), gol masuk 2+3');
  perform pg_temp.ok((select wo_side from futsal_matches where id = v_m) = 'a', 'tanda WO tersimpan pada pertandingan');
  perform pg_temp.ok((select e->>'wo_side' from jsonb_array_elements(futsal_matches_list()) e where e->>'id' = v_m::text) = 'a', 'daftar pertandingan memuat wo_side');
  -- buka ulang menghapus WO dan menarik poin
  perform admin_futsal_match_reopen(v_m);
  perform pg_temp.ok((select wo_side from futsal_matches where id = v_m) is null and (pg_temp.row_of(c_a3)->>'points')::int = 0, 'buka ulang: tanda WO hilang, poin ditarik');
  perform futsal_match_finish(v_m, 'b', 'a');

  -- ---------------- semifinal/final tidak mengubah klasemen grup ----------------
  v_m := admin_futsal_match_create(c_a1, c_b1, null, 'Semifinal 1', 'semifinal', null, 90, '10.35 - 10.47');
  perform futsal_match_start(v_m);
  perform futsal_goal(v_m, 'b', 1);
  perform futsal_card_add(v_m, p_a1, 'red');
  perform futsal_match_finish(v_m, 'b');
  perform pg_temp.ok((pg_temp.row_of(c_b1)->>'played')::int = 0 and (pg_temp.row_of(c_b1)->>'points')::int = 0, 'semifinal tidak masuk klasemen grup (Delta tetap 0 main)');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'red')::int = 0, 'kartu di semifinal tidak dihitung di klasemen grup');
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L, null, null, %L)', c_a1, c_b1, 'liga'), 'invalid_phase');
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L, null, null, %L, %L)', c_a1, c_b1, 'final', 'A'), 'invalid_input');
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L, null, null, %L, %L)', c_a1, c_b1, 'group', 'B'), 'group_conflict');

  -- ---------------- urutan: poin -> selisih gol (bukan gol masuk) -> kartu -> koin ----------------
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;
  -- dua tim grup A poin sama: Bravo menang 3-0 atas Alfa dan seri dengan Charlie; Charlie menang 1-0 atas Alfa (disusun di bawah)
  perform admin_futsal_import_schedule($j$[
    {"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},
    {"no":2,"stage":"Grup A","home":"Zz Charlie","away":"Zz Alfa"},
    {"no":3,"stage":"Grup A","home":"Zz Bravo","away":"Zz Charlie"}
  ]$j$);
  perform pg_temp.play(pg_temp.match_by_no(1), 0, 3);   -- Bravo menang 3-0 atas Alfa
  perform pg_temp.play(pg_temp.match_by_no(2), 1, 0);   -- Charlie menang 1-0 atas Alfa
  perform pg_temp.play(pg_temp.match_by_no(3), 0, 0);   -- Bravo-Charlie seri
  -- Bravo: 4 poin selisih +3; Charlie: 4 poin selisih +1; Alfa 0
  perform pg_temp.ok(pg_temp.pos_of(c_a2) = 0 and pg_temp.pos_of(c_a3) = 1 and pg_temp.pos_of(c_a1) = 2, 'poin sama: selisih gol terbesar di atas (Bravo +3, Charlie +1, Alfa)');
  -- gol masuk lebih banyak TIDAK menang atas selisih: Charlie jadi 5-4 (gol masuk 5, selisih +1) vs Bravo (gol masuk 3, selisih +3)
  update futsal_matches set goals_a = 5, goals_b = 4 where match_no = 2;
  perform pg_temp.ok(pg_temp.pos_of(c_a2) = 0 and pg_temp.pos_of(c_a3) = 1, 'selisih gol mengalahkan gol masuk (Bravo +3 di atas Charlie gol masuk 5 selisih +1)');
  update futsal_matches set goals_a = 1, goals_b = 0 where match_no = 2;
  v_m := pg_temp.match_by_no(3);
  perform admin_futsal_match_reopen(v_m);
  insert into futsal_cards (match_id, team_id, member_id, kind) values (v_m, c_a2, p_a1, 'yellow');   -- kartu langsung (anggota tidak dicek di sini)
  perform futsal_match_finish(v_m, 'draw');
  perform pg_temp.ok(pg_temp.pos_of(c_a2) = 0, 'selisih gol didahulukan sebelum kartu (Bravo tetap di atas walau kena kartu)');
  -- samakan selisih gol: ubah skor match 1 jadi 1-0 untuk Bravo (selisih +1 = Charlie), kartu menentukan
  v_m := pg_temp.match_by_no(1);
  perform admin_futsal_match_reopen(v_m);
  perform futsal_goal(v_m, 'b', -1); perform futsal_goal(v_m, 'b', -1);
  perform futsal_match_finish(v_m, 'b');
  -- Bravo: 4 poin, selisih +1, kartu kuning (1); Charlie: 4 poin, selisih +1, kartu 0
  perform pg_temp.ok(pg_temp.pos_of(c_a3) = 0 and pg_temp.pos_of(c_a2) = 1, 'poin dan selisih gol sama: kartu tersedikit di atas (Charlie di atas Bravo)');
  -- sama persis: urutan koin
  delete from futsal_cards where true;
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err(format('select admin_futsal_set_coin_order(%L, 1)', c_a2), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format('select admin_futsal_set_coin_order(%L, 0)', c_a2), 'invalid_input');
  perform pg_temp.expect_err(format('select admin_futsal_set_coin_order(%L, 1)', gen_random_uuid()), 'team_not_found');
  perform admin_futsal_set_coin_order(c_a2, 1);
  perform admin_futsal_set_coin_order(c_a3, 2);
  perform pg_temp.ok(pg_temp.pos_of(c_a2) = 0 and pg_temp.pos_of(c_a3) = 1, 'sama persis: urutan lempar koin (Bravo 1, Charlie 2)');
  perform admin_futsal_set_coin_order(c_a2, 3);
  perform pg_temp.ok(pg_temp.pos_of(c_a3) = 0 and pg_temp.pos_of(c_a2) = 1, 'urutan koin diubah (Charlie 2 mendahului Bravo 3)');
  perform admin_futsal_set_coin_order(c_a2, null);
  perform pg_temp.ok((pg_temp.row_of(c_a2)->>'coin_order') is null, 'urutan koin bisa dikosongkan');

  -- ---------------- hapus pertandingan selesai (admin) ----------------
  perform admin_futsal_match_delete(pg_temp.match_by_no(1));
  perform pg_temp.ok(not exists (select 1 from futsal_matches where match_no = 1), 'admin bisa menghapus pertandingan yang sudah selesai');
  -- PIC: boleh menambah jadwal dan menghapus yang BELUM mulai; yang sudah selesai tidak (admin saja)
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err(format('select admin_futsal_match_delete(%L)', pg_temp.match_by_no(2)), 'match_not_scheduled');
  v_m := admin_futsal_match_create(c_a1, c_a2, null, 'Tambahan PIC', 'group', 'A', 90, '11.00 - 11.12');
  perform pg_temp.ok((select grp from futsal_matches where id = v_m) = 'A' and (select slot from futsal_matches where id = v_m) = '11.00 - 11.12', 'PIC menambah jadwal lengkap (grup, nomor, jam)');
  perform pg_temp.ok((select actor_id from audit_log where action = 'futsal_match_create' order by id desc limit 1) = c_pic, 'audit mencatat PIC sebagai pembuat');
  perform pg_temp.ok(jsonb_array_length(futsal_teams()) >= 5 and exists (select 1 from jsonb_array_elements(futsal_teams()) e where e->>'name' = 'Zz Alfa' and e->>'grp' = 'A'), 'PIC membaca daftar tim (id, nama, grup)');
  perform admin_futsal_match_delete(v_m);
  perform pg_temp.ok(not exists (select 1 from futsal_matches where id = v_m), 'PIC boleh menghapus pertandingan yang belum mulai');
  perform pg_temp.as_user(c_a1);
  perform pg_temp.expect_err(format('select admin_futsal_match_create(%L, %L)', c_a1, c_a2), 'forbidden');
  perform pg_temp.expect_err('select futsal_teams()', 'forbidden');
  perform pg_temp.expect_err(format('select admin_futsal_match_delete(%L)', pg_temp.match_by_no(2)), 'forbidden');
  perform pg_temp.as_user(c_pic);

  -- ---------------- aturan merah: kuning kedua = merah, TIDAK mempengaruhi poin, skorsing 1 pertandingan, pemutihan di final ----------------
  perform pg_temp.as_user(v_admin);
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;
  delete from team_members where team_id in (c_a1, c_b1);
  perform admin_futsal_import_schedule($j$[
    {"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},
    {"no":2,"stage":"Grup A","home":"Zz Charlie","away":"Zz Alfa"},
    {"no":3,"stage":"Grup A","home":"Zz Bravo","away":"Zz Charlie"}
  ]$j$);
  insert into team_members (team_id, name) values (c_a1, 'Alfa Satu') returning id into p_a1;
  insert into team_members (team_id, name) values (c_a1, 'Alfa Dua') returning id into v_n2;
  -- match 1: Alfa 1-0 Bravo, merah langsung untuk Alfa Satu
  v_m := pg_temp.match_by_no(1);
  perform futsal_match_start(v_m);
  perform futsal_goal(v_m, 'a', 1);
  v_r := futsal_card_add(v_m, p_a1, 'red');
  perform pg_temp.ok(v_r->>'kind' = 'red' and not (v_r->>'second_yellow')::boolean, 'merah langsung tetap merah (bukan dari kuning kedua)');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'points')::int = 0 and (pg_temp.row_of(c_a1)->>'red')::int = 1, 'merah di fase grup TIDAK mengurangi poin (tetap 0) tapi tercatat sebagai kartu');
  perform pg_temp.ok((select goals_a = 1 and goals_b = 0 from futsal_matches where id = v_m), 'merah tidak mengubah skor');
  perform pg_temp.ok((select jsonb_array_length(e->'suspended') from jsonb_array_elements(futsal_matches_list()) e where e->>'id' = pg_temp.match_by_no(2)::text) = 1,
                     'pemain merah tercantum skorsing di pertandingan berikutnya timnya (#2)');
  perform pg_temp.ok((select jsonb_array_length(e->'suspended') from jsonb_array_elements(futsal_matches_list()) e where e->>'id' = pg_temp.match_by_no(3)::text) = 0,
                     'pertandingan lain (Bravo vs Charlie) tidak terkait skorsing Alfa');
  perform futsal_match_finish(v_m, 'a');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'points')::int = 3, 'menang 3 poin, merah tidak mengurangi (tetap 3)');
  -- match 2: Alfa Satu skorsing; Alfa Dua boleh
  v_m := pg_temp.match_by_no(2);
  perform futsal_match_start(v_m);
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', v_m, p_a1, 'yellow'), 'member_suspended');
  perform pg_temp.ok((select (e->>'suspended')::boolean from jsonb_array_elements(futsal_roster(c_a1, v_m)) e where (e->>'id')::bigint = p_a1), 'roster menandai skorsing di pertandingan itu');
  perform pg_temp.ok(not (select (e->>'suspended')::boolean from jsonb_array_elements(futsal_roster(c_a1, v_m)) e where (e->>'id')::bigint = v_n2), 'pemain lain tidak skorsing');
  v_r := futsal_card_add(v_m, v_n2, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'yellow', 'kuning pertama tetap kuning');
  perform pg_temp.ok((select (e->>'yellows')::int from jsonb_array_elements(futsal_roster(c_a1, v_m)) e where (e->>'id')::bigint = v_n2) = 1, 'roster memuat jumlah kuning (kuning berikutnya jadi merah)');
  perform futsal_match_finish(v_m, 'draw');
  -- semifinal (#4): skorsing 1 pertandingan sudah lewat (merah di #1, pertandingan sebelumnya timnya #2) -> Alfa Satu boleh main
  v_m := admin_futsal_match_create(c_a1, c_b1, null, 'Semifinal 1', 'semifinal', null, 4, null);
  perform futsal_match_start(v_m);
  v_r := futsal_card_add(v_m, p_a1, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'yellow', 'setelah satu pertandingan, pemain boleh main lagi (kartu bisa dicatat)');
  -- kuning kedua Alfa Dua di semifinal -> merah turunan; tidak ada pengurangan poin (bukan fase grup)
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'points')::int = 4, 'poin Alfa sebelum kartu semifinal: 3 + seri 1 = 4');
  v_r := futsal_card_add(v_m, v_n2, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'red' and (v_r->>'second_yellow')::boolean, 'kuning kedua di semifinal menjadi merah');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'points')::int = 4 and (pg_temp.row_of(c_a1)->>'red')::int = 1, 'merah di semifinal tidak mengubah poin dan tidak masuk klasemen grup');
  v_n := (v_r->>'id')::bigint;
  perform pg_temp.expect_err(format('select futsal_card_remove(%s)', (select id from futsal_cards where member_id = v_n2 and kind = 'yellow' and match_id = pg_temp.match_by_no(2))), 'match_not_live');
  perform futsal_goal(v_m, 'a', 1);
  perform futsal_match_finish(v_m, 'a');
  -- final (#5): pemutihan -> Alfa Dua (merah di semifinal) boleh main; hitungan kuning mulai dari nol
  v_m := admin_futsal_match_create(c_a1, c_b1, null, 'Final', 'final', null, 5, null);
  perform futsal_match_start(v_m);
  perform pg_temp.ok(not (select (e->>'suspended')::boolean from jsonb_array_elements(futsal_roster(c_a1, v_m)) e where (e->>'id')::bigint = v_n2), 'final: skorsing diputihkan (pemain merah semifinal boleh main)');
  perform pg_temp.ok((select (e->>'yellows')::int from jsonb_array_elements(futsal_roster(c_a1, v_m)) e where (e->>'id')::bigint = v_n2) = 0, 'final: hitungan kuning mulai dari nol');
  v_r := futsal_card_add(v_m, v_n2, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'yellow', 'final: kuning pertama di final tetap kuning (pemutihan)');
  v_r := futsal_card_add(v_m, v_n2, 'yellow');
  perform pg_temp.ok(v_r->>'kind' = 'red' and (v_r->>'second_yellow')::boolean, 'final: kuning kedua di final tetap menjadi merah');
  perform pg_temp.expect_err(format('select futsal_card_add(%L, %s, %L)', v_m, v_n2, 'yellow'), 'member_sent_off');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'points')::int = 4, 'merah di final tidak mengubah poin klasemen grup');
  -- hapus kuning pertama final ditolak selama merah turunannya ada
  perform pg_temp.expect_err(format('select futsal_card_remove(%s)', (select id from futsal_cards where match_id = v_m and kind = 'yellow')), 'remove_red_first');
  -- sanksi: kuning biasa 3 (Alfa Satu semifinal, Alfa Dua #2, Alfa Dua final), kuning kedua 2 (semifinal dan final), merah langsung 1 (#1)
  v_r := (select e from jsonb_array_elements(futsal_sanctions()) e where (e->>'team_id')::uuid = c_a1);
  perform pg_temp.ok((v_r->>'first_yellow')::int = 3 and (v_r->>'second_yellow')::int = 2 and (v_r->>'red')::int = 1,
                     'sanksi: 3 kuning, 2 kuning kedua (jadi merah), 1 merah langsung');

  -- ---------------- sanksi kartu ----------------
  perform pg_temp.as_user(v_admin);
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  perform admin_futsal_import_schedule('[{"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},{"no":2,"stage":"Grup A","home":"Zz Charlie","away":"Zz Alfa"}]');
  insert into team_members (team_id, name) values (c_a1, 'Pemain Alfa Dua') returning id into v_n2;
  v_m := pg_temp.match_by_no(1);
  perform futsal_match_start(v_m);
  perform futsal_card_add(v_m, p_a1, 'yellow');     -- kuning pertama Alfa 1
  perform futsal_card_add(v_m, p_a1, 'yellow');     -- kuning kedua pemain yang sama
  perform futsal_card_add(v_m, v_n2, 'yellow');     -- kuning pertama pemain lain
  perform futsal_card_add(v_m, v_n2, 'red');        -- merah langsung
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err('select futsal_sanctions()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  v_r := (select e from jsonb_array_elements(futsal_sanctions()) e where (e->>'team_id')::uuid = c_a1);
  perform pg_temp.ok((v_r->>'first_yellow')::int = 2 and (v_r->>'second_yellow')::int = 1 and (v_r->>'red')::int = 1,
                     'sanksi tim: 2 kuning pertama (dua pemain), 1 kuning kedua, 1 merah');
  perform pg_temp.ok((select count(*) from jsonb_array_elements(futsal_sanctions()) e where (e->>'team_id')::uuid = c_a2) = 0, 'tim tanpa kartu tidak muncul di sanksi');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.futsal_sanctions()', 'execute'), 'anon tidak bisa membaca sanksi');

  -- ---------------- bracket otomatis: semifinal silang, final, juara 3 ----------------
  perform pg_temp.as_user(v_admin);
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;
  perform admin_futsal_import_schedule($j$[
    {"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},
    {"no":2,"stage":"Grup A","home":"Zz Alfa","away":"Zz Charlie"},
    {"no":3,"stage":"Grup A","home":"Zz Bravo","away":"Zz Charlie"},
    {"no":4,"stage":"Grup B","home":"Zz Delta","away":"Zz Echo"}
  ]$j$);
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'group_not_finished');
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.play(pg_temp.match_by_no(1), 3, 0);   -- Alfa 3-0 Bravo
  perform pg_temp.play(pg_temp.match_by_no(2), 2, 0);   -- Alfa 2-0 Charlie
  perform pg_temp.play(pg_temp.match_by_no(3), 1, 0);   -- Bravo 1-0 Charlie
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'group_not_finished');   -- grup B belum selesai
  perform pg_temp.play(pg_temp.match_by_no(4), 2, 1);   -- Delta 2-1 Echo
  v_r := admin_futsal_generate_knockout();
  perform pg_temp.ok(v_r->>'stage' = 'semifinal' and (v_r->>'created')::int = 2, 'semifinal dibuat dari klasemen fase grup');
  perform pg_temp.ok((select team_a = c_a1 and team_b = c_b2 and phase = 'semifinal' and match_no = 21 and slot = '10.35 - 10.47' and label = 'Semifinal 1' from futsal_matches where match_no = 21),
                     'SF1 = juara Grup A (Alfa, Home) vs runner-up Grup B (Echo, Away), nomor 21 dan jam sesi');
  perform pg_temp.ok((select team_a = c_b1 and team_b = c_a2 and match_no = 22 and label = 'Semifinal 2' from futsal_matches where match_no = 22),
                     'SF2 = juara Grup B (Delta, Home) vs runner-up Grup A (Bravo, Away)');
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'semifinal_not_finished');
  -- seri di babak gugur ditolak; skor harus punya pemenang
  v_m := pg_temp.match_by_no(21);
  perform futsal_match_start(v_m);
  perform futsal_goal(v_m, 'a', 1);
  perform futsal_goal(v_m, 'b', 1);
  perform pg_temp.expect_err(format('select futsal_match_finish(%L, %L)', v_m, 'draw'), 'knockout_draw');
  perform futsal_goal(v_m, 'a', 1);
  perform futsal_match_finish(v_m, 'a');                -- Alfa 2-1 Echo
  v_m := pg_temp.match_by_no(22);
  perform futsal_match_start(v_m);
  perform futsal_goal(v_m, 'b', 1);
  perform futsal_match_finish(v_m, 'b');                -- Delta 0-1 Bravo
  v_r := admin_futsal_generate_knockout();
  perform pg_temp.ok(v_r->>'stage' = 'final' and (v_r->>'created')::int = 2, 'final dan juara 3 dibuat sesudah kedua semifinal selesai');
  perform pg_temp.ok((select team_a = c_a1 and team_b = c_a2 and label = 'Final' and match_no = 24 and phase = 'final' from futsal_matches where match_no = 24),
                     'Final = pemenang SF1 (Alfa, Home) vs pemenang SF2 (Bravo, Away)');
  perform pg_temp.ok((select team_a = c_b1 and team_b = c_b2 and label = 'Perebutan Juara 3' and match_no = 23 and phase = 'third' from futsal_matches where match_no = 23),
                     'Juara 3 = kalah SF2 (Delta, Home) vs kalah SF1 (Echo, Away) sesuai bracket');
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'knockout_exists');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'played')::int = 2, 'babak gugur tidak masuk klasemen grup (Alfa tetap main 2)');

  -- seri sama persis di peringkat 1-2 harus diundi koin dulu
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;
  perform admin_futsal_import_schedule($j$[
    {"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"},
    {"no":2,"stage":"Grup A","home":"Zz Bravo","away":"Zz Charlie"},
    {"no":3,"stage":"Grup A","home":"Zz Charlie","away":"Zz Alfa"},
    {"no":4,"stage":"Grup B","home":"Zz Delta","away":"Zz Echo"}
  ]$j$);
  perform pg_temp.play(pg_temp.match_by_no(1), 1, 0);   -- Alfa menang
  perform pg_temp.play(pg_temp.match_by_no(2), 1, 0);   -- Bravo menang
  perform pg_temp.play(pg_temp.match_by_no(3), 1, 0);   -- Charlie menang: ketiganya 3 poin, selisih 0
  perform pg_temp.play(pg_temp.match_by_no(4), 2, 1);
  perform pg_temp.expect_err('select admin_futsal_generate_knockout()', 'tie_unresolved');
  perform admin_futsal_set_coin_order(c_a1, 1);
  perform admin_futsal_set_coin_order(c_a2, 2);
  perform admin_futsal_set_coin_order(c_a3, 3);
  v_r := admin_futsal_generate_knockout();
  perform pg_temp.ok(v_r->>'stage' = 'semifinal' and (select team_a = c_a1 and team_b = c_b2 from futsal_matches where match_no = 21), 'setelah lempar koin, semifinal dibuat (juara Alfa menurut urutan koin)');
  perform pg_temp.ok((select count(*) from audit_log where action = 'futsal_generate_knockout') >= 2, 'pembuatan bracket tercatat di audit_log');

  -- ---------------- reset hasil: jadwal dan grup tetap ----------------
  insert into futsal_cards (match_id, team_id, member_id, kind) values (pg_temp.match_by_no(21), c_a1, p_a1, 'yellow');   -- data untuk dihapus reset
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err('select admin_futsal_reset()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform admin_futsal_set_coin_order(c_a1, 1);
  select count(*) into v_n from futsal_matches where phase = 'group';
  perform pg_temp.ok(v_n = 4 and (select count(*) from futsal_matches where phase = 'semifinal') = 2 and (select count(*) from futsal_cards) > 0
                     and (select count(*) from futsal_matches where status = 'finished') > 0, 'sebelum reset: 4 pertandingan grup, semifinal, kartu, dan hasil');
  v_r := admin_futsal_reset();
  perform pg_temp.ok((v_r->>'matches')::int = 4 and (v_r->>'cards')::int > 0 and (v_r->>'knockout')::int = 2, 'reset mengembalikan jumlah (4 hasil dikembalikan, kartu dihapus, 2 babak gugur dihapus)');
  perform pg_temp.ok((select count(*) from futsal_matches) = 4 and (select count(*) from futsal_matches where phase = 'group') = 4, 'jadwal pertandingan fase grup TETAP ada (tidak dihapus)');
  perform pg_temp.ok(not exists (select 1 from futsal_matches where status <> 'scheduled' or goals_a <> 0 or goals_b <> 0 or started_at is not null or finished_at is not null or wo_side is not null),
                     'semua pertandingan kembali terjadwal: skor 0, tanpa waktu mulai/selesai, tanpa WO');
  perform pg_temp.ok((select team_a = c_a1 and team_b = c_a2 from futsal_matches where match_no = 1), 'tim Home/Away dan nomor match tidak berubah');
  perform pg_temp.ok((select count(*) from futsal_cards) = 0 and not exists (select 1 from futsal_matches where phase <> 'group'), 'kartu dan babak gugur dihapus');
  perform pg_temp.ok((select count(*) from futsal_group_teams) = 5 and not exists (select 1 from futsal_group_teams where coin_order is not null), 'grup tetap, urutan lempar koin dikosongkan');
  perform pg_temp.ok((pg_temp.row_of(c_a1)->>'played')::int = 0 and (pg_temp.row_of(c_a1)->>'points')::int = 0 and jsonb_array_length(futsal_standings()) = 5, 'klasemen kembali 0 tapi semua tim tetap tampil');
  perform pg_temp.ok((select count(*) from teams where id in (c_a1, c_a2, c_a3)) = 3 and exists (select 1 from team_members where team_id = c_a1), 'tim dan pemain tidak ikut terhapus');
  perform pg_temp.ok((select payload->>'matches' from audit_log where action = 'futsal_reset' order by id desc limit 1) = '4', 'reset tercatat di audit_log');
  -- bisa dimainkan lagi, dan impor jadwal lagi hanya memperbarui
  perform futsal_match_start(pg_temp.match_by_no(1));
  perform pg_temp.ok((select status from futsal_matches where match_no = 1) = 'live', 'pertandingan setelah reset bisa dimulai lagi');
  v_r := admin_futsal_import_schedule('[{"no":2,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"}]');
  perform pg_temp.ok((v_r->>'created')::int = 0 and (v_r->>'updated')::int = 1, 'impor ulang sesudah reset memperbarui jadwal, tidak menggandakan');

  -- ---------------- hapus semua: mulai dari nol ----------------
  perform pg_temp.as_user(c_pic);
  perform pg_temp.expect_err('select admin_futsal_delete_all()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  v_r := admin_futsal_delete_all();
  perform pg_temp.ok((v_r->>'matches')::int = 4 and (v_r->>'group_teams')::int = 5, 'hapus semua mengembalikan jumlah (4 pertandingan, 5 tim di grup)');
  perform pg_temp.ok((select count(*) from futsal_matches) = 0 and (select count(*) from futsal_cards) = 0 and (select count(*) from futsal_group_teams) = 0, 'hapus semua: pertandingan, kartu, dan grup hilang');
  perform pg_temp.ok(jsonb_array_length(futsal_standings()) = 0 and jsonb_array_length(futsal_matches_list()) = 0, 'klasemen dan daftar pertandingan kosong');
  perform pg_temp.ok((select count(*) from teams where id in (c_a1, c_a2, c_a3)) = 3 and exists (select 1 from team_members where team_id = c_a1), 'tim dan pemain tidak ikut terhapus');
  perform pg_temp.ok((select count(*) from audit_log where action = 'futsal_delete_all') >= 1, 'hapus semua tercatat di audit_log');
  v_r := admin_futsal_import_schedule('[{"no":1,"stage":"Grup A","home":"Zz Alfa","away":"Zz Bravo"}]');
  perform pg_temp.ok((v_r->>'created')::int = 1, 'impor jadwal lagi sesudah hapus semua berjalan normal');

  -- ---------------- hak anon ----------------
  perform pg_temp.ok(not has_function_privilege('anon', 'public.admin_futsal_import_schedule(jsonb)', 'execute'), 'anon tidak bisa mengimpor jadwal');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.futsal_standings()', 'execute'), 'anon tidak bisa membaca klasemen');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.futsal_group_teams', 'select'), 'tabel grup tertutup untuk klien');
  select count(*) into v_n from audit_log where action in ('futsal_import_schedule', 'futsal_coin_order');
  perform pg_temp.ok(v_n >= 3, 'impor dan urutan koin tercatat di audit_log');
end
$t$;

rollback;
