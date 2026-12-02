-- Pos Judi, tambahan: minigame TEBAK KARTU dan PENCAIRAN hasil lewat scan ulang. Aman dijalankan ulang. Jalankan SESUDAH judi.sql dan
-- trading-shop.sql (yang terakhir menimpa admin_set_game_state), dan SEBELUM game-reset.sql (admin_reset_game ikut mengosongkan tabel baru di sini).
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/judi-cards.sql
--
-- Mode kartu (`gamble_rounds.mode = 'cards'`): 52 kartu remi (tanpa joker) diacak server ke 52 slot bernomor 1..52 dan ditampilkan di layar
-- publik. Tim menebak PASANGAN: dua kartu dengan jumlah/rank DAN warna sama (bentuk boleh beda). 52 kartu = tepat 26 pasangan (tiap rank
-- punya 2 merah dan 2 hitam). Tebakan benar menaikkan `correct_count` otomatis (tanpa +/-); tebakan salah tidak berakibat apa pun.
--   card 0..51: suit = card / 13 (0 sekop, 1 hati, 2 wajik, 3 keriting), rank = card % 13 (0 = A ... 12 = K).
--   merah = hati/wajik, hitam = sekop/keriting. Kunci pasangan = rank * 2 + (merah ? 1 : 0).
-- Wajah kartu TIDAK PERNAH dikirim ke klien kecuali boleh terlihat (lihat gamble_display): mode buka, sudah dipasangkan, tebakan terakhir
-- (4 detik), atau ronde sudah habis/selesai. Susunan kartu hanya terbaca lewat RPC security definer.
--
-- Pencairan: Selesai TIDAK lagi mengkredit saldo. Selesai hanya menetapkan hasil (`payout`, status `settled`); saldo masuk saat tim
-- memindai kartunya lagi di pos (`gamble_claim`). Hasil yang belum diambil disebut "belum diambil" (`claimed_at is null`). Finish game
-- diblokir (`gamble_unclaimed`) selama ada yang belum diambil; admin bisa mencairkan paksa (`admin_gamble_claim`).
--
-- Isi skrip:
--   1. Kolom/tabel baru: gamble_config (mode, card_duration_sec), gamble_rounds (mode, duration_sec, ends_at, cards_open, shuffle_seq),
--      gamble_entries (claimed_at, claim_id), gamble_picks, gamble_cards; gamble_events.kind + pair/claim.
--   2. Fungsi internal: gamble_card_pair_key, gamble_config_json, gamble_round_json, gamble_claim_json, gamble_settle_internal (tanpa kredit).
--   3. RPC penjaga: gamble_get_round, gamble_join, gamble_start, gamble_adjust (ditolak di mode kartu), gamble_shuffle,
--      gamble_start_memorize (Waktu Mengingat; menggantikan gamble_set_cards_open), gamble_pick, gamble_undo_pick, gamble_claim. RPC layar: gamble_display.
--   4. RPC admin: admin_gamble_get, admin_gamble_save_config (+mode, +durasi), admin_gamble_claim; admin_set_game_state memblokir finish.
--   5. Trigger sinyal realtime (t = 'gamble') pada gamble_rounds, gamble_entries, gamble_cards, gamble_picks.
-- Giliran (2 Des): penjaga memilih tim pertama (pemenang suit) di lobi (`gamble_set_first`); Mulai wajib punya tim pertama (`first_team_required`, otomatis bila
-- hanya satu tim). Tebakan dikunci ke tim yang gilirannya (`not_your_turn`) dan giliran SELALU pindah ke tim di bawahnya (berputar) sesudah tiap
-- tebakan; undo tebakan terakhir mengembalikan giliran. `gamble_set_turn` memindahkan giliran secara eksplisit (koreksi; diaudit).
-- Galat baru: round_full, memorize_required, memorizing, memorize_used, remember_card_busy, not_your_turn, first_team_required, cards_not_shuffled, cards_open, card_taken, same_card, round_time_up, nothing_to_claim, nothing_to_undo, gamble_unclaimed.
-- Urutan kunci: kunci advisory pos (`gamble:<post_id>`) -> baris tim -> baris kartu/entri.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 0. pos Remember Card = SATU pos rally terpilih ============================================================
-- (2 Des) "Remember Card" (nama pengguna untuk fitur ini; identifier internal tetap gamble_*) BUKAN jenis pos: pos tetap `rally`, dan admin menunjuk
-- satu pos sebagai pos Remember Card (`posts.is_remember_card`, maksimal satu lewat indeks unik). Pos `judi` lama dimigrasi menjadi `rally` dan
-- pos judi pertama (urut nama) otomatis menjadi pos terpilih. judi.sql masih memasang 'judi' pada posts_kind_check: skrip ini harus dimuat SESUDAHNYA.
alter table public.posts add column if not exists is_remember_card boolean not null default false;
update public.posts set is_remember_card = true
 where id = (select id from public.posts where kind = 'judi' order by name limit 1)
   and not exists (select 1 from public.posts where is_remember_card);
update public.posts set kind = 'rally' where kind = 'judi';
alter table public.posts drop constraint if exists posts_kind_check;
alter table public.posts add constraint posts_kind_check check (kind in ('rally', 'lomba'));
create unique index if not exists posts_one_remember_card on public.posts ((true)) where is_remember_card;

-- ============================================================ 1. kolom dan tabel ============================================================
alter table public.gamble_config add column if not exists mode text not null default 'cards';
alter table public.gamble_config add column if not exists card_duration_sec int not null default 300;
-- Maksimal peserta lobi per ronde (pos otomatis Tidak tersedia bila penuh) dan lama "Waktu Mengingat" (kartu terbuka lalu menutup otomatis).
alter table public.gamble_config add column if not exists max_players int not null default 4;
alter table public.gamble_config add column if not exists memorize_sec int not null default 30;
alter table public.gamble_config drop constraint if exists gamble_config_players_check;
alter table public.gamble_config add constraint gamble_config_players_check check (max_players between 1 and 52);
alter table public.gamble_config drop constraint if exists gamble_config_memorize_check;
alter table public.gamble_config add constraint gamble_config_memorize_check check (memorize_sec between 5 and 600);
alter table public.gamble_config drop constraint if exists gamble_config_mode_check;
alter table public.gamble_config add constraint gamble_config_mode_check check (mode in ('manual', 'cards'));
alter table public.gamble_config drop constraint if exists gamble_config_duration_check;
alter table public.gamble_config add constraint gamble_config_duration_check check (card_duration_sec between 10 and 3600);
-- Konfigurasi lama dengan target > 26 tidak muat di 52 kartu: biarkan `manual` supaya batasan di bawah bisa dipasang.
update public.gamble_config set mode = 'manual' where id and target_benar > 26;
alter table public.gamble_config drop constraint if exists gamble_config_cards_target_ok;
alter table public.gamble_config add constraint gamble_config_cards_target_ok check (mode = 'manual' or target_benar <= 26);

