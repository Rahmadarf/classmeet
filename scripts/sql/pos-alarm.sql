-- Alarm waktu habis untuk guard pos rally (Web Push; docs/25-pos-rounds.md §7). Aman dijalankan ulang. Jalankan SESUDAH pos-rounds.sql:
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/pos-alarm.sql
--
-- Guard memegang HP dan tidak selalu menatapnya, jadi saat timer ronde habis server mengirim push ke HP guard pos itu (penjadwal: server/push-scheduler.ts).
--   * `push_subscribe` / `push_unsubscribe`: guard mendaftarkan / melepas langganan push HP-nya (endpoint + kunci; maks. 5 per akun, yang tertua dibuang).
--   * `pos_alarm_due()` (HANYA service role): kembalikan alarm yang jatuh tempo SEKARANG dan langsung menandainya terkirim (`for update skip locked`, jadi dua proses
--     tidak mengirim ganda). Dua jenis: `end` (waktu habis; diulang tiap `p_gap_sec` detik maksimal `p_max` kali sampai direspons) dan `prewarn` (sekali, `p_prewarn_sec`
--     detik sebelum habis, hanya untuk ronde berdurasi minimal `p_min_prewarn_sec`).
--   * Direspons = guard sudah menetapkan juara (ada `place`), `pos_round_ack_alarm()` (halaman disentuh / dibuka / notifikasi diketuk), atau ronde berakhir.
--     `pos_round_ack_alarm` hanya berlaku sesudah waktu habis, supaya sentuhan saat ronde masih berjalan tidak membatalkan alarm.
-- Isi push tidak memuat data pribadi (hanya label pos dan jenis alarm). Tabel tertutup untuk klien; akses lewat RPC.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. tabel dan kolom ============================================================
create table if not exists public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique check (char_length(endpoint) between 20 and 2000 and endpoint like 'https://%'),
  p256dh     text not null check (char_length(p256dh) between 10 and 200),
  auth       text not null check (char_length(auth) between 10 and 100),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id, created_at desc);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant all on public.push_subscriptions to service_role;

alter table public.pos_rounds add column if not exists alarm_count int not null default 0;
alter table public.pos_rounds add column if not exists alarm_sent_at timestamptz;
alter table public.pos_rounds add column if not exists alarm_acked_at timestamptz;
alter table public.pos_rounds add column if not exists prewarn_sent_at timestamptz;

-- ============================================================ 2. RPC guard ============================================================
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or char_length(p_endpoint) > 2000
     or p_p256dh is null or char_length(p_p256dh) not between 10 and 200
     or p_auth is null or char_length(p_auth) not between 10 and 100 then
    raise exception 'invalid_input';
  end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
  -- maksimal 5 langganan per akun: buang yang tertua
  delete from push_subscriptions
   where user_id = v_uid
     and id in (select id from push_subscriptions where user_id = v_uid order by created_at desc, id desc offset 5);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'guard' then raise exception 'forbidden'; end if;
  if p_endpoint is null then raise exception 'invalid_input'; end if;
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- Guard merespons alarm (halaman disentuh/dibuka, notifikasi diketuk): hentikan pengulangan push. Hanya berlaku sesudah waktu habis.
create or replace function public.pos_round_ack_alarm()
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_post public.posts;
  v_n    int;
begin
  v_post := public.pos_my_post();
  update pos_rounds set alarm_acked_at = now()
   where post_id = v_post.id and status = 'running' and ends_at is not null and ends_at <= now() and alarm_acked_at is null;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- ============================================================ 3. alarm jatuh tempo (service role) ============================================================
create or replace function public.pos_alarm_due(
  p_gap_sec int default 30, p_max int default 10, p_prewarn_sec int default 60, p_min_prewarn_sec int default 180
)
returns table (round_id uuid, post_id uuid, guard_id uuid, post_name text, kind text, n int)
language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  -- peringatan awal: sekali, hanya untuk ronde cukup panjang yang belum habis
  for r in
    select x.id from pos_rounds x
     where x.status = 'running' and x.ends_at is not null and x.duration_sec >= p_min_prewarn_sec
       and x.prewarn_sent_at is null and x.ends_at > now() and x.ends_at <= now() + make_interval(secs => p_prewarn_sec)
     for update skip locked
  loop
    update pos_rounds set prewarn_sent_at = now() where id = r.id;
    return query select pr.id, pr.post_id, p.guard_id, p.name, 'prewarn'::text, 0
                   from pos_rounds pr join posts p on p.id = pr.post_id where pr.id = r.id;
  end loop;

  -- waktu habis: ulang tiap p_gap_sec detik, maksimal p_max kali, selama belum direspons dan belum ada juara
  for r in
    select x.id from pos_rounds x
     where x.status = 'running' and x.ends_at is not null and x.ends_at <= now()
       and x.alarm_acked_at is null and x.alarm_count < p_max
       and (x.alarm_sent_at is null or x.alarm_sent_at <= now() - make_interval(secs => p_gap_sec))
       and not exists (select 1 from pos_round_teams t where t.round_id = x.id and t.place is not null)
     for update skip locked
  loop
    update pos_rounds set alarm_count = alarm_count + 1, alarm_sent_at = now() where id = r.id;
    return query select pr.id, pr.post_id, p.guard_id, p.name, 'end'::text, pr.alarm_count
                   from pos_rounds pr join posts p on p.id = pr.post_id where pr.id = r.id;
  end loop;
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function public.push_subscribe(text, text, text, text) from public, anon;
revoke all on function public.push_unsubscribe(text) from public, anon;
revoke all on function public.pos_round_ack_alarm() from public, anon;
revoke all on function public.pos_alarm_due(int, int, int, int) from public, anon, authenticated;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;
grant execute on function public.push_unsubscribe(text) to authenticated;
grant execute on function public.pos_round_ack_alarm() to authenticated;
grant execute on function public.pos_alarm_due(int, int, int, int) to service_role;

notify pgrst, 'reload schema';
select set_config('classmeet.system', 'off', false);
