/**
 * Minigame tebak kartu pos judi (scripts/sql/judi-cards.sql): logika murni. Aturan pasangan di sini adalah CERMIN
 * `gamble_card_pair_key` di database (database tetap penentu; ini untuk tampilan, validasi form penjaga, dan tes).
 *
 *   card 0..51: suit = card / 13 (0 sekop, 1 hati, 2 wajik, 3 keriting), rank = card % 13 (0 = As ... 12 = K).
 *   Dua kartu berpasangan bila rank DAN warna sama (bentuk boleh beda): 52 kartu = tepat 26 pasangan.
 */

export const SLOT_COUNT = 52;
export const PAIR_COUNT = 26;

export type Suit = "spade" | "heart" | "diamond" | "club";
export type CardColor = "red" | "black";

const SUITS: readonly Suit[] = ["spade", "heart", "diamond", "club"];
export const SUIT_SYMBOL: Record<Suit, string> = { spade: "♠", heart: "♥", diamond: "♦", club: "♣" };
export const RANK_LABELS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

export function isCard(card: number): boolean {
  return Number.isInteger(card) && card >= 0 && card < SLOT_COUNT;
}

export function suitOf(card: number): Suit {
  return SUITS[Math.floor(card / 13)];
}

/** 0 = As ... 12 = K. */
export function rankOf(card: number): number {
  return card % 13;
}

export function colorOf(card: number): CardColor {
  const s = suitOf(card);
  return s === "heart" || s === "diamond" ? "red" : "black";
}

/** "A♠", "10♥", "K♣". */
export function cardLabel(card: number): string {
  return `${RANK_LABELS[rankOf(card)]}${SUIT_SYMBOL[suitOf(card)]}`;
}

/** Kunci pasangan: rank * 2 + (merah ? 1 : 0). */
export function pairKey(card: number): number {
  return rankOf(card) * 2 + (colorOf(card) === "red" ? 1 : 0);
}

/** Dua kartu berbeda berpasangan bila rank dan warnanya sama. */
export function isPair(a: number, b: number): boolean {
  return a !== b && pairKey(a) === pairKey(b);
}

// ---------------------------------------------------------------------------------------------------------------------
// Gambar kartu: letak "pip" (lambang) pada kartu 100 × 140, seperti kartu remi asli
// ---------------------------------------------------------------------------------------------------------------------

const L = 30;
const C = 50;
const R = 70;
const SIX: [number, number][] = [
  [L, 32],
  [R, 32],
  [L, 70],
  [R, 70],
  [L, 108],
  [R, 108],
];
const EIGHT_SIDE: [number, number][] = [
  [L, 30],
  [R, 30],
  [L, 56],
  [R, 56],
  [L, 84],
  [R, 84],
  [L, 110],
  [R, 110],
];

/** Pip untuk rank 2..10 (indeks rank 1..9); As dan J/Q/K digambar terpisah. */
const PIPS: Record<number, [number, number][]> = {
  1: [
    [C, 32],
    [C, 108],
  ],
  2: [
    [C, 32],
    [C, 70],
    [C, 108],
  ],
  3: [
    [L, 32],
    [R, 32],
    [L, 108],
    [R, 108],
  ],
  4: [
    [L, 32],
    [R, 32],
    [C, 70],
    [L, 108],
    [R, 108],
  ],
  5: SIX,
  6: [...SIX, [C, 51]],
  7: [...SIX, [C, 51], [C, 89]],
  8: [...EIGHT_SIDE, [C, 70]],
  9: [...EIGHT_SIDE, [C, 43], [C, 97]],
};

/** Posisi pip untuk kartu 2..10; larik kosong untuk As, J, Q, K. */
export function pipsFor(card: number): readonly (readonly [number, number])[] {
  return PIPS[rankOf(card)] ?? [];
}

// ---------------------------------------------------------------------------------------------------------------------
// Pilihan kartu penjaga: klik dua kartu di papan nomor, lalu Enter
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Pilihan dua kartu lewat klik (tanpa kolom isian). Urutan klik tidak penting bagi database, tetapi menentukan siapa yang dipertahankan:
 *  - klik kartu yang sudah terpilih → dibatalkan (cara mengganti kartu pertama: klik, lalu pilih yang baru);
 *  - kurang dari dua terpilih → ditambahkan;
 *  - sudah dua terpilih lalu klik kartu lain → kartu PERTAMA tetap terpilih dan kartu kedua diganti kartu baru.
 * Kartu yang sudah terpasang (`taken`) dan nomor di luar 1..52 diabaikan.
 */
export function toggleSlot(selected: readonly number[], n: number, taken: ReadonlySet<number>): number[] {
  if (!Number.isInteger(n) || n < 1 || n > SLOT_COUNT || taken.has(n)) return [...selected];
  if (selected.includes(n)) return selected.filter((x) => x !== n);
  if (selected.length < 2) return [...selected, n];
  return [selected[0], n];
}

/** Pasangan siap dikirim (dua nomor berbeda, belum terpasang) atau null. */
export function selectedPair(
  selected: readonly number[],
  taken: ReadonlySet<number>,
): [number, number] | null {
  if (selected.length !== 2 || selected[0] === selected[1]) return null;
  return selected.some((n) => taken.has(n) || n < 1 || n > SLOT_COUNT) ? null : [selected[0], selected[1]];
}

// ---------------------------------------------------------------------------------------------------------------------
// Jam ronde
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Sisa waktu (ms, tidak negatif) menurut jam SERVER: `serverNowMs` dibaca saat `fetchedAtMs` (jam klien); selisihnya
 * dipakai supaya jam yang salah di laptop atau layar tidak memengaruhi hitung mundur.
 */
export function remainingMs(
  endsAt: string | null,
  serverNowMs: number,
  fetchedAtMs: number,
  nowMs: number,
): number | null {
  if (!endsAt) return null;
  const end = Date.parse(endsAt);
  if (!Number.isFinite(end)) return null;
  const serverNow = serverNowMs + (nowMs - fetchedAtMs);
  return Math.max(0, end - serverNow);
}

/** 65_000 → "01:05"; dibulatkan ke atas ke detik penuh. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
