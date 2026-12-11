import { describe, expect, it } from "vitest";
import { PREWARN_MS, shouldPrewarn, shouldStartRing, shouldStopRing, wantsWakeLock } from "./alarm";

const base = { prev: "running" as const, phase: "judging" as const, hasTimer: true, visible: true, roundId: "r1", ringedRound: null };

describe("shouldStartRing", () => {
  it("berdering saat berpindah dari berjalan ke penentuan juara pada ronde bertimer dan halaman terlihat", () => {
    expect(shouldStartRing(base)).toBe(true);
  });
  it("tidak berdering bila halaman di latar, tanpa timer, bukan perpindahan, atau ronde ini sudah berdering", () => {
    expect(shouldStartRing({ ...base, visible: false })).toBe(false);
    expect(shouldStartRing({ ...base, hasTimer: false })).toBe(false);
    expect(shouldStartRing({ ...base, prev: "lobby" })).toBe(false);
    expect(shouldStartRing({ ...base, prev: null })).toBe(false); // halaman baru dibuka sesudah waktu habis
    expect(shouldStartRing({ ...base, phase: "claiming" })).toBe(false);
    expect(shouldStartRing({ ...base, ringedRound: "r1" })).toBe(false);
    expect(shouldStartRing({ ...base, roundId: null })).toBe(false);
  });
  it("ronde berbeda boleh berdering lagi", () => {
    expect(shouldStartRing({ ...base, roundId: "r2", ringedRound: "r1" })).toBe(true);
  });
});

describe("shouldStopRing", () => {
  it("berhenti saat fase bukan penentuan juara atau juara pertama sudah ada", () => {
    expect(shouldStopRing({ phase: "judging", placed: 0 })).toBe(false);
    expect(shouldStopRing({ phase: "judging", placed: 1 })).toBe(true);
    expect(shouldStopRing({ phase: "claiming", placed: 0 })).toBe(true);
    expect(shouldStopRing({ phase: "lobby", placed: 0 })).toBe(true);
  });
});

describe("shouldPrewarn", () => {
  const a = { remainingMs: 45_000, durationSec: 300, roundId: "r1", warnedRound: null };
  it("sekali di sisa 1 menit untuk ronde >= 3 menit", () => {
    expect(shouldPrewarn(a)).toBe(true);
    expect(shouldPrewarn({ ...a, remainingMs: PREWARN_MS })).toBe(true);
    expect(shouldPrewarn({ ...a, remainingMs: PREWARN_MS + 1 })).toBe(false);
    expect(shouldPrewarn({ ...a, remainingMs: 0 })).toBe(false);
    expect(shouldPrewarn({ ...a, remainingMs: null })).toBe(false);
  });
  it("tidak untuk ronde pendek, tanpa timer, atau yang sudah berbunyi", () => {
    expect(shouldPrewarn({ ...a, durationSec: 120 })).toBe(false);
    expect(shouldPrewarn({ ...a, durationSec: 179 })).toBe(false);
    expect(shouldPrewarn({ ...a, durationSec: 180 })).toBe(true);
    expect(shouldPrewarn({ ...a, durationSec: null })).toBe(false);
    expect(shouldPrewarn({ ...a, warnedRound: "r1" })).toBe(false);
  });
});

describe("wantsWakeLock", () => {
  it("layar dijaga saat berjalan dan sampai juara pertama ditetapkan", () => {
    expect(wantsWakeLock({ phase: "running", placed: 0 })).toBe(true);
    expect(wantsWakeLock({ phase: "judging", placed: 0 })).toBe(true);
    expect(wantsWakeLock({ phase: "judging", placed: 1 })).toBe(false);
    expect(wantsWakeLock({ phase: "lobby", placed: 0 })).toBe(false);
    expect(wantsWakeLock({ phase: "claiming", placed: 2 })).toBe(false);
  });
});
