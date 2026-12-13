-- Classmeet CTF (kompetisi logika 3 jam). Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/ctf.sql
--
-- Modul ini TERPISAH dari permainan trading: jam sendiri (`ctf_event`, bukan `game_settings`), skor sendiri (CTF Points),
-- dan TIDAK menyentuh teams.cash, payouts, transactions (saldo Classmeet tetap milik sistem lama).
--
-- Isi skrip:
--   1. Tabel: ctf_event (jam), ctf_phases, ctf_challenges, ctf_challenge_flags (rahasia), ctf_hints, ctf_hint_unlocks,
--      ctf_submissions (semua percobaan), ctf_solves (satu poin per tim per challenge), ctf_adjustments, ctf_announcements.
--      RLS aktif, TIDAK ADA grant ke anon/authenticated: semua baca/tulis lewat RPC SECURITY DEFINER.
--   2. Fungsi internal (tak bisa dipanggil klien): ctf_norm, ctf_clock, ctf_phase_rank, ctf_unlocked, ctf_scoreboard.
--   3. RPC tim: ctf_get_state, ctf_list_challenges, ctf_get_challenge, ctf_submit_flag, ctf_unlock_hint, ctf_leaderboard,
--      ctf_list_announcements.
--   4. RPC admin: admin_ctf_set_state, admin_ctf_start_phase, admin_ctf_save_phases, admin_ctf_save_challenge, admin_ctf_set_status,
--      admin_ctf_duplicate, admin_ctf_test_flag, admin_ctf_import_challenges, admin_ctf_list_challenges, admin_ctf_get_challenge,
--      admin_ctf_submissions, admin_ctf_results, admin_ctf_adjust_score, admin_ctf_post_announcement, admin_ctf_reset.
-- Galat: forbidden, invalid_input, invalid_state_transition, ctf_not_started, ctf_paused, ctf_finished, ctf_running,
--   challenge_not_found, challenge_locked, rate_limited, hint_not_found, hint_order, already_solved, reason_required,
--   challenge_has_solves, hint_in_use, no_flag, ctf_locked.
-- Aturan skor: poin challenge dikurangi biaya hint yang dibuka untuk challenge itu, dihitung SEKALI saat solve (min 0).
--   Penalti tidak pernah dipotong ganda. Hint di fase `hints_free` biayanya 0 saat dibuka.
-- Skor dinamis (sistem permainan v2): poin challenge turun `decay_pct` untuk tiap tim yang sudah solve lebih dulu (minimal
--   `decay_floor_pct` dari poin dasar; challenge berkesulitan `final` tidak turun), DIKUNCI saat tim itu solve. Tim pertama
--   mendapat bonus First Blood `first_blood_pct` dari poin dasar (tidak dikurangi penalti hint). Ketiganya di `ctf_event`,
--   diubah lewat admin_ctf_save_scoring hanya saat setup. Dua tim yang solve bersamaan diurutkan kunci per-challenge.
-- Soal berantai: `ctf_challenge_requires` (challenge terbuka bila SEMUA prasyarat berstatus terbit sudah di-solve timnya,
--   di atas aturan fase). Siklus ditolak (`requires_cycle`).
-- Layar publik: peran `display` boleh membaca ctf_get_state, ctf_leaderboard, ctf_list_announcements, ctf_activity.
--   Papan skor publik (tim dan display) dan feed bisa DIBEKUKAN admin (`scoreboard_frozen_at`): dihitung sampai saat beku.
--   Admin selalu melihat data langsung; skor dan jumlah solve tim sendiri (`me`) tetap langsung, hanya peringkat yang beku.
-- Soal terminal (kind 'terminal'): peserta mengetik perintah di terminal SIMULASI. Database menerjemahkan sejumlah perintah terbatas
--   (ls, cat, cd, grep, base64, tr, dst., plus pipe) di atas file virtual buatan admin (ctf_terminal_files) dan perintah skrip
--   (ctf_terminal_scripts). TIDAK ADA eksekusi shell sungguhan. Isi file dan skrip rahasia (tanpa grant); bagian publik ada di
--   config.terminal. RPC: ctf_terminal_exec (tim: jam open, soal terbit/terbuka, 30 perintah per 20 dtk), admin_ctf_terminal_exec
--   (kotak coba), admin_ctf_terminal_log. Flag tetap dinilai ctf_submit_flag. Catatan: tidak ada statement_timeout khusus di dalam
--   fungsi (tidak berlaku untuk pernyataan yang sedang berjalan); batas panjang pola/isi/output dan timeout peran PostgREST yang menjaga.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. tabel ============================================================
create table if not exists public.ctf_event (
  id               boolean primary key default true check (id),
  state            text not null default 'setup' check (state in ('setup', 'open', 'paused', 'finished')),
  started_at       timestamptz,
  paused_at        timestamptz,
  ended_at         timestamptz,
  total_paused_sec int not null default 0 check (total_paused_sec >= 0),
  updated_at       timestamptz not null default now()
);
insert into public.ctf_event (id) values (true) on conflict (id) do nothing;
alter table public.ctf_event
  add column if not exists decay_pct           int not null default 8  check (decay_pct between 0 and 100),
  add column if not exists decay_floor_pct     int not null default 50 check (decay_floor_pct between 0 and 100),
  add column if not exists first_blood_pct     int not null default 20 check (first_blood_pct between 0 and 100),
  add column if not exists scoreboard_frozen_at timestamptz;

create table if not exists public.ctf_phases (
  id           int generated always as identity primary key,
  name         text not null check (char_length(name) between 1 and 60),
  position     int not null default 0,
  duration_min int not null check (duration_min between 1 and 600),
  hints_free   boolean not null default false
);
insert into public.ctf_phases (name, position, duration_min, hints_free)
select v.name, v.position, v.duration_min, v.hints_free
from (values ('Warm-up', 1, 30, true), ('Main Challenge', 2, 60, false), ('Strategy & Special', 3, 50, false),
             ('Final Challenge', 4, 40, false)) as v(name, position, duration_min, hints_free)
where not exists (select 1 from public.ctf_phases);

