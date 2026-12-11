-- Ronde pos rally (3 Des): kuota tim per pos, tombol Mulai, timer per pos, penentuan juara berurutan, dan hadiah lewat scan ulang QR.
-- Aman dijalankan ulang. Jalankan SESUDAH pic-lomba.sql, judi.sql, trading-shop.sql, judi-cards.sql, edit-team-post.sql, payout-allow-unavailable-post.sql
-- dan SEBELUM game-reset.sql (admin_reset_game ikut mengosongkan tabel baru di sini):
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/pos-rounds.sql
--
-- Alur satu ronde pada pos `rally` biasa (bukan pos Remember Card dan bukan lomba/PIC; keduanya tidak berubah):
--   1. Tim membawa kartu QR; guard memindainya (`pos_round_join`). Tim memegang satu slot sampai kuota (`posts.max_teams`) penuh.
--   2. Begitu penuh, pos otomatis "Tidak tersedia" (`rally_sync_open`; tidak ada saklar manual lagi) dan scanner nonaktif. Permainan TIDAK langsung
--      mulai: guard menekan Mulai (`pos_round_start`), hanya bisa bila kuota terpenuhi. Guard boleh mengeluarkan tim yang tidak jadi bermain
--      (`pos_round_leave`) selama ronde masih lobi; slot kosong lagi dan pos Tersedia lagi.
--   3. Timer: `ends_at = now() + posts.duration_sec`, dihitung dari jam database (tanpa tugas terjadwal). Waktu habis = `now() >= ends_at`.
--      Guard boleh mengakhiri lebih awal (`pos_round_end_early`).
--   4. Sesudah waktu habis guard mengetuk tim juara berurutan dari juara 1 (`pos_round_pick_winner`, bisa diurungkan `pos_round_undo_winner` selama belum
--      ada yang klaim). Jumlah juara = jumlah hadiah pos (`posts.prize_amounts`, 1..4).
--   5. Tiap tim juara memindai ulang kartunya di pos (`pos_round_claim`): hadiah masuk saldo dan tercatat di `payouts` (note "Juara N"), jadi riwayat tim,
--      halaman admin Hadiah, dan toast realtime tetap jalan. Klaim terakhir menutup ronde; guard juga bisa menutup (`pos_round_close`, hadiah yang belum
--      diambil hangus). Sesudah ronde ditutup pos Tersedia lagi untuk gelombang berikutnya.
--   6. Aturan "pindah pos": tim tidak boleh bermain di pos yang sama dua kali berturut-turut (`same_post_again`); harus main di pos lain dulu.
--      Riwayat dihitung dari ronde yang tidak dibatalkan; tim yang dikeluarkan dari lobi tidak dihitung.
-- Timer OPSIONAL per pos (`posts.duration_sec` null = tanpa timer, mis. pos cepat-cepatan): ronde berjalan tanpa `ends_at`, penjaga langsung mengetuk juara sesuai
-- urutan finis (tanpa menunggu waktu habis), dan "akhiri lebih awal" tidak berlaku (`no_timer`). Menutup ronde (`pos_round_close`) bisa kapan saja.
-- Konfigurasi (kuota, batas waktu opsional, hadiah) diatur admin lewat /admin/posts dan hanya bisa diubah saat game `setup`
-- (`admin_set_post_rules`); pos yang BELUM pernah dikonfigurasi boleh dikonfigurasi di status mana pun (pos baru yang dibuat sesudah game mulai).
-- Pos yang belum dikonfigurasi (kuota dan hadiah belum diisi) tidak bisa dibuka (tim tidak bisa mengambil slot).
-- Galat baru: post_not_configured, round_full, round_running, round_not_lobby, round_not_full, same_post_again, team_in_round, not_in_round, time_not_up,
--   round_not_running, winners_complete, winners_incomplete, winners_locked, not_a_winner, already_claimed, nothing_to_undo, no_round,
--   pos_round_unfinished, prizes_exceed_teams, no_timer.
-- Urutan kunci: kunci advisory pos (`posround:<post_id>`) -> baris tim -> baris ronde/peserta.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. kolom dan tabel ============================================================
alter table public.posts add column if not exists max_teams int;
alter table public.posts add column if not exists duration_sec int;
alter table public.posts add column if not exists prize_amounts bigint[];
alter table public.posts drop constraint if exists posts_rules_check;
-- Dikonfigurasi = kuota dan hadiah terisi; `duration_sec` null = tanpa timer. Belum dikonfigurasi = ketiganya null.
alter table public.posts add constraint posts_rules_check check (
  (max_teams is null and duration_sec is null and prize_amounts is null)
  or (max_teams is not null and prize_amounts is not null
      and max_teams between 1 and 50 and (duration_sec is null or duration_sec between 10 and 7200)
      and cardinality(prize_amounts) between 1 and 4 and cardinality(prize_amounts) <= max_teams));

