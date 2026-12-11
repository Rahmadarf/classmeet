-- Riwayat pemberian saldo (hadiah) pos ke tiap tim, untuk halaman /guard/riwayat. Idempoten: aman dijalankan ulang.
--   docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < scripts/sql/pos-payout-history.sql
-- Isi skrip:
--   get_post_payout_history(p_limit): satu panggilan, jsonb { rows, totals, grand_total, count, limit }.
--     rows   = hadiah terbaru dulu (maks. p_limit, 1..500, bawaan 200): id, team_id, team_name, amount, note, place, created_at.
--              `note` = keterangan hadiah ("Juara N" untuk ronde pos rally; teks bebas PIC untuk lomba), `place` = juara ke-N bila hadiah berasal dari ronde.
--     totals = jumlah dan total per tim (SEMUA hadiah pos ini, tidak terpotong p_limit), total terbesar dulu.
--   Hanya untuk `guard` dan `pic`, dan hanya hadiah dari pos milik pemanggil (`posts.guard_id = auth.uid()`). Tidak ada tabel yang dibuka ke klien.
-- Tidak ada kode galat baru: peran lain mendapat `forbidden`.

create or replace function public.get_post_payout_history(p_limit int default 200)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_post  uuid;
  v_rows  jsonb;
  v_tot   jsonb;
  v_sum   bigint;
  v_cnt   int;
begin
  if coalesce(app_role()::text, '') not in ('guard', 'pic') then raise exception 'forbidden'; end if;
  select id into v_post from posts where guard_id = auth.uid();
  if v_post is null then raise exception 'forbidden'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'team_id', x.team_id, 'team_name', x.team_name, 'amount', x.amount,
           'note', x.note, 'place', x.place, 'created_at', x.created_at
         ) order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_rows
    from (
      select pr.id, pr.team_id, t.name as team_name, pr.amount, pr.note, prt.place, pr.created_at
        from payouts pr
        join teams t on t.id = pr.team_id
        left join pos_round_teams prt on prt.payout_id = pr.id
       where pr.post_id = v_post
       order by pr.created_at desc, pr.id desc
       limit v_limit
    ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', g.team_id, 'team_name', g.team_name, 'total', g.total, 'count', g.cnt, 'last_at', g.last_at
         ) order by g.total desc, g.team_name), '[]'::jsonb),
         coalesce(sum(g.total), 0)::bigint, coalesce(sum(g.cnt), 0)::int
    into v_tot, v_sum, v_cnt
    from (
      select pr.team_id, t.name as team_name, sum(pr.amount)::bigint as total, count(*)::int as cnt, max(pr.created_at) as last_at
        from payouts pr
        join teams t on t.id = pr.team_id
       where pr.post_id = v_post
       group by pr.team_id, t.name
    ) g;

  return jsonb_build_object('rows', v_rows, 'totals', v_tot, 'grand_total', v_sum, 'count', v_cnt, 'limit', v_limit);
end $$;

revoke all on function public.get_post_payout_history(int) from public, anon;
grant execute on function public.get_post_payout_history(int) to authenticated, service_role;