-- Ronde lama (sebelum skrip ini) tetap `manual`. Ronde baru menyalin mode dan durasi dari konfigurasi.
alter table public.gamble_rounds add column if not exists mode text not null default 'manual';
alter table public.gamble_rounds add column if not exists duration_sec int;
alter table public.gamble_rounds add column if not exists ends_at timestamptz;
alter table public.gamble_rounds add column if not exists cards_open boolean not null default false;   -- tidak dipakai lagi: buka/tutup kini fase Waktu Mengingat
alter table public.gamble_rounds add column if not exists max_players int not null default 4;
alter table public.gamble_rounds add column if not exists memorize_sec int not null default 30;
alter table public.gamble_rounds add column if not exists memorize_started_at timestamptz;
alter table public.gamble_rounds add column if not exists memorize_ends_at timestamptz;
alter table public.gamble_rounds add column if not exists shuffle_seq int not null default 0;
alter table public.gamble_rounds drop constraint if exists gamble_rounds_mode_check;
alter table public.gamble_rounds add constraint gamble_rounds_mode_check check (mode in ('manual', 'cards'));

-- Giliran menebak (mode kartu): tim pertama (hasil suit) dipilih penjaga saat lobi; sesudah Mulai giliran berputar menurut daftar peserta.
alter table public.gamble_rounds add column if not exists first_team_id uuid references public.teams(id);
alter table public.gamble_rounds add column if not exists turn_team_id uuid references public.teams(id);

alter table public.gamble_entries add column if not exists claimed_at timestamptz;
alter table public.gamble_entries add column if not exists claim_id uuid;
create index if not exists gamble_entries_unclaimed_idx on public.gamble_entries (team_id) where status = 'settled' and claimed_at is null;

alter table public.gamble_events drop constraint if exists gamble_events_kind_check;
alter table public.gamble_events add constraint gamble_events_kind_check
  check (kind in ('join', 'leave', 'correct_inc', 'correct_dec', 'settle', 'void', 'pair', 'claim'));

create table if not exists public.gamble_picks (
  id         bigint generated always as identity primary key,
  round_id   uuid     not null references public.gamble_rounds(id),
  team_id    uuid     not null references public.teams(id),
  slot_a     smallint not null check (slot_a between 1 and 52),
  slot_b     smallint not null check (slot_b between 1 and 52 and slot_b <> slot_a),
  is_pair    boolean  not null,
  undone     boolean  not null default false,
  request_id uuid     not null unique,
  actor_id   uuid,
  created_at timestamptz not null default now()
);
create index if not exists gamble_picks_round_idx on public.gamble_picks (round_id, id);

create table if not exists public.gamble_cards (
  round_id   uuid     not null references public.gamble_rounds(id),
  slot       smallint not null check (slot between 1 and 52),
  card       smallint not null check (card between 0 and 51),
  matched_by uuid references public.teams(id),
  matched_at timestamptz,
  pick_id    bigint references public.gamble_picks(id),
  primary key (round_id, slot),
  unique (round_id, card)
);

do $$
declare t text;
begin
  foreach t in array array['gamble_picks', 'gamble_cards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 2. fungsi internal ============================================================
-- Kunci pasangan: dua kartu berpasangan bila kuncinya sama (rank sama DAN warna sama).
create or replace function public.gamble_card_pair_key(p_card int)
returns int
language sql immutable
as $$
  select (p_card % 13) * 2 + case when p_card / 13 in (1, 2) then 1 else 0 end
$$;

create or replace function public.gamble_config_json()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('target_benar', c.target_benar, 'step_bps', c.step_bps, 'max_bps', c.max_bps,
                            'min_bid', c.min_bid, 'max_bid', c.max_bid,
                            'base_bps', greatest(0, 10000 - c.target_benar * c.step_bps),
                            'mode', c.mode, 'card_duration_sec', c.card_duration_sec,
                            'max_players', c.max_players, 'memorize_sec', c.memorize_sec)
    from gamble_config c where c.id
$$;

-- Keadaan satu ronde beserta pesertanya (null bila ronde tidak ada). `matched` hanya memuat nomor slot yang sudah dipasangkan, TANPA wajah kartu.
create or replace function public.gamble_round_json(p_round uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id, 'post_id', r.post_id, 'status', r.status,
    'target_benar', r.target_benar, 'step_bps', r.step_bps, 'max_bps', r.max_bps,
    'min_bid', r.min_bid, 'max_bid', r.max_bid, 'note', r.note,
    'created_at', r.created_at, 'started_at', r.started_at, 'settled_at', r.settled_at,
    'mode', r.mode, 'duration_sec', r.duration_sec, 'ends_at', r.ends_at,
    -- kartu terbuka hanya selama Waktu Mengingat (dihitung dari jam database, jadi menutup sendiri tanpa tugas terjadwal)
    'cards_open', (r.memorize_ends_at is not null and now() < r.memorize_ends_at),
    'memorize_sec', r.memorize_sec, 'memorize_ends_at', r.memorize_ends_at,
    'memorize_done', (r.memorize_ends_at is not null and now() >= r.memorize_ends_at),
    'max_players', r.max_players, 'shuffle_seq', r.shuffle_seq,
    'first_team_id', (select e.team_id from gamble_entries e
                       where e.round_id = r.id and e.team_id = r.first_team_id and e.status = 'active'),
    'turn_team_id', r.turn_team_id,
    'cards_ready', exists (select 1 from gamble_cards c where c.round_id = r.id),
    'matched', coalesce((
      select jsonb_agg(jsonb_build_object('slot', c.slot, 'team_id', c.matched_by) order by c.slot)
        from gamble_cards c where c.round_id = r.id and c.matched_by is not null), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'team_id', e.team_id, 'team_name', t.name, 'amount', e.amount, 'correct_count', e.correct_count,
               'pct_bps', public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps),
               'payout', coalesce(e.payout,
                           (e.amount * public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps)) / 10000),
               'status', e.status, 'claimed_at', e.claimed_at) order by e.created_at, e.id)
        from gamble_entries e join teams t on t.id = e.team_id
       where e.round_id = r.id), '[]'::jsonb))
    from gamble_rounds r where r.id = p_round
$$;

-- Hasil satu pencairan (semua entri yang diambil dengan `claim_id` ini) beserta saldo tim sesudahnya.
create or replace function public.gamble_claim_json(p_claim uuid, p_team uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'team_id', t.id, 'team_name', t.name, 'cash', t.cash,
    'total', coalesce(sum(e.payout), 0),
    'items', coalesce(jsonb_agg(jsonb_build_object(
               'round_id', e.round_id, 'amount', e.amount, 'correct_count', e.correct_count,
               'pct_bps', public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps),
               'payout', e.payout) order by e.id) filter (where e.id is not null), '[]'::jsonb))
    from teams t
    left join gamble_entries e on e.team_id = t.id and e.claim_id = p_claim
    left join gamble_rounds r on r.id = e.round_id
   where t.id = p_team
   group by t.id, t.name, t.cash
