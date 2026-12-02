import { formatRupiah } from "@/lib/money";

/**
 * Pos judi (scripts/sql/judi.sql): tipe dan logika murni. Rumus hasil taruhan di sini adalah CERMIN `gamble_pct_bps` di
 * database (database tetap satu-satunya penghitung uang; ini untuk pratinjau, validasi form, dan tabel persen).
 *
 *   base_bps   = 10000 - target_benar * step_bps       (persen yang kembali dengan 0 benar)
 *   pct_bps(c) = min(max_bps, base_bps + c * step_bps)
 *   payout     = floor(bid * pct_bps / 10000)
 */

/** `cards` = tebak pasangan kartu (poin otomatis); `manual` = penjaga menekan +/− (cadangan). */
export type JudiMode = "manual" | "cards";

export type JudiConfig = {
  targetBenar: number;
  stepBps: number;
  maxBps: number;
  minBid: number;
  maxBid: number;
  /** Persen (basis poin) yang kembali dengan 0 benar. */
  baseBps: number;
  /** Mode ronde baru dan lamanya ronde kartu (detik); disalin ke ronde saat dibuat. */
  mode: JudiMode;
  cardDurationSec: number;
  /** Maksimal peserta lobi per ronde (pos otomatis Tidak tersedia bila penuh) dan lama Waktu Mengingat (detik). */
  maxPlayers: number;
  memorizeSec: number;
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
  /** Saat tim memindai kartunya untuk menerima hasil; null = belum diambil (saldo belum masuk). */
  claimedAt: string | null;
};

/** Satu slot kartu yang sudah dipasangkan (tanpa wajah kartu). */
export type JudiMatched = { slot: number; teamId: string };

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
  mode: JudiMode;
  durationSec: number | null;
  /** Batas waktu tebakan (ronde kartu yang berjalan); null di mode manual atau sebelum Mulai. */
  endsAt: string | null;
  cardsOpen: boolean;
  shuffleSeq: number;
  /** Kartu sudah diacak (52 slot terisi). */
  cardsReady: boolean;
  /** Waktu Mengingat: kartu terbuka sampai `memorizeEndsAt` lalu menutup otomatis. Dijalankan SEKALI per kocokan; Mulai ronde menunggu sampai selesai. */
  memorizeSec: number;
  memorizeEndsAt: string | null;
  memorizeDone: boolean;
  maxPlayers: number;
  /** Tim yang menebak pertama (pemenang suit), dipilih penjaga di lobi; null bila belum dipilih. */
  firstTeamId: string | null;
  /** Tim yang sedang mendapat giliran menebak (ronde kartu berjalan); berputar menurut daftar peserta. */
  turnTeamId: string | null;
  matched: JudiMatched[];
  entries: JudiEntry[];
};

/** Hasil yang sudah ditetapkan tetapi belum diambil tim (saldo belum masuk). */
export type JudiUnclaimed = {
  teamId: string;
  teamName: string;
  roundId: string;
  amount: number;
  correctCount: number;
  pctBps: number;
  payout: number;
};

/** Hasil satu pemindaian pencairan. */
export type JudiClaim = {
  teamId: string;
  teamName: string;
  /** Saldo tim sesudah pencairan. */
  cash: number;
  total: number;
  items: { roundId: string; amount: number; correctCount: number; pctBps: number; payout: number }[];
};

/** Hasil satu tebakan: `pair` benar atau tidak, beserta keadaan ronde terkini. */
export type JudiPickResult = { pair: boolean; round: JudiRound };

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
  /** Ronde selesai terakhir di pos ini (untuk fase Pencairan); null bila belum ada. */
  lastSettled: JudiRound | null;
  /** Semua hasil di pos ini yang belum diambil timnya. */
  unclaimed: JudiUnclaimed[];
  history: JudiHistoryItem[];
  serverNowMs: number;
};

export type AdminJudiRound = JudiRound & { postName: string };

