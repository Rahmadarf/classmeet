import { describe, expect, it } from "vitest";
import {
  PAIR_COUNT,
  SLOT_COUNT,
  cardLabel,
  colorOf,
  formatClock,
  isPair,
  pairKey,
  pipsFor,
  rankOf,
  remainingMs,
  selectedPair,
  suitOf,
  toggleSlot,
} from "./cards";

describe("kartu remi", () => {
  it("suit, rank, dan warna", () => {
    expect(suitOf(0)).toBe("spade");
    expect(suitOf(13)).toBe("heart");
    expect(suitOf(26)).toBe("diamond");
    expect(suitOf(51)).toBe("club");
    expect(rankOf(0)).toBe(0);
    expect(rankOf(12)).toBe(12);
    expect(rankOf(25)).toBe(12);
    expect(colorOf(0)).toBe("black");
    expect(colorOf(13)).toBe("red");
    expect(colorOf(26)).toBe("red");
    expect(colorOf(39)).toBe("black");
  });
  it("label kartu", () => {
    expect(cardLabel(0)).toBe("A♠");
    expect(cardLabel(13 + 9)).toBe("10♥");
    expect(cardLabel(26 + 10)).toBe("J♦");
    expect(cardLabel(51)).toBe("K♣");
  });
});

describe("aturan pasangan", () => {
  it("rank sama dan warna sama = pasangan, bentuk boleh beda", () => {
    expect(isPair(0, 39)).toBe(true); // As sekop + As keriting (hitam)
    expect(isPair(13, 26)).toBe(true); // As hati + As wajik (merah)
    expect(isPair(7 + 13, 7 + 26)).toBe(true);
  });
  it("beda warna atau beda rank bukan pasangan", () => {
    expect(isPair(0, 13)).toBe(false); // As sekop + As hati
    expect(isPair(0, 1)).toBe(false); // As + 2 sekop
    expect(isPair(5, 5)).toBe(false); // kartu yang sama
  });
  it("52 kartu = 26 pasangan, tiap kunci tepat dua kartu", () => {
    const count = new Map<number, number>();
    for (let c = 0; c < SLOT_COUNT; c++) count.set(pairKey(c), (count.get(pairKey(c)) ?? 0) + 1);
    expect(count.size).toBe(PAIR_COUNT);
    expect([...count.values()].every((n) => n === 2)).toBe(true);
  });
});

describe("letak pip kartu", () => {
  it("kartu 2..10 punya pip sebanyak nilainya; As dan J/Q/K tanpa pip", () => {
    for (let rank = 1; rank <= 9; rank++) expect(pipsFor(rank)).toHaveLength(rank + 1);
    for (const rank of [0, 10, 11, 12]) expect(pipsFor(rank)).toHaveLength(0);
  });
  it("semua pip di dalam kartu 100 × 140 dan tidak ada yang bertumpuk", () => {
    for (let rank = 1; rank <= 9; rank++) {
      const pips = pipsFor(rank);
      for (const [x, y] of pips) {
        expect(x).toBeGreaterThanOrEqual(20);
        expect(x).toBeLessThanOrEqual(80);
        expect(y).toBeGreaterThanOrEqual(25);
        expect(y).toBeLessThanOrEqual(115);
      }
      expect(new Set(pips.map(([x, y]) => `${x},${y}`)).size).toBe(pips.length);
    }
  });
});

describe("pilihan kartu penjaga (klik + Enter)", () => {
  const none = new Set<number>();
  it("klik menambah sampai dua kartu", () => {
    expect(toggleSlot([], 12, none)).toEqual([12]);
    expect(toggleSlot([12], 37, none)).toEqual([12, 37]);
  });
  it("sudah dua lalu klik kartu lain: kartu pertama tetap, kartu kedua diganti", () => {
    expect(toggleSlot([12, 37], 5, none)).toEqual([12, 5]);
    expect(toggleSlot([12, 5], 40, none)).toEqual([12, 40]);
  });
  it("klik kartu yang sudah terpilih membatalkannya (cara mengganti kartu pertama)", () => {
    expect(toggleSlot([12, 37], 12, none)).toEqual([37]);
    expect(toggleSlot([37], 5, none)).toEqual([37, 5]);
    expect(toggleSlot([12, 37], 37, none)).toEqual([12]);
  });
  it("kartu terpasang dan nomor tidak sah diabaikan; masukan tidak diubah", () => {
    const sel = [12];
    expect(toggleSlot(sel, 3, new Set([3]))).toEqual([12]);
    for (const bad of [0, 53, -1, 1.5, Number.NaN]) expect(toggleSlot(sel, bad, none)).toEqual([12]);
    expect(sel).toEqual([12]);
  });
  it("selectedPair: hanya bila tepat dua kartu berbeda yang belum terpasang", () => {
    expect(selectedPair([12, 37], none)).toEqual([12, 37]);
    expect(selectedPair([12], none)).toBeNull();
    expect(selectedPair([], none)).toBeNull();
    expect(selectedPair([12, 12], none)).toBeNull();
    expect(selectedPair([12, 37], new Set([37]))).toBeNull();
    expect(selectedPair([0, 37], none)).toBeNull();
  });
});

describe("jam ronde", () => {
  it("sisa waktu mengikuti jam server, bukan jam klien", () => {
    const endsAt = "2026-12-01T10:01:00.000Z";
    const serverNow = Date.parse("2026-12-01T10:00:00.000Z");
    // klien mengambil data pada jam lokal 5.000, sekarang jam lokal 15.000 → 10 detik berlalu
    expect(remainingMs(endsAt, serverNow, 5_000, 15_000)).toBe(50_000);
  });
  it("tidak negatif dan null bila tanpa batas waktu", () => {
    expect(remainingMs("2026-12-01T10:00:00.000Z", Date.parse("2026-12-01T10:05:00.000Z"), 0, 0)).toBe(0);
    expect(remainingMs(null, 0, 0, 0)).toBeNull();
    expect(remainingMs("bukan-tanggal", 0, 0, 0)).toBeNull();
  });
  it("formatClock membulatkan ke atas ke detik penuh", () => {
    expect(formatClock(65_000)).toBe("01:05");
    expect(formatClock(59_001)).toBe("01:00");
    expect(formatClock(1)).toBe("00:01");
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(-5)).toBe("00:00");
    expect(formatClock(3_600_000)).toBe("60:00");
  });
});
