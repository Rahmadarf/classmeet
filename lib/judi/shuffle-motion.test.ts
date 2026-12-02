import { describe, expect, it } from "vitest";
import { burstKeyframes, jitterOf, loopKeyframes, waveDelay } from "./shuffle-motion";

describe("gerak kartu", () => {
  for (const [name, fn] of [
    ["burst", burstKeyframes],
    ["loop", loopKeyframes],
  ] as const) {
    it(`${name}: semua larik sama panjang, mulai dan berakhir di posisi grid`, () => {
      for (let i = 0; i < 52; i++) {
        const k = fn(i, 300 - i * 10, -120 + i);
        expect(k.x.length).toBe(k.times.length);
        expect(k.y.length).toBe(k.times.length);
        expect(k.rotate.length).toBe(k.times.length);
        expect([k.x[0], k.y[0], k.rotate[0]]).toEqual([0, 0, 0]);
        expect([k.x.at(-1), k.y.at(-1), k.rotate.at(-1)]).toEqual([0, 0, 0]);
      }
    });
    it(`${name}: times naik dari 0 ke 1`, () => {
      const t = fn(5, 100, 100).times;
      expect(t[0]).toBe(0);
      expect(t.at(-1)).toBe(1);
      for (let n = 1; n < t.length; n++) expect(t[n]).toBeGreaterThan(t[n - 1]);
    });
  }
  it("loop: kumpul di tengah lalu terbelah dua tumpukan berlawanan arah", () => {
    const a = loopKeyframes(0, 200, 50); // tumpukan kiri
    const b = loopKeyframes(30, 200, 50); // tumpukan kanan
    expect(a.x[1]).toBe(200);
    expect(b.x[1]).toBe(200);
    expect(a.x[2]).toBeLessThan(b.x[2]);
  });
  it("jeda gelombang dan getar deterministik dan terbatas", () => {
    expect(waveDelay(0)).toBe(0);
    expect(waveDelay(13)).toBe(0);
    expect(waveDelay(12)).toBeCloseTo(0.18);
    for (let i = 0; i < 52; i++) expect(Math.abs(jitterOf(i))).toBeLessThanOrEqual(5);
  });
});
