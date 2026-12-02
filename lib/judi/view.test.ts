import { describe, expect, it } from "vitest";
import {
  baseBps,
  bidProblem,
  configProblem,
  formatPercent,
  isAttract,
  isMemorizing,
  isNewShuffle,
  payoutFor,
  pctBps,
  pendingClaims,
  percentTable,
  roundTotals,
  unclaimedTotal,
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
  it("mode kartu: target maksimal 26 pasangan", () => {
    const big = { ...ok, targetBenar: 30, stepBps: 300 };
    expect(configProblem({ ...big, mode: "cards" })).toMatch(/maksimal 26/);
    expect(configProblem({ ...big, mode: "manual" })).toBeNull();
    expect(configProblem({ ...ok, targetBenar: 26, stepBps: 300, mode: "cards" })).toBeNull();
  });
  it("maksimal pemain 1 sampai 52 dan waktu mengingat 5 sampai 600 detik", () => {
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 0 })).toMatch(/Maksimal pemain/);
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 53 })).toMatch(/Maksimal pemain/);
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 4, memorizeSec: 4 })).toMatch(/Waktu mengingat/);
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 4, memorizeSec: 601 })).toMatch(/Waktu mengingat/);
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 4, memorizeSec: 30 })).toBeNull();
    expect(configProblem({ ...ok, mode: "cards", maxPlayers: 2.5 })).toMatch(/angka bulat/);
  });
  it("durasi ronde kartu 10 sampai 3600 detik", () => {
    expect(configProblem({ ...ok, mode: "cards", cardDurationSec: 9 })).toMatch(/Durasi/);
    expect(configProblem({ ...ok, mode: "cards", cardDurationSec: 3601 })).toMatch(/Durasi/);
    expect(configProblem({ ...ok, mode: "cards", cardDurationSec: 300 })).toBeNull();
    expect(configProblem({ ...ok, mode: "cards", cardDurationSec: 30.5 })).toMatch(/angka bulat/);
  });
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
  mode: "manual",
  durationSec: null,
  endsAt: null,
  cardsOpen: false,
  shuffleSeq: 0,
  cardsReady: false,
  memorizeSec: 30,
  memorizeEndsAt: null,
  memorizeDone: false,
  maxPlayers: 4,
  firstTeamId: null,
  turnTeamId: null,
  matched: [],
  entries: [
    { teamId: "a", teamName: "A", amount: 100_000, correctCount: 0, pctBps: 5000, payout: 50_000, status: "active", claimedAt: null },
    { teamId: "b", teamName: "B", amount: 50_000, correctCount: 5, pctBps: 10_000, payout: 50_000, status: "active", claimedAt: null },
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

describe("pencairan", () => {
  it("pendingClaims: hanya entri ronde selesai yang belum diambil", () => {
    const r = round();
    expect(pendingClaims(r)).toEqual([]); // ronde berjalan
    expect(pendingClaims(null)).toEqual([]);
    const settled: JudiRound = {
      ...r,
      status: "settled",
      entries: [
        { ...r.entries[0], status: "settled", claimedAt: null },
        { ...r.entries[1], status: "settled", claimedAt: "2026-12-01T10:00:00Z" },
      ],
    };
    expect(pendingClaims(settled).map((e) => e.teamId)).toEqual(["a"]);
  });
  it("unclaimedTotal menjumlah hasil", () => {
    expect(unclaimedTotal([{ payout: 70_000 }, { payout: 30_000 }])).toBe(100_000);
    expect(unclaimedTotal([])).toBe(0);
  });
});

describe("isNewShuffle", () => {
  it("seq naik di ronde yang sama = kocokan baru", () => {
    expect(isNewShuffle({ roundId: "a", shuffleSeq: 1 }, { roundId: "a", shuffleSeq: 2 })).toBe(true);
  });
  it("ronde baru yang langsung seq 1 tetap kocokan baru (seq tidak naik, ronde berganti)", () => {
    expect(isNewShuffle({ roundId: "a", shuffleSeq: 1 }, { roundId: "b", shuffleSeq: 1 })).toBe(true);
    expect(isNewShuffle({ roundId: "a", shuffleSeq: 3 }, { roundId: "b", shuffleSeq: 1 })).toBe(true);
  });
  it("bukan kocokan: tanpa perubahan, belum diacak, atau ronde baru di seq 0", () => {
    expect(isNewShuffle({ roundId: "a", shuffleSeq: 2 }, { roundId: "a", shuffleSeq: 2 })).toBe(false);
    expect(isNewShuffle({ roundId: "a", shuffleSeq: 2 }, { roundId: "b", shuffleSeq: 0 })).toBe(false);
    expect(isNewShuffle({ roundId: null, shuffleSeq: 0 }, { roundId: "a", shuffleSeq: 0 })).toBe(false);
  });
});

describe("isAttract (mode menunggu layar)", () => {
  it("tanpa ronde atau lobi kosong = menunggu", () => {
    expect(isAttract({ phase: "idle", teams: 0 })).toBe(true);
    expect(isAttract({ phase: "lobby", teams: 0 })).toBe(true);
  });
  it("tim sudah masuk, berjalan, atau selesai = bukan menunggu", () => {
    expect(isAttract({ phase: "lobby", teams: 1 })).toBe(false);
    expect(isAttract({ phase: "running", teams: 3 })).toBe(false);
    expect(isAttract({ phase: "ended", teams: 0 })).toBe(false);
  });
});

describe("isMemorizing (kartu menutup tepat saat Waktu Mengingat habis)", () => {
  const end = "2026-12-02T10:00:30.000Z";
  const serverNow = Date.parse("2026-12-02T10:00:00.000Z");
  it("terbuka selama belum lewat batas, menurut jam server", () => {
    expect(isMemorizing(end, serverNow, 1_000, 1_000)).toBe(true); // baru diambil: sisa 30 dtk
    expect(isMemorizing(end, serverNow, 1_000, 30_999)).toBe(true); // 29,999 dtk berlalu
    expect(isMemorizing(end, serverNow, 1_000, 31_000)).toBe(false); // tepat 30 dtk: tertutup
  });
  it("tanpa batas waktu atau batas rusak = tidak sedang mengingat", () => {
    expect(isMemorizing(null, serverNow, 0, 0)).toBe(false);
    expect(isMemorizing("bukan-tanggal", serverNow, 0, 0)).toBe(false);
  });
});
