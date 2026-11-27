import { describe, expect, it } from "vitest";
import {
  challengeCounts,
  detailCsv,
  filterChallenges,
  formatClock,
  groupByPhase,
  hintConfirmText,
  isAllowedAttachmentUrl,
  leaderboardCsv,
  liveRemaining,
  livePhaseRemaining,
  outcomeMessage,
  type AdminResults,
  type ChallengeItem,
  type CtfClock,
} from "./view";

const clock = (over: Partial<CtfClock> = {}): CtfClock => ({
  state: "open",
  rawState: "open",
  elapsedSec: 600,
  totalSec: 10800,
  remainingSec: 10200,
  serverNowMs: 0,
  phase: { id: 1, name: "Warm-up", hintsFree: true, endsInSec: 1200 },
  phases: [],
  me: null,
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
  solvedAt: null,
  pointsAwarded: null,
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
    expect(outcomeMessage({ result: "correct", pointsAwarded: 290, hintPenalty: 10 })).toContain("290");
    expect(outcomeMessage({ result: "correct", pointsAwarded: 100, hintPenalty: 0 })).toBe("Benar! +100 poin.");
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
    solves: [{ teamId: "a", team: "Tim, Satu", challengeId: "c", challenge: "Sandi", pointsAwarded: 290, hintPenalty: 10, solvedAt: "t" }],
    adjustments: [{ id: 1, teamId: "a", team: "Tim, Satu", delta: -50, reason: "aturan; hint", createdAt: "t2" }],
  };
  it("peringkat: sel dengan koma/kutip di-escape", () => {
    expect(leaderboardCsv(r)).toBe(
      'peringkat,tim,skor,solved,skor_terakhir_pada\n1,"Tim, Satu",390,2,2026-11-27T01:00:00Z\n2,"Tim ""Dua""",100,1,\n',
    );
  });
  it("rincian memuat solve dan koreksi", () => {
    const lines = detailCsv(r).trimEnd().split("\n");
    expect(lines[0]).toBe("tipe,tim,challenge,poin,penalti_hint,waktu,alasan");
    expect(lines[1]).toBe('solve,"Tim, Satu",Sandi,290,10,t,');
    expect(lines[2]).toBe('koreksi,"Tim, Satu",,-50,,t2,"aturan; hint"');
  });
});
