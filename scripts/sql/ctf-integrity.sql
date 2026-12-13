-- Integritas peserta CTF: pelanggaran (pindah tab/window, keluar layar penuh, tab atau perangkat kedua) memotong poin tim.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/ctf-integrity.sql
-- Aman dijalankan ulang. Jalankan SESUDAH ctf.sql. Tes: scripts/sql/test-ctf-integrity.sql.
--
-- Aturan:
--   * `ctf_event.lockdown`: `off` (tidak ada apa-apa), `log` (kejadian dicatat, poin tidak dipotong), `strict` (dicatat dan dipotong).
--     Boleh diubah admin kapan saja. Default `off`, jadi latihan dan pengembangan tidak terpengaruh.
--   * Pemotongan memakai `ctf_adjustments` (sudah ikut papan skor, Hasil, dan CSV): satu baris negatif per pelanggaran dengan alasan
--     "Pelanggaran ke-N: <jenis>". Nominal ke-N = `violation_steps[min(N, panjang)]` (angka terakhir berulang). Skor BOLEH minus tanpa
--     batas bawah: nominal selalu dipotong penuh, juga saat skor tim 0. `violation_steps` hanya bisa diubah saat setup.
--   * Hanya saat kompetisi `open` (efektif). Saat setup, jeda, atau selesai kejadian tidak dicatat.
--   * Jenis yang memotong: tab_hidden, window_blur, fullscreen_exit, second_tab, other_device. Jenis yang hanya dicatat: reload, copy,
--     paste, offline. Kejadian memotong dalam 3 detik sesudah pelanggaran sebelumnya digabung (merged: tanpa potongan, tanpa nomor)
--     supaya satu kepergian tidak dihitung tiga kali.
--   * Idempotensi: tiap laporan membawa `event_key` dari klien (unik per tim), jadi kirim ulang tidak memotong dua kali.
--   * Admin dapat membatalkan pelanggaran (`admin_ctf_void_violation`): potongan dikembalikan lewat penyesuaian positif, nomor
--     pelanggaran berikutnya mundur (yang dihitung hanya yang tidak dibatalkan). Semua tercatat di audit_log.
--   * Perangkat kedua: `ctf_sessions` menyimpan perangkat utama tim. Detak (`ctf_heartbeat`) dari perangkat lain saat perangkat
--     utama masih hidup (terlihat <45 detik) dicatat sebagai other_device SEKALI per perangkat; bila yang utama sudah mati, sesi pindah
--     tanpa pelanggaran. Tidak ada penolakan atau penguncian: pelanggaran hanya memotong poin.
-- Isi: kolom ctf_event, tabel ctf_sessions dan ctf_integrity_events, fungsi internal (ctf_integrity_*), RPC tim (ctf_integrity_get,
--   ctf_heartbeat, ctf_report_event), RPC admin (admin_ctf_save_integrity, admin_ctf_integrity, admin_ctf_void_violation).
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
select set_config('classmeet.system', 'on', false);

-- ============================================================ 1. kolom dan tabel ============================================================
alter table public.ctf_event
  add column if not exists lockdown        text  not null default 'off',
  add column if not exists violation_steps int[] not null default '{25,50,100,150,200}';
alter table public.ctf_event drop constraint if exists ctf_event_lockdown_check;
alter table public.ctf_event add constraint ctf_event_lockdown_check check (lockdown in ('off', 'log', 'strict'));
alter table public.ctf_event drop constraint if exists ctf_event_steps_check;
alter table public.ctf_event add constraint ctf_event_steps_check
  check (cardinality(violation_steps) between 1 and 10 and 0 < all (violation_steps) and 10000 >= all (violation_steps));

create table if not exists public.ctf_sessions (
  team_id    uuid primary key references public.teams (id) on delete cascade,
  device_id  text not null check (char_length(device_id) between 8 and 64),
  entered_at timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);

create table if not exists public.ctf_integrity_events (
  id            bigint generated always as identity primary key,
  team_id       uuid not null references public.teams (id) on delete cascade,
  event_key     text not null check (char_length(event_key) between 8 and 80),
  kind          text not null check (kind in ('tab_hidden', 'window_blur', 'fullscreen_exit', 'second_tab', 'other_device',
                                              'reload', 'copy', 'paste', 'offline', 'bot_input', 'bot_click', 'webdriver')),
  duration_ms   int check (duration_ms is null or duration_ms between 0 and 86400000),
  n             int check (n is null or n >= 1),   -- nomor pelanggaran; null = tidak dihitung (dicatat atau digabung)
  penalty       int not null default 0 check (penalty >= 0),  -- poin yang benar-benar dipotong
  merged        boolean not null default false,
  adjustment_id bigint references public.ctf_adjustments (id) on delete set null,
  voided_at     timestamptz,
  voided_by     uuid references public.profiles (id) on delete set null,
  void_reason   text,
  created_at    timestamptz not null default now(),
  unique (team_id, event_key)
);