create table if not exists public.pos_rounds (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.posts(id) on delete cascade,
  guard_id      uuid references public.profiles(id) on delete set null,
  status        text not null default 'lobby' check (status in ('lobby', 'running', 'done', 'cancelled')),
  max_teams     int  not null check (max_teams between 1 and 50),
  duration_sec  int  check (duration_sec between 10 and 7200),   -- null = pos tanpa timer
  prize_amounts bigint[] not null check (cardinality(prize_amounts) between 1 and 4),
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  ends_at       timestamptz,
  finished_at   timestamptz
);
-- satu ronde aktif (lobi/berjalan) per pos
create unique index if not exists pos_rounds_one_open_per_post on public.pos_rounds (post_id) where status in ('lobby', 'running');
alter table public.pos_rounds alter column duration_sec drop not null;   -- tabel yang sudah ada dari versi sebelumnya
create index if not exists pos_rounds_post_idx on public.pos_rounds (post_id, created_at desc);

create table if not exists public.pos_round_teams (
  id         bigint generated always as identity primary key,
  round_id   uuid not null references public.pos_rounds(id) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  team_id    uuid not null references public.teams(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  place      smallint check (place between 1 and 4),
  claimed_at timestamptz,
  payout_id  bigint references public.payouts(id) on delete set null,
  active     boolean not null default true,
  unique (round_id, team_id)
);
-- satu tim hanya boleh aktif di satu ronde pos pada satu waktu
create unique index if not exists pos_round_teams_one_active_team on public.pos_round_teams (team_id) where active;
create unique index if not exists pos_round_teams_place_uq on public.pos_round_teams (round_id, place) where place is not null;
create index if not exists pos_round_teams_team_idx on public.pos_round_teams (team_id, joined_at desc);

do $$
declare t text;
begin
  foreach t in array array['pos_rounds', 'pos_round_teams'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 2. fungsi internal ============================================================
-- Pos penjaga yang ikut alur ronde: pos rally biasa (bukan Remember Card). Selain itu `not_applicable`.
create or replace function public.pos_my_post()
returns public.posts
language plpgsql stable security definer set search_path = public
as $$
declare v public.posts;
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  select * into v from posts where guard_id = auth.uid();
  if not found then raise exception 'forbidden'; end if;
  if v.kind <> 'rally' or v.is_remember_card then raise exception 'not_applicable'; end if;
  return v;
end $$;

create or replace function public.pos_lock(p_post uuid)
returns void
language sql security definer set search_path = public
as $$ select pg_advisory_xact_lock(hashtextextended('posround:' || p_post::text, 0)) $$;

-- Keadaan satu ronde beserta pesertanya (null bila ronde tidak ada). Jumlah juara = jumlah hadiah (Mulai mensyaratkan kuota penuh).
create or replace function public.pos_round_json(p_round uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id, 'post_id', r.post_id, 'status', r.status,
    'max_teams', r.max_teams, 'duration_sec', r.duration_sec, 'prize_amounts', to_jsonb(r.prize_amounts),
    'created_at', r.created_at, 'started_at', r.started_at, 'ends_at', r.ends_at, 'finished_at', r.finished_at,
    'has_timer', (r.duration_sec is not null),
    'time_up', (r.status = 'running' and (r.ends_at is null or now() >= r.ends_at)),
    'winner_slots', cardinality(r.prize_amounts),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
               'team_id', t.team_id, 'team_name', tm.name, 'place', t.place,
               'prize', case when t.place is null then null else r.prize_amounts[t.place] end,
               'claimed_at', t.claimed_at, 'joined_at', t.joined_at) order by t.joined_at, t.id)
        from pos_round_teams t join teams tm on tm.id = t.team_id
       where t.round_id = r.id), '[]'::jsonb))
    from pos_rounds r where r.id = p_round
$$;

