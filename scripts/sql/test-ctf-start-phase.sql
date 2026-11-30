-- Tes SQL "mulai fase sekarang" (admin_ctf_start_phase di scripts/sql/ctf.sql). Berjalan di dalam transaksi yang di-ROLLBACK:
-- jam CTF yang sedang berjalan tidak berubah.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-ctf-start-phase.sql
-- Syarat: ctf.sql sudah dimuat; ada minimal satu admin; minimal 3 fase.
-- Yang dibuktikan: hanya admin; ditolak sebelum mulai, sesudah selesai, dan saat waktu habis; jam maju tepat ke awal fase tujuan;
-- fase sekarang dan yang sudah lewat ditolak (jam tidak pernah mundur); fase tak dikenal ditolak; berlaku saat jeda tanpa
-- menjalankan jam; lama jeda tidak berubah; audit lengkap; hak eksekusi.
begin;
set client_min_messages = notice;

create function pg_temp.as_user(p uuid) returns void language sql as
$$ select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.ok(c boolean, msg text) returns void language plpgsql as
$$ begin if c then raise notice 'OK    %', msg; else raise exception 'GAGAL: %', msg; end if; end $$;
create function pg_temp.err(q text) returns text language plpgsql as
$$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.expect_err(q text, code text) returns void language plpgsql as
$$ declare e text := pg_temp.err(q);
begin
  if e is not distinct from code then raise notice 'OK    galat % sesuai', code;
  else raise exception 'GAGAL: diharapkan galat %, dapat % (%)', code, coalesce(e, 'berhasil'), q; end if;
end $$;

do $t$
declare
  c_t constant uuid := '00000000-0000-4000-8000-0000000000e1';
  v_admin uuid;
  v_ph int[];
  v_start2 int;
  v_start3 int;
  v_start4 int;
  v_total int;
  r jsonb;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  select array_agg(id order by position, id) into v_ph from ctf_phases;
  perform pg_temp.ok(cardinality(v_ph) >= 3, 'ada minimal 3 fase');
  select starts_sec into v_start2 from (select id, (sum(duration_min) over (order by position, id) - duration_min) * 60 as starts_sec from ctf_phases) q where id = v_ph[2];
  select starts_sec into v_start3 from (select id, (sum(duration_min) over (order by position, id) - duration_min) * 60 as starts_sec from ctf_phases) q where id = v_ph[3];
  select starts_sec into v_start4 from (select id, (sum(duration_min) over (order by position, id) - duration_min) * 60 as starts_sec from ctf_phases) q where id = v_ph[cardinality(v_ph)];
  select sum(duration_min) * 60 into v_total from ctf_phases;

  insert into auth.users (id, aud, role, email) values (c_t, 'authenticated', 'authenticated', 'ujisp@classmeet.local');
  insert into profiles (id, username, role, display_name) values (c_t, 'ujisp', 'team', 'Uji SP');
  insert into teams (id, name, cash, short_code) values (c_t, 'Tim Uji SP', 0, 'SP0001');

  -- ---- peran ----
  perform pg_temp.as_user(c_t);
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[2]), 'forbidden');
  perform pg_temp.as_user(v_admin);

  -- ---- belum mulai ----
  update ctf_event set state = 'setup', started_at = null, paused_at = null, ended_at = null, total_paused_sec = 0 where id;
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[2]), 'invalid_state_transition');

  -- ---- open di Warm-up (menit ke-5): loncat ke fase kedua ----
  update ctf_event set state = 'open', started_at = now() - interval '5 minutes', total_paused_sec = 0 where id;
  perform pg_temp.ok((public.ctf_clock()->'phase'->>'id')::int = v_ph[1], 'awal: fase pertama berjalan');
  perform pg_temp.expect_err('select public.admin_ctf_start_phase(null)', 'invalid_input');
  perform pg_temp.expect_err('select public.admin_ctf_start_phase(-1)', 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[1]), 'phase_not_ahead');  -- fase yang sedang berjalan
  r := public.admin_ctf_start_phase(v_ph[2]);
  perform pg_temp.ok((r->'phase'->>'id')::int = v_ph[2] and (r->>'elapsed_sec')::int between v_start2 and v_start2 + 2
                     and r->>'state' = 'open', 'fase kedua mulai sekarang: jam tepat di awal fase, tetap open');
  perform pg_temp.ok((r->>'remaining_sec')::int between v_total - v_start2 - 2 and v_total - v_start2, 'sisa waktu = total dikurangi awal fase');
  perform pg_temp.ok((select total_paused_sec from ctf_event where id) = 0, 'lama jeda tidak berubah');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'ctf_phase_started'
                              and (payload->>'phase_id')::int = v_ph[2] and (payload->>'skipped_sec')::int between v_start2 - 305 and v_start2 - 295),
                     'audit memuat fase tujuan dan detik yang dilewati');

  -- ---- tidak pernah mundur ----
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[2]), 'phase_not_ahead');  -- baru dimulai
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[1]), 'phase_not_ahead');  -- sudah lewat

  -- ---- saat jeda: jam tetap diam di titik baru ----
  perform public.admin_ctf_set_state('pause');
  r := public.admin_ctf_start_phase(v_ph[3]);
  perform pg_temp.ok(r->>'raw_state' = 'paused' and (r->'phase'->>'id')::int = v_ph[3] and (r->>'elapsed_sec')::int between v_start3 and v_start3 + 2,
                     'saat jeda: fase ketiga mulai, jam tetap jeda di awal fase');
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[2]), 'phase_not_ahead');
  perform public.admin_ctf_set_state('resume');
  perform pg_temp.ok((public.ctf_clock()->'phase'->>'id')::int = v_ph[3], 'lanjut: tetap di fase ketiga');

  -- ---- fase terakhir ----
  r := public.admin_ctf_start_phase(v_ph[cardinality(v_ph)]);
  perform pg_temp.ok((r->'phase'->>'id')::int = v_ph[cardinality(v_ph)] and (r->>'elapsed_sec')::int between v_start4 and v_start4 + 2
                     and r->>'state' = 'open', 'fase terakhir bisa dimulai');

  -- ---- waktu habis dan selesai ----
  update ctf_event set started_at = now() - make_interval(secs => v_total + 600), total_paused_sec = 0 where id;
  perform pg_temp.ok(public.ctf_clock()->>'state' = 'finished', 'waktu habis: jam efektif finished');
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[2]), 'invalid_state_transition');
  update ctf_event set state = 'finished', ended_at = now(), started_at = now() - interval '1 hour' where id;
  perform pg_temp.expect_err(format('select public.admin_ctf_start_phase(%s)', v_ph[3]), 'invalid_state_transition');

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_ctf_start_phase(int)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_ctf_start_phase(int)', 'execute'),
                     'admin_ctf_start_phase: authenticated ya, anon tidak');
end $t$;

rollback;
