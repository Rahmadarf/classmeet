-- Klasemen futsal (5 Des): pertandingan antar tim, gol langsung (+/-), kartu kuning/merah per PEMAIN, poin otomatis, dan klasemen real-time.
-- Aman dijalankan ulang. Jalankan SESUDAH team-members.sql, pic-lomba.sql, realtime-notify.sql dan pos-rounds.sql:
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal.sql
--
-- Alur satu pertandingan: admin membuat (scheduled) -> admin/PIC menekan Mulai (live) -> gol +1/-1 dan kartu dicatat selama live ->
--   Selesai dengan memilih hasil (a menang / seri / b menang; harus cocok dengan skor, `result_mismatch`) -> finished.
--   Admin bisa membuka ulang pertandingan selesai (`admin_futsal_match_reopen`) untuk koreksi, dan menghapus pertandingan yang belum mulai.
-- Poin: menang 3, seri 1, kalah 0. Main/menang/seri/kalah/gol memasukkan (GM)/gol kemasukan (GK)/selisih/poin dihitung HANYA dari
--   pertandingan finished; gol pertandingan live tampil langsung di kartu pertandingan, tetapi baru masuk klasemen saat Selesai.
-- Kartu dihitung dari semua pertandingan (live maupun selesai). Nilai kartu (fair play) = jumlah kartu: kuning 1 + merah 1 (makin kecil makin baik; diubah dari bobot merah 3 di futsal-groups.sql).
-- Urutan klasemen (diurutkan di sini sebagai bawaan dan di lib/futsal/standings.ts): poin -> selisih gol -> fair play -> nama (diperbarui futsal-groups.sql).
--   Selisih gol hanya kolom informasi.
-- Tim = tabel `teams`; pemain = `team_members`. `team_members` hanya terbaca admin (RLS), jadi PIC mengambil daftar pemain lewat `futsal_roster`
--   (hanya id, nama, kapten). Nama pemain tampil di layar publik pada daftar kartu; audit hanya mencatat id, TIDAK PERNAH nama.
-- Data futsal TIDAK dihapus `admin_reset_game` (lomba terpisah dari game trading). Hapus tim ikut menghapus pertandingan dan kartunya (on delete cascade).
-- Hak: admin dan PIC (`pic`) boleh mencatat; semua akun yang login (termasuk `display`) boleh membaca lewat fungsi baca.
-- Kode galat: forbidden, invalid_input, team_not_found, match_not_found, match_not_scheduled, match_not_live, match_not_finished, result_mismatch,
--   goals_below_zero, member_not_found, member_not_in_match, member_sent_off, card_not_found.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. tabel ============================================================
create table if not exists public.futsal_matches (
  id          uuid primary key default gen_random_uuid(),
  team_a      uuid not null references public.teams(id) on delete cascade,
  team_b      uuid not null references public.teams(id) on delete cascade,
  label       text check (label is null or char_length(label) between 1 and 40),
  status      text not null default 'scheduled' check (status in ('scheduled', 'live', 'finished')),
  goals_a     int  not null default 0 check (goals_a between 0 and 99),
  goals_b     int  not null default 0 check (goals_b between 0 and 99),
  kickoff_at  timestamptz,
  started_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz not null default now(),
  check (team_a <> team_b)
);
create index if not exists futsal_matches_status_idx on public.futsal_matches (status, kickoff_at, created_at);

create table if not exists public.futsal_cards (
  id         bigint generated always as identity primary key,
  match_id   uuid   not null references public.futsal_matches(id) on delete cascade,
  team_id    uuid   not null references public.teams(id) on delete cascade,
  member_id  bigint not null references public.team_members(id) on delete cascade,
  kind       text   not null check (kind in ('yellow', 'red')),
  created_at timestamptz not null default now()
);
create index if not exists futsal_cards_match_idx on public.futsal_cards (match_id);
create index if not exists futsal_cards_member_idx on public.futsal_cards (member_id);
create index if not exists futsal_cards_team_idx on public.futsal_cards (team_id);