-- Keadaan pos untuk guard: konfigurasi, ronde aktif (lobi/berjalan) atau null, status game, jam server.
create or replace function public.pos_state_json(p_post uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'post', jsonb_build_object(
      'id', p.id, 'name', p.name, 'location', p.location, 'is_open', p.is_open,
      'max_teams', p.max_teams, 'duration_sec', p.duration_sec, 'prize_amounts', to_jsonb(p.prize_amounts),
      'configured', (p.max_teams is not null and p.prize_amounts is not null)),
    'game_state', (select g.state::text from game_settings g limit 1),
    'round', (select public.pos_round_json(r.id) from pos_rounds r where r.post_id = p.id and r.status in ('lobby', 'running') limit 1),
    'server_now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint)
    from posts p where p.id = p_post
$$;

-- Validasi + simpan aturan pos. Kuota dan hadiah wajib; `p_dur` null = tanpa timer. Kuota dan hadiah sama-sama null = tidak ada yang diubah.
-- `p_gate`: tolak (game_not_setup) bila pos sudah dikonfigurasi dan game bukan `setup`.
create or replace function public.pos_set_rules_internal(p_post uuid, p_max int, p_dur int, p_prizes bigint[], p_gate boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v public.posts;
  v_state game_state;
  v_configured boolean;
begin
  if p_max is null and p_prizes is null then
    if p_dur is not null then raise exception 'invalid_input'; end if;
    return false;
  end if;
  if p_max is null or p_prizes is null
     or p_max not between 1 and 50 or (p_dur is not null and p_dur not between 10 and 7200)
     or cardinality(p_prizes) not between 1 and 4
     or exists (select 1 from unnest(p_prizes) a where a is null or a < 1 or a > 1000000000000) then
    raise exception 'invalid_input';
  end if;
  if cardinality(p_prizes) > p_max then raise exception 'prizes_exceed_teams'; end if;

  select * into v from posts where id = p_post for update;
  if not found then raise exception 'post_not_found'; end if;
  if v.kind <> 'rally' or v.is_remember_card then raise exception 'not_applicable'; end if;

  if v.max_teams is not distinct from p_max and v.duration_sec is not distinct from p_dur
     and v.prize_amounts is not distinct from p_prizes then
    return false;                                        -- tidak ada yang berubah: tanpa tulis dan tanpa audit
  end if;

  v_configured := v.max_teams is not null and v.prize_amounts is not null;
  select state into v_state from game_settings;
  if p_gate and v_configured and v_state is distinct from 'setup' then raise exception 'game_not_setup'; end if;

  update posts set max_teams = p_max, duration_sec = p_dur, prize_amounts = p_prizes where id = p_post;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'set_post_rules',
          jsonb_build_object('post_id', p_post,
                             'max_teams_before', v.max_teams, 'max_teams_after', p_max,
                             'duration_sec_before', v.duration_sec, 'duration_sec_after', p_dur,
                             'prizes_before', to_jsonb(v.prize_amounts), 'prizes_after', to_jsonb(p_prizes),
                             'configured_before', v_configured));
  return true;
end $$;

-- Ketersediaan otomatis semua pos rally biasa: Tersedia bila game open/paused, pos terkonfigurasi, dan (tanpa ronde aktif, atau ronde lobi yang belum penuh).
-- Hanya menulis bila nilainya berubah; update `posts` memicu sinyal realtime `posts` (layar display dan papan admin ikut menyegarkan).
create or replace function public.rally_sync_open()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_state game_state;
  r       record;
  v_round public.pos_rounds;
  v_has   boolean;
  v_open  boolean;
begin
  select state into v_state from game_settings;
  for r in select p.id, p.is_open, p.max_teams, p.prize_amounts
             from posts p where p.kind = 'rally' and not p.is_remember_card loop
    select * into v_round from pos_rounds where post_id = r.id and status in ('lobby', 'running') limit 1;
    v_has := found;
    v_open := v_state in ('open', 'paused')
              and r.max_teams is not null and r.prize_amounts is not null
              and (not v_has or (v_round.status = 'lobby'
                                 and (select count(*) from pos_round_teams t where t.round_id = v_round.id) < v_round.max_teams));
    if r.is_open is distinct from v_open then
      update posts set is_open = v_open where id = r.id;
    end if;
  end loop;
end $$;

create or replace function public.rally_sync_trg()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.rally_sync_open();
  return null;
end $$;

-- Sinyal realtime: slot terisi / ronde mulai tidak mengubah `posts.is_open`, tetapi papan admin dan layar harus tahu. Dikirim sebagai sinyal tabel `posts`.
create or replace function public.rally_notify_posts()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform pg_notify('classmeet_events', public.classmeet_event_payload('posts', 'UPDATE', null, null));
  return null;
end $$;

drop trigger if exists rally_sync_rounds on public.pos_rounds;
create trigger rally_sync_rounds after insert or update or delete on public.pos_rounds
  for each statement execute function public.rally_sync_trg();
drop trigger if exists rally_sync_teams on public.pos_round_teams;
create trigger rally_sync_teams after insert or update or delete on public.pos_round_teams
  for each statement execute function public.rally_sync_trg();
drop trigger if exists rally_sync_game on public.game_settings;
create trigger rally_sync_game after update on public.game_settings
  for each statement execute function public.rally_sync_trg();
drop trigger if exists rally_sync_posts on public.posts;
create trigger rally_sync_posts after insert or update of max_teams, duration_sec, prize_amounts, kind, is_remember_card on public.posts
  for each statement execute function public.rally_sync_trg();
drop trigger if exists rally_notify_rounds on public.pos_rounds;
create trigger rally_notify_rounds after insert or update or delete on public.pos_rounds
  for each statement execute function public.rally_notify_posts();
drop trigger if exists rally_notify_teams on public.pos_round_teams;
create trigger rally_notify_teams after insert or update or delete on public.pos_round_teams
  for each statement execute function public.rally_notify_posts();

-- Tim yang sedang aktif di ronde pos tidak boleh ikut lobi Remember Card (dan sebaliknya diperiksa di pos_round_join).
create or replace function public.pos_block_gamble_team()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'active' and exists (select 1 from pos_round_teams t where t.team_id = new.team_id and t.active) then
    raise exception 'team_in_round';
  end if;
  return new;
end $$;
drop trigger if exists pos_block_gamble_team on public.gamble_entries;
create trigger pos_block_gamble_team before insert on public.gamble_entries
  for each row execute function public.pos_block_gamble_team();

-- ============================================================ 3. RPC penjaga ============================================================
create or replace function public.pos_round_get()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_post public.posts;
begin
  v_post := public.pos_my_post();
  return public.pos_state_json(v_post.id);
end $$;

-- Tim memindai kartunya: ambil satu slot. Idempoten bila tim sudah ada di ronde pos ini. Ronde lobi dibuat otomatis oleh tim pertama.
create or replace function public.pos_round_join(p_qr uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_team  public.teams;
  v_round public.pos_rounds;
  v_has   boolean;
  v_state game_state;
  v_last  uuid;
begin
  v_post := public.pos_my_post();
  if p_qr is null then raise exception 'invalid_input'; end if;
  perform public.pos_lock(v_post.id);

  select * into v_team from teams where qr_token = p_qr for update;
  if not found then raise exception 'team_not_found'; end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;
  if v_post.max_teams is null or v_post.prize_amounts is null then
    raise exception 'post_not_configured';
  end if;

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running');
  v_has := found;
  if v_has and exists (select 1 from pos_round_teams where round_id = v_round.id and team_id = v_team.id) then
    return jsonb_build_object('state', public.pos_state_json(v_post.id),
                              'team', jsonb_build_object('team_id', v_team.id, 'team_name', v_team.name), 'already', true);
  end if;
  if v_has and v_round.status <> 'lobby' then raise exception 'round_running'; end if;

  if exists (select 1 from pos_round_teams where team_id = v_team.id and active)
     or exists (select 1 from gamble_entries where team_id = v_team.id and status = 'active') then
    raise exception 'team_in_round';
  end if;

  -- pindah pos: pos terakhir yang benar-benar dimainkan tim tidak boleh sama dengan pos ini
  select t.post_id into v_last
    from pos_round_teams t join pos_rounds r on r.id = t.round_id
   where t.team_id = v_team.id and r.status <> 'cancelled'
   order by t.joined_at desc, t.id desc limit 1;
  if v_last is not distinct from v_post.id then raise exception 'same_post_again'; end if;

  if not v_has then
    insert into pos_rounds (post_id, guard_id, max_teams, duration_sec, prize_amounts)
    values (v_post.id, v_uid, v_post.max_teams, v_post.duration_sec, v_post.prize_amounts)
    returning * into v_round;
  end if;
  if (select count(*) from pos_round_teams where round_id = v_round.id) >= v_round.max_teams then
    raise exception 'round_full';
  end if;

  insert into pos_round_teams (round_id, post_id, team_id) values (v_round.id, v_post.id, v_team.id);
  return jsonb_build_object('state', public.pos_state_json(v_post.id),
                            'team', jsonb_build_object('team_id', v_team.id, 'team_name', v_team.name), 'already', false);
end $$;

-- Keluarkan tim yang tidak jadi bermain. Hanya saat ronde masih lobi; slot kosong lagi dan pos Tersedia lagi.
create or replace function public.pos_round_leave(p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
begin
  v_post := public.pos_my_post();
  if p_team_id is null then raise exception 'invalid_input'; end if;
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running');
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_running'; end if;

  delete from pos_round_teams where round_id = v_round.id and team_id = p_team_id;
  if not found then raise exception 'not_in_round'; end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'pos_round_leave', jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id, 'team_id', p_team_id));
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Batalkan ronde lobi (kosongkan semua slot).
create or replace function public.pos_round_cancel()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
  v_n     int;
begin
  v_post := public.pos_my_post();
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running');
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_running'; end if;

  update pos_round_teams set active = false where round_id = v_round.id;
  get diagnostics v_n = row_count;
  update pos_rounds set status = 'cancelled', finished_at = now() where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'pos_round_cancel', jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id, 'teams', v_n, 'by', 'guard'));
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Mulai: hanya bila kuota terpenuhi (slot penuh) dan game open/paused. Menetapkan ends_at = sekarang + batas waktu (null bila pos tanpa timer).
create or replace function public.pos_round_start()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
  v_state game_state;
  v_n     int;
