-- Tes SQL alarm waktu habis (scripts/sql/pos-alarm.sql). Berjalan di dalam transaksi yang di-ROLLBACK: tidak ada data, status game, atau akun uji yang tersisa.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-pos-alarm.sql
-- Syarat: pos-rounds.sql dan pos-alarm.sql sudah dimuat; ada minimal satu admin.
-- Yang dibuktikan: langganan push (hanya guard, idempoten per endpoint, maks. 5 per akun, hapus hanya milik sendiri, tabel tertutup untuk klien);
-- alarm jatuh tempo: tidak ada sebelum waktu habis, `end` pertama tepat saat habis, tidak ganda dalam jeda 30 dtk, diulang sesudah jeda, berhenti setelah 10 kali,
-- berhenti setelah ack (hanya berlaku sesudah waktu habis) atau setelah juara ditetapkan atau ronde berakhir; peringatan awal sekali dan hanya untuk ronde >= 3 menit;
-- ronde tanpa timer tidak pernah beralarm; `pos_alarm_due` tidak bisa dipanggil klien.
-- Catatan: now() konstan di dalam satu transaksi, jadi waktu disimulasikan dengan menggeser ends_at dan alarm_sent_at.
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
  else raise exception 'GAGAL: diharapkan galat %, dapat % (%)', code, coalesce(e, 'berhasil'), q; end if; end $$;
create function pg_temp.mkuser(p_id uuid, p_username text, p_role app_role) returns void language plpgsql as
$$ begin
  insert into auth.users (id, aud, role, email) values (p_id, 'authenticated', 'authenticated', p_username || '@classmeet.local');
  insert into profiles (id, username, role, display_name) values (p_id, p_username, p_role, 'Uji ' || p_username);
end $$;
create function pg_temp.mkteam(p_id uuid, p_username text, p_code text) returns void language plpgsql as
$$ begin
  perform pg_temp.mkuser(p_id, p_username, 'team');
  insert into teams (id, name, cash, short_code, qr_token) values (p_id, 'Tim ' || p_username, 0, p_code, gen_random_uuid());
end $$;
create function pg_temp.qr(p_id uuid) returns uuid language sql as $$ select qr_token from teams where id = p_id $$;
create function pg_temp.set_state(s game_state) returns void language plpgsql as
$$ begin update game_settings set state = s where true; end $$;
-- jumlah alarm jenis k untuk ronde r dari satu panggilan pos_alarm_due
create function pg_temp.due(r uuid, k text) returns int language sql as
$$ select count(*)::int from public.pos_alarm_due() d where d.round_id = r and d.kind = k $$;
create function pg_temp.due_n(r uuid) returns int language sql as
$$ select max(d.n) from public.pos_alarm_due() d where d.round_id = r and d.kind = 'end' $$;
-- geser jam: ends_at relatif sekarang, dan alarm terakhir "sekian detik lalu"
create function pg_temp.ends_in(r uuid, secs int) returns void language plpgsql as
$$ begin update pos_rounds set ends_at = now() + make_interval(secs => secs) where id = r; end $$;
create function pg_temp.sent_ago(r uuid, secs int) returns void language plpgsql as
$$ begin update pos_rounds set alarm_sent_at = now() - make_interval(secs => secs) where id = r; end $$;

-- buat guard + pos (kuota 2, hadiah 1, durasi `dur` detik atau tanpa timer) + dua tim, lalu isi dan mulai ronde. Hasil: id guard, pos, ronde. JWT berakhir sebagai guard itu.
create function pg_temp.mkround(n int, dur int) returns table (guard uuid, post uuid, round uuid) language plpgsql as
$$
declare
  g uuid := gen_random_uuid(); ta uuid := gen_random_uuid(); tb uuid := gen_random_uuid(); p uuid; r uuid; adm uuid;