-- tabel tertutup: semua akses lewat fungsi di bawah
do $$
declare t text;
begin
  foreach t in array array['futsal_matches', 'futsal_cards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 2. fungsi internal ============================================================
-- Admin atau PIC; selain itu `forbidden`. Mengembalikan uid pelaku.
create or replace function public.futsal_require_editor()
returns uuid
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is null or app_role()::text not in ('admin', 'pic') then raise exception 'forbidden'; end if;
  return auth.uid();
end $$;

-- ============================================================ 3. admin: kelola pertandingan ============================================================
create or replace function public.admin_futsal_match_create(p_team_a uuid, p_team_b uuid, p_kickoff timestamptz default null, p_label text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_label text := nullif(btrim(coalesce(p_label, '')), ''); v_id uuid;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_team_a is null or p_team_b is null or p_team_a = p_team_b then raise exception 'invalid_input'; end if;
  if v_label is not null and char_length(v_label) > 40 then raise exception 'invalid_input'; end if;
  if not exists (select 1 from teams where id = p_team_a) or not exists (select 1 from teams where id = p_team_b) then
    raise exception 'team_not_found';
  end if;
  insert into futsal_matches (team_a, team_b, kickoff_at, label) values (p_team_a, p_team_b, p_kickoff, v_label) returning id into v_id;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_create', jsonb_build_object('match_id', v_id, 'team_a', p_team_a, 'team_b', p_team_b));
  return v_id;
end $$;

create or replace function public.admin_futsal_match_delete(p_match uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'scheduled' then raise exception 'match_not_scheduled'; end if;
  delete from futsal_matches where id = p_match;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_delete', jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b));
end $$;

-- koreksi: pertandingan selesai kembali live (skor dan kartu tetap, poin ditarik dari klasemen sampai Selesai lagi)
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
  update futsal_matches set status = 'live', finished_at = null where id = p_match;
  insert into audit_log (actor_id, action, payload) values (auth.uid(), 'futsal_match_reopen', jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b));
end $$;

-- ============================================================ 4. admin + PIC: pertandingan berjalan ============================================================
create or replace function public.futsal_match_start(p_match uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches;
begin
  perform futsal_require_editor();
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'scheduled' then raise exception 'match_not_scheduled'; end if;
  update futsal_matches set status = 'live', started_at = now() where id = p_match;
  insert into audit_log (actor_id, action, payload) values (auth.uid(), 'futsal_match_start', jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b));
end $$;

-- gol +1 / -1 untuk sisi 'a' atau 'b'; hanya saat live; tidak bisa di bawah 0
create or replace function public.futsal_goal(p_match uuid, p_side text, p_delta int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches; v_new int; v_out jsonb;
begin
  perform futsal_require_editor();
  if p_side not in ('a', 'b') or p_delta not in (-1, 1) then raise exception 'invalid_input'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  v_new := (case p_side when 'a' then v.goals_a else v.goals_b end) + p_delta;
  if v_new < 0 then raise exception 'goals_below_zero'; end if;
  if v_new > 99 then raise exception 'invalid_input'; end if;
  if p_side = 'a' then update futsal_matches set goals_a = v_new where id = p_match;
  else update futsal_matches set goals_b = v_new where id = p_match; end if;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_goal', jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'side', p_side, 'delta', p_delta, 'goals', v_new));
  select jsonb_build_object('goals_a', goals_a, 'goals_b', goals_b) into v_out from futsal_matches where id = p_match;
  return v_out;
end $$;

-- Selesai: hasil dipilih operator ('a' menang, 'draw' seri, 'b' menang) dan harus cocok dengan skor.
create or replace function public.futsal_match_finish(p_match uuid, p_result text)
returns void
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches; v_expected text;
begin
  perform futsal_require_editor();
  if p_result not in ('a', 'draw', 'b') then raise exception 'invalid_input'; end if;
  select * into v from futsal_matches where id = p_match for update;
  if not found then raise exception 'match_not_found'; end if;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  v_expected := case when v.goals_a > v.goals_b then 'a' when v.goals_a < v.goals_b then 'b' else 'draw' end;
  if p_result <> v_expected then raise exception 'result_mismatch'; end if;
  update futsal_matches set status = 'finished', finished_at = now() where id = p_match;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_match_finish',
            jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'result', p_result, 'goals_a', v.goals_a, 'goals_b', v.goals_b));
end $$;

-- Kartu per pemain. Pemain harus anggota salah satu tim pertandingan; pemain yang sudah kartu merah di pertandingan ini tidak bisa diberi kartu lagi.
create or replace function public.futsal_card_add(p_match uuid, p_member bigint, p_kind text)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare v futsal_matches; v_team uuid; v_id bigint;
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
  insert into futsal_cards (match_id, team_id, member_id, kind) values (p_match, v_team, p_member, p_kind) returning id into v_id;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_card_add',
            jsonb_build_object('match_id', p_match, 'team_a', v.team_a, 'team_b', v.team_b, 'card_id', v_id, 'member_id', p_member, 'team_id', v_team, 'kind', p_kind));
  return v_id;