begin
  v_post := public.pos_my_post();
  perform public.pos_lock(v_post.id);

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;

  select count(*) into v_n from pos_round_teams where round_id = v_round.id;
  if v_n < v_round.max_teams then raise exception 'round_not_full'; end if;

  update pos_rounds
     set status = 'running', started_at = now(),
         ends_at = case when v_round.duration_sec is null then null else now() + make_interval(secs => v_round.duration_sec) end   -- tanpa timer: ends_at null
   where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'pos_round_start', jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id, 'teams', v_n));
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Akhiri lebih awal: waktu langsung habis. Idempoten bila waktu sudah habis.
create or replace function public.pos_round_end_early()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
begin
  v_post := public.pos_my_post();
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.ends_at is null then raise exception 'no_timer'; end if;

  if now() < v_round.ends_at then
    update pos_rounds set ends_at = now() where id = v_round.id;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'pos_round_end_early', jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id));
  end if;
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Tetapkan juara berikutnya (juara 1 dulu, lalu 2, dst.). Pos bertimer: hanya sesudah waktu habis; pos tanpa timer: kapan saja selama berjalan. Belum mengkredit apa pun.
create or replace function public.pos_round_pick_winner(p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
  v_row   public.pos_round_teams;
  v_next  int;
begin
  v_post := public.pos_my_post();
  if p_team_id is null then raise exception 'invalid_input'; end if;
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.ends_at is not null and now() < v_round.ends_at then raise exception 'time_not_up'; end if;

  select * into v_row from pos_round_teams where round_id = v_round.id and team_id = p_team_id for update;
  if not found then raise exception 'not_in_round'; end if;
  if v_row.place is not null then
    return jsonb_build_object('state', public.pos_state_json(v_post.id));   -- idempoten
  end if;

  select coalesce(max(place), 0) + 1 into v_next from pos_round_teams where round_id = v_round.id;
  if v_next > cardinality(v_round.prize_amounts) then raise exception 'winners_complete'; end if;

  update pos_round_teams set place = v_next where id = v_row.id;
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Urungkan juara terakhir. Ditolak (`winners_locked`) sesudah ada tim yang klaim.
create or replace function public.pos_round_undo_winner()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.pos_rounds;
  v_last  public.pos_round_teams;
begin
  v_post := public.pos_my_post();
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if exists (select 1 from pos_round_teams where round_id = v_round.id and claimed_at is not null) then
    raise exception 'winners_locked';
  end if;

  select * into v_last from pos_round_teams where round_id = v_round.id and place is not null order by place desc limit 1 for update;
  if not found then raise exception 'nothing_to_undo'; end if;
  update pos_round_teams set place = null where id = v_last.id;
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- Klaim hadiah: tim juara memindai ulang kartunya. Syarat: waktu habis dan SEMUA juara sudah ditetapkan. Mengkredit saldo tepat sekali dan mencatat `payouts`.
-- Klaim terakhir menutup ronde.
create or replace function public.pos_round_claim(p_qr uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_post   public.posts;
  v_team   public.teams;
  v_round  public.pos_rounds;
  v_row    public.pos_round_teams;
  v_state  game_state;
  v_amount bigint;
  v_pay    public.payouts;
  v_closed boolean := false;
  v_cash   bigint;
begin
  v_post := public.pos_my_post();
  if p_qr is null then raise exception 'invalid_input'; end if;
  perform public.pos_lock(v_post.id);

  select * into v_team from teams where qr_token = p_qr for update;
  if not found then raise exception 'team_not_found'; end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.ends_at is not null and now() < v_round.ends_at then raise exception 'time_not_up'; end if;
  if (select count(*) from pos_round_teams where round_id = v_round.id and place is not null) < cardinality(v_round.prize_amounts) then
    raise exception 'winners_incomplete';
  end if;

  select * into v_row from pos_round_teams where round_id = v_round.id and team_id = v_team.id for update;
  if not found then raise exception 'not_in_round'; end if;
  if v_row.place is null then raise exception 'not_a_winner'; end if;
  if v_row.claimed_at is not null then raise exception 'already_claimed'; end if;

  v_amount := v_round.prize_amounts[v_row.place];
  insert into payouts (request_id, post_id, team_id, guard_id, amount, note)
  values (gen_random_uuid(), v_post.id, v_team.id, v_uid, v_amount, 'Juara ' || v_row.place::text)
  returning * into v_pay;
  update teams set cash = cash + v_amount where id = v_team.id returning cash into v_cash;
  update pos_round_teams set claimed_at = now(), payout_id = v_pay.id where id = v_row.id;

  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'pos_round_claim',
          jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id, 'team_id', v_team.id, 'place', v_row.place,
                             'amount', v_amount, 'payout_id', v_pay.id));

  if not exists (select 1 from pos_round_teams where round_id = v_round.id and place is not null and claimed_at is null) then
    update pos_round_teams set active = false where round_id = v_round.id;
    update pos_rounds set status = 'done', finished_at = now() where id = v_round.id;
    v_closed := true;
  end if;

  return jsonb_build_object('state', public.pos_state_json(v_post.id), 'closed', v_closed,
                            'claim', jsonb_build_object('team_id', v_team.id, 'team_name', v_team.name, 'place', v_row.place,
                                                        'amount', v_amount, 'cash', v_cash));