$$;

-- Tetapkan hasil semua peserta aktif lalu tutup ronde. TIDAK mengkredit saldo: saldo masuk saat tim memindai kartunya (gamble_claim).
-- Pemanggil WAJIB sudah memegang kunci advisory pos dan sudah memastikan ronde `running`.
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
    v_pay := (v_e.amount * public.gamble_pct_bps(v_e.correct_count, v_r.target_benar, v_r.step_bps, v_r.max_bps)) / 10000;
    update gamble_entries set status = 'settled', payout = v_pay where id = v_e.id;
    insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, actor_id)
    values (p_round, v_e.team_id, 'settle', 0, v_e.correct_count, p_actor);
    v_bid := v_bid + v_e.amount; v_paid := v_paid + v_pay; v_n := v_n + 1;
  end loop;
  update gamble_rounds set status = 'settled', settled_at = now() where id = p_round;
  insert into audit_log (actor_id, action, payload)
  values (p_actor, 'gamble_round_settled',
          jsonb_build_object('round_id', p_round, 'post_id', v_r.post_id, 'teams', v_n,
                             'total_bid', v_bid, 'total_payout', v_paid, 'by', p_by, 'unclaimed', true));
end $$;

-- ============================================================ 3. RPC penjaga ============================================================
create or replace function public.gamble_get_round()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round uuid;
  v_last  uuid;
