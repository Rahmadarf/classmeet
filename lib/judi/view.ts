import { formatRupiah } from "@/lib/money";

/**
 * Pos judi (scripts/sql/judi.sql): tipe dan logika murni. Rumus hasil taruhan di sini adalah CERMIN `gamble_pct_bps` di
 * database (database tetap satu-satunya penghitung uang; ini untuk pratinjau, validasi form, dan tabel persen).
 *
 *   base_bps   = 10000 - target_benar * step_bps       (persen yang kembali dengan 0 benar)
 *   pct_bps(c) = min(max_bps, base_bps + c * step_bps)
 *   payout     = floor(bid * pct_bps / 10000)
 */

export type JudiConfig = {
  targetBenar: number;
  stepBps: number;
  maxBps: number;
  minBid: number;
  maxBid: number;
  /** Persen (basis poin) yang kembali dengan 0 benar. */
  baseBps: number;
};

export type JudiRoundStatus = "lobby" | "running" | "settled" | "void";
export type JudiEntryStatus = "active" | "settled" | "void";

export type JudiEntry = {
  teamId: string;
  teamName: string;
  amount: number;
  correctCount: number;
  pctBps: number;
  /** Hasil akhir bila sudah selesai, selain itu proyeksi dari jumlah benar saat ini. */
  payout: number;
  status: JudiEntryStatus;
};

export type JudiRound = {
  id: string;
  postId: string;
  status: JudiRoundStatus;
  targetBenar: number;
  stepBps: number;
  maxBps: number;
  minBid: number;
  maxBid: number;
  note: string | null;
  createdAt: string;
  startedAt: string | null;
  settledAt: string | null;
  entries: JudiEntry[];
};

export type JudiHistoryItem = {
  id: string;
  settledAt: string;
  teams: number;
  totalBid: number;
  totalPayout: number;
};

export type JudiBoard = {
  post: { id: string; name: string; location: string; isOpen: boolean };
  config: JudiConfig;
  /** Ronde yang belum selesai (lobi atau berjalan); null bila belum ada. */
  round: JudiRound | null;
  history: JudiHistoryItem[];
  serverNowMs: number;
};

export type AdminJudiRound = JudiRound & { postName: string };

export type AdminJudi = {
  config: JudiConfig;
  posts: { id: string; name: string; location: string; isOpen: boolean }[];
  rounds: AdminJudiRound[];
  totals: { roundsSettled: number; totalBid: number; totalPayout: number; openBid: number };
  serverNowMs: number;
};

/** Persen yang kembali dengan 0 benar (tidak pernah negatif). */
export function baseBps(targetBenar: number, stepBps: number): number {
  return Math.max(0, 10_000 - targetBenar * stepBps);
}

/** Persen (basis poin) yang kembali untuk `correct` jawaban benar. */
export function pctBps(correct: number, targetBenar: number, stepBps: number, maxBps: number): number {
  return Math.min(maxBps, baseBps(targetBenar, stepBps) + Math.max(0, correct) * stepBps);
}

/** floor(bid × pct / 10000). Pakai BigInt: bid hingga 10^12 dikali pct hingga 10^6 melewati batas bilangan aman. */
export function payoutFor(amount: number, pct: number): number {
  return Number((BigInt(amount) * BigInt(pct)) / BigInt(10_000));
}

/** 5000 → "50%", 12500 → "125%", 1250 → "12,5%". */
export function formatPercent(bps: number): string {
  const p = bps / 100;
  return `${Number.isInteger(p) ? p : p.toFixed(2).replace(/0$/, "").replace(".", ",")}%`;
}

export type PercentRow = { correct: number; pctBps: number; breakEven: boolean };

/** Tabel jumlah benar → persen kembali: dari 0 sampai `target + extra` (atau sampai mencapai batas atas). */
export function percentTable(
  c: { targetBenar: number; stepBps: number; maxBps: number },
  extra = 3,
): PercentRow[] {
  const rows: PercentRow[] = [];
  for (let i = 0; i <= c.targetBenar + extra; i++) {
    const pct = pctBps(i, c.targetBenar, c.stepBps, c.maxBps);
    rows.push({ correct: i, pctBps: pct, breakEven: i === c.targetBenar });
    if (pct >= c.maxBps) break;
  }
  return rows;
}

/** Pesan galat untuk form konfigurasi admin (cermin pemeriksaan `admin_gamble_save_config`), atau null bila sah. */
export function configProblem(c: {
  targetBenar: number;
  stepBps: number;
  maxBps: number;
  minBid: number;
  maxBid: number;
}): string | null {
  const ints = [c.targetBenar, c.stepBps, c.maxBps, c.minBid, c.maxBid];
  if (!ints.every((n) => Number.isSafeInteger(n))) return "Isi semua kolom dengan angka bulat.";
  if (c.targetBenar < 1 || c.targetBenar > 100) return "Target benar 1 sampai 100.";
  if (c.stepBps < 1 || c.stepBps > 10_000) return "Kenaikan per benar 0,01% sampai 100%.";
  if (c.targetBenar * c.stepBps > 10_000)
    return "Target × kenaikan melebihi 100%: persen kembali pada 0 benar akan negatif.";
  if (c.maxBps < 10_000 || c.maxBps > 1_000_000) return "Batas atas minimal 100% dan maksimal 10.000%.";
  if (c.minBid < 1) return "Bid minimal Rp 1.";
  if (c.maxBid < c.minBid) return "Bid maksimal tidak boleh di bawah bid minimal.";
  if (c.maxBid > 1_000_000_000_000) return "Bid maksimal terlalu besar.";
  return null;
}

/** Pesan galat untuk bid satu tim (batas ronde + saldo), atau null bila sah. */
export function bidProblem(amount: number | null, cash: number, limits: { minBid: number; maxBid: number }): string | null {
  if (amount === null || !Number.isSafeInteger(amount) || amount < 1) return null; // belum diisi: tombol saja yang nonaktif
  if (amount < limits.minBid) return `Bid minimal ${formatRupiah(limits.minBid)}.`;
  if (amount > limits.maxBid) return `Bid maksimal ${formatRupiah(limits.maxBid)}.`;
  if (amount > cash) return "Saldo tim tidak cukup.";
  return null;
}

export type RoundTotals = { teams: number; totalBid: number; totalPayout: number };

export function roundTotals(entries: readonly JudiEntry[]): RoundTotals {
  let totalBid = 0;
  let totalPayout = 0;
  for (const e of entries) {
    totalBid += e.amount;
    totalPayout += e.payout;
  }
  return { teams: entries.length, totalBid, totalPayout };
}

/** Salinan ronde dengan jumlah benar satu tim digeser (untuk pembaruan optimistis); proyeksi dihitung ulang. Tidak di bawah 0. */
export function withCorrectDelta(round: JudiRound, teamId: string, delta: 1 | -1): JudiRound {
  return {
    ...round,
    entries: round.entries.map((e) => {
      if (e.teamId !== teamId || e.status !== "active") return e;
      const correctCount = Math.max(0, e.correctCount + delta);
      const pct = pctBps(correctCount, round.targetBenar, round.stepBps, round.maxBps);
      return { ...e, correctCount, pctBps: pct, payout: payoutFor(e.amount, pct) };
    }),
  };
}

/** Selisih hasil terhadap bid: "+10.000", "-50.000", "0". */
export function netOf(e: Pick<JudiEntry, "amount" | "payout">): number {
  return e.payout - e.amount;
}
