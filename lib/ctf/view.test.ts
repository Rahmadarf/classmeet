import { describe, expect, it } from "vitest";
import {
  activityLine,
  challengeCounts,
  DEFAULT_SCORING,
  detailCsv,
  dynamicPoints,
  filterChallenges,
  firstBloodBonus,
  formatClock,
  groupByPhase,
  hintConfirmText,
  shortFlags,
  isAllowedAttachmentUrl,
  layoutMap,
  leaderboardCsv,
  liveRemaining,
  livePhaseRemaining,
  lockMessage,
  outcomeMessage,
  type AdminResults,
  type ChallengeItem,
  type CtfClock,
} from "./view";

const clock = (over: Partial<CtfClock> = {}): CtfClock => ({
  state: "open",
  rawState: "open",
  startedAt: null,
  elapsedSec: 600,
  totalSec: 10800,
  remainingSec: 10200,
  serverNowMs: 0,
  phase: { id: 1, name: "Warm-up", hintsFree: true, endsInSec: 1200 },
  phases: [],
  me: null,
  frozen: false,
  frozenAt: null,
  scoring: DEFAULT_SCORING,
  ...over,
});

const item = (over: Partial<ChallengeItem>): ChallengeItem => ({
  id: "x",
  title: "T",
  category: "logic",
  difficulty: "easy",
  points: 100,
  kind: "text",
  phaseId: 1,
  phaseName: "Warm-up",
  status: "available",
  lockReason: null,
  solvedAt: null,
  pointsAwarded: null,
  solveCount: 0,
  pointsNow: 100,
  requires: [],
  hintsTotal: 0,
  hintsUnlocked: 0,
  ...over,
});

describe("formatClock", () => {
  it("m:ss di bawah satu jam, h:mm:ss sesudahnya", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(3600)).toBe("1:00:00");
    expect(formatClock(10800)).toBe("3:00:00");
    expect(formatClock(3725)).toBe("1:02:05");
  });
  it("tidak pernah negatif", () => {
    expect(formatClock(-5)).toBe("0:00");
  });
});

describe("liveRemaining", () => {
  it("berjalan hanya saat open", () => {
    expect(liveRemaining(clock(), 30)).toBe(10170);
    expect(liveRemaining(clock({ state: "paused" }), 30)).toBe(10200);
    expect(liveRemaining(clock({ state: "finished", remainingSec: 0 }), 30)).toBe(0);
  });
  it("berhenti di nol dan mengabaikan waktu mundur", () => {
    expect(liveRemaining(clock({ remainingSec: 10 }), 99)).toBe(0);
    expect(liveRemaining(clock(), -5)).toBe(10200);
  });
  it("sisa fase mengikuti aturan yang sama", () => {
    expect(livePhaseRemaining(clock(), 100)).toBe(1100);
    expect(livePhaseRemaining(clock({ state: "paused" }), 100)).toBe(1200);
    expect(livePhaseRemaining(clock({ phase: null }), 100)).toBeNull();
  });
});

describe("filter dan pengelompokan", () => {
  const items = [
    item({ id: "1", category: "logic", difficulty: "easy", status: "solved" }),
    item({ id: "2", category: "crypto", difficulty: "medium", status: "available", phaseName: "Main Challenge" }),
    item({ id: "3", category: "crypto", difficulty: "hard", status: "locked", phaseName: "Main Challenge" }),
    item({ id: "4", phaseName: null }),
  ];
  it("menyaring per kategori, kesulitan, dan status", () => {
    expect(filterChallenges(items, { category: "crypto" }).map((c) => c.id)).toEqual(["2", "3"]);
    expect(filterChallenges(items, { difficulty: "hard" }).map((c) => c.id)).toEqual(["3"]);
    expect(filterChallenges(items, { status: "solved" }).map((c) => c.id)).toEqual(["1"]);
    expect(filterChallenges(items, { category: "all", difficulty: "all", status: "all" })).toHaveLength(4);
  });
  it("mengelompokkan menurut fase dengan urutan server dipertahankan", () => {
    expect(groupByPhase(items).map((g) => [g.phase, g.items.length])).toEqual([
      ["Warm-up", 1],
      ["Main Challenge", 2],
      ["Lainnya", 1],
    ]);
  });
  it("menghitung ringkasan", () => {
    expect(challengeCounts(items)).toEqual({ total: 4, solved: 1, available: 2, locked: 1 });
  });
});