begin
  v_post := public.gamble_my_post();
  select id into v_round from gamble_rounds where post_id = v_post.id and status in ('lobby', 'running');
  select id into v_last from gamble_rounds where post_id = v_post.id and status = 'settled' order by settled_at desc limit 1;
  return jsonb_build_object(
    'post', jsonb_build_object('id', v_post.id, 'name', v_post.name, 'location', v_post.location, 'is_open', v_post.is_open),
    'config', public.gamble_config_json(),
    'round', public.gamble_round_json(v_round),
    'last_settled', public.gamble_round_json(v_last),
    'unclaimed', coalesce((
      select jsonb_agg(jsonb_build_object(
               'team_id', e.team_id, 'team_name', t.name, 'round_id', e.round_id, 'amount', e.amount,
               'correct_count', e.correct_count,
               'pct_bps', public.gamble_pct_bps(e.correct_count, r.target_benar, r.step_bps, r.max_bps),
               'payout', e.payout) order by e.id)
        from gamble_entries e
        join gamble_rounds r on r.id = e.round_id
        join teams t on t.id = e.team_id
       where r.post_id = v_post.id and e.status = 'settled' and e.claimed_at is null), '[]'::jsonb),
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

-- Pos penjaga yang ditunjuk sebagai pos Remember Card (selain itu `not_judi_post`; penjaga pos lain memakai halaman penjaga biasa).
create or replace function public.gamble_my_post()
returns public.posts
language plpgsql stable security definer set search_path = public
as $$
declare v public.posts;
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  select * into v from posts where guard_id = auth.uid();
  if not found then raise exception 'forbidden'; end if;
  if not v.is_remember_card then raise exception 'not_judi_post'; end if;
  return v;
end $$;

-- Sama dengan versi judi.sql, tetapi ronde baru menyalin mode, durasi, maks. pemain, dan waktu mengingat dari konfigurasi.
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
    insert into gamble_rounds (post_id, guard_id, target_benar, step_bps, max_bps, min_bid, max_bid, mode, duration_sec,
                               max_players, memorize_sec)
    values (v_post.id, v_uid, v_cfg.target_benar, v_cfg.step_bps, v_cfg.max_bps, v_cfg.min_bid, v_cfg.max_bid,
            v_cfg.mode, case when v_cfg.mode = 'cards' then v_cfg.card_duration_sec end,
            v_cfg.max_players, v_cfg.memorize_sec)
    returning * into v_round;
  elsif v_round.status <> 'lobby' then
    raise exception 'round_not_lobby';
  end if;

  if p_amount < v_round.min_bid or p_amount > v_round.max_bid then raise exception 'bid_out_of_range'; end if;
  if exists (select 1 from gamble_entries where team_id = p_team_id and status = 'active') then
    raise exception 'team_in_round';
  end if;
  -- pos penuh: maksimal pemain per ronde tercapai
  if (select count(*) from gamble_entries where round_id = v_round.id and status = 'active') >= v_round.max_players then
    raise exception 'round_full';
  end if;

  update teams set cash = cash - p_amount where id = p_team_id and cash >= p_amount;
  if not found then raise exception 'insufficient_cash'; end if;

  insert into gamble_entries (round_id, team_id, amount) values (v_round.id, p_team_id, p_amount);
  insert into gamble_events (round_id, team_id, kind, delta_cash, request_id, actor_id)
  values (v_round.id, p_team_id, 'join', -p_amount, p_request_id, v_uid);
  return public.gamble_round_json(v_round.id);
end $$;

-- Tim berikutnya menurut daftar peserta (urutan masuk, sama dengan gamble_round_json), berputar ke atas setelah tim terakhir.
create or replace function public.gamble_next_team(p_round uuid, p_current uuid)
returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order uuid[];
  v_i     int;
begin
  select array_agg(e.team_id order by e.created_at, e.id) into v_order
    from gamble_entries e where e.round_id = p_round and e.status = 'active';
  if v_order is null then return null; end if;
  v_i := array_position(v_order, p_current);
  if v_i is null then return v_order[1]; end if;
  return v_order[(v_i % cardinality(v_order)) + 1];
end $$;

-- Pilih tim yang menebak PERTAMA (pemenang suit). Hanya saat lobi, mode kartu; tim harus sudah ikut.
create or replace function public.gamble_set_first(p_round_id uuid, p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null or p_team_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;
  if not exists (select 1 from gamble_entries where round_id = p_round_id and team_id = p_team_id and status = 'active') then
    raise exception 'entry_not_found';
  end if;

  update gamble_rounds set first_team_id = p_team_id where id = p_round_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_first_team_set', jsonb_build_object('round_id', p_round_id, 'post_id', v_post.id, 'team_id', p_team_id));
  return public.gamble_round_json(p_round_id);
end $$;

-- Pindahkan giliran menebak ke tim lain (koreksi, mis. salah giliran). Hanya saat ronde kartu berjalan; tercatat di audit.
create or replace function public.gamble_set_turn(p_round_id uuid, p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null or p_team_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;
  if not exists (select 1 from gamble_entries where round_id = p_round_id and team_id = p_team_id and status = 'active') then
    raise exception 'entry_not_found';
  end if;

  update gamble_rounds set turn_team_id = p_team_id where id = p_round_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_turn_set',
          jsonb_build_object('round_id', p_round_id, 'post_id', v_post.id, 'from', v_round.turn_team_id, 'team_id', p_team_id));
  return public.gamble_round_json(p_round_id);
end $$;

-- Mulai: kunci daftar peserta. Mode kartu: kartu wajib sudah diacak dan TERTUTUP; waktu mulai berjalan dari sini.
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
  if v_round.mode = 'cards' then
    if (select count(*) from gamble_cards where round_id = v_round.id) <> 52 then raise exception 'cards_not_shuffled'; end if;
    -- Waktu Mengingat wajib dijalankan sekali dan harus sudah selesai (kartu menutup sendiri saat waktunya habis)
    if v_round.memorize_started_at is null then raise exception 'memorize_required'; end if;
    if now() < v_round.memorize_ends_at then raise exception 'memorizing'; end if;
    -- tim pertama (pemenang suit) wajib dipilih; bila hanya ada satu tim, dialah yang pertama
    if not exists (select 1 from gamble_entries where round_id = v_round.id and team_id = v_round.first_team_id and status = 'active') then
      if (select count(*) from gamble_entries where round_id = v_round.id and status = 'active') = 1 then
        select team_id into v_round.first_team_id from gamble_entries where round_id = v_round.id and status = 'active';
      else
        raise exception 'first_team_required';
      end if;
    end if;
  end if;

  update gamble_rounds
     set status = 'running', started_at = now(),
         ends_at = case when mode = 'cards' then now() + make_interval(secs => duration_sec) end,
         first_team_id = case when mode = 'cards' then v_round.first_team_id end,
         turn_team_id = case when mode = 'cards' then v_round.first_team_id end
   where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_round_started',
          jsonb_build_object('round_id', v_round.id, 'post_id', v_post.id, 'mode', v_round.mode,
                             'teams', (select count(*) from gamble_entries where round_id = v_round.id and status = 'active')));
  return public.gamble_round_json(v_round.id);
end $$;

-- Sama dengan versi judi.sql; di ronde kartu ditolak (poin hanya dari tebakan benar).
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
  if v_round.mode = 'cards' then raise exception 'invalid_input'; end if;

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

-- Acak kartu (hanya saat lobi, mode kartu): susunan baru, kartu tertutup. Boleh diulang sebelum Mulai.
create or replace function public.gamble_shuffle(p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;

  delete from gamble_cards where round_id = v_round.id;
  insert into gamble_cards (round_id, slot, card)
  select v_round.id, (row_number() over (order by random()))::smallint, c::smallint from generate_series(0, 51) c;
  -- kocokan baru = susunan baru, jadi kesempatan Waktu Mengingat kembali
  update gamble_rounds
     set cards_open = false, memorize_started_at = null, memorize_ends_at = null, shuffle_seq = shuffle_seq + 1
   where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_cards_shuffled', jsonb_build_object('round_id', v_round.id, 'post_id', v_post.id));
  return public.gamble_round_json(v_round.id);
end $$;

-- Mulai "Waktu Mengingat": semua kartu terbuka selama `memorize_sec`, lalu menutup otomatis. Hanya saat lobi, mode kartu, setelah diacak, dan
-- SEKALI per kocokan (`memorize_used`); Acak ulang membuka kesempatan lagi. Menggantikan tombol Buka/Tutup (gamble_set_cards_open dihapus).
drop function if exists public.gamble_set_cards_open(uuid, boolean);
create or replace function public.gamble_start_memorize(p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_round public.gamble_rounds;
begin
  v_post := public.gamble_my_post();
  if p_round_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'lobby' then raise exception 'round_not_lobby'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;
  if (select count(*) from gamble_cards where round_id = v_round.id) <> 52 then raise exception 'cards_not_shuffled'; end if;
  if v_round.memorize_started_at is not null then raise exception 'memorize_used'; end if;

  update gamble_rounds
     set memorize_started_at = now(), memorize_ends_at = now() + make_interval(secs => memorize_sec)
   where id = v_round.id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_memorize_started',
          jsonb_build_object('round_id', v_round.id, 'post_id', v_post.id, 'seconds', v_round.memorize_sec));
  return public.gamble_round_json(v_round.id);
end $$;

-- Tebak sepasang kartu (nomor slot 1..52) atas nama satu tim. Pasangan = rank DAN warna sama. Benar: kedua kartu terkunci terbuka dan poin tim
-- +1 otomatis. Salah: tidak ada akibat selain dicatat (dua kartu terbuka sebentar di layar). Idempoten menurut p_request_id.
-- Mengembalikan {pair: bool, round: ...}.
create or replace function public.gamble_pick(p_request_id uuid, p_round_id uuid, p_team_id uuid, p_slot_a int, p_slot_b int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_pk    public.gamble_picks;
  v_e     public.gamble_entries;
  v_ca    public.gamble_cards;
  v_cb    public.gamble_cards;
  v_pair  boolean;
  v_new   int;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_round_id is null or p_team_id is null or p_slot_a is null or p_slot_b is null
     or p_slot_a not between 1 and 52 or p_slot_b not between 1 and 52 then
    raise exception 'invalid_input';
  end if;
  if p_slot_a = p_slot_b then raise exception 'same_card'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_pk from gamble_picks where request_id = p_request_id;
  if found then
    if v_pk.round_id = p_round_id and v_pk.team_id = p_team_id and v_pk.actor_id = v_uid then
      return jsonb_build_object('pair', v_pk.is_pair, 'round', public.gamble_round_json(p_round_id));
    end if;
    raise exception 'request_id_conflict';
  end if;

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;
  if v_round.ends_at is not null and now() > v_round.ends_at then raise exception 'round_time_up'; end if;

  select * into v_e from gamble_entries where round_id = p_round_id and team_id = p_team_id and status = 'active' for update;
  if not found then raise exception 'entry_not_found'; end if;
  -- giliran dikunci server (ronde lama tanpa giliran, `turn_team_id` null, tidak dibatasi dan mulai berputar dari tebakan ini)
  if v_round.turn_team_id is not null and v_round.turn_team_id <> p_team_id then raise exception 'not_your_turn'; end if;

  select * into v_ca from gamble_cards where round_id = p_round_id and slot = least(p_slot_a, p_slot_b) for update;
  select * into v_cb from gamble_cards where round_id = p_round_id and slot = greatest(p_slot_a, p_slot_b) for update;
  if v_ca.round_id is null or v_cb.round_id is null then raise exception 'cards_not_shuffled'; end if;
  if v_ca.matched_by is not null or v_cb.matched_by is not null then raise exception 'card_taken'; end if;

  v_pair := public.gamble_card_pair_key(v_ca.card) = public.gamble_card_pair_key(v_cb.card);
  insert into gamble_picks (round_id, team_id, slot_a, slot_b, is_pair, request_id, actor_id)
  values (p_round_id, p_team_id, p_slot_a, p_slot_b, v_pair, p_request_id, v_uid)
  returning * into v_pk;

  if v_pair then
    update gamble_cards set matched_by = p_team_id, matched_at = now(), pick_id = v_pk.id
     where round_id = p_round_id and slot in (p_slot_a, p_slot_b);
    v_new := v_e.correct_count + 1;
    update gamble_entries set correct_count = v_new where id = v_e.id;
    insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, request_id, actor_id)
    values (p_round_id, p_team_id, 'pair', 0, v_new, p_request_id, v_uid);
  end if;
  -- giliran selalu pindah ke tim berikutnya (benar atau salah)
  update gamble_rounds set turn_team_id = public.gamble_next_team(p_round_id, p_team_id) where id = p_round_id;
  return jsonb_build_object('pair', v_pair, 'round', public.gamble_round_json(p_round_id));
end $$;

-- Batalkan pasangan benar TERAKHIR (koreksi salah ketik nomor): kartunya kembali bebas dan poin tim -1. Hanya saat ronde berjalan.
create or replace function public.gamble_undo_pick(p_request_id uuid, p_round_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_round public.gamble_rounds;
  v_ev    public.gamble_events;
  v_pk    public.gamble_picks;
  v_new   int;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_round_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));

  select * into v_ev from gamble_events where request_id = p_request_id;
  if found then
    if v_ev.kind = 'correct_dec' and v_ev.round_id = p_round_id and v_ev.actor_id = v_uid then
      return public.gamble_round_json(p_round_id);
    end if;
    raise exception 'request_id_conflict';
  end if;

  select * into v_round from gamble_rounds where id = p_round_id and post_id = v_post.id for update;
  if not found then raise exception 'round_not_found'; end if;
  if v_round.status <> 'running' then raise exception 'round_not_running'; end if;
  if v_round.mode <> 'cards' then raise exception 'invalid_input'; end if;

  select * into v_pk from gamble_picks where round_id = p_round_id and is_pair and not undone order by id desc limit 1 for update;
  if not found then raise exception 'nothing_to_undo'; end if;

  update gamble_picks set undone = true where id = v_pk.id;
  -- bila itu tebakan paling akhir, giliran kembali ke tim yang tebakannya dibatalkan (dia menebak ulang)
  if v_pk.id = (select max(id) from gamble_picks where round_id = p_round_id) then
    update gamble_rounds set turn_team_id = v_pk.team_id where id = p_round_id;
  end if;
  update gamble_cards set matched_by = null, matched_at = null, pick_id = null where pick_id = v_pk.id;
  update gamble_entries set correct_count = greatest(0, correct_count - 1)
   where round_id = p_round_id and team_id = v_pk.team_id and status = 'active'
  returning correct_count into v_new;
  insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, request_id, actor_id)
  values (p_round_id, v_pk.team_id, 'correct_dec', 0, coalesce(v_new, 0), p_request_id, v_uid);
  return public.gamble_round_json(p_round_id);
