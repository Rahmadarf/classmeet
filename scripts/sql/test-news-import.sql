-- Tes SQL impor berita (scripts/sql/news-import.sql). Berjalan di dalam transaksi yang di-ROLLBACK: kumpulan berita asli tidak berubah.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-news-import.sql
-- Syarat: news-import.sql, analysis.sql, event-bankruptcy.sql, event-dividend-suspend.sql sudah dimuat; ada admin dan >= 20 aset aktif;
-- game belum dibuka (started_at kosong).
-- Yang dibuktikan: hanya admin; terkunci setelah game dibuka; batas jumlah item; berita, efek, event, dan analisa tersimpan; ready/draft;
-- judul yang sudah ada dilewati (tanpa membedakan huruf/spasi); aturan efek ditegakkan database (jumlah aset, batas persen, aset ganda,
-- aset tak dikenal); aturan event; satu aset hanya bangkrut sekali; atomik (satu item buruk membatalkan seluruh batch); mode ganti
-- tidak menyentuh berita yang sudah tayang; audit hanya jumlah; hak eksekusi. Hapus satu dan hapus semua (hanya draft/ready, hanya sebelum game
-- dibuka, cascade, audit tanpa isi).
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
  else raise exception 'GAGAL: diharapkan galat %, dapat % (%)', code, coalesce(e, 'berhasil'), left(q, 120); end if;
end $$;
create function pg_temp.sym(i int) returns text language sql as
$$ select symbol from assets where is_active order by symbol offset i - 1 limit 1 $$;
-- Berita uji: `n` efek (aset ke-1..n, naik/turun bergantian), event opsional (jsonb), analisa 4 paragraf.
create function pg_temp.item(p_title text, n int, p_event jsonb default null, p_paras int default 4) returns jsonb language sql as
$$ select jsonb_build_object(
     'title', p_title,
     'body', 'Isi berita uji untuk ' || p_title || E'.\nBaris kedua.',
     'effects', (select coalesce(jsonb_agg(jsonb_build_object('symbol', pg_temp.sym(i), 'pct_bps', case when i % 2 = 0 then -300 else 450 end)), '[]'::jsonb) from generate_series(1, n) i),
     'event', p_event,
     'analysis', (select jsonb_agg('Paragraf ' || i) from generate_series(1, p_paras) i)) $$;

do $t$
declare
  v_admin uuid; c_g constant uuid := '00000000-0000-4000-8000-0000000000b1';
  v_res jsonb; v_n int; v_total int; v_id uuid;
  v_s20 text; v_s21 text; v_s22 text;
