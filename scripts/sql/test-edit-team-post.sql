-- Tes SQL ubah tim dan pos (scripts/sql/edit-team-post.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data uji tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-edit-team-post.sql
-- Syarat: edit-team-post.sql dan pic-lomba.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: hanya admin; ganti nama tim (dipangkas, spasi dirapikan, kembar tanpa membedakan huruf ditolak, profil ikut,
-- tanpa perubahan = tanpa audit, audit memuat nama lama dan baru); ubah pos/lomba (penjaga dan jenis tetap, audit lengkap, input
-- ditolak); semua ini berjalan di keempat status game; hak eksekusi.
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
create function pg_temp.mkteam(p_id uuid, p_no int, p_name text) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', 'uji-ed' || p_no || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, 'ujied' || p_no, 'team', p_name);
  insert into teams (id, name, cash, short_code) values (p_id, p_name, 0, 'ED' || lpad(p_no::text, 4, '0'));
end $$;
create function pg_temp.mkuser(p_id uuid, p_username text, p_role app_role) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, p_role, 'Uji ' || p_username);
end $$;
create function pg_temp.set_state(s game_state) returns void language plpgsql as
$$ begin update game_settings set state = s where true; end $$;

do $t$
declare
  c_t1 constant uuid := '00000000-0000-4000-8000-0000000000f1';
  c_t2 constant uuid := '00000000-0000-4000-8000-0000000000f2';
  c_g  constant uuid := '00000000-0000-4000-8000-0000000000f3';
  c_p  constant uuid := '00000000-0000-4000-8000-0000000000f4';
  v_admin uuid; v_rally uuid; v_lomba uuid; v_n int; v_s game_state; v_res text;
  v_post posts;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.mkteam(c_t1, 1, 'Uji Elang');
  perform pg_temp.mkteam(c_t2, 2, 'Uji Naga');
  perform pg_temp.mkuser(c_g, 'ujigarded', 'guard');
  perform pg_temp.mkuser(c_p, 'ujipiced', 'pic');
  perform pg_temp.as_user(v_admin);
  v_rally := public.admin_upsert_post(null, 'Pos 92 · Uji Rally', 'Lapangan A', c_g, 'rally');
  v_lomba := public.admin_upsert_post(null, 'Lomba 92 · Uji Lomba', 'Aula', c_p, 'lomba');

  -- ---- hanya admin ----
  perform pg_temp.as_user(c_g);
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t1, 'Baru'), 'forbidden');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_rally, 'Pos 92 · X', 'Y Y'), 'forbidden');
  perform pg_temp.as_user(c_p);
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_lomba, 'Lomba 92 · X', 'Y Y'), 'forbidden');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t1, 'Baru'), 'forbidden');

  -- ---- ganti nama tim ----
  perform pg_temp.as_user(v_admin);
  v_res := public.admin_rename_team(c_t1, '   Uji   Elang  Emas ');
  perform pg_temp.ok(v_res = 'Uji Elang Emas', 'nama dipangkas dan spasi dirapikan');
  perform pg_temp.ok((select name from teams where id = c_t1) = 'Uji Elang Emas'
                     and (select display_name from profiles where id = c_t1) = 'Uji Elang Emas', 'tim dan profil ikut berubah');
  perform pg_temp.ok((select username from profiles where id = c_t1) = 'ujied1'
                     and (select short_code from teams where id = c_t1) = 'ED0001', 'username dan kode cadangan tidak berubah');
  perform pg_temp.ok((select payload ->> 'before' from audit_log where action = 'rename_team' and actor_id = v_admin
                       and payload ->> 'team_id' = c_t1::text order by id desc limit 1) = 'Uji Elang'
                     and (select payload ->> 'after' from audit_log where action = 'rename_team' and actor_id = v_admin
                       and payload ->> 'team_id' = c_t1::text order by id desc limit 1) = 'Uji Elang Emas',
                     'audit memuat nama lama dan baru');

  select count(*) into v_n from audit_log where action = 'rename_team' and payload ->> 'team_id' = c_t1::text;
  v_res := public.admin_rename_team(c_t1, 'Uji Elang Emas');
  perform pg_temp.ok((select count(*) from audit_log where action = 'rename_team' and payload ->> 'team_id' = c_t1::text) = v_n,
                     'nama sama: tanpa audit baru');

  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t2, 'uji elang   EMAS'), 'team_name_taken');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t2, 'Uji Elang Emas'), 'team_name_taken');
  perform pg_temp.ok((select name from teams where id = c_t2) = 'Uji Naga', 'tim lain tidak berubah saat ditolak');
  v_res := public.admin_rename_team(c_t1, 'UJI ELANG EMAS');
  perform pg_temp.ok(v_res = 'UJI ELANG EMAS', 'ganti huruf besar/kecil tim sendiri diizinkan');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t1, ' x '), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_t1, repeat('a', 41)), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', null, 'Baru Tim'), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', gen_random_uuid(), 'Baru Tim'), 'team_not_found');
  perform pg_temp.expect_err(format('select public.admin_rename_team(%L, %L)', c_g, 'Baru Tim'), 'team_not_found');

  -- ---- ubah pos / lomba ----
  perform public.admin_update_post(v_rally, '  Pos 92 ·   Lompat Tali ', ' Lapangan   Basket ');
  select * into v_post from posts where id = v_rally;
  perform pg_temp.ok(v_post.name = 'Pos 92 · Lompat Tali' and v_post.location = 'Lapangan Basket', 'nama dan lokasi pos berubah, dirapikan');
  perform pg_temp.ok(v_post.guard_id = c_g and v_post.kind = 'rally', 'penjaga dan jenis pos tetap');
  perform pg_temp.ok((select payload ->> 'name_before' from audit_log where action = 'update_post'
                       and payload ->> 'post_id' = v_rally::text order by id desc limit 1) = 'Pos 92 · Uji Rally'
                     and (select payload ->> 'location_after' from audit_log where action = 'update_post'
                       and payload ->> 'post_id' = v_rally::text order by id desc limit 1) = 'Lapangan Basket', 'audit pos lengkap');
  perform public.admin_update_post(v_lomba, 'Lomba 92 · Futsal', 'Aula');
  select * into v_post from posts where id = v_lomba;
  perform pg_temp.ok(v_post.name = 'Lomba 92 · Futsal' and v_post.guard_id = c_p and v_post.kind = 'lomba', 'lomba berubah, PIC dan jenis tetap');
  select count(*) into v_n from audit_log where action = 'update_post' and payload ->> 'post_id' = v_lomba::text;
  perform public.admin_update_post(v_lomba, 'Lomba 92 · Futsal', 'Aula');
  perform pg_temp.ok((select count(*) from audit_log where action = 'update_post' and payload ->> 'post_id' = v_lomba::text) = v_n,
                     'tanpa perubahan: tanpa audit baru');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_rally, ' ', 'Aula'), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_rally, 'Pos 92 · X', ' '), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_rally, repeat('a', 101), 'Aula'), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', v_rally, 'Pos 92 · X', repeat('a', 81)), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', null, 'Pos 92 · X', 'Aula'), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_update_post(%L, %L, %L)', gen_random_uuid(), 'Pos 92 · X', 'Aula'), 'post_not_found');

  -- ---- berjalan di semua status game ----
  foreach v_s in array array['setup', 'open', 'paused', 'finished']::game_state[] loop
    perform pg_temp.set_state(v_s);
    v_res := public.admin_rename_team(c_t2, 'Uji Naga ' || v_s::text);
    perform public.admin_update_post(v_rally, 'Pos 92 · Game ' || v_s::text, 'Lokasi ' || v_s::text);
    perform pg_temp.ok((select name from teams where id = c_t2) = 'Uji Naga ' || v_s::text
                       and (select name from posts where id = v_rally) = 'Pos 92 · Game ' || v_s::text,
                       'ubah tim dan pos saat status ' || v_s::text);
  end loop;

  -- ---- hak eksekusi ----
  perform pg_temp.ok(not has_function_privilege('anon', 'public.admin_rename_team(uuid, text)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_update_post(uuid, text, text)', 'execute')
                     and has_function_privilege('authenticated', 'public.admin_rename_team(uuid, text)', 'execute')
                     and has_function_privilege('authenticated', 'public.admin_update_post(uuid, text, text)', 'execute'),
                     'hak eksekusi: anon ditolak, authenticated diizinkan');
end $t$;

rollback;