end $$;

-- Pencairan: tim memindai kartunya, semua hasil yang belum diambil di pos ini dikreditkan ke saldo. Hanya saat game open/paused.
-- Idempoten menurut p_request_id. Tidak ada yang bisa diambil -> nothing_to_claim.
create or replace function public.gamble_claim(p_request_id uuid, p_team_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_state game_state;
  v_ev    public.gamble_events;
  v_e     public.gamble_entries;
  v_first boolean := true;
  v_total bigint := 0;
  v_n     int := 0;
begin
  v_post := public.gamble_my_post();
  if p_request_id is null or p_team_id is null then raise exception 'invalid_input'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post.id::text, 0));
  perform 1 from teams where id = p_team_id for update;
  if not found then raise exception 'team_not_found'; end if;

  select * into v_ev from gamble_events where request_id = p_request_id;
  if found then
    if v_ev.kind = 'claim' and v_ev.team_id = p_team_id and v_ev.actor_id = v_uid then
      return public.gamble_claim_json(p_request_id, p_team_id);
    end if;
    raise exception 'request_id_conflict';
  end if;

  select state into v_state from game_settings;
  if v_state not in ('open', 'paused') then raise exception 'game_not_active'; end if;

  for v_e in
    select e.* from gamble_entries e join gamble_rounds r on r.id = e.round_id
     where e.team_id = p_team_id and e.status = 'settled' and e.claimed_at is null and r.post_id = v_post.id
     order by e.id for update of e
  loop
    update gamble_entries set claimed_at = now(), claim_id = p_request_id where id = v_e.id;
    update teams set cash = cash + v_e.payout where id = p_team_id;
    if v_first then
      insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, request_id, actor_id)
      values (v_e.round_id, p_team_id, 'claim', v_e.payout, v_e.correct_count, p_request_id, v_uid);
      v_first := false;
    else
      insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, actor_id)
      values (v_e.round_id, p_team_id, 'claim', v_e.payout, v_e.correct_count, v_uid);
    end if;
    v_total := v_total + v_e.payout; v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'nothing_to_claim'; end if;

  insert into audit_log (actor_id, action, payload)
  values (v_uid, 'gamble_payout_claimed',
          jsonb_build_object('team_id', p_team_id, 'post_id', v_post.id, 'entries', v_n, 'total', v_total, 'by', 'guard'));
  return public.gamble_claim_json(p_request_id, p_team_id);
end $$;

