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
create function pg_temp.mkdisplay(p_id uuid, p_username text) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, 'display', 'Uji ' || p_username);
end $$;
-- Pengurai sederhana untuk uji terminal: pipe dipisah ' | ', argumen dipisah spasi (pengurai sungguhan ada di lib/ctf/terminal.ts).
create function pg_temp.pl(line text) returns jsonb language sql as
$$ select jsonb_agg(jsonb_build_object('argv', to_jsonb(string_to_array(btrim(s), ' ')))) from unnest(string_to_array(line, ' | ')) s $$;
create function pg_temp.adm(ch uuid, line text, cwd text default '/home/ctf') returns text language sql as
$$ select (public.admin_ctf_terminal_exec(ch, cwd, pg_temp.pl(line), line))->>'output' $$;
create function pg_temp.tm(ch uuid, line text, cwd text default '/home/ctf') returns text language sql as
$$ select (public.ctf_terminal_exec(ch, cwd, pg_temp.pl(line), line))->>'output' $$;
create function pg_temp.score(t uuid) returns int language sql as $$ select score from public.ctf_scoreboard() where team_id = t $$;
create function pg_temp.pubscore(t uuid) returns int language sql as $$ select score from public.ctf_scoreboard(public.ctf_public_cutoff()) where team_id = t $$;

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
  v_sub0 int;
  v_sol0 int;
  v_rank int;
  v_bonus int;
  v_basea int;
  c_disp constant uuid := '00000000-0000-4000-8000-0000000000c3';
  d1 uuid;
  d2 uuid;
  d3 uuid;
  d4 uuid;
  dx uuid;
  ch_dup uuid;
  tm uuid;
  tm2 uuid;
  tm3 uuid;
  tm_dup uuid;
  v_term jsonb;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkteam(c_a, 'ujictfa', 'CT0001');
  perform pg_temp.mkteam(c_b, 'ujictfb', 'CT0002');
  perform pg_temp.mkdisplay(c_disp, 'ujictfdisp');
  select id into ph1 from ctf_phases order by position, id limit 1;
  select id into ph2 from ctf_phases order by position, id offset 1 limit 1;
  select count(*) into v_base from ctf_challenges where status = 'published';  -- challenge asli yang sudah ada tidak boleh mengganggu hitungan
  select count(*) into v_sub0 from ctf_submissions;  -- data CTF yang sudah ada (mis. latihan) tidak boleh mengganggu hitungan
  select count(*) into v_sol0 from ctf_solves;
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
  perform pg_temp.ok((select count(*) from ctf_submissions) = v_sub0, 'uji flag tidak mencatat submission');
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

  -- ---- jeda tebakan beruntun: 10 salah / 10 menit mengunci soal 60 dtk; 60 kiriman / 5 menit lintas soal ----
  insert into ctf_submissions (team_id, challenge_id, answer, is_correct, created_at)
    select c_a, ch_a, 'g' || g, false, now() - interval '30 seconds' from generate_series(1, 10) g;
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'number_32')$q$, ch_a), 'ctf_cooldown');
  select count(*) into v_n from ctf_submissions where team_id = c_a;
  perform pg_temp.ok(v_n = 10 and pg_temp.score(c_a) = 0, 'kunci tebakan: kiriman (bahkan yang benar) ditolak dan tidak dicatat');
  update ctf_submissions set created_at = now() - interval '90 seconds' where team_id = c_a;
  r := public.ctf_submit_flag(ch_a, 'zz');
  perform pg_temp.ok(r->>'result' = 'incorrect', 'kunci tebakan lepas 60 detik sesudah salah terakhir');
  delete from ctf_submissions where team_id = c_a;  -- pisahkan dari kunci tebakan: uji batas 60 kiriman / 5 menit saja
  insert into ctf_submissions (team_id, challenge_id, answer, is_correct, created_at)
    select c_a, ch_a, 'h' || g, false, now() - interval '3 minutes' from generate_series(1, 60) g;
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'number_32')$q$, ch_a), 'rate_limited');
  delete from ctf_submissions where team_id = c_a;

  r := public.ctf_submit_flag(ch_a, 'number_32');
  perform pg_temp.ok(r->>'result' = 'correct' and (r->>'points_awarded')::int = 120 and (r->>'hint_penalty')::int = 0
                     and (r->>'bonus_points')::int = 20 and (r->>'first_blood')::boolean and (r->>'solve_rank')::int = 1,
                     'flag benar (variasi huruf, tanpa pembungkus): 100 + First Blood 20, hint gratis tanpa penalti');
  r := public.ctf_submit_flag(ch_a, 'FLAG{NUMBER_32}');
  perform pg_temp.ok(r->>'result' = 'already_solved' and pg_temp.score(c_a) = 120, 'flag benar kedua kali: poin tidak bertambah');
  select count(*) into v_n from ctf_solves where team_id = c_a and challenge_id = ch_a;
  perform pg_temp.ok(v_n = 1, 'satu baris solve per tim per challenge');
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 2)$q$, ch_a), 'already_solved');
  r := public.ctf_get_challenge(ch_a);
  perform pg_temp.ok((r->>'solved')::boolean, 'detail menandai challenge selesai');

  -- ---- pindah ke fase Main: challenge berfase terbuka, hint berbayar ----
  update ctf_event set started_at = now() - interval '31 minutes' where id;
  perform pg_temp.as_user(c_a);
  r := public.ctf_get_state();
  perform pg_temp.ok((r->'phase'->>'id')::int = ph2 and (r->'me'->>'score')::int = 120, 'jam: fase kedua aktif; ringkasan skor tim ikut');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(public.ctf_list_challenges()) e where e->>'id' = ch_b::text) = 'available',
                     'challenge berfase: available setelah fasenya tiba');
  r := public.ctf_unlock_hint(ch_b, 1);
  perform pg_temp.ok((r->>'cost_paid')::int = 10, 'hint di fase berbayar: biaya 10');
  perform public.ctf_unlock_hint(ch_b, 1);
  r := public.ctf_submit_flag(ch_b, 'FLAG{HALO}');
  perform pg_temp.ok((r->>'points_awarded')::int = 350 and (r->>'hint_penalty')::int = 10 and (r->>'bonus_points')::int = 60,
                     'solve: 300 - 10 penalti hint (sekali) + First Blood 60 (bonus tidak kena penalti)');
  perform pg_temp.ok(pg_temp.score(c_a) = 470, 'skor tim A = 120 + 350');

  -- ---- tim B: benar di challenge A, skor lebih kecil ----
  perform pg_temp.as_user(c_b);
  perform public.ctf_submit_flag(ch_a, 'FLAG{NUMBER_32}');
  select points_awarded, solve_rank, bonus_points, base_awarded into v_n, v_rank, v_bonus, v_basea from ctf_solves where team_id = c_b and challenge_id = ch_a;
  perform pg_temp.ok(v_n = 92 and v_rank = 2 and v_bonus = 0 and v_basea = 92, 'solve kedua: poin turun 8% (100 jadi 92), tanpa First Blood');
  perform pg_temp.ok(pg_temp.score(c_a) = 470, 'poin tim A tidak berubah saat tim B solve (dikunci saat solve)');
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
  perform pg_temp.ok(pg_temp.score(c_a) = 470, 'mengubah poin tidak mengubah skor yang sudah diberikan');
  perform pg_temp.ok(not exists (select 1 from audit_log where payload::text ilike '%FLAG{%'), 'audit_log tidak memuat nilai flag');

  -- ---- flag tak terbaca peserta ----
  perform pg_temp.as_user(c_a);
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.ctf_challenge_flags$q$, 'permission denied for table ctf_challenge_flags');
  perform pg_temp.expect_err($q$select * from public.ctf_challenges$q$, 'permission denied for table ctf_challenges');
  perform pg_temp.expect_err($q$select * from public.ctf_solves$q$, 'permission denied for table ctf_solves');
  perform pg_temp.expect_err($q$select * from public.ctf_challenge_requires$q$, 'permission denied for table ctf_challenge_requires');
  perform pg_temp.expect_err($q$insert into public.ctf_solves (team_id, challenge_id, points_awarded) values (null, null, 1000)$q$, 'permission denied for table ctf_solves');
  reset role;

  -- ---- koreksi skor ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, -50, 'uji')$q$, c_a), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, -50, 'a')$q$, c_a), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_adjust_score(%L, 0, 'tanpa selisih')$q$, c_a), 'invalid_input');
  perform pg_temp.ok(public.admin_ctf_adjust_score(c_a, -50, 'melanggar aturan hint') = 420, 'koreksi -50: skor sesudah 420');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_score_adjusted' and actor_id = v_admin
                             and (payload->>'before')::int = 470 and (payload->>'after')::int = 420
                             and payload->>'reason' = 'melanggar aturan hint'), 'koreksi tercatat: siapa, sebelum/sesudah, alasan');

  -- ---- pengumuman ----
  perform public.admin_ctf_post_announcement('Fase Main dimulai');
  perform pg_temp.as_user(c_b);
  perform pg_temp.ok(public.ctf_list_announcements()->0->>'body' = 'Fase Main dimulai', 'tim membaca pengumuman terbaru');

  -- ---- waktu habis otomatis ----
  update ctf_event set started_at = now() - make_interval(mins => (select coalesce(sum(duration_min), 0)::int + 1 from ctf_phases)) - make_interval(secs => total_paused_sec) where id;  -- total durasi fase + 1 menit (tidak mengandaikan 180)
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
  perform pg_temp.ok(jsonb_array_length(r->'solves') = 3 + v_sol0 and jsonb_array_length(r->'adjustments') >= 1, 'hasil: solve dan koreksi untuk ekspor');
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

  -- ================= sistem permainan v2: skor dinamis, soal berantai, layar publik + beku =================
  perform pg_temp.ok(public.ctf_dynamic_points(100, 'easy', 0) = 100 and public.ctf_dynamic_points(100, 'easy', 2) = 84
                     and public.ctf_dynamic_points(300, 'medium', 10) = 150 and public.ctf_dynamic_points(1000, 'final', 9) = 1000,
                     'rumus poin: turun 8% per solve, lantai 50%, final tidak turun');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_scoring('{"decay_pct":101,"floor_pct":50,"first_blood_pct":20}'::jsonb)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_scoring('{"decay_pct":8}'::jsonb)$q$, 'invalid_input');
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_ctf_save_scoring('{"decay_pct":10,"floor_pct":40,"first_blood_pct":0}'::jsonb)$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_set_freeze(true)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_set_freeze(true)$q$, 'invalid_state_transition');  -- belum mulai
  r := public.admin_ctf_save_scoring('{"decay_pct":10,"floor_pct":40,"first_blood_pct":0}'::jsonb);
  perform pg_temp.ok((r->'scoring'->>'decay_pct')::int = 10 and public.ctf_dynamic_points(100, 'easy', 2) = 80
                     and exists (select 1 from audit_log where action = 'ctf_scoring_saved' and actor_id = v_admin),
                     'parameter skor bisa diubah saat setup dan tercatat di audit_log');
  perform public.admin_ctf_save_scoring('{"decay_pct":8,"floor_pct":50,"first_blood_pct":20}'::jsonb);

  -- challenge uji: d1 -> d2 (berantai), d3 final, dx draft sebagai prasyarat, d4 butuh dx
  d1 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Dinamis Satu', 'category', 'logic', 'difficulty', 'easy', 'points', 100,
                                                           'flags', jsonb_build_array('D1')));
  d2 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Dinamis Dua', 'category', 'crypto', 'difficulty', 'medium', 'points', 300,
                                                           'flags', jsonb_build_array('D2'), 'requires', jsonb_build_array(d1)));
  d3 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Final Uji', 'category', 'final', 'difficulty', 'final', 'points', 1000,
                                                           'flags', jsonb_build_array('D3')));
  dx := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Prasyarat Draft', 'category', 'logic', 'difficulty', 'easy', 'points', 100,
                                                           'flags', jsonb_build_array('DX')));
  d4 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Butuh Draft', 'category', 'logic', 'difficulty', 'normal', 'points', 200,
                                                           'flags', jsonb_build_array('D4'), 'requires', jsonb_build_array(dx)));
  perform public.admin_ctf_set_status(d1, 'published');
  perform public.admin_ctf_set_status(d2, 'published');
  perform public.admin_ctf_set_status(d3, 'published');
  perform public.admin_ctf_set_status(d4, 'published');
  perform pg_temp.ok((select count(*) from ctf_challenge_requires where challenge_id = d2 and requires_id = d1) = 1, 'prasyarat tersimpan lewat builder');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object('id', %L, 'title', 'Dinamis Satu', 'category', 'logic',
    'difficulty', 'easy', 'points', 100, 'requires', jsonb_build_array(%L)))$q$, d1, d1), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object('id', %L, 'title', 'Dinamis Satu', 'category', 'logic',
    'difficulty', 'easy', 'points', 100, 'requires', jsonb_build_array('00000000-0000-4000-8000-00000000dead')))$q$, d1), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object('id', %L, 'title', 'Dinamis Satu', 'category', 'logic',
    'difficulty', 'easy', 'points', 100, 'requires', jsonb_build_array(%L), 'reason', 'uji siklus'))$q$, d1, d2), 'requires_cycle');
  perform pg_temp.ok((select count(*) from ctf_challenge_requires where challenge_id = d2) = 1, 'siklus dan masukan salah ditolak tanpa mengubah prasyarat');

  r := public.admin_ctf_set_state('start');
  perform pg_temp.ok(r->>'state' = 'open' and not (r->>'frozen')::boolean, 'start lagi untuk uji v2');

  -- rantai: d2 terkunci sampai d1 di-solve; prasyarat draft diabaikan
  perform pg_temp.as_user(c_a);
  r := public.ctf_list_challenges();
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(r) e where e->>'id' = d2::text) = 'locked'
                     and (select e->>'lock_reason' from jsonb_array_elements(r) e where e->>'id' = d2::text) = 'chain'
                     and (select e->'requires'->0->>'title' from jsonb_array_elements(r) e where e->>'id' = d2::text) = 'Dinamis Satu',
                     'soal berantai terkunci (alasan chain) dan menyebut prasyaratnya');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(r) e where e->>'id' = d4::text) = 'available', 'prasyarat berstatus draft diabaikan: soal terbuka');
  perform pg_temp.expect_err(format($q$select public.ctf_get_challenge(%L)$q$, d2), 'challenge_locked');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'D2')$q$, d2), 'challenge_locked');
  perform pg_temp.expect_err(format($q$select public.ctf_unlock_hint(%L, 1)$q$, d2), 'challenge_locked');

  -- First Blood, poin turun, final tidak turun
  r := public.ctf_submit_flag(d1, 'D1');
  perform pg_temp.ok((r->>'points_awarded')::int = 120 and (r->>'first_blood')::boolean, 'tim A: First Blood d1 (100 + 20)');
  perform pg_temp.ok((select e->>'status' from jsonb_array_elements(public.ctf_list_challenges()) e where e->>'id' = d2::text) = 'available',
                     'prasyarat selesai: soal berantai terbuka');
  r := public.ctf_get_challenge(d2);
  perform pg_temp.ok(r->'requires'->0->>'title' = 'Dinamis Satu' and (r->'requires'->0->>'solved')::boolean, 'detail menampilkan prasyarat yang sudah selesai');
  perform pg_temp.ok((public.ctf_get_challenge(d1)->'unlocks'->0->>'title') = 'Dinamis Dua', 'detail menampilkan soal yang dibuka olehnya');
  r := public.ctf_submit_flag(d2, 'D2');
  perform pg_temp.ok((r->>'points_awarded')::int = 360 and (r->>'bonus_points')::int = 60, 'tim A: d2 First Blood (300 + 60)');
  r := public.ctf_submit_flag(d3, 'D3');
  perform pg_temp.ok((r->>'points_awarded')::int = 1200, 'final: poin tetap 1000 + First Blood 200');
  perform pg_temp.as_user(c_b);
  r := public.ctf_submit_flag(d1, 'D1');
  perform pg_temp.ok((r->>'points_awarded')::int = 92 and not (r->>'first_blood')::boolean and (r->>'solve_rank')::int = 2,
                     'tim B: solve kedua d1 turun jadi 92 tanpa First Blood');
  r := public.ctf_submit_flag(d3, 'D3');
  perform pg_temp.ok((r->>'points_awarded')::int = 1000 and (r->>'bonus_points')::int = 0, 'tim B: final tetap 1000');
  r := public.ctf_list_challenges();
  perform pg_temp.ok((select (e->>'solve_count')::int from jsonb_array_elements(r) e where e->>'id' = d1::text) = 2
                     and (select (e->>'points_now')::int from jsonb_array_elements(r) e where e->>'id' = d1::text) = 84
                     and (select (e->>'points_now')::int from jsonb_array_elements(r) e where e->>'id' = d3::text) = 1000,
                     'daftar memuat solve_count dan points_now (poin untuk solve berikutnya)');
  perform pg_temp.ok(pg_temp.score(c_a) = 1680 and pg_temp.score(c_b) = 1092, 'skor: A = 120+360+1200, B = 92+1000');

  -- aksi admin yang berbahaya saat berjalan
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_save_scoring('{"decay_pct":10,"floor_pct":40,"first_blood_pct":0}'::jsonb)$q$, 'ctf_locked');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object('id', %L, 'title', 'Dinamis Dua', 'category', 'crypto',
    'difficulty', 'medium', 'points', 300, 'requires', '[]'::jsonb))$q$, d2), 'reason_required');

  -- layar publik (display): hanya baca
  perform pg_temp.as_user(c_disp);
  perform pg_temp.ok((public.ctf_get_state()->>'state') = 'open' and public.ctf_get_state()->'me' is null, 'display membaca jam tanpa ringkasan tim');
  perform pg_temp.ok(jsonb_array_length(public.ctf_leaderboard()) >= 2 and jsonb_array_length(public.ctf_activity(10)) = 5
                     and public.ctf_list_announcements() is not null, 'display membaca papan skor dan feed');
  perform pg_temp.expect_err(format($q$select public.ctf_submit_flag(%L, 'D4')$q$, d4), 'forbidden');
  perform pg_temp.expect_err($q$select public.ctf_list_challenges()$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_set_freeze(true)$q$, 'forbidden');
  perform pg_temp.expect_err($q$select public.admin_ctf_results()$q$, 'forbidden');

  -- bekukan papan skor: publik beku, admin langsung, skor tim sendiri langsung
  perform pg_temp.as_user(v_admin);
  r := public.admin_ctf_set_freeze(true);
  perform pg_temp.ok((r->>'frozen')::boolean and exists (select 1 from audit_log where action = 'ctf_scoreboard_freeze' and actor_id = v_admin
                                                         and (payload->>'frozen')::boolean), 'beku: aktif dan tercatat di audit_log');
  perform pg_temp.as_user(c_a);
  perform public.ctf_submit_flag(d4, 'D4');
  update ctf_solves set solved_at = now() + interval '1 minute' where team_id = c_a and challenge_id = d4;  -- solve sesudah beku
  perform pg_temp.ok(pg_temp.score(c_a) = 1920, 'tim A solve d4 (200 + 40): skor langsung 1920');
  perform pg_temp.ok((public.ctf_get_state()->'me'->>'score')::int = 1920 and (public.ctf_get_state()->>'frozen')::boolean,
                     'beku: skor tim sendiri tetap langsung dan jam menandai beku');
  perform pg_temp.ok((select (e->>'score')::int from jsonb_array_elements(public.ctf_leaderboard()) e where e->>'team_id' = c_a::text) = 1680,
                     'beku: papan skor yang dilihat tim memakai data saat beku (1680)');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.ctf_activity(20)) e where e->>'challenge_id' = d4::text), 'beku: feed tim tidak memuat solve baru');
  perform pg_temp.as_user(c_disp);
  perform pg_temp.ok((select (e->>'score')::int from jsonb_array_elements(public.ctf_leaderboard()) e where e->>'team_id' = c_a::text) = 1680,
                     'beku: layar display juga melihat data saat beku');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.ok((select (e->>'score')::int from jsonb_array_elements(public.ctf_leaderboard()) e where e->>'team_id' = c_a::text) = 1920
                     and exists (select 1 from jsonb_array_elements(public.ctf_activity(20)) e where e->>'challenge_id' = d4::text),
                     'beku: admin tetap melihat data langsung (papan skor dan feed)');
  perform pg_temp.ok(((public.admin_ctf_results()->'leaderboard')->0->>'score')::int = 1920, 'hasil akhir admin memakai data langsung');
  r := public.admin_ctf_set_freeze(false);
  perform pg_temp.ok(not (r->>'frozen')::boolean, 'buka beku');
  perform pg_temp.as_user(c_b);
  perform pg_temp.ok((select (e->>'score')::int from jsonb_array_elements(public.ctf_leaderboard()) e where e->>'team_id' = c_a::text) = 1920
                     and exists (select 1 from jsonb_array_elements(public.ctf_activity(20)) e where e->>'challenge_id' = d4::text and (e->>'first_blood')::boolean),
                     'buka beku: papan skor dan feed (First Blood d4) tampil lagi');

  -- duplikat menyalin prasyarat; impor kolom prasyarat (judul)
  perform pg_temp.as_user(v_admin);
  ch_dup := public.admin_ctf_duplicate(d2);
  perform pg_temp.ok((select requires_id from ctf_challenge_requires where challenge_id = ch_dup) = d1, 'duplikat: prasyarat ikut tersalin');
  r := public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title', 'Impor R1', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'flags', jsonb_build_array('R1')),
    jsonb_build_object('title', 'Impor R2', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'flags', jsonb_build_array('R2'),
                       'requires_titles', jsonb_build_array('  impor   r1 ', 'Dinamis Satu'))), true);
  perform pg_temp.ok((select count(*) from ctf_challenge_requires q join ctf_challenges c on c.id = q.challenge_id where c.title = 'Impor R2') = 2
                     and (r->>'created')::int = 2, 'impor: judul prasyarat (berkas dan yang sudah ada) diselesaikan');
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title', 'Impor R3', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'flags', jsonb_build_array('R3'),
                       'requires_titles', jsonb_build_array('Judul Tak Ada'))), false)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title', 'Impor S1', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'flags', jsonb_build_array('S1'), 'requires_titles', jsonb_build_array('Impor S2')),
    jsonb_build_object('title', 'Impor S2', 'category', 'logic', 'difficulty', 'easy', 'points', 100, 'flags', jsonb_build_array('S2'), 'requires_titles', jsonb_build_array('Impor S1'))), false)$q$, 'requires_cycle');
  perform pg_temp.ok(not exists (select 1 from ctf_challenges where title in ('Impor R3', 'Impor S1', 'Impor S2')), 'impor berprasyarat salah: dibatalkan seluruhnya');

  -- reset membersihkan beku
  perform public.admin_ctf_set_freeze(true);
  perform public.admin_ctf_set_state('end');
  perform public.admin_ctf_reset();
  perform pg_temp.ok((select scoreboard_frozen_at from ctf_event where id) is null and (public.ctf_get_state()->>'state') = 'setup', 'reset: beku dibersihkan');
  perform pg_temp.ok(exists (select 1 from ctf_challenge_requires where challenge_id = d2), 'reset: prasyarat tetap ada');


  -- ================= tipe soal terminal =================
  perform pg_temp.as_user(v_admin);
  v_term := jsonb_build_object('intro', 'Selamat datang', 'start_dir', '/home/ctf',
    'allowed', jsonb_build_array('ls','cat','cd','pwd','grep','head','tail','wc','echo','base64','find','tr','sort','uniq','rev','whoami','hostname','help'),
    'files', jsonb_build_array(
      jsonb_build_object('path', '/home/ctf/catatan.txt', 'content', E'Petunjuk: lihat folder tersembunyi.\nbaris dua\nbaris tiga'),
      jsonb_build_object('path', '/home/ctf/.rahasia/pesan.b64', 'content', 'RkxBR3tURVJNSU5BTF9PS30='),
      jsonb_build_object('path', '/home/ctf/log/akses.log', 'content', E'10:01 user login\n10:02 admin login\n10:03 user logout\n10:04 admin download\n10:05 user login'),
      jsonb_build_object('path', '/var/kosong/', 'is_dir', true)),
    'scripts', jsonb_build_array(jsonb_build_object('line', 'nmap  target', 'output', E'22/tcp open ssh\n80/tcp open http', 'cue', 'Pindai port target'),
                                 jsonb_build_object('line', './rahasia', 'output', 'tidak ada cue')));
  tm := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Uji Terminal', 'category', 'crypto', 'difficulty', 'easy', 'points', 100,
                                                          'kind', 'terminal', 'flags', jsonb_build_array('FLAG{TERMINAL_OK}'), 'terminal', v_term));
  tm2 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Uji Terminal Terbatas', 'category', 'crypto', 'difficulty', 'easy', 'points', 100,
                                                           'kind', 'terminal', 'flags', jsonb_build_array('FLAG{T2}'),
                                                           'terminal', jsonb_build_object('allowed', jsonb_build_array('ls', 'cat'),
                                                             'files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/a.txt', 'content', 'halo')))));
  perform public.admin_ctf_set_status(tm, 'published');
  perform public.admin_ctf_set_status(tm2, 'published');

  -- penerjemah: tiap perintah bawaan, pipe, perintah skrip
  perform pg_temp.ok(pg_temp.adm(tm, 'pwd') = '/home/ctf', 'terminal: pwd di folder awal');
  perform pg_temp.ok(pg_temp.adm(tm, 'ls') = E'catatan.txt\nlog', 'terminal: ls menyembunyikan file tersembunyi');
  perform pg_temp.ok(pg_temp.adm(tm, 'ls -a') = E'.rahasia\ncatatan.txt\nlog', 'terminal: ls -a menampilkan file tersembunyi');
  perform pg_temp.ok(pg_temp.adm(tm, 'ls -la') like 'drwxr-xr-x ctf ctf   4096 .rahasia%', 'terminal: ls -la format panjang');
  perform pg_temp.ok(pg_temp.adm(tm, 'ls /var') = 'kosong' and pg_temp.adm(tm, 'ls /var/kosong') = '', 'terminal: folder kosong dan path absolut');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat catatan.txt') = E'Petunjuk: lihat folder tersembunyi.\nbaris dua\nbaris tiga', 'terminal: cat');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat .rahasia/pesan.b64 | base64 -d') = 'FLAG{TERMINAL_OK}', 'terminal: cat | base64 -d menghasilkan flag');
  perform pg_temp.ok(pg_temp.adm(tm, 'echo ZmxhZw== | base64 -d') = 'flag' and pg_temp.adm(tm, 'echo flag | base64') = 'ZmxhZw==', 'terminal: base64 encode dan decode lewat pipe');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat log/akses.log | grep admin | wc -l') = '2', 'terminal: pipe tiga tahap');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep -n login log/akses.log') = E'1:10:01 user login\n2:10:02 admin login\n5:10:05 user login', 'terminal: grep -n');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep -c login log/akses.log') = '3' and pg_temp.adm(tm, 'grep -vc login log/akses.log') = '2', 'terminal: grep -c dan -v');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep -i ADMIN log/akses.log') = E'10:02 admin login\n10:04 admin download', 'terminal: grep -i');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep -rn admin .') = E'./log/akses.log:2:10:02 admin login\n./log/akses.log:4:10:04 admin download', 'terminal: grep -r memberi nama file');
  perform pg_temp.ok(pg_temp.adm(tm, 'find . -name *.log') = './log/akses.log' and pg_temp.adm(tm, 'find /var -type d') = E'/var\n/var/kosong', 'terminal: find -name dan -type');
  perform pg_temp.ok(pg_temp.adm(tm, 'head -n 2 catatan.txt') = E'Petunjuk: lihat folder tersembunyi.\nbaris dua' and pg_temp.adm(tm, 'tail -1 catatan.txt') = 'baris tiga', 'terminal: head dan tail');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat catatan.txt | wc') = '3 8 56', 'terminal: wc tanpa opsi');
  perform pg_temp.ok(pg_temp.adm(tm, 'echo halo dunia | rev') = 'ainud olah', 'terminal: echo dan rev');
  perform pg_temp.ok(pg_temp.adm(tm, 'echo hello | tr a-z N-ZA-M') = 'URYYB' and pg_temp.adm(tm, 'echo hello | tr -d l') = 'heo', 'terminal: tr dengan rentang dan -d');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat log/akses.log | sort -r | uniq -c') like '      1 10:05 user login%', 'terminal: sort -r dan uniq -c');
  perform pg_temp.ok(pg_temp.adm(tm, 'whoami') = 'ctf' and pg_temp.adm(tm, 'hostname') = 'target', 'terminal: whoami dan hostname');
  perform pg_temp.ok(pg_temp.adm(tm, 'nmap target') = E'22/tcp open ssh\n80/tcp open http', 'terminal: perintah skrip (spasi dirapikan)');
  perform pg_temp.ok(pg_temp.adm(tm, './rahasia') = 'tidak ada cue', 'terminal: perintah skrip tanpa cue tetap jalan');
  perform pg_temp.ok((public.admin_ctf_terminal_exec(tm, '/home/ctf', pg_temp.pl('cd log'), 'cd log'))->>'cwd' = '/home/ctf/log'
                     and (public.admin_ctf_terminal_exec(tm, '/home/ctf/log', pg_temp.pl('cd ..'), 'cd ..'))->>'cwd' = '/home/ctf'
                     and (public.admin_ctf_terminal_exec(tm, '/home/ctf/log', pg_temp.pl('cd ~'), 'cd ~'))->>'cwd' = '/home/ctf', 'terminal: cd (relatif, .., ~)');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat akses.log', '/home/ctf/log') like '10:01 user login%', 'terminal: path relatif terhadap cwd');
  -- galat dan batas
  perform pg_temp.ok(pg_temp.adm(tm, 'cat /etc/passwd') = 'cat: /etc/passwd: No such file or directory', 'terminal: file tak ada');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat log') = 'cat: log: Is a directory' and pg_temp.adm(tm, 'cd catatan.txt') like '%Not a directory', 'terminal: folder/file salah jenis');
  perform pg_temp.ok(pg_temp.adm(tm, 'echo KVMQZTZ | tr A-Z Z-A') like 'tr: range-endpoints of ''Z-A'' are in reverse collation order'
                     and pg_temp.adm(tm, 'echo KVMQZTZ | tr -d Z-A') like 'tr: range-endpoints of ''Z-A''%', 'terminal: tr menolak rentang terbalik seperti tr sungguhan');
  perform pg_temp.ok(pg_temp.adm(tm, 'echo KVMQZTZ | tr A-Z ZYXWVUTSRQPONMLKJIHGFEDCBA') = 'PENJAGA', 'terminal: Atbash dengan himpunan penuh');
  perform pg_temp.ok(pg_temp.adm(tm, 'cd /nowhere') like '%No such file or directory' and (public.admin_ctf_terminal_exec(tm, '/home/ctf', pg_temp.pl('cd /nowhere'), 'cd /nowhere'))->>'cwd' = '/home/ctf', 'terminal: cd ke tempat tak ada tidak mengubah cwd');
  perform pg_temp.ok(pg_temp.adm(tm, 'cat ../../../../etc') like '%No such file%' and pg_temp.adm(tm, 'ls ../../..') like E'home%', 'terminal: .. tidak keluar dari akar');
  perform pg_temp.ok(pg_temp.adm(tm, 'curl x') = 'bash: curl: command not found' and pg_temp.adm(tm2, 'grep a a.txt', '/home/ctf') = 'bash: grep: command not found', 'terminal: perintah tak dikenal/tak diizinkan');
  perform pg_temp.ok(pg_temp.adm(tm2, 'cat a.txt') = 'halo' and pg_temp.adm(tm2, 'help') like 'bash: help%', 'terminal: soal dengan perintah terbatas');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep ( catatan.txt') = 'grep: pola regex tidak valid', 'terminal: regex tak valid dijawab ramah');
  perform pg_temp.ok(pg_temp.adm(tm, 'tr a-z A-Z') like 'tr: tidak ada input%' and pg_temp.adm(tm, 'grep halo') like 'Usage: grep%', 'terminal: perintah tanpa input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', '[]'::jsonb, '')$q$, tm), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', pg_temp.pl('cat a | cat | cat | cat | cat | cat'), '')$q$, tm), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', jsonb_build_array(jsonb_build_object('argv', jsonb_build_array(repeat('x', 121)))), '')$q$, tm), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', jsonb_build_array(jsonb_build_object('argv', jsonb_build_array(1))), '')$q$, tm), 'invalid_input');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', '[{"argv":["ls"]}]'::jsonb, '')$q$, ch_a), 'challenge_not_found');
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_terminal_exec(%L, '/', '[{"argv":["ls"]}]'::jsonb, '')$q$, tm), 'forbidden');
  perform pg_temp.as_user(v_admin);

  -- validasi saat menyimpan
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal'))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/a/../b', 'content', 'x')))))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('allowed', jsonb_build_array('rm'))))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/a', 'content', 'x'), jsonb_build_object('path', '/a/b', 'content', 'y')))))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/a', 'content', repeat('x', 4001))))))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('scripts', jsonb_build_array(jsonb_build_object('line', 'a', 'output', 'x'), jsonb_build_object('line', ' a ', 'output', 'y')))))$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_save_challenge(jsonb_build_object('title', 'T', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
    'terminal', jsonb_build_object('user', 'Root!')))$q$, 'invalid_input');
  perform pg_temp.ok(not exists (select 1 from ctf_challenges where title = 'T'), 'simpan terminal yang salah tidak meninggalkan challenge');

  -- bentuk tersimpan: bagian publik di config, rahasia di tabel; admin bisa membaca snapshot
  r := public.admin_ctf_get_challenge(tm);
  perform pg_temp.ok(r->'terminal'->>'start_dir' = '/home/ctf' and jsonb_array_length(r->'terminal'->'files') >= 8 and jsonb_array_length(r->'terminal'->'scripts') = 2,
                     'admin membaca definisi terminal (folder induk dilengkapi)');
  perform pg_temp.ok((select count(*) from ctf_terminal_files where challenge_id = tm and path in ('/', '/home', '/home/ctf', '/var', '/var/kosong') and is_dir) = 5,
                     'folder induk dan folder awal dibuat otomatis');
  perform pg_temp.ok((select config->'terminal'->'cue'->0->>'cmd' from ctf_challenges where id = tm) = 'nmap target', 'cue skrip masuk config publik (spasi dirapikan)');
  v_n := (select count(*) from ctf_terminal_scripts where challenge_id = tm);
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', tm, 'title', 'Uji Terminal', 'category', 'crypto', 'difficulty', 'easy', 'points', 100, 'kind', 'terminal', 'terminal', v_term));
  perform pg_temp.ok((select count(*) from ctf_terminal_scripts where challenge_id = tm) = v_n, 'simpan ulang yang sama: isi tidak berubah');

  -- duplikat dan impor
  tm_dup := public.admin_ctf_duplicate(tm);
  perform pg_temp.ok((select count(*) from ctf_terminal_files where challenge_id = tm_dup) = (select count(*) from ctf_terminal_files where challenge_id = tm)
                     and (select count(*) from ctf_terminal_scripts where challenge_id = tm_dup) = 2 and pg_temp.adm(tm_dup, 'cat catatan.txt') like 'Petunjuk%',
                     'duplikat soal terminal menyalin file dan skrip');
  r := public.admin_ctf_import_challenges(jsonb_build_array(
    jsonb_build_object('title', 'Impor Terminal', 'category', 'crypto', 'difficulty', 'easy', 'points', 100, 'kind', 'terminal', 'flags', jsonb_build_array('FLAG{I}'),
                       'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/x.txt', 'content', 'isi impor'))))), true);
  perform pg_temp.ok((r->>'created')::int = 1 and pg_temp.adm((select id from ctf_challenges where title = 'Impor Terminal'), 'cat x.txt') = 'isi impor', 'impor soal terminal');
  -- ubah kind ke non-terminal membersihkan data
  tm3 := public.admin_ctf_save_challenge(jsonb_build_object('title', 'Berubah Jenis', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'terminal',
                                                           'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/a', 'content', 'x')))));
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', tm3, 'title', 'Berubah Jenis', 'category', 'crypto', 'difficulty', 'easy', 'points', 1, 'kind', 'text'));
  perform pg_temp.ok(not exists (select 1 from ctf_terminal_files where challenge_id = tm3) and (select config from ctf_challenges where id = tm3) = '{}'::jsonb,
                     'ubah ke tipe lain membersihkan file dan config terminal');

  -- gerbang tim: belum mulai
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/home/ctf', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm), 'ctf_not_started');
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_set_state('start');
  perform pg_temp.as_user(c_a);
  r := public.ctf_get_challenge(tm);
  perform pg_temp.ok(r->>'kind' = 'terminal' and r->'config'->'terminal'->>'intro' = 'Selamat datang' and r->'config'->'terminal'->'allowed' ? 'grep'
                     and r->'config'->'terminal'->'cue'->0->>'desc' = 'Pindai port target', 'tim melihat intro, perintah boleh, dan cue skrip');
  perform pg_temp.ok(not (r::text ilike '%TERMINAL_OK%') and not (r::text ilike '%baris dua%') and not (r::text ilike '%22/tcp%') and not (r::text ilike '%RkxBR3%') and not (r::text ilike '%tidak ada cue%'),
                     'isi file dan output skrip TIDAK ada di detail challenge');
  perform pg_temp.ok(pg_temp.tm(tm, 'ls -a') = E'.rahasia\ncatatan.txt\nlog', 'tim menjalankan perintah');
  perform pg_temp.ok(pg_temp.tm(tm, 'cat .rahasia/pesan.b64 | base64 -d') = 'FLAG{TERMINAL_OK}', 'tim menemukan flag lewat pipe');
  r := public.ctf_submit_flag(tm, 'FLAG{TERMINAL_OK}');
  perform pg_temp.ok(r->>'result' = 'correct', 'flag dari terminal diterima ctf_submit_flag');
  perform pg_temp.ok((select count(*) from ctf_terminal_log where team_id = c_a and challenge_id = tm) = 2
                     and (select count(*) from ctf_terminal_log where team_id = c_a and challenge_id = tm and ok) = 2, 'perintah tim dicatat di ctf_terminal_log');
  perform pg_temp.tm(tm, 'curl x');
  perform pg_temp.ok((select not ok from ctf_terminal_log where team_id = c_a and challenge_id = tm order by id desc limit 1), 'perintah tak dikenal dicatat tidak ok');
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, ch_a), 'challenge_not_found');  -- bukan soal terminal
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm_dup), 'challenge_not_found');  -- masih draft
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.ctf_terminal_files$q$, 'permission denied for table ctf_terminal_files');
  perform pg_temp.expect_err($q$select * from public.ctf_terminal_scripts$q$, 'permission denied for table ctf_terminal_scripts');
  perform pg_temp.expect_err($q$select * from public.ctf_terminal_log$q$, 'permission denied for table ctf_terminal_log');
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_run(%L, '/', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm), 'permission denied for function ctf_terminal_run');
  reset role;
  -- laju: 30 perintah per 20 dtk per tim dan soal
  delete from ctf_terminal_log where team_id = c_a;
  insert into ctf_terminal_log (team_id, challenge_id, line, ok) select c_a, tm, 'ls', true from generate_series(1, 30);
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/home/ctf', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm), 'rate_limited');
  perform pg_temp.ok(pg_temp.tm(tm2, 'ls') = 'a.txt', 'laju dihitung per soal (soal lain tetap bisa)');
  delete from ctf_terminal_log where team_id = c_a;
  -- jeda dan peran lain
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_set_state('pause');
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/home/ctf', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm), 'ctf_paused');
  perform pg_temp.as_user(c_disp);
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/home/ctf', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform public.admin_ctf_set_state('resume');
  -- soal terminal berantai: terkunci sampai prasyarat selesai
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', tm2, 'title', 'Uji Terminal Terbatas', 'category', 'crypto', 'difficulty', 'easy', 'points', 100,
                                                            'kind', 'terminal', 'requires', jsonb_build_array(d4), 'reason', 'uji'));
  perform pg_temp.as_user(c_b);
  perform pg_temp.expect_err(format($q$select public.ctf_terminal_exec(%L, '/home/ctf', '[{"argv":["ls"]}]'::jsonb, 'ls')$q$, tm2), 'challenge_locked');
  -- mengubah isi terminal setelah mulai butuh alasan; log terlihat admin
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_save_challenge(jsonb_build_object('id', %L, 'title', 'Uji Terminal', 'category', 'crypto', 'difficulty', 'easy',
    'points', 100, 'kind', 'terminal', 'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/baru.txt', 'content', 'x')))))$q$, tm), 'reason_required');
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', tm, 'title', 'Uji Terminal', 'category', 'crypto', 'difficulty', 'easy', 'points', 100, 'kind', 'terminal',
    'terminal', jsonb_build_object('files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/baru.txt', 'content', 'x'))), 'reason', 'perbaiki soal'));
  perform pg_temp.ok(pg_temp.adm(tm, 'cat baru.txt') = 'x' and exists (select 1 from audit_log where action = 'ctf_challenge_saved' and payload->>'challenge_id' = tm::text
                     and payload->'changed' ? 'terminal' and payload->>'reason' = 'perbaiki soal'), 'ubah isi terminal setelah mulai: butuh alasan dan tercatat');
  perform pg_temp.ok(jsonb_array_length(public.admin_ctf_terminal_log(10)) >= 0, 'admin membaca log terminal');
  -- batas output
  perform public.admin_ctf_save_challenge(jsonb_build_object('id', tm, 'title', 'Uji Terminal', 'category', 'crypto', 'difficulty', 'easy', 'points', 100, 'kind', 'terminal',
    'terminal', jsonb_build_object('allowed', jsonb_build_array('cat', 'head', 'ls'),
      'files', jsonb_build_array(jsonb_build_object('path', '/home/ctf/panjang.txt', 'content', repeat('a', 4000)),
                                 jsonb_build_object('path', '/home/ctf/baris.txt', 'content', (select string_agg('b', E'\n') from generate_series(1, 300))))), 'reason', 'uji batas'));
  r := public.admin_ctf_terminal_exec(tm, '/home/ctf', pg_temp.pl('cat panjang.txt'), 'cat panjang.txt');
  perform pg_temp.ok((r->>'truncated')::boolean and char_length(r->>'output') < 3100 and r->>'output' like '%output dipotong)', 'output dipotong di 3000 huruf');
  r := public.admin_ctf_terminal_exec(tm, '/home/ctf', pg_temp.pl('cat baris.txt'), 'cat baris.txt');
  perform pg_temp.ok((r->>'truncated')::boolean and array_length(string_to_array(r->>'output', E'\n'), 1) = 201, 'output dipotong di 200 baris');
  perform pg_temp.ok(pg_temp.adm(tm, 'grep a panjang.txt') like 'bash:%', 'perintah di luar daftar baru ditolak setelah daftar diubah');
  -- reset membersihkan log terminal
  perform public.admin_ctf_set_state('end');
  perform public.admin_ctf_reset();
  perform pg_temp.ok(not exists (select 1 from ctf_terminal_log), 'reset: log terminal dibersihkan');
  perform pg_temp.ok(exists (select 1 from ctf_terminal_files where challenge_id = tm), 'reset: file terminal tetap ada');

  -- ================= hapus soal =================
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_delete_challenge(%L)$q$, tm_dup), 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_ctf_delete_challenge(null)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_ctf_delete_challenge('00000000-0000-4000-8000-00000000dead')$q$, 'challenge_not_found');
  -- soal yang sudah dikerjakan tidak boleh dihapus (solve, submission, hint dibuka, perintah terminal)
  insert into ctf_solves (team_id, challenge_id, points_awarded) values (c_a, ch_a, 100);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_delete_challenge(%L)$q$, ch_a), 'challenge_in_use');
  insert into ctf_submissions (team_id, challenge_id, answer, is_correct) values (c_b, ch_b, 'x', false);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_delete_challenge(%L)$q$, ch_b), 'challenge_in_use');
  insert into ctf_terminal_log (team_id, challenge_id, line, ok) values (c_a, tm2, 'ls', true);
  perform pg_temp.expect_err(format($q$select public.admin_ctf_delete_challenge(%L)$q$, tm2), 'challenge_in_use');
  perform pg_temp.ok(exists (select 1 from ctf_challenges where id in (ch_a, ch_b, tm2)) and (select count(*) from ctf_challenges where id in (ch_a, ch_b, tm2)) = 3,
                     'hapus ditolak: soal yang sudah dikerjakan tetap ada');
  -- soal tanpa jejak: terhapus bersama flag, hint, file terminal; prasyarat pada soal lain ikut hilang
  perform pg_temp.ok((select count(*) from ctf_terminal_files where challenge_id = tm_dup) > 0, 'soal terminal duplikat punya file sebelum dihapus');
  r := public.admin_ctf_delete_challenge(tm_dup);
  perform pg_temp.ok(r->>'title' like 'Uji Terminal%' and not exists (select 1 from ctf_challenges where id = tm_dup)
                     and not exists (select 1 from ctf_terminal_files where challenge_id = tm_dup)
                     and not exists (select 1 from ctf_terminal_scripts where challenge_id = tm_dup)
                     and not exists (select 1 from ctf_challenge_flags where challenge_id = tm_dup), 'hapus: soal, flag, dan file terminal terhapus');
  perform pg_temp.ok(exists (select 1 from audit_log where action = 'ctf_challenge_deleted' and actor_id = v_admin and payload->>'challenge_id' = tm_dup::text
                             and (payload->>'dependents')::int = 0) and not (select payload::text from audit_log where action = 'ctf_challenge_deleted' order by id desc limit 1) ilike '%FLAG{%',
                     'hapus tercatat di audit_log tanpa nilai flag');
  perform pg_temp.ok(exists (select 1 from ctf_challenge_requires where challenge_id = d2 and requires_id = d1), 'd2 punya prasyarat d1 sebelum d1 dihapus');
  r := public.admin_ctf_delete_challenge(d1);
  perform pg_temp.ok(r->'dependents' @> '["Dinamis Dua"]'::jsonb and (r->'dependents')->>0 is not null, 'hapus melaporkan soal yang kehilangan prasyarat');
  perform pg_temp.ok(not exists (select 1 from ctf_challenge_requires where requires_id = d1 or challenge_id = d1) and exists (select 1 from ctf_challenges where id = d2),
                     'prasyarat ke soal terhapus ikut hilang, soal pemakainya tetap ada');
  perform pg_temp.expect_err(format($q$select public.admin_ctf_delete_challenge(%L)$q$, d1), 'challenge_not_found');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_ctf_delete_challenge(uuid)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_ctf_delete_challenge(uuid)', 'execute'), 'admin_ctf_delete_challenge: authenticated ya, anon tidak');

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
                     and not has_function_privilege('authenticated', 'public.ctf_scoreboard(timestamptz)', 'execute')
                     and not has_function_privilege('authenticated', 'public.ctf_dynamic_points(int, text, int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.ctf_prereqs_met(uuid, uuid)', 'execute')
                     and not has_function_privilege('anon', 'public.ctf_norm(text)', 'execute'),
                     'fungsi internal tidak bisa dipanggil klien');
end $t$;

rollback;
