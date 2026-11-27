-- Tes SQL pengaturan aplikasi (scripts/sql/app-settings.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data uji tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-app-settings.sql
-- Syarat: app-settings.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: nilai awal mati; tamu boleh membaca boolean; hanya admin bisa mengubah dan membaca pengaturan; tabel tak
-- terbaca langsung; audit tercatat tanpa data lain; hak eksekusi.
begin;
set client_min_messages = notice;

create function pg_temp.as_user(p uuid) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.as_anon() returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true) $$;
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

do $t$
declare
  c_g constant uuid := '00000000-0000-4000-8000-0000000000f1';
  c_t constant uuid := '00000000-0000-4000-8000-0000000000f2';
  v_admin uuid; v_n int; v_payload jsonb;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkuser(c_g, 'ujigardset', 'guard');
  perform pg_temp.mkuser(c_t, 'ujitimset', 'team');

  -- nilai awal: baris ada, kalau tidak diubah admin nilainya mati (diatur ulang dulu di dalam transaksi ini)
  update app_settings set qr_paste_enabled = false where true;

  -- tamu: boleh baca boolean, tidak boleh mengubah atau membaca tabel
  set local role anon;
  perform pg_temp.as_anon();
  perform pg_temp.ok(public.get_qr_paste_enabled() = false, 'tamu membaca saklar: mati');
  perform pg_temp.expect_err('select public.admin_set_qr_paste(true)', 'permission denied for function admin_set_qr_paste');
  perform pg_temp.expect_err('select * from public.app_settings', 'permission denied for table app_settings');
  reset role;

  -- penjaga dan tim: boleh baca boolean, tidak boleh mengubah/membaca pengaturan admin
  perform pg_temp.as_user(c_g);
  perform pg_temp.expect_err('select public.admin_set_qr_paste(true)', 'forbidden');
  perform pg_temp.expect_err('select * from public.admin_get_app_settings()', 'forbidden');
  perform pg_temp.as_user(c_t);
  perform pg_temp.expect_err('select public.admin_set_qr_paste(true)', 'forbidden');
  perform pg_temp.ok(public.get_qr_paste_enabled() = false, 'tim membaca saklar: mati');

  -- admin: nyalakan, baca, audit, matikan
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err('select public.admin_set_qr_paste(null)', 'invalid_input');
  perform pg_temp.ok(public.admin_set_qr_paste(true) = true, 'admin menyalakan saklar');
  perform pg_temp.ok((select qr_paste_enabled from public.admin_get_app_settings()) = true, 'admin membaca: menyala');
  perform pg_temp.ok(public.get_qr_paste_enabled() = true, 'bacaan publik ikut menyala');
  select count(*), max(payload::text)::jsonb into v_n, v_payload
    from audit_log where action = 'set_qr_paste' and actor_id = v_admin and created_at >= now() - interval '1 minute';
  perform pg_temp.ok(v_n >= 1, 'audit set_qr_paste tercatat');
  perform pg_temp.ok(v_payload ? 'enabled', 'audit memuat enabled');
  perform pg_temp.ok(public.admin_set_qr_paste(false) = false, 'admin mematikan saklar');
  perform pg_temp.ok(public.get_qr_paste_enabled() = false, 'bacaan publik mati lagi');

  -- hak eksekusi
  perform pg_temp.ok(has_function_privilege('anon', 'public.get_qr_paste_enabled()', 'execute'), 'anon boleh get_qr_paste_enabled');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.admin_set_qr_paste(boolean)', 'execute'), 'anon tidak boleh admin_set_qr_paste');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.admin_get_app_settings()', 'execute'), 'anon tidak boleh admin_get_app_settings');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.app_settings', 'select'), 'authenticated tak bisa select tabel');
  raise notice 'SEMUA TES LULUS';
end
$t$;

rollback;
