-- Batas efek berita per aset naik dari 15 % ke 70 % (7 Des). Idempoten.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < scripts/sql/max-effect-70.sql
-- game_settings.max_effect_bps dikunci pemicu game_settings_news_lock sejak game dibuka
-- (started_at terisi); jalankan SEBELUM game dibuka (status setup).
-- Kolom: check (max_effect_bps between 100 and 9000) sudah mengizinkan 7000.
-- band_bps (ARA/ARB) dan pressure_cap_bps tidak diubah.

update public.game_settings set max_effect_bps = 7000 where max_effect_bps is distinct from 7000;
alter table public.game_settings alter column max_effect_bps set default 7000;

-- Pemeriksaan:
-- select max_effect_bps from public.game_settings;   -- 7000