begin
  select id into adm from profiles where role = 'admin' limit 1;
  perform pg_temp.mkuser(g, 'ujialarmg' || n::text, 'guard');
  perform pg_temp.mkteam(ta, 'ujialarmx' || n::text || 'a', 'UX' || n::text || 'A00');
  perform pg_temp.mkteam(tb, 'ujialarmx' || n::text || 'b', 'UX' || n::text || 'B00');
  perform pg_temp.as_user(adm);
  p := public.admin_upsert_post(null, 'Pos ' || (90 + n)::text || ' · Uji Alarm ' || n::text, 'Lapangan', g, 'rally', 2, dur, array[5000]::bigint[]);
  perform pg_temp.as_user(g);
  perform public.pos_round_join(pg_temp.qr(ta));
  perform public.pos_round_join(pg_temp.qr(tb));
  perform public.pos_round_start();
  select id into r from pos_rounds where post_id = p and status = 'running';
  return query select g, p, r;
end $$;

do $t$
declare
  c_g1 constant uuid := '00000000-0000-4000-8000-0000000003e1';
  c_g2 constant uuid := '00000000-0000-4000-8000-0000000003e2';
  c_t1 constant uuid := '00000000-0000-4000-8000-0000000003f1';
  c_t2 constant uuid := '00000000-0000-4000-8000-0000000003f2';
  c_t3 constant uuid := '00000000-0000-4000-8000-0000000003f3';
  c_t4 constant uuid := '00000000-0000-4000-8000-0000000003f4';
  v_admin uuid;
  v_p1 uuid; v_p2 uuid; v_p3 uuid;
  v_r1 uuid; v_r2 uuid; v_r3 uuid;
  v_i int; v_g uuid; v_p4 uuid; v_p5 uuid; v_r4 uuid; v_r5 uuid;
  c_ep constant text := 'https://push.example.test/send/abcdefghijklmnopqrstuvwxyz';
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  update gamble_entries set claimed_at = now() where status = 'settled' and claimed_at is null;
  update posts set is_remember_card = false where is_remember_card;
  perform pg_temp.set_state('setup');

  perform pg_temp.mkuser(c_g1, 'ujialarm1', 'guard');
  perform pg_temp.mkuser(c_g2, 'ujialarm2', 'guard');
  perform pg_temp.mkteam(c_t1, 'ujialarmt1', 'UA0001');
  perform pg_temp.mkteam(c_t2, 'ujialarmt2', 'UA0002');
  perform pg_temp.mkteam(c_t3, 'ujialarmt3', 'UA0003');
  perform pg_temp.mkteam(c_t4, 'ujialarmt4', 'UA0004');

  -- ---- langganan push ----
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err(format($q$select public.push_subscribe(%L, 'p256dhp256dhp256dh', 'authauthauthauth', 'UA')$q$, c_ep), 'forbidden');
  perform pg_temp.as_user(c_g1);
  perform public.push_subscribe(c_ep, 'p256dhp256dhp256dh', 'authauthauthauth', 'UA');
  perform pg_temp.ok((select count(*) from push_subscriptions where user_id = c_g1) = 1, 'guard mendaftarkan langganan push');
  perform public.push_subscribe(c_ep, 'p256dhBARUp256dh', 'authBARUauthauth', 'UA2');
  perform pg_temp.ok((select count(*) from push_subscriptions where endpoint = c_ep) = 1 and (select p256dh from push_subscriptions where endpoint = c_ep) = 'p256dhBARUp256dh',
                     'endpoint yang sama idempoten (kunci diperbarui, tanpa baris ganda)');
  perform pg_temp.expect_err($q$select public.push_subscribe('http://tidak-aman.test/abcdefghijklmnop', 'p256dhp256dhp256dh', 'authauthauthauth')$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.push_subscribe('https://x.test/abcdefghijklmnopqrstuvwxyz', 'pendek', 'authauthauthauth')$q$, 'invalid_input');
  for v_i in 1..7 loop
    perform public.push_subscribe('https://push.example.test/send/langganan-' || v_i::text || '-abcdefghij', 'p256dhp256dhp256dh', 'authauthauthauth', 'UA');
  end loop;
  -- now() konstan dalam transaksi: urutan "tertua" jatuh ke id, jadi yang dibuang adalah yang paling awal didaftarkan
  perform pg_temp.ok((select count(*) from push_subscriptions where user_id = c_g1) = 5, 'maksimal 5 langganan per akun');
  perform pg_temp.ok(not exists (select 1 from push_subscriptions where endpoint = c_ep)
                     and exists (select 1 from push_subscriptions where endpoint = 'https://push.example.test/send/langganan-7-abcdefghij'),
                     'yang tertua dibuang, yang terbaru tetap');
  perform pg_temp.as_user(c_g2);
  perform public.push_unsubscribe('https://push.example.test/send/langganan-7-abcdefghij');
  perform pg_temp.ok(exists (select 1 from push_subscriptions where endpoint = 'https://push.example.test/send/langganan-7-abcdefghij'), 'guard lain tidak bisa melepas langganan orang lain');
  perform pg_temp.as_user(c_g1);
  perform public.push_unsubscribe('https://push.example.test/send/langganan-7-abcdefghij');
  perform pg_temp.ok(not exists (select 1 from push_subscriptions where endpoint = 'https://push.example.test/send/langganan-7-abcdefghij'), 'guard melepas langganannya sendiri');

  -- ---- pos dan ronde uji ----
  perform pg_temp.as_user(v_admin);
  v_p1 := public.admin_upsert_post(null, 'Pos 96 · Uji Alarm 1', 'Lapangan A', c_g1, 'rally', 2, 300, array[5000]::bigint[]);      -- 5 menit: ada peringatan awal
  v_p2 := public.admin_upsert_post(null, 'Pos 97 · Uji Alarm 2', 'Lapangan B', c_g2, 'rally', 2, 120, array[5000]::bigint[]);      -- 2 menit: tanpa peringatan awal
  perform pg_temp.set_state('open');

  perform pg_temp.as_user(c_g1);
  perform public.pos_round_join(pg_temp.qr(c_t1));
  perform public.pos_round_join(pg_temp.qr(c_t2));
  perform public.pos_round_start();
  select id into v_r1 from pos_rounds where post_id = v_p1 and status = 'running';
  perform pg_temp.as_user(c_g2);
  perform public.pos_round_join(pg_temp.qr(c_t3));
  perform public.pos_round_join(pg_temp.qr(c_t4));
  perform public.pos_round_start();
  select id into v_r2 from pos_rounds where post_id = v_p2 and status = 'running';

  -- ---- sebelum waktu habis ----
  perform pg_temp.ok(pg_temp.due(v_r1, 'prewarn') = 0 and pg_temp.due(v_r1, 'end') = 0, 'ronde baru jalan: belum ada alarm');
  -- ---- peringatan awal ----
  perform pg_temp.ends_in(v_r1, 45);
  perform pg_temp.ends_in(v_r2, 45);
  perform pg_temp.ok(pg_temp.due(v_r1, 'prewarn') = 1, 'sisa 45 dtk pada ronde 5 menit: peringatan awal terkirim');
  perform pg_temp.ok(pg_temp.due(v_r1, 'prewarn') = 0, 'peringatan awal hanya sekali');
  perform pg_temp.ok(pg_temp.due(v_r2, 'prewarn') = 0, 'ronde 2 menit tidak mendapat peringatan awal (di bawah 3 menit)');
  -- ---- waktu habis ----
  perform pg_temp.ends_in(v_r1, -1);
  perform pg_temp.ok(pg_temp.due_n(v_r1) = 1, 'waktu habis: alarm pertama (n = 1)');
  perform pg_temp.ok(pg_temp.due(v_r1, 'end') = 0, 'tidak ganda dalam jeda 30 dtk');
  perform pg_temp.sent_ago(v_r1, 31);
  perform pg_temp.ok(pg_temp.due_n(v_r1) = 2, 'sesudah jeda 30 dtk: alarm kedua (n = 2)');
  -- sampai batas 10
  for v_i in 3..10 loop
    perform pg_temp.sent_ago(v_r1, 31);
    perform pg_temp.ok(pg_temp.due_n(v_r1) = v_i, 'alarm ke-' || v_i::text);
  end loop;
  perform pg_temp.sent_ago(v_r1, 31);
  perform pg_temp.ok(pg_temp.due(v_r1, 'end') = 0, 'berhenti setelah 10 kali');

  -- ---- isi alarm ----
  perform pg_temp.ends_in(v_r2, -1);
  perform pg_temp.ok((select d.post_name = 'Pos 97 · Uji Alarm 2' and d.guard_id = c_g2 and d.kind = 'end' and d.post_id = v_p2 from public.pos_alarm_due() d where d.round_id = v_r2),
                     'alarm memuat pos, guard, dan jenis yang benar');

  -- ---- ack ----
  perform pg_temp.sent_ago(v_r2, 31);
  perform pg_temp.as_user(c_g2);
  perform pg_temp.ok(public.pos_round_ack_alarm(), 'ack sesudah waktu habis diterima');
  perform pg_temp.sent_ago(v_r2, 31);
  perform pg_temp.ok(pg_temp.due(v_r2, 'end') = 0, 'setelah ack, push berhenti');
  perform pg_temp.as_user(c_t1);
  perform pg_temp.expect_err($q$select public.pos_round_ack_alarm()$q$, 'forbidden');

  -- ---- ack sebelum waktu habis diabaikan; juara ditetapkan menghentikan alarm ----
  select * into v_g, v_p3, v_r3 from pg_temp.mkround(3, 120);
  perform pg_temp.as_user(v_g);
  perform pg_temp.ok(not public.pos_round_ack_alarm(), 'ack saat ronde masih berjalan diabaikan');
  perform pg_temp.ends_in(v_r3, -1);
  perform pg_temp.ok(pg_temp.due_n(v_r3) = 1, 'alarm tetap berbunyi walau guard menyentuh layar sebelum waktu habis');
  perform public.pos_round_pick_winner((select team_id from pos_round_teams where round_id = v_r3 order by id limit 1));
  perform pg_temp.sent_ago(v_r3, 31);
  perform pg_temp.ok(pg_temp.due(v_r3, 'end') = 0, 'juara pertama ditetapkan: push berhenti');

  -- ---- ronde dibatalkan / ditutup menghentikan alarm ----
  select * into v_g, v_p4, v_r4 from pg_temp.mkround(4, 120);
  perform pg_temp.ends_in(v_r4, -1);
  perform pg_temp.ok(pg_temp.due_n(v_r4) = 1, 'ronde lain: alarm pertama');
  perform pg_temp.sent_ago(v_r4, 31);
  perform pg_temp.as_user(v_admin);
  perform public.admin_pos_round_cancel(v_p4);
  perform pg_temp.ok(pg_temp.due(v_r4, 'end') = 0, 'ronde dibatalkan: tidak ada alarm lagi');

  -- ---- pos tanpa timer tidak pernah beralarm ----
  select * into v_g, v_p5, v_r5 from pg_temp.mkround(5, null);
  perform pg_temp.ok(pg_temp.due(v_r5, 'end') = 0 and pg_temp.due(v_r5, 'prewarn') = 0, 'pos tanpa timer: tidak ada alarm');

  -- ---- hak eksekusi ----
  set local role authenticated;
  perform pg_temp.expect_err($q$select * from public.pos_alarm_due()$q$, 'permission denied for function pos_alarm_due');
  perform pg_temp.expect_err($q$select * from public.push_subscriptions$q$, 'permission denied for table push_subscriptions');
  reset role;
end $t$;

rollback;
