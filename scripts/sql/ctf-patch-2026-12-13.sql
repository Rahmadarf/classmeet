-- Patch CTF 13 Des 2026 (commit a01501c). Idempoten, satu transaksi, tanpa perubahan data.
-- Jalankan sebagai supabase_admin pada database postgres, SEKALI, sebelum aplikasi baru dideploy.
-- Isinya hanya potongan dari scripts/sql/ctf.sql dan scripts/sql/ctf-integrity.sql yang berubah.

begin;

-- ===== 1. Batasan kind kejadian integritas (menerima bot_input, bot_click, webdriver) =====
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

-- ===== 2. Label kejadian integritas =====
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

-- ===== 3. Lapor kejadian dari klien (daftar jenis yang diterima bertambah) =====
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

-- ===== 4. Jam CTF mengirim started_at =====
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

-- ===== 5. Submit flag: kunci tebakan (ctf_cooldown) dan batas 60 kiriman / 5 menit =====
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

commit;

-- Cek (harus t | t | t | t):
select (pg_get_functiondef('public.ctf_submit_flag(uuid,text)'::regprocedure) like '%ctf_cooldown%') as cooldown,
       (pg_get_functiondef('public.ctf_clock()'::regprocedure) like '%started_at%') as clock_started,
       (select pg_get_constraintdef(oid) like '%bot_input%' from pg_constraint where conname = 'ctf_integrity_events_kind_check') as kind_ok,
       (pg_get_functiondef('public.ctf_report_event(text,text,integer)'::regprocedure) like '%webdriver%') as report_ok;
