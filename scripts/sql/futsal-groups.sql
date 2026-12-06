-- Futsal fase grup (5 Des): grup A/B, tahap pertandingan (grup/semifinal/juara 3/final), WO, urutan lempar koin, dan impor jadwal dari Google Sheet.
-- Aman dijalankan ulang. Jalankan SESUDAH futsal.sql:
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal-groups.sql
--
-- Mengikuti juknis "Klasemen Fase Grup - Futsal Class Meeting IDN Solo 2026" (sheet `Klasemen Grup`):
--   * Kolom: Main, Menang, Seri, Kalah, WO, Gol Masuk, Gol Kemasukan, Selisih Gol, Kartu, Poin. Klasemen dipisah PER GRUP (A dan B).
--   * Poin = Menang x 3 + Seri x 1 - WO x 1 (kalah biasa 0). Kolom Kalah TIDAK memuat kekalahan WO (WO dihitung di kolomnya sendiri), seperti sheet.
--   * WO: skor diisi manual (juknis: tim WO kalah 0-3, sehingga gol kemasukannya bertambah 3); operator memilih tim yang WO saat Selesai, dan tim itu harus
--     yang kalah menurut skor (`wo_mismatch`). Kekalahan WO = poin -1 dan kolom WO bertambah 1.
--   * Urutan peringkat (permintaan panitia): 1) poin tertinggi, 2) produktivitas = SELISIH GOL terbanyak (gol masuk - gol kemasukan; kolom "Jumlah Gol" di bracket panitia; Gol Masuk hanya kolom informasi),
--     3) kartu tersedikit (jumlah kartu: kuning 1, merah 1), 4) lempar koin (diisi admin lewat `admin_futsal_set_coin_order`, angka kecil = peringkat lebih baik).
--   * Hanya pertandingan tahap `group` yang masuk klasemen grup (semifinal, juara 3, dan final tidak mengubahnya), termasuk kartunya.
-- Impor jadwal: `admin_futsal_import_schedule(p_rows)` menerima baris {no, slot, stage, home, away}; nama tim dicocokkan tanpa membedakan huruf besar/kecil
--   dan spasi ganda. Baris dengan tim "Juara Grup A", "Kalah Semifinal 1", dst. (belum diketahui) dilewati; admin membuat semifinal/final sesudah grup selesai.
--   Pertandingan dengan `no` yang sama diperbarui bila masih `scheduled`; yang sudah mulai/selesai dilewati. Bila ada nama tim tidak dikenal, TIDAK ada yang ditulis
--   dan daftar nama itu dikembalikan.
-- Hapus pertandingan (`admin_futsal_match_delete`) kini boleh untuk status apa pun (mis. salah buat atau data uji yang sudah selesai); kartunya ikut terhapus dan
--   klasemen dihitung ulang. Audit mencatat status dan skor terakhir.
-- Sanksi uang per kartu (sheet Classmeet 2026, tab "Day 4 Futsal"): kuning Rp250.000, kuning kedua Rp350.000, merah langsung Rp400.000.
--   `futsal_sanctions()` (admin saja) mengembalikan per tim JUMLAH kartu menurut jenis sanksi; nilai rupiahnya dihitung aplikasi (lib/futsal/sanctions.ts).
--   "Kuning kedua" = kuning kedua dan seterusnya untuk PEMAIN yang sama (urut waktu dicatat, semua pertandingan); kuning pertama pemain itu tetap kuning biasa,
--   jadi pemain dengan dua kuning terkena 250rb + 350rb. Merah dicatat sebagai kartu merah langsung. Tidak mengubah saldo trading.
-- Aturan kartu merah (tambahan PIC, 5 Des):
--   * Kuning KEDUA pemain yang sama otomatis menjadi kartu MERAH (disimpan sebagai `red` dengan `from_second_yellow = true`, supaya sanksi uang kuning kedua
--     Rp350.000 tetap terpisah dari merah langsung Rp400.000). Hitungan kuning dipisah antara "sebelum final" dan "final" (pemutihan).
--   * Merah = pemain SKORSING (kartu TIDAK mempengaruhi poin tim; perubahan aturan 6 Des: sebelumnya merah di fase grup mengurangi 1 poin; skor dan gol juga tidak
--     berubah; kartu hanya berpengaruh lewat penentu peringkat ketiga = jumlah kartu): tidak
--     boleh main di pertandingan saat dia kena merah dan di pertandingan BERIKUTNYA timnya (urut nomor match, lalu waktu dibuat), setelah itu boleh lagi.
--     Aplikasi hanya menolak kartu untuk pemain skorsing (`member_suspended`) dan menandainya; yang menjaga di lapangan tetap PIC/wasit.
--   * PEMUTIHAN: di pertandingan final semua kartu dan skorsing sebelumnya tidak dihitung (kuning mulai dari nol, tidak ada skorsing). Di final merah tetap
--     mengeluarkan pemain. Denda uang dari tahap sebelum final tetap berlaku (hanya kartu dan skorsingnya yang diputihkan).
--   * Kuning pertama tidak boleh dihapus selama merah turunannya masih ada (`remove_red_first`): hapus merahnya dulu.
-- PIC (akun `pic`) juga boleh MENAMBAH jadwal pertandingan sendiri di /pic/futsal (`admin_futsal_match_create`, walau namanya berawalan admin_) dan menghapus
--   pertandingan yang BELUM mulai (`admin_futsal_match_delete`). Menghapus yang sudah live/selesai, membuka ulang, impor jadwal, lempar koin, sanksi, dan reset tetap
--   admin saja. `futsal_teams()` (admin/PIC) memberi daftar tim + grupnya untuk pemilih tim (PIC tidak bisa membaca tabel `teams`).
-- Reset: `admin_futsal_reset()` (admin saja) mengosongkan HASIL, bukan jadwal: semua pertandingan fase grup kembali `scheduled` (skor 0, tanpa WO, tanpa waktu
--   mulai/selesai), semua kartu dihapus, urutan lempar koin dikosongkan, dan pertandingan babak gugur (semifinal, juara 3, final; timnya turunan hasil) dihapus.
--   Jadwal (tim, nomor, jam sesi), grup A/B, tim, dan daftar pemain TIDAK dihapus (mis. sesudah uji coba, sebelum hari-H). Audit mencatat jumlahnya.
-- Hapus semua: `admin_futsal_delete_all()` (admin saja) menghapus SEMUA pertandingan, kartu, keanggotaan grup, dan urutan lempar koin futsal (mulai dari nol; mis.
--   mengganti jadwal total). Tim dan daftar pemain tetap. Setelah itu impor jadwal lagi. Berbeda dengan reset, jadwal ikut hilang.
-- Bracket otomatis: `admin_futsal_generate_knockout()` (admin saja), dua langkah:
--   1) sesudah SEMUA pertandingan fase grup selesai: buat Semifinal 1 = juara Grup A (Home) vs runner-up Grup B (Away) dan Semifinal 2 = juara Grup B (Home) vs
--      runner-up Grup A (Away). Peringkat memakai urutan klasemen (poin, selisih gol, kartu, urutan koin); bila peringkat 1-2 atau 2-3 sama persis dan belum
--      diundi koin, ditolak (`tie_unresolved`) sampai admin mengisi urutan koin.
--   2) sesudah kedua semifinal selesai: buat Final (pemenang SF1 Home vs pemenang SF2 Away) dan Perebutan Juara 3 (kalah SF2 Home vs kalah SF1 Away, sesuai bracket).
--   Nomor match/jam sesi mengikuti jadwal sheet (21, 22 pagi; 23, 24 sore) bila nomor itu masih kosong.
--   Babak gugur harus ada pemenang: Selesai dengan hasil seri ditolak (`knockout_draw`); tambahkan gol adu penalti ke skor.
-- Kode galat baru: group_conflict, wo_mismatch, invalid_phase, member_suspended, remove_red_first, group_not_finished, group_not_ready, tie_unresolved,
--   knockout_exists, semifinal_not_finished, knockout_draw.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. kolom dan tabel ============================================================
alter table public.futsal_matches add column if not exists phase    text not null default 'group';
alter table public.futsal_matches add column if not exists grp      text;
alter table public.futsal_matches add column if not exists match_no int;
alter table public.futsal_matches add column if not exists slot     text;
alter table public.futsal_matches add column if not exists wo_side  text;
alter table public.futsal_matches drop constraint if exists futsal_matches_phase_check;
alter table public.futsal_matches add constraint futsal_matches_phase_check check (phase in ('group', 'semifinal', 'third', 'final'));
alter table public.futsal_matches drop constraint if exists futsal_matches_grp_check;
alter table public.futsal_matches add constraint futsal_matches_grp_check check (grp is null or grp ~ '^[A-Z]$');
alter table public.futsal_matches drop constraint if exists futsal_matches_slot_check;
alter table public.futsal_matches add constraint futsal_matches_slot_check check (slot is null or char_length(slot) between 1 and 20);
alter table public.futsal_matches drop constraint if exists futsal_matches_wo_check;
alter table public.futsal_matches add constraint futsal_matches_wo_check check (wo_side is null or (wo_side in ('a', 'b') and status = 'finished'));
create unique index if not exists futsal_matches_match_no_key on public.futsal_matches (match_no) where match_no is not null;