end $$;

-- Tutup ronde (pos bertimer: sesudah waktu habis; tanpa timer: kapan saja): juara yang belum klaim hangus. Dicatat di audit.
create or replace function public.pos_round_close()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post   public.posts;
  v_round  public.pos_rounds;
  v_unclaimed jsonb;
begin
  v_post := public.pos_my_post();
  perform public.pos_lock(v_post.id);

  select * into v_round from pos_rounds where post_id = v_post.id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.ends_at is not null and now() < v_round.ends_at then raise exception 'time_not_up'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.team_id, 'place', t.place) order by t.place), '[]'::jsonb)
    into v_unclaimed
    from pos_round_teams t where t.round_id = v_round.id and t.place is not null and t.claimed_at is null;

  update pos_round_teams set active = false where round_id = v_round.id;
  update pos_rounds set status = 'done', finished_at = now() where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'pos_round_close',
          jsonb_build_object('post_id', v_post.id, 'round_id', v_round.id, 'forfeited', v_unclaimed));
  return jsonb_build_object('state', public.pos_state_json(v_post.id));
end $$;

-- ============================================================ 4. RPC admin ============================================================
-- Atur kuota, batas waktu (null = tanpa timer), dan hadiah per juara. Hanya saat game `setup` (kecuali pos itu belum pernah dikonfigurasi).
create or replace function public.admin_set_post_rules(p_post_id uuid, p_max_teams int, p_duration_sec int, p_prize_amounts bigint[])
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is null then raise exception 'invalid_input'; end if;
  if p_max_teams is null or p_prize_amounts is null then raise exception 'invalid_input'; end if;   -- p_duration_sec null = tanpa timer
  perform public.pos_set_rules_internal(p_post_id, p_max_teams, p_duration_sec, p_prize_amounts, true);
