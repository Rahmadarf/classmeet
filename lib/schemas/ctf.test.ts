import { describe, expect, it } from "vitest";
import {
  adjustScoreSchema,
  announcementSchema,
  ctfActionSchema,
  heartbeatSchema,
  integritySchema,
  reportEventSchema,
  voidViolationSchema,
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

describe("skema integritas", () => {
  it("heartbeat: id perangkat 8..64 karakter", () => {
    expect(heartbeatSchema.safeParse({ device: "perangkat-1" }).success).toBe(true);
    expect(heartbeatSchema.safeParse({ device: "abc" }).success).toBe(false);
    expect(heartbeatSchema.safeParse({ device: "x".repeat(65) }).success).toBe(false);
  });
  it("laporan: jenis dikenal, kunci 8..80, other_device ditolak (hanya server)", () => {
    expect(reportEventSchema.safeParse({ key: "kunci-uji-1", kind: "tab_hidden" }).success).toBe(true);
    expect(reportEventSchema.safeParse({ key: "kunci-uji-1", kind: "copy", durationMs: 1500 }).success).toBe(
      true,
    );
    expect(reportEventSchema.safeParse({ key: "kunci-uji-1", kind: "other_device" }).success).toBe(false);
    expect(reportEventSchema.safeParse({ key: "pendek", kind: "copy" }).success).toBe(false);
    expect(reportEventSchema.safeParse({ key: "kunci-uji-1", kind: "copy", durationMs: -1 }).success).toBe(
      false,
    );
  });
  it("pengaturan: mode dikenal; jadwal 1..10 angka 1..10000", () => {
    expect(integritySchema.safeParse({ mode: "strict" }).success).toBe(true);
    expect(integritySchema.safeParse({ mode: "log", steps: [25, 50] }).success).toBe(true);
    expect(integritySchema.safeParse({ mode: "ngawur" }).success).toBe(false);
    expect(integritySchema.safeParse({ mode: "strict", steps: [] }).success).toBe(false);
    expect(integritySchema.safeParse({ mode: "strict", steps: [0] }).success).toBe(false);
    expect(integritySchema.safeParse({ mode: "strict", steps: [10_001] }).success).toBe(false);
    expect(
      integritySchema.safeParse({ mode: "strict", steps: Array.from({ length: 11 }, () => 5) }).success,
    ).toBe(false);
  });
  it("batal pelanggaran: id positif dan alasan minimal 3 huruf", () => {
    expect(voidViolationSchema.safeParse({ eventId: 4, reason: "salah deteksi" }).success).toBe(true);
    expect(voidViolationSchema.safeParse({ eventId: 0, reason: "salah deteksi" }).success).toBe(false);
    expect(voidViolationSchema.safeParse({ eventId: 4, reason: "ab" }).success).toBe(false);
  });
});
