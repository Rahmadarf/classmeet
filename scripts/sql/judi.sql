-- Pos Judi (taruhan saldo tim). Aman dijalankan ulang. Jalankan SESUDAH pic-lomba.sql.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/judi.sql
--
-- Aturan: tim menaruh bid dari saldo (teams.cash) di sebuah pos berjenis `judi`. Jawaban benar dicatat PENJAGA pos. Saat ronde
-- selesai, tiap tim mendapat kembali sebagian bid yang persentasenya naik per jawaban benar; bid kembali 100% tepat di
-- `target_benar`, dan di atas itu lebih dari 100%:
--   base_bps   = 10000 - target_benar * step_bps          (persen yang kembali dengan 0 benar; target*step <= 10000)
--   pct_bps(c) = min(max_bps, base_bps + c * step_bps)
--   payout     = floor(bid * pct_bps(c) / 10000)
-- Contoh target 5, step 10%: 0 benar kembali 50%, 3 benar 80%, 5 benar 100%, 6 benar 110%.
-- Parameter dikunci (disalin ke `gamble_rounds`) saat ronde dibuat, jadi mengubah konfigurasi tidak mengubah ronde yang berjalan.
--
-- Alur ronde di satu pos: lobi (tim masuk dengan bid; bid langsung memotong saldo; boleh keluar dengan pengembalian penuh)
-- -> Mulai (daftar peserta terkunci) -> berjalan (penjaga menambah/mengurangi jawaban benar) -> Selesai (saldo dikreditkan).
-- Satu ronde belum selesai per pos; satu tim hanya boleh punya satu bid aktif di seluruh sistem.
--
-- Isi skrip:
--   1. posts.kind: tambah 'judi' (pemegang tetap role `guard`). admin_upsert_post menerima 'judi'.
--   2. Tabel: gamble_config (satu baris), gamble_rounds, gamble_entries, gamble_events (jejak append-only). RLS aktif, TANPA grant
--      ke anon/authenticated: semua lewat RPC SECURITY DEFINER. Tidak ada di publikasi Realtime.
--   3. Fungsi internal (tak bisa dipanggil klien): gamble_pct_bps, gamble_config_json, gamble_round_json, gamble_my_post,
--      gamble_settle_internal.
--   4. RPC penjaga: gamble_get_round, gamble_join, gamble_leave, gamble_start, gamble_adjust, gamble_settle.
--   5. RPC admin: admin_gamble_get, admin_gamble_save_config, admin_gamble_void_round, admin_gamble_settle_round.
-- Galat baru: not_judi_post, round_not_found, round_not_lobby, round_not_running, round_empty, team_in_round, bid_out_of_range,
--   entry_not_found, correct_below_zero, config_invalid. Dipakai ulang: forbidden, invalid_input, team_not_found, game_not_active,
--   insufficient_cash, invalid_amount, request_id_conflict.
-- Urutan kunci (hindari deadlock): kunci advisory pos (`gamble:<post_id>`) -> baris tim (berurutan menurut id).
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. posts.kind ============================================================
alter table public.posts add column if not exists kind text not null default 'rally';
alter table public.posts drop constraint if exists posts_kind_check;
alter table public.posts add constraint posts_kind_check check (kind in ('rally', 'lomba', 'judi'));

-- Pemegang pos: role `pic` untuk lomba, role `guard` untuk rally dan judi.
create or replace function public.admin_upsert_post(
  p_post_id uuid, p_name text, p_location text, p_guard_id uuid, p_kind text default 'rally'
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id   uuid;
  v_kind text := coalesce(p_kind, 'rally');
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_name is null or btrim(p_name) = '' or p_location is null or btrim(p_location) = '' or p_guard_id is null
     or v_kind not in ('rally', 'lomba', 'judi') then
    raise exception 'invalid_input';
  end if;
  perform 1 from profiles where id = p_guard_id and role = (case v_kind when 'lomba' then 'pic' else 'guard' end)::app_role;
  if not found then raise exception 'guard_invalid'; end if;
  if exists (select 1 from posts where guard_id = p_guard_id and id is distinct from p_post_id) then
    raise exception 'guard_invalid';                -- akun itu sudah memegang pos/lomba lain
  end if;

  if p_post_id is null then
    insert into posts (name, location, guard_id, is_open, kind)
    values (btrim(p_name), btrim(p_location), p_guard_id, false, v_kind)
    returning id into v_id;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'upsert_post', jsonb_build_object('post_id', v_id, 'created', true, 'name', btrim(p_name),
                                                           'guard_id', p_guard_id, 'kind', v_kind));
  else
    perform 1 from posts where id = p_post_id for update;
    if not found then raise exception 'post_not_found'; end if;
    -- jenis pos tidak boleh berubah dari/ke judi bila sudah punya ronde (riwayat taruhan terikat pada pos itu)
    if exists (select 1 from gamble_rounds where post_id = p_post_id)
       and v_kind is distinct from (select kind from posts where id = p_post_id) then
      raise exception 'invalid_input';
    end if;
    update posts set name = btrim(p_name), location = btrim(p_location), guard_id = p_guard_id, kind = v_kind
     where id = p_post_id;
    v_id := p_post_id;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'upsert_post', jsonb_build_object('post_id', v_id, 'created', false, 'name', btrim(p_name),
                                                           'guard_id', p_guard_id, 'kind', v_kind));
  end if;
  return v_id;