-- keanggotaan grup (satu tim satu grup) dan urutan lempar koin (null = belum diundi)
create table if not exists public.futsal_group_teams (
  team_id    uuid primary key references public.teams(id) on delete cascade,
  grp        text not null check (grp ~ '^[A-Z]$'),
  coin_order int check (coin_order is null or coin_order between 1 and 20)
);
alter table public.futsal_group_teams enable row level security;
revoke all on public.futsal_group_teams from public, anon, authenticated;
grant all on public.futsal_group_teams to service_role;

-- kuning kedua yang otomatis menjadi merah (lihat aturan di atas)
alter table public.futsal_cards add column if not exists from_second_yellow boolean not null default false;
-- migrasi: kuning kedua dan seterusnya (per pemain, per "sebelum final"/"final") yang sudah tercatat diubah menjadi merah turunan
update public.futsal_cards set kind = 'red', from_second_yellow = true
 where id in (
   select id from (
     select c.id, c.kind,
            row_number() over (partition by c.member_id, (m.phase = 'final'), c.kind order by c.created_at, c.id) as rn
       from public.futsal_cards c join public.futsal_matches m on m.id = c.match_id
   ) x where x.kind = 'yellow' and x.rn >= 2);

-- ============================================================ 2. fungsi internal ============================================================
-- Tempatkan tim di grup; tim yang sudah ada di grup lain -> group_conflict.
create or replace function public.futsal_assign_group(p_team uuid, p_grp text)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_old text;
begin
  select grp into v_old from futsal_group_teams where team_id = p_team;
  if found then
    if v_old <> p_grp then raise exception 'group_conflict'; end if;
  else
    insert into futsal_group_teams (team_id, grp) values (p_team, p_grp);
  end if;