end $$;

create or replace function public.futsal_card_remove(p_card bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare c futsal_cards; v futsal_matches;
begin
  perform futsal_require_editor();
  select * into c from futsal_cards where id = p_card;
  if not found then raise exception 'card_not_found'; end if;
  select * into v from futsal_matches where id = c.match_id for update;
  if v.status <> 'live' then raise exception 'match_not_live'; end if;
  delete from futsal_cards where id = p_card;
  insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'futsal_card_remove',
            jsonb_build_object('match_id', c.match_id, 'team_a', v.team_a, 'team_b', v.team_b, 'card_id', p_card, 'team_id', c.team_id, 'member_id', c.member_id, 'kind', c.kind));
end $$;

-- Daftar pemain satu tim untuk pemilih kartu (hanya id, nama, kapten; `team_members` sendiri tertutup untuk PIC).
create or replace function public.futsal_roster(p_team uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform futsal_require_editor();
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'is_captain', m.is_captain)
                                    order by m.is_captain desc, lower(m.name))
                     from team_members m where m.team_id = p_team), '[]'::jsonb);
end $$;

-- ============================================================ 5. baca (semua akun yang login, termasuk display) ============================================================
-- Pertandingan beserta kartunya: live dahulu, lalu terjadwal (menurut jam kickoff), lalu selesai (terbaru dahulu).
create or replace function public.futsal_matches_list()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(j order by ord, k1, k2 desc), '[]'::jsonb) from (
    select
      case m.status when 'live' then 0 when 'scheduled' then 1 else 2 end as ord,
      case when m.status = 'scheduled' then coalesce(m.kickoff_at, m.created_at) end as k1,
      case when m.status = 'finished' then m.finished_at end as k2,
      jsonb_build_object(
        'id', m.id, 'label', m.label, 'status', m.status,
        'team_a', jsonb_build_object('id', m.team_a, 'name', ta.name),
        'team_b', jsonb_build_object('id', m.team_b, 'name', tb.name),
        'goals_a', m.goals_a, 'goals_b', m.goals_b,
        'kickoff_at', m.kickoff_at, 'started_at', m.started_at, 'finished_at', m.finished_at,
        'cards', coalesce((
          select jsonb_agg(jsonb_build_object('id', c.id, 'team_id', c.team_id, 'member_id', c.member_id,
                                              'player', tm.name, 'kind', c.kind, 'created_at', c.created_at)
                           order by c.created_at, c.id)
            from futsal_cards c join team_members tm on tm.id = c.member_id where c.match_id = m.id), '[]'::jsonb)) as j
    from futsal_matches m
    join teams ta on ta.id = m.team_a
    join teams tb on tb.id = m.team_b
  ) s
$$;

