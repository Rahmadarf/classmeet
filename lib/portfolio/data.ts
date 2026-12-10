import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { buildPortfolio, type Portfolio } from "./view";

type Db = SupabaseClient<Database>;

/** Kepemilikan tim (RLS: baris sendiri) digabung dengan harga peringkat aset dan selisih jual. null bila salah satu gagal dimuat. */
export async function fetchPortfolio(supabase: Db): Promise<Portfolio | null> {
  const [holdings, assets, game] = await Promise.all([
    supabase.from("holdings").select("asset_id,qty,cost_basis"),
    supabase.from("assets").select("id,symbol,name,sector,rank_price,price"),
    supabase.from("game_settings").select("sell_spread_bps").maybeSingle(),
  ]);
  if (holdings.error || !holdings.data || assets.error || !assets.data) return null;
  if (game.error || !game.data) return null;
  return buildPortfolio(
    holdings.data.map((h) => ({
      assetId: h.asset_id,
      qty: h.qty,
      costBasis: h.cost_basis,
    })),
    assets.data.map((a) => ({
      id: a.id,
      symbol: a.symbol,
      name: a.name,
      sector: a.sector,
      rankPrice: a.rank_price,
      price: a.price,
    })),
    game.data.sell_spread_bps,
  );
}