end $$;
revoke all on function public.futsal_assign_group(uuid, text) from public, anon, authenticated;

-- Pertandingan tim sebelum `p_match` menurut urutan (nomor match, lalu waktu dibuat); null bila tidak ada.
create or replace function public.futsal_prev_match(p_team uuid, p_match uuid)
returns uuid
language sql stable security definer set search_path = public
as $$
  select m.id
    from futsal_matches m, futsal_matches cur
   where cur.id = p_match and (m.team_a = p_team or m.team_b = p_team) and m.id <> cur.id
     and (coalesce(m.match_no, 2147483647), m.created_at, m.id) < (coalesce(cur.match_no, 2147483647), cur.created_at, cur.id)
   order by coalesce(m.match_no, 2147483647) desc, m.created_at desc, m.id desc
   limit 1
$$;
revoke all on function public.futsal_prev_match(uuid, uuid) from public, anon, authenticated;

-- Pemain skorsing di pertandingan ini: kena merah di pertandingan sebelumnya timnya. Final selalu bersih (pemutihan).
create or replace function public.futsal_is_suspended(p_member bigint, p_match uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
      from team_members tm
      join futsal_matches cur on cur.id = p_match and cur.phase <> 'final' and tm.team_id in (cur.team_a, cur.team_b)
      join futsal_cards c on c.member_id = tm.id and c.kind = 'red' and c.match_id = public.futsal_prev_match(tm.team_id, cur.id)
     where tm.id = p_member)
$$;
revoke all on function public.futsal_is_suspended(bigint, uuid) from public, anon, authenticated;

-- ============================================================ 3. admin: buat pertandingan (tahap, grup, nomor, jam) ============================================================
drop function if exists public.admin_futsal_match_create(uuid, uuid, timestamptz, text);
create or replace function public.admin_futsal_match_create(
  p_team_a uuid, p_team_b uuid, p_kickoff timestamptz default null, p_label text default null,
  p_phase text default 'group', p_grp text default null, p_match_no int default null, p_slot text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_label text := nullif(btrim(coalesce(p_label, '')), ''); v_slot text := nullif(btrim(coalesce(p_slot, '')), ''); v_id uuid;
begin
  perform futsal_require_editor();   -- admin atau PIC
  if p_team_a is null or p_team_b is null or p_team_a = p_team_b then raise exception 'invalid_input'; end if;
  if v_label is not null and char_length(v_label) > 40 then raise exception 'invalid_input'; end if;
  if v_slot is not null and char_length(v_slot) > 20 then raise exception 'invalid_input'; end if;
  if p_phase not in ('group', 'semifinal', 'third', 'final') then raise exception 'invalid_phase'; end if;
  if p_grp is not null and (p_phase <> 'group' or p_grp !~ '^[A-Z]$') then raise exception 'invalid_input'; end if;
  if p_match_no is not null and p_match_no < 1 then raise exception 'invalid_input'; end if;
  if not exists (select 1 from teams where id = p_team_a) or not exists (select 1 from teams where id = p_team_b) then
    raise exception 'team_not_found';
  end if;
  if p_grp is not null then
    perform futsal_assign_group(p_team_a, p_grp);
    perform futsal_assign_group(p_team_b, p_grp);
  end if;
  insert into futsal_matches (team_a, team_b, kickoff_at, label, phase, grp, match_no, slot)
    values (p_team_a, p_team_b, p_kickoff, v_label, p_phase, p_grp, p_match_no, v_slot) returning id into v_id;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_create',
            jsonb_build_object('match_id', v_id, 'team_a', p_team_a, 'team_b', p_team_b, 'phase', p_phase, 'grp', p_grp, 'match_no', p_match_no));
  return v_id;
end $$;

