import { describe, expect, it } from "vitest";
import { MAX_PART_CHARS, normalizeForSpeech, speechParts, splitSentences, terbilang } from "./prepare";

describe("terbilang", () => {
  it.each([
    [0, "nol"],
    [11, "sebelas"],
    [15, "lima belas"],
    [100, "seratus"],
    [1000, "seribu"],
    [1250000, "satu juta dua ratus lima puluh ribu"],
    [2025, "dua ribu dua puluh lima"],
  ])("%i → %s", (n, kata) => expect(terbilang(n)).toBe(kata));
});

describe("normalizeForSpeech", () => {
  it("rupiah, persen, desimal", () => {
    expect(normalizeForSpeech("Rp 1.250.000")).toBe("satu juta dua ratus lima puluh ribu rupiah");
    expect(normalizeForSpeech("naik 12,5%")).toBe("naik dua belas koma lima persen");
  });
  it("singkatan dan kutip", () => {
    expect(normalizeForSpeech('Harga "BBM" naik pukul 10 WIB')).toBe("Harga B B M naik pukul sepuluh W I B");
  });
});

describe("splitSentences", () => {
  it("memecah di batas kalimat dan menghormati batas panjang", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Kalimat nomor ${i} berisi kata-kata biasa saja.`).join(
      " ",
    );
    const parts = splitSentences(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_PART_CHARS);
    expect(parts.join(" ")).toBe(text);
  });
});

describe("speechParts", () => {
  it("bagian pertama = pembuka + judul, lalu per paragraf", () => {
    const parts = speechParts("Harga Naik", "Paragraf satu.\n\nParagraf dua");
    expect(parts).toEqual(["Berita terbaru. Harga Naik.", "Paragraf satu.", "Paragraf dua."]);
  });
  it("kosong bila judul dan isi kosong", () => {
    expect(speechParts("", "")).toEqual([]);
  });
});