-- Layar publik: HANYA kartu. Wajah kartu dikirim bila boleh terlihat; selain itu `card` null. Tanpa saldo, bid, atau nama tim.
-- phase: idle (tanpa ronde) | lobby | running | ended. `round_id` + `shuffle_seq` = identitas kocokan (shuffle_seq mulai dari 0 di tiap ronde). `teams` = JUMLAH peserta aktif (angka saja; layar memutar animasi menunggu selama 0). `pick`: tebakan terakhir selama 4 detik (id untuk memicu animasi).
-- p_post_id null = ronde terbaru di pos judi mana pun (belum selesai diutamakan).
create or replace function public.gamble_display(p_post_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_r      public.gamble_rounds;
  v_pk     public.gamble_picks;
  v_phase  text := 'idle';
  v_up     boolean := false;
  v_all    boolean := false;
  v_open   boolean := false;   -- Waktu Mengingat sedang berjalan: semua wajah terlihat
  v_rid    uuid;
  v_teams  int := 0;
  v_pick   int[] := '{}';
  v_pickj  jsonb := null;
  v_slots  jsonb;
begin
  if app_role() is null or app_role()::text not in ('display', 'admin', 'guard') then raise exception 'forbidden'; end if;

  select r.* into v_r
    from gamble_rounds r join posts p on p.id = r.post_id
   where p.is_remember_card and r.status in ('lobby', 'running', 'settled') and (p_post_id is null or r.post_id = p_post_id)
   order by (r.status in ('lobby', 'running')) desc, r.created_at desc
   limit 1;
  if found then
    v_rid := v_r.id;
    select count(*) into v_teams from gamble_entries where round_id = v_rid and status = 'active';
    v_phase := case v_r.status when 'lobby' then 'lobby' when 'running' then 'running' else 'ended' end;
    v_up := v_r.status = 'running' and v_r.ends_at is not null and now() > v_r.ends_at;
    v_all := v_phase = 'ended' or v_up;
    v_open := v_phase = 'lobby' and v_r.memorize_ends_at is not null and now() < v_r.memorize_ends_at;
    select * into v_pk from gamble_picks where round_id = v_rid order by id desc limit 1;
    if found and v_pk.created_at > now() - interval '4 seconds' then
      v_pick := array[v_pk.slot_a::int, v_pk.slot_b::int];
      v_pickj := jsonb_build_object('id', v_pk.id, 'slots', jsonb_build_array(v_pk.slot_a, v_pk.slot_b), 'is_pair', v_pk.is_pair and not v_pk.undone);
    end if;
  end if;

  select jsonb_agg(jsonb_build_object(
           'slot', s.n,
           'card', case when c.slot is not null and (v_all or v_open or c.matched_by is not null or s.n = any(v_pick))
                        then c.card end,
           'matched', c.matched_by is not null) order by s.n)
    into v_slots
    from generate_series(1, 52) s(n)
    left join gamble_cards c on c.round_id = v_rid and c.slot = s.n;

  return jsonb_build_object(
    'phase', v_phase, 'round_id', v_rid, 'teams', v_teams, 'mode', coalesce(v_r.mode, 'cards'), 'shuffle_seq', coalesce(v_r.shuffle_seq, 0),
    'cards_open', v_open, 'memorize_ends_at', v_r.memorize_ends_at, 'ends_at', v_r.ends_at, 'time_up', v_up,
    'pick', v_pickj, 'slots', v_slots,
    'server_now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint);
end $$;

-- ============================================================ 4. RPC admin ============================================================
create or replace function public.admin_gamble_get()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'config', public.gamble_config_json(),
    -- semua pos rally yang punya penjaga (kandidat pos Remember Card) dan penandanya; hanya satu yang `is_remember_card`
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'location', p.location, 'is_open', p.is_open,
                                                           'is_remember_card', p.is_remember_card, 'has_guard', p.guard_id is not null)
                                         order by p.name)
                         from posts p where p.kind = 'rally'), '[]'::jsonb),
    'remember_card_post_id', (select p.id from posts p where p.is_remember_card),
    'rounds', coalesce((
      select jsonb_agg(public.gamble_round_json(x.id) || jsonb_build_object('post_name', x.post_name) order by x.created_at desc)
        from (select r.id, r.created_at, p.name as post_name
                from gamble_rounds r join posts p on p.id = r.post_id
               order by r.created_at desc limit 50) x), '[]'::jsonb),
    'totals', (select jsonb_build_object(
                 'rounds_settled', count(distinct r.id) filter (where r.status = 'settled'),
                 'total_bid', coalesce(sum(e.amount) filter (where e.status = 'settled'), 0),
                 'total_payout', coalesce(sum(e.payout) filter (where e.status = 'settled'), 0),
                 'open_bid', coalesce(sum(e.amount) filter (where e.status = 'active'), 0),
                 'unclaimed_payout', coalesce(sum(e.payout) filter (where e.status = 'settled' and e.claimed_at is null), 0),
                 'unclaimed_teams', count(distinct e.team_id) filter (where e.status = 'settled' and e.claimed_at is null))
                 from gamble_rounds r left join gamble_entries e on e.round_id = r.id),
    'server_now_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint);
end $$;

-- Tanda tangan lama (5 argumen) diganti; argumen baru opsional (null = pertahankan nilai sekarang).
drop function if exists public.admin_gamble_save_config(int, int, int, bigint, bigint);
drop function if exists public.admin_gamble_save_config(int, int, int, bigint, bigint, text, int);
create or replace function public.admin_gamble_save_config(
  p_target_benar int, p_step_bps int, p_max_bps int, p_min_bid bigint, p_max_bid bigint,
  p_mode text default null, p_card_duration_sec int default null,
  p_max_players int default null, p_memorize_sec int default null
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_mode text;
  v_dur  int;
  v_pl   int;
  v_mem  int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_target_benar is null or p_step_bps is null or p_max_bps is null or p_min_bid is null or p_max_bid is null then
    raise exception 'invalid_input';
  end if;
  select coalesce(p_mode, c.mode), coalesce(p_card_duration_sec, c.card_duration_sec),
         coalesce(p_max_players, c.max_players), coalesce(p_memorize_sec, c.memorize_sec)
    into v_mode, v_dur, v_pl, v_mem from gamble_config c where c.id;
  if p_target_benar not between 1 and 100 or p_step_bps not between 1 and 10000
     or p_target_benar * p_step_bps > 10000                 -- persen kembali pada 0 benar tidak boleh negatif
     or p_max_bps not between 10000 and 1000000
     or p_min_bid < 1 or p_max_bid < p_min_bid or p_max_bid > 1000000000000
     or v_mode not in ('manual', 'cards') or v_dur not between 10 and 3600
     or v_pl not between 1 and 52 or v_mem not between 5 and 600
     or (v_mode = 'cards' and p_target_benar > 26)          -- 52 kartu = 26 pasangan
  then
    raise exception 'config_invalid';
  end if;
  update gamble_config
     set target_benar = p_target_benar, step_bps = p_step_bps, max_bps = p_max_bps,
         min_bid = p_min_bid, max_bid = p_max_bid, mode = v_mode, card_duration_sec = v_dur,
         max_players = v_pl, memorize_sec = v_mem, updated_at = now()
   where id;
  perform public.remember_card_sync_open();
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_config_saved',
          jsonb_build_object('target_benar', p_target_benar, 'step_bps', p_step_bps, 'max_bps', p_max_bps,
                             'min_bid', p_min_bid, 'max_bid', p_max_bid, 'mode', v_mode, 'card_duration_sec', v_dur,
                             'max_players', v_pl, 'memorize_sec', v_mem));
  return public.gamble_config_json();
end $$;

