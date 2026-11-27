-- Pengaturan aplikasi (27 Nov): saklar yang diubah admin di /admin/settings. Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < scripts/sql/app-settings.sql
--
-- Isi skrip:
--   1. Tabel app_settings (satu baris). Terpisah dari game_settings (yang punya trigger kunci berita dan ikut reset game).
--      Tanpa grant ke anon/authenticated: akses HANYA lewat fungsi di bawah.
--   2. get_qr_paste_enabled(): boleh dipanggil tamu (halaman /kiosk dan /ctf belum login). Hanya mengembalikan SATU boolean.
--   3. admin_get_app_settings() dan admin_set_qr_paste(p_enabled): admin saja; perubahan tercatat di audit_log (`set_qr_paste`).
-- Saklar "tempel QR": bila menyala, layar masuk tim menampilkan kotak untuk menempel (⌘V) atau menyeret gambar QR kartu sebagai
-- ganti kamera. Isi QR tetap dicek lewat login biasa; saklar hanya menghilangkan kebutuhan kamera dan kartu cetak.
-- Kode galat: forbidden, invalid_input. Boleh diubah di status game apa pun (tidak menyentuh uang, harga, atau berita).
-- Setiap UPDATE punya WHERE (pg_safeupdate; lihat fix-safeupdate-game-settings.sql).

-- ---------- 1. tabel ----------
create table if not exists public.app_settings (
  id                boolean primary key default true check (id),
  qr_paste_enabled  boolean not null default false,
  updated_at        timestamptz not null default now(),
  updated_by        uuid references auth.users(id) on delete set null
);
insert into public.app_settings (id) values (true) on conflict (id) do nothing;

alter table public.app_settings enable row level security;
revoke all on table public.app_settings from public, anon, authenticated;

-- ---------- 2. bacaan publik: satu boolean ----------
create or replace function public.get_qr_paste_enabled()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select qr_paste_enabled from app_settings where id), false) $$;

-- ---------- 3. admin ----------
create or replace function public.admin_get_app_settings()
returns table (qr_paste_enabled boolean)
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return query select s.qr_paste_enabled from app_settings s where s.id;
end $$;

create or replace function public.admin_set_qr_paste(p_enabled boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_before boolean;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_enabled is null then raise exception 'invalid_input'; end if;
  select qr_paste_enabled into v_before from app_settings where id for update;
  update app_settings
     set qr_paste_enabled = p_enabled, updated_at = now(), updated_by = auth.uid()
   where id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'set_qr_paste', jsonb_build_object('enabled', p_enabled, 'was', v_before));
  return p_enabled;
end $$;

-- ---------- hak eksekusi ----------
revoke all on function public.get_qr_paste_enabled() from public;
revoke all on function public.admin_get_app_settings() from public, anon;
revoke all on function public.admin_set_qr_paste(boolean) from public, anon;
grant execute on function public.get_qr_paste_enabled() to anon, authenticated;
grant execute on function public.admin_get_app_settings() to authenticated;
grant execute on function public.admin_set_qr_paste(boolean) to authenticated;

notify pgrst, 'reload schema';