begin
  select id into v_admin from profiles where role = 'admin' limit 1;
  perform pg_temp.ok(v_admin is not null, 'ada akun admin');
  perform pg_temp.ok((select started_at is null from game_settings), 'game belum dibuka');
  perform pg_temp.ok((select count(*) from assets where is_active) >= 24, 'ada >= 24 aset aktif');
  insert into auth.users (id, aud, role, email) values (c_g, 'authenticated', 'authenticated', 'uji-impnews@classmeet.local');
  insert into profiles (id, username, role, display_name) values (c_g, 'ujiimpnews', 'guard', 'Uji impor berita');
  v_s20 := pg_temp.sym(20); v_s21 := pg_temp.sym(21); v_s22 := pg_temp.sym(22);
  -- kumpulan asli sudah memasang bangkrut di semua aset (satu aset hanya sekali): lepaskan dua aset untuk uji ini (dibatalkan ROLLBACK)
  delete from news_bankruptcies where asset_id in (select id from assets where symbol in (pg_temp.sym(1), v_s22));

  -- ---- hanya admin ----
  perform pg_temp.as_user(c_g);
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('Uji A', 10))), 'forbidden');
  perform pg_temp.as_user(v_admin);

  -- ---- bentuk masukan ----
  perform pg_temp.expect_err($q$select public.admin_import_news('[]'::jsonb)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_import_news('{}'::jsonb)$q$, 'invalid_input');
  perform pg_temp.expect_err($q$select public.admin_import_news(null)$q$, 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    (select jsonb_agg(pg_temp.item('Uji Banyak ' || i, 10)) from generate_series(1, 101) i)), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('  ', 10))), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('Uji Analisa Pendek', 10, null, 3))), 'invalid_input');

  -- ---- terkunci setelah game dibuka ----
  update game_settings set started_at = now() where true;
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('Uji Kunci', 10))), 'game_started_locked');
  update game_settings set started_at = null where true;

  -- ---- tambah: berita harga + dividen + suspensi + bangkrut, langsung siap ----
  select count(*) into v_total from news;
  v_res := public.admin_import_news(jsonb_build_array(
    pg_temp.item('Uji Harga', 10),
    pg_temp.item('Uji Dividen', 12, jsonb_build_object('kind', 'dividend', 'symbol', v_s20, 'amount', 80)),
    pg_temp.item('Uji Suspensi', 15, jsonb_build_object('kind', 'suspend', 'symbol', v_s21, 'amount', 20)),
    pg_temp.item('Uji Bangkrut', 10, jsonb_build_object('kind', 'bankrupt', 'symbol', v_s22, 'amount', 1000))));
  perform pg_temp.ok((v_res ->> 'added')::int = 4 and (v_res ->> 'skipped')::int = 0 and (v_res ->> 'removed')::int = 0, 'empat berita ditambahkan');
  perform pg_temp.ok((select count(*) from news) = v_total + 4, 'jumlah berita bertambah empat');
  perform pg_temp.ok((select count(*) from news where title in ('Uji Harga', 'Uji Dividen', 'Uji Suspensi', 'Uji Bangkrut') and status = 'ready') = 4, 'semuanya berstatus siap');
  select id into v_id from news where title = 'Uji Dividen';
  perform pg_temp.ok((select count(*) from news_effects where news_id = v_id) = 12, 'efek tersimpan (12 aset)');
  perform pg_temp.ok((select pct_bps from news_effects where news_id = v_id and asset_id = (select id from assets where symbol = pg_temp.sym(1))) = 450, 'persen tersimpan (basis poin)');
  perform pg_temp.ok(exists (select 1 from news_events where news_id = v_id and kind = 'dividend' and amount = 80), 'event dividen tersimpan');
  perform pg_temp.ok(exists (select 1 from news_events e join news n on n.id = e.news_id where n.title = 'Uji Suspensi' and e.kind = 'suspend' and e.amount = 20), 'event suspensi tersimpan');
  perform pg_temp.ok(exists (select 1 from news_bankruptcies b join news n on n.id = b.news_id where n.title = 'Uji Bangkrut' and b.liquidation_bps = 1000), 'event bangkrut tersimpan');
  perform pg_temp.ok((select cardinality(paragraphs) from news_analysis where news_id = v_id) = 4, 'analisa 4 paragraf tersimpan');
  perform pg_temp.ok((select body from news where id = v_id) like E'%\nBaris kedua.', 'baris baru di isi dipertahankan');
  perform pg_temp.ok((select created_by from news where id = v_id) = v_admin, 'pembuat = admin');

  -- ---- judul yang sudah ada dilewati ----
  v_res := public.admin_import_news(jsonb_build_array(pg_temp.item('  uji   HARGA ', 10), pg_temp.item('Uji Baru', 10)));
  perform pg_temp.ok((v_res ->> 'added')::int = 1 and (v_res ->> 'skipped')::int = 1, 'judul kembar (beda huruf/spasi) dilewati');
  perform pg_temp.ok((select count(*) from news where lower(title) = 'uji harga') = 1, 'tidak ada berita ganda');
  -- judul kembar di dalam satu batch
  v_res := public.admin_import_news(jsonb_build_array(pg_temp.item('Uji Dobel', 10), pg_temp.item('uji dobel', 10)));
  perform pg_temp.ok((v_res ->> 'added')::int = 1 and (v_res ->> 'skipped')::int = 1, 'judul kembar dalam satu batch dilewati');

  -- ---- draft bila tidak ditandai siap ----
  v_res := public.admin_import_news(jsonb_build_array(pg_temp.item('Uji Draf', 10)), false);
  perform pg_temp.ok((select status from news where title = 'Uji Draf') = 'draft', 'p_ready=false: berstatus draft');

  -- ---- aturan efek ditegakkan database ----
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('Uji Sedikit', 9))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)', jsonb_build_array(pg_temp.item('Uji Kebanyakan', 16))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(jsonb_set(pg_temp.item('Uji Persen', 10), '{effects,0,pct_bps}', '1600'))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(jsonb_set(pg_temp.item('Uji Nol', 10), '{effects,0,pct_bps}', '0'))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(jsonb_set(pg_temp.item('Uji Aset Ganda', 10), '{effects,1,symbol}', to_jsonb(pg_temp.sym(1))))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(jsonb_set(pg_temp.item('Uji Aset Asing', 10), '{effects,0,symbol}', '"ZZZZ"'))), 'asset_not_found');

  -- ---- aturan event ----
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Dividen Besar', 10, jsonb_build_object('kind', 'dividend', 'symbol', v_s20, 'amount', 1001)))), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Suspensi Lama', 10, jsonb_build_object('kind', 'suspend', 'symbol', v_s20, 'amount', 31)))), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Jenis', 10, jsonb_build_object('kind', 'lain', 'symbol', v_s20, 'amount', 5)))), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Bangkrut Besar', 10, jsonb_build_object('kind', 'bankrupt', 'symbol', v_s20, 'amount', 5001)))), 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Bangkrut Berefek', 10, jsonb_build_object('kind', 'bankrupt', 'symbol', pg_temp.sym(1), 'amount', 1000)))), 'news_invalid_effects');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Bangkrut Dua', 10, jsonb_build_object('kind', 'bankrupt', 'symbol', v_s22, 'amount', 1000)))), 'bankruptcy_exists');
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Event Asing', 10, jsonb_build_object('kind', 'suspend', 'symbol', 'ZZZZ', 'amount', 5)))), 'asset_not_found');

  -- ---- atomik: satu item buruk membatalkan seluruh batch ----
  select count(*) into v_n from news;
  perform pg_temp.expect_err(format('select public.admin_import_news(%L::jsonb)',
    jsonb_build_array(pg_temp.item('Uji Atomik Baik', 10), pg_temp.item('Uji Atomik Buruk', 3))), 'news_invalid_effects');
  perform pg_temp.ok((select count(*) from news) = v_n and not exists (select 1 from news where title like 'Uji Atomik%'), 'batch gagal: tidak ada berita yang masuk');

  -- ---- mode ganti: hanya draft/ready yang dihapus, yang sudah tayang tetap ----
  insert into news (title, body, status, published_at, effect_at, created_by)
  values ('Uji Sudah Tayang', 'isi', 'live', now(), now() + interval '10 minutes', v_admin);
  perform pg_temp.ok((select count(*) from news where status in ('draft', 'ready')) > 600, 'kumpulan lama besar sebelum diganti');
  v_res := public.admin_import_news(jsonb_build_array(pg_temp.item('Uji Pengganti', 10)), true, true);
  perform pg_temp.ok((v_res ->> 'removed')::int > 600 and (v_res ->> 'added')::int = 1, 'mode ganti menghapus kumpulan lama dan menambah yang baru');
  perform pg_temp.ok((select count(*) from news where status in ('draft', 'ready')) = 1, 'hanya berita pengganti yang tersisa di kumpulan');
  perform pg_temp.ok(exists (select 1 from news where title = 'Uji Sudah Tayang' and status = 'live'), 'berita yang sudah tayang tidak tersentuh');
  perform pg_temp.ok(not exists (select 1 from news_bankruptcies b where b.news_id not in (select id from news)), 'tidak ada baris bangkrut yatim');

  -- ---- audit: hanya jumlah ----
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'import_news'
                             and (payload ->> 'added')::int = 1 and (payload ->> 'replace')::boolean
                             and not (payload ? 'title') and not (payload ? 'items')), 'audit import_news memuat jumlah, bukan isi berita');

  -- ---- hapus satu berita (29 Nov) ----
  v_res := public.admin_import_news(jsonb_build_array(
    pg_temp.item('Uji Hapus Siap', 10, jsonb_build_object('kind', 'dividend', 'symbol', v_s20, 'amount', 50)),
    pg_temp.item('Uji Hapus Draf', 10)), false, true);
  select id into v_id from news where title = 'Uji Hapus Siap';
  update news set status = 'ready' where id = v_id;
  perform pg_temp.as_user(c_g);
  perform pg_temp.expect_err(format('select public.admin_delete_news(%L)', v_id), 'forbidden');
  perform pg_temp.expect_err('select public.admin_delete_all_news()', 'forbidden');
  perform pg_temp.as_user(v_admin);
  perform pg_temp.expect_err('select public.admin_delete_news(null)', 'invalid_input');
  perform pg_temp.expect_err(format('select public.admin_delete_news(%L)', gen_random_uuid()), 'news_not_found');
  perform pg_temp.expect_err(format('select public.admin_delete_news(%L)', (select id from news where title = 'Uji Sudah Tayang')), 'news_wrong_status');
  update game_settings set started_at = now() where true;
  perform pg_temp.expect_err(format('select public.admin_delete_news(%L)', v_id), 'game_started_locked');
  perform pg_temp.expect_err('select public.admin_delete_all_news()', 'game_started_locked');
  update game_settings set started_at = null where true;
  perform public.admin_delete_news(v_id);
  perform pg_temp.ok(not exists (select 1 from news where id = v_id), 'berita siap terhapus');
  perform pg_temp.ok(not exists (select 1 from news_effects where news_id = v_id) and not exists (select 1 from news_events where news_id = v_id)
                     and not exists (select 1 from news_analysis where news_id = v_id), 'efek, event, dan analisa ikut terhapus');
  perform pg_temp.ok(exists (select 1 from news where title = 'Uji Hapus Draf' and status = 'draft'), 'berita lain tidak tersentuh');
  perform public.admin_delete_news((select id from news where title = 'Uji Hapus Draf'));
  perform pg_temp.ok(not exists (select 1 from news where title = 'Uji Hapus Draf'), 'berita draf terhapus');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'delete_news' and payload ->> 'title' = 'Uji Hapus Siap'
                             and not (payload ? 'body')), 'audit delete_news memuat judul, bukan isi');

  -- ---- hapus semua ----
  perform public.admin_import_news(jsonb_build_array(pg_temp.item('Uji Sisa A', 10), pg_temp.item('Uji Sisa B', 10)));
  select count(*) into v_n from news where status in ('draft', 'ready');
  perform pg_temp.ok(v_n >= 2, 'ada berita draf/siap (kumpulan uji) sebelum dihapus semua');
  perform pg_temp.ok(public.admin_delete_all_news() = v_n, 'hapus semua mengembalikan jumlah yang dihapus');
  perform pg_temp.ok(not exists (select 1 from news where status in ('draft', 'ready')), 'tidak ada draf/siap tersisa');
  perform pg_temp.ok(exists (select 1 from news where title = 'Uji Sudah Tayang' and status = 'live'), 'berita yang sudah tayang tetap ada');
  perform pg_temp.ok(not exists (select 1 from news_bankruptcies b where b.news_id not in (select id from news)), 'tidak ada baris bangkrut yatim');
  perform pg_temp.ok(exists (select 1 from audit_log where actor_id = v_admin and action = 'delete_all_news' and (payload ->> 'removed')::int = v_n), 'audit delete_all_news memuat jumlah');
  perform pg_temp.ok(public.admin_delete_all_news() = 0, 'hapus semua pada kumpulan kosong = 0');

  -- ---- hak eksekusi ----
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_import_news(jsonb, boolean, boolean)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_import_news(jsonb, boolean, boolean)', 'execute'),
                     'hak eksekusi: authenticated ya, anon tidak');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.admin_delete_news(uuid)', 'execute')
                     and has_function_privilege('authenticated', 'public.admin_delete_all_news()', 'execute')
                     and not has_function_privilege('anon', 'public.admin_delete_news(uuid)', 'execute')
                     and not has_function_privilege('anon', 'public.admin_delete_all_news()', 'execute'),
                     'hak eksekusi hapus: authenticated ya, anon tidak');
end $t$;

rollback;
