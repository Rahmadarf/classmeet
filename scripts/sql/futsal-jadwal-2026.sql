-- Jadwal futsal Class Meeting IDN Solo 2026 (dari Google Sheet "Jadwal_Futsal_Class_Meeting_IDN_Solo_2026-v3", sheet `Jadwal Pertandingan`, 5 Des).
-- Mengisi grup A/B dan 20 pertandingan fase grup lewat `admin_futsal_import_schedule`; baris semifinal/juara 3/final dilewati karena timnya belum diketahui
-- (admin membuatnya di /admin/futsal sesudah fase grup selesai). Aman diulang: pertandingan dengan nomor yang sama diperbarui bila belum mulai.
-- Jalankan SESUDAH futsal.sql dan futsal-groups.sql; nama tim harus sama dengan halaman Tim (tanpa membedakan huruf besar/kecil):
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal-jadwal-2026.sql
-- Skrip ini bertindak sebagai admin pertama di database (fungsi impor mensyaratkan peran admin). Cara lain tanpa SQL: tempel tabel sheet di
-- /admin/futsal -> "Impor jadwal".
select set_config('classmeet.system', 'on', false);
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from public.profiles where role = 'admin' order by created_at limit 1), 'role', 'authenticated')::text, true);

select public.admin_futsal_import_schedule($j$[
  {"no":1,"slot":"06.30 - 06.42","stage":"Grup A","home":"Asli Lawu","away":"Air Panas"},
  {"no":2,"slot":"06.42 - 06.54","stage":"Grup B","home":"Triple Z","away":"King RX"},
  {"no":3,"slot":"06.54 - 07.06","stage":"Grup A","home":"Arabika","away":"Matahari Pagi"},
  {"no":4,"slot":"07.06 - 07.18","stage":"Grup B","home":"Parade Sepur","away":"Djenggot"},
  {"no":5,"slot":"07.18 - 07.30","stage":"Grup A","home":"Plukat Aligator","away":"Asli Lawu"},
  {"no":6,"slot":"07.30 - 07.42","stage":"Grup B","home":"Angkatan Bersenjata RI","away":"Triple Z"},
  {"no":7,"slot":"07.42 - 07.54","stage":"Grup A","home":"Air Panas","away":"Arabika"},
  {"no":8,"slot":"07.54 - 08.06","stage":"Grup B","home":"King RX","away":"Parade Sepur"},
  {"no":9,"slot":"08.06 - 08.18","stage":"Grup A","home":"Matahari Pagi","away":"Plukat Aligator"},
  {"no":10,"slot":"08.18 - 08.30","stage":"Grup B","home":"Djenggot","away":"Angkatan Bersenjata RI"},
  {"no":11,"slot":"08.30 - 08.42","stage":"Grup A","home":"Asli Lawu","away":"Arabika"},
  {"no":12,"slot":"08.42 - 08.54","stage":"Grup B","home":"Triple Z","away":"Parade Sepur"},
  {"no":13,"slot":"08.54 - 09.06","stage":"Grup A","home":"Air Panas","away":"Matahari Pagi"},
  {"no":14,"slot":"09.06 - 09.18","stage":"Grup B","home":"King RX","away":"Djenggot"},
  {"no":15,"slot":"09.18 - 09.30","stage":"Grup A","home":"Arabika","away":"Plukat Aligator"},
  {"no":16,"slot":"09.30 - 09.42","stage":"Grup B","home":"Parade Sepur","away":"Angkatan Bersenjata RI"},
  {"no":17,"slot":"09.42 - 09.54","stage":"Grup A","home":"Plukat Aligator","away":"Air Panas"},
  {"no":18,"slot":"09.54 - 10.06","stage":"Grup B","home":"Angkatan Bersenjata RI","away":"King RX"},
  {"no":19,"slot":"10.06 - 10.18","stage":"Grup A","home":"Matahari Pagi","away":"Asli Lawu"},
  {"no":20,"slot":"10.18 - 10.30","stage":"Grup B","home":"Djenggot","away":"Triple Z"},
  {"no":21,"slot":"10.35 - 10.47","stage":"Semifinal 1","home":"Juara Grup A","away":"Runner-up Grup B"},
  {"no":22,"slot":"10.48 - 11.00","stage":"Semifinal 2","home":"Juara Grup B","away":"Runner-up Grup A"},
  {"no":23,"slot":"15.30 - 15.55","stage":"Perebutan Juara 3","home":"Kalah Semifinal 1","away":"Kalah Semifinal 2"},
  {"no":24,"slot":"16.00 - 16.25","stage":"Final","home":"Menang Semifinal 1","away":"Menang Semifinal 2"}
]$j$) as hasil;
select set_config('classmeet.system', 'off', false);
