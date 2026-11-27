-- Tes SQL modul CTF (scripts/sql/ctf.sql). Berjalan di dalam transaksi yang di-ROLLBACK:
-- tidak ada challenge, akun, atau perubahan jam yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-ctf.sql
-- Syarat: ctf.sql sudah dimuat; ada minimal satu admin; fase bawaan (Warm-up hints_free, Main, ...) belum diubah.
-- Yang dibuktikan (skenario PRD bagian 18): kompetisi belum mulai menolak submit; flag benar memberi poin satu kali (variasi huruf/
-- pembungkus FLAG{} diterima, kirim ulang tidak menggandakan); flag salah tidak menambah poin dan dibatasi lajunya; challenge
-- berfase terkunci sampai fasenya tiba; hint bertahap, gratis di warm-up, berbayar di fase lain, dibuka sekali, penalti dipotong
-- sekali saat solve; pause/resume/end/waktu habis menutup submit dan jam konsisten; koreksi skor tercatat sebelum/sesudah;
-- flag tidak pernah terbaca peserta; edit poin/flag setelah mulai butuh alasan; saldo Classmeet tidak berubah; hak eksekusi.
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
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, 'team', 'Uji ' || p_username);
  insert into teams (id, name, cash, short_code) values (p_id, 'Tim ' || p_username, 0, p_code);
end $$;
create function pg_temp.score(t uuid) returns int language sql as $$ select score from public.ctf_scoreboard() where team_id = t $$;

