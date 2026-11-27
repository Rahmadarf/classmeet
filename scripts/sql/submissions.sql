-- Pengumpulan lomba hari pertama: Scratch (game dari nol) dan Website. Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/submissions.sql
--
-- Tim menempel SATU link Google AI Studio per lomba. Boleh kirim ulang: kiriman terakhir yang dipakai (baris menimpa, hitungan
-- `submit_count` naik, link lama dan baru tercatat di audit_log). Admin membuka/menutup tiap lomba lewat `admin_set_submission_open`
-- (awalnya tertutup). Aturan hari (hanya hari 1) adalah aturan lapangan dan TIDAK ditegakkan sistem, sama seperti pic-lomba.sql.
--
-- Isi skrip:
--   1. submission_contests: saklar buka/tutup per lomba (terbaca semua pengguna masuk, tulis hanya lewat RPC admin).
--   2. submissions: satu baris per (tim, lomba); terbaca tim pemiliknya dan admin.
--   3. team_submit(contest, url): role `team`, lomba harus buka, link harus https ke aistudio.google.com atau ai.studio.
--   4. admin_set_submission_open(contest, open).
-- Galat: forbidden, invalid_input, invalid_link, submission_closed.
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
  url                text not null check (char_length(url) between 1 and 500),
  submit_count       int not null default 1 check (submit_count >= 1),
  first_submitted_at timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (team_id, contest)
);
create index if not exists submissions_contest_idx on public.submissions (contest, updated_at desc);

alter table public.submissions enable row level security;
drop policy if exists submissions_read on public.submissions;
create policy submissions_read on public.submissions for select to authenticated
  using (team_id = auth.uid() or app_role() = 'admin');
revoke all on public.submissions from anon, authenticated;
grant select on public.submissions to authenticated;
grant all on public.submissions to service_role;

-- ---------- 3. kirim (tim) ----------
create or replace function public.team_submit(p_contest text, p_url text)
returns public.submissions
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_url  text := btrim(coalesce(p_url, ''));
  v_open boolean;
  v_old  text;
  v_row  public.submissions;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_contest is null or p_contest not in ('scratch', 'website') then raise exception 'invalid_input'; end if;

  select is_open into v_open from submission_contests where contest = p_contest;
  if not coalesce(v_open, false) then raise exception 'submission_closed'; end if;

  -- https saja, host tepat aistudio.google.com atau ai.studio (tanpa userinfo/port), tanpa spasi, maks 500 karakter
  if char_length(v_url) > 500 or v_url !~* '^https://(aistudio\.google\.com|ai\.studio)(/[^[:space:]]*)?$' then
    raise exception 'invalid_link';
  end if;

  select url into v_old from submissions where team_id = v_uid and contest = p_contest;

  insert into submissions (team_id, contest, url)
  values (v_uid, p_contest, v_url)
  on conflict (team_id, contest) do update
    set url = excluded.url, submit_count = submissions.submit_count + 1, updated_at = now()
  returning * into v_row;

  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'submission_sent',
          jsonb_build_object('contest', p_contest, 'url', v_url, 'previous_url', v_old, 'submit_count', v_row.submit_count));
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

revoke all on function public.team_submit(text, text), public.admin_set_submission_open(text, boolean) from public, anon;
grant execute on function public.team_submit(text, text), public.admin_set_submission_open(text, boolean) to authenticated;