end $$;

-- ============================================================ 2. tabel ============================================================
create table if not exists public.gamble_config (
  id           boolean primary key default true check (id),
  target_benar int    not null default 5      check (target_benar between 1 and 100),
  step_bps     int    not null default 1000   check (step_bps between 1 and 10000),
  max_bps      int    not null default 30000  check (max_bps between 10000 and 1000000),
  min_bid      bigint not null default 10000  check (min_bid >= 1),
  max_bid      bigint not null default 500000 check (max_bid >= 1 and max_bid <= 1000000000000),
  updated_at   timestamptz not null default now(),
  constraint gamble_config_base_ok check (target_benar * step_bps <= 10000),
  constraint gamble_config_bid_ok  check (max_bid >= min_bid)
);
insert into public.gamble_config (id) values (true) on conflict (id) do nothing;

create table if not exists public.gamble_rounds (
  id           uuid primary key default gen_random_uuid(),
  post_id      uuid not null references public.posts(id),
  guard_id     uuid not null,
  status       text not null default 'lobby' check (status in ('lobby', 'running', 'settled', 'void')),
  target_benar int    not null,
  step_bps     int    not null,
  max_bps      int    not null,
  min_bid      bigint not null,
  max_bid      bigint not null,
  note         text,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  settled_at   timestamptz
);
-- satu ronde belum selesai per pos
create unique index if not exists gamble_rounds_one_open_per_post
  on public.gamble_rounds (post_id) where status in ('lobby', 'running');
create index if not exists gamble_rounds_created_idx on public.gamble_rounds (created_at desc);

create table if not exists public.gamble_entries (
  id            bigint generated always as identity primary key,
  round_id      uuid   not null references public.gamble_rounds(id),
  team_id       uuid   not null references public.teams(id),
  amount        bigint not null check (amount > 0),
  correct_count int    not null default 0 check (correct_count between 0 and 999),
  payout        bigint check (payout >= 0),
  status        text   not null default 'active' check (status in ('active', 'settled', 'void')),
  created_at    timestamptz not null default now(),
  unique (round_id, team_id)
);
-- satu bid aktif per tim di seluruh sistem
create unique index if not exists gamble_entries_one_active_per_team
  on public.gamble_entries (team_id) where status = 'active';

create table if not exists public.gamble_events (
  id            bigint generated always as identity primary key,
  round_id      uuid   not null references public.gamble_rounds(id),
  team_id       uuid   not null references public.teams(id),
  kind          text   not null check (kind in ('join', 'leave', 'correct_inc', 'correct_dec', 'settle', 'void')),
  delta_cash    bigint not null default 0,          -- perubahan saldo tim (negatif saat bid, positif saat kembali)
  correct_count int    not null default 0,
  request_id    uuid   not null unique default gen_random_uuid(),
  actor_id      uuid,
  created_at    timestamptz not null default now()
);
create index if not exists gamble_events_round_idx on public.gamble_events (round_id, id);