-- Cairkan paksa hasil yang belum diambil: satu tim di satu ronde, seluruh tim di satu ronde, atau semuanya (kedua argumen null).
-- Boleh di status game apa pun. Mengembalikan {teams, total}.
create or replace function public.admin_gamble_claim(p_round_id uuid default null, p_team_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_post  uuid;
  v_e     public.gamble_entries;
  v_claim uuid := gen_random_uuid();
  v_total bigint := 0;
  v_n     int := 0;
  v_teams uuid[] := '{}';
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;

  -- kunci advisory per pos, berurutan menurut id (urutan kunci yang sama dengan RPC penjaga)
  for v_post in
    select distinct r.post_id from gamble_entries e join gamble_rounds r on r.id = e.round_id
     where e.status = 'settled' and e.claimed_at is null
       and (p_round_id is null or e.round_id = p_round_id) and (p_team_id is null or e.team_id = p_team_id)
     order by r.post_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('gamble:' || v_post::text, 0));
  end loop;

  for v_e in
    select e.* from gamble_entries e
     where e.status = 'settled' and e.claimed_at is null
       and (p_round_id is null or e.round_id = p_round_id) and (p_team_id is null or e.team_id = p_team_id)
     order by e.team_id, e.id for update of e
  loop
    perform 1 from teams where id = v_e.team_id for update;
    update gamble_entries set claimed_at = now(), claim_id = v_claim where id = v_e.id;
    update teams set cash = cash + v_e.payout where id = v_e.team_id;
    insert into gamble_events (round_id, team_id, kind, delta_cash, correct_count, actor_id)
    values (v_e.round_id, v_e.team_id, 'claim', v_e.payout, v_e.correct_count, auth.uid());
    v_total := v_total + v_e.payout; v_n := v_n + 1;
    if not (v_e.team_id = any(v_teams)) then v_teams := v_teams || v_e.team_id; end if;
  end loop;
  if v_n = 0 then raise exception 'nothing_to_claim'; end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'gamble_payout_claimed',
          jsonb_build_object('round_id', p_round_id, 'team_id', p_team_id, 'entries', v_n,
                             'teams', cardinality(v_teams), 'total', v_total, 'by', 'admin'));
  return jsonb_build_object('teams', cardinality(v_teams), 'total', v_total);
end $$;

-- Status game: sama dengan versi TERBARU di trading-shop.sql (model toko; tanpa order book), ditambah pemblokiran finish selama ada hasil judi yang belum diambil (papan peringkat dibekukan
-- saat finish, jadi saldo yang belum masuk tidak akan terhitung).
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

-- ============================================================ 4b. pos Remember Card: penunjukan, ketersediaan otomatis ============================================================
-- Ketersediaan pos terpilih OTOMATIS: Tersedia bila game open/paused, tidak ada ronde berjalan, dan peserta lobi masih di bawah `max_players`
-- ("pos penuh atau permainan sedang dimulai" = Tidak tersedia). Hanya menulis bila nilainya berubah; update `posts` memicu sinyal realtime `posts`.
create or replace function public.remember_card_sync_open()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_post  public.posts;
  v_state game_state;
  v_round public.gamble_rounds;
  v_has   boolean;
  v_open  boolean;
begin
  select * into v_post from posts where is_remember_card;
  if not found then return; end if;
  select state into v_state from game_settings;
  select * into v_round from gamble_rounds where post_id = v_post.id and status in ('lobby', 'running') limit 1;
  v_has := found;
  v_open := v_state in ('open', 'paused')
            and (not v_has or (v_round.status = 'lobby'
                               and (select count(*) from gamble_entries e where e.round_id = v_round.id and e.status = 'active') < v_round.max_players));
  if v_post.is_open is distinct from v_open then
    update posts set is_open = v_open where id = v_post.id;
  end if;
end $$;

create or replace function public.remember_card_sync_trg()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.remember_card_sync_open();
  return null;
end $$;

drop trigger if exists remember_card_sync_rounds on public.gamble_rounds;
create trigger remember_card_sync_rounds after insert or update or delete on public.gamble_rounds
  for each statement execute function public.remember_card_sync_trg();
drop trigger if exists remember_card_sync_entries on public.gamble_entries;
create trigger remember_card_sync_entries after insert or update or delete on public.gamble_entries
  for each statement execute function public.remember_card_sync_trg();
drop trigger if exists remember_card_sync_game on public.game_settings;
create trigger remember_card_sync_game after update on public.game_settings
  for each statement execute function public.remember_card_sync_trg();

-- Tunjuk pos Remember Card (null = lepas). Hanya SATU pos: menunjuk pos lain menggeser penanda. Hanya pos `rally` yang punya penjaga. Ditolak
-- (`remember_card_busy`) bila di pos terpilih saat ini masih ada ronde belum selesai atau hasil belum diambil.
create or replace function public.admin_set_remember_card_post(p_post_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_new public.posts;
  v_old public.posts;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is not null then
    select * into v_new from posts where id = p_post_id for update;
    if not found then raise exception 'post_not_found'; end if;
    if v_new.kind <> 'rally' or v_new.guard_id is null then raise exception 'invalid_input'; end if;
  end if;

  select * into v_old from posts where is_remember_card for update;
  if found and v_old.id is distinct from p_post_id then
    if exists (select 1 from gamble_rounds where post_id = v_old.id and status in ('lobby', 'running'))
       or exists (select 1 from gamble_entries e join gamble_rounds r on r.id = e.round_id
                   where r.post_id = v_old.id and e.status = 'settled' and e.claimed_at is null) then
      raise exception 'remember_card_busy';
    end if;
    update posts set is_remember_card = false where id = v_old.id;
  end if;
  if p_post_id is not null then update posts set is_remember_card = true where id = p_post_id; end if;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'remember_card_post_set', jsonb_build_object('post_id', p_post_id, 'from', v_old.id));
  perform public.remember_card_sync_open();
  return jsonb_build_object('post_id', p_post_id);
end $$;