-- ============================================================ 4. admin: impor jadwal ============================================================
-- p_rows = array objek {no, slot, stage, home, away}. `stage`: "Grup A", "Grup B", "Semifinal 1", "Perebutan Juara 3", "Final", ...
create or replace function public.admin_futsal_import_schedule(p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r record; v_a uuid; v_b uuid; v_phase text; v_grp text; v_existing futsal_matches;
  v_unknown text[] := '{}'; v_created int := 0; v_updated int := 0; v_skipped int := 0; v_placeholders int := 0;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 200 then
    raise exception 'invalid_input';
  end if;

  drop table if exists pg_temp._fut_imp;
  create temp table _fut_imp on commit drop as
    select x.no,
           nullif(btrim(coalesce(x.slot, '')), '') as slot,
           btrim(regexp_replace(coalesce(x.stage, ''), '\s+', ' ', 'g')) as stage,
           btrim(regexp_replace(coalesce(x.home, ''), '\s+', ' ', 'g')) as home,
           btrim(regexp_replace(coalesce(x.away, ''), '\s+', ' ', 'g')) as away
      from jsonb_to_recordset(p_rows) as x(no int, slot text, stage text, home text, away text);
  if exists (select 1 from _fut_imp where no is null or no < 1 or stage = '' or home = '' or away = '' or char_length(coalesce(slot, '')) > 20) then
    raise exception 'invalid_input';
  end if;

  -- 1) validasi semua dulu: tim yang bukan placeholder harus dikenal
  for r in select * from _fut_imp order by no loop
    if r.home ~* '^(juara|runner[- ]?up|kalah|menang)\M' or r.away ~* '^(juara|runner[- ]?up|kalah|menang)\M' then continue; end if;
    if not exists (select 1 from teams where lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(r.home)) then v_unknown := v_unknown || r.home; end if;
    if not exists (select 1 from teams where lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(r.away)) then v_unknown := v_unknown || r.away; end if;
  end loop;
  if cardinality(v_unknown) > 0 then
    return jsonb_build_object('ok', false, 'unknown', (select to_jsonb(array_agg(distinct u order by u)) from unnest(v_unknown) u));
  end if;

  -- 2) tulis
  for r in select * from _fut_imp order by no loop
    if r.home ~* '^(juara|runner[- ]?up|kalah|menang)\M' or r.away ~* '^(juara|runner[- ]?up|kalah|menang)\M' then
      v_placeholders := v_placeholders + 1;
      continue;
    end if;
    select id into v_a from teams where lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(r.home) limit 1;
    select id into v_b from teams where lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(r.away) limit 1;
    if v_a = v_b then raise exception 'invalid_input'; end if;
    v_grp := null;
    v_phase := case
      when r.stage ~* '^grup\M' then 'group'
      when r.stage ~* '^semi' then 'semifinal'
      when r.stage ~* 'juara 3' then 'third'
      when r.stage ~* '^final' then 'final'
      else null end;
    if v_phase is null then raise exception 'invalid_phase'; end if;
    if v_phase = 'group' then
      v_grp := upper(substring(r.stage from '(?i)^grup\s+([A-Za-z])\M'));
      if v_grp is null then raise exception 'invalid_input'; end if;
      perform futsal_assign_group(v_a, v_grp);
      perform futsal_assign_group(v_b, v_grp);
    end if;
    select * into v_existing from futsal_matches where match_no = r.no for update;
    if found then
      if v_existing.status <> 'scheduled' then
        v_skipped := v_skipped + 1;
      else
        update futsal_matches
           set team_a = v_a, team_b = v_b, phase = v_phase, grp = v_grp, slot = r.slot,
               label = case when v_phase = 'group' then null else r.stage end
         where id = v_existing.id;
        v_updated := v_updated + 1;
      end if;
    else
      insert into futsal_matches (team_a, team_b, phase, grp, match_no, slot, label)
        values (v_a, v_b, v_phase, v_grp, r.no, r.slot, case when v_phase = 'group' then null else r.stage end);
      v_created := v_created + 1;
    end if;
  end loop;

  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_import_schedule',
            jsonb_build_object('rows', jsonb_array_length(p_rows), 'created', v_created, 'updated', v_updated, 'skipped', v_skipped, 'placeholders', v_placeholders));
  return jsonb_build_object('ok', true, 'created', v_created, 'updated', v_updated, 'skipped', v_skipped, 'placeholders', v_placeholders);
end $$;

-- ============================================================ 5. admin: urutan lempar koin ============================================================
create or replace function public.admin_futsal_set_coin_order(p_team uuid, p_order int)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_order is not null and (p_order < 1 or p_order > 20) then raise exception 'invalid_input'; end if;
  update futsal_group_teams set coin_order = p_order where team_id = p_team;
  if not found then raise exception 'team_not_found'; end if;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_coin_order', jsonb_build_object('team_id', p_team, 'order', p_order));
end $$;

-- ============================================================ 5b. hapus pertandingan (status apa pun) ============================================================
create or replace function public.admin_futsal_match_delete(p_match uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches;
begin
  perform futsal_require_editor();   -- admin atau PIC
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  -- PIC hanya boleh menghapus pertandingan yang belum mulai; admin boleh status apa pun
  if app_role() is distinct from 'admin' and v.status <> 'scheduled' then raise exception 'match_not_scheduled'; end if;
  delete from futsal_matches where id = p_match;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_delete',
            jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'status', v.status, 'goals_a', v.goals_a, 'goals_b', v.goals_b));