export type AdminJudi = {
  config: JudiConfig;
  /** Semua pos rally dengan penjaga (kandidat pos Remember Card); hanya satu yang `isRememberCard`. */
  posts: { id: string; name: string; location: string; isOpen: boolean; isRememberCard: boolean; hasGuard: boolean }[];
  rememberCardPostId: string | null;
  rounds: AdminJudiRound[];
  totals: {
    roundsSettled: number;
    totalBid: number;
    totalPayout: number;
    openBid: number;
    unclaimedPayout: number;
    unclaimedTeams: number;
  };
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

/** Maksimal pasangan benar per ronde kartu: 52 kartu = 26 pasangan. */
export const MAX_CARD_TARGET = 26;
export const CARD_DURATION_MIN = 10;
export const CARD_DURATION_MAX = 3600;
export const MAX_PLAYERS_MAX = 52;
export const MEMORIZE_MIN = 5;
export const MEMORIZE_MAX = 600;

/** Pesan galat untuk form konfigurasi admin (cermin pemeriksaan `admin_gamble_save_config`), atau null bila sah. */
export function configProblem(c: {
  targetBenar: number;
  stepBps: number;
  maxBps: number;
  minBid: number;
  maxBid: number;
  mode?: JudiMode;
  cardDurationSec?: number;
  maxPlayers?: number;
  memorizeSec?: number;
}): string | null {
  const ints = [
    c.targetBenar,
    c.stepBps,
    c.maxBps,
    c.minBid,
    c.maxBid,
    ...[c.cardDurationSec, c.maxPlayers, c.memorizeSec].filter((n): n is number => n !== undefined),
  ];
  if (!ints.every((n) => Number.isSafeInteger(n))) return "Isi semua kolom dengan angka bulat.";
  if (c.targetBenar < 1 || c.targetBenar > 100) return "Target benar 1 sampai 100.";
  if (c.mode === "cards" && c.targetBenar > MAX_CARD_TARGET)
    return `Mode kartu: target benar maksimal ${MAX_CARD_TARGET} (52 kartu = ${MAX_CARD_TARGET} pasangan).`;
  if (c.stepBps < 1 || c.stepBps > 10_000) return "Kenaikan per benar 0,01% sampai 100%.";
  if (c.targetBenar * c.stepBps > 10_000)
    return "Target × kenaikan melebihi 100%: persen kembali pada 0 benar akan negatif.";
  if (c.maxBps < 10_000 || c.maxBps > 1_000_000) return "Batas atas minimal 100% dan maksimal 10.000%.";
  if (c.minBid < 1) return "Bid minimal Rp 1.";
  if (c.maxBid < c.minBid) return "Bid maksimal tidak boleh di bawah bid minimal.";
  if (c.maxBid > 1_000_000_000_000) return "Bid maksimal terlalu besar.";
  if (c.cardDurationSec !== undefined && (c.cardDurationSec < CARD_DURATION_MIN || c.cardDurationSec > CARD_DURATION_MAX))
    return `Durasi ronde kartu ${CARD_DURATION_MIN} sampai ${CARD_DURATION_MAX} detik.`;
  if (c.maxPlayers !== undefined && (c.maxPlayers < 1 || c.maxPlayers > MAX_PLAYERS_MAX))
    return `Maksimal pemain 1 sampai ${MAX_PLAYERS_MAX}.`;
  if (c.memorizeSec !== undefined && (c.memorizeSec < MEMORIZE_MIN || c.memorizeSec > MEMORIZE_MAX))
    return `Waktu mengingat ${MEMORIZE_MIN} sampai ${MEMORIZE_MAX} detik.`;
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

/** Total hasil yang belum diambil (semua tim). */
export function unclaimedTotal(items: readonly Pick<JudiUnclaimed, "payout">[]): number {
  return items.reduce((n, u) => n + u.payout, 0);
}

/** Entri ronde selesai yang masih menunggu scan tim. */
export function pendingClaims(round: JudiRound | null): JudiEntry[] {
  return round && round.status === "settled" ? round.entries.filter((e) => e.status === "settled" && e.claimedAt === null) : [];
}

// ---------------------------------------------------------------------------------------------------------------------
// Layar publik (kartu saja)
// ---------------------------------------------------------------------------------------------------------------------

export type JudiDisplayPhase = "idle" | "lobby" | "running" | "ended";

export type JudiDisplaySlot = {
  slot: number;
  /** 0..51 bila wajah boleh terlihat; null = tertutup. */
  card: number | null;
  matched: boolean;
};

/** Keadaan layar kartu (`gamble_display`). Hanya kartu dan jam; tanpa saldo, bid, atau nama tim. */
export type JudiDisplay = {
  phase: JudiDisplayPhase;
  mode: JudiMode;
  /** Ronde yang sedang tampil (null bila tanpa ronde). `shuffleSeq` dimulai lagi dari 0 di tiap ronde, jadi kocokan = pasangan (roundId, shuffleSeq). */
  roundId: string | null;
  /** Jumlah peserta aktif di ronde yang tampil (angka saja). 0 pada lobi = belum ada tim yang masuk. */
  teams: number;
  /** Naik tiap kocokan; layar memutar animasi mengocok saat pasangan (roundId, shuffleSeq) berubah. */
  shuffleSeq: number;
  /** Waktu Mengingat sedang berjalan: semua wajah terlihat. */
  cardsOpen: boolean;
  /** Batas waktu mengingat (kartu menutup otomatis); null di luar fase itu. */
  memorizeEndsAt: string | null;
  endsAt: string | null;
  timeUp: boolean;
  /** Tebakan terakhir selama beberapa detik (id baru memicu animasi buka). */
  pick: { id: number; slots: [number, number]; isPair: boolean } | null;
  slots: JudiDisplaySlot[];
  serverNowMs: number;
};

/** Kocokan baru bila pasangan (roundId, shuffleSeq) berubah dan sudah pernah diacak (seq > 0). Ronde baru memulai seq dari 0 lagi. */
export function isNewShuffle(
  prev: Pick<JudiDisplay, "roundId" | "shuffleSeq">,
  next: Pick<JudiDisplay, "roundId" | "shuffleSeq">,
): boolean {
  return next.shuffleSeq > 0 && (next.roundId !== prev.roundId || next.shuffleSeq !== prev.shuffleSeq);
}

/**
 * Mode menunggu layar kartu: belum ada ronde, atau ronde lobi tanpa peserta (mis. tim terakhir Keluar). Layar memutar animasi kartu
 * diacak berulang; begitu tim pertama masuk, kartu kembali tertutup rapi di grid.
 */
export function isAttract(d: Pick<JudiDisplay, "phase" | "teams">): boolean {
  return d.phase === "idle" || (d.phase === "lobby" && d.teams === 0);
}

/**
 * Kartu terbuka karena Waktu Mengingat? Dihitung dari jam server supaya kartu menutup TEPAT saat waktunya habis di layar, tanpa menunggu
 * polling berikutnya. `memorizeEndsAt` kosong = tidak sedang mengingat.
 */
export function isMemorizing(memorizeEndsAt: string | null, serverNowMs: number, fetchedAtMs: number, nowMs: number): boolean {
  if (!memorizeEndsAt) return false;
  const end = Date.parse(memorizeEndsAt);
  if (!Number.isFinite(end)) return false;
  return end > serverNowMs + (nowMs - fetchedAtMs);
}
