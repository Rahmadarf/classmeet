import { describe, expect, it } from "vitest";
import { isPair } from "./cards";
import { PREVIEW_STATES, buildPreviewDisplay, pairsOf, sampleDeck } from "./preview";

describe("susunan contoh", () => {
  it("52 kartu unik dan 26 pasangan yang benar-benar berpasangan", () => {
    const deck = sampleDeck();
    expect(new Set(deck).size).toBe(52);
    const pairs = pairsOf(deck);
    expect(pairs).toHaveLength(26);
    for (const [a, b] of pairs) expect(isPair(deck[a - 1], deck[b - 1])).toBe(true);
  });
});

describe("pratinjau layar", () => {
  const faces = (s: (typeof PREVIEW_STATES)[number]) =>
    buildPreviewDisplay(s).slots.filter((x) => x.card !== null).length;
  it("selalu 52 slot", () => {
    for (const s of PREVIEW_STATES) expect(buildPreviewDisplay(s).slots).toHaveLength(52);
  });
  it("kartu tertutup tidak membocorkan wajah (diam, lobi, berjalan)", () => {
    expect(faces("idle")).toBe(0);
    expect(faces("lobby")).toBe(0);
  });
  it("berjalan: hanya kartu terpasang yang terlihat (5 pasangan = 10 wajah)", () => {
    const d = buildPreviewDisplay("running");
    expect(faces("running")).toBe(10);
    expect(d.slots.filter((s) => s.matched)).toHaveLength(10);
    expect(d.slots.filter((s) => s.card !== null).every((s) => s.matched)).toBe(true);
  });
  it("tebakan salah membuka tepat dua kartu tambahan; tebakan benar menambah dua kartu terpasang", () => {
    expect(faces("pick")).toBe(12);
    expect(buildPreviewDisplay("pick").pick?.isPair).toBe(false);
    expect(faces("pick-pair")).toBe(12);
    expect(buildPreviewDisplay("pick-pair").slots.filter((s) => s.matched)).toHaveLength(12);
  });
  it("menghafal, waktu habis, dan selesai membuka semua kartu", () => {
    expect(faces("memorize")).toBe(52);
    expect(faces("timeup")).toBe(52);
    expect(faces("ended")).toBe(52);
  });
  it("jam: hanya saat berjalan; waktu habis menandai timeUp", () => {
    expect(buildPreviewDisplay("running").endsAt).not.toBeNull();
    expect(buildPreviewDisplay("lobby").endsAt).toBeNull();
    expect(buildPreviewDisplay("ended").endsAt).toBeNull();
    expect(buildPreviewDisplay("timeup").timeUp).toBe(true);
  });
});