do $$
declare t text;
begin
  foreach t in array array['gamble_config', 'gamble_rounds', 'gamble_entries', 'gamble_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 3. fungsi internal ============================================================
create or replace function public.gamble_pct_bps(p_correct int, p_target int, p_step int, p_max int)
returns int
language sql immutable
as $$
  select least(p_max, greatest(0, 10000 - p_target * p_step) + greatest(p_correct, 0) * p_step)
$$;

create or replace function public.gamble_config_json()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('target_benar', c.target_benar, 'step_bps', c.step_bps, 'max_bps', c.max_bps,
                            'min_bid', c.min_bid, 'max_bid', c.max_bid,
                            'base_bps', greatest(0, 10000 - c.target_benar * c.step_bps))
    from gamble_config c where c.id
$$;

-- Keadaan satu ronde beserta pesertanya (kembali null bila ronde tidak ada). `payout` = hasil akhir bila sudah selesai, selain itu proyeksi.
create or replace function public.gamble_round_json(p_round uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id, 'post_id', r.post_id, 'status', r.status,
    'target_benar', r.target_benar, 'step_bps', r.step_bps, 'max_bps', r.max_bps,
    'min_bid', r.min_bid, 'max_bid', r.max_bid, 'note', r.note,
    'created_at', r.created_at, 'started_at', r.started_at, 'settled_at', r.settled_at,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'team_id', e.team_id, 'team_name', t.name, 'amount', e.amount, 'correct_count', e.correct_count,
               'pct_bps', public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps),
               'payout', coalesce(e.payout,
                           (e.amount * public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps)) / 10000),
               'status', e.status) order by e.created_at, e.id)
        from gamble_entries e join teams t on t.id = e.team_id
       where e.round_id = r.id), '[]'::jsonb))
    from gamble_rounds r where r.id = p_round
$$;

-- Pos judi milik penjaga yang sedang masuk.
create or replace function public.gamble_my_post()
returns public.posts
language plpgsql stable security definer set search_path = public
as $$
declare v public.posts;
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  select * into v from posts where guard_id = auth.uid();
  if not found then raise exception 'forbidden'; end if;
  if v.kind is distinct from 'judi' then raise exception 'not_judi_post'; end if;
  return v;
end $$;

-- Kreditkan semua peserta aktif sesuai rumus lalu tutup ronde. Pemanggil WAJIB sudah memegang kunci advisory pos dan
-- sudah memastikan ronde `running`.
create or replace function public.gamble_settle_internal(p_round uuid, p_actor uuid, p_by text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_r     public.gamble_rounds;
  v_e     public.gamble_entries;
  v_pay   bigint;
  v_bid   bigint := 0;
  v_paid  bigint := 0;
  v_n     int := 0;
begin
  select * into v_r from gamble_rounds where id = p_round;
  for v_e in select * from gamble_entries where round_id = p_round and status = 'active' order by team_id loop
    perform 1 from teams where id = v_e.team_id for update;
    v_pay := (v_e.amount * public.gamble_pct_bps(v_e.correct_count, v_r.target_benar, v_r.step_bps, v_r.max_bps)) / 10000;
    update teams set cash = cash + v_pay where id = v_e.team_id;
    update gamble_entries set status = 'settled', payout = v_pay where id = v_e.id;
    insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, actor_id)
    values (p_round, v_e.team_id, 'settle', v_pay, v_e.correct_count, p_actor);
    v_bid := v_bid + v_e.amount; v_paid := v_paid + v_pay; v_n := v_n + 1;
  end loop;
  update gamble_rounds set status = 'settled', settled_at = now() where id = p_round;
  insert into audit_log (actor_id, action, payload)
  values (p_actor, 'gamble_round_settled',
          jsonb_build_object('round_id', p_round, 'post_id', v_r.post_id, 'teams', v_n,
                             'total_bid', v_bid, 'total_payout', v_paid, 'by', p_by));
end $$;

