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
--   4. RPC admin: admin_ctf_set_state, admin_ctf_save_phases, admin_ctf_save_challenge, admin_ctf_set_status,
--      admin_ctf_duplicate, admin_ctf_test_flag, admin_ctf_import_challenges, admin_ctf_list_challenges, admin_ctf_get_challenge,
--      admin_ctf_submissions, admin_ctf_results, admin_ctf_adjust_score, admin_ctf_post_announcement, admin_ctf_reset.
-- Galat: forbidden, invalid_input, invalid_state_transition, ctf_not_started, ctf_paused, ctf_finished, ctf_running,
--   challenge_not_found, challenge_locked, rate_limited, hint_not_found, hint_order, already_solved, reason_required,
--   challenge_has_solves, hint_in_use, no_flag, ctf_locked.
-- Aturan skor: poin challenge dikurangi biaya hint yang dibuka untuk challenge itu, dihitung SEKALI saat solve (min 0).
--   Penalti tidak pernah dipotong ganda. Hint di fase `hints_free` biayanya 0 saat dibuka.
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
  kind         text not null default 'text' check (kind in ('text', 'number', 'choice', 'sequence', 'cipher')),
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
                           'ctf_submissions', 'ctf_solves', 'ctf_adjustments', 'ctf_announcements'] loop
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
    'remaining_sec', greatest(v_total - v_el, 0),
    'server_now_ms', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'phase', v_phase, 'phases', v_phases);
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
create or replace function public.ctf_scoreboard()
returns table (rank int, team_id uuid, name text, score int, solved int, last_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select rank() over (order by x.score desc, x.solved desc, x.last_at asc nulls last)::int,
         x.id, x.name, x.score, x.solved, x.last_at
  from (
    select t.id, t.name,
           (coalesce((select sum(s.points_awarded) from ctf_solves s where s.team_id = t.id), 0)
            + coalesce((select sum(a.delta) from ctf_adjustments a where a.team_id = t.id), 0))::int as score,
           (select count(*) from ctf_solves s where s.team_id = t.id)::int as solved,
           greatest((select max(s.solved_at) from ctf_solves s where s.team_id = t.id),
                    (select max(a.created_at) from ctf_adjustments a where a.team_id = t.id)) as last_at
    from teams t
  ) x
$$;

revoke all on function public.ctf_norm(text), public.ctf_phase_rank(int), public.ctf_clock(),
  public.ctf_unlocked(int, text, jsonb), public.ctf_scoreboard() from public, anon, authenticated;

-- ============================================================ 3. RPC tim ============================================================
create or replace function public.ctf_get_state()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_role  text := app_role();
  v_clock jsonb;
  v_me    record;
begin
  if v_role is distinct from 'team' and v_role is distinct from 'admin' then raise exception 'forbidden'; end if;
  v_clock := ctf_clock();
  if v_role = 'team' then
    select b.rank, b.score, b.solved into v_me from ctf_scoreboard() b where b.team_id = auth.uid();
    v_clock := v_clock || jsonb_build_object('me', jsonb_build_object('rank', v_me.rank, 'score', v_me.score, 'solved', v_me.solved));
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
                     when ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) then 'available' else 'locked' end,
      'solved_at', s.solved_at, 'points_awarded', s.points_awarded,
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
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_id is null then raise exception 'invalid_input'; end if;
  v_clock := ctf_clock();
  if v_clock->>'state' = 'setup' then raise exception 'ctf_not_started'; end if;

  select * into c from ctf_challenges where id = p_id;
  if not found or c.status <> 'published' then raise exception 'challenge_not_found'; end if;
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) then raise exception 'challenge_locked'; end if;
  select * into s from ctf_solves where team_id = v_uid and challenge_id = p_id;
  v_free := coalesce((v_clock->'phase'->>'hints_free')::boolean, false);

  return jsonb_build_object(
    'id', c.id, 'title', c.title, 'category', c.category, 'difficulty', c.difficulty, 'points', c.points,
    'description', c.description, 'instructions', c.instructions, 'kind', c.kind,
    'config', c.config, 'attachments', c.attachments,
    'solved', s.team_id is not null, 'points_awarded', s.points_awarded, 'solved_at', s.solved_at,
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
  v_row   ctf_solves;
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
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) then raise exception 'challenge_locked'; end if;

  if exists (select 1 from ctf_solves where team_id = v_uid and challenge_id = p_challenge) then
    return jsonb_build_object('result', 'already_solved');
  end if;

  select count(*) into v_n from ctf_submissions
   where team_id = v_uid and challenge_id = p_challenge and created_at > now() - interval '15 seconds';
  if v_n >= 5 then raise exception 'rate_limited'; end if;

  v_ok := exists (select 1 from ctf_challenge_flags f where f.challenge_id = p_challenge and ctf_norm(f.flag) = ctf_norm(v_ans));
  insert into ctf_submissions (team_id, challenge_id, answer, is_correct) values (v_uid, p_challenge, v_ans, v_ok);

  if not v_ok then
    select count(*) into v_n from ctf_submissions where team_id = v_uid and challenge_id = p_challenge;
    return jsonb_build_object('result', 'incorrect', 'attempts', v_n);
  end if;

  select coalesce(sum(cost_paid), 0) into v_pen from ctf_hint_unlocks where team_id = v_uid and challenge_id = p_challenge;
  v_pts := greatest(c.points - v_pen, 0);
  insert into ctf_solves (team_id, challenge_id, points_awarded, hint_penalty)
  values (v_uid, p_challenge, v_pts, least(v_pen, c.points))
  on conflict (team_id, challenge_id) do nothing
  returning * into v_row;
  if not found then return jsonb_build_object('result', 'already_solved'); end if;

  return jsonb_build_object('result', 'correct', 'points_awarded', v_row.points_awarded, 'hint_penalty', v_row.hint_penalty);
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
  if not ctf_unlocked(c.phase_id, c.unlock_mode, v_clock) then raise exception 'challenge_locked'; end if;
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
  if app_role() is distinct from 'team' and app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('rank', b.rank, 'team_id', b.team_id, 'name', b.name, 'score', b.score,
                                        'solved', b.solved, 'last_at', b.last_at, 'is_me', b.team_id = auth.uid())
                     order by b.rank, b.name)
    from ctf_scoreboard() b), '[]'::jsonb);