-- Klasemen: tim yang ada di minimal satu pertandingan. Poin dan gol dari pertandingan selesai; kartu dari semua pertandingan.
create or replace function public.futsal_standings()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with sides as (
    select team_a as team_id, goals_a as gf, goals_b as ga from futsal_matches where status = 'finished'
    union all
    select team_b, goals_b, goals_a from futsal_matches where status = 'finished'
  ), agg as (
    select team_id,
           count(*)::int as played,
           (count(*) filter (where gf > ga))::int as won,
           (count(*) filter (where gf = ga))::int as drawn,
           (count(*) filter (where gf < ga))::int as lost,
           coalesce(sum(gf), 0)::int as gf,
           coalesce(sum(ga), 0)::int as ga
      from sides group by team_id
  ), joined as (
    select team_a as team_id from futsal_matches union select team_b from futsal_matches
  ), cards as (
    select team_id,
           (count(*) filter (where kind = 'yellow'))::int as yellow,
           (count(*) filter (where kind = 'red'))::int as red
      from futsal_cards group by team_id
  ), rows_ as (
    select t.id as team_id, t.name,
           coalesce(a.played, 0) as played, coalesce(a.won, 0) as won, coalesce(a.drawn, 0) as drawn, coalesce(a.lost, 0) as lost,
           coalesce(a.gf, 0) as gf, coalesce(a.ga, 0) as ga,
           coalesce(a.gf, 0) - coalesce(a.ga, 0) as gd,
           coalesce(a.won, 0) * 3 + coalesce(a.drawn, 0) as points,
           coalesce(c.yellow, 0) as yellow, coalesce(c.red, 0) as red,
           coalesce(c.yellow, 0) + coalesce(c.red, 0) as fair_play
      from joined j
      join teams t on t.id = j.team_id
      left join agg a on a.team_id = j.team_id
      left join cards c on c.team_id = j.team_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', team_id, 'name', name, 'played', played, 'won', won, 'drawn', drawn, 'lost', lost,
           'gf', gf, 'ga', ga, 'gd', gd, 'points', points, 'yellow', yellow, 'red', red, 'fair_play', fair_play)
         order by points desc, gd desc, fair_play asc, name), '[]'::jsonb)
    from rows_
$$;

-- Kartu per pemain (semua pertandingan): untuk daftar "pemain terkena kartu".
create or replace function public.futsal_cards_summary()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'member_id', member_id, 'player', player, 'team_id', team_id, 'team_name', team_name, 'yellow', yellow, 'red', red)
         order by red desc, yellow desc, player), '[]'::jsonb)
    from (
      select c.member_id, tm.name as player, c.team_id, t.name as team_name,
             (count(*) filter (where c.kind = 'yellow'))::int as yellow,
             (count(*) filter (where c.kind = 'red'))::int as red
        from futsal_cards c
        join team_members tm on tm.id = c.member_id
        join teams t on t.id = c.team_id
       group by c.member_id, tm.name, c.team_id, t.name
    ) s
$$;

-- ============================================================ 6. sinyal realtime ============================================================
-- Hanya SINYAL ("ada yang berubah"); layar dan papan mengambil ulang lewat fungsi baca di atas.
create or replace function public.classmeet_notify_futsal()
returns trigger
language plpgsql
as $$
begin
  perform pg_notify('classmeet_events', jsonb_build_object('t', 'futsal', 'e', tg_op)::text);
  return null;
end $$;
revoke all on function public.classmeet_notify_futsal() from public, anon, authenticated;

drop trigger if exists classmeet_notify_futsal_matches on public.futsal_matches;
create trigger classmeet_notify_futsal_matches after insert or update or delete on public.futsal_matches
  for each statement execute function public.classmeet_notify_futsal();
drop trigger if exists classmeet_notify_futsal_cards on public.futsal_cards;
create trigger classmeet_notify_futsal_cards after insert or update or delete on public.futsal_cards
  for each statement execute function public.classmeet_notify_futsal();

-- ============================================================ hak eksekusi ============================================================
revoke all on function public.futsal_require_editor() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'admin_futsal_match_create(uuid, uuid, timestamptz, text)', 'admin_futsal_match_delete(uuid)', 'admin_futsal_match_reopen(uuid)',
    'futsal_match_start(uuid)', 'futsal_goal(uuid, text, int)', 'futsal_match_finish(uuid, text)',
    'futsal_card_add(uuid, bigint, text)', 'futsal_card_remove(bigint)', 'futsal_roster(uuid)',
    'futsal_matches_list()', 'futsal_standings()', 'futsal_cards_summary()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
