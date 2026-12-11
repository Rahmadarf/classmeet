import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;

/** Satu hadiah yang pernah diberikan pos ini ke sebuah tim. */
export type PayoutHistoryRow = {
  id: number;
  teamId: string;
  teamName: string;
  amount: number;
  /** Keterangan: "Juara N" untuk ronde pos rally, teks bebas PIC untuk lomba; null bila kosong. */
  note: string | null;
  /** Juara ke-N bila hadiah berasal dari ronde pos rally. */
  place: number | null;
  createdAt: string;
};

/** Total hadiah pos ini per tim (semua hadiah, tidak terpotong batas daftar). */
export type PayoutHistoryTeam = {
  teamId: string;
  teamName: string;
  total: number;
  count: number;
  lastAt: string;
};

export type PayoutHistory = {
  rows: PayoutHistoryRow[];
  totals: PayoutHistoryTeam[];
  grandTotal: number;
  count: number;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);

/** Memetakan jsonb `get_post_payout_history` ke tipe aplikasi; null bila bentuknya tidak dikenali. Baris rusak dilewati. */
export function mapPayoutHistory(raw: unknown): PayoutHistory | null {
  if (!isObj(raw) || !Array.isArray(raw.rows) || !Array.isArray(raw.totals)) return null;
  const rows: PayoutHistoryRow[] = [];
  for (const r of raw.rows) {
    if (!isObj(r)) continue;
    const id = int(r.id);
    const amount = int(r.amount);
    if (id === null || amount === null || typeof r.team_id !== "string" || typeof r.created_at !== "string") continue;
    rows.push({
      id,
      teamId: r.team_id,
      teamName: typeof r.team_name === "string" ? r.team_name : "Tim",
      amount,
      note: typeof r.note === "string" && r.note.trim() !== "" ? r.note.trim() : null,
      place: int(r.place),
      createdAt: r.created_at,
    });
  }
  const totals: PayoutHistoryTeam[] = [];
  for (const t of raw.totals) {
    if (!isObj(t)) continue;
    const total = int(t.total);
    if (total === null || typeof t.team_id !== "string") continue;
    totals.push({
      teamId: t.team_id,
      teamName: typeof t.team_name === "string" ? t.team_name : "Tim",
      total,
      count: int(t.count) ?? 0,
      lastAt: typeof t.last_at === "string" ? t.last_at : "",
    });
  }
  return { rows, totals, grandTotal: int(raw.grand_total) ?? 0, count: int(raw.count) ?? rows.length };
}

/** Riwayat hadiah pos penjaga (`get_post_payout_history`). Tidak pernah melempar: null berarti gagal dimuat. */
export async function fetchPayoutHistory(supabase: Db): Promise<PayoutHistory | null> {
  const { data, error } = await supabase.rpc("get_post_payout_history", { p_limit: 200 });
  if (error) return null;
  return mapPayoutHistory(data);
}