end $$;

-- ============================================================ 6. buka ulang menghapus tanda WO ============================================================
create or replace function public.admin_futsal_match_reopen(p_match uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'finished' then raise exception 'match_not_finished'; end if;
  update futsal_matches set status = 'live', finished_at = null, wo_side = null where id = p_match;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_reopen', jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b));
end $$;

-- ============================================================ 7. Selesai dengan WO ============================================================
drop function if exists public.futsal_match_finish(uuid, text);
create or replace function public.futsal_match_finish(p_match uuid, p_result text, p_wo text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches; v_expected text;
begin
  perform futsal_require_editor();
  if p_result not in ('a', 'draw', 'b') or (p_wo is not null and p_wo not in ('a', 'b')) then raise exception 'invalid_input'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  v_expected := case when v.goals_a > v.goals_b then 'a' when v.goals_a < v.goals_b then 'b' else 'draw' end;
  if p_result <> v_expected then raise exception 'result_mismatch'; end if;
  -- babak gugur harus ada pemenang (tambahkan gol adu penalti ke skor bila seri)
  if v.phase <> 'group' and v_expected = 'draw' then raise exception 'knockout_draw'; end if;
  -- tim WO harus yang kalah menurut skor (juknis: skor 0-3 untuk tim WO)
  if p_wo is not null and v_expected <> (case p_wo when 'a' then 'b' else 'a' end) then raise exception 'wo_mismatch'; end if;
  update futsal_matches set status = 'finished', finished_at = now(), wo_side = p_wo where id = p_match;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_finish',
            jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'result', p_result, 'wo', p_wo, 'goals_a', v.goals_a, 'goals_b', v.goals_b));
end $$;

-- ============================================================ 8. baca ============================================================
-- Pertandingan beserta kartunya: live dahulu, lalu terjadwal (menurut nomor, lalu jam), lalu selesai (terbaru dahulu).
create or replace function public.futsal_matches_list()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(j order by ord, k0, k1, k2 desc), '[]'::jsonb) from (
    select
      case m.status when 'live' then 0 when 'scheduled' then 1 else 2 end as ord,
      case when m.status <> 'finished' then coalesce(m.match_no, 100000) end as k0,
      case when m.status = 'scheduled' then coalesce(m.kickoff_at, m.created_at) end as k1,
      case when m.status = 'finished' then m.finished_at end as k2,
      jsonb_build_object(
        'id', m.id, 'label', m.label, 'status', m.status, 'phase', m.phase, 'grp', m.grp, 'match_no', m.match_no, 'slot', m.slot, 'wo_side', m.wo_side,
        'team_a', jsonb_build_object('id', m.team_a, 'name', ta.name),
        'team_b', jsonb_build_object('id', m.team_b, 'name', tb.name),
        'goals_a', m.goals_a, 'goals_b', m.goals_b,
        'kickoff_at', m.kickoff_at, 'started_at', m.started_at, 'finished_at', m.finished_at,
        'cards', coalesce((
          select jsonb_agg(jsonb_build_object('id', c.id, 'team_id', c.team_id, 'member_id', c.member_id,
                                              'player', tm.name, 'kind', c.kind, 'second_yellow', c.from_second_yellow, 'created_at', c.created_at)
                           order by c.created_at, c.id)
            from futsal_cards c join team_members tm on tm.id = c.member_id where c.match_id = m.id), '[]'::jsonb),
        'suspended', case when m.status = 'finished' or m.phase = 'final' then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object('member_id', c.member_id, 'player', tm.name, 'team_id', c.team_id) order by tm.name)
            from futsal_cards c join team_members tm on tm.id = c.member_id
           where c.kind = 'red' and c.team_id in (m.team_a, m.team_b) and c.match_id = public.futsal_prev_match(c.team_id, m.id)), '[]'::jsonb) end) as j
    from futsal_matches m
    join teams ta on ta.id = m.team_a
    join teams tb on tb.id = m.team_b
  ) s
$$;

