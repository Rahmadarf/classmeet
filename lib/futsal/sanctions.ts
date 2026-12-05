import type { Json } from "@/lib/supabase/database.types";

/**
 * Sanksi uang per kartu futsal (sheet Classmeet 2026, tab "Day 4 Futsal"). Database (`futsal_sanctions`) hanya menghitung JUMLAH kartu per jenis sanksi;
 * nilai rupiahnya ada di sini (satu-satunya tempat). Dipotong panitia dari hadiah tim; tidak mengubah saldo trading.
 *   kuning pertama seorang pemain          Rp250.000
 *   kuning kedua (dan seterusnya) pemain   Rp350.000   (jadi dua kuning = 250rb + 350rb)
 *   merah langsung                         Rp400.000
 */
export const SANCTION_FIRST_YELLOW = 250_000;
export const SANCTION_SECOND_YELLOW = 350_000;
export const SANCTION_RED = 400_000;

/** Hadiah juara (sheet): posisi 1, 2, 3. */
export const FUTSAL_PRIZES = [1_500_000, 750_000, 400_000] as const;

export type TeamSanction = {
  teamId: string;
  name: string;
  firstYellow: number;
  secondYellow: number;
  red: number;
  /** Total potongan (Rp, positif). */
  total: number;
};

export const sanctionTotal = (firstYellow: number, secondYellow: number, red: number): number =>
  firstYellow * SANCTION_FIRST_YELLOW + secondYellow * SANCTION_SECOND_YELLOW + red * SANCTION_RED;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const int = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
};

/** Petakan jsonb `futsal_sanctions` (baris rusak dilewati), urut total terbesar dahulu lalu nama. */
export function mapSanctions(data: Json | null): TeamSanction[] {
  if (!Array.isArray(data)) return [];
  const out: TeamSanction[] = [];
  for (const o of data) {
    if (!isObj(o) || typeof o.team_id !== "string") continue;
    const firstYellow = int(o.first_yellow);
    const secondYellow = int(o.second_yellow);
    const red = int(o.red);
    out.push({
      teamId: o.team_id,
      name: typeof o.name === "string" ? o.name : "?",
      firstYellow,
      secondYellow,
      red,
      total: sanctionTotal(firstYellow, secondYellow, red),
    });
  }
  return out.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "id"));
}