describe("pesan", () => {
  it("hasil submit tidak membocorkan jawaban", () => {
    expect(outcomeMessage({ result: "incorrect", attempts: 3 })).toBe("Belum tepat. Coba lagi.");
    const base = { result: "correct", bonusPoints: 0, firstBlood: false, solveRank: 2 } as const;
    expect(outcomeMessage({ ...base, pointsAwarded: 290, hintPenalty: 10 })).toContain("290");
    expect(outcomeMessage({ ...base, pointsAwarded: 100, hintPenalty: 0 })).toBe("Benar! +100 poin.");
    expect(outcomeMessage({ ...base, pointsAwarded: 110, hintPenalty: 10 })).toBe("Benar! +110 poin (sudah dikurangi 10 untuk hint).");
    expect(outcomeMessage({ ...base, pointsAwarded: 120, hintPenalty: 0, bonusPoints: 20, firstBlood: true, solveRank: 1 })).toBe(
      "FIRST BLOOD! +120 poin (termasuk bonus 20).",
    );
    expect(outcomeMessage({ result: "already_solved" })).toContain("sudah");
  });
  it("konfirmasi hint menyebut konsekuensi poin", () => {
    expect(hintConfirmText(2, 20)).toContain("20");
    expect(hintConfirmText(1, 0)).toContain("gratis");
  });
});

describe("lampiran", () => {
  it("hanya /ctf/... atau https", () => {
    expect(isAllowedAttachmentUrl("/ctf/soal-1.png")).toBe(true);
    expect(isAllowedAttachmentUrl("https://example.com/a.png")).toBe(true);
    expect(isAllowedAttachmentUrl("http://example.com/a.png")).toBe(false);
    expect(isAllowedAttachmentUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedAttachmentUrl("/etc/passwd")).toBe(false);
    expect(isAllowedAttachmentUrl("/ctf/a b.png")).toBe(false);
  });
});

describe("CSV hasil", () => {
  const r: AdminResults = {
    leaderboard: [
      { rank: 1, teamId: "a", name: "Tim, Satu", score: 390, solved: 2, lastAt: "2026-11-27T01:00:00Z" },
      { rank: 2, teamId: "b", name: 'Tim "Dua"', score: 100, solved: 1, lastAt: null },
    ],
    solves: [
      { teamId: "a", team: "Tim, Satu", challengeId: "c", challenge: "Sandi", pointsAwarded: 350, hintPenalty: 10, solveRank: 1, bonusPoints: 60, baseAwarded: 300, solvedAt: "t" },
      { teamId: "b", team: "Tim \"Dua\"", challengeId: "c", challenge: "Sandi", pointsAwarded: 276, hintPenalty: 0, solveRank: 2, bonusPoints: 0, baseAwarded: 276, solvedAt: "t3" },
      { teamId: "b", team: "Tim \"Dua\"", challengeId: "d", challenge: "Lama", pointsAwarded: 100, hintPenalty: 0, solveRank: null, bonusPoints: 0, baseAwarded: null, solvedAt: "t4" },
    ],
    adjustments: [{ id: 1, teamId: "a", team: "Tim, Satu", delta: -50, reason: "aturan; hint", createdAt: "t2" }],
  };
  it("peringkat: sel dengan koma/kutip di-escape", () => {
    expect(leaderboardCsv(r)).toBe(
      'peringkat,tim,skor,solved,skor_terakhir_pada\n1,"Tim, Satu",390,2,2026-11-27T01:00:00Z\n2,"Tim ""Dua""",100,1,\n',
    );
  });
  it("rincian memuat solve dan koreksi", () => {
    const lines = detailCsv(r).trimEnd().split("\n");
    expect(lines[0]).toBe("tipe,tim,challenge,poin,penalti_hint,waktu,alasan,urutan_solve,first_blood,bonus");
    expect(lines[1]).toBe(`solve,"Tim, Satu",Sandi,350,10,t,,1,ya,60`);
    expect(lines[2]).toBe(`solve,"Tim ""Dua""",Sandi,276,0,t3,,2,,`);
    expect(lines[3]).toBe(`solve,"Tim ""Dua""",Lama,100,0,t4,,,,`);
    expect(lines[4]).toBe(`koreksi,"Tim, Satu",,-50,,t2,"aturan; hint",,,`);
  });
});