-- ============================================================ 4. RPC penjaga ============================================================
create or replace function public.gamble_get_round()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round uuid;
begin
  v_post := public.gamble_my_post();
  select id into v_round from gamble_rounds where post_id = v_post.id and status in ('lobby', 'running');
  return jsonb_build_object(
    'post', jsonb_build_object('id', v_post.id, 'name', v_post.name, 'location', v_post.location, 'is_open', v_post.is_open),
    'config', public.gamble_config_json(),
    'round', public.gamble_round_json(v_round),
    'history', coalesce((
      select jsonb_agg(x.h order by x.at desc)
        from (select r.settled_at as at,
                     jsonb_build_object('id', r.id, 'settled_at', r.settled_at,
                       'teams', (select count(*) from gamble_entries e where e.round_id = r.id),
                       'total_bid', (select coalesce(sum(e.amount), 0) from gamble_entries e where e.round_id = r.id),
                       'total_payout', (select coalesce(sum(e.payout), 0) from gamble_entries e where e.round_id = r.id)) as h
                from gamble_rounds r where r.post_id = v_post.id and r.status = 'settled'
               order by r.settled_at desc limit 5) x), '[]'::jsonb),
    'server_now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint);
end $$;

create or replace function public.gamble_join(p_request_id uuid, p_team_id uuid, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_ev    public.gamble_events;
  v_state game_state;
  v_cfg   public.gamble_config;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_team_id is null then raise exception 'invalid_input'; end if;

  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));
  perform 1 from teams where id = p_team_id for update;
  if not found then raise exception 'team_not_found'; end if;

  -- idempoten: kirim ulang dari antrean/jaringan mengembalikan keadaan terkini tanpa memotong saldo lagi
  select * into v_ev from gamble_events where request_id = p_request_id;
  if found then
    if v_ev.kind = 'join' and v_ev.team_id = p_team_id and v_ev.actor_id = v_uid then
      return public.gamble_round_json(v_ev.round_id);
    end if;
    raise exception 'request_id_conflict';
  end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;
  if p_amount is null or p_amount < 1 then raise exception 'invalid_amount'; end if;

  select * into v_round from gamble_rounds where post_id = v_post.id and status in ('lobby', 'running');
  if not found then
    select * into v_cfg from gamble_config where id;
    insert into gamble_rounds (post_id, guard_id, target_benar, step_bps, max_bps, min_bid, max_bid)
    values (v_post.id, v_uid, v_cfg.target_benar, v_cfg.step_bps, v_cfg.max_bps, v_cfg.min_bid, v_cfg.max_bid)
    returning * into v_round;
  elsif v_round.status <> 'lobby' then
    raise exception 'round_not_lobby';
  end if;

  if p_amount < v_round.min_bid or p_amount > v_round.max_bid then raise exception 'bid_out_of_range'; end if;
  if exists (select 1 from gamble_entries where team_id = p_team_id and status = 'active') then
    raise exception 'team_in_round';
  end if;

  update teams set cash = cash - p_amount where id = p_team_id and cash >= p_amount;
  if not found then raise exception 'insufficient_cash'; end if;

  insert into gamble_entries (round_id, team_id, amount) values (v_round.id, p_team_id, p_amount);
  insert into gamble_events (round_id, team_id, kind, delta_cash, request_id, actor_id)
  values (v_round.id, p_team_id, 'join', -p_amount, p_request_id, v_uid);
  return public.gamble_round_json(v_round.id);
end $$;

create or replace function public.gamble_leave(p_request_id uuid, p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_ev    public.gamble_events;
  v_e     public.gamble_entries;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_team_id is null then raise exception 'invalid_input'; end if;

  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));
  perform 1 from teams where id = p_team_id for update;
  if not found then raise exception 'team_not_found'; end if;

  select * into v_ev from gamble_events where request_id = p_request_id;
  if found then
    if v_ev.kind = 'leave' and v_ev.team_id = p_team_id and v_ev.actor_id = v_uid then
      return public.gamble_round_json(v_ev.round_id);
    end if;
    raise exception 'request_id_conflict';
  end if;

  select * into v_round from gamble_rounds where post_id = v_post.id and status in ('lobby', 'running');
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;

  select * into v_e from gamble_entries where round_id = v_round.id and team_id = p_team_id and status = 'active';
  if not found then raise exception 'entry_not_found'; end if;

  update teams set cash = cash + v_e.amount where id = p_team_id;
  delete from gamble_entries where id = v_e.id;
  insert into gamble_events (round_id, team_id, kind, delta_cash, request_id, actor_id)
  values (v_round.id, p_team_id, 'leave', v_e.amount, p_request_id, v_uid);
  return public.gamble_round_json(v_round.id);
end $$;

-- Mulai: kunci daftar peserta. Idempoten (ronde yang sudah berjalan dikembalikan apa adanya).
create or replace function public.gamble_start(p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_state game_state;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status = 'running' then return public.gamble_round_json(v_round.id); end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;
  if not exists (select 1 from gamble_entries where round_id = v_round.id and status = 'active') then
    raise exception 'round_empty';
  end if;

  update gamble_rounds set status = 'running', started_at = now() where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_round_started',
          jsonb_build_object('round_id', v_round.id, 'post_id', v_post.id,
                             'teams', (select count(*) from gamble_entries where round_id = v_round.id and status = 'active')));
  return public.gamble_round_json(v_round.id);