-- Klasemen fase grup: tim di grup atau di pertandingan tahap grup. Dihitung hanya dari pertandingan tahap grup yang selesai.
-- Urutan bawaan = aturan juknis: poin, selisih gol, kartu tersedikit, urutan koin, nama (urutan per grup dilakukan aplikasi).
create or replace function public.futsal_standings()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with fin as (
    select * from futsal_matches where phase = 'group' and status = 'finished'
  ), sides as (
    select team_a as team_id, goals_a as gf, goals_b as ga, coalesce(wo_side = 'a', false) as wo from fin
    union all
    select team_b, goals_b, goals_a, coalesce(wo_side = 'b', false) from fin
  ), agg as (
    select team_id,
           count(*)::int as played,
           (count(*) filter (where gf > ga))::int as won,
           (count(*) filter (where gf = ga))::int as drawn,
           (count(*) filter (where gf < ga and not wo))::int as lost,
           (count(*) filter (where wo))::int as wo,
           coalesce(sum(gf), 0)::int as gf,
           coalesce(sum(ga), 0)::int as ga
      from sides group by team_id
  ), joined as (
    select team_id from futsal_group_teams
    union select team_a from futsal_matches where phase = 'group'
    union select team_b from futsal_matches where phase = 'group'
  ), cards as (
    select c.team_id,
           (count(*) filter (where c.kind = 'yellow'))::int as yellow,
           (count(*) filter (where c.kind = 'red'))::int as red
      from futsal_cards c join futsal_matches m on m.id = c.match_id and m.phase = 'group'
     group by c.team_id
  ), rows_ as (
    select t.id as team_id, t.name, g.grp, g.coin_order,
           coalesce(a.played, 0) as played, coalesce(a.won, 0) as won, coalesce(a.drawn, 0) as drawn, coalesce(a.lost, 0) as lost, coalesce(a.wo, 0) as wo,
           coalesce(a.gf, 0) as gf, coalesce(a.ga, 0) as ga,
           coalesce(a.gf, 0) - coalesce(a.ga, 0) as gd,
           coalesce(a.won, 0) * 3 + coalesce(a.drawn, 0) - coalesce(a.wo, 0) as points,
           coalesce(c.yellow, 0) as yellow, coalesce(c.red, 0) as red,
           coalesce(c.yellow, 0) + coalesce(c.red, 0) as fair_play
      from joined j
      join teams t on t.id = j.team_id
      left join futsal_group_teams g on g.team_id = j.team_id
      left join agg a on a.team_id = j.team_id
      left join cards c on c.team_id = j.team_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', team_id, 'name', name, 'grp', grp, 'coin_order', coin_order,
           'played', played, 'won', won, 'drawn', drawn, 'lost', lost, 'wo', wo,
           'gf', gf, 'ga', ga, 'gd', gd, 'points', points, 'yellow', yellow, 'red', red, 'fair_play', fair_play)
         order by grp nulls last, points desc, gd desc, fair_play asc, coin_order nulls last, name), '[]'::jsonb)
    from rows_
$$;

-- ============================================================ 9. sanksi kartu (admin) ============================================================
create or replace function public.futsal_sanctions()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'team_id', x.team_id, 'name', t.name,
             'first_yellow', x.first_yellow, 'second_yellow', x.second_yellow, 'red', x.red) order by t.name)
      from (
        select team_id,
               (count(*) filter (where kind = 'yellow'))::int as first_yellow,
               (count(*) filter (where kind = 'red' and from_second_yellow))::int as second_yellow,
               (count(*) filter (where kind = 'red' and not from_second_yellow))::int as red
          from futsal_cards
         group by team_id
      ) x
      join teams t on t.id = x.team_id
  ), '[]'::jsonb);
end $$;

-- ============================================================ 10. kartu: kuning kedua = merah, skorsing, pemutihan ============================================================
drop function if exists public.futsal_card_add(uuid, bigint, text);
create or replace function public.futsal_card_add(p_match uuid, p_member bigint, p_kind text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches; v_team uuid; v_id bigint; v_kind text := p_kind; v_second boolean := false; v_is_final boolean;
begin
  perform futsal_require_editor();
  if p_kind not in ('yellow', 'red') then raise exception 'invalid_input'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  select team_id into v_team from team_members where id = p_member;
  if not found then raise exception 'member_not_found'; end if;
  if v_team not in (v.team_a, v.team_b) then raise exception 'member_not_in_match'; end if;
  if exists (select 1 from futsal_cards where match_id = p_match and member_id = p_member and kind = 'red') then
    raise exception 'member_sent_off';
  end if;
  if futsal_is_suspended(p_member, p_match) then raise exception 'member_suspended'; end if;
  v_is_final := (v.phase = 'final');
  -- kuning kedua (dalam "sebelum final" atau dalam "final", pemutihan) otomatis menjadi merah
  if p_kind = 'yellow' and exists (
       select 1 from futsal_cards c join futsal_matches m on m.id = c.match_id
        where c.member_id = p_member and c.kind = 'yellow' and (m.phase = 'final') = v_is_final) then
    v_kind := 'red';
    v_second := true;
  end if;
  insert into futsal_cards (match_id, team_id, member_id, kind, from_second_yellow)
    values (p_match, v_team, p_member, v_kind, v_second) returning id into v_id;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_card_add',
            jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'card_id', v_id, 'member_id', p_member, 'team_id', v_team,
                               'kind', v_kind, 'second_yellow', v_second));
  return jsonb_build_object('id', v_id, 'kind', v_kind, 'second_yellow', v_second);
end $$;