describe("skor dinamis", () => {
  it("turun 8% per solve sebelumnya dengan lantai 50%, dibulatkan ke atas pada .5", () => {
    expect(dynamicPoints(100, "easy", 0)).toBe(100);
    expect(dynamicPoints(100, "easy", 1)).toBe(92);
    expect(dynamicPoints(100, "easy", 2)).toBe(84);
    expect(dynamicPoints(300, "medium", 1)).toBe(276);
    expect(dynamicPoints(300, "medium", 6)).toBe(156);
    expect(dynamicPoints(300, "medium", 7)).toBe(150);
    expect(dynamicPoints(300, "medium", 50)).toBe(150);
    expect(dynamicPoints(25, "easy", 6)).toBe(13); // 12,5 dibulatkan ke atas, sama dengan database
  });
  it("final tidak turun, dan parameter bisa diubah", () => {
    expect(dynamicPoints(1000, "final", 9)).toBe(1000);
    expect(dynamicPoints(100, "easy", 2, { decayPct: 10, floorPct: 40, firstBloodPct: 0 })).toBe(80);
    expect(dynamicPoints(100, "easy", 9, { decayPct: 0, floorPct: 0, firstBloodPct: 0 })).toBe(100);
  });
  it("bonus First Blood dari poin dasar", () => {
    expect(firstBloodBonus(100)).toBe(20);
    expect(firstBloodBonus(300)).toBe(60);
    expect(firstBloodBonus(100, { ...DEFAULT_SCORING, firstBloodPct: 0 })).toBe(0);
  });
});

describe("soal berantai", () => {
  const link = (id: string, solved = false) => ({ id, title: `Judul ${id}`, solved });
  const items = [
    item({ id: "a" }),
    item({ id: "b", requires: [link("a")] }),
    item({ id: "c", requires: [link("a")] }),
    item({ id: "d", requires: [link("b"), link("c")] }),
    item({ id: "lepas" }),
  ];
  it("kolom = kedalaman rantai terpanjang; yang tak terhubung tidak digambar", () => {
    const m = layoutMap(items);
    expect(m.nodes.map((n) => [n.id, n.col, n.row])).toEqual([
      ["a", 0, 0],
      ["b", 1, 0],
      ["c", 1, 1],
      ["d", 2, 0],
    ]);
    expect(m.cols).toBe(3);
    expect(m.rows).toBe(2);
    expect(m.edges).toEqual([
      { from: "a", to: "b" },
      { from: "a", to: "c" },
      { from: "b", to: "d" },
      { from: "c", to: "d" },
    ]);
    expect(m.standalone.map((i) => i.id)).toEqual(["lepas"]);
  });
  it("tanpa rantai: peta kosong", () => {
    const m = layoutMap([item({ id: "x" }), item({ id: "y" })]);
    expect(m.nodes).toEqual([]);
    expect(m.cols).toBe(0);
    expect(m.standalone).toHaveLength(2);
  });
  it("prasyarat yang tidak ada di daftar diabaikan, dan siklus tidak membuat rekursi tanpa akhir", () => {
    expect(layoutMap([item({ id: "z", requires: [link("hilang")] })]).nodes).toEqual([]);
    const loop = layoutMap([item({ id: "p", requires: [link("q")] }), item({ id: "q", requires: [link("p")] })]);
    expect(loop.nodes).toHaveLength(2);
  });
  it("pesan terkunci menyebut prasyarat yang belum selesai", () => {
    expect(lockMessage({ lockReason: "chain", requires: [link("a", true), link("b")] })).toBe("Selesaikan dulu: Judul b");
    expect(lockMessage({ lockReason: "both", requires: [link("b")] })).toContain("tunggu fasenya");
    expect(lockMessage({ lockReason: "phase", requires: [] })).toContain("fasenya");
  });
  it("baris feed", () => {
    expect(activityLine({ team: "Tim 3", challenge: "Kode Biner", pointsAwarded: 120, firstBlood: true })).toBe(`Tim 3 FIRST BLOOD "Kode Biner" (+120)`);
    expect(activityLine({ team: "Tim 3", challenge: "Kode Biner", pointsAwarded: 92, firstBlood: false })).toBe(`Tim 3 menembus "Kode Biner" (+92)`);
  });
});

describe("shortFlags", () => {
  it("menandai jawaban pendek, mengabaikan pembungkus FLAG{}", () => {
    expect(shortFlags(["598", "FLAG{62}", "FLAG{GERBANG_TERBUKA}", "panjang sekali"])).toEqual(["598", "FLAG{62}"]);
    expect(shortFlags(["abcdef"])).toEqual([]);
  });
});