end $$;

-- Tambah (+1) atau kurangi (-1) jawaban benar satu tim; hanya saat ronde berjalan. Idempoten menurut p_request_id.
create or replace function public.gamble_adjust(p_request_id uuid, p_round_id uuid, p_team_id uuid, p_delta int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_ev    public.gamble_events;
  v_e     public.gamble_entries;
  v_new   int;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_round_id is null or p_team_id is null or p_delta is null or p_delta not in (-1, 1) then
    raise exception 'invalid_input';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_ev from gamble_events where request_id = p_request_id;
  if found then
    if v_ev.kind in ('correct_inc', 'correct_dec') and v_ev.round_id = p_round_id and v_ev.team_id = p_team_id
       and v_ev.actor_id = v_uid then
      return public.gamble_round_json(v_ev.round_id);
    end if;
    raise exception 'request_id_conflict';
  end if;

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;

  select * into v_e from gamble_entries where round_id = p_round_id and team_id = p_team_id and status = 'active' for update;
  if not found then raise exception 'entry_not_found'; end if;

  v_new := v_e.correct_count + p_delta;
  if v_new < 0 then raise exception 'correct_below_zero'; end if;
  if v_new > 999 then raise exception 'invalid_input'; end if;

  update gamble_entries set correct_count = v_new where id = v_e.id;
  insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, request_id, actor_id)
  values (p_round_id, p_team_id, case when p_delta > 0 then 'correct_inc' else 'correct_dec' end, 0, v_new, p_request_id, v_uid);
  return public.gamble_round_json(p_round_id);
end $$;

-- Selesai: kreditkan semua peserta. Idempoten (ronde yang sudah selesai dikembalikan apa adanya).
create or replace function public.gamble_settle(p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_state game_state;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status = 'settled' then return public.gamble_round_json(v_round.id); end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;

  perform public.gamble_settle_internal(v_round.id, auth.uid(), 'guard');
  return public.gamble_round_json(v_round.id);
end $$;

-- ============================================================ 5. RPC admin ============================================================
create or replace function public.admin_gamble_get()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'config', public.gamble_config_json(),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'location', p.location, 'is_open', p.is_open)
                                         order by p.name)
                         from posts p where p.kind = 'judi'), '[]'::jsonb),
    'rounds', coalesce((
      select jsonb_agg(public.gamble_round_json(x.id) || jsonb_build_object('post_name', x.post_name) order by x.created_at desc)
        from (select r.id, r.created_at, p.name as post_name
                from gamble_rounds r join posts p on p.id = r.post_id
               order by r.created_at desc limit 50) x), '[]'::jsonb),
    'totals', (select jsonb_build_object(
                 'rounds_settled', count(distinct r.id) filter (where r.status = 'settled'),
                 'total_bid', coalesce(sum(e.amount) filter (where e.status = 'settled'), 0),
                 'total_payout', coalesce(sum(e.payout) filter (where e.status = 'settled'), 0),
                 'open_bid', coalesce(sum(e.amount) filter (where e.status = 'active'), 0))
                 from gamble_rounds r left join gamble_entries e on e.round_id = r.id),
    'server_now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint);
end $$;

create or replace function public.admin_gamble_save_config(
  p_target_benar int, p_step_bps int, p_max_bps int, p_min_bid bigint, p_max_bid bigint
) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_target_benar is null or p_step_bps is null or p_max_bps is null or p_min_bid is null or p_max_bid is null then
    raise exception 'invalid_input';
  end if;
  if p_target_benar not between 1 and 100 or p_step_bps not between 1 and 10000
     or p_target_benar * p_step_bps > 10000                 -- persen kembali pada 0 benar tidak boleh negatif
     or p_max_bps not between 10000 and 1000000
     or p_min_bid < 1 or p_max_bid < p_min_bid or p_max_bid > 1000000000000 then
    raise exception 'config_invalid';
  end if;
  update gamble_config
     set target_benar = p_target_benar, step_bps = p_step_bps, max_bps = p_max_bps,
         min_bid = p_min_bid, max_bid = p_max_bid, updated_at = now()
   where id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_config_saved',
          jsonb_build_object('target_benar', p_target_benar, 'step_bps', p_step_bps, 'max_bps', p_max_bps,
                             'min_bid', p_min_bid, 'max_bid', p_max_bid));
  return public.gamble_config_json();
