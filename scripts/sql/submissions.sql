-- Pengumpulan lomba hari pertama: Scratch (game dari nol) dan Website. Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/submissions.sql
--
-- Tim mengisi Judul, Deskripsi, dan SATU link Google AI Studio per lomba. Boleh kirim ulang: kiriman terakhir yang dipakai (baris menimpa, hitungan
-- `submit_count` naik, link lama dan baru tercatat di audit_log). Admin membuka/menutup tiap lomba lewat `admin_set_submission_open`
-- (awalnya tertutup). Aturan hari (hanya hari 1) adalah aturan lapangan dan TIDAK ditegakkan sistem, sama seperti pic-lomba.sql.
--
-- Isi skrip:
--   1. submission_contests: saklar buka/tutup per lomba (terbaca semua pengguna masuk, tulis hanya lewat RPC admin).
--   2. submissions: satu baris per (tim, lomba); terbaca tim pemiliknya dan admin.
--   3. team_submit(contest, url, title, description): role `team`, lomba harus buka, link satu atau lebih (satu per baris; sejak 30 Nov TANPA validasi bentuk,
--      hanya tidak kosong dan maks 2000 karakter), judul 2-100 karakter, deskripsi 10-5000 karakter (batas naik dari 1000 pada 11 Des; 27 Nov: judul dan deskripsi ditambahkan; fungsi lama tanpa
--      keduanya dihapus; kolomnya boleh kosong di tabel supaya kiriman lama yang hanya berisi link tetap terbaca).
--   4. admin_set_submission_open(contest, open) dan, sejak 29 Nov, admin_set_submissions_open(open) untuk semua lomba sekaligus.
--   5. admin_reset_submissions(): admin menghapus SEMUA kiriman semua tim (kedua lomba); saklar buka/tutup tidak berubah.
-- Galat: forbidden, invalid_input, invalid_link, invalid_title, invalid_description, submission_closed.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ---------- 1. saklar lomba ----------
create table if not exists public.submission_contests (
  contest    text primary key check (contest in ('scratch', 'website')),
  is_open    boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.submission_contests (contest) values ('scratch'), ('website') on conflict (contest) do nothing;

alter table public.submission_contests enable row level security;
drop policy if exists submission_contests_read on public.submission_contests;
create policy submission_contests_read on public.submission_contests for select to authenticated using (true);
revoke all on public.submission_contests from anon, authenticated;
grant select on public.submission_contests to authenticated;
grant all on public.submission_contests to service_role;

-- ---------- 2. kiriman ----------
create table if not exists public.submissions (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid not null references public.teams (id) on delete cascade,
  contest            text not null references public.submission_contests (contest),
  url                text not null check (char_length(url) between 1 and 2000),
  submit_count       int not null default 1 check (submit_count >= 1),
  first_submitted_at timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (team_id, contest)
);
-- 27 Nov: judul dan deskripsi proyek. Kosong hanya untuk kiriman lama; kiriman baru lewat team_submit selalu mengisinya.
alter table public.submissions add column if not exists title text
  check (title is null or char_length(title) between 2 and 100);
alter table public.submissions add column if not exists description text
  check (description is null or char_length(description) between 10 and 5000);
-- 11 Des: batas deskripsi naik dari 1000 ke 5000. Basis data lama memakai batas 1000 (nama bawaan submissions_description_check): ganti. Idempoten.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'public.submissions'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%char_length(description)%' and conname <> 'submissions_description_len_check' loop
    execute format('alter table public.submissions drop constraint %I', r.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.submissions'::regclass and conname = 'submissions_description_len_check') then
    alter table public.submissions add constraint submissions_description_len_check
      check (description is null or char_length(description) between 10 and 5000);
  end if;
end $$;
-- 30 Nov: `url` memuat SATU ATAU LEBIH link (satu per baris, tanpa validasi bentuk) dan batasnya naik dari 500 ke 2000. Basis data lama
-- memakai batas 500 (nama bawaan submissions_url_check): ganti dengan batas baru. Idempoten.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'public.submissions'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%char_length(url)%' and conname <> 'submissions_url_len_check' loop
    execute format('alter table public.submissions drop constraint %I', r.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.submissions'::regclass and conname = 'submissions_url_len_check') then
    alter table public.submissions add constraint submissions_url_len_check check (char_length(url) between 1 and 2000);
  end if;
end $$;
create index if not exists submissions_contest_idx on public.submissions (contest, updated_at desc);

alter table public.submissions enable row level security;
drop policy if exists submissions_read on public.submissions;
create policy submissions_read on public.submissions for select to authenticated
  using (team_id = auth.uid() or app_role() = 'admin');
revoke all on public.submissions from anon, authenticated;
grant select on public.submissions to authenticated;
grant all on public.submissions to service_role;

-- ---------- 3. kirim (tim) ----------
drop function if exists public.team_submit(text, text);
create or replace function public.team_submit(p_contest text, p_url text, p_title text, p_description text)
returns public.submissions
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  -- link: satu atau lebih, satu per baris; CRLF jadi LF, spasi/tab di ujung tiap baris dipangkas, baris kosong dibuang
  v_url   text := array_to_string(array(
                    select btrim(l, E' \t') from unnest(string_to_array(
                      replace(replace(coalesce(p_url, ''), E'\r\n', E'\n'), E'\r', E'\n'), E'\n')) as l
                     where btrim(l, E' \t') <> ''), E'\n');
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_desc  text := btrim(replace(replace(coalesce(p_description, ''), E'\r\n', E'\n'), E'\r', E'\n'));
  v_open  boolean;
  v_old   text;
  v_oldt  text;
  v_row   public.submissions;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_contest is null or p_contest not in ('scratch', 'website') then raise exception 'invalid_input'; end if;

  select is_open into v_open from submission_contests where contest = p_contest;
  if not coalesce(v_open, false) then raise exception 'submission_closed'; end if;

  -- tanpa validasi bentuk link (30 Nov): tim boleh mengirim beberapa link sekaligus; hanya tidak boleh kosong dan maks 2000 karakter
  if char_length(v_url) < 1 or char_length(v_url) > 2000 then
    raise exception 'invalid_link';
  end if;
  if char_length(v_title) < 2 or char_length(v_title) > 100 then raise exception 'invalid_title'; end if;
  if char_length(v_desc) < 10 or char_length(v_desc) > 5000 then raise exception 'invalid_description'; end if;

  select url, title into v_old, v_oldt from submissions where team_id = v_uid and contest = p_contest;

  insert into submissions (team_id, contest, url, title, description)
  values (v_uid, p_contest, v_url, v_title, v_desc)
  on conflict (team_id, contest) do update
    set url = excluded.url, title = excluded.title, description = excluded.description,
        submit_count = submissions.submit_count + 1, updated_at = now()
  returning * into v_row;

  -- Deskripsi sengaja tidak dicatat (panjang); judul dan link lama/baru cukup untuk menelusuri perubahan.
  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'submission_sent',
          jsonb_build_object('contest', p_contest, 'url', v_url, 'previous_url', v_old,
                             'title', v_title, 'previous_title', v_oldt, 'submit_count', v_row.submit_count));
  return v_row;
end $$;

-- ---------- 4. saklar (admin) ----------
create or replace function public.admin_set_submission_open(p_contest text, p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_before boolean;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_contest is null or p_open is null then raise exception 'invalid_input'; end if;

  select is_open into v_before from submission_contests where contest = p_contest for update;
  if not found then raise exception 'invalid_input'; end if;

  if v_before is distinct from p_open then
    update submission_contests set is_open = p_open, updated_at = now() where contest = p_contest;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'submission_toggled', jsonb_build_object('contest', p_contest, 'is_open', p_open));
  end if;
  return p_open;
end $$;

-- 29 Nov: satu tombol buka/tutup untuk SEMUA lomba. Kedua lomba berubah dalam satu transaksi; audit `submission_toggled` tetap
-- dicatat per lomba yang benar-benar berubah (lomba yang sudah di keadaan itu dilewati). `admin_set_submission_open` per lomba tetap ada.
create or replace function public.admin_set_submissions_open(p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_contest text;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_open is null then raise exception 'invalid_input'; end if;

  for v_contest in
    select contest from submission_contests where is_open is distinct from p_open order by contest for update
  loop
    update submission_contests set is_open = p_open, updated_at = now() where contest = v_contest;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'submission_toggled', jsonb_build_object('contest', v_contest, 'is_open', p_open));
  end loop;
  return p_open;
end $$;

-- ---------- 5. reset semua kiriman (admin) ----------
-- Menghapus semua baris `submissions` (kedua lomba, semua tim) dalam satu transaksi. Saklar buka/tutup tidak disentuh. Tim bisa mengirim lagi
-- dari awal bila lomba terbuka. Audit `submissions_reset` memuat jumlah baris yang dihapus per lomba (judul dan link tidak disimpan).
create or replace function public.admin_reset_submissions()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_scratch int; v_website int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select count(*) filter (where contest = 'scratch'), count(*) filter (where contest = 'website')
    into v_scratch, v_website from submissions;
  delete from submissions where true;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'submissions_reset', jsonb_build_object('scratch', v_scratch, 'website', v_website));
  return jsonb_build_object('scratch', v_scratch, 'website', v_website);
end $$;

revoke all on function public.team_submit(text, text, text, text), public.admin_set_submission_open(text, boolean),
  public.admin_set_submissions_open(boolean), public.admin_reset_submissions() from public, anon;
grant execute on function public.team_submit(text, text, text, text), public.admin_set_submission_open(text, boolean),
  public.admin_set_submissions_open(boolean), public.admin_reset_submissions() to authenticated;
