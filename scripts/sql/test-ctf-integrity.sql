-- Tes SQL integritas CTF (scripts/sql/ctf-integrity.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data uji tersisa
-- dan jam/mode CTF yang sedang berjalan tidak berubah.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-ctf-integrity.sql
-- Syarat: ctf.sql dan ctf-integrity.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: peran; mode off/log/strict; hanya saat jam open; nominal mengikuti jadwal dan angka terakhir berulang; skor tidak
-- turun di bawah 0; satu laporan sama tidak memotong dua kali; kejadian dalam 3 detik digabung; jenis yang hanya dicatat; batal
-- pelanggaran mengembalikan poin dan menurunkan hitungan; perangkat kedua dicatat sekali dan sesi mati berpindah tanpa pelanggaran;
-- batas laju; pengaturan admin; reset membersihkan; hak eksekusi.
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
create function pg_temp.mkteam(p_id uuid, p_no int, p_points int) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', 'uji-ig' || p_no || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, 'ujiig' || p_no, 'team', 'Uji IG ' || p_no);
  insert into teams (id, name, cash, short_code) values (p_id, 'Tim Uji IG ' || p_no, 0, 'IG' || lpad(p_no::text, 4, '0'));
  if p_points > 0 then
    insert into ctf_solves (team_id, challenge_id, points_awarded, base_awarded)
    values (p_id, (select id from ctf_challenges where title = 'Uji IG Soal'), p_points, p_points);
  end if;
end $$;
create function pg_temp.score(t uuid) returns int language sql as $$ select score from public.ctf_scoreboard() where team_id = t $$;
-- Geser waktu kejadian ke belakang supaya tidak digabung dengan kejadian berikutnya (aturan 3 detik).
create function pg_temp.age(t uuid) returns void language sql as
$$ update ctf_integrity_events set created_at = created_at - interval '10 seconds' where team_id = t $$;

do $t$
declare
  c_a constant uuid := '00000000-0000-4000-8000-0000000000d1';
  c_b constant uuid := '00000000-0000-4000-8000-0000000000d2';
  c_c constant uuid := '00000000-0000-4000-8000-0000000000d3';
  v_admin uuid;
  r jsonb;
  v_n int;
  v_ev bigint;
  v_i int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  insert into ctf_challenges (title, category, difficulty, points, status) values ('Uji IG Soal', 'logic', 'easy', 100, 'published');
  perform pg_temp.mkteam(c_a, 1, 2000);
  perform pg_temp.mkteam(c_b, 2, 30);
  perform pg_temp.mkteam(c_c, 3, 500);
  update ctf_event set state = 'setup', started_at = null, paused_at = null, ended_at = null, total_paused_sec = 0, lockdown = 'off',
                       violation_steps = '{25,50,100,150,200}' where id;

  -- ---- peran dan masukan ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.ctf_report_event('kunci-uji-001', 'tab_hidden')$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.ctf_heartbeat('perangkat-uji-1')$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.ctf_integrity_get()$q$, 'forbidden');
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_ctf_integrity()$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict"}')$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_void_violation(1, 'alasan uji')$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.ctf_report_event('pendek', 'tab_hidden')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.ctf_report_event('kunci-uji-001', 'other_device')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.ctf_report_event('kunci-uji-001', 'ngawur')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.ctf_report_event('kunci-uji-001', 'copy', -1)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.ctf_heartbeat('abc')$q$, 'invalid_input');

  -- ---- mode off: tidak mencatat apa pun ----
  update ctf_event set state = 'open', started_at = now() - interval '5 minutes' where id;
  r := public.ctf_report_event('kunci-uji-001', 'tab_hidden');
  perform pg_temp.ok(r->>'recorded' = 'false' and r->>'reason' = 'off', 'mode off: tidak dicatat');
  perform pg_temp.ok(not exists (select 1 from ctf_integrity_events where team_id = c_a), 'mode off: tidak ada baris');

  -- ---- strict tetapi belum open ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"ngawur"}')$q$, 'invalid_input');
  perform public.admin_ctf_save_integrity('{"mode":"strict"}');
  update ctf_event set state = 'setup', started_at = null where id;
  perform pg_temp.as_user(c_a);
  r := public.ctf_report_event('kunci-uji-001', 'tab_hidden');
  perform pg_temp.ok(r->>'recorded' = 'false' and r->>'reason' = 'not_open', 'sebelum mulai: tidak dicatat');
  update ctf_event set state = 'open', started_at = now() - interval '5 minutes' where id;
  update ctf_event set state = 'paused', paused_at = now() where id;
  r := public.ctf_report_event('kunci-uji-001', 'tab_hidden');
  perform pg_temp.ok(r->>'reason' = 'not_open', 'saat jeda: tidak dicatat');
  update ctf_event set state = 'open', paused_at = null where id;

  -- ---- strict dan open: pelanggaran ke-1 ----
  perform pg_temp.ok(pg_temp.score(c_a) = 2000, 'skor awal 2000');
  r := public.ctf_report_event('kunci-uji-001', 'tab_hidden', 4000);
  perform pg_temp.ok((r->>'counted')::boolean and (r->>'n')::int = 1 and (r->>'penalty')::int = 25 and (r->>'next_penalty')::int = 50
                     and (r->>'violations')::int = 1, 'pelanggaran ke-1: potong 25, berikutnya 50');
  perform pg_temp.ok(pg_temp.score(c_a) = 1975, 'skor menjadi 1975');
  perform pg_temp.ok((select reason from ctf_adjustments where team_id = c_a order by id desc limit 1) = 'Pelanggaran ke-1: pindah tab atau minimize'
                     and (select actor_id from ctf_adjustments where team_id = c_a order by id desc limit 1) is null, 'alasan penyesuaian jelas, pelaku sistem');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_violation' and payload->>'team_id' = c_a::text and (payload->>'n')::int = 1),
                     'audit ctf_violation tercatat');

  -- ---- idempotensi dan penggabungan ----
  r := public.ctf_report_event('kunci-uji-001', 'tab_hidden', 4000);
  perform pg_temp.ok((r->>'duplicate')::boolean and pg_temp.score(c_a) = 1975, 'laporan sama dikirim ulang: tidak dipotong dua kali');
  r := public.ctf_report_event('kunci-uji-002', 'fullscreen_exit');
  perform pg_temp.ok((r->>'merged')::boolean and not (r->>'counted')::boolean and (r->>'penalty')::int = 0 and pg_temp.score(c_a) = 1975,
                     'dalam 3 detik: digabung, tanpa potongan');
  perform pg_temp.ok(public.ctf_integrity_violations(c_a) = 1, 'penggabungan tidak menambah hitungan');

  -- ---- pelanggaran ke-2 dan seterusnya; angka terakhir berulang ----
  perform pg_temp.age(c_a);
  r := public.ctf_report_event('kunci-uji-003', 'window_blur');
  perform pg_temp.ok((r->>'n')::int = 2 and (r->>'penalty')::int = 50 and (r->>'next_penalty')::int = 100 and pg_temp.score(c_a) = 1925, 'ke-2: potong 50');
  select id into v_ev from ctf_integrity_events where team_id = c_a and event_key = 'kunci-uji-003';
  for v_i in 4..7 loop
    perform pg_temp.age(c_a);
    r := public.ctf_report_event('kunci-uji-00' || v_i, 'fullscreen_exit');
  end loop;
  -- ke-3 100, ke-4 150, ke-5 200, ke-6 200 (berulang)
  perform pg_temp.ok((r->>'n')::int = 6 and (r->>'penalty')::int = 200 and (r->>'next_penalty')::int = 200, 'ke-6: angka terakhir (200) berulang');
  perform pg_temp.ok(pg_temp.score(c_a) = 2000 - (25 + 50 + 100 + 150 + 200 + 200), 'total potongan sesuai jadwal');
  perform pg_temp.ok((select sum(penalty) from ctf_integrity_events where team_id = c_a) = 725, 'jumlah potongan tersimpan di kejadian');

  -- ---- jenis yang hanya dicatat ----
  perform pg_temp.age(c_a);
  r := public.ctf_report_event('kunci-uji-copy', 'copy');
  perform pg_temp.ok((r->>'recorded')::boolean and not (r->>'counted')::boolean and not (r->>'merged')::boolean, 'salin: dicatat saja');
  r := public.ctf_report_event('kunci-uji-offl', 'offline', 1500);
  r := public.ctf_report_event('kunci-uji-rlod', 'reload');
  r := public.ctf_report_event('kunci-uji-bot1', 'bot_input');
  perform pg_temp.ok((r->>'recorded')::boolean and not (r->>'counted')::boolean, 'sinyal otomatisasi (bot_input): dicatat saja');
  r := public.ctf_report_event('kunci-uji-bot2', 'bot_click');
  r := public.ctf_report_event('kunci-uji-bot3', 'webdriver');
  perform pg_temp.ok(pg_temp.score(c_a) = 1275 and public.ctf_integrity_violations(c_a) = 6, 'jenis dicatat saja tidak memotong atau menambah hitungan');

  -- ---- skor boleh minus, tanpa batas bawah ----
  perform pg_temp.as_user(c_b);
  r := public.ctf_report_event('kunci-uji-b001', 'tab_hidden');
  perform pg_temp.ok((r->>'penalty')::int = 25 and pg_temp.score(c_b) = 5, 'skor kecil: ke-1 memotong 25 (30 jadi 5)');
  perform pg_temp.age(c_b);
  r := public.ctf_report_event('kunci-uji-b002', 'tab_hidden');
  perform pg_temp.ok((r->>'n')::int = 2 and (r->>'penalty')::int = 50 and pg_temp.score(c_b) = -45, 'ke-2: memotong penuh 50, skor jadi minus (-45)');
  perform pg_temp.age(c_b);
  r := public.ctf_report_event('kunci-uji-b003', 'tab_hidden');
  perform pg_temp.ok((r->>'n')::int = 3 and (r->>'penalty')::int = 100 and pg_temp.score(c_b) = -145
                     and (select count(*) from ctf_adjustments where team_id = c_b) = 3, 'skor sudah minus: ke-3 tetap memotong penuh 100 (-145)');
  perform pg_temp.ok(pg_temp.score(c_b) < (select min(score) from ctf_scoreboard() where team_id <> c_b), 'tim minus tampil paling bawah di papan skor');

  -- ---- mode log: dicatat tanpa potongan ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_save_integrity('{"mode":"log"}');
  perform pg_temp.as_user(c_c);
  r := public.ctf_report_event('kunci-uji-c001', 'tab_hidden');
  perform pg_temp.ok((r->>'recorded')::boolean and not (r->>'counted')::boolean and pg_temp.score(c_c) = 500, 'mode log: dicatat, skor tidak berubah');
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_save_integrity('{"mode":"strict"}');

  -- ---- batal pelanggaran ----
  perform pg_temp.expect_err(format($q$select public.admin_ctf_void_violation(%s, 'x')$q$, v_ev), 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_void_violation(null, 'alasan uji')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_void_violation(999999999, 'alasan uji')$q$, 'event_not_found');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_void_violation(%s, 'alasan uji')$q$, (select id from ctf_integrity_events where event_key = 'kunci-uji-copy')),
                             'event_not_found');  -- kejadian yang tidak dihitung tidak bisa dibatalkan
  perform pg_temp.expect_err(format($q$select public.admin_ctf_void_violation(%s, 'alasan uji')$q$, (select id from ctf_integrity_events where event_key = 'kunci-uji-002')),
                             'event_not_found');  -- yang digabung juga tidak
  v_n := public.admin_ctf_void_violation(v_ev, 'salah deteksi notifikasi');
  perform pg_temp.ok(v_n = 1275 + 50 and pg_temp.score(c_a) = 1325, 'batal ke-2: 50 poin kembali');
  perform pg_temp.ok(public.ctf_integrity_violations(c_a) = 5, 'hitungan turun menjadi 5');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_violation_voided' and actor_id = v_admin and (payload->>'refund')::int = 50), 'audit pembatalan tercatat');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_void_violation(%s, 'alasan uji')$q$, v_ev), 'event_not_found');  -- sudah dibatalkan
  perform pg_temp.as_user(c_a);
  r := public.ctf_integrity_get();
  perform pg_temp.ok((r->>'violations')::int = 5 and (r->>'next_penalty')::int = 200 and (r->>'deducted')::int = 675, 'ringkasan tim memakai hitungan sesudah batal');
  perform pg_temp.age(c_a);
  r := public.ctf_report_event('kunci-uji-008', 'tab_hidden');
  perform pg_temp.ok((r->>'n')::int = 6, 'pelanggaran berikutnya bernomor sesudah pembatalan (ke-6)');

  -- ---- perangkat kedua ----
  perform pg_temp.as_user(c_c);
  r := public.ctf_heartbeat('perangkat-aaaa');
  perform pg_temp.ok(r->>'mode' = 'strict' and (r->>'violations')::int = 0, 'detak pertama: perangkat utama terdaftar');
  r := public.ctf_heartbeat('perangkat-aaaa');
  perform pg_temp.ok((select device_id from ctf_sessions where team_id = c_c) = 'perangkat-aaaa' and pg_temp.score(c_c) = 500, 'perangkat utama berdetak: tanpa pelanggaran');
  r := public.ctf_heartbeat('perangkat-bbbb');
  perform pg_temp.ok((r->>'violations')::int = 1 and pg_temp.score(c_c) = 475
                     and (select device_id from ctf_sessions where team_id = c_c) = 'perangkat-aaaa', 'perangkat lain saat yang utama hidup: dipotong, utama tidak digeser');
  perform pg_temp.age(c_c);
  r := public.ctf_heartbeat('perangkat-bbbb');
  perform pg_temp.ok((r->>'violations')::int = 1 and pg_temp.score(c_c) = 475, 'perangkat lain berdetak lagi: tidak dipotong dua kali');
  update ctf_sessions set last_seen = now() - interval '2 minutes' where team_id = c_c;
  r := public.ctf_heartbeat('perangkat-cccc');
  perform pg_temp.ok((select device_id from ctf_sessions where team_id = c_c) = 'perangkat-cccc' and (r->>'violations')::int = 1 and pg_temp.score(c_c) = 475,
                     'sesi lama mati: pindah perangkat tanpa pelanggaran');

  -- ---- batas laju ----
  perform pg_temp.as_user(c_b);
  insert into ctf_integrity_events (team_id, event_key, kind) select c_b, 'kunci-laju-' || g, 'copy' from generate_series(1, 60) g;
  r := public.ctf_report_event('kunci-uji-laju1', 'copy');
  perform pg_temp.ok(r->>'recorded' = 'false' and r->>'reason' = 'rate_limited', 'lebih dari 60 laporan per menit: diabaikan');

  -- ---- pengaturan admin ----
  perform pg_temp.as_user(v_admin);
  r := public.admin_ctf_integrity();
  perform pg_temp.ok(r->>'mode' = 'strict' and jsonb_array_length(r->'steps') = 5, 'panel admin: mode dan jadwal');
  perform pg_temp.ok((select (e->>'violations')::int from jsonb_array_elements(r->'teams') e where e->>'team_id' = c_a::text) = 6
                     and (select (e->>'deducted')::int from jsonb_array_elements(r->'teams') e where e->>'team_id' = c_a::text) = 875,
                     'panel admin: pelanggaran dan total potongan per tim');
  perform pg_temp.ok(jsonb_array_length(r->'events') between 1 and 200, 'panel admin: daftar kejadian');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[]}')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[10,0]}')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[10,"x"]}')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[10001]}')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[1,2,3,4,5,6,7,8,9,10,11]}')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_integrity('{"mode":"strict","steps":[10,20]}')$q$, 'ctf_locked');  -- jadwal terkunci saat open
  perform public.admin_ctf_save_integrity('{"mode":"strict","steps":[25,50,100,150,200]}');  -- jadwal sama: boleh
  update ctf_event set state = 'setup', started_at = null where id;
  perform public.admin_ctf_save_integrity('{"mode":"strict","steps":[10,20]}');
  perform pg_temp.ok((select violation_steps from ctf_event where id) = '{10,20}', 'jadwal baru tersimpan saat setup');
  perform pg_temp.ok(public.ctf_integrity_step('{10,20}', 1) = 10 and public.ctf_integrity_step('{10,20}', 2) = 20 and public.ctf_integrity_step('{10,20}', 9) = 20,
                     'nominal mengikuti jadwal baru, angka terakhir berulang');

  -- ---- reset membersihkan ----
  update ctf_event set state = 'finished', ended_at = now(), started_at = now() - interval '1 hour' where id;
  perform public.admin_ctf_reset();
  perform pg_temp.ok(not exists (select 1 from ctf_integrity_events) and not exists (select 1 from ctf_sessions), 'reset menghapus kejadian dan sesi');

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.ctf_report_event(text, text, int)', 'execute')
                     and has_function_privilege('authenticated', 'public.ctf_heartbeat(text)', 'execute')
                     and not has_function_privilege('anon', 'public.ctf_report_event(text, text, int)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_ctf_void_violation(bigint, text)', 'execute'),
                     'RPC: authenticated ya, anon tidak');
  perform pg_temp.ok(not has_function_privilege('authenticated', 'public.ctf_integrity_record(uuid, text, text, int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.ctf_integrity_violations(uuid)', 'execute'),
                     'fungsi internal tidak bisa dipanggil klien');
end $t$;

rollback;
