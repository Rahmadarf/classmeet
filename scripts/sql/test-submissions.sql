-- Tes SQL pengumpulan lomba (scripts/sql/submissions.sql). Berjalan di dalam transaksi yang di-ROLLBACK:
-- tidak ada data atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-submissions.sql
-- Syarat: submissions.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: lomba awalnya tertutup dan menolak kiriman; saklar hanya untuk admin; link tidak sah ditolak; kirim ulang
-- menimpa dan menaikkan hitungan; audit_log mencatat link lama dan baru; tim hanya membaca kirimannya sendiri (RLS);
-- peran selain tim ditolak; hak eksekusi.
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

do $t$
declare
  c_a constant uuid := '00000000-0000-4000-8000-0000000000e1';
  c_b constant uuid := '00000000-0000-4000-8000-0000000000e2';
  v_admin uuid;
  v_row public.submissions;
  v_n int;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkteam(c_a, 'ujisubmita', 'US0001');
  perform pg_temp.mkteam(c_b, 'ujisubmitb', 'US0002');

  -- ---- tertutup menolak kiriman (data nyata bisa sudah dibuka, jadi tutup dulu) ----
  perform pg_temp.as_user(v_admin);
  perform public.admin_set_submission_open('scratch', false);
  perform public.admin_set_submission_open('website', false);

  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/apps/abc')$q$, 'submission_closed');

  -- ---- saklar: hanya admin ----
  perform pg_temp.expect_err($q$select public.admin_set_submission_open('scratch', true)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_set_submission_open('lain', true)$q$, 'invalid_input');
  perform public.admin_set_submission_open('scratch', true);
  perform pg_temp.ok((select is_open from submission_contests where contest = 'scratch'), 'admin membuka scratch');
  perform pg_temp.ok((select is_open from submission_contests where contest = 'website') = false, 'website tetap tertutup');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'submission_toggled'
                             and payload->>'contest' = 'scratch'), 'saklar tercatat di audit_log');

  -- ---- validasi link ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'http://aistudio.google.com/apps/abc')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://evil.com/aistudio.google.com')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com.evil.com/x')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://user@aistudio.google.com/x')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/a b')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', '')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', null)$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('lain', 'https://aistudio.google.com/x')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.team_submit('website', 'https://aistudio.google.com/x')$q$, 'submission_closed');

  -- ---- kirim, kirim ulang ----
  v_row := public.team_submit('scratch', '  https://aistudio.google.com/apps/abc  ');
  perform pg_temp.ok(v_row.url = 'https://aistudio.google.com/apps/abc' and v_row.submit_count = 1, 'kirim pertama (spasi dipangkas)');
  v_row := public.team_submit('scratch', 'https://ai.studio/apps/xyz');
  perform pg_temp.ok(v_row.url = 'https://ai.studio/apps/xyz' and v_row.submit_count = 2, 'kirim ulang menimpa dan menaikkan hitungan');
  select count(*) into v_n from submissions where team_id = c_a and contest = 'scratch';
  perform pg_temp.ok(v_n = 1, 'tetap satu baris per tim per lomba');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = c_a and action = 'submission_sent'
                             and payload->>'previous_url' = 'https://aistudio.google.com/apps/abc'
                             and payload->>'url' = 'https://ai.studio/apps/xyz'), 'audit_log mencatat link lama dan baru');

  -- ---- peran lain ditolak ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x')$q$, 'forbidden');

  -- ---- RLS: tim hanya membaca miliknya; admin membaca semua ----
  perform pg_temp.as_user(c_b);
  v_row := public.team_submit('scratch', 'https://aistudio.google.com/apps/b');
  perform pg_temp.as_user(c_a);
  set local role authenticated;
  select count(*) into v_n from public.submissions;
  reset role;
  perform pg_temp.ok(v_n = 1, 'tim A hanya melihat kirimannya sendiri');
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  select count(*) into v_n from public.submissions where team_id in (c_a, c_b);
  reset role;
  perform pg_temp.ok(v_n = 2, 'admin melihat kiriman semua tim');
  perform pg_temp.as_user(c_a);
  set local role authenticated;
  perform pg_temp.expect_err(format('insert into public.submissions (team_id, contest, url) values (%L, %L, %L)',
                                    c_a, 'website', 'https://aistudio.google.com/x'), 'permission denied for table submissions');
  reset role;

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.team_submit(text, text)', 'execute')
                     and not has_function_privilege('anon', 'public.team_submit(text, text)', 'execute'),
                     'team_submit: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_set_submission_open(text, boolean)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_set_submission_open(text, boolean)', 'execute'),
                     'admin_set_submission_open: authenticated ya, anon tidak');
end $t$;

rollback;
