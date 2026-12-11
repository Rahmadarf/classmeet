-- Link masuk untuk penjaga pos (guard) dan PIC lomba (pic): satu link per akun, dipakai berulang, tanpa masa berlaku, sampai admin membuat link baru
-- (token diputar) atau mencabutnya. Idempoten: aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < scripts/sql/staff-login-links.sql
-- Isi skrip:
--   staff_login_links: satu baris per akun (`user_id` unik). Hanya HASH token (SHA-256, hex) yang disimpan; token asli hanya ada di link yang ditampilkan admin
--     sekali saat dibuat. Tabel tertutup untuk klien (RLS aktif, tanpa kebijakan, tanpa hak untuk anon/authenticated): hanya `service_role` (server aplikasi:
--     aksi admin membuat/mencabut link, rute /masuk/[token] menukar link menjadi sesi). Baris ikut terhapus bersama profil (`admin_delete_post`).
--   Tidak ada fungsi SQL baru: pemeriksaan peran (admin pembuat link; hanya guard/pic yang bisa ditukar) dilakukan server aplikasi dengan sesi/kunci layanan.
-- Audit (tabel audit_log, ditulis server): `create_staff_login_link`, `revoke_staff_login_link`, `staff_login_link_used`.

create table if not exists public.staff_login_links (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  created_by   uuid references public.profiles(id) on delete set null,
  last_used_at timestamptz,
  use_count    integer not null default 0 check (use_count >= 0),
  revoked_at   timestamptz
);

alter table public.staff_login_links enable row level security;
revoke all on public.staff_login_links from public, anon, authenticated;
grant all on public.staff_login_links to service_role;