create or replace function public.futsal_card_remove(p_card bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare c futsal_cards; v futsal_matches; v_final boolean;
begin
  perform futsal_require_editor();
  select * into c from futsal_cards where id = p_card;
  if not found then raise exception 'card_not_found'; end if;
  select * into v from futsal_matches where id = c.match_id for update;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  v_final := (v.phase = 'final');
  -- kuning pertama tidak boleh hilang selama merah turunannya (kuning kedua) masih ada
  if c.kind = 'yellow' and exists (
       select 1 from futsal_cards r join futsal_matches m on m.id = r.match_id
        where r.member_id = c.member_id and r.kind = 'red' and r.from_second_yellow and (m.phase = 'final') = v_final) then
    raise exception 'remove_red_first';
  end if;
  delete from futsal_cards where id = p_card;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_card_remove',
            jsonb_build_object('match_id', c.match_id, 'team_a', v.team_a, 'team_b', v.team_b, 'card_id', p_card, 'team_id', c.team_id, 'member_id', c.member_id,
                               'kind', c.kind, 'second_yellow', c.from_second_yellow));
end $$;

-- Daftar pemain untuk pemilih kartu. Dengan `p_match`: tiap pemain juga memuat `suspended` (skorsing di pertandingan itu) dan `yellows` (kuning yang sudah
-- dimiliki dalam hitungan "sebelum final"/"final" sesuai pertandingan itu; >= 1 berarti kuning berikutnya menjadi merah).
drop function if exists public.futsal_roster(uuid);
create or replace function public.futsal_roster(p_team uuid, p_match uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_final boolean := false;
begin
  perform futsal_require_editor();
  if p_match is not null then select (phase = 'final') into v_final from futsal_matches where id = p_match; v_final := coalesce(v_final, false); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', m.id, 'name', m.name, 'is_captain', m.is_captain,
             'suspended', (p_match is not null and futsal_is_suspended(m.id, p_match)),
             'yellows', (select count(*)::int from futsal_cards c join futsal_matches fm on fm.id = c.match_id
                          where c.member_id = m.id and c.kind = 'yellow' and (fm.phase = 'final') = v_final))
           order by m.is_captain desc, lower(m.name))
      from team_members m where m.team_id = p_team), '[]'::jsonb);
end $$;

-- ============================================================ 10b. daftar tim untuk pemilih (admin/PIC) ============================================================
create or replace function public.futsal_teams()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform futsal_require_editor();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'grp', g.grp) order by t.name)
      from teams t left join futsal_group_teams g on g.team_id = t.id), '[]'::jsonb);
end $$;

-- ============================================================ 10c. bracket otomatis (admin) ============================================================
create or replace function public.admin_futsal_generate_knockout()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_sf int; v_ko int; v_groups text[]; g1 text; g2 text;
  a1 uuid; a2 uuid; b1 uuid; b2 uuid;
  sf1 futsal_matches; sf2 futsal_matches; w1 uuid; l1 uuid; w2 uuid; l2 uuid;
  r record;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select count(*) into v_sf from futsal_matches where phase = 'semifinal';
  select count(*) into v_ko from futsal_matches where phase in ('third', 'final');

  if v_sf = 0 then
    -- ---- langkah 1: semifinal dari klasemen fase grup ----
    if not exists (select 1 from futsal_matches where phase = 'group')
       or exists (select 1 from futsal_matches where phase = 'group' and status <> 'finished') then
      raise exception 'group_not_finished';
    end if;
    drop table if exists pg_temp._fut_rank;
    create temp table _fut_rank on commit drop as
      select team_id, grp, rn, pts, gd, fp, coin from (
        select (e->>'team_id')::uuid as team_id, e->>'grp' as grp,
               (e->>'points')::int as pts, (e->>'gd')::int as gd, (e->>'fair_play')::int as fp, coalesce((e->>'coin_order')::int, 2147483647) as coin,
               row_number() over (partition by e->>'grp' order by (e->>'points')::int desc, (e->>'gd')::int desc, (e->>'fair_play')::int asc,
                                  coalesce((e->>'coin_order')::int, 2147483647) asc, e->>'name') as rn
          from jsonb_array_elements(futsal_standings()) e where e->>'grp' is not null) x;
    select array_agg(distinct grp order by grp) into v_groups from _fut_rank;
    if v_groups is null or cardinality(v_groups) <> 2 or exists (select 1 from _fut_rank where grp = any (v_groups) group by grp having count(*) < 2) then
      raise exception 'group_not_ready';
    end if;
    g1 := v_groups[1]; g2 := v_groups[2];
    -- peringkat 1-2 dan 2-3 yang sama persis (belum diundi koin) harus diselesaikan dahulu
    for r in
      select a.grp from _fut_rank a join _fut_rank b on b.grp = a.grp and b.rn = a.rn + 1
       where a.rn in (1, 2) and a.pts = b.pts and a.gd = b.gd and a.fp = b.fp and a.coin = b.coin
    loop
      raise exception 'tie_unresolved';
    end loop;
    select team_id into a1 from _fut_rank where grp = g1 and rn = 1;
    select team_id into a2 from _fut_rank where grp = g1 and rn = 2;
    select team_id into b1 from _fut_rank where grp = g2 and rn = 1;
    select team_id into b2 from _fut_rank where grp = g2 and rn = 2;
    insert into futsal_matches (team_a, team_b, phase, label, match_no, slot)
      values (a1, b2, 'semifinal', 'Semifinal 1',
              case when not exists (select 1 from futsal_matches where match_no = 21) then 21 end, '10.35 - 10.47'),
             (b1, a2, 'semifinal', 'Semifinal 2',
              case when not exists (select 1 from futsal_matches where match_no = 22) then 22 end, '10.48 - 11.00');
    insert into audit_log (actor_id, action, payload)
      values (auth.uid(), 'futsal_generate_knockout', jsonb_build_object('stage', 'semifinal', 'created', 2));
    return jsonb_build_object('stage', 'semifinal', 'created', 2);
  end if;

  -- ---- langkah 2: final dan juara 3 dari hasil semifinal ----
  if v_sf <> 2 or v_ko > 0 then raise exception 'knockout_exists'; end if;
  select * into sf1 from futsal_matches where phase = 'semifinal' order by coalesce(match_no, 2147483647), created_at, id limit 1;
  select * into sf2 from futsal_matches where phase = 'semifinal' order by coalesce(match_no, 2147483647) desc, created_at desc, id desc limit 1;
  if sf1.status <> 'finished' or sf2.status <> 'finished' then raise exception 'semifinal_not_finished'; end if;
  if sf1.goals_a = sf1.goals_b or sf2.goals_a = sf2.goals_b then raise exception 'knockout_draw'; end if;
  w1 := case when sf1.goals_a > sf1.goals_b then sf1.team_a else sf1.team_b end;
  l1 := case when sf1.goals_a > sf1.goals_b then sf1.team_b else sf1.team_a end;
  w2 := case when sf2.goals_a > sf2.goals_b then sf2.team_a else sf2.team_b end;
  l2 := case when sf2.goals_a > sf2.goals_b then sf2.team_b else sf2.team_a end;
  insert into futsal_matches (team_a, team_b, phase, label, match_no, slot)
    values (l2, l1, 'third', 'Perebutan Juara 3',
            case when not exists (select 1 from futsal_matches where match_no = 23) then 23 end, '15.30 - 15.55'),
           (w1, w2, 'final', 'Final',
            case when not exists (select 1 from futsal_matches where match_no = 24) then 24 end, '16.00 - 16.25');
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_generate_knockout', jsonb_build_object('stage', 'final', 'created', 2));
  return jsonb_build_object('stage', 'final', 'created', 2);
