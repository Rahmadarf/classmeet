-- Impor berita massal dari spreadsheet (halaman /admin/news, tombol "Impor berita"). Aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/news-import.sql
--
-- `admin_import_news(p_items, p_ready, p_replace)`: satu panggilan = satu transaksi (satu berita tidak valid membatalkan seluruh
-- batch). Tiap item: judul, isi, efek per aset (kode aset + basis poin), event opsional (dividen, suspensi, atau bangkrut), dan
-- laporan analisa 4 paragraf yang dibuat server dari efek yang sebenarnya. Berita memakai aturan yang sama dengan `admin_save_news`,
-- `admin_set_news_event`, `admin_set_news_bankruptcy`, dan `admin_set_news_ready` (efek lewat `check_news_effects`, jadi jumlah aset,
-- batas persen, dan aset aktif diperiksa database, bukan hanya pengurai di browser).
--   * Judul yang sudah ada (tanpa membedakan huruf dan spasi ganda) DILEWATI, jadi impor yang terputus bisa diulang.
--   * `p_replace` = hapus dulu berita berstatus draft/ready (yang sudah tayang tidak tersentuh), lalu isi dari item.
--   * `p_ready` = langsung tandai siap (masuk kumpulan).
--   * Hanya admin, hanya SEBELUM game dibuka (`game_started_locked`), maksimal 100 item per panggilan.
-- Item: {"title","body","effects":[{"symbol","pct_bps"}],"event":{"kind":"dividend|suspend|bankrupt","symbol","amount"}|null,"analysis":[4 teks]}
--   amount: dividen = bps harga (10-1000), suspensi = menit (1-30), bangkrut = bps likuidasi (0-5000).
-- Galat: forbidden, invalid_input, game_started_locked, game_finished, asset_not_found, bankruptcy_exists, news_invalid_effects.
-- Catatan: pg_safeupdate aktif, jadi tiap UPDATE/DELETE wajib memakai WHERE.
create or replace function public.admin_import_news(p_items jsonb, p_ready boolean default true, p_replace boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_state   game_state;
  v_item    jsonb;
  e         jsonb;
  v_ev      jsonb;
  v_title   text;
  v_body    text;
  v_id      uuid;
  v_asset   uuid;
  v_kind    text;
  v_amount  int;
  v_added   int := 0;
  v_skipped int := 0;
  v_removed int := 0;
  v_paras   text[];
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100
     or p_ready is null or p_replace is null then
    raise exception 'invalid_input';
  end if;
  if public.game_is_locked() then raise exception 'game_started_locked'; end if;

  -- urutan kunci sama dengan fungsi berita lain: game_settings, lalu news, lalu aset
  select state into v_state from game_settings for update;
  if v_state = 'finished' then raise exception 'game_finished'; end if;

  if p_replace then
    delete from news where status in ('draft', 'ready');
    get diagnostics v_removed = row_count;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'invalid_input'; end if;
    v_title := btrim(regexp_replace(coalesce(v_item ->> 'title', ''), '\s+', ' ', 'g'));
    v_body  := btrim(replace(replace(coalesce(v_item ->> 'body', ''), E'\r\n', E'\n'), E'\r', E'\n'));
    if v_title = '' or char_length(v_title) > 200 or v_body = '' or char_length(v_body) > 6000
       or jsonb_typeof(v_item -> 'effects') is distinct from 'array' then
      raise exception 'invalid_input';
    end if;

    if exists (select 1 from news where lower(btrim(regexp_replace(title, '\s+', ' ', 'g'))) = lower(v_title)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into news (title, body, created_by) values (v_title, v_body, auth.uid()) returning id into v_id;

    for e in select * from jsonb_array_elements(v_item -> 'effects') loop
      select id into v_asset from assets where symbol = (e ->> 'symbol');
      if not found then raise exception 'asset_not_found'; end if;
      if (e ->> 'pct_bps') is null or (e ->> 'pct_bps') !~ '^-?[0-9]+$' then raise exception 'invalid_input'; end if;
      if exists (select 1 from news_effects where news_id = v_id and asset_id = v_asset) then
        raise exception 'news_invalid_effects';                                   -- aset ganda
      end if;
      insert into news_effects (news_id, asset_id, pct_bps) values (v_id, v_asset, (e ->> 'pct_bps')::int);
    end loop;

    v_ev := v_item -> 'event';
    if v_ev is not null and jsonb_typeof(v_ev) = 'object' then
      v_kind := v_ev ->> 'kind';
      if v_kind not in ('dividend', 'suspend', 'bankrupt') or (v_ev ->> 'amount') is null
         or (v_ev ->> 'amount') !~ '^[0-9]+$' then
        raise exception 'invalid_input';
      end if;
      v_amount := (v_ev ->> 'amount')::int;
      select id into v_asset from assets where symbol = (v_ev ->> 'symbol') and is_active;
      if not found then raise exception 'asset_not_found'; end if;

      if v_kind = 'bankrupt' then
        if v_amount > 5000 then raise exception 'invalid_input'; end if;
        if exists (select 1 from news_bankruptcies where asset_id = v_asset) then raise exception 'bankruptcy_exists'; end if;
        insert into news_bankruptcies (news_id, asset_id, liquidation_bps) values (v_id, v_asset, v_amount);
      else
        if (v_kind = 'dividend' and v_amount not between 10 and 1000)
           or (v_kind = 'suspend' and v_amount not between 1 and 30) then
          raise exception 'invalid_input';
        end if;
        insert into news_events (news_id, asset_id, kind, amount) values (v_id, v_asset, v_kind, v_amount);
      end if;
    elsif v_ev is not null and jsonb_typeof(v_ev) <> 'null' then
      raise exception 'invalid_input';
    end if;

    perform public.check_news_effects(v_id);        -- jumlah aset, batas persen, aset aktif, bangkrut tidak sekaligus berefek

    if jsonb_typeof(v_item -> 'analysis') is distinct from 'array' or jsonb_array_length(v_item -> 'analysis') <> 4 then
      raise exception 'invalid_input';
    end if;
    select array_agg(t order by ord) into v_paras from jsonb_array_elements_text(v_item -> 'analysis') with ordinality as x(t, ord);
    if exists (select 1 from unnest(v_paras) p where btrim(p) = '') then raise exception 'invalid_input'; end if;
    insert into news_analysis (news_id, paragraphs) values (v_id, v_paras);

    if p_ready then update news set status = 'ready' where id = v_id; end if;
    v_added := v_added + 1;
  end loop;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'import_news',
          jsonb_build_object('added', v_added, 'skipped', v_skipped, 'removed', v_removed,
                             'ready', p_ready, 'replace', p_replace));
  return jsonb_build_object('added', v_added, 'skipped', v_skipped, 'removed', v_removed);
end $$;

revoke all on function public.admin_import_news(jsonb, boolean, boolean) from public, anon;
grant execute on function public.admin_import_news(jsonb, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Hapus berita (29 Nov): satu berita, atau seluruh kumpulan. Hanya berita berstatus draft/ready yang bisa dihapus (yang sedang
-- tayang atau sudah terpakai tidak pernah), hanya SEBELUM game dibuka (`game_started_locked`), hanya admin. Efek, event, bangkrut,
-- dan laporan analisa ikut terhapus (cascade). Audit memuat judul (satu berita) atau jumlah (semua), bukan isi berita.
-- Galat: forbidden, invalid_input, game_started_locked, news_not_found, news_wrong_status.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_delete_news(p_news_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_status news_status;
  v_title  text;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if p_news_id is null then raise exception 'invalid_input'; end if;
  if public.game_is_locked() then raise exception 'game_started_locked'; end if;

  perform 1 from game_settings for share;                       -- urutan kunci: game_settings, lalu news
  select status, title into v_status, v_title from news where id = p_news_id for update;
  if not found then raise exception 'news_not_found'; end if;
  if v_status not in ('draft', 'ready') then raise exception 'news_wrong_status'; end if;

  delete from news where id = p_news_id;
  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'delete_news', jsonb_build_object('news_id', p_news_id, 'title', v_title));
end $$;

create or replace function public.admin_delete_all_news()
returns int
language plpgsql security definer set search_path = public
as $$
declare v_removed int;
begin
  if app_role() is distinct from 'admin' then raise exception 'forbidden'; end if;
  if public.game_is_locked() then raise exception 'game_started_locked'; end if;

  perform 1 from game_settings for share;
  delete from news where status in ('draft', 'ready');
  get diagnostics v_removed = row_count;

  insert into audit_log (actor_id, action, payload)
  values (auth.uid(), 'delete_all_news', jsonb_build_object('removed', v_removed));
  return v_removed;
end $$;

revoke all on function public.admin_delete_news(uuid), public.admin_delete_all_news() from public, anon;
grant execute on function public.admin_delete_news(uuid), public.admin_delete_all_news() to authenticated;
