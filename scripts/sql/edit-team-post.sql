-- Ubah nama tim dan ubah nama/lokasi pos atau lomba oleh admin (halaman /admin/teams dan /admin/posts).
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/edit-team-post.sql
-- Aman dijalankan ulang. Boleh di SEMUA status game (Setup, Open, Paused, Finished): nama dan lokasi hanyalah label; hadiah, saldo, dan
-- riwayat terhubung lewat id, jadi tidak ada yang bergeser. Tidak menyentuh kunci QR, username, penjaga/PIC, atau jenis pos.
-- Yang dicatat di audit hanya nama lama dan baru (nama tim dan nama pos bukan data pribadi).

-- ---------- 1. ganti nama tim ----------
create or replace function public.admin_rename_team(p_team_id uuid, p_name text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_name   text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_before text;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_team_id is null or char_length(v_name) < 2 or char_length(v_name) > 40 then
    raise exception 'invalid_input';
  end if;

  select t.name into v_before
    from teams t join profiles p on p.id = t.id
   where t.id = p_team_id and p.role = 'team'
     for update of t;
  if not found then raise exception 'team_not_found'; end if;

  if v_before = v_name then return v_name; end if;     -- tidak ada yang berubah: tanpa tulis dan tanpa audit

  -- kunci unik di tabel membedakan huruf besar/kecil; di sini dibandingkan tanpa membedakannya (sama dengan tambah tim)
  if exists (
    select 1 from teams
     where id <> p_team_id
       and lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(v_name)
  ) then
    raise exception 'team_name_taken';
  end if;

  begin
    update teams set name = v_name where id = p_team_id;
  exception when unique_violation then
    raise exception 'team_name_taken';
  end;
  update profiles set display_name = v_name where id = p_team_id;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'rename_team',
          jsonb_build_object('team_id', p_team_id, 'before', v_before, 'after', v_name));
  return v_name;
end $$;

-- ---------- 2. ubah nama dan lokasi pos/lomba ----------
-- Penjaga/PIC dan jenis (rally/lomba) tidak diubah di sini; `p_name` sudah memuat awalan "Pos N · " atau "Lomba N · " dari pemanggil.
create or replace function public.admin_update_post(p_post_id uuid, p_name text, p_location text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name       text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_location   text := btrim(regexp_replace(coalesce(p_location, ''), '\s+', ' ', 'g'));
  v_old_name   text;
  v_old_loc    text;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is null or char_length(v_name) < 2 or char_length(v_name) > 100
     or char_length(v_location) < 2 or char_length(v_location) > 80 then
    raise exception 'invalid_input';
  end if;

  select name, location into v_old_name, v_old_loc from posts where id = p_post_id for update;
  if not found then raise exception 'post_not_found'; end if;

  if v_old_name = v_name and v_old_loc = v_location then return; end if;

  update posts set name = v_name, location = v_location where id = p_post_id;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'update_post',
          jsonb_build_object('post_id', p_post_id,
                             'name_before', v_old_name, 'name_after', v_name,
                             'location_before', v_old_loc, 'location_after', v_location));
end $$;

revoke all on function public.admin_rename_team(uuid, text) from public, anon;
revoke all on function public.admin_update_post(uuid, text, text) from public, anon;
grant execute on function public.admin_rename_team(uuid, text) to authenticated;
grant execute on function public.admin_update_post(uuid, text, text) to authenticated;