end $$;

-- Batalkan ronde yang macet (lobi atau berjalan). Hadiah yang sudah diklaim tetap. Boleh di status game mana pun.
create or replace function public.admin_pos_round_cancel(p_post_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_round public.pos_rounds;
  v_claimed int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is null then raise exception 'invalid_input'; end if;
  perform public.pos_lock(p_post_id);

  select * into v_round from pos_rounds where post_id = p_post_id and status in ('lobby', 'running') for update;
  if not found then raise exception 'no_round'; end if;
  select count(*) into v_claimed from pos_round_teams where round_id = v_round.id and claimed_at is not null;

  update pos_round_teams set active = false where round_id = v_round.id;
  update pos_rounds set status = 'cancelled', finished_at = now() where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'pos_round_cancel',
          jsonb_build_object('post_id', p_post_id, 'round_id', v_round.id, 'was', v_round.status, 'claimed', v_claimed, 'by', 'admin'));
end $$;

-- Ringkasan ronde aktif tiap pos untuk papan admin: post_id, status, terisi, kuota, ends_at.
create or replace function public.admin_pos_round_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'post_id', r.post_id, 'round_id', r.id, 'status', r.status, 'max_teams', r.max_teams, 'ends_at', r.ends_at,
             'teams', (select count(*) from pos_round_teams t where t.round_id = r.id),
             'unclaimed', (select count(*) from pos_round_teams t where t.round_id = r.id and t.place is not null and t.claimed_at is null)))
      from pos_rounds r where r.status in ('lobby', 'running')), '[]'::jsonb);
end $$;

-- Pos hanya `rally` (dijaga guard) atau `lomba` (dijaga PIC). Sama dengan versi judi-cards.sql, ditambah aturan ronde (hanya pos rally biasa).
drop function if exists public.admin_upsert_post(uuid, text, text, uuid, text);
create or replace function public.admin_upsert_post(
  p_post_id uuid, p_name text, p_location text, p_guard_id uuid, p_kind text default 'rally',
  p_max_teams int default null, p_duration_sec int default null, p_prize_amounts bigint[] default null
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id   uuid;
  v_kind text := coalesce(p_kind, 'rally');
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_name is null or btrim(p_name) = '' or p_location is null or btrim(p_location) = '' or p_guard_id is null
     or v_kind not in ('rally', 'lomba') then
    raise exception 'invalid_input';
  end if;
  if v_kind = 'lomba' and (p_max_teams is not null or p_duration_sec is not null or p_prize_amounts is not null) then
    raise exception 'invalid_input';                -- lomba tidak memakai aturan ronde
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
    perform public.pos_set_rules_internal(v_id, p_max_teams, p_duration_sec, p_prize_amounts, false);   -- pos baru: belum ada riwayat
  else
    perform 1 from posts where id = p_post_id for update;
    if not found then raise exception 'post_not_found'; end if;
    -- pos Remember Card tidak boleh diubah menjadi lomba (penandanya hanya untuk pos rally)
    if v_kind = 'lomba' and exists (select 1 from posts where id = p_post_id and is_remember_card) then
      raise exception 'invalid_input';
    end if;
    update posts set name = btrim(p_name), location = btrim(p_location), guard_id = p_guard_id, kind = v_kind
     where id = p_post_id;
    v_id := p_post_id;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'upsert_post', jsonb_build_object('post_id', v_id, 'created', false, 'name', btrim(p_name),
                                                           'guard_id', p_guard_id, 'kind', v_kind));
    perform public.pos_set_rules_internal(v_id, p_max_teams, p_duration_sec, p_prize_amounts, true);
  end if;
  return v_id;
