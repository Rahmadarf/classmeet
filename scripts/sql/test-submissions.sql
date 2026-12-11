-- Tes SQL pengumpulan lomba (scripts/sql/submissions.sql). Berjalan di dalam transaksi yang di-ROLLBACK:
-- tidak ada data atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-submissions.sql
-- Syarat: submissions.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: lomba awalnya tertutup dan menolak kiriman; saklar hanya untuk admin; link kosong atau > 2000 karakter ditolak, banyak link bebas diterima; kirim ulang
-- menimpa dan menaikkan hitungan; audit_log mencatat link lama dan baru; tim hanya membaca kirimannya sendiri (RLS);
-- peran selain tim ditolak; hak eksekusi. 27 Nov: judul dan deskripsi (batas panjang, perapian spasi, kiriman lama tanpa judul,
-- audit memuat judul tetapi tanpa deskripsi).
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
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/apps/abc', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'submission_closed');

  -- ---- saklar: hanya admin ----
  perform pg_temp.expect_err($q$select public.admin_set_submission_open('scratch', true)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_set_submission_open('lain', true)$q$, 'invalid_input');
  perform public.admin_set_submission_open('scratch', true);
  perform pg_temp.ok((select is_open from submission_contests where contest = 'scratch'), 'admin membuka scratch');
  perform pg_temp.ok((select is_open from submission_contests where contest = 'website') = false, 'website tetap tertutup');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'submission_toggled'
                             and payload->>'contest' = 'scratch'), 'saklar tercatat di audit_log');

  -- ---- link: tanpa validasi bentuk (30 Nov); hanya tidak kosong dan maks 2000 karakter ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', '', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', null, 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', E'  \n\t\r\n  ', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'invalid_link');
  perform pg_temp.expect_err(format('select public.team_submit(%L, %L, %L, %L)', 'scratch', repeat('a', 2001), 'Judul Uji', 'Deskripsi uji yang cukup panjang'), 'invalid_link');
  perform pg_temp.expect_err($q$select public.team_submit('lain', 'https://aistudio.google.com/x', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.team_submit('website', 'https://aistudio.google.com/x', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'submission_closed');

  -- ---- kirim, kirim ulang ----
  v_row := public.team_submit('scratch', '  https://aistudio.google.com/apps/abc  ', 'Judul Uji', 'Deskripsi uji yang cukup panjang');
  perform pg_temp.ok(v_row.url = 'https://aistudio.google.com/apps/abc' and v_row.submit_count = 1, 'kirim pertama (spasi dipangkas)');
  v_row := public.team_submit('scratch', 'https://ai.studio/apps/xyz', 'Judul Uji', 'Deskripsi uji yang cukup panjang');
  perform pg_temp.ok(v_row.url = 'https://ai.studio/apps/xyz' and v_row.submit_count = 2, 'kirim ulang menimpa dan menaikkan hitungan');
  select count(*) into v_n from submissions where team_id = c_a and contest = 'scratch';
  perform pg_temp.ok(v_n = 1, 'tetap satu baris per tim per lomba');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = c_a and action = 'submission_sent'
                             and payload->>'previous_url' = 'https://aistudio.google.com/apps/abc'
                             and payload->>'url' = 'https://ai.studio/apps/xyz'), 'audit_log mencatat link lama dan baru');

  -- ---- beberapa link sekaligus, bentuk bebas ----
  v_row := public.team_submit('scratch', E'  https://aistudio.google.com/apps/satu \r\n\r\n\thttps://contoh.com/dua  \nhttp://tanpa-https.example/tiga\n   \nlink bukan url', 'Judul Uji', 'Deskripsi uji yang cukup panjang');
  perform pg_temp.ok(v_row.url = E'https://aistudio.google.com/apps/satu\nhttps://contoh.com/dua\nhttp://tanpa-https.example/tiga\nlink bukan url',
                     'banyak link diterima: satu per baris, CRLF jadi LF, spasi dan baris kosong dibuang, host atau skema bebas');
  v_row := public.team_submit('scratch', repeat('a', 2000), 'Judul Uji', 'Deskripsi uji yang cukup panjang');
  perform pg_temp.ok(char_length(v_row.url) = 2000, 'tepat 2000 karakter diterima');
  v_row := public.team_submit('scratch', 'https://aistudio.google.com/apps/abc', 'Judul Uji', 'Deskripsi uji yang cukup panjang');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = c_a and action = 'submission_sent'
                             and payload->>'url' = 'https://aistudio.google.com/apps/abc' and length(payload->>'previous_url') = 2000), 'audit mencatat link lama (panjang) dan baru');

  -- ---- peran lain ditolak ----
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'forbidden');

  -- ---- RLS: tim hanya membaca miliknya; admin membaca semua ----
  perform pg_temp.as_user(c_b);
  v_row := public.team_submit('scratch', 'https://aistudio.google.com/apps/b', 'Judul Uji', 'Deskripsi uji yang cukup panjang');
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

  -- ---- judul dan deskripsi (27 Nov) ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', null, 'Deskripsi uji yang cukup panjang')$q$, 'invalid_title');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', ' a ', 'Deskripsi uji yang cukup panjang')$q$, 'invalid_title');
  perform pg_temp.expect_err(format('select public.team_submit(%L, %L, %L, %L)', 'scratch', 'https://aistudio.google.com/x', repeat('a', 101), 'Deskripsi uji yang cukup panjang'), 'invalid_title');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', 'Judul', null)$q$, 'invalid_description');
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', 'Judul', 'pendek')$q$, 'invalid_description');
  perform pg_temp.expect_err(format('select public.team_submit(%L, %L, %L, %L)', 'scratch', 'https://aistudio.google.com/x', 'Judul', repeat('a', 5001)), 'invalid_description');
  perform pg_temp.ok((select title from submissions where team_id = c_a and contest = 'scratch') = 'Judul Uji', 'kiriman yang ditolak tidak mengubah baris');
  v_row := public.team_submit('scratch', 'https://aistudio.google.com/apps/abc', E'  Game   Petualang \n Seru ', E'  Baris satu game ini.\r\nBaris dua tetap dipertahankan.  ');
  perform pg_temp.ok(v_row.title = 'Game Petualang Seru', 'judul dirapikan (spasi ganda dan baris baru jadi satu spasi)');
  perform pg_temp.ok(v_row.description = E'Baris satu game ini.\nBaris dua tetap dipertahankan.', 'deskripsi dipangkas, baris baru dipertahankan (CRLF jadi LF)');
  perform pg_temp.ok(v_row.submit_count = 6, 'kirim ulang dengan judul baru menaikkan hitungan (kiriman ke-6)');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = c_a and action = 'submission_sent'
                             and payload->>'title' = 'Game Petualang Seru' and payload->>'previous_title' = 'Judul Uji'
                             and not (payload ? 'description')), 'audit memuat judul lama dan baru, tanpa deskripsi');
  -- kiriman lama (sebelum kolom judul ada) tetap terbaca dengan judul dan deskripsi kosong
  update submissions set title = null, description = null where team_id = c_a and contest = 'scratch';
  perform pg_temp.ok((select title is null and description is null from submissions where team_id = c_a and contest = 'scratch'), 'baris lama boleh tanpa judul dan deskripsi');
  perform pg_temp.expect_err($q$update submissions set title = 'x' where true$q$, 'new row for relation "submissions" violates check constraint "submissions_title_check"');
  v_row := public.team_submit('scratch', 'https://aistudio.google.com/apps/abc', 'Judul Lengkap', 'Deskripsi lengkap yang baru diisi.');
  perform pg_temp.ok(v_row.title = 'Judul Lengkap', 'kirim ulang melengkapi baris lama');

  -- ---- satu tombol untuk semua lomba (29 Nov) ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_set_submissions_open(true)$q$, 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err($q$select public.admin_set_submissions_open(null)$q$, 'invalid_input');
  perform public.admin_set_submission_open('scratch', false);
  perform public.admin_set_submission_open('website', true);                   -- keadaan campuran
  select count(*) into v_n from audit_log where action = 'submission_toggled' and actor_id = v_admin;
  perform public.admin_set_submissions_open(true);
  perform pg_temp.ok((select bool_and(is_open) from submission_contests), 'satu tombol membuka kedua lomba');
  perform pg_temp.ok((select count(*) from audit_log where action = 'submission_toggled' and actor_id = v_admin) = v_n + 1,
                     'audit hanya untuk lomba yang berubah (satu dari dua)');
  perform public.admin_set_submissions_open(true);
  perform pg_temp.ok((select count(*) from audit_log where action = 'submission_toggled' and actor_id = v_admin) = v_n + 1,
                     'menekan lagi tanpa perubahan: tanpa audit baru');
  perform public.admin_set_submissions_open(false);
  perform pg_temp.ok(not (select bool_or(is_open) from submission_contests), 'satu tombol menutup kedua lomba');
  perform pg_temp.ok((select count(*) from audit_log where action = 'submission_toggled' and actor_id = v_admin) = v_n + 3,
                     'penutupan tercatat untuk kedua lomba');
  perform pg_temp.as_user(c_b);
  perform pg_temp.expect_err($q$select public.team_submit('scratch', 'https://aistudio.google.com/x', 'Judul Uji', 'Deskripsi uji yang cukup panjang')$q$, 'submission_closed');
  perform pg_temp.as_user(v_admin);
  perform public.admin_set_submissions_open(true);                              -- kembalikan agar bagian berikutnya berjalan

  -- ---- reset semua kiriman ----
  perform pg_temp.as_user(c_a);
  perform pg_temp.expect_err($q$select public.admin_reset_submissions()$q$, 'forbidden');
  perform pg_temp.as_user(c_b);
  perform public.team_submit('website', 'https://aistudio.google.com/b', 'Judul Web B', 'Deskripsi web tim B cukup panjang.');
  perform pg_temp.as_user(v_admin);
  select count(*) into v_n from submissions;
  perform pg_temp.ok(v_n >= 2, 'ada kiriman sebelum reset');
  perform pg_temp.ok((select (r ->> 'scratch')::int + (r ->> 'website')::int from (select public.admin_reset_submissions() as r) x) = v_n,
                     'reset mengembalikan jumlah baris yang dihapus');
  perform pg_temp.ok((select count(*) from submissions) = 0, 'reset menghapus semua kiriman kedua lomba');
  perform pg_temp.ok((select bool_and(is_open) from submission_contests), 'reset tidak mengubah saklar buka/tutup');
  perform pg_temp.ok((select count(*) from audit_log where action = 'submissions_reset' and actor_id = v_admin) = 1, 'reset tercatat di audit_log');
  perform pg_temp.as_user(c_b);
  perform public.team_submit('website', 'https://aistudio.google.com/b2', 'Judul Web Baru', 'Kirim ulang sesudah reset berjalan.');
  perform pg_temp.ok((select submit_count from submissions where team_id = c_b and contest = 'website') = 1, 'sesudah reset tim mengirim dari awal');
  perform pg_temp.as_user(v_admin);

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_reset_submissions()', 'execute')
                     and not has_function_privilege('anon', 'public.admin_reset_submissions()', 'execute'),
                     'admin_reset_submissions: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.team_submit(text, text, text, text)', 'execute')
                     and not has_function_privilege('anon', 'public.team_submit(text, text, text, text)', 'execute'),
                     'team_submit: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_set_submission_open(text, boolean)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_set_submission_open(text, boolean)', 'execute'),
                     'admin_set_submission_open: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_set_submissions_open(boolean)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_set_submissions_open(boolean)', 'execute'),
                     'admin_set_submissions_open: authenticated ya, anon tidak');
end $t$;

rollback;