end $$;

create or replace function public.ctf_list_announcements(p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'team' and app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'created_at', a.created_at) order by a.created_at desc, a.id desc)
    from (select * from ctf_announcements order by created_at desc, id desc limit least(greatest(coalesce(p_limit, 20), 1), 100)) a
  ), '[]'::jsonb);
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
  if coalesce(p->>'kind', 'text') not in ('text', 'number', 'choice', 'sequence', 'cipher') then raise exception 'invalid_input'; end if;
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

  v_started := (select state from ctf_event where id) in ('open', 'paused');

  if v_id is null then
    insert into ctf_challenges (title, category, difficulty, description, instructions, points, kind, config, attachments, phase_id, position, unlock_mode, status)
    values (v_title, p->>'category', p->>'difficulty', coalesce(p->>'description', ''), coalesce(p->>'instructions', ''), v_points,
            coalesce(p->>'kind', 'text'), coalesce(p->'config', '{}'::jsonb), coalesce(p->'attachments', '[]'::jsonb),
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
    if v_old.config <> coalesce(p->'config', '{}'::jsonb) then v_changed := array_append(v_changed, 'config'::text); end if;
    if v_old.attachments <> coalesce(p->'attachments', '[]'::jsonb) then v_changed := array_append(v_changed, 'attachments'::text); end if;
    if v_old.phase_id is distinct from v_phase then v_changed := array_append(v_changed, 'phase'::text); end if;
    if v_old.unlock_mode <> coalesce(p->>'unlock_mode', 'open') then v_changed := array_append(v_changed, 'unlock_mode'::text); end if;
    if v_flags is not null then
      select coalesce(array_agg(flag order by flag), '{}') into v_oldfl from ctf_challenge_flags where challenge_id = v_id;
      if v_oldfl is distinct from v_flags then v_changed := array_append(v_changed, 'flags'::text); end if;
    end if;

    -- Setelah kompetisi mulai: poin/flag challenge terbit hanya boleh diubah dengan alasan, dan flag tidak boleh bila sudah ada yang solve.
    if v_started and v_old.status = 'published' and ('points' = any (v_changed) or 'flags' = any (v_changed)) then
      if char_length(v_reason) < 3 then raise exception 'reason_required'; end if;
      if 'flags' = any (v_changed) and exists (select 1 from ctf_solves where challenge_id = v_id) then raise exception 'challenge_has_solves'; end if;
    end if;

    update ctf_challenges set title = v_title, category = p->>'category', difficulty = p->>'difficulty',
           description = coalesce(p->>'description', ''), instructions = coalesce(p->>'instructions', ''), points = v_points,
           kind = coalesce(p->>'kind', 'text'), config = coalesce(p->'config', '{}'::jsonb),
           attachments = coalesce(p->'attachments', '[]'::jsonb), phase_id = v_phase, position = v_pos,
           unlock_mode = coalesce(p->>'unlock_mode', 'open'), updated_at = now()
     where id = v_id;
  end if;

  if v_flags is not null then
    delete from ctf_challenge_flags where challenge_id = v_id and flag <> all (v_flags);
    insert into ctf_challenge_flags (challenge_id, flag) select v_id, f from unnest(v_flags) f on conflict (challenge_id, flag) do nothing;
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
    v_id := public.admin_ctf_save_challenge(el);
    v_created := v_created + 1;
    if coalesce(p_publish, false) then
      perform public.admin_ctf_set_status(v_id, 'published');
      v_pub := v_pub + 1;
    end if;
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
    'solves', (select count(*) from ctf_solves s where s.challenge_id = p_id));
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
                                                            'hint_penalty', s.hint_penalty, 'solved_at', s.solved_at)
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
  update ctf_event set state = 'setup', started_at = null, paused_at = null, ended_at = null, total_paused_sec = 0, updated_at = now() where id;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_reset', jsonb_build_object('solves', v_solves, 'submissions', v_subs));
  return ctf_clock();
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function
  public.ctf_get_state(), public.ctf_list_challenges(), public.ctf_get_challenge(uuid), public.ctf_submit_flag(uuid, text),
  public.ctf_unlock_hint(uuid, int), public.ctf_leaderboard(), public.ctf_list_announcements(int),
  public.admin_ctf_set_state(text), public.admin_ctf_save_phases(jsonb), public.admin_ctf_save_challenge(jsonb),
  public.admin_ctf_set_status(uuid, text, text), public.admin_ctf_duplicate(uuid), public.admin_ctf_test_flag(uuid, text), public.admin_ctf_import_challenges(jsonb, boolean),
  public.admin_ctf_list_challenges(), public.admin_ctf_get_challenge(uuid), public.admin_ctf_submissions(int),
  public.admin_ctf_results(), public.admin_ctf_adjust_score(uuid, int, text), public.admin_ctf_post_announcement(text),
  public.admin_ctf_reset()
from public, anon;
grant execute on function
  public.ctf_get_state(), public.ctf_list_challenges(), public.ctf_get_challenge(uuid), public.ctf_submit_flag(uuid, text),
  public.ctf_unlock_hint(uuid, int), public.ctf_leaderboard(), public.ctf_list_announcements(int),
  public.admin_ctf_set_state(text), public.admin_ctf_save_phases(jsonb), public.admin_ctf_save_challenge(jsonb),
  public.admin_ctf_set_status(uuid, text, text), public.admin_ctf_duplicate(uuid), public.admin_ctf_test_flag(uuid, text), public.admin_ctf_import_challenges(jsonb, boolean),
  public.admin_ctf_list_challenges(), public.admin_ctf_get_challenge(uuid), public.admin_ctf_submissions(int),
  public.admin_ctf_results(), public.admin_ctf_adjust_score(uuid, int, text), public.admin_ctf_post_announcement(text),
  public.admin_ctf_reset()
to authenticated;