end $$;

-- ============================================================ 5. saklar manual dan hadiah manual dimatikan untuk pos rally ============================================================
-- Ketersediaan pos rally kini otomatis (rally_sync_open). Lomba tetap tanpa saklar, Remember Card otomatis sejak judi-cards.sql: semuanya `not_applicable`.
create or replace function public.guard_set_post_open(p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  if p_open is null then raise exception 'invalid_argument'; end if;
  perform 1 from posts where guard_id = auth.uid();
  if not found then raise exception 'forbidden'; end if;
  raise exception 'not_applicable';
end $$;

create or replace function public.admin_set_post_open(p_post_id uuid, p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is null or p_open is null then raise exception 'invalid_input'; end if;
  perform 1 from posts where id = p_post_id;
  if not found then raise exception 'post_not_found'; end if;
  raise exception 'not_applicable';
end $$;

-- Sama dengan payout-allow-unavailable-post.sql, ditambah: pos rally biasa memberi hadiah lewat ronde (pos_round_claim), bukan nominal manual.
create or replace function public.award_payout(p_request_id uuid, p_team_id uuid, p_amount bigint, p_note text default null::text)
returns payouts
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_post     public.posts;
  v_state    game_state;
  v_existing public.payouts;
  v_row      public.payouts;
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;

  select * into v_post from posts where guard_id = v_uid;
  if not found then raise exception 'forbidden'; end if;
  if v_post.kind = 'rally' then raise exception 'not_applicable'; end if;   -- hadiah rally = juara ronde, diklaim lewat scan ulang

  perform 1 from teams where id = p_team_id for update;
  if not found then raise exception 'team_not_found'; end if;

  select * into v_existing from payouts where request_id = p_request_id;
  if found then
    if v_existing.guard_id = v_uid and v_existing.team_id = p_team_id
       and v_existing.amount = p_amount then
      return v_existing;
    end if;
    raise exception 'request_id_conflict';
  end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;

  if p_amount is null or p_amount < 1 then raise exception 'invalid_amount'; end if;

  insert into payouts (request_id, post_id, team_id, guard_id, amount, note)
  values (p_request_id, v_post.id, p_team_id, v_uid, p_amount, p_note)
  on conflict (request_id) do nothing
  returning * into v_row;
  if not found then raise exception 'request_id_conflict'; end if;

  update teams set cash = cash + p_amount where id = p_team_id;

  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'payout_awarded',
          jsonb_build_object('payout_id', v_row.id, 'team_id', p_team_id,
                             'post_id', v_post.id, 'amount', p_amount));
  return v_row;
end $$;

-- ============================================================ 6. status game: finish diblokir selama ada ronde berjalan ============================================================
-- Sama dengan versi judi-cards.sql, ditambah: finish diblokir (`pos_round_unfinished`) selama ada ronde pos `running` (termasuk yang menunggu klaim juara);
-- ronde lobi otomatis dibatalkan saat finish. Jalan keluar: guard menutup ronde (pos_round_close) atau admin membatalkan (admin_pos_round_cancel).
create or replace function public.admin_set_game_state(p_state game_state)
returns game_state
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_cur     game_state;
  v_news    int;
  v_paused  timestamptz;
  v_shift   interval;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  perform public.ob_lock();

  if p_state = 'finished' then
    perform 1 from teams order by id for update;
  end if;

  select state, paused_at into v_cur, v_paused from game_settings for update;

  if not ((v_cur = 'setup'  and p_state = 'open')
       or (v_cur = 'open'   and p_state in ('paused', 'finished'))
       or (v_cur = 'paused' and p_state in ('open', 'finished'))) then
    raise exception 'invalid_state_transition';
  end if;

  if p_state = 'finished' then
    select count(*) into v_news from news where status = 'live';
    if v_news > 0 then
      raise exception 'news_pending';
    end if;
    if exists (select 1 from gamble_entries where status = 'settled' and claimed_at is null) then
      raise exception 'gamble_unclaimed';
    end if;
    if exists (select 1 from pos_rounds where status = 'running') then
      raise exception 'pos_round_unfinished';
    end if;
    update pos_round_teams set active = false
     where round_id in (select id from pos_rounds where status = 'lobby');
    update pos_rounds set status = 'cancelled', finished_at = now() where status = 'lobby';
    perform set_config('classmeet.system', 'off', true);
    perform public.freeze_leaderboard_internal();
  end if;

  if p_state = 'open' and v_cur = 'paused' and v_paused is not null then
    v_shift := now() - v_paused;
    perform set_config('classmeet.system', 'on', true);
    update news set effect_at = effect_at + v_shift where status = 'live';
    perform set_config('classmeet.system', 'off', true);
    update game_settings set news_next_allowed_at = news_next_allowed_at + v_shift
     where news_next_allowed_at is not null;
  end if;

  update game_settings
     set state = p_state,
         paused_at = case when p_state = 'paused' then now() else null end,
         started_at = case when v_cur = 'setup' and p_state = 'open' then now() else started_at end,
         market_opened_at = case
           when p_state = 'open' and (v_cur = 'setup' or v_paused is null or v_paused < now() - interval '60 minutes')
             then now() else market_opened_at end,
         updated_at = now() where true;

  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'set_state', jsonb_build_object('from', v_cur, 'to', p_state));

  if p_state = 'open' then
    perform public.process_news_cycle();
    perform public.shop_init_assets();
  end if;
  return p_state;
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function public.pos_my_post() from public, anon, authenticated;
revoke all on function public.pos_lock(uuid) from public, anon, authenticated;
revoke all on function public.pos_round_json(uuid) from public, anon, authenticated;
revoke all on function public.pos_state_json(uuid) from public, anon, authenticated;
revoke all on function public.pos_set_rules_internal(uuid, int, int, bigint[], boolean) from public, anon, authenticated;
revoke all on function public.rally_sync_open() from public, anon, authenticated;
revoke all on function public.rally_sync_trg() from public, anon, authenticated;
revoke all on function public.rally_notify_posts() from public, anon, authenticated;
revoke all on function public.pos_block_gamble_team() from public, anon, authenticated;