end $$;

-- ============================================================ 11. reset hasil (admin): jadwal dan grup tetap ============================================================
create or replace function public.admin_futsal_reset()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_reset int; v_cards int; v_knockout int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select count(*) into v_reset from futsal_matches where phase = 'group' and (status <> 'scheduled' or goals_a <> 0 or goals_b <> 0 or wo_side is not null);
  select count(*) into v_cards from futsal_cards;
  select count(*) into v_knockout from futsal_matches where phase <> 'group';
  delete from futsal_cards where true;
  delete from futsal_matches where phase <> 'group';
  update futsal_matches
     set status = 'scheduled', goals_a = 0, goals_b = 0, started_at = null, finished_at = null, wo_side = null
   where phase = 'group';
  update futsal_group_teams set coin_order = null where coin_order is not null;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_reset', jsonb_build_object('matches', v_reset, 'cards', v_cards, 'knockout', v_knockout));
  return jsonb_build_object('matches', v_reset, 'cards', v_cards, 'knockout', v_knockout);
end $$;

-- ============================================================ 12. hapus semua pertandingan (admin): mulai dari nol ============================================================
create or replace function public.admin_futsal_delete_all()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_matches int; v_cards int; v_groups int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select count(*) into v_matches from futsal_matches;
  select count(*) into v_cards from futsal_cards;
  select count(*) into v_groups from futsal_group_teams;
  delete from futsal_cards where true;
  delete from futsal_matches where true;
  delete from futsal_group_teams where true;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_delete_all', jsonb_build_object('matches', v_matches, 'cards', v_cards, 'group_teams', v_groups));
  return jsonb_build_object('matches', v_matches, 'cards', v_cards, 'group_teams', v_groups);
end $$;

-- ============================================================ hak eksekusi ============================================================
do $$
declare f text;
begin
  foreach f in array array[
    'admin_futsal_match_create(uuid, uuid, timestamptz, text, text, text, int, text)', 'admin_futsal_import_schedule(jsonb)',
    'admin_futsal_set_coin_order(uuid, int)', 'admin_futsal_match_reopen(uuid)', 'admin_futsal_match_delete(uuid)', 'futsal_match_finish(uuid, text, text)',
    'futsal_matches_list()', 'futsal_standings()', 'futsal_sanctions()',
    'futsal_card_add(uuid, bigint, text)', 'futsal_card_remove(bigint)', 'futsal_roster(uuid, uuid)',
    'admin_futsal_reset()', 'admin_futsal_delete_all()', 'futsal_teams()', 'admin_futsal_generate_knockout()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- trigger sinyal realtime juga untuk keanggotaan grup / urutan koin
drop trigger if exists classmeet_notify_futsal_groups on public.futsal_group_teams;
create trigger classmeet_notify_futsal_groups after insert or update or delete on public.futsal_group_teams
  for each statement execute function public.classmeet_notify_futsal();

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