do $t$
declare
  c_a constant uuid := '00000000-0000-4000-8000-0000000000c1';
  c_b constant uuid := '00000000-0000-4000-8000-0000000000c2';
  v_admin uuid;
  ph1 int;
  ph2 int;
  ch_a uuid;
  ch_b uuid;
  ch_c uuid;
  ch_x uuid;
  r jsonb;
  v_n int;
  v_base int;
  v_cash numeric;
  v_pay int;
  v_trx int;
  v_cash2 numeric;
  v_pay2 int;
  v_trx2 int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkteam(c_a, 'ujictfa', 'CT0001');
  perform pg_temp.mkteam(c_b, 'ujictfb', 'CT0002');
  select id into ph1 from ctf_phases order by position, id limit 1;
  select id into ph2 from ctf_phases order by position, id offset 1 limit 1;
  select count(*) into v_base from ctf_challenges where status = 'published';  -- challenge asli yang sudah ada tidak boleh mengganggu hitungan
  select coalesce(sum(cash), 0) into v_cash from teams;
  select count(*) into v_pay from payouts;
  select count(*) into v_trx from transactions;

  -- ---- keadaan awal ----
  perform pg_temp.as_user(v_admin);
  update ctf_event set state = 'setup', started_at = null, paused_at = null, ended_at = null, total_paused_sec = 0 where id;
  perform pg_temp.ok((public.ctf_get_state()->>'state') = 'setup', 'kompetisi awalnya setup');

  -- ---- builder admin: buat challenge (draft), uji flag, terbit ----
  ch_a := public.admin_ctf_save_challenge(jsonb_build_object(
    'title', 'Pola Angka', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'description', 'Cari pola 2,4,8,16,?',
    'instructions', 'Format FLAG{NUMBER_x}', 'phase_id', ph1, 'unlock_mode', 'open',
    'flags', jsonb_build_array('FLAG{NUMBER_32}'),
    'hints', jsonb_build_array(jsonb_build_object('level', 1, 'body', 'Setiap suku dikali dua', 'cost', 10),
                               jsonb_build_object('level', 2, 'body', 'Suku berikutnya setelah 16', 'cost', 20))));
  ch_b := public.admin_ctf_save_challenge(jsonb_build_object(
    'title', 'Sandi Caesar', 'category', 'crypto', 'difficulty', 'medium', 'points', 300, 'description', 'Geser 3 huruf',
    'phase_id', ph2, 'unlock_mode', 'phase', 'flags', jsonb_build_array('FLAG{HALO}'),
    'hints', jsonb_build_array(jsonb_build_object('level', 1, 'body', 'Geser mundur', 'cost', 10))));
  ch_c := public.admin_ctf_save_challenge(jsonb_build_object(
    'title', 'Tanpa Flag', 'category', 'observation', 'difficulty', 'normal', 'points', 200, 'phase_id', ph1));
  perform pg_temp.ok((select status from ctf_challenges where id = ch_a) = 'draft', 'challenge baru berstatus draft');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_set_status(%L, 'published')$q$, ch_c), 'no_flag');
  perform pg_temp.ok(public.admin_ctf_test_flag(ch_a, '  flag{number_32} '), 'uji flag: variasi huruf/spasi/pembungkus benar');
  perform pg_temp.ok(not public.admin_ctf_test_flag(ch_a, 'FLAG{NUMBER_33}'), 'uji flag: salah ditolak');
  perform pg_temp.ok(not exists (select 1 from ctf_submissions), 'uji flag tidak mencatat submission');
  perform public.admin_ctf_set_status(ch_a, 'published');
  perform public.admin_ctf_set_status(ch_b, 'published');

  -- ---- peran ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_ctf_set_state('start')$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_list_challenges()$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_get_challenge(null)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'x')$q$, ch_a), 'forbidden');

  -- ---- belum mulai ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.ok(public.ctf_list_challenges() = '[]'::jsonb, 'belum mulai: daftar challenge kosong (tidak bocor)');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'FLAG{NUMBER_32}')$q$, ch_a), 'ctf_not_started');
  perform pg_temp.expect_err(format($q$select public.ctf_get_challenge(%L)$q$, ch_a), 'ctf_not_started');

  -- ---- mulai ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_set_state('resume')$q$, 'invalid_state_transition');
  r := public.admin_ctf_set_state('start');
  perform pg_temp.ok(r->>'state' = 'open' and (r->'phase'->>'id')::int = ph1, 'start: open di fase pertama');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'ctf_state_changed' and payload->>'action' = 'start'),
                     'start tercatat di audit_log');
  perform pg_temp.expect_err($q$select public.admin_ctf_set_state('start')$q$, 'invalid_state_transition');

  -- ---- daftar & detail tim ----
  perform pg_temp.as_user(c_a);
  r := public.ctf_list_challenges();
  perform pg_temp.ok(jsonb_array_length(r) = 2 + v_base, 'tim melihat challenge terbit (draft tidak tampil)');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(r) e where e->>'id' = ch_a::text) = 'available', 'challenge fase aktif: available');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(r) e where e->>'id' = ch_b::text) = 'locked', 'challenge fase berikutnya: locked');
  perform pg_temp.ok(not (r::text ilike '%Geser 3 huruf%'), 'deskripsi challenge terkunci tidak dikirim di daftar');
  perform pg_temp.expect_err(format($q$select public.ctf_get_challenge(%L)$q$, ch_b), 'challenge_locked');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'FLAG{HALO}')$q$, ch_b), 'challenge_locked');
  perform pg_temp.expect_err(format($q$select public.ctf_get_challenge(%L)$q$, ch_c), 'challenge_not_found');
  r := public.ctf_get_challenge(ch_a);
  perform pg_temp.ok(not (r::text ilike '%number_32%') and not (r::text ilike '%Setiap suku dikali dua%'),
                     'detail tidak memuat flag maupun isi hint yang belum dibuka');

  -- ---- hint: bertahap, gratis di warm-up, dibuka sekali ----
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 2)$q$, ch_a), 'hint_order');
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 3)$q$, ch_a), 'hint_not_found');
  r := public.ctf_unlock_hint(ch_a, 1);
  perform pg_temp.ok((r->>'cost_paid')::int = 0 and r->>'body' = 'Setiap suku dikali dua' and not (r->>'already')::boolean, 'hint 1 di warm-up gratis dan terbuka');
  r := public.ctf_unlock_hint(ch_a, 1);
  perform pg_temp.ok((r->>'already')::boolean, 'hint yang sama tidak dibuka dua kali');
  select count(*) into v_n from ctf_hint_unlocks where team_id = c_a;
  perform pg_temp.ok(v_n = 1, 'satu catatan buka hint');

  -- ---- submit: salah, laju, benar, ulang ----
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, '   ')$q$, ch_a), 'invalid_input');
  r := public.ctf_submit_flag(ch_a, 'FLAG{SALAH}');
  perform pg_temp.ok(r->>'result' = 'incorrect' and pg_temp.score(c_a) = 0, 'flag salah: skor tetap 0');
  perform public.ctf_submit_flag(ch_a, 'x2');
  perform public.ctf_submit_flag(ch_a, 'x3');
  perform public.ctf_submit_flag(ch_a, 'x4');
  perform public.ctf_submit_flag(ch_a, 'x5');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'x6')$q$, ch_a), 'rate_limited');
  select count(*) into v_n from ctf_submissions where team_id = c_a and challenge_id = ch_a and not is_correct;
  perform pg_temp.ok(v_n = 5, 'semua percobaan salah tercatat (5), yang ditolak laju tidak');
  delete from ctf_submissions where team_id = c_a;  -- lewati jeda laju untuk uji berikutnya

  r := public.ctf_submit_flag(ch_a, 'number_32');
  perform pg_temp.ok(r->>'result' = 'correct' and (r->>'points_awarded')::int = 100 and (r->>'hint_penalty')::int = 0,
                     'flag benar (variasi huruf, tanpa pembungkus): +100, hint gratis tanpa penalti');
  r := public.ctf_submit_flag(ch_a, 'FLAG{NUMBER_32}');
  perform pg_temp.ok(r->>'result' = 'already_solved' and pg_temp.score(c_a) = 100, 'flag benar kedua kali: poin tidak bertambah');
  select count(*) into v_n from ctf_solves where team_id = c_a and challenge_id = ch_a;
  perform pg_temp.ok(v_n = 1, 'satu baris solve per tim per challenge');
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 2)$q$, ch_a), 'already_solved');
  r := public.ctf_get_challenge(ch_a);
  perform pg_temp.ok((r->>'solved')::boolean, 'detail menandai challenge selesai');

  -- ---- pindah ke fase Main: challenge berfase terbuka, hint berbayar ----
  update ctf_event set started_at = now() - interval '31 minutes' where id;
  perform pg_temp.as_user(c_a);
  r := public.ctf_get_state();
  perform pg_temp.ok((r->'phase'->>'id')::int = ph2 and (r->'me'->>'score')::int = 100, 'jam: fase kedua aktif; ringkasan skor tim ikut');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(public.ctf_list_challenges()) e where e->>'id' = ch_b::text) = 'available',
                     'challenge berfase: available setelah fasenya tiba');
  r := public.ctf_unlock_hint(ch_b, 1);
  perform pg_temp.ok((r->>'cost_paid')::int = 10, 'hint di fase berbayar: biaya 10');
  perform public.ctf_unlock_hint(ch_b, 1);
  r := public.ctf_submit_flag(ch_b, 'FLAG{HALO}');
  perform pg_temp.ok((r->>'points_awarded')::int = 290 and (r->>'hint_penalty')::int = 10, 'solve: 300 - 10 penalti hint (sekali)');
  perform pg_temp.ok(pg_temp.score(c_a) = 390, 'skor tim A = 100 + 290');

  -- ---- tim B: benar di challenge A, skor lebih kecil ----
  perform pg_temp.as_user(c_b);
  perform public.ctf_submit_flag(ch_a, 'FLAG{NUMBER_32}');
  r := public.ctf_leaderboard();
  perform pg_temp.ok((select (e->>'rank')::int from jsonb_array_elements(r) e where e->>'team_id' = c_a::text)
                     < (select (e->>'rank')::int from jsonb_array_elements(r) e where e->>'team_id' = c_b::text), 'leaderboard: skor tinggi di atas');
  perform pg_temp.ok((select (e->>'is_me')::boolean from jsonb_array_elements(r) e where e->>'team_id' = c_b::text), 'leaderboard menandai tim sendiri');

  -- ---- pause / resume ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_set_state('pause');
  perform pg_temp.as_user(c_b);
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'FLAG{HALO}')$q$, ch_b), 'ctf_paused');
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 1)$q$, ch_b), 'ctf_paused');
  update ctf_event set paused_at = now() - interval '2 minutes' where id;
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_set_state('resume');
  perform pg_temp.ok((select total_paused_sec from ctf_event where id) between 119 and 125, 'resume: lama jeda (~120 dtk) dikeluarkan dari waktu bermain');
  perform pg_temp.ok((public.ctf_get_state()->>'elapsed_sec')::int between 31 * 60 - 130 and 31 * 60 - 110, 'waktu bermain tidak menghitung jeda');

  -- ---- edit challenge aktif: butuh alasan; flag dengan solve dikunci ----
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object(
    'id', %L, 'title', 'Pola Angka', 'category', 'logic', 'difficulty', 'easy', 'points', 150, 'phase_id', %s))$q$, ch_a, ph1), 'reason_required');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object(
    'id', %L, 'title', 'Pola Angka', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'phase_id', %s,
    'flags', jsonb_build_array('FLAG{LAIN}'), 'reason', 'salah kunci'))$q$, ch_a, ph1), 'challenge_has_solves');
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', ch_a, 'title', 'Pola Angka', 'category', 'logic', 'difficulty', 'easy',
    'points', 150, 'phase_id', ph1, 'reason', 'selaraskan bobot'));
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_challenge_saved' and payload->>'challenge_id' = ch_a::text
                             and payload->'changed' ? 'points' and payload->>'reason' = 'selaraskan bobot' and (payload->>'after_start')::boolean),
                     'perubahan poin setelah mulai tercatat dengan alasan');
  perform pg_temp.ok(pg_temp.score(c_a) = 390, 'mengubah poin tidak mengubah skor yang sudah diberikan');
  perform pg_temp.ok(not exists (select 1 from audit_log where payload::text ilike '%FLAG{%'), 'audit_log tidak memuat nilai flag');

  -- ---- flag tak terbaca peserta ----
  perform pg_temp.as_user(c_a);
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.ctf_challenge_flags$q$, 'permission denied for table ctf_challenge_flags');
  perform pg_temp.expect_err($q$select * from public.ctf_challenges$q$, 'permission denied for table ctf_challenges');
  perform pg_temp.expect_err($q$select * from public.ctf_solves$q$, 'permission denied for table ctf_solves');
  perform pg_temp.expect_err($q$insert into public.ctf_solves (team_id, challenge_id, points_awarded) values (null, null, 1000)$q$, 'permission denied for table ctf_solves');
  reset role;

  -- ---- koreksi skor ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, -50, 'uji')$q$, c_a), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, -50, 'a')$q$, c_a), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, 0, 'tanpa selisih')$q$, c_a), 'invalid_input');
  perform pg_temp.ok(public.admin_ctf_adjust_score(c_a, -50, 'melanggar aturan hint') = 340, 'koreksi -50: skor sesudah 340');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_score_adjusted' and actor_id = v_admin
                             and (payload->>'before')::int = 390 and (payload->>'after')::int = 340
                             and payload->>'reason' = 'melanggar aturan hint'), 'koreksi tercatat: siapa, sebelum/sesudah, alasan');

  -- ---- pengumuman ----
  perform public.admin_ctf_post_announcement('Fase Main dimulai');
  perform pg_temp.as_user(c_b);
  perform pg_temp.ok(public.ctf_list_announcements()->0->>'body' = 'Fase Main dimulai', 'tim membaca pengumuman terbaru');

  -- ---- waktu habis otomatis ----
  update ctf_event set started_at = now() - interval '181 minutes' - make_interval(secs => total_paused_sec) where id;
  perform pg_temp.ok((public.ctf_get_state()->>'state') = 'finished' and (public.ctf_get_state()->>'remaining_sec')::int = 0, 'waktu habis: state efektif finished, sisa 0');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'FLAG{HALO}')$q$, ch_b), 'ctf_finished');
  update ctf_event set started_at = now() - interval '31 minutes' where id;

  -- ---- akhiri, reset ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_reset()$q$, 'ctf_running');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_phases('[{"name":"X","duration_min":10}]'::jsonb)$q$, 'ctf_locked');
  perform public.admin_ctf_set_state('end');
  perform pg_temp.ok((public.ctf_get_state()->>'state') = 'finished', 'end: kompetisi selesai');
  perform pg_temp.as_user(c_b);
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'FLAG{HALO}')$q$, ch_b), 'ctf_finished');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_set_state('pause')$q$, 'invalid_state_transition');
  r := public.admin_ctf_results();
  perform pg_temp.ok(jsonb_array_length(r->'solves') = 3 and jsonb_array_length(r->'adjustments') = 1, 'hasil: 3 solve dan 1 koreksi untuk ekspor');
  perform pg_temp.ok(jsonb_array_length(public.admin_ctf_submissions(10)) > 0, 'monitor submission terbaca admin');
  ch_x := public.admin_ctf_duplicate(ch_a);
  perform pg_temp.ok((select status from ctf_challenges where id = ch_x) = 'draft'
                     and (select count(*) from ctf_challenge_flags where challenge_id = ch_x) = 1
                     and (select count(*) from ctf_hints where challenge_id = ch_x) = 2, 'duplikat: draft dengan flag dan hint tersalin');
  -- ---- impor CSV (admin_ctf_import_challenges) ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges('[{"title":"X"}]'::jsonb, false)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  select count(*) into v_n from ctf_challenges;
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges('[]'::jsonb, false)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges('[{"id":"00000000-0000-4000-8000-000000000999","title":"X"}]'::jsonb, false)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title','Impor Baik','category','logic','difficulty','easy','points',100,'flags',jsonb_build_array('FLAG{A}')),
    jsonb_build_object('title','Impor Rusak','category','tidak-ada','difficulty','easy','points',100,'flags',jsonb_build_array('FLAG{B}'))), false)$q$, 'invalid_input');
  perform pg_temp.ok((select count(*) from ctf_challenges) = v_n, 'impor atomik: satu baris rusak membatalkan semuanya');
  r := public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title','Impor Satu','category','crypto','difficulty','normal','points',200,'kind','choice','config',jsonb_build_object('options',jsonb_build_array('a','b')),
                       'flags',jsonb_build_array('b'),'hints',jsonb_build_array(jsonb_build_object('level',1,'body','petunjuk','cost',10)),'phase_id',ph1),
    jsonb_build_object('title','  pola   ANGKA ','category','logic','difficulty','easy','points',100,'flags',jsonb_build_array('FLAG{X}')),
    jsonb_build_object('title','impor satu','category','logic','difficulty','easy','points',100,'flags',jsonb_build_array('FLAG{Y}'))), true);
  perform pg_temp.ok((r->>'created')::int = 1 and (r->>'skipped')::int = 2 and (r->>'published')::int = 1,
                     'impor: 1 dibuat, judul yang sudah ada dan kembar dalam berkas dilewati, 1 diterbitkan');
  perform pg_temp.ok((select status from ctf_challenges where title = 'Impor Satu') = 'published'
                     and (select count(*) from ctf_challenge_flags f join ctf_challenges c on c.id = f.challenge_id where c.title = 'Impor Satu') = 1
                     and (select count(*) from ctf_hints h join ctf_challenges c on c.id = h.challenge_id where c.title = 'Impor Satu') = 1,
                     'impor: challenge terbit membawa flag dan hint');
  r := public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title','Impor Draft','category','logic','difficulty','easy','points',100,'flags',jsonb_build_array('FLAG{Z}'))), false);
  perform pg_temp.ok((select status from ctf_challenges where title = 'Impor Draft') = 'draft', 'impor tanpa publish: berstatus draft');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_challenges_imported' and actor_id = v_admin and (payload->>'created')::int = 1),
                     'impor tercatat di audit_log');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_ctf_import_challenges(jsonb, boolean)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_ctf_import_challenges(jsonb, boolean)', 'execute'),
                     'admin_ctf_import_challenges: authenticated ya, anon tidak');

  perform public.admin_ctf_reset();
  select count(*) into v_n from ctf_solves;
  perform pg_temp.ok(v_n = 0 and (public.ctf_get_state()->>'state') = 'setup', 'reset: solve terhapus, jam kembali setup');
  perform pg_temp.ok(exists (select 1 from ctf_challenges where id = ch_a), 'reset: challenge tetap ada');

  -- ---- saldo Classmeet tidak berubah ----
  select coalesce(sum(cash), 0) into v_cash2 from teams;
  select count(*) into v_pay2 from payouts;
  select count(*) into v_trx2 from transactions;
  perform pg_temp.ok(v_cash2 = v_cash and v_pay2 = v_pay and v_trx2 = v_trx, 'saldo, payouts, transactions tidak berubah oleh CTF');

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.ctf_submit_flag(uuid, text)', 'execute')
                     and not has_function_privilege('anon', 'public.ctf_submit_flag(uuid, text)', 'execute'),
                     'ctf_submit_flag: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_ctf_set_state(text)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_ctf_set_state(text)', 'execute'),
                     'admin_ctf_set_state: authenticated ya, anon tidak');
  perform pg_temp.ok(not has_function_privilege('authenticated', 'public.ctf_clock()', 'execute')
                     and not has_function_privilege('authenticated', 'public.ctf_scoreboard()', 'execute')
                     and not has_function_privilege('anon', 'public.ctf_norm(text)', 'execute'),
                     'fungsi internal tidak bisa dipanggil klien');
end $t$;

rollback;
