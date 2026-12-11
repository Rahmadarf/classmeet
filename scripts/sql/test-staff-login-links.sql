-- Tes SQL tabel link masuk (scripts/sql/staff-login-links.sql). Berjalan di dalam transaksi yang di-ROLLBACK.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-staff-login-links.sql
-- Yang dibuktikan: satu link per akun (user_id unik), hash harus 64 hex (token mentah ditolak), hash unik antar akun, tabel tertutup untuk
-- anon dan authenticated (tanpa hak dan RLS aktif) tetapi terbuka untuk service_role, dan link ikut terhapus bersama profil.
begin;
set client_min_messages = notice;

create function pg_temp.ok(c boolean, msg text) returns void language plpgsql as
$$ begin if c then raise notice 'OK    %', msg; else raise exception 'GAGAL: %', msg; end if; end $$;
create function pg_temp.err(q text) returns text language plpgsql as
$$ begin execute q; return null; exception when others then return sqlerrm; end $$;

do $t$
declare
  c_a constant uuid := '00000000-0000-4000-8000-000000000601';
  c_b constant uuid := '00000000-0000-4000-8000-000000000602';
  h1 constant text := repeat('a', 64);
  h2 constant text := repeat('b', 64);
  e text;
begin
  insert into auth.users (id, aud, role, email) values (c_a, 'authenticated', 'authenticated', 'ujilink1@classmeet.local'), (c_b, 'authenticated', 'authenticated', 'ujilink2@classmeet.local');
  insert into profiles (id, username, role, display_name) values (c_a, 'ujilink1', 'guard', 'Uji link 1'), (c_b, 'ujilink2', 'pic', 'Uji link 2');

  insert into staff_login_links (user_id, token_hash) values (c_a, h1);
  perform pg_temp.ok((select use_count from staff_login_links where user_id = c_a) = 0 and (select revoked_at from staff_login_links where user_id = c_a) is null, 'link baru: belum dipakai, tidak dicabut');

  e := pg_temp.err(format('insert into staff_login_links (user_id, token_hash) values (%L, %L)', c_a, h2));
  perform pg_temp.ok(e like '%duplicate key%', 'satu akun hanya boleh punya satu link');
  e := pg_temp.err(format('insert into staff_login_links (user_id, token_hash) values (%L, %L)', c_b, h1));
  perform pg_temp.ok(e like '%duplicate key%', 'hash yang sama tidak boleh dipakai dua akun');
  e := pg_temp.err(format('insert into staff_login_links (user_id, token_hash) values (%L, %L)', c_b, 'tokenmentahbukanhash'));
  perform pg_temp.ok(e like '%check constraint%', 'token mentah (bukan 64 hex) ditolak');

  -- putar token = upsert pada user_id
  insert into staff_login_links (user_id, token_hash, use_count) values (c_a, h2, 0)
    on conflict (user_id) do update set token_hash = excluded.token_hash, revoked_at = null, use_count = 0;
  perform pg_temp.ok((select token_hash from staff_login_links where user_id = c_a) = h2, 'memutar token mengganti hash lama');

  perform pg_temp.ok(not has_table_privilege('anon', 'public.staff_login_links', 'select')
                     and not has_table_privilege('authenticated', 'public.staff_login_links', 'select')
                     and not has_table_privilege('authenticated', 'public.staff_login_links', 'insert'), 'anon dan authenticated tanpa hak');
  perform pg_temp.ok(has_table_privilege('service_role', 'public.staff_login_links', 'select') and has_table_privilege('service_role', 'public.staff_login_links', 'insert'), 'service_role punya hak');
  perform pg_temp.ok((select relrowsecurity from pg_class where oid = 'public.staff_login_links'::regclass), 'RLS aktif');

  delete from profiles where id = c_a;
  perform pg_temp.ok(not exists (select 1 from staff_login_links where user_id = c_a), 'link ikut terhapus bersama profil');
  raise notice 'SEMUA TES LINK MASUK LULUS';
end $t$;
rollback;
