import { describe, expect, it } from "vitest";
import {
  baseBps,
  bidProblem,
  configProblem,
  formatPercent,
  payoutFor,
  pctBps,
  percentTable,
  roundTotals,
  withCorrectDelta,
  type JudiRound,
} from "./view";

// Contoh dari rancangan: target 5, kenaikan 10%/benar, batas atas 300%.
const C = { targetBenar: 5, stepBps: 1000, maxBps: 30_000 };

describe("pctBps", () => {
  it("0 benar kembali 50%, naik 10% per benar", () => {
    expect(baseBps(5, 1000)).toBe(5000);
    expect(pctBps(0, C.targetBenar, C.stepBps, C.maxBps)).toBe(5000);
    expect(pctBps(3, C.targetBenar, C.stepBps, C.maxBps)).toBe(8000);
  });
  it("tepat target = 100%, di atas target lebih dari 100%", () => {
    expect(pctBps(5, C.targetBenar, C.stepBps, C.maxBps)).toBe(10_000);
    expect(pctBps(6, C.targetBenar, C.stepBps, C.maxBps)).toBe(11_000);
    expect(pctBps(8, C.targetBenar, C.stepBps, C.maxBps)).toBe(13_000);
  });
  it("dibatasi batas atas dan tak pernah negatif", () => {
    expect(pctBps(99, C.targetBenar, C.stepBps, C.maxBps)).toBe(30_000);
    expect(pctBps(-4, C.targetBenar, C.stepBps, C.maxBps)).toBe(5000);
    expect(baseBps(20, 1000)).toBe(0);
  });
});

describe("payoutFor", () => {
  it("bid 100rb: 0 benar 50rb, target 100rb, 6 benar 110rb", () => {
    expect(payoutFor(100_000, 5000)).toBe(50_000);
    expect(payoutFor(100_000, 10_000)).toBe(100_000);
    expect(payoutFor(100_000, 11_000)).toBe(110_000);
  });
  it("membulatkan ke bawah", () => {
    expect(payoutFor(10_001, 5000)).toBe(5000);
  });
  it("aman untuk bid dan persen besar", () => {
    expect(payoutFor(1_000_000_000_000, 1_000_000)).toBe(100_000_000_000_000);
  });
});

describe("formatPercent", () => {
  it("bulat, desimal, dan ratusan", () => {
    expect(formatPercent(5000)).toBe("50%");
    expect(formatPercent(12_500)).toBe("125%");
    expect(formatPercent(1250)).toBe("12,5%");
    expect(formatPercent(1)).toBe("0,01%");
  });
});

describe("percentTable", () => {
  it("memuat 0..target+3 dan menandai balik modal", () => {
    const rows = percentTable(C);
    expect(rows[0]).toEqual({ correct: 0, pctBps: 5000, breakEven: false });
    expect(rows.find((r) => r.breakEven)).toEqual({ correct: 5, pctBps: 10_000, breakEven: true });
    expect(rows.at(-1)?.correct).toBe(8);
  });
  it("berhenti di batas atas", () => {
    const rows = percentTable({ targetBenar: 2, stepBps: 5000, maxBps: 15_000 });
    expect(rows.map((r) => r.pctBps)).toEqual([0, 5000, 10_000, 15_000]);
  });
});

describe("configProblem", () => {
  const ok = { ...C, minBid: 10_000, maxBid: 500_000 };
  it("sah", () => expect(configProblem(ok)).toBeNull());
  it("target × kenaikan di atas 100%", () => expect(configProblem({ ...ok, targetBenar: 11 })).toMatch(/melebihi 100%/));
  it("batas atas di bawah 100%", () => expect(configProblem({ ...ok, maxBps: 9000 })).toMatch(/Batas atas/));
  it("bid maks di bawah bid min", () => expect(configProblem({ ...ok, maxBid: 5000 })).toMatch(/Bid maksimal/));
  it("bukan angka bulat", () => expect(configProblem({ ...ok, minBid: Number.NaN })).toMatch(/angka bulat/));
});

describe("bidProblem", () => {
  const lim = { minBid: 10_000, maxBid: 500_000 };
  it("kosong atau 0 belum dianggap galat", () => {
    expect(bidProblem(null, 100, lim)).toBeNull();
    expect(bidProblem(0, 100, lim)).toBeNull();
  });
  it("memeriksa batas dan saldo", () => {
    expect(bidProblem(5000, 1_000_000, lim)).toMatch(/minimal/);
    expect(bidProblem(600_000, 1_000_000, lim)).toMatch(/maksimal/);
    expect(bidProblem(100_000, 50_000, lim)).toMatch(/Saldo/);
    expect(bidProblem(100_000, 100_000, lim)).toBeNull();
  });
});

const round = (): JudiRound => ({
  id: "r1",
  postId: "p1",
  status: "running",
  targetBenar: 5,
  stepBps: 1000,
  maxBps: 30_000,
  minBid: 10_000,
  maxBid: 500_000,
  note: null,
  createdAt: "",
  startedAt: "",
  settledAt: null,
  entries: [
    { teamId: "a", teamName: "A", amount: 100_000, correctCount: 0, pctBps: 5000, payout: 50_000, status: "active" },
    { teamId: "b", teamName: "B", amount: 50_000, correctCount: 5, pctBps: 10_000, payout: 50_000, status: "active" },
  ],
});

describe("withCorrectDelta", () => {
  it("menambah benar dan menghitung ulang proyeksi", () => {
    const r = withCorrectDelta(round(), "b", 1);
    expect(r.entries[1]).toMatchObject({ correctCount: 6, pctBps: 11_000, payout: 55_000 });
    expect(r.entries[0].correctCount).toBe(0);
  });
  it("tidak turun di bawah 0", () => {
    expect(withCorrectDelta(round(), "a", -1).entries[0]).toMatchObject({ correctCount: 0, payout: 50_000 });
  });
});

describe("roundTotals", () => {
  it("menjumlah bid dan hasil", () => {
    expect(roundTotals(round().entries)).toEqual({ teams: 2, totalBid: 150_000, totalPayout: 100_000 });
  });
});