create table if not exists public.ctf_challenges (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(title) between 1 and 120),
  category     text not null check (category in ('logic', 'crypto', 'observation', 'algorithm', 'deduction', 'final')),
  difficulty   text not null check (difficulty in ('easy', 'normal', 'medium', 'hard', 'expert', 'final')),
  description  text not null default '' check (char_length(description) <= 8000),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  points       int not null check (points between 0 and 10000),
  kind         text not null default 'text' check (kind in ('text', 'number', 'choice', 'sequence', 'cipher', 'terminal')),
  config       jsonb not null default '{}'::jsonb,
  attachments  jsonb not null default '[]'::jsonb,
  phase_id     int references public.ctf_phases (id) on delete set null,
  position     int not null default 0,
  unlock_mode  text not null default 'open' check (unlock_mode in ('open', 'phase')),
  status       text not null default 'draft' check (status in ('draft', 'published', 'hidden', 'archived')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists ctf_challenges_status_idx on public.ctf_challenges (status, phase_id, position);

-- Flag disimpan terpisah, tanpa satu pun grant: tidak pernah ikut terbaca lewat select tabel challenge.
create table if not exists public.ctf_challenge_flags (
  id           int generated always as identity primary key,
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  flag         text not null check (char_length(flag) between 1 and 200),
  unique (challenge_id, flag)
);

create table if not exists public.ctf_hints (
  id           int generated always as identity primary key,
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  level        int not null check (level between 1 and 5),
  body         text not null check (char_length(body) between 1 and 1000),
  cost         int not null default 0 check (cost between 0 and 1000),
  unique (challenge_id, level)
);

create table if not exists public.ctf_hint_unlocks (
  team_id      uuid not null references public.teams (id) on delete cascade,
  hint_id      int not null references public.ctf_hints (id) on delete cascade,
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  cost_paid    int not null check (cost_paid >= 0),
  unlocked_at  timestamptz not null default now(),
  primary key (team_id, hint_id)
);

create table if not exists public.ctf_submissions (
  id           bigint generated always as identity primary key,
  team_id      uuid not null references public.teams (id) on delete cascade,
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  answer       text not null check (char_length(answer) <= 200),
  is_correct   boolean not null,
  created_at   timestamptz not null default now()
);
create index if not exists ctf_submissions_team_idx on public.ctf_submissions (team_id, challenge_id, created_at desc);
create index if not exists ctf_submissions_time_idx on public.ctf_submissions (created_at desc);

create table if not exists public.ctf_solves (
  team_id        uuid not null references public.teams (id) on delete cascade,
  challenge_id   uuid not null references public.ctf_challenges (id) on delete cascade,
  points_awarded int not null check (points_awarded >= 0),
  hint_penalty   int not null default 0 check (hint_penalty >= 0),
  solved_at      timestamptz not null default now(),
  primary key (team_id, challenge_id)
);
-- Skor dinamis: urutan solve (1 = First Blood), bonus, dan poin dinamis sebelum penalti. Baris lama: null/0.
alter table public.ctf_solves
  add column if not exists solve_rank    int,
  add column if not exists bonus_points  int not null default 0 check (bonus_points >= 0),
  add column if not exists base_awarded  int;

-- Prasyarat challenge: `challenge_id` baru terbuka setelah semua `requires_id` (yang terbit) di-solve tim.
create table if not exists public.ctf_challenge_requires (
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  requires_id  uuid not null references public.ctf_challenges (id) on delete cascade,
  primary key (challenge_id, requires_id),
  check (challenge_id <> requires_id)
);
create index if not exists ctf_challenge_requires_req_idx on public.ctf_challenge_requires (requires_id);

-- Tipe soal `terminal`: file virtual, perintah skrip, dan catatan perintah. Isi file dan skrip RAHASIA (tanpa grant); bagian publik
-- (intro, folder awal, perintah boleh, cue) ada di ctf_challenges.config.terminal.
alter table public.ctf_challenges drop constraint if exists ctf_challenges_kind_check;
alter table public.ctf_challenges add constraint ctf_challenges_kind_check
  check (kind in ('text', 'number', 'choice', 'sequence', 'cipher', 'terminal'));

create table if not exists public.ctf_terminal_files (
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  path         text not null check (char_length(path) <= 200 and path ~ '^/[A-Za-z0-9._ /-]*$'),
  is_dir       boolean not null default false,
  content      text not null default '' check (char_length(content) <= 4000),
  primary key (challenge_id, path)
);

create table if not exists public.ctf_terminal_scripts (
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  position     int not null,
  line         text not null check (char_length(line) between 1 and 200),
  output       text not null default '' check (char_length(output) <= 4000),
  cue          text not null default '' check (char_length(cue) <= 120),
  primary key (challenge_id, position),
  unique (challenge_id, line)
);

create table if not exists public.ctf_terminal_log (
  id           bigint generated always as identity primary key,
  team_id      uuid not null references public.teams (id) on delete cascade,
  challenge_id uuid not null references public.ctf_challenges (id) on delete cascade,
  line         text not null check (char_length(line) <= 200),
  ok           boolean not null,
  created_at   timestamptz not null default now()
);
create index if not exists ctf_terminal_log_team_idx on public.ctf_terminal_log (team_id, challenge_id, created_at desc);
create index if not exists ctf_terminal_log_time_idx on public.ctf_terminal_log (created_at desc);

create table if not exists public.ctf_adjustments (
  id         bigint generated always as identity primary key,
  team_id    uuid not null references public.teams (id) on delete cascade,
  delta      int not null check (delta <> 0 and delta between -10000 and 10000),
  reason     text not null check (char_length(reason) between 3 and 300),
  actor_id   uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.ctf_announcements (
  id         bigint generated always as identity primary key,
  body       text not null check (char_length(body) between 1 and 500),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['ctf_event', 'ctf_phases', 'ctf_challenges', 'ctf_challenge_flags', 'ctf_hints', 'ctf_hint_unlocks',
                           'ctf_submissions', 'ctf_solves', 'ctf_adjustments', 'ctf_announcements', 'ctf_challenge_requires',
                           'ctf_terminal_files', 'ctf_terminal_scripts', 'ctf_terminal_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 2. fungsi internal ============================================================
-- Normalisasi jawaban: spasi dirapikan, huruf kecil, pembungkus FLAG{...} opsional dibuang.
create or replace function public.ctf_norm(t text)
returns text language sql immutable set search_path = public
as $$
  select lower(btrim(coalesce(
    (regexp_match(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')), '^flag\{(.*)\}$', 'i'))[1],
    btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g'))
  )))
$$;

-- Urutan fase (1..n) menurut (position, id); null bila fase tidak ada.
create or replace function public.ctf_phase_rank(p_phase int)
returns int language sql stable security definer set search_path = public
as $$
  select (select count(*)::int from ctf_phases q where (q.position, q.id) <= (p.position, p.id))
  from ctf_phases p where p.id = p_phase
$$;

-- Jam kompetisi. `state` = keadaan EFEKTIF: open yang waktunya habis dianggap finished (submission otomatis tertutup).
create or replace function public.ctf_clock()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  e        ctf_event;
  ph       ctf_phases;
  v_total  int;
  v_el     int;
  v_state  text;
  v_cum    int := 0;
  v_start  int;
  v_phase  jsonb := null;
  v_phases jsonb := '[]'::jsonb;
  v_found  boolean := false;
begin
  select * into e from ctf_event where id;
  select coalesce(sum(duration_min), 0) * 60 into v_total from ctf_phases;

  v_el := case e.state
    when 'setup'    then 0
    when 'open'     then floor(extract(epoch from now() - e.started_at))::int - e.total_paused_sec
    when 'paused'   then floor(extract(epoch from e.paused_at - e.started_at))::int - e.total_paused_sec
    else                 floor(extract(epoch from e.ended_at - e.started_at))::int - e.total_paused_sec
  end;
  v_el := greatest(coalesce(v_el, 0), 0);
  if v_total > 0 then v_el := least(v_el, v_total); end if;
  v_state := e.state;
  if v_state = 'open' and v_total > 0 and v_el >= v_total then v_state := 'finished'; end if;

  for ph in select * from ctf_phases order by position, id loop
    v_start := v_cum;
    v_cum := v_cum + ph.duration_min * 60;
    v_phases := v_phases || jsonb_build_object('id', ph.id, 'name', ph.name, 'duration_min', ph.duration_min,
                                               'hints_free', ph.hints_free, 'starts_sec', v_start);
    if not v_found and (v_el < v_cum or v_cum >= v_total) then
      v_found := true;
      v_phase := jsonb_build_object('id', ph.id, 'name', ph.name, 'hints_free', ph.hints_free,
                                    'starts_sec', v_start, 'ends_in_sec', greatest(v_cum - v_el, 0));
    end if;
  end loop;
  if v_state = 'setup' then v_phase := null; end if;

  return jsonb_build_object(
    'state', v_state, 'raw_state', e.state, 'elapsed_sec', v_el, 'total_sec', v_total,
    'remaining_sec', greatest(v_total - v_el, 0), 'started_at', e.started_at,
    'server_now_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'phase', v_phase, 'phases', v_phases,
    'frozen', e.scoreboard_frozen_at is not null, 'frozen_at', e.scoreboard_frozen_at,
    'scoring', jsonb_build_object('decay_pct', e.decay_pct, 'floor_pct', e.decay_floor_pct, 'first_blood_pct', e.first_blood_pct));
end $$;

-- Challenge sudah terbuka? (unlock_mode 'phase' menunggu fasenya tiba.)
create or replace function public.ctf_unlocked(p_phase int, p_mode text, p_clock jsonb)
returns boolean language sql stable security definer set search_path = public
as $$
  select case
    when p_mode = 'open' or p_phase is null then true
    when p_clock->'phase' is null or p_clock->'phase' = 'null'::jsonb then false
    else coalesce(public.ctf_phase_rank(p_phase) <= public.ctf_phase_rank((p_clock->'phase'->>'id')::int), true)
  end
$$;

-- Papan skor semua tim. Urutan: skor, jumlah solved, waktu event skor terakhir (lebih awal menang).
-- `p_as_of` (opsional) menghitung papan skor "sampai saat itu" (solve dan koreksi sesudahnya diabaikan): dipakai saat dibekukan.
drop function if exists public.ctf_scoreboard();
create or replace function public.ctf_scoreboard(p_as_of timestamptz default null)
returns table (rank int, team_id uuid, name text, score int, solved int, last_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select rank() over (order by x.score desc, x.solved desc, x.last_at asc nulls last)::int,
         x.id, x.name, x.score, x.solved, x.last_at
  from (
    select t.id, t.name,
           (coalesce((select sum(s.points_awarded) from ctf_solves s
                       where s.team_id = t.id and (p_as_of is null or s.solved_at <= p_as_of)), 0)
            + coalesce((select sum(a.delta) from ctf_adjustments a
                         where a.team_id = t.id and (p_as_of is null or a.created_at <= p_as_of)), 0))::int as score,
           (select count(*) from ctf_solves s where s.team_id = t.id and (p_as_of is null or s.solved_at <= p_as_of))::int as solved,
           greatest((select max(s.solved_at) from ctf_solves s where s.team_id = t.id and (p_as_of is null or s.solved_at <= p_as_of)),
                    (select max(a.created_at) from ctf_adjustments a where a.team_id = t.id and (p_as_of is null or a.created_at <= p_as_of))) as last_at
    from teams t
  ) x
$$;

-- Batas waktu papan skor PUBLIK: saat dibekukan = saat beku; null = langsung. Admin selalu melihat data langsung.
create or replace function public.ctf_public_cutoff()
returns timestamptz language sql stable security definer set search_path = public
as $$
  select case when app_role() = 'admin' then null else (select scoreboard_frozen_at from ctf_event where id) end
$$;

-- Poin dinamis (sebelum penalti hint) untuk solve berikutnya: turun `decay_pct` per tim yang sudah solve (minimal
-- `decay_floor_pct` dari poin dasar). Challenge `final` tidak turun. Aritmetika bilangan bulat, dibulatkan ke atas pada .5
-- (cermin `dynamicPoints` di lib/ctf/view.ts).
create or replace function public.ctf_dynamic_points(p_base int, p_difficulty text, p_prior int)
returns int language sql stable security definer set search_path = public
as $$
  select case
    when p_difficulty = 'final' or coalesce(p_prior, 0) <= 0 then p_base
    else (p_base * greatest(e.decay_floor_pct, 100 - e.decay_pct * p_prior) + 50) / 100
  end
  from ctf_event e where e.id
$$;

-- Semua prasyarat challenge yang TERBIT sudah di-solve tim? (Prasyarat draft/hidden/archived diabaikan agar tidak mengunci selamanya.)
create or replace function public.ctf_prereqs_met(p_team uuid, p_challenge uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select not exists (
    select 1
    from ctf_challenge_requires r
    join ctf_challenges rc on rc.id = r.requires_id and rc.status = 'published'
    where r.challenge_id = p_challenge
      and not exists (select 1 from ctf_solves s where s.team_id = p_team and s.challenge_id = r.requires_id))
$$;

-- Ganti daftar prasyarat satu challenge: maks 5, bukan diri sendiri, semuanya ada, dan tanpa siklus (requires_cycle).
create or replace function public.ctf_apply_requires(p_id uuid, p_req uuid[])
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_req   uuid[] := coalesce((select array_agg(distinct x) from unnest(p_req) x), '{}');
  v_cycle boolean;
begin
  if coalesce(array_length(v_req, 1), 0) > 5 then raise exception 'invalid_input'; end if;
  if p_id = any (v_req) then raise exception 'invalid_input'; end if;
  if coalesce(array_length(v_req, 1), 0) > 0 then
    if (select count(*) from ctf_challenges where id = any (v_req)) <> array_length(v_req, 1) then raise exception 'invalid_input'; end if;
    -- Siklus: p_id menjadi leluhur dari salah satu prasyarat barunya.
    with recursive up(id) as (
      select unnest(v_req)
      union
      select q.requires_id from ctf_challenge_requires q join up on q.challenge_id = up.id
    )
    select exists (select 1 from up where id = p_id) into v_cycle;
    if v_cycle then raise exception 'requires_cycle'; end if;
  end if;
  delete from ctf_challenge_requires where challenge_id = p_id and requires_id <> all (v_req);
  insert into ctf_challenge_requires (challenge_id, requires_id) select p_id, x from unnest(v_req) x on conflict do nothing;
end $$;


-- ---------------------------------------------------------------- terminal (tipe soal `terminal`) ----------------------------------------------------------------
-- Penerjemah perintah TERBATAS di atas data admin (ctf_terminal_files / ctf_terminal_scripts). TIDAK ADA eksekusi shell sungguhan.
-- Pengurai baris perintah (kutip, pipe) ada di lib/ctf/terminal.ts; database tetap memvalidasi pipeline yang diterimanya.
create or replace function public.ctf_term_builtins()
returns text[] language sql immutable
as $$ select array['pwd','cd','ls','cat','head','tail','grep','wc','echo','base64','find','tr','sort','uniq','rev','whoami','hostname','help'] $$;

-- Path admin (absolut, tanpa ..): dirapikan, atau null bila tidak sah.
create or replace function public.ctf_term_clean_path(p text)
returns text language plpgsql immutable set search_path = public
as $$
declare
  v_out text[] := '{}';
  s     text;
begin
  if p is null or char_length(p) > 200 or p !~ '^/[A-Za-z0-9._ /-]*$' then return null; end if;
  foreach s in array string_to_array(p, '/') loop
    if s = '' or s = '.' then continue;
    elsif s = '..' or btrim(s) <> s then return null;
    else v_out := v_out || s; end if;
  end loop;
  if coalesce(array_length(v_out, 1), 0) > 8 then return null; end if;
  return '/' || array_to_string(v_out, '/');
end $$;

-- Path yang diketik peserta (boleh ., .., ~, relatif terhadap cwd) menjadi path absolut.
create or replace function public.ctf_term_path(p_cwd text, p_arg text, p_start text)
returns text language plpgsql immutable set search_path = public
as $$
declare
  v_in  text := coalesce(p_arg, '');
  v_out text[] := '{}';
  s     text;
begin
  if v_in = '~' or v_in like '~/%' then v_in := p_start || substr(v_in, 2);
  elsif left(v_in, 1) <> '/' then v_in := p_cwd || '/' || v_in; end if;
  foreach s in array string_to_array(v_in, '/') loop
    if s = '' or s = '.' then continue;
    elsif s = '..' then
      if coalesce(array_length(v_out, 1), 0) > 0 then v_out := v_out[1:array_length(v_out, 1) - 1]; end if;
    else v_out := v_out || s; end if;
  end loop;
  return '/' || array_to_string(v_out, '/');
end $$;

create or replace function public.ctf_term_lines(t text)
returns text[] language sql immutable
as $$ select case when t is null or t = '' then '{}'::text[] else string_to_array(replace(t, E'\r', ''), E'\n') end $$;

-- Isi dari file-file yang disebut; galat per file dikembalikan terpisah.
create or replace function public.ctf_term_files_text(p_ch uuid, p_cwd text, p_start text, p_cmd text, p_files text[],
                                                      out o_text text, out o_err text)
language plpgsql stable security definer set search_path = public
as $$
declare
  f       text;
  v_path  text;
  e       record;
  v_parts text[] := '{}';
  v_errs  text[] := '{}';
begin
  foreach f in array p_files loop
    v_path := ctf_term_path(p_cwd, f, p_start);
    select t.is_dir, t.content into e from ctf_terminal_files t where t.challenge_id = p_ch and t.path = v_path;
    if not found then v_errs := v_errs || (p_cmd || ': ' || left(f, 60) || ': No such file or directory');
    elsif e.is_dir then v_errs := v_errs || (p_cmd || ': ' || left(f, 60) || ': Is a directory');
    else v_parts := v_parts || e.content; end if;
  end loop;
  o_text := array_to_string(v_parts, E'\n');
  o_err  := array_to_string(v_errs, E'\n');
end $$;

-- Masukan sebuah perintah: file bila disebut, kalau tidak stdin (pipe); o_text null bila tidak ada keduanya.
create or replace function public.ctf_term_input(p_ch uuid, p_cwd text, p_start text, p_cmd text, p_files text[], p_stdin text,
                                                 out o_text text, out o_err text)
language plpgsql stable security definer set search_path = public
as $$
begin
  o_err := '';
  if coalesce(cardinality(p_files), 0) > 0 then
    select x.o_text, x.o_err into o_text, o_err from ctf_term_files_text(p_ch, p_cwd, p_start, p_cmd, p_files) x;
  elsif p_stdin is not null then
    o_text := p_stdin;
  else
    o_text := null;
    o_err := p_cmd || ': tidak ada input (sebutkan nama file atau pakai pipe)';
  end if;
end $$;

create or replace function public.ctf_term_join(p_err text, p_out text)
returns text language sql immutable
as $$ select case when coalesce(p_err, '') <> '' and coalesce(p_out, '') <> '' then p_err || E'\n' || p_out else coalesce(p_err, '') || coalesce(p_out, '') end $$;

-- Himpunan karakter untuk tr: rentang a-z diperluas.
create or replace function public.ctf_term_expand_set(s text)
returns text language plpgsql immutable set search_path = public
as $$
declare
  i   int := 1;
  n   int := char_length(coalesce(s, ''));
  c   text;
  a   int;
  b   int;
  k   int;
  v_o text := '';
begin
  if n > 256 then return null; end if;
  while i <= n loop
    c := substr(s, i, 1);
    if i + 2 <= n and substr(s, i + 1, 1) = '-' then
      a := ascii(c);
      b := ascii(substr(s, i + 2, 1));
      if b >= a and b - a <= 255 then
        for k in a..b loop v_o := v_o || chr(k); end loop;
        i := i + 3;
        continue;
      end if;
    end if;
    v_o := v_o || c;
    i := i + 1;
  end loop;
  return v_o;
end $$;

-- Rentang terbalik (mis. Z-A) ditolak seperti tr sungguhan ("range-endpoints ... are in reverse collation order"): kembalikan
-- rentang pertama yang terbalik, atau null bila tidak ada. Aturan pembacaan sama dengan ctf_term_expand_set.
create or replace function public.ctf_term_bad_range(s text)
returns text language plpgsql immutable set search_path = public
as $$
declare
  i int := 1;
  n int := char_length(coalesce(s, ''));
  a int;
  b int;
begin
  if n > 256 then return null; end if;
  while i <= n loop
    if i + 2 <= n and substr(s, i + 1, 1) = '-' then
      a := ascii(substr(s, i, 1));
      b := ascii(substr(s, i + 2, 1));
      if b < a then return substr(s, i, 3); end if;
      if b - a <= 255 then i := i + 3; continue; end if;
    end if;
    i := i + 1;
  end loop;
  return null;
end $$;

-- Satu perintah. `o_cwd` berubah hanya oleh cd. Perintah yang tidak diizinkan di soal ini menjawab "command not found".
create or replace function public.ctf_term_stage(p_ch uuid, p_cwd text, p_start text, p_user text, p_host text, p_allowed text[],
                                                 p_argv text[], p_stdin text, out o_out text, out o_cwd text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_cmd    text := p_argv[1];
  v_bad    text;
  v_args   text[] := coalesce(p_argv[2:array_upper(p_argv, 1)], '{}');
  a        text;
  i        int;
  n        int;
  v_flags  text := '';
  v_rest   text[] := '{}';
  v_num    int;
  v_pat    text;
  v_in     text;
  v_err    text;
  v_lines  text[];
  v_res    text[];
  v_path   text;
  v_prefix text;
  v_block  text;
  v_parts  text[] := '{}';
  v_errs   text[] := '{}';
  e        record;
  v_long   boolean;
  v_all    boolean;
  v_icase  boolean;
  v_inv    boolean;
  v_count  boolean;
  v_lineno boolean;
  v_rec    boolean;
  v_names  text[];
  v_conts  text[];
  v_show   boolean;
  v_match  boolean;
  l        text;
  v_cnt    int;
  v_pref   text;
  v_type   text;
  v_like   text;
  v_s1     text;
  v_s2     text;
begin
  o_cwd := p_cwd;
  o_out := '';
  if v_cmd is null or not (v_cmd = any (p_allowed)) then
    o_out := 'bash: ' || left(coalesce(v_cmd, ''), 60) || ': command not found';
    return;
  end if;

  if v_cmd = 'pwd' then
    o_out := p_cwd;

  elsif v_cmd = 'whoami' then
    o_out := p_user;

  elsif v_cmd = 'hostname' then
    o_out := p_host;

  elsif v_cmd = 'help' then
    o_out := 'Perintah yang diizinkan di soal ini: ' || array_to_string(p_allowed, ', ') || '.';

  elsif v_cmd = 'echo' then
    o_out := array_to_string(v_args, ' ');

  elsif v_cmd = 'cd' then
    v_path := ctf_term_path(p_cwd, coalesce(v_args[1], '~'), p_start);
    select t.is_dir into e from ctf_terminal_files t where t.challenge_id = p_ch and t.path = v_path;
    if not found then o_out := 'bash: cd: ' || left(coalesce(v_args[1], '~'), 60) || ': No such file or directory';
    elsif not e.is_dir then o_out := 'bash: cd: ' || left(v_args[1], 60) || ': Not a directory';
    else o_cwd := v_path; end if;

  elsif v_cmd = 'ls' then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2); else v_rest := v_rest || a; end if;
    end loop;
    v_long := position('l' in v_flags) > 0;
    v_all  := position('a' in v_flags) > 0;
    if cardinality(v_rest) = 0 then v_rest := array['.']; end if;
    foreach a in array v_rest loop
      v_path := ctf_term_path(p_cwd, a, p_start);
      select t.is_dir, t.content into e from ctf_terminal_files t where t.challenge_id = p_ch and t.path = v_path;
      if not found then
        v_errs := v_errs || ('ls: cannot access ''' || left(a, 60) || ''': No such file or directory');
      elsif not e.is_dir then
        v_parts := v_parts || case when v_long then format('-rw-r--r-- ctf ctf %6s %s', char_length(e.content), regexp_replace(v_path, '^.*/', ''))
                                   else regexp_replace(v_path, '^.*/', '') end;
      else
        v_prefix := case when v_path = '/' then '/' else v_path || '/' end;
        select string_agg(
                 case when v_long
                      then format('%s ctf ctf %6s %s', case when f.is_dir then 'drwxr-xr-x' else '-rw-r--r--' end,
                                  case when f.is_dir then 4096 else char_length(f.content) end, substr(f.path, char_length(v_prefix) + 1))
                      else substr(f.path, char_length(v_prefix) + 1) end,
                 E'\n' order by substr(f.path, char_length(v_prefix) + 1) collate "C")
          into v_block
          from ctf_terminal_files f
         where f.challenge_id = p_ch and f.path <> v_path
           and left(f.path, char_length(v_prefix)) = v_prefix
           and position('/' in substr(f.path, char_length(v_prefix) + 1)) = 0
           and (v_all or left(substr(f.path, char_length(v_prefix) + 1), 1) <> '.');
        if cardinality(v_rest) > 1 then v_block := left(a, 60) || E':\n' || coalesce(v_block, ''); end if;
        if coalesce(v_block, '') <> '' then v_parts := v_parts || v_block; end if;
      end if;
    end loop;
    o_out := ctf_term_join(array_to_string(v_errs, E'\n'), array_to_string(v_parts, E'\n'));

  elsif v_cmd = 'cat' then
    foreach a in array v_args loop v_rest := v_rest || a; end loop;
    select x.o_text, x.o_err into v_in, v_err from ctf_term_input(p_ch, p_cwd, p_start, 'cat', v_rest, p_stdin) x;
    o_out := ctf_term_join(v_err, v_in);

  elsif v_cmd in ('head', 'tail') then
    v_num := 10;
    i := 1;
    n := cardinality(v_args);
    while i <= n loop
      a := v_args[i];
      if a = '-n' then
        if i = n or v_args[i + 1] !~ '^[0-9]{1,4}$' then o_out := v_cmd || ': jumlah baris tidak valid'; return; end if;
        v_num := v_args[i + 1]::int;
        i := i + 1;
      elsif a ~ '^-n[0-9]{1,4}$' then v_num := substr(a, 3)::int;
      elsif a ~ '^-[0-9]{1,4}$' then v_num := substr(a, 2)::int;
      else v_rest := v_rest || a; end if;
      i := i + 1;
    end loop;
    v_num := least(greatest(v_num, 0), 1000);
    select x.o_text, x.o_err into v_in, v_err from ctf_term_input(p_ch, p_cwd, p_start, v_cmd, v_rest, p_stdin) x;
    if v_in is null then o_out := v_err; return; end if;
    v_lines := ctf_term_lines(v_in);
    n := coalesce(cardinality(v_lines), 0);
    if v_num = 0 or n = 0 then v_res := '{}';
    elsif v_cmd = 'head' then v_res := v_lines[1:least(v_num, n)];
    else v_res := v_lines[greatest(n - v_num + 1, 1):n]; end if;
    o_out := ctf_term_join(v_err, array_to_string(v_res, E'\n'));

  elsif v_cmd = 'grep' then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2);
      elsif v_pat is null then v_pat := a;
      else v_rest := v_rest || a; end if;
    end loop;
    if v_flags ~ '[^ivncrREl]' then o_out := 'grep: opsi tidak dikenal. Pakai -i -v -n -c -r'; return; end if;
    if v_pat is null then o_out := 'Usage: grep [-ivncr] pola [file...]'; return; end if;
    if char_length(v_pat) > 80 then o_out := 'grep: pola terlalu panjang (maksimal 80 huruf)'; return; end if;
    v_icase := position('i' in v_flags) > 0;
    v_inv := position('v' in v_flags) > 0;
    v_count := position('c' in v_flags) > 0;
    v_lineno := position('n' in v_flags) > 0;
    v_rec := position('r' in v_flags) > 0 or position('R' in v_flags) > 0;
    v_names := '{}';
    v_conts := '{}';
    if cardinality(v_rest) = 0 then
      if v_rec then v_rest := array['.'];
      elsif p_stdin is not null then v_names := array[null::text]; v_conts := array[p_stdin];
      else o_out := 'Usage: grep [-ivncr] pola [file...]'; return; end if;
    end if;
    foreach a in array v_rest loop
      v_path := ctf_term_path(p_cwd, a, p_start);
      select t.is_dir, t.content into e from ctf_terminal_files t where t.challenge_id = p_ch and t.path = v_path;
      if not found then
        v_errs := v_errs || ('grep: ' || left(a, 60) || ': No such file or directory');
      elsif e.is_dir and not v_rec then
        v_errs := v_errs || ('grep: ' || left(a, 60) || ': Is a directory');
      elsif e.is_dir then
        v_prefix := case when v_path = '/' then '/' else v_path || '/' end;
        for l, v_in in
          select substr(f.path, char_length(v_prefix) + 1), f.content from ctf_terminal_files f
           where f.challenge_id = p_ch and not f.is_dir and left(f.path, char_length(v_prefix)) = v_prefix
           order by f.path collate "C"
        loop
          v_names := v_names || (case when a = '.' then './' || l else rtrim(a, '/') || '/' || l end);
          v_conts := v_conts || v_in;
        end loop;
      else
        v_names := v_names || left(a, 60);
        v_conts := v_conts || e.content;
      end if;
    end loop;
    v_show := cardinality(v_names) > 1 or v_rec;
    begin
      for i in 1..coalesce(cardinality(v_names), 0) loop
        v_cnt := 0;
        v_lineno := position('n' in v_flags) > 0;
        n := 0;
        foreach l in array ctf_term_lines(v_conts[i]) loop
          n := n + 1;
          v_match := case when v_icase then l ~* v_pat else l ~ v_pat end;
          if v_match <> v_inv then
            v_cnt := v_cnt + 1;
            if not v_count then
              v_parts := v_parts || (case when v_show and v_names[i] is not null then v_names[i] || ':' else '' end
                                     || case when v_lineno then n::text || ':' else '' end || l);
            end if;
          end if;
        end loop;
        if v_count then v_parts := v_parts || (case when v_show and v_names[i] is not null then v_names[i] || ':' else '' end || v_cnt::text); end if;
      end loop;
    exception when invalid_regular_expression then
      o_out := 'grep: pola regex tidak valid';
      return;
    end;
    o_out := ctf_term_join(array_to_string(v_errs, E'\n'), array_to_string(v_parts, E'\n'));

  elsif v_cmd = 'wc' then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2); else v_rest := v_rest || a; end if;
    end loop;
    if v_flags ~ '[^lwc]' then o_out := 'wc: opsi tidak dikenal. Pakai -l -w -c'; return; end if;
    v_names := '{}';
    v_conts := '{}';
    if cardinality(v_rest) = 0 then
      if p_stdin is null then o_out := 'wc: tidak ada input (sebutkan nama file atau pakai pipe)'; return; end if;
      v_names := array[null::text]; v_conts := array[p_stdin];
    else
      foreach a in array v_rest loop
        select x.o_text, x.o_err into v_in, v_err from ctf_term_files_text(p_ch, p_cwd, p_start, 'wc', array[a]) x;
        if v_err <> '' then v_errs := v_errs || v_err; else v_names := v_names || left(a, 60); v_conts := v_conts || v_in; end if;
      end loop;
    end if;
    for i in 1..coalesce(cardinality(v_names), 0) loop
      v_lines := ctf_term_lines(v_conts[i]);
      n := coalesce(cardinality(v_lines), 0);
      v_cnt := coalesce((select count(*) from regexp_split_to_table(v_conts[i], '\s+') w where w <> ''), 0);
      v_s1 := '';
      if v_flags = '' or position('l' in v_flags) > 0 then v_s1 := v_s1 || ' ' || n; end if;
      if v_flags = '' or position('w' in v_flags) > 0 then v_s1 := v_s1 || ' ' || v_cnt; end if;
      if v_flags = '' or position('c' in v_flags) > 0 then v_s1 := v_s1 || ' ' || char_length(v_conts[i]); end if;
      v_parts := v_parts || (btrim(v_s1) || case when v_names[i] is not null then ' ' || v_names[i] else '' end);
    end loop;
    o_out := ctf_term_join(array_to_string(v_errs, E'\n'), array_to_string(v_parts, E'\n'));

  elsif v_cmd = 'base64' then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2); else v_rest := v_rest || a; end if;
    end loop;
    if v_flags ~ '[^d]' then o_out := 'base64: opsi tidak dikenal. Pakai -d untuk decode'; return; end if;
    select x.o_text, x.o_err into v_in, v_err from ctf_term_input(p_ch, p_cwd, p_start, 'base64', v_rest, p_stdin) x;
    if v_in is null then o_out := v_err; return; end if;
    begin
      if position('d' in v_flags) > 0 then
        o_out := convert_from(decode(regexp_replace(v_in, '\s', '', 'g'), 'base64'), 'UTF8');
      else
        o_out := replace(encode(convert_to(v_in, 'UTF8'), 'base64'), E'\n', '');
      end if;
    exception when others then
      o_out := 'base64: input tidak valid';
      return;
    end;
    o_out := ctf_term_join(v_err, o_out);

  elsif v_cmd = 'find' then
    i := 1;
    n := cardinality(v_args);
    while i <= n loop
      a := v_args[i];
      if a = '-name' and i < n then v_pat := v_args[i + 1]; i := i + 1;
      elsif a = '-type' and i < n then v_type := v_args[i + 1]; i := i + 1;
      elsif left(a, 1) = '-' then o_out := 'find: opsi tidak dikenal. Pakai -name dan -type'; return;
      elsif v_path is null then v_path := a;
      else o_out := 'find: terlalu banyak path'; return; end if;
      i := i + 1;
    end loop;
    if v_type is not null and v_type not in ('f', 'd') then o_out := 'find: -type hanya f atau d'; return; end if;
    a := coalesce(v_path, '.');
    v_path := ctf_term_path(p_cwd, a, p_start);
    select t.is_dir into e from ctf_terminal_files t where t.challenge_id = p_ch and t.path = v_path;
    if not found then o_out := 'find: ''' || left(a, 60) || ''': No such file or directory'; return; end if;
    v_prefix := case when v_path = '/' then '/' else v_path || '/' end;
    v_like := case when v_pat is null then null
                   else replace(replace(replace(replace(replace(v_pat, '\', '\\'), '%', '\%'), '_', '\_'), '*', '%'), '?', '_') end;
    select string_agg(case when f.path = v_path then rtrim(a, '/') || case when a = '/' then '/' else '' end
                           else (case when a = '/' then '' else rtrim(a, '/') end) || '/' || substr(f.path, char_length(v_prefix) + 1) end,
                      E'\n' order by f.path collate "C")
      into o_out
      from ctf_terminal_files f
     where f.challenge_id = p_ch
       and (f.path = v_path or left(f.path, char_length(v_prefix)) = v_prefix)
       and (v_pat is null or regexp_replace(f.path, '^.*/', '') like v_like escape '\')
       and (v_type is null or (v_type = 'd') = f.is_dir);
    o_out := coalesce(o_out, '');

  elsif v_cmd = 'tr' then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2); else v_rest := v_rest || a; end if;
    end loop;
    if p_stdin is null then o_out := 'tr: tidak ada input (pakai pipe, mis. cat file | tr ''a-z'' ''A-Z'')'; return; end if;
    if v_flags ~ '[^d]' then o_out := 'tr: opsi tidak dikenal. Pakai -d'; return; end if;
    v_bad := coalesce(ctf_term_bad_range(v_rest[1]), ctf_term_bad_range(v_rest[2]));
    if v_bad is not null then o_out := 'tr: range-endpoints of ''' || v_bad || ''' are in reverse collation order'; return; end if;
    v_s1 := ctf_term_expand_set(v_rest[1]);
    if v_rest[1] is null or v_s1 is null then o_out := 'Usage: tr [-d] himpunan1 [himpunan2]'; return; end if;
    if position('d' in v_flags) > 0 then
      o_out := translate(p_stdin, v_s1, '');
    else
      v_s2 := ctf_term_expand_set(v_rest[2]);
      if v_rest[2] is null or v_s2 is null or v_s2 = '' then o_out := 'Usage: tr [-d] himpunan1 [himpunan2]'; return; end if;
      if char_length(v_s2) < char_length(v_s1) then v_s2 := rpad(v_s2, char_length(v_s1), right(v_s2, 1)); end if;
      o_out := translate(p_stdin, v_s1, v_s2);
    end if;

  elsif v_cmd in ('sort', 'uniq', 'rev') then
    foreach a in array v_args loop
      if a ~ '^-[A-Za-z]+$' then v_flags := v_flags || substr(a, 2); else v_rest := v_rest || a; end if;
    end loop;
    if (v_cmd = 'sort' and v_flags ~ '[^run]') or (v_cmd = 'uniq' and v_flags ~ '[^c]') or (v_cmd = 'rev' and v_flags <> '') then
      o_out := v_cmd || ': opsi tidak dikenal'; return;
    end if;
    select x.o_text, x.o_err into v_in, v_err from ctf_term_input(p_ch, p_cwd, p_start, v_cmd, v_rest, p_stdin) x;
    if v_in is null then o_out := v_err; return; end if;
    v_lines := ctf_term_lines(v_in);
    if v_cmd = 'rev' then
      v_res := array(select reverse(q.l) from unnest(v_lines) with ordinality as q(l, o) order by q.o);
    elsif v_cmd = 'sort' then
      if position('n' in v_flags) > 0 then
        v_res := array(select q.l from unnest(v_lines) as q(l)
                       order by coalesce(nullif(substring(q.l from '^\s*(-?[0-9]+(\.[0-9]+)?)'), '')::numeric, 0), q.l collate "C");
      else
        v_res := array(select q.l from unnest(v_lines) as q(l) order by q.l collate "C");
      end if;
      if position('u' in v_flags) > 0 then
        v_res := array(select q.l from (select l, o, lag(l) over (order by o) as pl from unnest(v_res) with ordinality as z(l, o)) q
                       where q.pl is distinct from q.l order by q.o);
      end if;
      if position('r' in v_flags) > 0 then
        v_res := array(select q.l from unnest(v_res) with ordinality as q(l, o) order by q.o desc);
      end if;
    else
      v_res := '{}';
      v_cnt := 0;
      v_pref := null;
      foreach l in array v_lines loop
        if v_pref is not null and l = v_pref then v_cnt := v_cnt + 1;
        else
          if v_pref is not null then v_res := v_res || (case when v_flags = 'c' then lpad(v_cnt::text, 7) || ' ' else '' end || v_pref); end if;
          v_pref := l;
          v_cnt := 1;
        end if;
      end loop;
      if v_pref is not null then v_res := v_res || (case when v_flags = 'c' then lpad(v_cnt::text, 7) || ' ' else '' end || v_pref); end if;
    end if;
    o_out := ctf_term_join(v_err, array_to_string(v_res, E'\n'));

  else
    o_out := 'bash: ' || left(v_cmd, 60) || ': command not found';
  end if;
end $$;

-- Jalankan satu baris (pipeline) di soal terminal. Mengembalikan {output, cwd, truncated}. Tidak memeriksa jam/peran/laju:
-- itu tugas pemanggil (ctf_terminal_exec untuk tim, admin_ctf_terminal_exec untuk kotak coba admin).
create or replace function public.ctf_terminal_run(p_ch uuid, p_cwd text, p_pipeline jsonb, p_raw text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  c        ctf_challenges;
  t        jsonb;
  v_start  text;
  v_user   text;
  v_host   text;
  v_allowed text[];
  v_cwd    text;
  v_new    text;
  v_out    text;
  v_stdin  text := null;
  st       jsonb;
  v_argv   text[];
  v_raw    text;
  v_stages int;
  v_trunc  boolean := false;
  e        record;
  v_lines  text[];
begin
  select * into c from ctf_challenges where id = p_ch;
  if not found or c.kind <> 'terminal' or c.config->'terminal' is null then raise exception 'challenge_not_found'; end if;
  t := c.config->'terminal';
  v_start := coalesce(t->>'start_dir', '/home/ctf');
  v_user := coalesce(t->>'user', 'ctf');
  v_host := coalesce(t->>'host', 'target');
  v_allowed := array(select jsonb_array_elements_text(coalesce(t->'allowed', '[]'::jsonb)));

  if jsonb_typeof(p_pipeline) is distinct from 'array' or jsonb_array_length(p_pipeline) not between 1 and 5 then raise exception 'invalid_input'; end if;
  v_stages := jsonb_array_length(p_pipeline);
  for st in select * from jsonb_array_elements(p_pipeline) loop
    if jsonb_typeof(st) is distinct from 'object' or jsonb_typeof(st->'argv') is distinct from 'array'
       or jsonb_array_length(st->'argv') not between 1 and 12 then raise exception 'invalid_input'; end if;
    if exists (select 1 from jsonb_array_elements(st->'argv') x where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 120) then
      raise exception 'invalid_input';
    end if;
  end loop;

  v_cwd := ctf_term_path('/', coalesce(nullif(p_cwd, ''), v_start), v_start);
  select f.is_dir into e from ctf_terminal_files f where f.challenge_id = p_ch and f.path = v_cwd;
  if not found or not e.is_dir then v_cwd := v_start; end if;

  -- perintah skrip: dicocokkan lebih dulu pada baris utuh (spasi dirapikan)
  v_raw := regexp_replace(btrim(coalesce(p_raw, '')), '\s+', ' ', 'g');
  if v_raw = '' and v_stages = 1 then v_raw := array_to_string(array(select jsonb_array_elements_text(p_pipeline->0->'argv')), ' '); end if;
  select s.output into v_out from ctf_terminal_scripts s where s.challenge_id = p_ch and s.line = v_raw;
  if found then
    return jsonb_build_object('output', left(v_out, 3000), 'cwd', v_cwd, 'truncated', char_length(v_out) > 3000);
  end if;

  for st in select * from jsonb_array_elements(p_pipeline) loop
    v_argv := array(select q.x from jsonb_array_elements_text(st->'argv') with ordinality as q(x, o) order by q.o);
    select s.o_out, s.o_cwd into v_out, v_new from ctf_term_stage(p_ch, v_cwd, v_start, v_user, v_host, v_allowed, v_argv, v_stdin) s;
    if v_stages = 1 then v_cwd := v_new; end if;
    v_stdin := v_out;
  end loop;

  v_out := coalesce(v_stdin, '');
  v_lines := string_to_array(v_out, E'\n');
  if coalesce(array_length(v_lines, 1), 0) > 200 then
    v_out := array_to_string(v_lines[1:200], E'\n');
    v_trunc := true;
  end if;
  if char_length(v_out) > 3000 then v_out := left(v_out, 3000); v_trunc := true; end if;
  if v_trunc then v_out := v_out || E'\n... (output dipotong)'; end if;
  return jsonb_build_object('output', v_out, 'cwd', v_cwd, 'truncated', v_trunc);
end $$;

-- Validasi + normalisasi definisi terminal dari admin. Hasil: {intro,start_dir,user,host,allowed[],files[],scripts[]}, urut deterministik,
-- folder induk dilengkapi. Dipakai untuk menyimpan dan untuk membandingkan dengan keadaan tersimpan (ctf_terminal_snapshot).
create or replace function public.ctf_terminal_normalize(t jsonb)
returns jsonb language plpgsql stable set search_path = public
as $$
declare
  v_intro   text;
  v_start   text;
  v_user    text;
  v_host    text;
  v_allowed text[];
  v_map     jsonb := '{}'::jsonb;
  el        jsonb;
  v_p       text;
  v_dir     boolean;
  v_content text;
  v_total   int := 0;
  v_keys    text[];
  k         text;
  v_seg     text[];
  v_pre     text;
  i         int;
  v_files   jsonb;
  v_scripts jsonb := '[]'::jsonb;
  v_seen    text[] := '{}';
  v_line    text;
  v_out     text;
  v_cue     text;
  v_pos     int := 0;
begin
  if jsonb_typeof(t) is distinct from 'object' then raise exception 'invalid_input'; end if;
  v_intro := coalesce(t->>'intro', '');
  if char_length(v_intro) > 500 then raise exception 'invalid_input'; end if;
  v_start := ctf_term_clean_path(coalesce(nullif(t->>'start_dir', ''), '/home/ctf'));
  if v_start is null then raise exception 'invalid_input'; end if;
  v_user := coalesce(nullif(t->>'user', ''), 'ctf');
  v_host := coalesce(nullif(t->>'host', ''), 'target');
  if v_user !~ '^[a-z][a-z0-9_-]{0,19}$' or v_host !~ '^[a-z][a-z0-9_-]{0,19}$' then raise exception 'invalid_input'; end if;

  if jsonb_typeof(t->'allowed') = 'array' then
    if jsonb_array_length(t->'allowed') > 20 then raise exception 'invalid_input'; end if;
    select coalesce(array_agg(distinct x order by x), '{}') into v_allowed from jsonb_array_elements_text(t->'allowed') x;
    if exists (select 1 from unnest(v_allowed) a where a <> all (ctf_term_builtins())) then raise exception 'invalid_input'; end if;
  elsif t->'allowed' is null then
    v_allowed := array['cat', 'cd', 'grep', 'head', 'ls', 'pwd', 'tail'];
  else
    raise exception 'invalid_input';
  end if;

  if t->'files' is not null and jsonb_typeof(t->'files') <> 'array' then raise exception 'invalid_input'; end if;
  if jsonb_array_length(coalesce(t->'files', '[]'::jsonb)) > 100 then raise exception 'invalid_input'; end if;
  for el in select * from jsonb_array_elements(coalesce(t->'files', '[]'::jsonb)) loop
    if jsonb_typeof(el) <> 'object' then raise exception 'invalid_input'; end if;
    v_p := ctf_term_clean_path(el->>'path');
    if v_p is null then raise exception 'invalid_input'; end if;
    v_dir := coalesce((el->>'is_dir')::boolean, false);
    v_content := case when v_dir then '' else coalesce(el->>'content', '') end;
    if char_length(v_content) > 4000 then raise exception 'invalid_input'; end if;
    if v_map ? v_p then raise exception 'invalid_input'; end if;
    v_total := v_total + char_length(v_content);
    v_map := v_map || jsonb_build_object(v_p, jsonb_build_object('is_dir', v_dir, 'content', v_content));
  end loop;
  if v_total > 40000 then raise exception 'invalid_input'; end if;

  -- folder induk (termasuk / dan folder awal) dilengkapi; file tidak boleh dipakai sebagai folder
  v_keys := array(select jsonb_object_keys(v_map));
  v_keys := v_keys || v_start;
  foreach k in array v_keys loop
    v_seg := array_remove(string_to_array(k, '/'), '');
    v_pre := '';
    if not (v_map ? '/') then v_map := v_map || jsonb_build_object('/', jsonb_build_object('is_dir', true, 'content', '')); end if;
    for i in 1..coalesce(array_length(v_seg, 1), 0) loop
      v_pre := v_pre || '/' || v_seg[i];
      if i < array_length(v_seg, 1) or k = v_start then
        if v_map ? v_pre then
          if not (v_map->v_pre->>'is_dir')::boolean then raise exception 'invalid_input'; end if;
        else
          v_map := v_map || jsonb_build_object(v_pre, jsonb_build_object('is_dir', true, 'content', ''));
        end if;
      end if;
    end loop;
  end loop;
  if (select count(*) from jsonb_each(v_map) f where not (f.value->>'is_dir')::boolean) > 60 then raise exception 'invalid_input'; end if;
  if (select count(*) from jsonb_each(v_map)) > 120 then raise exception 'invalid_input'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('path', f.key, 'is_dir', (f.value->>'is_dir')::boolean, 'content', f.value->>'content')
                            order by f.key collate "C"), '[]'::jsonb)
    into v_files from jsonb_each(v_map) f;

  if t->'scripts' is not null and jsonb_typeof(t->'scripts') <> 'array' then raise exception 'invalid_input'; end if;
  if jsonb_array_length(coalesce(t->'scripts', '[]'::jsonb)) > 20 then raise exception 'invalid_input'; end if;
  for el in select * from jsonb_array_elements(coalesce(t->'scripts', '[]'::jsonb)) loop
    if jsonb_typeof(el) <> 'object' then raise exception 'invalid_input'; end if;
    v_line := regexp_replace(btrim(coalesce(el->>'line', '')), '\s+', ' ', 'g');
    v_out := coalesce(el->>'output', '');
    v_cue := btrim(coalesce(el->>'cue', ''));
    if char_length(v_line) not between 1 and 200 or char_length(v_out) > 4000 or char_length(v_cue) > 120 then raise exception 'invalid_input'; end if;
    if v_line = any (v_seen) then raise exception 'invalid_input'; end if;
    v_seen := v_seen || v_line;
    v_pos := v_pos + 1;
    v_scripts := v_scripts || jsonb_build_array(jsonb_build_object('position', v_pos, 'line', v_line, 'output', v_out, 'cue', v_cue));
  end loop;

  return jsonb_build_object('intro', v_intro, 'start_dir', v_start, 'user', v_user, 'host', v_host,
                            'allowed', to_jsonb(v_allowed), 'files', v_files, 'scripts', v_scripts);
end $$;

-- Definisi terminal yang tersimpan, dalam bentuk yang sama dengan ctf_terminal_normalize (null bila bukan soal terminal).
create or replace function public.ctf_terminal_snapshot(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  t jsonb;
begin
  select config->'terminal' into t from ctf_challenges where id = p_id;
  if t is null then return null; end if;
  return jsonb_build_object(
    'intro', t->'intro', 'start_dir', t->'start_dir', 'user', t->'user', 'host', t->'host', 'allowed', t->'allowed',
    'files', coalesce((select jsonb_agg(jsonb_build_object('path', f.path, 'is_dir', f.is_dir, 'content', f.content) order by f.path collate "C")
                         from ctf_terminal_files f where f.challenge_id = p_id), '[]'::jsonb),
    'scripts', coalesce((select jsonb_agg(jsonb_build_object('position', s.position, 'line', s.line, 'output', s.output, 'cue', s.cue) order by s.position)
                           from ctf_terminal_scripts s where s.challenge_id = p_id), '[]'::jsonb));
end $$;

-- Simpan definisi terminal (ganti total): tabel rahasia + bagian publik di config.terminal (intro, folder awal, perintah boleh, cue skrip).
create or replace function public.ctf_apply_terminal(p_id uuid, t jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare
  n jsonb := ctf_terminal_normalize(t);
begin
  delete from ctf_terminal_files where challenge_id = p_id;
  delete from ctf_terminal_scripts where challenge_id = p_id;
  insert into ctf_terminal_files (challenge_id, path, is_dir, content)
    select p_id, r.path, r.is_dir, r.content from jsonb_to_recordset(n->'files') as r(path text, is_dir boolean, content text);
  insert into ctf_terminal_scripts (challenge_id, position, line, output, cue)
    select p_id, r.position, r.line, r.output, r.cue from jsonb_to_recordset(n->'scripts') as r(position int, line text, output text, cue text);
  update ctf_challenges
     set config = jsonb_build_object('terminal', jsonb_build_object(
           'intro', n->'intro', 'start_dir', n->'start_dir', 'user', n->'user', 'host', n->'host', 'allowed', n->'allowed',
           'cue', coalesce((select jsonb_agg(jsonb_build_object('cmd', s->>'line', 'desc', s->>'cue') order by (s->>'position')::int)
                              from jsonb_array_elements(n->'scripts') s where s->>'cue' <> ''), '[]'::jsonb))),
         updated_at = now()
   where id = p_id;
end $$;

revoke all on function public.ctf_norm(text), public.ctf_phase_rank(int), public.ctf_clock(),
  public.ctf_unlocked(int, text, jsonb), public.ctf_scoreboard(timestamptz), public.ctf_public_cutoff(),
  public.ctf_dynamic_points(int, text, int), public.ctf_prereqs_met(uuid, uuid), public.ctf_apply_requires(uuid, uuid[]),
  public.ctf_term_builtins(), public.ctf_term_clean_path(text), public.ctf_term_path(text, text, text), public.ctf_term_lines(text),
  public.ctf_term_files_text(uuid, text, text, text, text[]), public.ctf_term_input(uuid, text, text, text, text[], text),
  public.ctf_term_join(text, text), public.ctf_term_expand_set(text), public.ctf_term_bad_range(text),
  public.ctf_term_stage(uuid, text, text, text, text, text[], text[], text), public.ctf_terminal_run(uuid, text, jsonb, text),
  public.ctf_terminal_normalize(jsonb), public.ctf_terminal_snapshot(uuid), public.ctf_apply_terminal(uuid, jsonb)
  from public, anon, authenticated;

-- ============================================================ 3. RPC tim ============================================================
create or replace function public.ctf_get_state()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_role  text := app_role();
  v_clock jsonb;
  v_rank  int;
  v_me    record;
begin
  if v_role is distinct from 'team' and v_role is distinct from 'admin' and v_role is distinct from 'display' then raise exception 'forbidden'; end if;
  v_clock := ctf_clock();
  if v_role = 'team' then
    -- Peringkat mengikuti papan skor publik (beku bila dibekukan); skor dan solved tim sendiri selalu langsung.
    select b.rank into v_rank from ctf_scoreboard(ctf_public_cutoff()) b where b.team_id = auth.uid();
    select b.score, b.solved into v_me from ctf_scoreboard() b where b.team_id = auth.uid();
    v_clock := v_clock || jsonb_build_object('me', jsonb_build_object('rank', v_rank, 'score', v_me.score, 'solved', v_me.solved));
  end if;
  return v_clock;
end $$;

create or replace function public.ctf_list_challenges()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_clock jsonb;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  v_clock := ctf_clock();
  if v_clock->>'state' = 'setup' then return '[]'::jsonb; end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'category', c.category, 'difficulty', c.difficulty, 'points', c.points,
      'kind', c.kind, 'phase_id', c.phase_id, 'phase_name', p.name,
      'status', case when s.team_id is not null then 'solved'
                     when ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) and ctf_prereqs_met(v_uid, c.id) then 'available'
                     else 'locked' end,
      'lock_reason', case when s.team_id is not null then null
                          when not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) and not ctf_prereqs_met(v_uid, c.id) then 'both'
                          when not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) then 'phase'
                          when not ctf_prereqs_met(v_uid, c.id) then 'chain' end,
      'solved_at', s.solved_at, 'points_awarded', s.points_awarded,
      'solve_count', (select count(*) from ctf_solves z where z.challenge_id = c.id),
      'points_now', ctf_dynamic_points(c.points, c.difficulty, (select count(*)::int from ctf_solves z where z.challenge_id = c.id)),
      'requires', coalesce((
        select jsonb_agg(jsonb_build_object('id', rc.id, 'title', rc.title,
                 'solved', exists (select 1 from ctf_solves z where z.team_id = v_uid and z.challenge_id = rc.id)) order by rc.title)
        from ctf_challenge_requires r join ctf_challenges rc on rc.id = r.requires_id and rc.status = 'published'
        where r.challenge_id = c.id), '[]'::jsonb),
      'hints_total', (select count(*) from ctf_hints h where h.challenge_id = c.id),
      'hints_unlocked', (select count(*) from ctf_hint_unlocks u where u.team_id = v_uid and u.challenge_id = c.id)
    ) order by p.position nulls last, p.id nulls last, c.position, c.created_at)
    from ctf_challenges c
    left join ctf_phases p on p.id = c.phase_id
    left join ctf_solves s on s.team_id = v_uid and s.challenge_id = c.id
    where c.status = 'published'
  ), '[]'::jsonb);
end $$;

create or replace function public.ctf_get_challenge(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_clock jsonb;
  c       ctf_challenges;
  s       ctf_solves;
  v_free  boolean;
  v_n     int;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_id is null then raise exception 'invalid_input'; end if;
  v_clock := ctf_clock();
  if v_clock->>'state' = 'setup' then raise exception 'ctf_not_started'; end if;

  select * into c from ctf_challenges where id = p_id;
  if not found or c.status <> 'published' then raise exception 'challenge_not_found'; end if;
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) or not ctf_prereqs_met(v_uid, p_id) then raise exception 'challenge_locked'; end if;
  select * into s from ctf_solves where team_id = v_uid and challenge_id = p_id;
  v_free := coalesce((v_clock->'phase'->>'hints_free')::boolean, false);
  select count(*)::int into v_n from ctf_solves where challenge_id = p_id;

  return jsonb_build_object(
    'id', c.id, 'title', c.title, 'category', c.category, 'difficulty', c.difficulty, 'points', c.points,
    'description', c.description, 'instructions', c.instructions, 'kind', c.kind,
    'config', c.config, 'attachments', c.attachments,
    'solved', s.team_id is not null, 'points_awarded', s.points_awarded, 'solved_at', s.solved_at,
    'solve_rank', s.solve_rank, 'bonus_points', s.bonus_points,
    'solve_count', v_n, 'points_now', ctf_dynamic_points(c.points, c.difficulty, v_n),
    'requires', coalesce((
      select jsonb_agg(jsonb_build_object('id', rc.id, 'title', rc.title,
               'solved', exists (select 1 from ctf_solves z where z.team_id = v_uid and z.challenge_id = rc.id)) order by rc.title)
      from ctf_challenge_requires r join ctf_challenges rc on rc.id = r.requires_id and rc.status = 'published'
      where r.challenge_id = p_id), '[]'::jsonb),
    'unlocks', coalesce((
      select jsonb_agg(jsonb_build_object('id', uc.id, 'title', uc.title) order by uc.title)
      from ctf_challenge_requires r join ctf_challenges uc on uc.id = r.challenge_id and uc.status = 'published'
      where r.requires_id = p_id), '[]'::jsonb),
    'attempts', (select count(*) from ctf_submissions q where q.team_id = v_uid and q.challenge_id = p_id),
    'hints', coalesce((
      select jsonb_agg(jsonb_build_object(
        'level', h.level, 'cost', case when v_free then 0 else h.cost end,
        'unlocked', u.team_id is not null, 'cost_paid', u.cost_paid,
        'body', case when u.team_id is not null then h.body end) order by h.level)
      from ctf_hints h left join ctf_hint_unlocks u on u.hint_id = h.id and u.team_id = v_uid
      where h.challenge_id = p_id), '[]'::jsonb));
end $$;

create or replace function public.ctf_submit_flag(p_challenge uuid, p_answer text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_ans   text := btrim(coalesce(p_answer, ''));
  v_clock jsonb;
  v_state text;
  c       ctf_challenges;
  v_ok    boolean;
  v_pen   int;
  v_pts   int;
  v_n     int;
  v_last  timestamptz;
  v_row   ctf_solves;
  e       ctf_event;
  v_prior int;
  v_base  int;
  v_bonus int;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_challenge is null or v_ans = '' or char_length(v_ans) > 200 then raise exception 'invalid_input'; end if;

  v_clock := ctf_clock();
  v_state := v_clock->>'state';
  if v_state = 'setup' then raise exception 'ctf_not_started';
  elsif v_state = 'paused' then raise exception 'ctf_paused';
  elsif v_state = 'finished' then raise exception 'ctf_finished'; end if;

  -- Dua anggota tim yang kirim bersamaan antre di sini; kunci per (tim, challenge) tanpa menyentuh baris teams.
  perform pg_advisory_xact_lock(hashtextextended('ctf:' || v_uid::text || ':' || p_challenge::text, 0));

  select * into c from ctf_challenges where id = p_challenge;
  if not found or c.status <> 'published' then raise exception 'challenge_not_found'; end if;
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) or not ctf_prereqs_met(v_uid, p_challenge) then raise exception 'challenge_locked'; end if;

  if exists (select 1 from ctf_solves where team_id = v_uid and challenge_id = p_challenge) then
    return jsonb_build_object('result', 'already_solved');
  end if;

  select count(*) into v_n from ctf_submissions
   where team_id = v_uid and challenge_id = p_challenge and created_at > now() - interval '15 seconds';
  if v_n >= 5 then raise exception 'rate_limited'; end if;

  -- Anti tebak-tebakan (jawaban pendek/angka): 10 jawaban salah dalam 10 menit pada satu soal mengunci soal itu sampai 60 detik
  -- sejak salah terakhir (kiriman apa pun ditolak sebelum dinilai, termasuk yang benar). Selain itu maks 60 kiriman per 5 menit
  -- per tim lintas soal. Kiriman yang ditolak tidak dicatat, jadi penolakan tidak memperpanjang kunci.
  select count(*), max(created_at) into v_n, v_last from ctf_submissions
   where team_id = v_uid and challenge_id = p_challenge and not is_correct and created_at > now() - interval '10 minutes';
  if v_n >= 10 and v_last > now() - interval '60 seconds' then raise exception 'ctf_cooldown'; end if;
  select count(*) into v_n from ctf_submissions where team_id = v_uid and created_at > now() - interval '5 minutes';
  if v_n >= 60 then raise exception 'rate_limited'; end if;

  v_ok := exists (select 1 from ctf_challenge_flags f where f.challenge_id = p_challenge and ctf_norm(f.flag) = ctf_norm(v_ans));
  insert into ctf_submissions (team_id, challenge_id, answer, is_correct) values (v_uid, p_challenge, v_ans, v_ok);

  if not v_ok then
    select count(*) into v_n from ctf_submissions where team_id = v_uid and challenge_id = p_challenge;
    return jsonb_build_object('result', 'incorrect', 'attempts', v_n);
  end if;

  select coalesce(sum(cost_paid), 0) into v_pen from ctf_hint_unlocks where team_id = v_uid and challenge_id = p_challenge;

  -- Urutan solve antar tim: kunci per-challenge (selalu setelah kunci tim) agar First Blood dan penurunan poin tidak balapan.
  perform pg_advisory_xact_lock(hashtextextended('ctfc:' || p_challenge::text, 0));
  select * into e from ctf_event where id;
  select count(*)::int into v_prior from ctf_solves where challenge_id = p_challenge;
  v_base  := ctf_dynamic_points(c.points, c.difficulty, v_prior);
  v_bonus := case when v_prior = 0 then (c.points * e.first_blood_pct + 50) / 100 else 0 end;
  v_pts   := greatest(v_base - v_pen, 0) + v_bonus;

  insert into ctf_solves (team_id, challenge_id, points_awarded, hint_penalty, solve_rank, bonus_points, base_awarded)
  values (v_uid, p_challenge, v_pts, least(v_pen, v_base), v_prior + 1, v_bonus, v_base)
  on conflict (team_id, challenge_id) do nothing
  returning * into v_row;
  if not found then return jsonb_build_object('result', 'already_solved'); end if;

  return jsonb_build_object('result', 'correct', 'points_awarded', v_row.points_awarded, 'hint_penalty', v_row.hint_penalty,
                            'bonus_points', v_row.bonus_points, 'first_blood', v_row.solve_rank = 1, 'solve_rank', v_row.solve_rank);
end $$;

create or replace function public.ctf_unlock_hint(p_challenge uuid, p_level int)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_clock jsonb;
  v_state text;
  c       ctf_challenges;
  h       ctf_hints;
  u       ctf_hint_unlocks;
  v_cost  int;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_challenge is null or p_level is null then raise exception 'invalid_input'; end if;

  v_clock := ctf_clock();
  v_state := v_clock->>'state';
  if v_state = 'setup' then raise exception 'ctf_not_started';
  elsif v_state = 'paused' then raise exception 'ctf_paused';
  elsif v_state = 'finished' then raise exception 'ctf_finished'; end if;

  perform pg_advisory_xact_lock(hashtextextended('ctf:' || v_uid::text || ':' || p_challenge::text, 0));

  select * into c from ctf_challenges where id = p_challenge;
  if not found or c.status <> 'published' then raise exception 'challenge_not_found'; end if;
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) or not ctf_prereqs_met(v_uid, p_challenge) then raise exception 'challenge_locked'; end if;
  if exists (select 1 from ctf_solves where team_id = v_uid and challenge_id = p_challenge) then raise exception 'already_solved'; end if;

  select * into h from ctf_hints where challenge_id = p_challenge and level = p_level;
  if not found then raise exception 'hint_not_found'; end if;

  -- Sudah dibuka: kembalikan apa adanya, tidak ada biaya kedua.
  select * into u from ctf_hint_unlocks where team_id = v_uid and hint_id = h.id;
  if found then
    return jsonb_build_object('level', h.level, 'body', h.body, 'cost_paid', u.cost_paid, 'already', true);
  end if;

  -- Bertahap: hint level n hanya setelah semua level di bawahnya dibuka.
  if exists (select 1 from ctf_hints lo
              where lo.challenge_id = p_challenge and lo.level < p_level
                and not exists (select 1 from ctf_hint_unlocks z where z.team_id = v_uid and z.hint_id = lo.id)) then
    raise exception 'hint_order';
  end if;

  v_cost := case when coalesce((v_clock->'phase'->>'hints_free')::boolean, false) then 0 else h.cost end;
  insert into ctf_hint_unlocks (team_id, hint_id, challenge_id, cost_paid) values (v_uid, h.id, p_challenge, v_cost);
  return jsonb_build_object('level', h.level, 'body', h.body, 'cost_paid', v_cost, 'already', false);
end $$;

create or replace function public.ctf_leaderboard()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'team' and app_role() is distinct from 'admin' and app_role() is distinct from 'display' then raise exception 'forbidden'; end if;
  -- Tim dan display melihat papan skor publik (beku bila dibekukan); admin selalu langsung.
  return coalesce((
    select jsonb_agg(jsonb_build_object('rank', b.rank, 'team_id', b.team_id, 'name', b.name, 'score', b.score,
                                        'solved', b.solved, 'last_at', b.last_at, 'is_me', b.team_id = auth.uid())
                     order by b.rank, b.name)
    from ctf_scoreboard(ctf_public_cutoff()) b), '[]'::jsonb);
end $$;

create or replace function public.ctf_list_announcements(p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'team' and app_role() is distinct from 'admin' and app_role() is distinct from 'display' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'created_at', a.created_at) order by a.created_at desc, a.id desc)
    from (select * from ctf_announcements order by created_at desc, id desc limit least(greatest(coalesce(p_limit, 20), 1), 100)) a
  ), '[]'::jsonb);
end $$;

-- Feed aktivitas: solve terbaru semua tim (First Blood = solve_rank 1). Tim dan display tidak melihat solve setelah papan skor
-- dibekukan; admin selalu langsung. Hanya challenge terbit yang judulnya tampil (admin: semua).
create or replace function public.ctf_activity(p_limit int default 15)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_role text := app_role();
  v_cut  timestamptz;
begin
  if v_role is distinct from 'team' and v_role is distinct from 'admin' and v_role is distinct from 'display' then raise exception 'forbidden'; end if;
  v_cut := ctf_public_cutoff();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', x.team_id::text || ':' || x.challenge_id::text, 'team_id', x.team_id, 'team', x.team,
             'challenge_id', x.challenge_id, 'challenge', x.challenge, 'points_awarded', x.points_awarded,
             'bonus_points', x.bonus_points, 'solve_rank', x.solve_rank, 'first_blood', x.solve_rank = 1,
             'solved_at', x.solved_at) order by x.solved_at desc, x.team_id)
    from (select s.team_id, t.name as team, s.challenge_id, c.title as challenge, s.points_awarded, s.bonus_points, s.solve_rank, s.solved_at
            from ctf_solves s
            join teams t on t.id = s.team_id
            join ctf_challenges c on c.id = s.challenge_id
           where (v_cut is null or s.solved_at <= v_cut) and (c.status = 'published' or v_role = 'admin')
           order by s.solved_at desc, s.team_id
           limit least(greatest(coalesce(p_limit, 15), 1), 100)) x), '[]'::jsonb);
end $$;

-- ============================================================ 4. RPC admin ============================================================
create or replace function public.admin_ctf_set_state(p_action text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  e ctf_event;
  v_to text;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_action is null or p_action not in ('start', 'pause', 'resume', 'end') then raise exception 'invalid_input'; end if;

  select * into e from ctf_event where id for update;
  if p_action = 'start' and e.state = 'setup' then
    if not exists (select 1 from ctf_phases) then raise exception 'invalid_input'; end if;
    update ctf_event set state = 'open', started_at = now(), paused_at = null, ended_at = null, total_paused_sec = 0, updated_at = now() where id;
    v_to := 'open';
  elsif p_action = 'pause' and e.state = 'open' then
    update ctf_event set state = 'paused', paused_at = now(), updated_at = now() where id;
    v_to := 'paused';
  elsif p_action = 'resume' and e.state = 'paused' then
    update ctf_event set state = 'open', total_paused_sec = total_paused_sec + floor(extract(epoch from now() - e.paused_at))::int,
                         paused_at = null, updated_at = now() where id;
    v_to := 'open';
  elsif p_action = 'end' and e.state in ('open', 'paused') then
    update ctf_event set state = 'finished', ended_at = now(), paused_at = null,
                         total_paused_sec = total_paused_sec + case when e.state = 'paused' then floor(extract(epoch from now() - e.paused_at))::int else 0 end,
                         updated_at = now() where id;
    v_to := 'finished';
  else
    raise exception 'invalid_state_transition';
  end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_state_changed', jsonb_build_object('action', p_action, 'from', e.state, 'to', v_to));
  return ctf_clock();
end $$;

-- Mulai sebuah fase SEKARANG tanpa menunggu waktunya: jam dimajukan ke awal fase itu (started_at digeser mundur sebesar selisihnya;
-- total_paused_sec tidak disentuh). Hanya untuk fase di depan fase yang sedang berjalan; fase sekarang atau yang sudah lewat ditolak
-- (`phase_not_ahead`), jam tidak pernah mundur. Berlaku saat open maupun paused (saat jeda, jam tetap jeda di titik barunya).
-- Waktu total ikut berkurang sebesar yang dilewati: sisa waktu = total dikurangi awal fase itu.
create or replace function public.admin_ctf_start_phase(p_phase int)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  e        ctf_event;
  v_clock  jsonb;
  v_target jsonb;
  v_start  int;
  v_el     int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_phase is null then raise exception 'invalid_input'; end if;

  select * into e from ctf_event where id for update;
  if e.state not in ('open', 'paused') then raise exception 'invalid_state_transition'; end if;
  v_clock := ctf_clock();
  if v_clock->>'state' = 'finished' then raise exception 'invalid_state_transition'; end if;  -- waktu sudah habis

  select x into v_target from jsonb_array_elements(v_clock->'phases') x where (x->>'id')::int = p_phase;
  if v_target is null then raise exception 'invalid_input'; end if;
  v_start := (v_target->>'starts_sec')::int;
  v_el := (v_clock->>'elapsed_sec')::int;
  if v_start <= v_el then raise exception 'phase_not_ahead'; end if;

  update ctf_event set started_at = started_at - make_interval(secs => v_start - v_el), updated_at = now() where id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_phase_started',
          jsonb_build_object('phase_id', p_phase, 'phase', v_target->>'name', 'from_phase', v_clock->'phase'->>'name',
                             'skipped_sec', v_start - v_el, 'state', e.state));
  return ctf_clock();
end $$;

-- Bekukan/buka beku papan skor PUBLIK (tim dan layar display); admin tetap melihat data langsung. Boleh kapan saja sesudah mulai
-- (termasuk setelah selesai, supaya hasil dibuka saat pengumuman pemenang).
create or replace function public.admin_ctf_set_freeze(p_frozen boolean)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  e ctf_event;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_frozen is null then raise exception 'invalid_input'; end if;
  select * into e from ctf_event where id for update;
  if e.state = 'setup' then raise exception 'invalid_state_transition'; end if;

  if p_frozen and e.scoreboard_frozen_at is null then
    update ctf_event set scoreboard_frozen_at = now(), updated_at = now() where id;
  elsif not p_frozen and e.scoreboard_frozen_at is not null then
    update ctf_event set scoreboard_frozen_at = null, updated_at = now() where id;
  else
    return ctf_clock();  -- sudah dalam keadaan itu
  end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_scoreboard_freeze', jsonb_build_object('frozen', p_frozen));
  return ctf_clock();
end $$;

-- Parameter skor dinamis: {decay_pct, floor_pct, first_blood_pct}, masing-masing 0..100. Hanya saat setup.
create or replace function public.admin_ctf_save_scoring(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_decay int;
  v_floor int;
  v_fb    int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'invalid_input'; end if;
  begin
    v_decay := (p->>'decay_pct')::int;
    v_floor := (p->>'floor_pct')::int;
    v_fb    := (p->>'first_blood_pct')::int;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input';
  end;
  if v_decay is null or v_floor is null or v_fb is null
     or v_decay not between 0 and 100 or v_floor not between 0 and 100 or v_fb not between 0 and 100 then raise exception 'invalid_input'; end if;
  if (select state from ctf_event where id for update) <> 'setup' then raise exception 'ctf_locked'; end if;

  update ctf_event set decay_pct = v_decay, decay_floor_pct = v_floor, first_blood_pct = v_fb, updated_at = now() where id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_scoring_saved', jsonb_build_object('decay_pct', v_decay, 'floor_pct', v_floor, 'first_blood_pct', v_fb));
  return ctf_clock();
end $$;

-- Durasi/nama fase hanya boleh diubah sebelum kompetisi mulai. Elemen: {id?, name, duration_min, hints_free}.
create or replace function public.admin_ctf_save_phases(p_phases jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  el     jsonb;
  v_i    int := 0;
  v_keep int[] := '{}';
  v_id   int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if jsonb_typeof(p_phases) is distinct from 'array' or jsonb_array_length(p_phases) not between 1 and 8 then raise exception 'invalid_input'; end if;
  if (select state from ctf_event where id) <> 'setup' then raise exception 'ctf_locked'; end if;

  begin
    for el in select * from jsonb_array_elements(p_phases) loop
      v_i := v_i + 1;
      v_id := nullif(el->>'id', '')::int;
      if v_id is not null and exists (select 1 from ctf_phases where id = v_id) then
        update ctf_phases set name = btrim(el->>'name'), position = v_i, duration_min = (el->>'duration_min')::int,
                              hints_free = coalesce((el->>'hints_free')::boolean, false) where id = v_id;
      else
        insert into ctf_phases (name, position, duration_min, hints_free)
        values (btrim(el->>'name'), v_i, (el->>'duration_min')::int, coalesce((el->>'hints_free')::boolean, false))
        returning id into v_id;
      end if;
      v_keep := v_keep || v_id;
    end loop;
  exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'invalid_input';
  end;

  delete from ctf_phases where id <> all (v_keep);
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_phases_saved', jsonb_build_object('phases', p_phases));
  return ctf_clock();
end $$;

create or replace function public.admin_ctf_save_challenge(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id      uuid;
  v_old     ctf_challenges;
  v_new     ctf_challenges;
  v_raw     text;
  v_reason  text;
  v_title   text;
  v_points  int;
  v_phase   int;
  v_pos     int;
  v_flags   text[];
  v_oldfl   text[];
  v_req     uuid[];
  v_oldreq  uuid[];
  v_term    jsonb;
  v_changed text[] := '{}';
  v_hint    jsonb;
  v_levels  int[] := '{}';
  v_started boolean;
  v_created boolean := false;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'invalid_input'; end if;

  begin
    v_id     := nullif(p->>'id', '')::uuid;
    v_title  := btrim(coalesce(p->>'title', ''));
    v_points := (p->>'points')::int;
    v_phase  := nullif(p->>'phase_id', '')::int;
    v_pos    := coalesce(nullif(p->>'position', '')::int, 0);
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input';
  end;
  v_reason := btrim(coalesce(p->>'reason', ''));

  if char_length(v_title) not between 1 and 120 or v_points is null or v_points not between 0 and 10000 then raise exception 'invalid_input'; end if;
  if (p->>'category') is null or (p->>'category') not in ('logic', 'crypto', 'observation', 'algorithm', 'deduction', 'final') then raise exception 'invalid_input'; end if;
  if (p->>'difficulty') is null or (p->>'difficulty') not in ('easy', 'normal', 'medium', 'hard', 'expert', 'final') then raise exception 'invalid_input'; end if;
  if coalesce(p->>'kind', 'text') not in ('text', 'number', 'choice', 'sequence', 'cipher', 'terminal') then raise exception 'invalid_input'; end if;
  if coalesce(p->>'unlock_mode', 'open') not in ('open', 'phase') then raise exception 'invalid_input'; end if;
  if char_length(coalesce(p->>'description', '')) > 8000 or char_length(coalesce(p->>'instructions', '')) > 4000 then raise exception 'invalid_input'; end if;
  if v_phase is not null and not exists (select 1 from ctf_phases where id = v_phase) then raise exception 'invalid_input'; end if;
  if coalesce(p->'config', '{}'::jsonb) is null or jsonb_typeof(coalesce(p->'config', '{}'::jsonb)) <> 'object' then raise exception 'invalid_input'; end if;
  if coalesce(p->>'kind', 'text') = 'choice' and (jsonb_typeof(p->'config'->'options') is distinct from 'array'
     or jsonb_array_length(p->'config'->'options') not between 2 and 8) then raise exception 'invalid_input'; end if;
  if jsonb_typeof(coalesce(p->'attachments', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p->'attachments', '[]'::jsonb)) > 5 then raise exception 'invalid_input'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p->'attachments', '[]'::jsonb)) a
              where jsonb_typeof(a) <> 'object' or (a->>'url') is null
                 or (a->>'url') !~ '^(/ctf/[A-Za-z0-9._/-]+|https://[^[:space:]]+)$' or char_length(coalesce(a->>'label', '')) > 100) then
    raise exception 'invalid_input';
  end if;

  -- flag: dihapus duplikat (menurut normalisasi), tiap flag 1..200 karakter
  if p ? 'flags' then
    if jsonb_typeof(p->'flags') <> 'array' then raise exception 'invalid_input'; end if;
    select coalesce(array_agg(f order by f), '{}') into v_flags from (
      select distinct on (ctf_norm(x)) btrim(x) as f from jsonb_array_elements_text(p->'flags') x
      where btrim(x) <> '' order by ctf_norm(x), btrim(x)) d;
    if exists (select 1 from unnest(v_flags) f where char_length(f) > 200) then raise exception 'invalid_input'; end if;
  end if;

  -- prasyarat (uuid challenge lain); tidak ada kunci `requires` = tidak diubah. Keberadaan, diri sendiri, dan siklus
  -- diperiksa `ctf_apply_requires` setelah challenge tersimpan.
  if p ? 'requires' then
    if jsonb_typeof(p->'requires') <> 'array' or jsonb_array_length(p->'requires') > 5 then raise exception 'invalid_input'; end if;
    begin
      select coalesce(array_agg(distinct x::uuid order by x::uuid), '{}') into v_req from jsonb_array_elements_text(p->'requires') x;
    exception when invalid_text_representation then
      raise exception 'invalid_input';
    end;
  end if;

  -- terminal: definisi dinormalisasi dan divalidasi di sini (galat invalid_input); tanpa kunci `terminal` = tidak diubah
  if coalesce(p->>'kind', 'text') = 'terminal' then
    if p ? 'terminal' then v_term := ctf_terminal_normalize(p->'terminal');
    elsif v_id is null then raise exception 'invalid_input'; end if;
  end if;

  v_started := (select state from ctf_event where id) in ('open', 'paused');

  if v_id is null then
    insert into ctf_challenges (title, category, difficulty, description, instructions, points, kind, config, attachments, phase_id, position, unlock_mode, status)
    values (v_title, p->>'category', p->>'difficulty', coalesce(p->>'description', ''), coalesce(p->>'instructions', ''), v_points,
            coalesce(p->>'kind', 'text'),
            case when coalesce(p->>'kind', 'text') = 'terminal' then '{}'::jsonb else coalesce(p->'config', '{}'::jsonb) end,
            coalesce(p->'attachments', '[]'::jsonb),
            v_phase, v_pos, coalesce(p->>'unlock_mode', 'open'), 'draft')
    returning id into v_id;
    v_created := true;
  else
    select * into v_old from ctf_challenges where id = v_id for update;
    if not found then raise exception 'challenge_not_found'; end if;

    if v_old.title <> v_title then v_changed := array_append(v_changed, 'title'::text); end if;
    if v_old.category <> p->>'category' then v_changed := array_append(v_changed, 'category'::text); end if;
    if v_old.difficulty <> p->>'difficulty' then v_changed := array_append(v_changed, 'difficulty'::text); end if;
    if v_old.description <> coalesce(p->>'description', '') then v_changed := array_append(v_changed, 'description'::text); end if;
    if v_old.instructions <> coalesce(p->>'instructions', '') then v_changed := array_append(v_changed, 'instructions'::text); end if;
    if v_old.points <> v_points then v_changed := array_append(v_changed, 'points'::text); end if;
    if v_old.kind <> coalesce(p->>'kind', 'text') then v_changed := array_append(v_changed, 'kind'::text); end if;
    if coalesce(p->>'kind', 'text') <> 'terminal' and v_old.config <> coalesce(p->'config', '{}'::jsonb) then
      v_changed := array_append(v_changed, 'config'::text);
    end if;
    if coalesce(p->>'kind', 'text') = 'terminal' then
      if v_term is null and v_old.kind <> 'terminal' then raise exception 'invalid_input'; end if;
      if v_term is not null and v_term is distinct from ctf_terminal_snapshot(v_id) then v_changed := array_append(v_changed, 'terminal'::text); end if;
    end if;
    if v_old.attachments <> coalesce(p->'attachments', '[]'::jsonb) then v_changed := array_append(v_changed, 'attachments'::text); end if;
    if v_old.phase_id is distinct from v_phase then v_changed := array_append(v_changed, 'phase'::text); end if;
    if v_old.unlock_mode <> coalesce(p->>'unlock_mode', 'open') then v_changed := array_append(v_changed, 'unlock_mode'::text); end if;
    if v_flags is not null then
      select coalesce(array_agg(flag order by flag), '{}') into v_oldfl from ctf_challenge_flags where challenge_id = v_id;
      if v_oldfl is distinct from v_flags then v_changed := array_append(v_changed, 'flags'::text); end if;
    end if;
    if v_req is not null then
      select coalesce(array_agg(requires_id order by requires_id), '{}') into v_oldreq from ctf_challenge_requires where challenge_id = v_id;
      if v_oldreq is distinct from v_req then v_changed := array_append(v_changed, 'requires'::text); end if;
    end if;

    -- Setelah kompetisi mulai: poin/flag/prasyarat challenge terbit hanya boleh diubah dengan alasan, dan flag tidak boleh bila sudah ada yang solve.
    if v_started and v_old.status = 'published' and ('points' = any (v_changed) or 'flags' = any (v_changed) or 'requires' = any (v_changed) or 'terminal' = any (v_changed)) then
      if char_length(v_reason) < 3 then raise exception 'reason_required'; end if;
      if 'flags' = any (v_changed) and exists (select 1 from ctf_solves where challenge_id = v_id) then raise exception 'challenge_has_solves'; end if;
    end if;

    update ctf_challenges set title = v_title, category = p->>'category', difficulty = p->>'difficulty',
           description = coalesce(p->>'description', ''), instructions = coalesce(p->>'instructions', ''), points = v_points,
           kind = coalesce(p->>'kind', 'text'),
           config = case when coalesce(p->>'kind', 'text') = 'terminal' then config else coalesce(p->'config', '{}'::jsonb) end,
           attachments = coalesce(p->'attachments', '[]'::jsonb), phase_id = v_phase, position = v_pos,
           unlock_mode = coalesce(p->>'unlock_mode', 'open'), updated_at = now()
     where id = v_id;
  end if;

  if v_flags is not null then
    delete from ctf_challenge_flags where challenge_id = v_id and flag <> all (v_flags);
    insert into ctf_challenge_flags (challenge_id, flag) select v_id, f from unnest(v_flags) f on conflict (challenge_id, flag) do nothing;
  end if;

  if v_req is not null then perform ctf_apply_requires(v_id, v_req); end if;

  if coalesce(p->>'kind', 'text') <> 'terminal' then
    delete from ctf_terminal_files where challenge_id = v_id;
    delete from ctf_terminal_scripts where challenge_id = v_id;
  elsif v_term is not null then
    perform ctf_apply_terminal(v_id, p->'terminal');
  end if;

  if p ? 'hints' then
    if jsonb_typeof(p->'hints') <> 'array' or jsonb_array_length(p->'hints') > 5 then raise exception 'invalid_input'; end if;
    begin
      for v_hint in select * from jsonb_array_elements(p->'hints') loop
        insert into ctf_hints (challenge_id, level, body, cost)
        values (v_id, (v_hint->>'level')::int, btrim(v_hint->>'body'), coalesce((v_hint->>'cost')::int, 0))
        on conflict (challenge_id, level) do update set body = excluded.body, cost = excluded.cost;
        v_levels := v_levels || (v_hint->>'level')::int;
      end loop;
    exception when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
      raise exception 'invalid_input';
    end;
    if exists (select 1 from ctf_hints h where h.challenge_id = v_id and h.level <> all (v_levels)
                 and exists (select 1 from ctf_hint_unlocks u where u.hint_id = h.id)) then
      raise exception 'hint_in_use';
    end if;
    delete from ctf_hints where challenge_id = v_id and level <> all (v_levels);
  end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_challenge_saved',
          jsonb_build_object('challenge_id', v_id, 'title', v_title, 'created', v_created, 'changed', to_jsonb(v_changed),
                             'reason', nullif(v_reason, ''), 'after_start', v_started));
  return v_id;
end $$;

-- Impor massal dari CSV (diurai di peramban). Atomik: satu baris yang ditolak `admin_ctf_save_challenge` membatalkan semuanya.
-- Judul yang sudah ada (tanpa membedakan huruf/spasi) DILEWATI, bukan ditimpa, termasuk judul kembar di dalam satu berkas.
-- Challenge baru berstatus draft; `p_publish` menerbitkannya sekaligus (butuh flag, sudah dijamin pengurai).
create or replace function public.admin_ctf_import_challenges(p_rows jsonb, p_publish boolean default false)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  el        jsonb;
  v_id      uuid;
  v_title   text;
  v_created int := 0;
  v_skipped int := 0;
  v_pub     int := 0;
  v_pending jsonb := '[]'::jsonb;
  v_req     uuid[];
  v_want    int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'invalid_input'; end if;

  for el in select * from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(el) is distinct from 'object' or el ? 'id' then raise exception 'invalid_input'; end if;
    v_title := lower(regexp_replace(btrim(coalesce(el->>'title', '')), '\s+', ' ', 'g'));
    if v_title = '' then raise exception 'invalid_input'; end if;
    if exists (select 1 from ctf_challenges c where lower(regexp_replace(btrim(c.title), '\s+', ' ', 'g')) = v_title) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    -- `requires_titles` (judul challenge lain, dari kolom CSV `prasyarat`) diselesaikan di tahap kedua, setelah semua baris ada.
    if jsonb_typeof(coalesce(el->'requires_titles', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(el->'requires_titles', '[]'::jsonb)) > 5 then
      raise exception 'invalid_input';
    end if;
    v_id := public.admin_ctf_save_challenge(el - 'requires' - 'requires_titles');
    v_created := v_created + 1;
    if jsonb_array_length(coalesce(el->'requires_titles', '[]'::jsonb)) > 0 then
      v_pending := v_pending || jsonb_build_array(jsonb_build_object('id', v_id, 'titles', el->'requires_titles'));
    end if;
    if coalesce(p_publish, false) then
      perform public.admin_ctf_set_status(v_id, 'published');
      v_pub := v_pub + 1;
    end if;
  end loop;

  -- Tahap kedua: judul prasyarat -> id (challenge baru maupun yang sudah ada), lalu pasang (tolak judul tak dikenal dan siklus).
  for el in select * from jsonb_array_elements(v_pending) loop
    select coalesce(array_agg(distinct c.id), '{}') into v_req
      from jsonb_array_elements_text(el->'titles') t
      join ctf_challenges c on lower(regexp_replace(btrim(c.title), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(t), '\s+', ' ', 'g'));
    select count(distinct lower(regexp_replace(btrim(t), '\s+', ' ', 'g'))) into v_want from jsonb_array_elements_text(el->'titles') t;
    if coalesce(array_length(v_req, 1), 0) < v_want then raise exception 'invalid_input'; end if;
    perform public.ctf_apply_requires((el->>'id')::uuid, v_req);
  end loop;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_challenges_imported', jsonb_build_object('created', v_created, 'skipped', v_skipped, 'published', v_pub));
  return jsonb_build_object('created', v_created, 'skipped', v_skipped, 'published', v_pub);
end $$;

create or replace function public.admin_ctf_set_status(p_id uuid, p_status text, p_reason text default null)
returns text language plpgsql security definer set search_path = public
as $$
declare
  v_before text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_id is null or p_status is null or p_status not in ('draft', 'published', 'hidden', 'archived') then raise exception 'invalid_input'; end if;

  select status into v_before from ctf_challenges where id = p_id for update;
  if not found then raise exception 'challenge_not_found'; end if;
  if v_before = p_status then return p_status; end if;
  if p_status = 'published' and not exists (select 1 from ctf_challenge_flags where challenge_id = p_id) then raise exception 'no_flag'; end if;

  update ctf_challenges set status = p_status, updated_at = now() where id = p_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_challenge_status', jsonb_build_object('challenge_id', p_id, 'from', v_before, 'to', p_status, 'reason', nullif(v_reason, '')));
  return p_status;
end $$;

create or replace function public.admin_ctf_duplicate(p_id uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_new uuid;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_id is null then raise exception 'invalid_input'; end if;
  if not exists (select 1 from ctf_challenges where id = p_id) then raise exception 'challenge_not_found'; end if;

  insert into ctf_challenges (title, category, difficulty, description, instructions, points, kind, config, attachments, phase_id, position, unlock_mode, status)
  select left(title, 108) || ' (salinan)', category, difficulty, description, instructions, points, kind, config, attachments, phase_id, position + 1, unlock_mode, 'draft'
  from ctf_challenges where id = p_id returning id into v_new;
  insert into ctf_challenge_flags (challenge_id, flag) select v_new, flag from ctf_challenge_flags where challenge_id = p_id;
  insert into ctf_hints (challenge_id, level, body, cost) select v_new, level, body, cost from ctf_hints where challenge_id = p_id;
  insert into ctf_challenge_requires (challenge_id, requires_id) select v_new, requires_id from ctf_challenge_requires where challenge_id = p_id;
  insert into ctf_terminal_files (challenge_id, path, is_dir, content) select v_new, path, is_dir, content from ctf_terminal_files where challenge_id = p_id;
  insert into ctf_terminal_scripts (challenge_id, position, line, output, cue) select v_new, position, line, output, cue from ctf_terminal_scripts where challenge_id = p_id;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_challenge_saved', jsonb_build_object('challenge_id', v_new, 'duplicated_from', p_id, 'created', true));
  return v_new;
end $$;

-- Uji flag sebelum terbit: tidak mencatat submission atau solve.
create or replace function public.admin_ctf_test_flag(p_id uuid, p_answer text)
returns boolean language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_id is null or btrim(coalesce(p_answer, '')) = '' or char_length(p_answer) > 200 then raise exception 'invalid_input'; end if;
  return exists (select 1 from ctf_challenge_flags f where f.challenge_id = p_id and ctf_norm(f.flag) = ctf_norm(p_answer));
end $$;

create or replace function public.admin_ctf_list_challenges()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'category', c.category, 'difficulty', c.difficulty, 'points', c.points, 'kind', c.kind,
      'status', c.status, 'unlock_mode', c.unlock_mode, 'phase_id', c.phase_id, 'phase_name', p.name, 'position', c.position,
      'flags', (select count(*) from ctf_challenge_flags f where f.challenge_id = c.id),
      'hints', (select count(*) from ctf_hints h where h.challenge_id = c.id),
      'solves', (select count(*) from ctf_solves s where s.challenge_id = c.id),
      'points_now', ctf_dynamic_points(c.points, c.difficulty, (select count(*)::int from ctf_solves s where s.challenge_id = c.id)),
      'requires', coalesce((select jsonb_agg(r.requires_id) from ctf_challenge_requires r where r.challenge_id = c.id), '[]'::jsonb),
      'attempts', (select count(*) from ctf_submissions q where q.challenge_id = c.id))
      order by p.position nulls last, p.id nulls last, c.position, c.created_at)
    from ctf_challenges c left join ctf_phases p on p.id = c.phase_id), '[]'::jsonb);
end $$;

-- Satu challenge lengkap untuk form builder: termasuk flag dan semua hint (hanya admin).
create or replace function public.admin_ctf_get_challenge(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare c ctf_challenges;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select * into c from ctf_challenges where id = p_id;
  if not found then raise exception 'challenge_not_found'; end if;
  return to_jsonb(c) || jsonb_build_object(
    'flags', coalesce((select jsonb_agg(f.flag order by f.id) from ctf_challenge_flags f where f.challenge_id = p_id), '[]'::jsonb),
    'hints', coalesce((select jsonb_agg(jsonb_build_object('level', h.level, 'body', h.body, 'cost', h.cost,
                       'unlocks', (select count(*) from ctf_hint_unlocks u where u.hint_id = h.id)) order by h.level)
                       from ctf_hints h where h.challenge_id = p_id), '[]'::jsonb),
    'requires', coalesce((select jsonb_agg(r.requires_id order by r.requires_id) from ctf_challenge_requires r where r.challenge_id = p_id), '[]'::jsonb),
    'terminal', case when c.kind = 'terminal' then ctf_terminal_snapshot(p_id) end,
    'solves', (select count(*) from ctf_solves s where s.challenge_id = p_id),
    'points_now', ctf_dynamic_points(c.points, c.difficulty, (select count(*)::int from ctf_solves s where s.challenge_id = p_id)));
end $$;

create or replace function public.admin_ctf_submissions(p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'team_id', x.team_id, 'team', x.team, 'challenge_id', x.challenge_id,
                                        'challenge', x.challenge, 'answer', x.answer, 'is_correct', x.is_correct,
                                        'created_at', x.created_at) order by x.created_at desc, x.id desc)
    from (select q.*, t.name as team, c.title as challenge
            from ctf_submissions q join teams t on t.id = q.team_id join ctf_challenges c on c.id = q.challenge_id
           order by q.created_at desc, q.id desc limit least(greatest(coalesce(p_limit, 200), 1), 2000)) x), '[]'::jsonb);
end $$;

-- Hasil akhir + rincian per tim/challenge + koreksi manual (untuk layar hasil dan ekspor CSV).
create or replace function public.admin_ctf_results()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'leaderboard', coalesce((select jsonb_agg(jsonb_build_object('rank', b.rank, 'team_id', b.team_id, 'name', b.name, 'score', b.score,
                                                                  'solved', b.solved, 'last_at', b.last_at) order by b.rank, b.name)
                              from ctf_scoreboard() b), '[]'::jsonb),
    'solves', coalesce((select jsonb_agg(jsonb_build_object('team_id', s.team_id, 'team', t.name, 'challenge_id', s.challenge_id,
                                                            'challenge', c.title, 'points_awarded', s.points_awarded,
                                                            'hint_penalty', s.hint_penalty, 'solve_rank', s.solve_rank,
                                                            'bonus_points', s.bonus_points, 'base_awarded', s.base_awarded,
                                                            'solved_at', s.solved_at)
                                          order by t.name, s.solved_at)
                         from ctf_solves s join teams t on t.id = s.team_id join ctf_challenges c on c.id = s.challenge_id), '[]'::jsonb),
    'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'team_id', a.team_id, 'team', t.name, 'delta', a.delta,
                                                                 'reason', a.reason, 'created_at', a.created_at) order by a.created_at desc)
                              from ctf_adjustments a join teams t on t.id = a.team_id), '[]'::jsonb));
end $$;

create or replace function public.admin_ctf_adjust_score(p_team uuid, p_delta int, p_reason text)
returns int language plpgsql security definer set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before int;
  v_after  int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_team is null or p_delta is null or p_delta = 0 or p_delta not between -10000 and 10000
     or char_length(v_reason) not between 3 and 300 then raise exception 'invalid_input'; end if;
  if not exists (select 1 from teams where id = p_team) then raise exception 'invalid_input'; end if;

  select b.score into v_before from ctf_scoreboard() b where b.team_id = p_team;
  insert into ctf_adjustments (team_id, delta, reason, actor_id) values (p_team, p_delta, v_reason, auth.uid());
  v_after := v_before + p_delta;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_score_adjusted',
          jsonb_build_object('team_id', p_team, 'delta', p_delta, 'before', v_before, 'after', v_after, 'reason', v_reason));
  return v_after;
end $$;

create or replace function public.admin_ctf_post_announcement(p_body text)
returns bigint language plpgsql security definer set search_path = public
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_id   bigint;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if char_length(v_body) not between 1 and 500 then raise exception 'invalid_input'; end if;
  insert into ctf_announcements (body, created_by) values (v_body, auth.uid()) returning id into v_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_announcement', jsonb_build_object('announcement_id', v_id, 'body', v_body));
  return v_id;
end $$;

-- Reset latihan: hapus solve/percobaan/hint dibuka/koreksi/pengumuman dan kembalikan jam ke setup. Challenge, flag, hint, fase tetap.
-- Ditolak saat kompetisi sedang berjalan (open). Tidak menyentuh data trading.
create or replace function public.admin_ctf_reset()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_solves int;
  v_subs   int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if (select state from ctf_event where id for update) = 'open' then raise exception 'ctf_running'; end if;

  select count(*) into v_solves from ctf_solves;
  select count(*) into v_subs from ctf_submissions;
  delete from ctf_hint_unlocks where true;
  delete from ctf_solves where true;
  delete from ctf_submissions where true;
  delete from ctf_adjustments where true;
  delete from ctf_announcements where true;
  delete from ctf_terminal_log where true;
  -- Integritas (ctf-integrity.sql, opsional): kejadian dan sesi ikut dibersihkan bila tabelnya ada.
  if to_regclass('public.ctf_integrity_events') is not null then execute 'delete from public.ctf_integrity_events where true'; end if;
  if to_regclass('public.ctf_sessions') is not null then execute 'delete from public.ctf_sessions where true'; end if;
  update ctf_event set state = 'setup', started_at = null, paused_at = null, ended_at = null, total_paused_sec = 0,
                       scoreboard_frozen_at = null, updated_at = now() where id;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_reset', jsonb_build_object('solves', v_solves, 'submissions', v_subs));
  return ctf_clock();
end $$;

-- ============================================================ 5. Terminal (tipe soal `terminal`) ============================================================
-- Tim mengetik perintah; database yang menerjemahkan (tidak ada shell sungguhan). Dicatat di ctf_terminal_log, dibatasi 30 perintah per 20 detik
-- per (tim, soal), dan hanya saat kompetisi berjalan. Flag tetap dikirim lewat ctf_submit_flag.
create or replace function public.ctf_terminal_exec(p_challenge uuid, p_cwd text, p_pipeline jsonb, p_raw text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_clock jsonb;
  v_state text;
  c       ctf_challenges;
  v_n     int;
  r       jsonb;
  v_line  text;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_challenge is null then raise exception 'invalid_input'; end if;

  v_clock := ctf_clock();
  v_state := v_clock->>'state';
  if v_state = 'setup' then raise exception 'ctf_not_started';
  elsif v_state = 'paused' then raise exception 'ctf_paused';
  elsif v_state = 'finished' then raise exception 'ctf_finished'; end if;

  select * into c from ctf_challenges where id = p_challenge;
  if not found or c.status <> 'published' or c.kind <> 'terminal' then raise exception 'challenge_not_found'; end if;
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) or not ctf_prereqs_met(v_uid, p_challenge) then raise exception 'challenge_locked'; end if;

  select count(*) into v_n from ctf_terminal_log
   where team_id = v_uid and challenge_id = p_challenge and created_at > now() - interval '20 seconds';
  if v_n >= 30 then raise exception 'rate_limited'; end if;

  r := ctf_terminal_run(p_challenge, p_cwd, p_pipeline, p_raw);
  v_line := left(regexp_replace(btrim(coalesce(nullif(p_raw, ''), array_to_string(array(select jsonb_array_elements_text(p_pipeline->0->'argv')), ' '))),
                                '\s+', ' ', 'g'), 200);
  insert into ctf_terminal_log (team_id, challenge_id, line, ok)
  values (v_uid, p_challenge, v_line, (r->>'output') not like 'bash: %: command not found');
  return r;
end $$;

-- Kotak coba di builder admin: penerjemah yang sama, tanpa gerbang jam/status dan tanpa catatan.
create or replace function public.admin_ctf_terminal_exec(p_challenge uuid, p_cwd text, p_pipeline jsonb, p_raw text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_challenge is null then raise exception 'invalid_input'; end if;
  return ctf_terminal_run(p_challenge, p_cwd, p_pipeline, p_raw);
end $$;

-- Perintah terminal terbaru semua tim (untuk melihat tim yang macet).
create or replace function public.admin_ctf_terminal_log(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'team_id', x.team_id, 'team', x.team, 'challenge_id', x.challenge_id,
                                        'challenge', x.challenge, 'line', x.line, 'ok', x.ok, 'created_at', x.created_at)
                     order by x.created_at desc, x.id desc)
    from (select l.*, t.name as team, c.title as challenge
            from ctf_terminal_log l join teams t on t.id = l.team_id join ctf_challenges c on c.id = l.challenge_id
           order by l.created_at desc, l.id desc limit least(greatest(coalesce(p_limit, 100), 1), 1000)) x), '[]'::jsonb);
end $$;

-- Hapus permanen satu challenge. HANYA bila belum pernah dikerjakan tim (tanpa solve, submission, hint dibuka, atau perintah terminal):
-- menghapus soal yang sudah dikerjakan akan menghapus solve dan mengubah skor tim, jadi soal seperti itu harus diarsipkan. Flag, hint,
-- lampiran terminal, dan prasyarat ikut terhapus (soal lain yang memakainya sebagai prasyarat kehilangan prasyarat itu).
create or replace function public.admin_ctf_delete_challenge(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  c      ctf_challenges;
  v_deps text[];
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_id is null then raise exception 'invalid_input'; end if;

  select * into c from ctf_challenges where id = p_id for update;
  if not found then raise exception 'challenge_not_found'; end if;
  if exists (select 1 from ctf_solves where challenge_id = p_id)
     or exists (select 1 from ctf_submissions where challenge_id = p_id)
     or exists (select 1 from ctf_hint_unlocks where challenge_id = p_id)
     or exists (select 1 from ctf_terminal_log where challenge_id = p_id) then
    raise exception 'challenge_in_use';
  end if;

  select coalesce(array_agg(d.title order by d.title), '{}') into v_deps
    from ctf_challenge_requires r join ctf_challenges d on d.id = r.challenge_id where r.requires_id = p_id;

  delete from ctf_challenges where id = p_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_challenge_deleted',
          jsonb_build_object('challenge_id', p_id, 'title', c.title, 'status', c.status, 'dependents', cardinality(v_deps)));
  return jsonb_build_object('title', c.title, 'dependents', to_jsonb(v_deps));
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function
  public.ctf_get_state(), public.ctf_list_challenges(), public.ctf_get_challenge(uuid), public.ctf_submit_flag(uuid, text),
  public.ctf_unlock_hint(uuid, int), public.ctf_leaderboard(), public.ctf_list_announcements(int), public.ctf_activity(int),
  public.admin_ctf_set_freeze(boolean), public.admin_ctf_save_scoring(jsonb),
  public.ctf_terminal_exec(uuid, text, jsonb, text), public.admin_ctf_terminal_exec(uuid, text, jsonb, text), public.admin_ctf_terminal_log(int),
  public.admin_ctf_delete_challenge(uuid),
  public.admin_ctf_set_state(text), public.admin_ctf_start_phase(int), public.admin_ctf_save_phases(jsonb), public.admin_ctf_save_challenge(jsonb),
  public.admin_ctf_set_status(uuid, text, text), public.admin_ctf_duplicate(uuid), public.admin_ctf_test_flag(uuid, text), public.admin_ctf_import_challenges(jsonb, boolean),
  public.admin_ctf_list_challenges(), public.admin_ctf_get_challenge(uuid), public.admin_ctf_submissions(int),
  public.admin_ctf_results(), public.admin_ctf_adjust_score(uuid, int, text), public.admin_ctf_post_announcement(text),
  public.admin_ctf_reset()
from public, anon;
grant execute on function
  public.ctf_get_state(), public.ctf_list_challenges(), public.ctf_get_challenge(uuid), public.ctf_submit_flag(uuid, text),
  public.ctf_unlock_hint(uuid, int), public.ctf_leaderboard(), public.ctf_list_announcements(int), public.ctf_activity(int),
  public.admin_ctf_set_freeze(boolean), public.admin_ctf_save_scoring(jsonb),
  public.ctf_terminal_exec(uuid, text, jsonb, text), public.admin_ctf_terminal_exec(uuid, text, jsonb, text), public.admin_ctf_terminal_log(int),
  public.admin_ctf_delete_challenge(uuid),
  public.admin_ctf_set_state(text), public.admin_ctf_start_phase(int), public.admin_ctf_save_phases(jsonb), public.admin_ctf_save_challenge(jsonb),
  public.admin_ctf_set_status(uuid, text, text), public.admin_ctf_duplicate(uuid), public.admin_ctf_test_flag(uuid, text), public.admin_ctf_import_challenges(jsonb, boolean),
  public.admin_ctf_list_challenges(), public.admin_ctf_get_challenge(uuid), public.admin_ctf_submissions(int),
  public.admin_ctf_results(), public.admin_ctf_adjust_score(uuid, int, text), public.admin_ctf_post_announcement(text),
  public.admin_ctf_reset()
to authenticated;
