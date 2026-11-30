import { describe, expect, it } from "vitest";
import {
  adjustScoreSchema,
  announcementSchema,
  ctfActionSchema,
  startPhaseSchema,
  phasesSchema,
  saveChallengeSchema,
  submitFlagSchema,
  unlockHintSchema,
} from "./ctf";

const id = "00000000-0000-4000-8000-000000000001";

describe("submitFlagSchema", () => {
  it("memangkas jawaban dan menolak kosong/terlalu panjang", () => {
    expect(submitFlagSchema.parse({ challengeId: id, answer: "  FLAG{A}  " }).answer).toBe("FLAG{A}");
    expect(submitFlagSchema.safeParse({ challengeId: id, answer: "   " }).success).toBe(false);
    expect(submitFlagSchema.safeParse({ challengeId: id, answer: "x".repeat(201) }).success).toBe(false);
    expect(submitFlagSchema.safeParse({ challengeId: "bukan-uuid", answer: "x" }).success).toBe(false);
  });
});

describe("unlockHintSchema dan ctfActionSchema", () => {
  it("level 1..5 dan aksi dikenal", () => {
    expect(unlockHintSchema.safeParse({ challengeId: id, level: 0 }).success).toBe(false);
    expect(unlockHintSchema.safeParse({ challengeId: id, level: 3 }).success).toBe(true);
    expect(ctfActionSchema.safeParse({ action: "pause" }).success).toBe(true);
    expect(ctfActionSchema.safeParse({ action: "reset" }).success).toBe(false);
  });
});

describe("startPhaseSchema", () => {
  it("id fase bilangan bulat positif", () => {
    expect(startPhaseSchema.safeParse({ phaseId: 2 }).success).toBe(true);
    expect(startPhaseSchema.safeParse({ phaseId: 0 }).success).toBe(false);
    expect(startPhaseSchema.safeParse({ phaseId: 1.5 }).success).toBe(false);
    expect(startPhaseSchema.safeParse({ phaseId: "2" }).success).toBe(false);
    expect(startPhaseSchema.safeParse({}).success).toBe(false);
  });
});

describe("adjustScoreSchema", () => {
  it("selisih bukan nol, alasan minimal 3 karakter", () => {
    expect(adjustScoreSchema.safeParse({ teamId: id, delta: -50, reason: "aturan hint" }).success).toBe(true);
    expect(adjustScoreSchema.safeParse({ teamId: id, delta: 0, reason: "aturan hint" }).success).toBe(false);
    expect(adjustScoreSchema.safeParse({ teamId: id, delta: 10, reason: "ab" }).success).toBe(false);
    expect(adjustScoreSchema.safeParse({ teamId: id, delta: 10.5, reason: "abc" }).success).toBe(false);
    expect(adjustScoreSchema.safeParse({ teamId: id, delta: 10_001, reason: "abc" }).success).toBe(false);
  });
});

describe("announcementSchema dan phasesSchema", () => {
  it("batas panjang dan jumlah fase", () => {
    expect(announcementSchema.safeParse({ body: "" }).success).toBe(false);
    expect(announcementSchema.safeParse({ body: "x".repeat(501) }).success).toBe(false);
    const ok = { name: "Warm-up", durationMin: 30, hintsFree: true };
    expect(phasesSchema.safeParse({ phases: [ok] }).success).toBe(true);
    expect(phasesSchema.safeParse({ phases: [] }).success).toBe(false);
    expect(phasesSchema.safeParse({ phases: [{ ...ok, durationMin: 0 }] }).success).toBe(false);
  });
});

describe("saveChallengeSchema", () => {
  const base = {
    title: "Pola Angka",
    category: "logic",
    difficulty: "easy",
    points: 100,
    description: "d",
    instructions: "i",
    kind: "text",
    options: [],
    attachments: [],
    phaseId: 1,
    position: 0,
    unlockMode: "open",
    flags: ["FLAG{NUMBER_32}"],
    hints: [{ level: 1, body: "petunjuk", cost: 10 }],
  };
  it("menerima bentuk lengkap", () => {
    expect(saveChallengeSchema.safeParse(base).success).toBe(true);
  });
  it("pilihan ganda butuh 2..8 opsi", () => {
    expect(saveChallengeSchema.safeParse({ ...base, kind: "choice", options: ["a"] }).success).toBe(false);
    expect(saveChallengeSchema.safeParse({ ...base, kind: "choice", options: ["a", "b"] }).success).toBe(
      true,
    );
  });
  it("level hint tidak boleh kembar", () => {
    const hints = [
      { level: 1, body: "a", cost: 0 },
      { level: 1, body: "b", cost: 0 },
    ];
    expect(saveChallengeSchema.safeParse({ ...base, hints }).success).toBe(false);
  });
  it("lampiran hanya /ctf/... atau https", () => {
    const ok = { url: "/ctf/a.png", label: "gambar" };
    expect(saveChallengeSchema.safeParse({ ...base, attachments: [ok] }).success).toBe(true);
    expect(
      saveChallengeSchema.safeParse({ ...base, attachments: [{ ...ok, url: "javascript:x" }] }).success,
    ).toBe(false);
  });
  it("menolak kategori/poin di luar batas", () => {
    expect(saveChallengeSchema.safeParse({ ...base, category: "lain" }).success).toBe(false);
    expect(saveChallengeSchema.safeParse({ ...base, points: 10_001 }).success).toBe(false);
    expect(saveChallengeSchema.safeParse({ ...base, title: "  " }).success).toBe(false);
  });
});