revoke all on function public.pos_round_get() from public, anon;
revoke all on function public.pos_round_join(uuid) from public, anon;
revoke all on function public.pos_round_leave(uuid) from public, anon;
revoke all on function public.pos_round_cancel() from public, anon;
revoke all on function public.pos_round_start() from public, anon;
revoke all on function public.pos_round_end_early() from public, anon;
revoke all on function public.pos_round_pick_winner(uuid) from public, anon;
revoke all on function public.pos_round_undo_winner() from public, anon;
revoke all on function public.pos_round_claim(uuid) from public, anon;
revoke all on function public.pos_round_close() from public, anon;
revoke all on function public.admin_set_post_rules(uuid, int, int, bigint[]) from public, anon;
revoke all on function public.admin_pos_round_cancel(uuid) from public, anon;
revoke all on function public.admin_pos_round_list() from public, anon;
revoke all on function public.admin_upsert_post(uuid, text, text, uuid, text, int, int, bigint[]) from public, anon;
revoke all on function public.guard_set_post_open(boolean) from public, anon;
revoke all on function public.admin_set_post_open(uuid, boolean) from public, anon;
revoke all on function public.award_payout(uuid, uuid, bigint, text) from public, anon;
revoke all on function public.admin_set_game_state(game_state) from public, anon;

grant execute on function public.pos_round_get() to authenticated;
grant execute on function public.pos_round_join(uuid) to authenticated;
grant execute on function public.pos_round_leave(uuid) to authenticated;
grant execute on function public.pos_round_cancel() to authenticated;
grant execute on function public.pos_round_start() to authenticated;
grant execute on function public.pos_round_end_early() to authenticated;
grant execute on function public.pos_round_pick_winner(uuid) to authenticated;
grant execute on function public.pos_round_undo_winner() to authenticated;
grant execute on function public.pos_round_claim(uuid) to authenticated;
grant execute on function public.pos_round_close() to authenticated;
grant execute on function public.admin_set_post_rules(uuid, int, int, bigint[]) to authenticated;
grant execute on function public.admin_pos_round_cancel(uuid) to authenticated;
grant execute on function public.admin_pos_round_list() to authenticated;
grant execute on function public.admin_upsert_post(uuid, text, text, uuid, text, int, int, bigint[]) to authenticated;
grant execute on function public.guard_set_post_open(boolean) to authenticated;
grant execute on function public.admin_set_post_open(uuid, boolean) to authenticated;
grant execute on function public.award_payout(uuid, uuid, bigint, text) to authenticated;
grant execute on function public.admin_set_game_state(game_state) to authenticated;

-- selaraskan ketersediaan pos yang sudah ada dengan aturan baru (pos belum dikonfigurasi = Tidak tersedia)
select public.rally_sync_open();

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