-- Saklar manual ditolak untuk pos Remember Card (otomatis), pola yang sama dengan lomba. Selebihnya sama dengan versi sebelumnya.
create or replace function public.guard_set_post_open(p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_post  public.posts;
  v_state game_state;
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  if p_open is null then raise exception 'invalid_argument'; end if;

  select * into v_post from posts where guard_id = v_uid for update;
  if not found then raise exception 'forbidden'; end if;
  if v_post.is_remember_card then raise exception 'not_applicable'; end if;   -- ketersediaan Remember Card otomatis

  select state into v_state from game_settings;
  if v_state = 'finished' then raise exception 'game_not_active'; end if;

  if v_post.is_open is distinct from p_open then
    update posts set is_open = p_open where id = v_post.id;
    insert into audit_log (actor_id, action, payload)
    values (v_uid, 'guard_set_post_open', jsonb_build_object('post_id', v_post.id, 'is_open', p_open));
  end if;
  return p_open;
end $$;

create or replace function public.admin_set_post_open(p_post_id uuid, p_open boolean)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_before boolean;
  v_kind   text;
  v_rc     boolean;
  v_state  game_state;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_post_id is null or p_open is null then raise exception 'invalid_input'; end if;

  select state into v_state from game_settings;
  if v_state = 'finished' then raise exception 'game_not_active'; end if;   -- sama dengan guard_set_post_open

  select is_open, kind, is_remember_card into v_before, v_kind, v_rc from posts where id = p_post_id for update;
  if not found then raise exception 'post_not_found'; end if;
  if v_kind = 'lomba' or v_rc then raise exception 'not_applicable'; end if;   -- lomba tanpa saklar; Remember Card otomatis

  if v_before is distinct from p_open then
    update posts set is_open = p_open where id = p_post_id;
    insert into audit_log (actor_id, action, payload)
    values (auth.uid(), 'set_post_open', jsonb_build_object('post_id', p_post_id, 'is_open', p_open, 'by', 'admin'));
  end if;
  return p_open;
end $$;

-- Pos hanya `rally` (dijaga guard) atau `lomba` (dijaga PIC); jenis `judi` sudah dihapus (Remember Card = penanda pada pos rally).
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
     or v_kind not in ('rally', 'lomba') then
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
  end if;
  return v_id;
end $$;

-- ============================================================ 5. sinyal realtime ============================================================
-- Seperti trigger classmeet_notify_* lain: hanya SINYAL ("ada yang berubah"), tanpa data kartu. Layar mengambil keadaan lewat gamble_display.
create or replace function public.classmeet_notify_gamble()
returns trigger
language plpgsql
as $$
begin
  perform pg_notify('classmeet_events', jsonb_build_object('t', 'gamble', 'e', tg_op)::text);
  return null;
end $$;
revoke all on function public.classmeet_notify_gamble() from public, anon, authenticated;

drop trigger if exists classmeet_notify_gamble_rounds on public.gamble_rounds;
create trigger classmeet_notify_gamble_rounds after insert or update or delete on public.gamble_rounds
  for each statement execute function public.classmeet_notify_gamble();
drop trigger if exists classmeet_notify_gamble_cards on public.gamble_cards;
create trigger classmeet_notify_gamble_cards after insert or update or delete on public.gamble_cards
  for each statement execute function public.classmeet_notify_gamble();
-- peserta masuk/keluar mengubah `teams` di layar (animasi menunggu berhenti/mulai), jadi gamble_entries ikut memberi sinyal
drop trigger if exists classmeet_notify_gamble_entries on public.gamble_entries;
create trigger classmeet_notify_gamble_entries after insert or update or delete on public.gamble_entries
  for each statement execute function public.classmeet_notify_gamble();
drop trigger if exists classmeet_notify_gamble_picks on public.gamble_picks;
create trigger classmeet_notify_gamble_picks after insert or update or delete on public.gamble_picks
  for each statement execute function public.classmeet_notify_gamble();

-- ============================================================ hak eksekusi ============================================================
revoke all on function public.gamble_card_pair_key(int) from public, anon, authenticated;
revoke all on function public.gamble_config_json() from public, anon, authenticated;
revoke all on function public.gamble_round_json(uuid) from public, anon, authenticated;
revoke all on function public.gamble_claim_json(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gamble_settle_internal(uuid, uuid, text) from public, anon, authenticated;

revoke all on function public.gamble_get_round() from public, anon;
revoke all on function public.gamble_join(uuid, uuid, bigint) from public, anon;
revoke all on function public.gamble_start(uuid) from public, anon;
revoke all on function public.gamble_adjust(uuid, uuid, uuid, int) from public, anon;
revoke all on function public.gamble_shuffle(uuid) from public, anon;
revoke all on function public.gamble_start_memorize(uuid) from public, anon;
revoke all on function public.gamble_pick(uuid, uuid, uuid, int, int) from public, anon;
revoke all on function public.gamble_undo_pick(uuid, uuid) from public, anon;
revoke all on function public.gamble_claim(uuid, uuid) from public, anon;
revoke all on function public.admin_set_remember_card_post(uuid) from public, anon;
revoke all on function public.remember_card_sync_open() from public, anon, authenticated;
revoke all on function public.remember_card_sync_trg() from public, anon, authenticated;
revoke all on function public.guard_set_post_open(boolean) from public, anon;
revoke all on function public.admin_set_post_open(uuid, boolean) from public, anon;
revoke all on function public.admin_upsert_post(uuid, text, text, uuid, text) from public, anon;
revoke all on function public.gamble_my_post() from public, anon, authenticated;
revoke all on function public.gamble_set_first(uuid, uuid) from public, anon;
revoke all on function public.gamble_set_turn(uuid, uuid) from public, anon;
revoke all on function public.gamble_next_team(uuid, uuid) from public, anon, authenticated;
revoke all on function public.gamble_display(uuid) from public, anon;
revoke all on function public.admin_gamble_get() from public, anon;
revoke all on function public.admin_gamble_save_config(int, int, int, bigint, bigint, text, int, int, int) from public, anon;
revoke all on function public.admin_gamble_claim(uuid, uuid) from public, anon;
revoke all on function public.admin_set_game_state(game_state) from public, anon;

grant execute on function public.gamble_get_round() to authenticated;
grant execute on function public.gamble_join(uuid, uuid, bigint) to authenticated;
grant execute on function public.gamble_start(uuid) to authenticated;
grant execute on function public.gamble_adjust(uuid, uuid, uuid, int) to authenticated;
grant execute on function public.gamble_shuffle(uuid) to authenticated;
grant execute on function public.gamble_start_memorize(uuid) to authenticated;
grant execute on function public.gamble_pick(uuid, uuid, uuid, int, int) to authenticated;
grant execute on function public.gamble_undo_pick(uuid, uuid) to authenticated;
grant execute on function public.gamble_claim(uuid, uuid) to authenticated;
grant execute on function public.admin_set_remember_card_post(uuid) to authenticated;
grant execute on function public.guard_set_post_open(boolean) to authenticated;
grant execute on function public.admin_set_post_open(uuid, boolean) to authenticated;
grant execute on function public.admin_upsert_post(uuid, text, text, uuid, text) to authenticated;
grant execute on function public.gamble_set_first(uuid, uuid) to authenticated;
grant execute on function public.gamble_set_turn(uuid, uuid) to authenticated;
grant execute on function public.gamble_display(uuid) to authenticated;
grant execute on function public.admin_gamble_get() to authenticated;
grant execute on function public.admin_gamble_save_config(int, int, int, bigint, bigint, text, int, int, int) to authenticated;
grant execute on function public.admin_gamble_claim(uuid, uuid) to authenticated;
grant execute on function public.admin_set_game_state(game_state) to authenticated;

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
