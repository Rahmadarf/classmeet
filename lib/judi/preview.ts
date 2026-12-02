import { SLOT_COUNT, pairKey } from "./cards";
import type { JudiDisplay, JudiDisplaySlot } from "./view";

/**
 * Data contoh untuk pratinjau layar kartu (`/dev/display-remember-card`, hanya pengembangan) dan tes: tanpa database. Meniru aturan
 * penyaringan `gamble_display`: wajah kartu hanya ada bila terbuka, sudah dipasangkan, tebakan terakhir, atau ronde habis/selesai.
 */
export type PreviewState =
  "idle" | "lobby" | "joined" | "memorize" | "running" | "pick" | "pick-pair" | "timeup" | "ended";

export const PREVIEW_STATES: readonly PreviewState[] = [
  "idle",
  "lobby",
  "joined",
  "memorize",
  "running",
  "pick",
  "pick-pair",
  "timeup",
  "ended",
];

/** Susunan kartu contoh yang tetap (deterministik): slot i → kartu. */
export function sampleDeck(seed = 7): number[] {
  const deck = Array.from({ length: SLOT_COUNT }, (_, i) => i);
  let x = seed;
  for (let i = deck.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    const j = x % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Pasangan slot (1-based) yang kartunya berpasangan, urut dari slot terkecil. */
export function pairsOf(deck: readonly number[]): [number, number][] {
  const seen = new Map<number, number>();
  const out: [number, number][] = [];
  deck.forEach((card, i) => {
    const k = pairKey(card);
    const other = seen.get(k);
    if (other === undefined) seen.set(k, i + 1);
    else out.push([other, i + 1]);
  });
  return out.sort((a, b) => a[0] - b[0]);
}

export function buildPreviewDisplay(
  state: PreviewState,
  opts: { matchedPairs?: number; seed?: number; now?: number } = {},
): JudiDisplay {
  const deck = sampleDeck(opts.seed);
  const pairs = pairsOf(deck);
  const matchedPairs = Math.min(opts.matchedPairs ?? 5, pairs.length);
  const matched = new Set(pairs.slice(0, matchedPairs).flat());
  const now = opts.now ?? 1_800_000_000_000;

  const phase =
    state === "idle"
      ? "idle"
      : state === "lobby" || state === "joined" || state === "memorize"
        ? "lobby"
        : state === "ended"
          ? "ended"
          : "running";
  const timeUp = state === "timeup";
  const revealAll = state === "memorize" || state === "ended" || timeUp;

  // tebakan terakhir: bukan pasangan (dua kartu berbeda kunci) atau pasangan baru
  const free = pairs.slice(matchedPairs);
  const pickSlots: [number, number] =
    state === "pick-pair" && free[0] ? free[0] : [free[0]?.[0] ?? 1, free[1]?.[1] ?? 2];
  const hasPick = state === "pick" || state === "pick-pair";
  if (state === "pick-pair" && free[0]) {
    matched.add(free[0][0]);
    matched.add(free[0][1]);
  }

  const slots: JudiDisplaySlot[] = deck.map((card, i) => {
    const slot = i + 1;
    const isMatched = phase !== "idle" && phase !== "lobby" && matched.has(slot);
    const reveal = revealAll || isMatched || (hasPick && pickSlots.includes(slot));
    const hasDeck = phase !== "idle" && state !== "idle";
    return { slot, card: hasDeck && reveal ? card : null, matched: isMatched };
  });

  return {
    phase,
    roundId: state === "idle" ? null : "preview-round",
    // lobby = lobi tanpa peserta (menunggu); sisanya sudah ada tim
    teams: state === "idle" || state === "lobby" ? 0 : 3,
    mode: "cards",
    shuffleSeq: state === "idle" ? 0 : 1,
    cardsOpen: state === "memorize",
    // Waktu Mengingat: 25 dtk tersisa dari jam contoh, supaya hitung mundur dan penutupan otomatis terlihat di pratinjau
    memorizeEndsAt: state === "memorize" ? new Date(now + 25_000).toISOString() : null,
    endsAt: phase === "running" ? new Date(now + (timeUp ? 0 : 154_000)).toISOString() : null,
    timeUp,
    pick: hasPick ? { id: 1, slots: pickSlots, isPair: state === "pick-pair" } : null,
    slots,
    serverNowMs: now,
  };
}