end $$;

-- Batalkan ronde (lobi atau berjalan): semua bid dikembalikan penuh. Alasan wajib.
create or replace function public.admin_gamble_void_round(p_round_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_round public.gamble_rounds;
  v_e     public.gamble_entries;
  v_n     int := 0;
  v_back  bigint := 0;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_round_id is null or p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'invalid_input'; end if;

  select * into v_round from gamble_rounds where id = p_round_id;
  if not found then raise exception 'round_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_round.post_id::text, 0));
  select * into v_round from gamble_rounds where id = p_round_id for update;
  if v_round.status not in ('lobby', 'running') then raise exception 'round_not_running'; end if;

  for v_e in select * from gamble_entries where round_id = p_round_id and status = 'active' order by team_id loop
    perform 1 from teams where id = v_e.team_id for update;
    update teams set cash = cash + v_e.amount where id = v_e.team_id;
    update gamble_entries set status = 'void', payout = v_e.amount where id = v_e.id;
    insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, actor_id)
    values (p_round_id, v_e.team_id, 'void', v_e.amount, v_e.correct_count, auth.uid());
    v_n := v_n + 1; v_back := v_back + v_e.amount;
  end loop;
  update gamble_rounds set status = 'void', settled_at = now(), note = btrim(p_reason) where id = p_round_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_round_voided',
          jsonb_build_object('round_id', p_round_id, 'post_id', v_round.post_id, 'teams', v_n,
                             'refunded', v_back, 'reason', btrim(p_reason)));
  return public.gamble_round_json(p_round_id);
end $$;

-- Selesaikan paksa ronde `running` yang menggantung (mis. penjaga lupa menekan Selesai). Boleh di status game apa pun.
create or replace function public.admin_gamble_settle_round(p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_round public.gamble_rounds;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_round_id is null then raise exception 'invalid_input'; end if;

  select * into v_round from gamble_rounds where id = p_round_id;
  if not found then raise exception 'round_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_round.post_id::text, 0));
  select * into v_round from gamble_rounds where id = p_round_id for update;
  if v_round.status = 'settled' then return public.gamble_round_json(p_round_id); end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;

  perform public.gamble_settle_internal(p_round_id, auth.uid(), 'admin');
  return public.gamble_round_json(p_round_id);
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function public.gamble_pct_bps(int, int, int, int) from public, anon, authenticated;
revoke all on function public.gamble_config_json() from public, anon, authenticated;
revoke all on function public.gamble_round_json(uuid) from public, anon, authenticated;
revoke all on function public.gamble_my_post() from public, anon, authenticated;
revoke all on function public.gamble_settle_internal(uuid, uuid, text) from public, anon, authenticated;

revoke all on function public.gamble_get_round() from public, anon;
revoke all on function public.gamble_join(uuid, uuid, bigint) from public, anon;
revoke all on function public.gamble_leave(uuid, uuid) from public, anon;
revoke all on function public.gamble_start(uuid) from public, anon;
revoke all on function public.gamble_adjust(uuid, uuid, uuid, int) from public, anon;
revoke all on function public.gamble_settle(uuid) from public, anon;
revoke all on function public.admin_gamble_get() from public, anon;
revoke all on function public.admin_gamble_save_config(int, int, int, bigint, bigint) from public, anon;
revoke all on function public.admin_gamble_void_round(uuid, text) from public, anon;
revoke all on function public.admin_gamble_settle_round(uuid) from public, anon;
revoke all on function public.admin_upsert_post(uuid, text, text, uuid, text) from public, anon;

grant execute on function public.gamble_get_round() to authenticated;
grant execute on function public.gamble_join(uuid, uuid, bigint) to authenticated;
grant execute on function public.gamble_leave(uuid, uuid) to authenticated;
grant execute on function public.gamble_start(uuid) to authenticated;
grant execute on function public.gamble_adjust(uuid, uuid, uuid, int) to authenticated;
grant execute on function public.gamble_settle(uuid) to authenticated;
grant execute on function public.admin_gamble_get() to authenticated;
grant execute on function public.admin_gamble_save_config(int, int, int, bigint, bigint) to authenticated;
grant execute on function public.admin_gamble_void_round(uuid, text) to authenticated;
grant execute on function public.admin_gamble_settle_round(uuid) to authenticated;
grant execute on function public.admin_upsert_post(uuid, text, text, uuid, text) to authenticated;

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