-- Tabel lama (sebelum sinyal otomatisasi) punya daftar kind yang lebih pendek: perbarui batasannya (idempoten).
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.ctf_integrity_events'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%bot_input%'
  ) then
    alter table public.ctf_integrity_events drop constraint if exists ctf_integrity_events_kind_check;
    alter table public.ctf_integrity_events add constraint ctf_integrity_events_kind_check
      check (kind in ('tab_hidden', 'window_blur', 'fullscreen_exit', 'second_tab', 'other_device',
                      'reload', 'copy', 'paste', 'offline', 'bot_input', 'bot_click', 'webdriver'));
  end if;
end $$;
create index if not exists ctf_integrity_events_team_idx on public.ctf_integrity_events (team_id, created_at desc);
create index if not exists ctf_integrity_events_time_idx on public.ctf_integrity_events (created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ctf_sessions', 'ctf_integrity_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ============================================================ 2. fungsi internal ============================================================
-- Jumlah pelanggaran tim yang berlaku (dihitung, tidak dibatalkan).
create or replace function public.ctf_integrity_violations(p_team uuid)
returns int language sql stable security definer set search_path = public
as $$ select count(*)::int from ctf_integrity_events where team_id = p_team and n is not null and voided_at is null $$;

-- Nominal potongan untuk pelanggaran ke-n: angka terakhir berulang.
create or replace function public.ctf_integrity_step(p_steps int[], p_n int)
returns int language sql immutable
as $$ select p_steps[least(greatest(p_n, 1), cardinality(p_steps))] $$;

create or replace function public.ctf_integrity_label(p_kind text)
returns text language sql immutable
as $$
  select case p_kind
    when 'tab_hidden'      then 'pindah tab atau minimize'
    when 'window_blur'     then 'pindah window'
    when 'fullscreen_exit' then 'keluar layar penuh'
    when 'second_tab'      then 'tab kedua'
    when 'other_device'    then 'perangkat lain'
    when 'reload'          then 'muat ulang halaman'
    when 'copy'            then 'salin'
    when 'paste'           then 'tempel'
    when 'offline'         then 'koneksi terputus'
    when 'bot_input'       then 'teks masuk sekaligus (dugaan otomatisasi)'
    when 'bot_click'       then 'klik tanpa gerak mouse (dugaan otomatisasi)'
    when 'webdriver'       then 'peramban dikendalikan otomatisasi'
    else p_kind
  end
$$;

-- Catat satu kejadian untuk tim; di sinilah pemotongan terjadi. Mengembalikan ringkasan untuk klien.
create or replace function public.ctf_integrity_record(p_team uuid, p_key text, p_kind text, p_ms int)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  e        ctf_event;
  x        ctf_integrity_events;
  v_counts boolean;
  v_merged boolean := false;
  v_n      int;
  v_pen    int := 0;
  v_adj    bigint;
  v_viol   int;
begin
  select * into e from ctf_event where id;
  if e.lockdown = 'off' then return jsonb_build_object('recorded', false, 'reason', 'off'); end if;
  if ctf_clock()->>'state' is distinct from 'open' then return jsonb_build_object('recorded', false, 'reason', 'not_open'); end if;

  perform pg_advisory_xact_lock(hashtextextended('ctf_integrity:' || p_team::text, 0));

  select * into x from ctf_integrity_events where team_id = p_team and event_key = p_key;
  if found then
    v_viol := ctf_integrity_violations(p_team);
    return jsonb_build_object('recorded', true, 'duplicate', true, 'counted', x.n is not null, 'n', x.n, 'penalty', x.penalty,
                              'violations', v_viol, 'next_penalty', ctf_integrity_step(e.violation_steps, v_viol + 1));
  end if;
  -- Batas laju (bukan kecurangan, hanya pelindung tabel): lebih dari 60 laporan per menit per tim diabaikan.
  if (select count(*) from ctf_integrity_events where team_id = p_team and created_at > now() - interval '1 minute') >= 60 then
    return jsonb_build_object('recorded', false, 'reason', 'rate_limited');
  end if;

  v_counts := e.lockdown = 'strict' and p_kind in ('tab_hidden', 'window_blur', 'fullscreen_exit', 'second_tab', 'other_device');
  if v_counts and exists (select 1 from ctf_integrity_events where team_id = p_team and n is not null and created_at > now() - interval '3 seconds') then
    v_counts := false;
    v_merged := true;
  end if;

  if v_counts then
    v_n := ctf_integrity_violations(p_team) + 1;
    v_pen := ctf_integrity_step(e.violation_steps, v_n);  -- selalu penuh (skor boleh minus)
    if v_pen > 0 then
      insert into ctf_adjustments (team_id, delta, reason, actor_id)
      values (p_team, -v_pen, 'Pelanggaran ke-' || v_n || ': ' || ctf_integrity_label(p_kind), null)
      returning id into v_adj;
    end if;
  end if;

  insert into ctf_integrity_events (team_id, event_key, kind, duration_ms, n, penalty, merged, adjustment_id)
  values (p_team, p_key, p_kind, p_ms, v_n, v_pen, v_merged, v_adj);

  if v_counts then
    insert into audit_log (actor_id, action, payload)
    values (p_team, 'ctf_violation', jsonb_build_object('team_id', p_team, 'kind', p_kind, 'n', v_n, 'penalty', v_pen));
  end if;

  v_viol := ctf_integrity_violations(p_team);
  return jsonb_build_object('recorded', true, 'counted', v_counts, 'merged', v_merged, 'n', v_n, 'penalty', v_pen,
                            'violations', v_viol, 'next_penalty', ctf_integrity_step(e.violation_steps, v_viol + 1));
end $$;

-- ============================================================ 3. RPC tim ============================================================
-- Keadaan integritas untuk klien tim: mode, jadwal potongan, hitungan sendiri, dan keadaan jam.
create or replace function public.ctf_integrity_get()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  e      ctf_event;
  v_viol int;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  select * into e from ctf_event where id;
  v_viol := ctf_integrity_violations(auth.uid());
  return jsonb_build_object(
    'mode', e.lockdown, 'steps', to_jsonb(e.violation_steps), 'state', ctf_clock()->>'state',
    'violations', v_viol, 'next_penalty', ctf_integrity_step(e.violation_steps, v_viol + 1),
    'deducted', coalesce((select sum(penalty) from ctf_integrity_events where team_id = auth.uid() and voided_at is null), 0));
end $$;

-- Detak tiap ±20 detik dari halaman CTF tim: mencatat perangkat utama dan mengembalikan keadaan terbaru.
create or replace function public.ctf_heartbeat(p_device text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  s ctf_sessions;
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_device is null or char_length(p_device) not between 8 and 64 then raise exception 'invalid_input'; end if;

  insert into ctf_sessions (team_id, device_id) values (auth.uid(), p_device) on conflict (team_id) do nothing;
  select * into s from ctf_sessions where team_id = auth.uid() for update;
  if s.device_id = p_device then
    update ctf_sessions set last_seen = now() where team_id = auth.uid();
  elsif s.last_seen < now() - interval '45 seconds' then
    update ctf_sessions set device_id = p_device, entered_at = now(), last_seen = now() where team_id = auth.uid();  -- sesi lama sudah mati
  else
    perform ctf_integrity_record(auth.uid(), 'other:' || p_device, 'other_device', null);  -- sekali per perangkat (kunci unik)
  end if;
  return ctf_integrity_get();
end $$;

-- Lapor satu kejadian dari klien. `p_key` unik per kejadian (kirim ulang aman). Mode off: tidak mencatat apa pun.
create or replace function public.ctf_report_event(p_key text, p_kind text, p_duration_ms int default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if app_role() is distinct from 'team' then raise exception 'forbidden'; end if;
  if p_key is null or char_length(p_key) not between 8 and 80
     or p_kind is null or p_kind not in ('tab_hidden', 'window_blur', 'fullscreen_exit', 'second_tab', 'reload', 'copy', 'paste', 'offline',
                          'bot_input', 'bot_click', 'webdriver')
     or (p_duration_ms is not null and p_duration_ms not between 0 and 86400000) then
    raise exception 'invalid_input';
  end if;
  -- 'other_device' hanya dicatat server lewat detak; klien tidak boleh melaporkannya sendiri.
  return ctf_integrity_record(auth.uid(), p_key, p_kind, p_duration_ms);
end $$;

-- ============================================================ 4. RPC admin ============================================================
-- Mode boleh diubah kapan saja; jadwal potongan hanya saat setup (adil bagi semua tim sepanjang kompetisi).
create or replace function public.admin_ctf_save_integrity(p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_mode  text;
  v_steps int[];
  e       ctf_event;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'invalid_input'; end if;
  v_mode := p->>'mode';
  if v_mode is null or v_mode not in ('off', 'log', 'strict') then raise exception 'invalid_input'; end if;
  select * into e from ctf_event where id for update;

  if p ? 'steps' then
    begin
      select array_agg((x)::int order by o) into v_steps from jsonb_array_elements_text(p->'steps') with ordinality as t(x, o);
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'invalid_input';
    end;
    if v_steps is null or cardinality(v_steps) not between 1 and 10 or 0 >= any (v_steps) or 10000 < any (v_steps) then raise exception 'invalid_input'; end if;
    if v_steps is distinct from e.violation_steps and e.state <> 'setup' then raise exception 'ctf_locked'; end if;
  else
    v_steps := e.violation_steps;
  end if;

  update ctf_event set lockdown = v_mode, violation_steps = v_steps, updated_at = now() where id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_integrity_saved', jsonb_build_object('mode', v_mode, 'steps', to_jsonb(v_steps), 'from_mode', e.lockdown));
  return ctf_clock() || jsonb_build_object('lockdown', v_mode, 'violation_steps', to_jsonb(v_steps));
end $$;

-- Panel admin: mode, jadwal, ringkasan per tim, dan 200 kejadian terakhir.
create or replace function public.admin_ctf_integrity()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  e ctf_event;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  select * into e from ctf_event where id;
  return jsonb_build_object(
    'mode', e.lockdown, 'steps', to_jsonb(e.violation_steps), 'state', ctf_clock()->>'state',
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
               'team_id', t.id, 'team', t.name,
               'violations', ctf_integrity_violations(t.id),
               'deducted', coalesce((select sum(v.penalty) from ctf_integrity_events v where v.team_id = t.id and v.voided_at is null), 0),
               'events', (select count(*) from ctf_integrity_events v where v.team_id = t.id),
               'last_seen', (select s.last_seen from ctf_sessions s where s.team_id = t.id),
               'last_event_at', (select max(v.created_at) from ctf_integrity_events v where v.team_id = t.id))
             order by t.name)
      from teams t), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'team_id', x.team_id, 'team', t.name, 'kind', x.kind, 'n', x.n, 'penalty', x.penalty, 'merged', x.merged,
               'duration_ms', x.duration_ms, 'voided_at', x.voided_at, 'void_reason', x.void_reason, 'created_at', x.created_at)
             order by x.created_at desc, x.id desc)
      from (select * from ctf_integrity_events order by created_at desc, id desc limit 200) x
      join teams t on t.id = x.team_id), '[]'::jsonb));
end $$;

-- Batalkan satu pelanggaran (salah deteksi): potongan dikembalikan lewat penyesuaian positif; hitungan berkurang.
create or replace function public.admin_ctf_void_violation(p_event bigint, p_reason text)
returns int language plpgsql security definer set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  x        ctf_integrity_events;
  v_after  int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_event is null or char_length(v_reason) not between 3 and 300 then raise exception 'invalid_input'; end if;

  select * into x from ctf_integrity_events where id = p_event for update;
  if not found or x.n is null or x.voided_at is not null then raise exception 'event_not_found'; end if;

  if x.penalty > 0 then
    insert into ctf_adjustments (team_id, delta, reason, actor_id)
    values (x.team_id, x.penalty, 'Pelanggaran ke-' || x.n || ' dibatalkan: ' || v_reason, auth.uid());
  end if;
  update ctf_integrity_events set voided_at = now(), voided_by = auth.uid(), void_reason = v_reason where id = p_event;

  select b.score into v_after from ctf_scoreboard() b where b.team_id = x.team_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'ctf_violation_voided',
          jsonb_build_object('team_id', x.team_id, 'event_id', p_event, 'kind', x.kind, 'n', x.n, 'refund', x.penalty, 'reason', v_reason));
  return v_after;
end $$;

-- ============================================================ hak eksekusi ============================================================
revoke all on function
  public.ctf_integrity_violations(uuid), public.ctf_integrity_step(int[], int), public.ctf_integrity_label(text),
  public.ctf_integrity_record(uuid, text, text, int)
from public, anon, authenticated;
revoke all on function
  public.ctf_integrity_get(), public.ctf_heartbeat(text), public.ctf_report_event(text, text, int),
  public.admin_ctf_save_integrity(jsonb), public.admin_ctf_integrity(), public.admin_ctf_void_violation(bigint, text)
from public, anon;
grant execute on function
  public.ctf_integrity_get(), public.ctf_heartbeat(text), public.ctf_report_event(text, text, int),
  public.admin_ctf_save_integrity(jsonb), public.admin_ctf_integrity(), public.admin_ctf_void_violation(bigint, text)
to authenticated;
